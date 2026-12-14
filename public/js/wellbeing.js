// A gentle reminder to take a break after 30 minutes of activity. Never blocks anything.

import { h } from './dom.js';
import { t } from './i18n.js';

const TICK_MS = 10000;
const IDLE_MS = 2 * 60 * 1000;
export const BREAK_AFTER_MS = 30 * 60 * 1000;

export function startWellbeing({ navigate }) {
  const host = document.getElementById('break');
  let active = 0;
  let nextDue = BREAK_AFTER_MS;
  let lastInput = Date.now();

  const touch = () => { lastInput = Date.now(); };
  for (const type of ['pointerdown', 'keydown', 'touchstart', 'scroll']) {
    window.addEventListener(type, touch, { passive: true, capture: true });
  }

  function close() {
    host.replaceChildren();
  }

  function show() {
    if (!host || host.childElementCount) return;
    host.replaceChildren(h('div', { class: 'breakbar', role: 'status' },
      h('p', null, h('strong', null, t('break.title')), ' ', t('break.text')),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => { close(); navigate('/rest'); } }, t('break.take')),
        h('button', { type: 'button', class: 'btn btn-secondary', onClick: close }, t('break.keep')))));
  }

  setInterval(() => {
    if (document.visibilityState === 'visible' && Date.now() - lastInput < IDLE_MS) active += TICK_MS;
    if (active >= nextDue) {
      nextDue += BREAK_AFTER_MS;
      show();
    }
  }, TICK_MS);
}
