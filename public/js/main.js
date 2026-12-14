// Loupe: starts the page, shows the right screen for the address after "#", keeps focus and titles right.

import { h, focusElement } from './dom.js';
import { initI18n, t, onLanguageChange } from './i18n.js';
import { initStore, getLang, onSaveProblem, hasSaveFailed } from './store.js';
import { notice, toast } from './components.js';
import { startWellbeing } from './wellbeing.js';

const app = document.getElementById('app');
const alerts = document.getElementById('alerts');

const ROUTES = [
  { pattern: /^\/?$/, load: () => import('./views/home.js') },
  { pattern: /^\/how(?:\/(\d))?$/, load: () => import('./views/how.js') },
  { pattern: /^\/list$/, load: () => import('./views/list.js') },
  { pattern: /^\/work$/, load: () => import('./views/work.js') },
  { pattern: /^\/rest$/, load: () => import('./views/rest.js') },
  { pattern: /^\/o\/([^/]+)(?:\/(see|tools|found|ready|report))?$/, load: () => import('./views/object.js') }
];

let currentView = null;
let routeToken = 0;

export function navigate(path) {
  const target = `#${path}`;
  if (location.hash === target) route();
  else location.hash = target;
}

function focusHeading(container = app) {
  const heading = container.querySelector('[data-heading]');
  if (heading) focusElement(heading);
  else focusElement(app);
}

async function route(reason) {
  const keepPlace = reason === 'language';
  const scrollY = window.scrollY;
  const token = ++routeToken;
  const path = (location.hash.replace(/^#/, '') || '/').split('?')[0];
  let match = null;
  for (const entry of ROUTES) {
    const found = entry.pattern.exec(path);
    if (found) { match = { entry, params: found.slice(1) }; break; }
  }
  if (!match) {
    location.replace('#/');
    return;
  }
  currentView?.dispose?.();
  currentView = null;
  try {
    const module = await match.entry.load();
    if (token !== routeToken) return;
    const view = module.render({ params: match.params, navigate, rerender: (why) => route(why), focusHeading });
    if (token !== routeToken) { view.dispose?.(); return; }
    currentView = view;
    app.replaceChildren(view.node);
    document.title = view.title === 'Loupe' ? 'Loupe' : `${view.title} — Loupe`;
    if (keepPlace) {
      // the language was changed: stay where we were, on the language selector
      window.scrollTo(0, scrollY);
      document.querySelector('.language select')?.focus({ preventScroll: true });
    } else if (reason === 'boot') {
      // first page load: leave the focus where the browser put it, so the "skip to the content" link is still the first stop
      window.scrollTo(0, 0);
    } else {
      window.scrollTo(0, 0);
      focusHeading(app);
    }
  } catch (error) {
    console.error(error);
    app.replaceChildren(notice('danger', h('p', null, t('common.crash')), h('a', { class: 'btn btn-primary', href: '#/' }, t('common.home'))));
  }
}

function paintChrome() {
  const skip = document.querySelector('.skip-link');
  if (skip) skip.textContent = t('common.skip');
  const brand = document.querySelector('.brand');
  if (brand) brand.setAttribute('aria-label', t('common.brandHome'));
}

function showSaveProblem(failed) {
  if (!failed) {
    alerts.replaceChildren();
    return;
  }
  alerts.replaceChildren(notice('danger', h('p', null, t('common.saveFailed')), h('a', { class: 'btn btn-secondary', href: '#/work' }, t('work.link'))));
}

async function boot() {
  const notes = initStore();
  await initI18n(getLang());
  paintChrome();
  onLanguageChange(paintChrome);
  onSaveProblem(showSaveProblem);
  if (hasSaveFailed()) showSaveProblem(true);
  window.addEventListener('hashchange', () => route());
  startWellbeing({ navigate });
  // the "skip to the content" link must not change the address (the router would read it as a page)
  document.querySelector('.skip-link')?.addEventListener('click', (event) => {
    event.preventDefault();
    focusElement(app);
  });
  await route('boot');
  if (notes.legacyImported) toast(t('common.legacyBrought'), 'success');
  if (notes.future) toast(t('common.newerData'), 'info');
}

boot().catch((error) => {
  console.error(error);
  app.replaceChildren(h('p', { class: 'loading' }, 'Loupe could not start. Please reload the page.'));
});
