// Language choice and translation lookup. Pure functions, no DOM.

export const DEFAULT_LANG = 'en';

/** "fr-CA" -> "fr" */
export function baseOf(tag) {
  return String(tag ?? '').trim().toLowerCase().split(/[-_]/)[0];
}

/**
 * Choose the language to show.
 *  1. the choice the person made before, if we still have that language;
 *  2. the first language of the browser (in its own order of preference) that we have;
 *  3. English.
 * available: array of codes, e.g. ["en", "fr", "es"].
 */
export function pickLanguage({ stored, preferred, available }) {
  const have = new Set((available || []).map((code) => String(code).toLowerCase()));
  if (!have.has(DEFAULT_LANG)) have.add(DEFAULT_LANG);
  const storedBase = String(stored ?? '').trim().toLowerCase();
  if (storedBase && have.has(storedBase)) return storedBase;
  for (const tag of preferred || []) {
    const code = baseOf(tag);
    if (code && have.has(code)) return code;
  }
  return DEFAULT_LANG;
}

/** Replace {name} in a text. Unknown names stay visible so a typo is easy to spot. */
export function interpolate(template, params) {
  const text = String(template ?? '');
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) => (params[name] === undefined || params[name] === null ? match : String(params[name])));
}

/** Plural form name for a number ("one", "other", "few"...). */
export function pluralCategory(lang, count) {
  try {
    return new Intl.PluralRules(lang).select(count);
  } catch {
    return count === 1 ? 'one' : 'other';
  }
}

/**
 * Build a translator.
 * catalogs: { en: {...}, fr: {...} }. A key missing in the chosen language falls back to English;
 * a key missing everywhere is shown as is (never a blank).
 */
export function makeTranslator({ lang, catalogs }) {
  const chosen = catalogs?.[lang] || {};
  const english = catalogs?.[DEFAULT_LANG] || {};
  const lookup = (key) => {
    if (Object.prototype.hasOwnProperty.call(chosen, key) && chosen[key] !== '') return chosen[key];
    if (Object.prototype.hasOwnProperty.call(english, key)) return english[key];
    return undefined;
  };
  const t = (key, params) => {
    const found = lookup(key);
    return interpolate(found === undefined ? key : found, params);
  };
  // tn("list.count", 3) -> "list.count.one" / "list.count.other" with {n}
  const tn = (key, count, params) => {
    const category = pluralCategory(lang, count);
    const exact = lookup(`${key}.${category}`);
    const other = lookup(`${key}.other`);
    const found = exact !== undefined ? exact : other;
    return interpolate(found === undefined ? key : found, { n: count, ...params });
  };
  const has = (key) => lookup(key) !== undefined;
  return { t, tn, has };
}
