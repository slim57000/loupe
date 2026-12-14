// "My work": save to a file, load a file, erase. Not shown on the first screens.

import { h, icon, announce, downloadBlob } from '../dom.js';
import { t, tn } from '../i18n.js';
import { counts, eraseAll, exportFileName, exportText, importText } from '../store.js';
import { notice, pageHeading } from '../components.js';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

export function render({ rerender }) {
  const feedback = h('div', { class: 'feedback', 'aria-live': 'polite' });
  const total = counts();
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true });

  function save() {
    downloadBlob(new Blob([exportText()], { type: 'application/json' }), exportFileName());
    feedback.replaceChildren(notice('success', t('work.saved')));
  }

  async function load() {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      feedback.replaceChildren(notice('warning', t('work.loadFailed.not-readable')));
      return;
    }
    let content = '';
    try {
      content = await file.text();
    } catch {
      feedback.replaceChildren(notice('warning', t('work.loadFailed.not-readable')));
      return;
    }
    const result = importText(content);
    if (!result.ok) {
      const key = `work.loadFailed.${result.reason}`;
      feedback.replaceChildren(notice('warning', t(t(key) === key ? 'work.loadFailed.unknown' : key)));
      announce(t('work.loadFailed.unknown'));
      return;
    }
    const message = tn(result.kind === 'legacy' ? 'work.loadedLegacy' : 'work.loaded', result.imported)
      + (result.skipped ? ` ${tn('work.skipped', result.skipped)}` : '');
    feedback.replaceChildren(notice('success', message));
    announce(message);
    setTimeout(() => rerender(), 1200);
  }
  fileInput.addEventListener('change', load);

  const eraseHost = h('div', { 'aria-live': 'polite' });
  const eraseButton = h('button', {
    type: 'button', class: 'btn btn-secondary',
    onClick: () => {
      eraseButton.hidden = true;
      eraseHost.replaceChildren(h('div', { class: 'panel' },
        h('h3', null, t('work.eraseAsk')),
        h('p', null, t('work.eraseText')),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => { eraseAll(); rerender(); announce(t('work.erased')); } }, t('work.eraseYes')),
          h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => { eraseHost.replaceChildren(); eraseButton.hidden = false; eraseButton.focus(); } }, t('common.no')))));
      eraseHost.querySelector('button')?.focus();
    }
  }, t('work.erase'));

  const node = h('section', { class: 'work' },
    pageHeading(t('work.title')),
    h('p', { class: 'lead' }, t('work.intro')),
    total.total
      ? h('p', null, t('work.summary', { total: total.total, done: total.done, doing: total.doing, skipped: total.skipped }))
      : h('p', { class: 'muted' }, t('work.empty')),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn btn-secondary btn-xl', onClick: save }, icon('download'), t('work.save')),
      h('button', { type: 'button', class: 'btn btn-secondary btn-xl', onClick: () => fileInput.click() }, icon('folder'), t('work.load')),
      fileInput),
    feedback,
    h('p', { class: 'muted' }, t('work.privacy')),
    h('div', { class: 'actions' }, eraseButton),
    eraseHost,
    h('div', { class: 'actions step-actions' },
      h('a', { class: 'btn btn-primary btn-xl', href: '#/list' }, t('work.back'), icon('next'))));
  return { title: t('work.title'), node };
}
