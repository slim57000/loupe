// "Stop for now": a calm screen. The work is already saved.

import { h, icon, downloadBlob } from '../dom.js';
import { t } from '../i18n.js';
import { exportText, exportFileName, saveNow } from '../store.js';
import { notice, pageHeading } from '../components.js';

export function render() {
  // "saved" is only said when it is true: with a full device, the person is told to save to a file
  const saved = saveNow();
  const node = h('section', { class: 'rest' },
    h('p', { class: 'rest-icon' }, icon('coffee', 'icon icon-hero')),
    pageHeading(t('rest.title')),
    saved ? h('p', { class: 'lead' }, t('rest.saved')) : notice('warning', h('p', null, t('rest.notSaved'))),
    h('ul', { class: 'break-ideas' }, ['rest.idea1', 'rest.idea2', 'rest.idea3'].map((key) => h('li', null, t(key)))),
    h('p', { class: 'muted' }, t('rest.thanks')),
    h('div', { class: 'actions step-actions' },
      h('a', { class: 'btn btn-primary btn-xl', href: '#/list' }, t('rest.back'), icon('next')),
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => downloadBlob(new Blob([exportText()], { type: 'application/json' }), exportFileName()) }, icon('download'), t('work.save')),
      h('a', { class: 'btn btn-quiet', href: '#/' }, t('common.home'))));
  return { title: t('rest.title'), node };
}
