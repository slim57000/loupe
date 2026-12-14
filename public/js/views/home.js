// Home: one sentence, one big button, three safety sentences.

import { h, icon } from '../dom.js';
import { t } from '../i18n.js';
import { helpBlock, languagePicker, pageHeading } from '../components.js';

export function render({ rerender }) {
  const safety = [
    ['hand', 'home.safety1'],
    ['heart', 'home.safety2'],
    ['coffee', 'home.safety3']
  ];

  const node = h('section', { class: 'home' },
    h('p', { class: 'kicker' }, t('home.welcome')),
    pageHeading(t('home.title'), 'home-title'),
    h('p', { class: 'lead' }, t('home.lead')),
    h('a', { class: 'btn btn-primary btn-xl', href: '#/list' }, t('home.start'), icon('next')),
    h('ul', { class: 'safety', 'aria-label': t('home.safetyTitle') },
      safety.map(([name, key]) => h('li', null, h('span', { class: 'safety-icon' }, icon(name)), h('span', null, t(key))))),
    helpBlock({ compact: true }),
    h('p', { class: 'home-link' }, h('a', { class: 'link-big', href: '#/how' }, icon('book'), t('home.how'))),
    languagePicker(() => rerender('language')),
    h('p', { class: 'fineprint' }, t('home.free'))
  );
  return { title: t('home.title'), node };
}
