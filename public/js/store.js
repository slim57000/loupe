// What the volunteer has done, kept on this device (localStorage "loupe.v2").
// Automatic saving. Nothing is sent anywhere. No picture is kept.

import {
  STORAGE_KEY, LEGACY_STORAGE_KEY, parseStored, defaultData, defaultWork, sanitizeWork,
  buildExport, parseImport, mergeData, lookupWork, importLegacy, exportFileName
} from './lib/schema.js';

let data = defaultData();
let saveTimer = null;
let saveFailed = false;
let futureData = false;
const listeners = new Set();
const saveListeners = new Set();

function readRaw(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage blocked (private mode...)
  }
}

/** Load saved data once at start. Never throws. Returns notes for the interface. */
export function initStore() {
  const notes = { legacyImported: 0, broken: false, future: false };
  const stored = readRaw(STORAGE_KEY);
  const parsed = parseStored(stored);
  data = parsed.data;
  notes.broken = parsed.broken;
  notes.future = parsed.future;
  futureData = parsed.future;

  if (stored && (parsed.broken || parsed.future || parsed.changed)) {
    // keep the original text once, so nothing is lost by a migration or a newer version
    try {
      if (!readRaw(`${STORAGE_KEY}.backup`)) localStorage.setItem(`${STORAGE_KEY}.backup`, stored);
    } catch { /* storage full */ }
  }

  if (!stored) {
    // first start of this version: bring along what the previous Loupe kept on this device
    const old = readRaw(LEGACY_STORAGE_KEY);
    if (old) {
      try {
        const items = JSON.parse(old);
        const result = importLegacy(Array.isArray(items) ? items : []);
        if (result.imported) {
          data = { ...data, work: result.work };
          notes.legacyImported = result.imported;
          scheduleSave();
        }
      } catch { /* unknown format: ignore */ }
    }
  } else if (parsed.changed) {
    scheduleSave();
  }
  return notes;
}

export const getData = () => data;
export const getLang = () => data.lang;
export const hasSaveFailed = () => saveFailed;

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function onSaveProblem(listener) {
  saveListeners.add(listener);
  return () => saveListeners.delete(listener);
}

function emit() {
  for (const listener of listeners) listener();
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}

/** Write to the device now. Returns true when it worked. */
export function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (futureData) return true; // never overwrite data written by a newer Loupe
  try {
    data.savedAt = new Date().toISOString();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    if (saveFailed) {
      saveFailed = false;
      for (const listener of saveListeners) listener(false);
    }
    return true;
  } catch {
    if (!saveFailed) {
      saveFailed = true;
      for (const listener of saveListeners) listener(true);
    }
    return false;
  }
}

window.addEventListener('pagehide', () => { if (saveTimer) saveNow(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && saveTimer) saveNow(); });

export function setLang(code) {
  data.lang = code;
  scheduleSave();
}

// ---------- work on objects ----------

/** Saved work of an object (a fresh, empty one when there is none yet; not stored until changed). */
export function getWork(object) {
  const found = lookupWork(data.work, object);
  return found ? found.work : defaultWork();
}

export function hasWork(object) {
  return Boolean(lookupWork(data.work, object));
}

/**
 * Change the work of an object. patch: an object, or a function (work) => patch.
 * Returns the new work.
 */
export function updateWork(object, patch) {
  const found = lookupWork(data.work, object);
  const id = found ? found.id : object.id;
  const current = found ? found.work : defaultWork();
  const changes = typeof patch === 'function' ? patch(current) : patch;
  const next = sanitizeWork({
    ...current,
    ...changes,
    ref: current.ref || { program: object.program, reference: object.reference },
    updatedAt: new Date().toISOString()
  });
  data.work[id] = next;
  scheduleSave();
  emit();
  return next;
}

/** Personal state of an object: todo, doing, done or skipped. */
export function statusOf(object) {
  const found = lookupWork(data.work, object);
  return found ? found.work.status : 'todo';
}

export function counts() {
  const result = { todo: 0, doing: 0, done: 0, skipped: 0, total: 0 };
  for (const work of Object.values(data.work)) {
    result[work.status] = (result[work.status] || 0) + 1;
    result.total += 1;
  }
  return result;
}

// ---------- files ----------

/** The text of the file "Save my work". */
export function exportText(now = new Date()) {
  return JSON.stringify(buildExport(data, now), null, 2);
}

export { exportFileName };

/**
 * Load a file. Never throws. Returns { ok:true, kind, imported, skipped } or { ok:false, reason }.
 * The loaded work is joined with the current one (the most recent record wins).
 */
export function importText(content) {
  const result = parseImport(content);
  if (!result.ok) return result;
  data = mergeData(data, result.data);
  futureData = false;
  saveNow();
  emit();
  return { ok: true, kind: result.kind, imported: result.imported, skipped: result.skipped };
}

/** Erase everything kept on this device. */
export function eraseAll() {
  const lang = data.lang;
  data = { ...defaultData(), lang };
  futureData = false;
  saveNow();
  try {
    localStorage.removeItem(`${STORAGE_KEY}.backup`);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch { /* nothing to do */ }
  emit();
}
