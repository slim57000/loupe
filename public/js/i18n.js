// Language loading for the interface. The choice of the language itself is in lib/lang.js (tested).

import { DEFAULT_LANG, makeTranslator, pickLanguage } from './lib/lang.js';

const FALLBACK_INDEX = [{ code: 'en', nativeName: 'English' }];

let languages = FALLBACK_INDEX;
let currentLang = DEFAULT_LANG;
let translator = makeTranslator({ lang: DEFAULT_LANG, catalogs: {} });
const catalogs = {};
const listeners = new Set();

async function fetchJson(path) {
  const response = await fetch(new URL(path, document.baseURI), { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

async function loadCatalog(code) {
  if (catalogs[code]) return catalogs[code];
  try {
    const data = await fetchJson(`i18n/${code}.json`);
    catalogs[code] = data && typeof data === 'object' ? data : {};
  } catch {
    catalogs[code] = {};
  }
  return catalogs[code];
}

function rebuild() {
  translator = makeTranslator({ lang: currentLang, catalogs });
  document.documentElement.lang = currentLang;
}

/** Read the list of languages, pick one and load it. Never throws. */
export async function initI18n(storedLang) {
  try {
    const index = await fetchJson('i18n/index.json');
    const valid = (Array.isArray(index) ? index : []).filter((entry) => entry && /^[a-z]{2,3}$/.test(entry.code) && entry.nativeName);
    if (valid.length) languages = valid;
  } catch {
    languages = FALLBACK_INDEX;
  }
  if (!languages.some((entry) => entry.code === DEFAULT_LANG)) languages = [...FALLBACK_INDEX, ...languages];
  currentLang = pickLanguage({
    stored: storedLang,
    preferred: navigator.languages?.length ? navigator.languages : [navigator.language],
    available: languages.map((entry) => entry.code)
  });
  await Promise.all([loadCatalog(DEFAULT_LANG), loadCatalog(currentLang)]);
  rebuild();
  return currentLang;
}

/** Switch language (keeps English as the fallback). Returns the language really used. */
export async function setLanguage(code) {
  const next = languages.some((entry) => entry.code === code) ? code : DEFAULT_LANG;
  await loadCatalog(next);
  currentLang = next;
  rebuild();
  for (const listener of listeners) listener(currentLang);
  return currentLang;
}

export const t = (key, params) => translator.t(key, params);
export const tn = (key, count, params) => translator.tn(key, count, params);
export const getLanguage = () => currentLang;
export const getLanguages = () => languages;
export const onLanguageChange = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

/** "14 Dec 2026" in the language of the person. */
export function formatDate(value) {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return '';
  try {
    return new Intl.DateTimeFormat(currentLang, { dateStyle: 'medium' }).format(new Date(time));
  } catch {
    return new Date(time).toLocaleDateString();
  }
}

/** Country name in the language of the person ("DE" -> "Germany"). */
export function countryName(code) {
  const upper = String(code || '').toUpperCase();
  if (upper === 'XX') return t('country.worldwide');
  try {
    return new Intl.DisplayNames([currentLang], { type: 'region' }).of(upper) || upper;
  } catch {
    return upper;
  }
}
