// Talking to the server: the list of objects and the brand check. Nothing else.
// The last good list is kept on the device, so the list still opens without a connection.

import { isSensitive } from './lib/objects.js';

const CACHE_KEY = 'loupe.objects.v1';
const LIST_TIMEOUT_MS = 15000;
const BRAND_TIMEOUT_MS = 12000;

let shared = null; // { data, source, savedAt }
let pending = null;

export class ApiError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code; // 'offline' | 'server' | 'bad' | 'timeout' | 'limit' | 'busy'
  }
}

async function getJson(path, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(path, { headers: { Accept: 'application/json' }, signal: controller.signal });
    if (response.status === 429) throw new ApiError('limit');
    if (response.status === 503) throw new ApiError('busy'); // the server's queue is full: patience
    if (!response.ok) throw new ApiError('server', String(response.status));
    try {
      return await response.json();
    } catch {
      throw new ApiError('bad');
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error?.name === 'AbortError') throw new ApiError('timeout');
    throw new ApiError(navigator.onLine === false ? 'offline' : 'server');
  } finally {
    clearTimeout(timer);
  }
}

const textOrEmpty = (value, max = 300) => (typeof value === 'string' ? value.slice(0, max) : '');

function cleanTip(tip) {
  const t = tip && typeof tip === 'object' ? tip : {};
  return {
    kind: textOrEmpty(t.kind, 20),
    url: /^https:\/\//i.test(t.url || '') ? t.url : '',
    phone: textOrEmpty(t.phone, 40) || null,
    email: textOrEmpty(t.email, 200) || null
  };
}

/** Check the shape of the list; keep only what the interface uses. Throws ApiError('bad') when unusable. */
export function normalizeSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || raw.schema !== 1 || !Array.isArray(raw.programs) || !Array.isArray(raw.objects)) {
    throw new ApiError('bad');
  }
  const programs = raw.programs
    .filter((p) => p && typeof p.id === 'string' && /^[a-z0-9_-]{1,30}$/.test(p.id))
    .map((p) => ({
      id: p.id,
      name: textOrEmpty(p.name, 120),
      agency: textOrEmpty(p.agency, 120),
      region: textOrEmpty(p.region, 40),
      pageUrl: /^https:\/\//i.test(p.pageUrl || '') ? p.pageUrl : '',
      tip: cleanTip(p.tip),
      linkOnly: p.linkOnly === true,
      status: ['ok', 'stale', 'error', 'link-only'].includes(p.status) ? p.status : 'ok',
      lastOk: textOrEmpty(p.lastOk, 40) || null,
      count: Number.isFinite(p.count) ? p.count : 0
    }));
  const objects = raw.objects
    .filter((o) => o && typeof o.id === 'string' && /^[a-z0-9][a-z0-9._-]{0,120}$/i.test(o.id) && typeof o.program === 'string')
    .map((o) => ({
      id: o.id,
      program: o.program,
      reference: textOrEmpty(o.reference, 60),
      title: textOrEmpty(o.title, 120),
      description: textOrEmpty(o.description, 1500),
      // false when the title is the one written on the official page, true when the server guessed it
      titleGuessed: o.titleGuessed === true || o.titleSource === 'guessed' || o.titleSource === 'inferred',
      sensitive: isSensitive(o),
      pageUrl: /^https:\/\//i.test(o.pageUrl || '') ? o.pageUrl : '',
      imageUrl: /^https:\/\//i.test(o.imageUrl || '') ? o.imageUrl : '',
      image: typeof o.image === 'string' && o.image.startsWith('/') && !o.image.startsWith('//') ? o.image : '',
      tip: cleanTip(o.tip),
      firstSeen: textOrEmpty(o.firstSeen, 40) || null,
      removedAt: textOrEmpty(o.removedAt, 40) || null,
      state: ['new', 'active', 'removed'].includes(o.state) ? o.state : 'active'
    }));
  return { generatedAt: textOrEmpty(raw.generatedAt, 40) || null, programs, objects };
}

function readCache() {
  try {
    const stored = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (!stored?.data) return null;
    return { data: normalizeSnapshot({ schema: 1, ...stored.data }), savedAt: stored.savedAt || null };
  } catch {
    return null;
  }
}

function writeCache(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), data }));
  } catch {
    // storage full: the list simply will not be available offline
  }
}

/**
 * Get the list. Returns { data, source: 'network' | 'cache', savedAt }.
 * With no connection the saved list is returned (source "cache"); with nothing saved an ApiError is thrown.
 */
export function loadObjects({ force = false } = {}) {
  if (shared && !force) return Promise.resolve(shared);
  if (pending) return pending;
  pending = (async () => {
    try {
      const raw = await getJson('/api/objects', LIST_TIMEOUT_MS);
      const data = normalizeSnapshot(raw);
      writeCache(raw);
      shared = { data, source: 'network', savedAt: new Date().toISOString() };
      return shared;
    } catch (error) {
      const cached = readCache();
      if (cached) {
        // reason: why the saved list is shown ('offline', 'server', 'limit', 'timeout', 'bad')
        shared = { data: cached.data, source: 'cache', savedAt: cached.savedAt, reason: error instanceof ApiError ? error.code : 'server' };
        return shared;
      }
      throw error instanceof ApiError ? error : new ApiError('server');
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/** Brand check (Wikidata and Open Food Facts through our server). */
export async function lookupBrand(query) {
  const q = String(query ?? '').trim().slice(0, 80);
  if (!q) throw new ApiError('bad');
  const raw = await getJson(`/api/brand?q=${encodeURIComponent(q)}`, BRAND_TIMEOUT_MS);
  // the contract: "matches" is a list and "openFacts" is an object or null, never absent. An empty or odd
  // answer (a page of a proxy, "{}", "null") is "we could not check", never "nothing found".
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.matches) || raw.openFacts === undefined) {
    throw new ApiError('bad');
  }
  const matches = raw.matches.slice(0, 3).map((m) => ({
    label: textOrEmpty(m?.label, 100),
    description: textOrEmpty(m?.description, 200),
    originCountries: (Array.isArray(m?.originCountries) ? m.originCountries : []).map((c) => textOrEmpty(c, 60)).filter(Boolean).slice(0, 4),
    source: textOrEmpty(m?.source, 30) || 'wikidata'
  })).filter((m) => m.label);
  const facts = raw.openFacts && typeof raw.openFacts === 'object' && !Array.isArray(raw.openFacts) ? raw.openFacts : null;
  // a partly failed check ("warnings", "incomplete", or no answer from Open Food Facts: openFacts null)
  // is NOT the same as "nothing found"
  const warnings = (Array.isArray(raw.warnings) ? raw.warnings : []).map((w) => textOrEmpty(w, 60)).filter(Boolean).slice(0, 5);
  const list = (value) => (Array.isArray(value) ? value.map((v) => textOrEmpty(v, 60)).filter(Boolean).slice(0, 8) : []);
  return {
    query: q,
    incomplete: warnings.length > 0 || raw.incomplete === true || facts === null,
    warnings,
    matches,
    openFacts: facts ? {
      countriesSold: list(facts.countriesSold),
      stores: list(facts.stores),
      manufacturingPlaces: list(facts.manufacturingPlaces)
    } : null
  };
}
