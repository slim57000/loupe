// The guided sheet of one object: What do you see? -> Look and search -> What did you find? -> Ready?
// One question per screen. "Stop for now" is always visible.

import { h, icon, announce, focusElement, replaceChildrenOf, append } from '../dom.js';
import { t, countryName } from '../i18n.js';
import { loadObjects, ApiError } from '../api.js';
import { getWork, updateWork, saveNow } from '../store.js';
import { choiceGroup, externalLink, nextId, notice, pageHeading, stepHeading, stepper } from '../components.js';
import { KINDS } from '../lib/schema.js';
import { LEVELS, evaluate, nextIdeas, domainOfUrl, hostOf } from '../lib/evidence.js';
import { checkLeadUrl, checkNote, OFFICIAL_HOSTS, NOTE_MAX_LENGTH } from '../lib/safety.js';
import { ALL_COUNTRIES } from '../lib/shops.js';
import { buildToolsStep } from './object-tools.js';
import { buildReportScreen } from './report.js';

const STEPS = ['see', 'tools', 'found', 'ready'];
const KIND_ICON = { package: 'package', clothing: 'shirt', toy: 'toy', place: 'place', writing: 'writing', unsure: 'question' };

function pictureFigure(object, className = 'object-picture') {
  const figure = h('figure', { class: className });
  if (!object.image) return null;
  const img = h('img', { src: object.image, alt: t('sheet.pictureAlt', { title: object.title || t('list.untitled') }), decoding: 'async' });
  img.addEventListener('error', () => {
    figure.replaceChildren(notice('warning', t('sheet.pictureError')));
  }, { once: true });
  figure.append(img);
  return figure;
}

export function render({ params, navigate, rerender, focusHeading }) {
  const id = decodeURIComponent(params[0] || '');
  const requested = params[1] || null;
  const root = h('section', { class: 'sheet' }, h('p', { class: 'loading', role: 'status' }, t('common.loading')));
  let object = null;
  let program = null;
  let disposeStep = null;
  let stepArea = null;

  const work = () => getWork(object);
  const update = (patch) => updateWork(object, patch);
  const go = (step) => navigate(`/o/${encodeURIComponent(id)}/${step}`);

  function leaveForRest() {
    saveNow();
    navigate('/rest');
  }

  // ---------- frame: bar, title, progress ----------

  function frame(stepName) {
    const stepNumber = STEPS.indexOf(stepName) + 1;
    const bar = h('div', { class: 'sheetbar' },
      h('a', { class: 'btn btn-quiet', href: '#/list' }, icon('back'), t('sheet.back')),
      h('button', { type: 'button', class: 'btn btn-quiet stop-button', onClick: leaveForRest }, icon('coffee'), t('sheet.stop')));
    const thumb = stepName === 'found' || stepName === 'ready' ? pictureFigure(object, 'object-thumb') : null;
    const titleBlock = h('div', { class: 'sheet-title' },
      pageHeading(object.title || t('list.untitled'), 'sheet-heading'),
      h('p', { class: 'card-meta' }, [program?.name, object.reference].filter(Boolean).join(' · ')));
    const head = h('div', { class: `sheet-head${thumb ? ' has-thumb' : ''}` }, thumb, titleBlock);
    stepArea = h('div', { class: 'step', id: 'step-area' });
    return [bar, head,
      object.state === 'removed' ? notice('info', h('p', null, t('sheet.removedNotice'))) : null,
      stepNumber ? stepper(stepNumber, STEPS.length, STEPS.map((name) => t(`sheet.step.${name}`))) : null,
      stepArea];
  }

  function mountStep(built) {
    disposeStep?.();
    disposeStep = built.dispose || null;
    stepArea.replaceChildren(built.node);
  }

  // ---------- step 1: what do you see? ----------

  function stepSee() {
    const w = work();
    const hintId = nextId('hint');
    const error = h('p', { class: 'field-error', role: 'alert', hidden: true }, t('see.pickOne'));
    const warning = h('div', { 'aria-live': 'polite' });
    const commonBox = h('input', {
      type: 'checkbox', id: nextId('common'), checked: w.common,
      onChange: () => { update({ common: commonBox.checked }); showWarning(); }
    });
    function showWarning() {
      warning.replaceChildren(commonBox.checked ? notice('warning', t('see.commonWarning')) : '');
    }
    showWarning();

    const group = choiceGroup({
      name: 'kind',
      legend: t('see.title'),
      hintId,
      value: w.kind,
      options: KINDS.map((kind) => ({ value: kind, title: t(`kind.${kind}`), hint: t(`kind.${kind}.hint`), iconName: KIND_ICON[kind] })),
      onChange: (kind) => {
        error.hidden = true;
        update((current) => ({ kind, status: current.status === 'todo' ? 'doing' : current.status }));
      }
    });
    // the legend of the group is the question: show it as the heading
    const legend = group.querySelector('legend');
    legend.classList.add('step-title');

    function next() {
      if (!work().kind) {
        error.hidden = false;
        announce(t('see.pickOne'));
        group.querySelector('input')?.focus();
        return;
      }
      update({ step: 'tools' });
      go('tools');
    }

    const picture = pictureFigure(object);
    return {
      node: h('div', { class: 'see-step' },
        picture,
        object.description ? h('p', { class: 'police-note' }, h('strong', null, t('sheet.policeSay')), ' ', object.description) : null,
        h('p', { id: hintId, class: 'muted' }, t('see.hint')),
        group,
        error,
        h('div', { class: 'check-row' }, commonBox, h('label', { for: commonBox.id }, t('see.common'))),
        warning,
        h('div', { class: 'actions step-actions' },
          h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: next }, t('common.next'), icon('next')),
          h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => { update({ status: 'skipped' }); navigate('/list'); } }, t('see.skip'))))
    };
  }

  // ---------- step 2: look and search ----------

  function stepTools() {
    return buildToolsStep({
      object,
      getWork: work,
      update,
      onNext: () => { update({ step: 'found' }); go('found'); },
      onBack: () => go('see')
    });
  }

  // ---------- step 3: what did you find? ----------

  function stepFound() {
    const w = work();
    const status = h('p', { class: 'form-status', role: 'status', tabindex: '-1' });
    const officialHosts = [...OFFICIAL_HOSTS, hostOf(object.pageUrl), hostOf(object.imageUrl)].filter(Boolean);

    const urlId = nextId('clue-url');
    const urlError = h('p', { class: 'field-error', id: nextId('err'), role: 'alert', hidden: true });
    const urlInput = h('input', {
      id: urlId, class: 'input', type: 'text', inputmode: 'url', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
      'aria-describedby': urlError.id, placeholder: 'https://'
    });

    let level = null;
    const levelError = h('p', { class: 'field-error', id: nextId('err'), role: 'alert', hidden: true }, t('found.err.level'));
    const levelGroup = choiceGroup({
      name: 'level',
      legend: t('found.level'),
      value: null,
      options: LEVELS.map((value) => ({ value, title: t(`level.${value}`), hint: t(`level.${value}.hint`) })),
      onChange: (value) => { level = value; levelError.hidden = true; }
    });

    const countryId = nextId('clue-country');
    const country = h('select', { id: countryId, class: 'select' },
      h('option', { value: '' }, t('found.countryUnknown')),
      [...ALL_COUNTRIES].sort((a, b) => countryName(a).localeCompare(countryName(b))).map((code) => h('option', { value: code }, countryName(code))));

    const noteId = nextId('clue-note');
    const noteError = h('p', { class: 'field-error', id: nextId('err'), role: 'alert', hidden: true });
    const noteInput = h('textarea', { id: noteId, class: 'input', rows: '2', maxlength: String(NOTE_MAX_LENGTH), 'aria-describedby': noteError.id });

    function fail(element, input, key) {
      element.textContent = t(key);
      element.hidden = false;
      announce(t(key));
      input?.focus();
    }

    function addClue(event) {
      event.preventDefault();
      urlError.hidden = true;
      noteError.hidden = true;
      levelError.hidden = true;

      const checked = checkLeadUrl(urlInput.value, { officialHosts });
      if (!checked.ok) return fail(urlError, urlInput, `found.err.${checked.reason}`);
      if (work().leads.some((lead) => lead.url === checked.url)) return fail(urlError, urlInput, 'found.err.duplicate');
      if (!level) return fail(levelError, levelGroup.querySelector('input'), 'found.err.level');
      const note = checkNote(noteInput.value);
      if (!note.ok) return fail(noteError, noteInput, `found.err.note-${note.reason}`);

      const lead = {
        id: `L${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
        url: checked.url, level, country: country.value, note: note.text, addedAt: new Date().toISOString()
      };
      update((current) => ({ leads: [...current.leads, lead], status: current.status === 'todo' ? 'doing' : current.status }));
      renderFound(true);
    }

    function removeLead(leadId) {
      update((current) => ({ leads: current.leads.filter((lead) => lead.id !== leadId) }));
      renderFound(false, t('found.removed'));
    }

    function leadItem(lead) {
      const askId = nextId('ask');
      const ask = h('span', { class: 'confirm-inline', id: askId, hidden: true },
        h('span', null, t('found.removeAsk')),
        h('button', { type: 'button', class: 'btn btn-secondary btn-small', onClick: () => removeLead(lead.id) }, t('common.yes')),
        h('button', { type: 'button', class: 'btn btn-secondary btn-small', onClick: () => { ask.hidden = true; removeButton.hidden = false; removeButton.focus(); } }, t('common.no')));
      const removeButton = h('button', {
        type: 'button', class: 'btn btn-secondary btn-small',
        onClick: () => { removeButton.hidden = true; ask.hidden = false; ask.querySelector('button').focus(); }
      }, t('found.remove'), h('span', { class: 'sr-only' }, ` ${domainOfUrl(lead.url)}`));
      return h('li', { class: 'clue' },
        h('div', { class: 'clue-main' },
          h('strong', { class: 'clue-domain' }, domainOfUrl(lead.url)),
          h('span', { class: `badge badge-level-${lead.level}` }, t(`level.${lead.level}`)),
          lead.country ? h('span', { class: 'muted' }, t('found.soldIn', { country: countryName(lead.country) })) : null),
        lead.note ? h('p', { class: 'clue-note' }, lead.note) : null,
        h('div', { class: 'clue-actions' },
          externalLink({ label: t('found.open'), href: lead.url, className: 'btn btn-secondary btn-small' }),
          removeButton, ask));
    }

    const listHost = h('div', { class: 'clue-list-host' });

    function paintList() {
      const leads = work().leads;
      replaceChildrenOf(listHost,
        h('h3', { class: 'subhead' }, t('found.listTitle')),
        leads.length ? h('ul', { class: 'clues' }, leads.map(leadItem)) : h('p', { class: 'muted' }, t('found.none')),
        w.legacyNote ? h('details', { class: 'legacy' }, h('summary', null, t('found.legacy')), h('p', { class: 'pre-wrap' }, w.legacyNote)) : null);
    }

    function renderFound(added, message) {
      paintList();
      if (added) {
        urlInput.value = '';
        noteInput.value = '';
        country.value = '';
        level = null;
        for (const radio of levelGroup.querySelectorAll('input')) radio.checked = false;
      }
      const text = added ? t('found.added') : (message || '');
      status.textContent = text;
      if (text) {
        announce(text);
        if (added) focusElement(status);
      }
    }
    paintList();

    const form = h('form', { class: 'clue-form', novalidate: true, onSubmit: addClue },
      h('h3', { class: 'subhead' }, t('found.addTitle')),
      h('label', { class: 'field-label', for: urlId }, t('found.url')),
      h('p', { class: 'field-hint' }, t('found.urlHint')),
      urlInput, urlError,
      levelGroup, levelError,
      h('label', { class: 'field-label', for: countryId }, t('found.country')),
      country,
      h('label', { class: 'field-label', for: noteId }, t('found.note')),
      h('p', { class: 'field-hint warn-hint' }, icon('warning', 'icon icon-small'), t('found.noteWarning')),
      noteInput, noteError,
      h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn btn-secondary btn-xl' }, icon('check'), t('found.add'))));

    return {
      node: h('div', { class: 'found-step' },
        stepHeading(t('found.title')),
        h('p', { class: 'muted' }, t('found.intro')),
        status,
        listHost,
        form,
        h('div', { class: 'actions step-actions' },
          h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: () => { update({ step: 'ready' }); go('ready'); } }, t('found.next'), icon('next')),
          h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('tools') }, icon('back'), t('found.backToSearch'))))
    };
  }

  // ---------- step 4: ready? ----------

  function stepReady() {
    const w = work();
    const result = evaluate(w.leads);
    const body = h('div', { class: 'ready-step' });

    function nothingFound() {
      update({ nothing: true, status: 'done', step: 'ready' });
      announce(t('ready.nothing.thanks'));
      go('ready');
    }

    if (w.nothing) {
      append(body, [
        stepHeading(t('ready.nothing.title')),
        notice('success', h('p', null, t('ready.nothing.text'))),
        h('div', { class: 'actions step-actions' },
          h('a', { class: 'btn btn-primary btn-xl', href: '#/list' }, t('ready.nothing.another'), icon('next')),
          h('a', { class: 'btn btn-secondary', href: '#/rest' }, icon('coffee'), t('ready.nothing.break')),
          h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => { update({ nothing: false, status: 'doing' }); go('tools'); } }, t('ready.nothing.undo')))]);
      return { node: body };
    }

    if (result.ready) {
      append(body, [
        stepHeading(t('ready.yes.title')),
        notice('success', h('p', null, t('ready.yes.text', { domains: result.exactDomains.join(', ') }))),
        result.sameShopWarning ? notice('warning', h('p', null, t('ready.sameShop'))) : null,
        w.common ? notice('warning', h('p', null, t('see.commonWarning'))) : null,
        h('p', { class: 'muted' }, t('ready.yes.nothingSent')),
        h('div', { class: 'actions step-actions' },
          h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: () => go('report') }, t('ready.yes.prepare'), icon('next')),
          h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('found') }, icon('back'), t('ready.addMore')))]);
      return { node: body };
    }

    const ideas = nextIdeas(w);
    const confirmHost = h('div', { 'aria-live': 'polite' });
    const nothingButton = h('button', {
      type: 'button', class: 'btn btn-secondary',
      onClick: () => {
        nothingButton.hidden = true;
        confirmHost.replaceChildren(h('div', { class: 'panel' },
          h('h3', null, t('ready.nothing.ask')),
          h('p', null, t('ready.nothing.askText')),
          h('div', { class: 'actions' },
            h('button', { type: 'button', class: 'btn btn-secondary', onClick: nothingFound }, t('ready.nothing.yes')),
            h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => { confirmHost.replaceChildren(); nothingButton.hidden = false; nothingButton.focus(); } }, t('ready.nothing.no')))));
        confirmHost.querySelector('button')?.focus();
      }
    }, t('ready.nothing.button'));

    append(body, [
      stepHeading(t('ready.no.title')),
      notice('info', h('p', null, t('ready.no.text', { n: result.exactDomains.length }))),
      w.common ? notice('warning', h('p', null, t('see.commonWarning'))) : null,
      h('h3', { class: 'subhead' }, t('ready.ideasTitle')),
      h('ul', { class: 'ideas' }, ideas.map((idea) => h('li', null, t(`ready.idea.${idea}`)))),
      h('div', { class: 'actions step-actions' },
        h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: () => go('tools') }, icon('search'), t('ready.keepLooking')),
        h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('found') }, t('ready.addClue')),
        nothingButton),
      confirmHost]);
    return { node: body };
  }

  // ---------- routing between steps ----------

  function showStep(stepName) {
    const parts = frame(stepName === 'report' ? 'ready' : stepName);
    root.replaceChildren(...parts.filter(Boolean));
    let built;
    if (stepName === 'tools') built = stepTools();
    else if (stepName === 'found') built = stepFound();
    else if (stepName === 'ready') built = stepReady();
    else if (stepName === 'report') {
      built = buildReportScreen({ object, program, getWork: work, update, navigate, go });
    } else built = stepSee();
    mountStep(built);
  }

  function chooseStep() {
    const w = work();
    if (requested === 'report') {
      return evaluate(w.leads).ready ? 'report' : 'ready';
    }
    if (STEPS.includes(requested)) return requested;
    return STEPS.includes(w.step) ? w.step : 'see';
  }

  function showMissing(error) {
    const offline = error instanceof ApiError;
    root.replaceChildren(
      pageHeading(t(offline ? 'sheet.loadErrorTitle' : 'sheet.notFoundTitle')),
      notice(offline ? 'danger' : 'info', h('p', null, t(offline ? 'sheet.loadError' : 'sheet.notFound'))),
      h('div', { class: 'actions' },
        h('a', { class: 'btn btn-primary btn-xl', href: '#/list' }, t('sheet.backToList')),
        offline ? h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => rerender() }, t('common.tryAgain')) : null));
  }

  loadObjects().then((snapshot) => {
    object = snapshot.data.objects.find((entry) => entry.id === id) || null;
    if (!object) {
      showMissing(null);
      return;
    }
    program = snapshot.data.programs.find((entry) => entry.id === object.program) || null;
    document.title = `${object.title || t('list.untitled')} — Loupe`;
    showStep(chooseStep());
    focusHeading(root);
  }).catch((error) => showMissing(error));

  return {
    title: t('sheet.back'),
    node: root,
    dispose: () => disposeStep?.()
  };
}
