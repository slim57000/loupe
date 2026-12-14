// Saved data: schema, migrations, import and export. Pure functions, no DOM.
//
// Stored in localStorage under "loupe.v2":
//   { schema: 1, lang: "en" | null, work: { [objectId]: Work }, savedAt }
// Only text and choices are kept. No image is ever kept.

import { LEVELS, leadKey } from './evidence.js';
import { checkLeadUrl, checkNote, checkText, removePersonalData } from './safety.js';

export const STORAGE_KEY = 'loupe.v2';
export const LEGACY_STORAGE_KEY = 'loupe.items.v1';
export const CURRENT_SCHEMA = 1;

export const STATUSES = ['todo', 'doing', 'done', 'skipped'];
export const KINDS = ['package', 'clothing', 'toy', 'place', 'writing', 'unsure'];
export const STEPS = ['see', 'tools', 'found', 'ready'];

const MAX_WORK = 3000;
const MAX_LEADS = 20;

export function defaultData() {
  return { schema: CURRENT_SCHEMA, lang: null, work: {}, savedAt: null };
}

export function defaultWork(now = new Date().toISOString()) {
  return {
    status: 'todo',
    kind: null,
    common: false,
    words: '',
    brand: '',
    wordsChecked: false,
    leads: [],
    checked: {},
    shopCountry: '',
    details: { when: '', where: '' },
    nothing: false,
    legacyNote: '',
    step: 'see',
    ref: null,
    reportedAt: null,
    updatedAt: now
  };
}

const text = (value, max) => String(value ?? '').replace(/\r/g, '').trim().slice(0, max);
const oneLine = (value, max) => text(value, max).replace(/\s+/g, ' ');
// A short free text of the person (brand, place, date): kept only when it holds no e-mail, @name or phone number.
const guarded = (value, max) => {
  const clean = oneLine(value, max);
  return checkText(clean, { max }).ok ? clean : '';
};
const isoOr = (value, fallback) => (Number.isNaN(Date.parse(value)) ? fallback : new Date(Date.parse(value)).toISOString());

/** Make one lead safe. Returns null when it is not acceptable (bad address, person's page...). */
export function sanitizeLead(lead, index = 0, now = new Date().toISOString()) {
  if (!lead || typeof lead !== 'object') return null;
  const checked = checkLeadUrl(lead.url);
  if (!checked.ok) return null;
  const note = checkNote(lead.note);
  const country = String(lead.country ?? '').toUpperCase();
  return {
    id: oneLine(lead.id, 40) || `L${index}-${Date.now().toString(36)}`,
    url: checked.url,
    level: LEVELS.includes(lead.level) ? lead.level : 'unsure',
    country: /^[A-Z]{2}$/.test(country) ? country : '',
    note: note.ok ? note.text : '',
    addedAt: isoOr(lead.addedAt, now)
  };
}

/** Make one work record safe: unknown fields are dropped, values are clipped. */
export function sanitizeWork(input, now = new Date().toISOString()) {
  const base = defaultWork(now);
  const w = input && typeof input === 'object' ? input : {};
  const seenUrls = new Set();
  const leads = [];
  for (const [index, lead] of (Array.isArray(w.leads) ? w.leads : []).entries()) {
    const clean = sanitizeLead(lead, index, now);
    if (!clean || seenUrls.has(leadKey(clean.url))) continue;
    seenUrls.add(leadKey(clean.url));
    leads.push(clean);
    if (leads.length >= MAX_LEADS) break;
  }
  const checked = {};
  if (w.checked && typeof w.checked === 'object') {
    for (const [key, value] of Object.entries(w.checked).slice(0, 40)) {
      if (/^[\w.-]{1,40}$/.test(key) && value === true) checked[key] = true;
    }
  }
  const ref = w.ref && typeof w.ref === 'object' && w.ref.program && w.ref.reference
    ? { program: oneLine(w.ref.program, 20), reference: oneLine(w.ref.reference, 60) }
    : null;
  const shopCountry = String(w.shopCountry ?? '').toUpperCase();
  const words = removePersonalData(text(w.words, 1000)).slice(0, 1000);
  return {
    ...base,
    status: STATUSES.includes(w.status) ? w.status : base.status,
    kind: KINDS.includes(w.kind) ? w.kind : null,
    common: w.common === true,
    words,
    // old files have no such field: words that were already there count as checked by the person
    wordsChecked: w.wordsChecked === undefined ? Boolean(words) : w.wordsChecked === true,
    brand: guarded(w.brand, 60),
    leads,
    checked,
    shopCountry: /^[A-Z]{2}$/.test(shopCountry) ? shopCountry : '',
    details: { when: guarded(w.details?.when, 60), where: guarded(w.details?.where, 80) },
    nothing: w.nothing === true,
    legacyNote: text(w.legacyNote, 1000),
    step: STEPS.includes(w.step) ? w.step : base.step,
    ref,
    reportedAt: w.reportedAt ? isoOr(w.reportedAt, null) : null,
    updatedAt: isoOr(w.updatedAt, now)
  };
}

/** Make a whole data object safe. */
export function sanitizeData(input, now = new Date().toISOString()) {
  const base = defaultData();
  const d = input && typeof input === 'object' ? input : {};
  const work = {};
  if (d.work && typeof d.work === 'object' && !Array.isArray(d.work)) {
    for (const [id, value] of Object.entries(d.work).slice(0, MAX_WORK)) {
      if (!/^[a-z0-9][a-z0-9._-]{0,120}$/i.test(id)) continue;
      work[id] = sanitizeWork(value, now);
    }
  }
  const lang = String(d.lang ?? '').toLowerCase();
  return {
    schema: CURRENT_SCHEMA,
    lang: /^[a-z]{2,3}$/.test(lang) ? lang : null,
    work,
    savedAt: d.savedAt ? isoOr(d.savedAt, null) : null
  };
}

// Steps from one schema number to the next. Version 0 is data without a "schema" field.
export const MIGRATIONS = {
  0: (data) => ({ ...data, schema: 1 })
};

/**
 * Bring stored data up to the current schema.
 * Never throws. Returns { data, from, changed, future }.
 *  - future: the data comes from a NEWER Loupe; we read what we understand and the caller keeps a backup.
 */
export function migrate(raw, steps = MIGRATIONS, current = CURRENT_SCHEMA) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { data: defaultData(), from: null, changed: false, future: false };
  }
  const from = Number.isInteger(raw.schema) && raw.schema >= 0 ? raw.schema : 0;
  if (from > current) {
    return { data: sanitizeData(raw), from, changed: false, future: true };
  }
  let data = raw;
  for (let version = from; version < current; version += 1) {
    const step = steps[version];
    if (typeof step === 'function') {
      try {
        data = step(data) || data;
      } catch {
        // a failing step must never lose the data: keep going with what we have
      }
    }
  }
  return { data: sanitizeData({ ...data, schema: current }), from, changed: from !== current, future: false };
}

/** Parse the text stored in localStorage. Never throws. */
export function parseStored(textValue) {
  if (!textValue) return { data: defaultData(), from: null, changed: false, future: false, broken: false };
  try {
    return { ...migrate(JSON.parse(textValue)), broken: false };
  } catch {
    return { data: defaultData(), from: null, changed: false, future: false, broken: true };
  }
}

// ---------- export / import ----------

export function buildExport(data, now = new Date()) {
  return {
    app: 'Loupe',
    kind: 'my-work',
    format: 2,
    exportedAt: now.toISOString(),
    notice: 'Your notes and clues from Loupe. No picture is included.',
    data: { schema: CURRENT_SCHEMA, lang: data?.lang ?? null, work: data?.work ?? {} }
  };
}

export function exportFileName(now = new Date()) {
  return `loupe-my-work-${now.toISOString().slice(0, 10)}.json`;
}

const LEGACY_PROGRAMS = { traceObject: 'europol', identify2protect: 'dhs' };
const LEGACY_STATUS = { to_review: 'todo', lead_found: 'doing', reported: 'done' };

/** Id used by the list for an object of a program ("europol", "C46012025" -> "europol-c46012025"). */
export function objectIdFor(program, reference) {
  const slug = String(reference ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return slug ? `${program}-${slug}` : '';
}

/**
 * Best-effort import of the previous Loupe export ({ application: "Loupe", items: [...] }).
 * Only the program, the reference, the status and the free notes are kept. Anything else is ignored.
 */
export function importLegacy(items, now = new Date().toISOString()) {
  const work = {};
  let imported = 0;
  let skipped = 0;
  for (const item of Array.isArray(items) ? items : []) {
    const program = LEGACY_PROGRAMS[item?.program];
    const id = program ? objectIdFor(program, item.reference) : '';
    if (!id) {
      skipped += 1;
      continue;
    }
    const note = [item.notes, item.description].map((value) => text(value, 600)).filter(Boolean).join('\n');
    work[id] = sanitizeWork({
      status: LEGACY_STATUS[item.status] || 'todo',
      legacyNote: note,
      ref: { program, reference: item.reference },
      updatedAt: item.updatedAt || item.createdAt
    }, now);
    imported += 1;
  }
  return { work, imported, skipped };
}

/**
 * Read a file the person loaded. Never throws.
 * Returns { ok:true, kind:'v2'|'legacy', data, imported, skipped } or { ok:false, reason }.
 */
export function parseImport(content, now = new Date().toISOString()) {
  let json;
  try {
    json = JSON.parse(String(content ?? ''));
  } catch {
    return { ok: false, reason: 'not-readable' };
  }
  if (!json || typeof json !== 'object') return { ok: false, reason: 'unknown' };

  const v2 = json.app === 'Loupe' && json.data && typeof json.data === 'object' ? json.data
    : (json.work && typeof json.work === 'object' && !Array.isArray(json.work) ? json : null);
  if (v2) {
    const migrated = migrate(v2);
    const count = Object.keys(migrated.data.work).length;
    return { ok: true, kind: 'v2', data: migrated.data, imported: count, skipped: Math.max(0, Object.keys(v2.work || {}).length - count) };
  }

  const legacyItems = Array.isArray(json) ? json : (json.application === 'Loupe' && Array.isArray(json.items) ? json.items : null);
  if (legacyItems && legacyItems.some((item) => item && typeof item === 'object' && item.program)) {
    const result = importLegacy(legacyItems, now);
    if (!result.imported) return { ok: false, reason: 'nothing-usable' };
    return { ok: true, kind: 'legacy', data: { ...defaultData(), work: result.work }, imported: result.imported, skipped: result.skipped };
  }
  return { ok: false, reason: 'unknown' };
}

/** Merge two data objects: for the same object the most recently changed record wins; clues are joined. */
export function mergeData(current, incoming) {
  const out = sanitizeData(current);
  const other = sanitizeData(incoming);
  for (const [id, theirs] of Object.entries(other.work)) {
    const mine = out.work[id];
    if (!mine) {
      out.work[id] = theirs;
      continue;
    }
    const newer = Date.parse(theirs.updatedAt) > Date.parse(mine.updatedAt) ? theirs : mine;
    const older = newer === theirs ? mine : theirs;
    const urls = new Set(newer.leads.map((lead) => leadKey(lead.url)));
    const leads = [...newer.leads];
    for (const lead of older.leads) {
      if (!urls.has(leadKey(lead.url)) && leads.length < MAX_LEADS) leads.push(lead);
    }
    out.work[id] = { ...newer, leads, legacyNote: newer.legacyNote || older.legacyNote };
  }
  out.lang = out.lang || other.lang;
  return out;
}

/** Find the saved work of an object of the list: by id first, then by program and reference. */
export function lookupWork(workMap, object) {
  if (!workMap || !object) return null;
  if (workMap[object.id]) return { id: object.id, work: workMap[object.id] };
  const ref = String(object.reference ?? '').toLowerCase();
  if (!ref) return null;
  for (const [id, work] of Object.entries(workMap)) {
    if (work.ref && work.ref.program === object.program && String(work.ref.reference).toLowerCase() === ref) {
      return { id, work };
    }
  }
  return null;
}
