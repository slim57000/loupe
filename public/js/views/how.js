// "How it works": four short screens with a made-up, solved example. No real picture.

import { h, icon, svgFromString } from '../dom.js';
import { t } from '../i18n.js';
import { pageHeading } from '../components.js';

const LUNCH_BOX = `
  <rect class="ill-bg" x="0" y="0" width="240" height="160" rx="14"/>
  <path class="ill-line" d="M92 52c0-14 8-20 28-20s28 6 28 20" fill="none" stroke-width="6" stroke-linecap="round"/>
  <rect class="ill-body" x="60" y="52" width="120" height="78" rx="12"/>
  <rect class="ill-lid" x="52" y="52" width="136" height="26" rx="10"/>
  <path class="ill-star" d="M120 84l4.600 9.400 10.400 1.500-7.500 7.300 1.800 10.300-9.300-4.900-9.300 4.900 1.800-10.300-7.500-7.300 10.400-1.500z"/>`;

const ILLUSTRATIONS = [
  LUNCH_BOX,
  `${LUNCH_BOX}
  <circle class="ill-lens" cx="120" cy="100" r="34" fill="none" stroke-width="7"/>
  <path class="ill-lens" d="M144 124l30 26" stroke-width="9" stroke-linecap="round"/>
  <text class="ill-text" x="120" y="152" text-anchor="middle" font-size="16" font-weight="700">Brightly</text>`,
  `<rect class="ill-bg" x="0" y="0" width="240" height="160" rx="14"/>
  <g transform="translate(10 18)">
    <rect class="ill-card" x="0" y="0" width="105" height="124" rx="10"/>
    <g transform="translate(16 18) scale(.6)">
      <rect class="ill-body" x="0" y="30" width="120" height="78" rx="12"/><rect class="ill-lid" x="-8" y="30" width="136" height="26" rx="10"/>
      <path class="ill-star" d="M60 62l4.600 9.400 10.400 1.500-7.500 7.300 1.800 10.300-9.300-4.900-9.300 4.900 1.800-10.300-7.500-7.300 10.400-1.500z"/>
    </g>
    <text class="ill-text" x="52" y="104" text-anchor="middle" font-size="11" font-weight="700">shop-one.example</text>
  </g>
  <g transform="translate(125 18)">
    <rect class="ill-card" x="0" y="0" width="105" height="124" rx="10"/>
    <g transform="translate(16 18) scale(.6)">
      <rect class="ill-body" x="0" y="30" width="120" height="78" rx="12"/><rect class="ill-lid" x="-8" y="30" width="136" height="26" rx="10"/>
      <path class="ill-star" d="M60 62l4.600 9.400 10.400 1.500-7.500 7.300 1.800 10.300-9.300-4.900-9.300 4.900 1.800-10.300-7.500-7.300 10.400-1.500z"/>
    </g>
    <text class="ill-text" x="52" y="104" text-anchor="middle" font-size="11" font-weight="700">shop-two.example</text>
  </g>`,
  `<rect class="ill-bg" x="0" y="0" width="240" height="160" rx="14"/>
  <rect class="ill-card" x="40" y="22" width="160" height="116" rx="12"/>
  <path class="ill-line" d="M62 52h116M62 72h116M62 92h76" stroke-width="7" stroke-linecap="round" fill="none"/>
  <circle class="ill-ok" cx="180" cy="118" r="22"/>
  <path class="ill-okmark" d="M170 118l7 7 14-15" fill="none" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`
];

export function render({ params, navigate }) {
  const total = 4;
  const step = Math.min(total, Math.max(1, Number(params[0]) || 1));
  const last = step === total;

  const node = h('section', { class: 'how' },
    h('p', { class: 'kicker' }, t('how.step', { current: step, total })),
    pageHeading(t(`how.s${step}.title`)),
    h('div', { class: 'illustration-wrap' }, svgFromString(ILLUSTRATIONS[step - 1])),
    h('p', { class: 'lead' }, t(`how.s${step}.text`)),
    h('p', { class: 'example' }, h('strong', null, t('how.example')), ' ', t(`how.s${step}.example`)),
    h('div', { class: 'actions' },
      last
        ? h('a', { class: 'btn btn-primary btn-xl', href: '#/list' }, t('how.finish'), icon('next'))
        : h('a', { class: 'btn btn-primary btn-xl', href: `#/how/${step + 1}` }, t('common.next'), icon('next')),
      step > 1
        ? h('a', { class: 'btn btn-secondary', href: `#/how/${step - 1}` }, icon('back'), t('common.back'))
        : h('a', { class: 'btn btn-secondary', href: '#/' }, icon('back'), t('common.home'))
    ),
    h('p', { class: 'fineprint' }, t('how.madeUp'))
  );
  // the page title says where we are, and differs from the title of the list of pictures
  return { title: `${t('home.how')} · ${t(`how.s${step}.title`)}`, node };
}
