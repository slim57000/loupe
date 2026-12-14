// Small pieces shared by several screens.

import { h, icon } from './dom.js';
import { t, getLanguage, getLanguages, setLanguage, countryName } from './i18n.js';
import { setLang } from './store.js';
import { HOTLINES } from './lib/hotlines.js';
import { emergencyNumbers } from './lib/help.js';
import { officialTitle } from './lib/objects.js';

let uid = 0;
export const nextId = (prefix = 'id') => `${prefix}-${++uid}`;

/** A link that opens another website in a new tab, with a spoken hint. */
export function externalLink({ label, href, className = 'btn btn-secondary', onClick, showIcon = true }) {
  return h('a', {
    class: className,
    href,
    target: '_blank',
    rel: 'noopener noreferrer',
    onClick
  }, label, showIcon ? icon('external', 'icon icon-small') : null, h('span', { class: 'sr-only' }, ` ${t('common.newTab')}`));
}

/** The language selector. Driven by i18n/index.json. */
export function languagePicker(onChanged) {
  const id = nextId('language');
  const select = h('select', {
    id,
    class: 'select',
    onChange: async () => {
      const code = await setLanguage(select.value);
      setLang(code);
      onChanged?.(code);
    }
  }, getLanguages().map((entry) => h('option', { value: entry.code, lang: entry.code }, entry.nativeName)));
  select.value = getLanguage();
  return h('div', { class: 'language' }, h('label', { for: id }, icon('globe'), h('span', null, t('lang.label'))), select);
}

/** A coloured message box. kind: info | warning | success | danger */
export function notice(kind, ...children) {
  const role = kind === 'danger' || kind === 'warning' ? 'alert' : 'status';
  return h('div', { class: `notice notice-${kind}`, role }, ...children);
}

const STATUS_CLASS = { todo: 'chip-todo', doing: 'chip-doing', done: 'chip-done', skipped: 'chip-skipped' };

export function statusChip(status) {
  return h('span', { class: `chip ${STATUS_CLASS[status] || ''}` }, t(`status.${status}`));
}

/** The progress dots of the guided sheet. */
export function stepper(current, total, labels) {
  return h('ol', { class: 'stepper', 'aria-label': t('sheet.progress', { current, total }) },
    labels.map((label, index) => h('li', {
      class: `stepper-item${index + 1 === current ? ' is-current' : ''}${index + 1 < current ? ' is-done' : ''}`,
      'aria-current': index + 1 === current ? 'step' : null
    }, h('span', { class: 'stepper-dot' }, index + 1 < current ? icon('check', 'icon icon-tiny') : String(index + 1)), h('span', { class: 'stepper-label' }, label))));
}

/** Show a text for a short time in a corner (also read aloud). */
export function toast(message, kind = 'success') {
  const host = document.getElementById('toasts');
  if (!host) return;
  const node = h('div', { class: `toast toast-${kind}` }, message);
  host.append(node);
  setTimeout(() => node.remove(), 6000);
}

export function pageHeading(text, className = 'page-title') {
  return h('h1', { class: className, tabindex: '-1', 'data-heading': '' }, text);
}

/**
 * A group of big answers (radio buttons shown as cards).
 * options: [{ value, title, hint, iconName }]
 */
export function choiceGroup({ name, legend, options, value, onChange, hintId }) {
  const fieldset = h('fieldset', { class: 'choices', 'aria-describedby': hintId || null },
    h('legend', { class: 'choices-legend' }, legend),
    options.map((option) => {
      const id = nextId(`${name}-${option.value}`);
      const input = h('input', {
        type: 'radio', id, name, value: option.value, checked: option.value === value,
        onChange: () => onChange(option.value)
      });
      return h('label', { class: 'choice', for: id },
        input,
        option.iconName ? h('span', { class: 'choice-icon' }, icon(option.iconName)) : null,
        h('span', { class: 'choice-main' },
          h('span', { class: 'choice-title' }, option.title),
          option.hint ? h('span', { class: 'choice-hint' }, option.hint) : null));
    }));
  return fieldset;
}

/** The question at the top of a step of the guided sheet. */
export function stepHeading(text) {
  return h('h2', { class: 'step-title', tabindex: '-1', 'data-heading': '' }, text);
}

/**
 * A text that comes from the official sources (a title, a program name): it is written in English,
 * so it is marked as English and is never put inside a sentence of another language.
 */
export function foreign(text, className = null) {
  return h('span', { lang: 'en', class: className }, text);
}

/** What to call an object on screen: the official title, or its reference when the title was only guessed. */
export function objectName(object) {
  const title = officialTitle(object);
  if (title) return title;
  return object?.reference ? t('list.untitledRef', { reference: object.reference }) : t('list.untitled');
}

/**
 * The numbers to call in immediate danger: the four of them, the one of the region of the browser first.
 * They do not depend on the program of the object (a person may look at an object of another country).
 */
function emergencyList() {
  const languages = typeof navigator !== 'undefined' && navigator.languages?.length ? navigator.languages : [getLanguage()];
  return h('ul', { class: 'emergency-list' }, emergencyNumbers(languages).map((group) =>
    h('li', null, h('strong', { class: 'emergency-number' }, group.number), ' ', group.regions.map((code) => countryName(code)).join(', '))));
}

/**
 * "If you see something shocking or a child in danger": what to do (do not save, forward or share it, leave
 * the page, report it), the emergency numbers and the hotlines. Only the home page of each organization
 * is linked, so no address goes stale.
 * compact: only the advice and the numbers. id: so that a link elsewhere on the page can lead here.
 */
export function helpBlock({ program = null, compact = false, id = null } = {}) {
  const titleId = nextId('help');
  return h('section', { class: 'panel help-box', id: id || null, tabindex: id ? '-1' : null, 'aria-labelledby': titleId },
    h('h2', { id: titleId, class: 'help-title' }, icon('heart'), h('span', null, t('help.title'))),
    h('p', null, t('help.text')),
    h('p', { class: 'help-emergency' }, t('help.emergency.line')),
    emergencyList(),
    compact ? null : [
      program?.pageUrl ? h('p', null, externalLink({ label: t('list.openOfficial'), href: program.pageUrl, className: 'btn btn-secondary' })) : null,
      h('p', { class: 'muted' }, t('help.hotlines')),
      h('ul', { class: 'button-row' }, HOTLINES.map((line) => h('li', null, externalLink({ label: t(`hotline.${line.id}.short`), href: line.url, className: 'btn btn-secondary' }))))
    ]);
}

/**
 * A short line and a button at the top of a step, leading to the help block lower on the same page.
 * (A button and not a "#id" link: the address bar of the app is the router.)
 */
export function helpShortcut(targetId) {
  const go = () => {
    const target = document.getElementById(targetId);
    if (!target) return;
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    target.focus({ preventScroll: true });
  };
  return h('div', { class: 'help-short' },
    h('p', null, t('help.short')),
    h('button', { type: 'button', class: 'btn btn-secondary', onClick: go }, icon('heart'), t('help.shortLink')));
}

/** The reminder under every free field: no name of a person, no contact details. */
export function noNameHint() {
  return h('p', { class: 'field-hint warn-hint' }, icon('warning', 'icon icon-small'), t('found.noteWarning'));
}
