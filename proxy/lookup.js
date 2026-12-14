'use strict';

// Deux petites recherches gratuites, sans clé :
//   GET /api/brand?q=<marque>      Wikidata (marque / entreprise vérifiée) + Open Food Facts
//   GET /api/barcode/:code         somme de contrôle GTIN puis Open Food / Products / Beauty Facts
//
// Garde-fous : jamais plus d'une requête par seconde et par hôte amont (file d'attente bornée), et pour
// la recherche Open Food Facts au plus 8 par minute (quota publié : 10 par minute pour la recherche, 100
// pour les fiches produit) ; une réponse attendue plus de 15 s est abandonnée proprement (503 + Retry-After) ;
// cache mémoire, requêtes identiques fusionnées, aucune personne (une entité « humain » est écartée),
// aucun compte ni pseudo (une requête contenant @ ou une adresse web est refusée), aucun caractère
// invisible ou de contrôle Unicode (inversion bidi, largeur nulle).

const express = require('express');
const { HttpError, createHostPolicy, fetchBounded } = require('./http');
const { cleanText } = require('./parsers');
const { createCache, createGate, createHostPacer } = require('./limits');

const HOUR = 3600_000;
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const OPEN_FACTS = [
  { host: 'world.openfoodfacts.org', source: 'openfoodfacts' },
  { host: 'world.openproductsfacts.org', source: 'openproductsfacts' },
  { host: 'world.openbeautyfacts.org', source: 'openbeautyfacts' }
];

// Classes Wikidata acceptées comme « marque ou entreprise » (directement ou via « sous-classe de »).
const BRAND_CLASSES = new Set([
  'Q431289', // brand
  'Q167270', // trademark
  'Q4830453', // business
  'Q783794', // company
  'Q6881511', // enterprise
  'Q167037', // corporation
  'Q891723', // public company
  'Q161726' // multinational corporation
]);
const HUMAN_CLASS = 'Q5';
// La recherche Open Food Facts est facultative : si son quota l'obliger à attendre plus de 5 s, on s'en passe (réponse signalée incomplète).
const SEARCH_START_WITHIN_MS = 5000;

// ------------------------------------------------------------------ validations

function validateGtin(code) {
  if (typeof code !== 'string' || !/^\d+$/.test(code)) return { valid: false, reason: 'not_digits' };
  if (![8, 12, 13].includes(code.length)) return { valid: false, reason: 'bad_length' };
  const digits = code.split('').map(Number);
  const check = digits.pop();
  let sum = 0;
  let weight = 3;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    sum += digits[index] * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10 === check ? { valid: true } : { valid: false, reason: 'bad_checksum' };
}

// Retourne la requête normalisée ou null si elle est refusée.
function normalizeBrandQuery(value) {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (text.length < 2 || text.length > 80) return null;
  if (/[\u0000-\u001f\u007f<>{}\\]/.test(text)) return null;
  // Contrôles et caractères de format Unicode (U+202E inversion de sens, U+200B largeur nulle, soft hyphen...).
  if (/\p{C}/u.test(text)) return null;
  if (!/[\p{L}\p{N}]/u.test(text)) return null;
  // Ni compte, ni pseudo, ni adresse web.
  if (text.includes('@') || /:\/\//.test(text) || /^www\./i.test(text) || /^[#]/.test(text)) return null;
  return text;
}

function slugify(text) {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function tagValues(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((tag) => String(tag || '').replace(/^[a-z]{2,3}:/, '').trim().toLowerCase())
    .filter((tag) => /^[a-z0-9][a-z0-9 -]{0,60}$/.test(tag));
}

function topCounts(lists, limit = 10) {
  const counts = new Map();
  for (const list of lists) for (const value of new Set(list)) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([value]) => value);
}

function claimIds(entity, property) {
  const claims = entity?.claims?.[property];
  if (!Array.isArray(claims)) return [];
  return claims
    .filter((claim) => claim?.rank !== 'deprecated')
    .map((claim) => claim?.mainsnak?.datavalue?.value?.id)
    .filter((id) => /^Q\d{1,12}$/.test(String(id)));
}

// ------------------------------------------------------------------ service

function createLookup({
  fetchImpl,
  now = Date.now,
  minIntervalMs = 1000,
  // Recherche Open Food Facts : quota publié le plus strict (10 requêtes/minute). 0 = sans plafond (tests, minIntervalMs 0).
  searchPerMinute = minIntervalMs > 0 ? 8 : 0,
  concurrency = 4,
  maxQueue = 6,
  maxWaitMs = 15_000,
  timeoutMs = 8000,
  wait
} = {}) {
  const policy = createHostPolicy({ exact: ['www.wikidata.org', ...OPEN_FACTS.map((base) => base.host)] });
  const pacer = createHostPacer({ minIntervalMs, now, ...(wait ? { wait } : {}) });
  const searchPacer = createHostPacer({ minIntervalMs, maxPerWindow: searchPerMinute, windowMs: 60_000, maxQueuePerHost: 3, now, ...(wait ? { wait } : {}) });
  const gate = createGate({ max: concurrency, maxQueue });
  const cache = createCache({ maxEntries: 1000, now });

  // Une recherche attendue plus de `maxWaitMs` (file, cadence, réseau) est abandonnée : 503 « occupé », jamais un chargement sans fin.
  async function withDeadline(task) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new HttpError('busy', 'Serveur occupé.', { status: 503 })), maxWaitMs);
    try {
      return await gate.run(() => task(controller.signal), { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function getJson(url, { accept404 = false, signal, search = false } = {}) {
    const parsed = policy.check(url);
    const result = await (search ? searchPacer : pacer).schedule(parsed.hostname, () => fetchBounded(parsed.toString(), {
      policy,
      maxBytes: 4 * 1024 * 1024,
      timeoutMs,
      maxRedirects: 2,
      signal,
      fetchImpl,
      acceptStatuses: accept404 ? [404] : [],
      headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' }
    }), { signal, startWithinMs: search ? SEARCH_START_WITHIN_MS : 0 });
    if (result.status === 404) return null;
    try {
      const data = JSON.parse(result.body.toString('utf8'));
      return data && typeof data === 'object' ? data : null;
    } catch {
      throw new HttpError('bad_json', 'Réponse invalide.');
    }
  }

  function wikidataUrl(params) {
    const url = new URL(WIKIDATA_API);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    url.searchParams.set('format', 'json');
    return url.toString();
  }

  // --------------------------------------------------------------- Wikidata

  async function wikidataBrands(query, signal) {
    const search = await getJson(wikidataUrl({
      action: 'wbsearchentities', search: query, language: 'en', uselang: 'en', type: 'item', limit: '5'
    }), { signal });
    const ids = (search?.search || []).map((hit) => hit?.id).filter((id) => /^Q\d{1,12}$/.test(String(id))).slice(0, 5);
    if (!ids.length) return [];
    const detail = await getJson(wikidataUrl({
      action: 'wbgetentities', ids: ids.join('|'), props: 'labels|descriptions|claims', languages: 'en'
    }), { signal });
    const candidates = ids.map((id) => detail?.entities?.[id]).filter((entity) => entity && !entity.missing);

    // Jamais de personne : une entité « humain » est écartée quoi qu'elle porte comme nom.
    const usable = candidates.filter((entity) => !claimIds(entity, 'P31').includes(HUMAN_CLASS));
    const qualified = new Set();
    const toCheck = new Set();
    for (const entity of usable) {
      const classes = claimIds(entity, 'P31');
      if (classes.some((id) => BRAND_CLASSES.has(id))) qualified.add(entity.id);
      else classes.slice(0, 8).forEach((id) => toCheck.add(id));
    }
    // Un niveau « sous-classe de » : « clothing brand » est une sous-classe de « brand ».
    const parents = new Map();
    const classIds = [...toCheck].slice(0, 20);
    if (classIds.length && usable.some((entity) => !qualified.has(entity.id))) {
      const classes = await getJson(wikidataUrl({ action: 'wbgetentities', ids: classIds.join('|'), props: 'claims', languages: 'en' }), { signal });
      for (const id of classIds) parents.set(id, claimIds(classes?.entities?.[id], 'P279'));
    }
    for (const entity of usable) {
      if (qualified.has(entity.id)) continue;
      const hit = claimIds(entity, 'P31').some((id) => (parents.get(id) || []).some((parent) => BRAND_CLASSES.has(parent)));
      if (hit) qualified.add(entity.id);
    }
    const matches = usable.filter((entity) => qualified.has(entity.id)).slice(0, 3);
    if (!matches.length) return [];

    const countryIdsByEntity = new Map(matches.map((entity) => {
      const origin = claimIds(entity, 'P495');
      return [entity.id, (origin.length ? origin : claimIds(entity, 'P17')).slice(0, 3)];
    }));
    const countryIds = [...new Set([...countryIdsByEntity.values()].flat())];
    const labels = new Map();
    if (countryIds.length) {
      const countries = await getJson(wikidataUrl({ action: 'wbgetentities', ids: countryIds.join('|'), props: 'labels', languages: 'en' }), { signal });
      for (const id of countryIds) {
        const label = cleanText(countries?.entities?.[id]?.labels?.en?.value, 80);
        if (label) labels.set(id, label);
      }
    }
    return matches.map((entity) => ({
      label: cleanText(entity.labels?.en?.value, 120) || entity.id,
      wikidataId: entity.id,
      description: cleanText(entity.descriptions?.en?.value, 200),
      originCountries: (countryIdsByEntity.get(entity.id) || []).map((id) => labels.get(id)).filter(Boolean),
      source: 'wikidata'
    }));
  }

  // --------------------------------------------------------------- Open Food Facts (marque)

  async function openFactsBrand(query, signal) {
    const slug = slugify(query);
    if (!slug) return { countriesSold: [], stores: [], manufacturingPlaces: [], productCount: 0, source: 'openfoodfacts' };
    const url = new URL(`https://${OPEN_FACTS[0].host}/api/v2/search`);
    url.searchParams.set('brands_tags', slug);
    url.searchParams.set('fields', 'countries_tags,stores_tags,manufacturing_places,manufacturing_places_tags');
    url.searchParams.set('page_size', '50');
    const data = await getJson(url.toString(), { signal, search: true });
    const products = Array.isArray(data?.products) ? data.products.filter((item) => item && typeof item === 'object') : [];
    const places = products.map((product) => {
      const tags = tagValues(product.manufacturing_places_tags);
      if (tags.length) return tags;
      return String(product.manufacturing_places || '').split(',').map((part) => cleanText(part, 60).toLowerCase()).filter(Boolean);
    });
    return {
      countriesSold: topCounts(products.map((product) => tagValues(product.countries_tags))),
      stores: topCounts(products.map((product) => tagValues(product.stores_tags))),
      manufacturingPlaces: topCounts(places),
      productCount: products.length,
      source: 'openfoodfacts'
    };
  }

  // --------------------------------------------------------------- API

  async function brand(rawQuery) {
    const query = normalizeBrandQuery(rawQuery);
    if (!query) throw new HttpError('invalid_query', 'Requête invalide.', { status: 400 });
    return cache.remember(`brand:${query.toLowerCase()}`, () => withDeadline(async (signal) => {
      const [wikidata, facts] = await Promise.allSettled([wikidataBrands(query, signal), openFactsBrand(query, signal)]);
      // Délai dépassé, ou file Wikidata saturée : « occupé » (503), jamais une réponse tronquée présentée comme complète.
      if (signal.aborted) throw signal.reason;
      if (wikidata.status === 'rejected' && wikidata.reason?.code === 'busy') throw wikidata.reason;
      if (wikidata.status === 'rejected' && facts.status === 'rejected') {
        throw new HttpError('upstream_unavailable', 'Services externes indisponibles.', { status: 502 });
      }
      // Open Food Facts saturé ou en panne : la réponse reste utile, mais elle est signalée incomplète.
      const warnings = [];
      if (wikidata.status === 'rejected') warnings.push('wikidata_unavailable');
      if (facts.status === 'rejected') warnings.push('openfoodfacts_unavailable');
      const value = {
        query,
        matches: wikidata.status === 'fulfilled' ? wikidata.value : [],
        openFacts: facts.status === 'fulfilled' ? facts.value : null
      };
      if (warnings.length) value.warnings = warnings;
      const found = value.matches.length > 0 || (value.openFacts?.productCount || 0) > 0;
      // Réponse incomplète : jamais mise en cache. « Rien trouvé » : cache court.
      return { value, ttlMs: warnings.length ? 0 : found ? 24 * HOUR : HOUR };
    }));
  }

  async function lookupOne(base, code, signal) {
    const url = new URL(`https://${base.host}/api/v2/product/${code}.json`);
    url.searchParams.set('fields', 'code,product_name,generic_name,brands,countries_tags,stores_tags');
    const data = await getJson(url.toString(), { accept404: true, signal });
    if (!data || data.status !== 1 || !data.product || typeof data.product !== 'object') return null;
    const product = data.product;
    const name = cleanText(product.product_name || product.generic_name, 200);
    return {
      name: name || null,
      brands: cleanText(product.brands, 200) || null,
      countries: tagValues(product.countries_tags).slice(0, 30),
      stores: tagValues(product.stores_tags).slice(0, 30),
      url: `https://${base.host}/product/${code}`,
      source: base.source
    };
  }

  async function barcode(code) {
    const check = validateGtin(code);
    if (!check.valid) return { code, valid: false, found: false, product: null, reason: check.reason };
    // Les bases Open ... Facts indexent un UPC-A (12 chiffres) comme un EAN-13 préfixé d'un zéro.
    const queryCode = code.length === 12 ? `0${code}` : code;
    return cache.remember(`barcode:${code}`, () => withDeadline(async (signal) => {
      let answered = 0;
      let failed = 0;
      for (const base of OPEN_FACTS) {
        try {
          const product = await lookupOne(base, queryCode, signal);
          answered += 1;
          if (product) return { value: { code, valid: true, found: true, product }, ttlMs: 24 * HOUR };
        } catch (error) {
          if (error.code === 'busy' || signal.aborted) throw signal.aborted ? signal.reason : error;
          failed += 1;
        }
      }
      if (!answered) throw new HttpError('upstream_unavailable', 'Services externes indisponibles.', { status: 502 });
      const value = { code, valid: true, found: false, product: null };
      if (failed) value.incomplete = true;
      return { value, ttlMs: failed ? 0 : HOUR };
    }));
  }

  return { brand, barcode, cache };
}

// ------------------------------------------------------------------ routes

function sendLookupError(res, error, log) {
  if (error.code === 'invalid_query') return res.status(400).set('Cache-Control', 'no-store').json({ error: 'invalid_query' });
  if (error.code === 'busy') return res.status(503).set({ 'Cache-Control': 'no-store', 'Retry-After': '5' }).json({ error: 'busy' });
  if (error.code === 'timeout') return res.status(504).set('Cache-Control', 'no-store').json({ error: 'timeout' });
  log.warn('lookup_failed', { reason: error.code || error.message });
  return res.status(502).set('Cache-Control', 'no-store').json({ error: 'upstream_unavailable' });
}

// Une réponse incomplète (avertissement, source muette) ne doit jamais être gardée par le navigateur ni par un cache partagé :
// elle contredirait « pas de fausse piste » (un « rien trouvé » faux resterait affiché).
function cacheControlFor(result) {
  return result?.warnings?.length || result?.incomplete ? 'no-store' : 'public, max-age=3600';
}

function createLookupRouter({ lookup, limiter = (req, res, next) => next(), log }) {
  const router = express.Router();

  router.get('/api/brand', limiter, async (req, res) => {
    try {
      const result = await lookup.brand(req.query.q);
      res.set('Cache-Control', cacheControlFor(result)).json(result);
    } catch (error) {
      sendLookupError(res, error, log);
    }
  });

  router.get('/api/barcode/:code', limiter, async (req, res) => {
    const code = String(req.params.code || '');
    if (!/^\d{1,14}$/.test(code)) return res.status(400).set('Cache-Control', 'no-store').json({ error: 'invalid_code' });
    try {
      const result = await lookup.barcode(code);
      return res.set('Cache-Control', cacheControlFor(result)).json(result);
    } catch (error) {
      return sendLookupError(res, error, log);
    }
  });

  return router;
}

module.exports = { createLookup, createLookupRouter, validateGtin, normalizeBrandQuery, slugify, BRAND_CLASSES };
