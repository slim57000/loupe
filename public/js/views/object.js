// The guided sheet of one object: What do you see? -> Look and search -> What did you find? -> Ready?
// One question per screen. "Stop for now" is always visible.
// Objects that show a part of a person get no tool at all: only a calm message and the official page.

import { h, icon, announce, focusElement, append } from '../dom.js';
import { t, countryName } from '../i18n.js';
import { loadObjects, ApiError } from '../api.js';
import { getWork, updateWork, saveNow } from '../store.js';
import { choiceGroup, externalLink, foreign, helpBlock, nextId, noNameHint, notice, objectName, pageHeading, stepHeading, stepper } from '../components.js';
import { KINDS } from '../lib/schema.js';
import { createRetry } from '../lib/retry.js';
import { LEVELS, evaluate, nextIdeas, domainOfUrl, hostOf, leadKey } from '../lib/evidence.js';
import { checkLeadUrl, checkNote, OFFICIAL_HOSTS, NOTE_MAX_LENGTH } from '../lib/safety.js';
import { ALL_COUNTRIES } from '../lib/shops.js';
import { buildToolsStep } from './object-tools.js';
import { buildReportScreen } from './report.js';

const STEPS = ['see', 'tools', 'found', 'ready'];
const KIND_ICON = { package: 'package', clothing: 'shirt', toy: 'toy', place: 'place', writing: 'writing', unsure: 'question' };
// from the least to the most certain: the strongest claim is never the first one offered
const LEVEL_CHOICES = [...LEVELS].reverse();
// what the person started to write for a clue, kept while moving between screens
const drafts = new Map();

function readId(raw) {
  try {
    return decodeURIComponent(raw || '');
  } catch {
    return ''; // a badly written address: the object cannot exist
  }
}

function pictureFigure(object, className = 'object-picture') {
  if (!object.image) return null;
  const figure = h('figure', { class: className });
  // the picture is tried again by itself a little later (a busy server); when it still fails, the person
  // can press "Try again" instead of having to leave the page
  const load = () => {
    const img = h('img', { src: object.image, alt: t('sheet.pictureAlt', { reference: object.reference || '' }), decoding: 'async' });
    const retry = createRetry({ reload: () => { img.src = object.image; }, isCancelled: () => !img.isConnected });
    img.addEventListener('error', () => {
      if (retry()) return;
      figure.replaceChildren(
        notice('warning', t('sheet.pictureError')),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn btn-secondary', onClick: load }, icon('reset'), t('common.tryAgain'))));
    });
    figure.replaceChildren(img);
  };
  load();
  return figure;
}

export function render({ params, navigate, rerender, focusHeading, reason }) {
  const id = readId(params[0]);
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

  function frame(stepName, { sensitive = false } = {}) {
    const stepNumber = STEPS.indexOf(stepName) + 1;
    const bar = h('div', { class: 'sheetbar' },
      h('a', { class: 'btn btn-quiet', href: '#/list' }, icon('back'), t('sheet.back')),
      h('button', { type: 'button', class: 'btn btn-quiet stop-button', onClick: leaveForRest }, icon('coffee'), t('sheet.stop')));
    const thumb = !sensitive && (stepName === 'found' || stepName === 'ready') ? pictureFigure(object, 'object-thumb') : null;
    const titleBlock = h('div', { class: 'sheet-title' },
      pageHeading(foreign(objectName(object)), 'sheet-heading'),
      h('p', { class: 'card-meta' }, program ? foreign(program.name) : null, program && object.reference ? ' · ' : null, object.reference || null));
    const head = h('div', { class: `sheet-head${thumb ? ' has-thumb' : ''}` }, thumb, titleBlock);
    stepArea = h('div', { class: 'step', id: 'step-area' });
    return [bar, head,
      object.state === 'removed' ? notice('info', h('p', null, t('sheet.removedNotice'))) : null,
      stepNumber ? stepper(stepNumber, STEPS.length, STEPS.map((name) => t(`sheet.step.${name}`))) : null,
      stepArea,
      stepName === 'tools' ? null : helpBlock({ program })];
  }

  function mountStep(built) {
    disposeStep?.();
    disposeStep = built.dispose || null;
    stepArea.replaceChildren(built.node);
  }

  // ---------- an object that shows a person: no tool, only the official page ----------

  function stepSensitive() {
    const officialUrl = object.pageUrl || program?.pageUrl || '';
    return {
      node: h('div', { class: 'sensitive-step' },
        stepHeading(t('sensitive.title')),
        notice('info', h('p', null, t('sensitive.text'))),
        h('p', null, t('sensitive.text2')),
        h('div', { class: 'actions step-actions' },
          officialUrl ? externalLink({ label: t('sensitive.official'), href: officialUrl, className: 'btn btn-primary btn-xl' }) : null,
          h('a', { class: 'btn btn-secondary', href: '#/list' }, icon('back'), t('sensitive.another'))))
    };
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
        object.description ? h('p', { class: 'police-note' }, h('strong', null, t('sheet.policeSay')), ' ', foreign(object.description)) : null,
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
      program,
      getWork: work,
      update,
      onNext: () => { update({ step: 'found' }); go('found'); },
      onBack: () => go('see')
    });
  }

  // ---------- step 3: what did you find? (one question per screen) ----------

  function stepFound() {
    const draft = drafts.get(object.id) || { url: '', level: null, country: '', note: '' };
    drafts.set(object.id, draft);
    const officialHosts = [...OFFICIAL_HOSTS, hostOf(object.pageUrl), hostOf(object.imageUrl)].filter(Boolean);
    const host = h('div', { class: 'found-step' });
    const status = h('p', { class: 'form-status', role: 'status', tabindex: '-1' });

    function show(screen, { focus = true } = {}) {
      host.replaceChildren(...screen().filter(Boolean));
      if (focus) focusElement(host.querySelector('[data-heading]'));
    }

    function fail(element, input, key) {
      element.textContent = t(key);
      element.hidden = false;
      announce(t(key));
      input?.focus();
    }

    // -- the list of clues

    function removeLead(leadId) {
      update((current) => ({ leads: current.leads.filter((lead) => lead.id !== leadId) }));
      show(hub, { focus: false });
      status.textContent = t('found.removed');
      announce(t('found.removed'));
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
          lead.country ? h('span', { class: 'muted' }, t(work().kind === 'place' ? 'found.inCountry' : 'found.soldIn', { country: countryName(lead.country) })) : null),
        lead.note ? h('p', { class: 'clue-note' }, lead.note) : null,
        h('div', { class: 'clue-actions' },
          externalLink({ label: t('found.open'), href: lead.url, className: 'btn btn-secondary btn-small' }),
          removeButton, ask));
    }

    function hub() {
      const w = work();
      const leads = w.leads;
      const toReady = () => { update({ step: 'ready' }); go('ready'); };
      return [
        stepHeading(t('found.title')),
        h('p', { class: 'muted' }, t('found.intro')),
        status,
        h('h3', { class: 'subhead' }, t('found.listTitle')),
        leads.length ? h('ul', { class: 'clues' }, leads.map(leadItem)) : h('p', { class: 'muted' }, t('found.none')),
        w.legacyNote ? h('details', { class: 'legacy' }, h('summary', null, t('found.legacy')), h('p', { class: 'pre-wrap' }, w.legacyNote)) : null,
        h('div', { class: 'actions step-actions' },
          h('button', {
            type: 'button', class: `btn ${leads.length ? 'btn-secondary' : 'btn-primary btn-xl'}`,
            onClick: () => show(askAddress)
          }, icon('check'), t(leads.length ? 'found.addAnother' : 'found.addFirst')),
          leads.length ? h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: toReady }, t('found.next'), icon('next')) : null,
          h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('tools') }, icon('back'), t('found.backToSearch')),
          leads.length ? null : h('button', { type: 'button', class: 'btn btn-quiet', onClick: toReady }, t('found.next')))
      ];
    }

    // -- question 1 of 3: the address

    function askAddress() {
      const urlId = nextId('clue-url');
      const hintId = nextId('hint');
      const error = h('p', { class: 'field-error', id: nextId('err'), role: 'alert', hidden: true });
      const input = h('input', {
        id: urlId, class: 'input', type: 'text', inputmode: 'url', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
        'aria-describedby': `${hintId} ${error.id}`, placeholder: 'https://', value: draft.url
      });
      const canPaste = typeof navigator.clipboard?.readText === 'function' && window.isSecureContext;
      const pasteHelp = h('p', { class: 'field-hint', hidden: canPaste }, t('found.pasteHelp'));

      async function paste() {
        try {
          const text = (await navigator.clipboard.readText()).trim();
          if (!text) throw new Error('empty');
          input.value = text;
          error.hidden = true;
          announce(t('found.pasted'));
          input.focus();
        } catch {
          // refused or empty: explain the long press instead
          pasteHelp.hidden = false;
          input.focus();
        }
      }

      function next(event) {
        event.preventDefault();
        draft.url = input.value;
        error.hidden = true;
        const checked = checkLeadUrl(input.value, { officialHosts });
        if (!checked.ok) return fail(error, input, `found.err.${checked.reason}`);
        if (work().leads.some((lead) => leadKey(lead.url) === leadKey(checked.url))) return fail(error, input, 'found.err.duplicate');
        draft.url = checked.url;
        return show(askLevel);
      }

      return [
        h('p', { class: 'kicker' }, t('found.question', { current: 1, total: 3 })),
        stepHeading(t('found.q1.title')),
        h('form', { class: 'clue-form', novalidate: true, onSubmit: next },
          h('label', { class: 'field-label', for: urlId }, t('found.url')),
          h('p', { class: 'field-hint', id: hintId }, t('found.urlHint')),
          input,
          canPaste ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn btn-secondary', onClick: paste }, icon('copy'), t('found.paste'))) : null,
          pasteHelp,
          error,
          h('div', { class: 'actions step-actions' },
            h('button', { type: 'submit', class: 'btn btn-primary btn-xl' }, t('common.next'), icon('next')),
            h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => show(hub) }, t('common.cancel'))))
      ];
    }

    // -- question 2 of 3: how sure

    function askLevel() {
      const error = h('p', { class: 'field-error', role: 'alert', hidden: true }, t('found.err.level'));
      const group = choiceGroup({
        name: 'level',
        legend: t('found.level'),
        value: draft.level,
        options: LEVEL_CHOICES.map((value) => ({ value, title: t(`level.${value}`), hint: t(`level.${value}.hint`) })),
        onChange: (value) => { draft.level = value; error.hidden = true; }
      });
      const legend = group.querySelector('legend');
      legend.classList.add('step-title');
      legend.setAttribute('data-heading', '');
      legend.setAttribute('tabindex', '-1');
      function next() {
        if (!draft.level) return fail(error, group.querySelector('input'), 'found.err.level');
        return show(askMore);
      }
      return [
        h('p', { class: 'kicker' }, t('found.question', { current: 2, total: 3 })),
        h('p', { class: 'muted' }, t('found.level.hint')),
        group,
        error,
        h('div', { class: 'actions step-actions' },
          h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: next }, t('common.next'), icon('next')),
          h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => show(askAddress) }, icon('back'), t('common.back')))
      ];
    }

    // -- question 3 of 3: country and a short note (both optional)

    function askMore() {
      const place = work().kind === 'place';
      const countryId = nextId('clue-country');
      const country = h('select', { id: countryId, class: 'select' },
        h('option', { value: '' }, t('found.countryUnknown')),
        [...ALL_COUNTRIES].sort((a, b) => countryName(a).localeCompare(countryName(b))).map((code) => h('option', { value: code }, countryName(code))));
      country.value = draft.country;
      const noteId = nextId('clue-note');
      const noteError = h('p', { class: 'field-error', id: nextId('err'), role: 'alert', hidden: true });
      const noteInput = h('textarea', { id: noteId, class: 'input', rows: '2', maxlength: String(NOTE_MAX_LENGTH), 'aria-describedby': noteError.id });
      noteInput.value = draft.note;

      function add(event) {
        event.preventDefault();
        draft.country = country.value;
        draft.note = noteInput.value;
        noteError.hidden = true;
        const note = checkNote(noteInput.value);
        if (!note.ok) return fail(noteError, noteInput, `found.err.note-${note.reason}`);
        const lead = {
          id: `L${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
          url: draft.url, level: draft.level, country: country.value, note: note.text, addedAt: new Date().toISOString()
        };
        update((current) => ({ leads: [...current.leads, lead], status: current.status === 'todo' ? 'doing' : current.status }));
        drafts.delete(object.id);
        draft.url = ''; draft.level = null; draft.country = ''; draft.note = '';
        show(hub, { focus: false });
        status.textContent = t('found.added');
        announce(t('found.added'));
        focusElement(status);
        return undefined;
      }

      return [
        h('p', { class: 'kicker' }, t('found.question', { current: 3, total: 3 })),
        stepHeading(t('found.q3.title')),
        h('form', { class: 'clue-form', novalidate: true, onSubmit: add },
          h('label', { class: 'field-label', for: countryId }, t(place ? 'found.countryPlace' : 'found.country')),
          country,
          h('label', { class: 'field-label', for: noteId }, t('found.note')),
          noNameHint(),
          noteInput, noteError,
          h('div', { class: 'actions step-actions' },
            h('button', { type: 'submit', class: 'btn btn-primary btn-xl' }, icon('check'), t('found.add')),
            h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => { draft.country = country.value; draft.note = noteInput.value; show(askLevel); } }, icon('back'), t('common.back'))))
      ];
    }

    show(hub, { focus: false });
    return { node: host };
  }

  // ---------- step 4: ready? ----------

  function stepReady() {
    const w = work();
    const result = evaluate(w.leads);
    const body = h('div', { class: 'ready-step' });
    const removed = object.state === 'removed' ? notice('warning', h('p', null, t('ready.removed'))) : null;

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
        notice('success', h('p', null, t('ready.yes.text', { domains: result.siteDomains.join(', ') }))),
        removed,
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
      notice('info', h('p', null, t('ready.no.text')), h('p', null, t('ready.count', { n: result.exactCount, k: result.exactSites.length }))),
      result.sameShop ? notice('warning', h('p', null, t('ready.sameShop'))) : null,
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
    const sensitive = stepName === 'sensitive';
    const parts = frame(stepName === 'report' ? 'ready' : stepName, { sensitive });
    root.replaceChildren(...parts.filter(Boolean));
    let built;
    if (sensitive) built = stepSensitive();
    else if (stepName === 'tools') built = stepTools();
    else if (stepName === 'found') built = stepFound();
    else if (stepName === 'ready') built = stepReady();
    else if (stepName === 'report') {
      built = buildReportScreen({ object, program, getWork: work, update, navigate, go });
    } else built = stepSee();
    mountStep(built);
    const stepLabel = sensitive ? t('sensitive.title') : t(`sheet.step.${stepName === 'report' ? 'ready' : stepName}`);
    document.title = `${objectName(object)} · ${stepLabel} — Loupe`;
  }

  function chooseStep() {
    if (object.sensitive) return 'sensitive';
    const w = work();
    if (requested === 'report') {
      return evaluate(w.leads).ready ? 'report' : 'ready';
    }
    if (STEPS.includes(requested)) return requested;
    return STEPS.includes(w.step) ? w.step : 'see';
  }

  function showMissing(error) {
    const offline = error instanceof ApiError;
    const title = t(offline ? 'sheet.loadErrorTitle' : 'sheet.notFoundTitle');
    document.title = `${title} — Loupe`;
    root.replaceChildren(
      pageHeading(title),
      notice(offline ? 'danger' : 'info', h('p', null, t(offline ? 'sheet.loadError' : 'sheet.notFound'))),
      h('div', { class: 'actions' },
        h('a', { class: 'btn btn-primary btn-xl', href: '#/list' }, t('sheet.backToList')),
        offline ? h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => rerender() }, t('common.tryAgain')) : null));
  }

  // on the very first load the "skip to the content" link must stay the first stop of the Tab key
  const moveFocus = reason !== 'boot' && reason !== 'language';

  loadObjects().then((snapshot) => {
    object = id ? snapshot.data.objects.find((entry) => entry.id === id) || null : null;
    if (!object) {
      showMissing(null);
      if (moveFocus) focusHeading(root);
      return;
    }
    program = snapshot.data.programs.find((entry) => entry.id === object.program) || null;
    showStep(chooseStep());
    if (moveFocus) focusHeading(root);
  }).catch((error) => {
    showMissing(error);
    if (moveFocus) focusHeading(root);
  });

  return {
    title: t('sheet.back'),
    node: root,
    dispose: () => disposeStep?.()
  };
}
