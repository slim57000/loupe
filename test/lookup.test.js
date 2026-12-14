'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateGtin, normalizeBrandQuery, slugify, createLookup } = require('../proxy/lookup');
const { HttpError } = require('../proxy/http');
const { createHostPacer, createGate, createKeyedGate } = require('../proxy/limits');
const { startTestServer, jsonResponse } = require('./helpers');

const claim = (id) => ({ rank: 'normal', mainsnak: { datavalue: { value: { id } } } });
const entity = (id, label, description, claims = {}) => ({
  id,
  labels: { en: { value: label } },
  descriptions: { en: { value: description } },
  claims: Object.fromEntries(Object.entries(claims).map(([property, ids]) => [property, ids.map(claim)]))
});

// Faux Wikidata + faux Open Food Facts, avec un journal de toutes les requêtes sortantes.
function fakeUpstream({ wikidata = 'ok', facts = 'ok', products = {} } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const parsed = new URL(String(url));
    calls.push({ url: parsed, init });
    if (parsed.hostname === 'www.wikidata.org') {
      if (wikidata === 'error') return new Response('boom', { status: 500 });
      const action = parsed.searchParams.get('action');
      if (action === 'wbsearchentities') {
        return jsonResponse({ search: [{ id: 'Q1' }, { id: 'Q2' }, { id: 'Q3' }, { id: 'Q4' }] });
      }
      const ids = parsed.searchParams.get('ids').split('|');
      const props = parsed.searchParams.get('props');
      if (props === 'labels|descriptions|claims') {
        return jsonResponse({
          entities: {
            Q1: entity('Q1', 'Zorvex', 'German sportswear company', { P31: ['Q4830453'], P495: ['Q183'] }),
            Q2: entity('Q2', 'Zorvex Kowalski', 'Polish painter', { P31: ['Q5'] }),
            Q3: entity('Q3', 'Zorvex Kids', 'children clothing brand', { P31: ['Q999'], P17: ['Q142'] }),
            Q4: entity('Q4', 'Zorvex river', 'river in Nowhere', { P31: ['Q4022'] })
          }
        });
      }
      if (props === 'claims') {
        return jsonResponse({ entities: Object.fromEntries(ids.map((id) => [id, entity(id, id, '', id === 'Q999' ? { P279: ['Q431289'] } : { P279: ['Q1'] })])) });
      }
      if (props === 'labels') {
        const names = { Q183: 'Germany', Q142: 'France' };
        return jsonResponse({ entities: Object.fromEntries(ids.map((id) => [id, { id, labels: { en: { value: names[id] } } }])) });
      }
    }
    if (parsed.hostname === 'world.openfoodfacts.org' && parsed.pathname === '/api/v2/search') {
      if (facts === 'error') return new Response('boom', { status: 503 });
      return jsonResponse({
        products: [
          { countries_tags: ['en:france', 'en:germany'], stores_tags: ['en:carrefour', 'en:lidl'], manufacturing_places_tags: ['en:germany'] },
          { countries_tags: ['en:france'], stores_tags: ['en:carrefour'], manufacturing_places: 'Germany, Poland' },
          { countries_tags: ['en:belgium', 'en:france'], stores_tags: [], manufacturing_places: '' }
        ]
      });
    }
    const productMatch = /^\/api\/v2\/product\/(\d+)\.json$/.exec(parsed.pathname);
    if (productMatch) {
      const behaviour = products[parsed.hostname];
      if (behaviour === 'error') return new Response('boom', { status: 500 });
      const found = behaviour && behaviour[productMatch[1]];
      if (!found) return jsonResponse({ code: productMatch[1], status: 0, status_verbose: 'product not found' }, { status: 404 });
      return jsonResponse({ code: productMatch[1], status: 1, product: found });
    }
    return new Response('unexpected', { status: 500 });
  };
  return { fetchImpl, calls };
}

test('GTIN : somme de contrôle EAN-8, UPC-A et EAN-13', () => {
  for (const code of ['4006381333931', '036000291452', '96385074', '5449000000996', '3017620422003', '0036000291452']) {
    assert.equal(validateGtin(code).valid, true, code);
  }
  assert.deepEqual(validateGtin('4006381333932'), { valid: false, reason: 'bad_checksum' });
  assert.deepEqual(validateGtin('036000291453'), { valid: false, reason: 'bad_checksum' });
  assert.deepEqual(validateGtin('96385075'), { valid: false, reason: 'bad_checksum' });
  assert.deepEqual(validateGtin('1234567'), { valid: false, reason: 'bad_length' });
  assert.deepEqual(validateGtin('12345678901234'), { valid: false, reason: 'bad_length' });
  assert.deepEqual(validateGtin('40063813339a1'), { valid: false, reason: 'not_digits' });
  assert.deepEqual(validateGtin(''), { valid: false, reason: 'not_digits' });
  // une seule substitution de chiffre est toujours détectée
  const valid = '4006381333931';
  for (let index = 0; index < valid.length; index += 1) {
    for (const digit of '0123456789') {
      if (digit === valid[index]) continue;
      const mutated = valid.slice(0, index) + digit + valid.slice(index + 1);
      assert.equal(validateGtin(mutated).valid, false, mutated);
    }
  }
});

test('requête de marque : acceptée, ou refusée si c\'est un compte, un pseudo ou une adresse', () => {
  for (const ok of ['Nike', "Levi's", 'H&M', '7-Eleven', '  Coca   Cola ', 'Café Noir', 'レゴ', 'ZORVEX']) assert.ok(normalizeBrandQuery(ok), ok);
  assert.equal(normalizeBrandQuery('  Coca   Cola '), 'Coca Cola');
  for (const bad of ['', 'a', '@someone', 'jean@example.org', 'https://example.org', 'www.example.org', '#tag', '<script>', 'x'.repeat(81), '---', null, undefined, 42, ['nike']]) {
    assert.equal(normalizeBrandQuery(bad), null, String(bad));
  }
  assert.equal(slugify("Ben's Original"), 'ben-s-original');
  assert.equal(slugify('Café Noir'), 'cafe-noir');
  assert.equal(slugify('レゴ'), '');
});

test('marque : Wikidata (marque ou entreprise vérifiée, jamais une personne) + Open Food Facts', async () => {
  const upstream = fakeUpstream();
  const lookup = createLookup({ fetchImpl: upstream.fetchImpl, minIntervalMs: 0 });
  const result = await lookup.brand('Zorvex');
  assert.deepEqual(result, {
    query: 'Zorvex',
    matches: [
      { label: 'Zorvex', wikidataId: 'Q1', description: 'German sportswear company', originCountries: ['Germany'], source: 'wikidata' },
      { label: 'Zorvex Kids', wikidataId: 'Q3', description: 'children clothing brand', originCountries: ['France'], source: 'wikidata' }
    ],
    openFacts: {
      countriesSold: ['france', 'belgium', 'germany'],
      stores: ['carrefour', 'lidl'],
      manufacturingPlaces: ['germany', 'poland'],
      productCount: 3,
      source: 'openfoodfacts'
    }
  });
  // la personne (Q5) et la rivière sont écartées
  assert.ok(!result.matches.some((match) => ['Q2', 'Q4'].includes(match.wikidataId)));
});

test('marque : requêtes sortantes bornées (GET, hôtes autorisés, HTTPS, sans cookie ni identité)', async () => {
  const upstream = fakeUpstream();
  const lookup = createLookup({ fetchImpl: upstream.fetchImpl, minIntervalMs: 0 });
  await lookup.brand('Zorvex');
  assert.ok(upstream.calls.length >= 4);
  for (const { url, init } of upstream.calls) {
    assert.equal(url.protocol, 'https:');
    assert.ok(['www.wikidata.org', 'world.openfoodfacts.org'].includes(url.hostname));
    assert.equal(init.method, 'GET');
    assert.match(init.headers['User-Agent'], /^Loupe\/2\.0 /);
    assert.equal(init.headers.Cookie, undefined);
    assert.equal(init.redirect, 'manual');
  }
});

test('marque : cache (même requête, casse différente = un seul aller-retour), requêtes identiques fusionnées', async () => {
  const upstream = fakeUpstream();
  const lookup = createLookup({ fetchImpl: upstream.fetchImpl, minIntervalMs: 0 });
  const [first, second] = await Promise.all([lookup.brand('Zorvex'), lookup.brand('zorvex')]);
  const calls = upstream.calls.length;
  assert.equal(first, second, 'fusionnées');
  await lookup.brand('ZORVEX');
  assert.equal(upstream.calls.length, calls, 'servi par le cache');
});

test('marque : une source en panne => réponse partielle signalée et NON mise en cache', async () => {
  const upstream = fakeUpstream({ wikidata: 'error' });
  const lookup = createLookup({ fetchImpl: upstream.fetchImpl, minIntervalMs: 0 });
  const partial = await lookup.brand('Zorvex');
  assert.deepEqual(partial.matches, []);
  assert.equal(partial.openFacts.productCount, 3);
  assert.deepEqual(partial.warnings, ['wikidata_unavailable']);
  const calls = upstream.calls.length;
  await lookup.brand('Zorvex');
  assert.ok(upstream.calls.length > calls, 'pas de cache pour une réponse incomplète');

  const both = createLookup({ fetchImpl: fakeUpstream({ wikidata: 'error', facts: 'error' }).fetchImpl, minIntervalMs: 0 });
  await assert.rejects(() => both.brand('Zorvex'), (error) => error.code === 'upstream_unavailable' && error.status === 502);
});

test('marque : « rien trouvé » est une réponse valable, jamais une erreur', async () => {
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'www.wikidata.org') return jsonResponse({ search: [] });
    return jsonResponse({ products: [] });
  };
  const result = await createLookup({ fetchImpl, minIntervalMs: 0 }).brand('Qwxzvbn');
  assert.deepEqual(result, { query: 'Qwxzvbn', matches: [], openFacts: { countriesSold: [], stores: [], manufacturingPlaces: [], productCount: 0, source: 'openfoodfacts' } });
});

test('code-barres : trouvé dans la première base, une seule requête', async () => {
  const upstream = fakeUpstream({
    products: { 'world.openfoodfacts.org': { 4006381333931: { product_name: 'Text marker', brands: 'Stabilo', countries_tags: ['en:germany', 'en:france'], stores_tags: ['en:dm'] } } }
  });
  const lookup = createLookup({ fetchImpl: upstream.fetchImpl, minIntervalMs: 0 });
  const result = await lookup.barcode('4006381333931');
  assert.deepEqual(result, {
    code: '4006381333931',
    valid: true,
    found: true,
    product: {
      name: 'Text marker', brands: 'Stabilo', countries: ['germany', 'france'], stores: ['dm'],
      url: 'https://world.openfoodfacts.org/product/4006381333931', source: 'openfoodfacts'
    }
  });
  assert.equal(upstream.calls.length, 1);
});

test('code-barres : une seule base interrogée à la fois, la suivante seulement si besoin', async () => {
  const upstream = fakeUpstream({
    products: { 'world.openbeautyfacts.org': { 3017620422003: { product_name: 'Hand cream', brands: 'Zorvex' } } }
  });
  const lookup = createLookup({ fetchImpl: upstream.fetchImpl, minIntervalMs: 0 });
  const result = await lookup.barcode('3017620422003');
  assert.equal(result.found, true);
  assert.equal(result.product.source, 'openbeautyfacts');
  assert.deepEqual(upstream.calls.map((call) => call.url.hostname), ['world.openfoodfacts.org', 'world.openproductsfacts.org', 'world.openbeautyfacts.org']);
});

test('code-barres : UPC-A interrogé comme EAN-13 préfixé d\'un zéro ; introuvable = found false, mis en cache', async () => {
  const upstream = fakeUpstream();
  const lookup = createLookup({ fetchImpl: upstream.fetchImpl, minIntervalMs: 0 });
  const result = await lookup.barcode('036000291452');
  assert.deepEqual(result, { code: '036000291452', valid: true, found: false, product: null });
  assert.ok(upstream.calls.every((call) => call.url.pathname === '/api/v2/product/0036000291452.json'));
  const calls = upstream.calls.length;
  await lookup.barcode('036000291452');
  assert.equal(upstream.calls.length, calls);
});

test('code-barres : somme de contrôle fausse = aucune requête amont ; base en panne = incomplete, non mis en cache', async () => {
  const upstream = fakeUpstream({ products: { 'world.openproductsfacts.org': 'error' } });
  const lookup = createLookup({ fetchImpl: upstream.fetchImpl, minIntervalMs: 0 });
  assert.deepEqual(await lookup.barcode('4006381333932'), { code: '4006381333932', valid: false, found: false, product: null, reason: 'bad_checksum' });
  assert.equal(upstream.calls.length, 0);
  const incomplete = await lookup.barcode('4006381333931');
  assert.deepEqual(incomplete, { code: '4006381333931', valid: true, found: false, product: null, incomplete: true });
  const calls = upstream.calls.length;
  await lookup.barcode('4006381333931');
  assert.ok(upstream.calls.length > calls);

  const down = createLookup({ fetchImpl: fakeUpstream({ products: { 'world.openfoodfacts.org': 'error', 'world.openproductsfacts.org': 'error', 'world.openbeautyfacts.org': 'error' } }).fetchImpl, minIntervalMs: 0 });
  await assert.rejects(() => down.barcode('4006381333931'), (error) => error.code === 'upstream_unavailable');
});

test('cadence : jamais plus d\'une requête par seconde et par hôte (ici 60 ms), hôtes différents en parallèle', async () => {
  const pacer = createHostPacer({ minIntervalMs: 60 });
  const starts = [];
  const run = (host) => pacer.schedule(host, async () => { starts.push([host, Date.now()]); });
  await Promise.all([run('a'), run('a'), run('a'), run('b')]);
  const a = starts.filter(([host]) => host === 'a').map(([, time]) => time);
  assert.ok(a[1] - a[0] >= 55 && a[2] - a[1] >= 55, `écarts ${a[1] - a[0]} / ${a[2] - a[1]}`);
  const b = starts.find(([host]) => host === 'b')[1];
  assert.ok(b - a[0] < 40, 'un autre hôte n\'attend pas');
});

test('cadence : file d\'attente bornée par hôte et plafond de concurrence => refus immédiat (busy)', async () => {
  const pacer = createHostPacer({ minIntervalMs: 50, maxQueuePerHost: 2 });
  const results = await Promise.allSettled([1, 2, 3, 4].map(() => pacer.schedule('h', async () => 'ok')));
  assert.deepEqual(results.map((result) => result.status), ['fulfilled', 'fulfilled', 'rejected', 'rejected']);
  assert.equal(results[2].reason.code, 'busy');

  const gate = createGate({ max: 1, maxQueue: 1 });
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const first = gate.run(() => hold);
  const second = gate.run(async () => 'queued');
  await assert.rejects(() => gate.run(async () => 'refused'), (error) => error.code === 'busy' && error.status === 503);
  release();
  assert.equal(await second, 'queued');
  await first;
  assert.deepEqual(gate.stats(), { active: 0, waiting: 0 });
});

test('routes /api/brand et /api/barcode/:code', async (t) => {
  const upstream = fakeUpstream({ products: { 'world.openfoodfacts.org': { 4006381333931: { product_name: 'Text marker', brands: 'Stabilo' } } } });
  const server = await startTestServer({ fetchImpl: upstream.fetchImpl, env: { RATE_LIMIT: '1000' } });
  t.after(() => server.close());

  const brand = await server.get('/api/brand?q=Zorvex');
  assert.equal(brand.status, 200);
  assert.equal(brand.headers.get('cache-control'), 'public, max-age=3600');
  const body = await brand.json();
  assert.equal(body.query, 'Zorvex');
  assert.equal(body.matches[0].wikidataId, 'Q1');
  assert.deepEqual(Object.keys(body.matches[0]), ['label', 'wikidataId', 'description', 'originCountries', 'source']);
  assert.deepEqual(Object.keys(body.openFacts), ['countriesSold', 'stores', 'manufacturingPlaces', 'productCount', 'source']);

  for (const bad of ['/api/brand', '/api/brand?q=', '/api/brand?q=a', '/api/brand?q=%40someone', '/api/brand?q=a&q=b', `/api/brand?q=${'x'.repeat(200)}`, '/api/brand?q=https%3A%2F%2Fexample.org']) {
    const response = await server.get(bad);
    assert.equal(response.status, 400, bad);
    assert.deepEqual(await response.json(), { error: 'invalid_query' });
  }

  const code = await server.get('/api/barcode/4006381333931');
  assert.equal(code.status, 200);
  const product = await code.json();
  assert.equal(product.valid, true);
  assert.equal(product.found, true);
  assert.equal(product.product.name, 'Text marker');

  const badSum = await (await server.get('/api/barcode/4006381333932')).json();
  assert.equal(badSum.valid, false);
  assert.equal(badSum.found, false);
  for (const bad of ['abc', '123456789012345', '12a45678']) {
    const response = await server.get(`/api/barcode/${bad}`);
    assert.equal(response.status, 400, bad);
    assert.deepEqual(await response.json(), { error: 'invalid_code' });
  }

  const down = await startTestServer({ fetchImpl: async () => new Response('x', { status: 500 }), env: { RATE_LIMIT: '1000' } });
  t.after(() => down.close());
  const failed = await down.get('/api/brand?q=Zorvex');
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: 'upstream_unavailable' });
  assert.equal((await down.get('/api/barcode/4006381333931')).status, 502);
});

test('requête de marque : caractères invisibles ou de contrôle Unicode refusés (inversion bidi, largeur nulle)', () => {
  for (const bad of ['ab\u202ecd', 'ab\u200bcd', 'ab\u200dcd', 'ab\u2066cd', 'ab\u00adcd', 'ab\u0085cd', 'ab\u2060cd', 'ab\u{e0041}cd', 'ab\u{10ffff}cd', '\u202eevil']) {
    assert.equal(normalizeBrandQuery(bad), null, JSON.stringify(bad));
  }
  // les vraies marques Unicode restent acceptées
  for (const ok of ['Café Noir', 'レゴ', 'Ünal', 'Лада', 'ça va', 'H\u00a0&\u00a0M']) assert.ok(normalizeBrandQuery(ok), ok);
});

test('Cache-Control : réponse incomplète (avertissement, code-barres incomplet) => no-store ; complète => 1 h', async (t) => {
  const partial = await startTestServer({ fetchImpl: fakeUpstream({ wikidata: 'error' }).fetchImpl, env: { RATE_LIMIT: '1000' } });
  t.after(() => partial.close());
  const brand = await partial.get('/api/brand?q=partialone');
  assert.equal(brand.status, 200);
  const body = await brand.json();
  assert.deepEqual(body.warnings, ['wikidata_unavailable']);
  assert.equal(brand.headers.get('cache-control'), 'no-store');

  const incomplete = await startTestServer({
    fetchImpl: fakeUpstream({ products: { 'world.openproductsfacts.org': 'error' } }).fetchImpl,
    env: { RATE_LIMIT: '1000' }
  });
  t.after(() => incomplete.close());
  const code = await incomplete.get('/api/barcode/4006381333931');
  assert.deepEqual(await code.json(), { code: '4006381333931', valid: true, found: false, product: null, incomplete: true });
  assert.equal(code.headers.get('cache-control'), 'no-store');

  const complete = await startTestServer({ fetchImpl: fakeUpstream().fetchImpl, env: { RATE_LIMIT: '1000' } });
  t.after(() => complete.close());
  const ok = await complete.get('/api/brand?q=Zorvex');
  assert.equal(ok.headers.get('cache-control'), 'public, max-age=3600');
  assert.equal((await ok.json()).warnings, undefined);
  const missing = await complete.get('/api/barcode/036000291452');
  assert.equal(missing.headers.get('cache-control'), 'public, max-age=3600');
});

test('/api/brand et /api/barcode : pourcentage mal encodé => 400 (jamais 500), sans erreur dans le journal', async (t) => {
  const lines = [];
  const { createLogger } = require('../proxy/log');
  const log = createLogger({ level: 'debug', write: (line) => lines.push(line) });
  const server = await startTestServer({ fetchImpl: fakeUpstream().fetchImpl, log, env: { RATE_LIMIT: '1000' } });
  t.after(() => server.close());
  for (const bad of ['/api/barcode/%', '/api/barcode/%E0%A4%A', '/api/barcode/%zz', '/api/brand?q=%', '/api/objects/%E0%A4%A/image', '/api/objects/%/image']) {
    const response = await server.get(bad);
    assert.equal(response.status, 400, bad);
    assert.equal(response.headers.get('cache-control'), 'no-store', bad);
    assert.ok(['bad_request', 'invalid_query'].includes((await response.json()).error), bad);
  }
  assert.ok(!lines.some((line) => /"level":"error"/.test(line)), lines.join('\n'));
});

test('délai maximal : une recherche attendue trop longtemps est abandonnée (503 occupé + Retry-After), sans fuite de requêtes', async (t) => {
  const aborted = [];
  const fetchImpl = (url, init) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(jsonResponse({ search: [] })), 5000);
    init.signal.addEventListener('abort', () => {
      clearTimeout(timer);
      aborted.push(String(url));
      reject(init.signal.reason);
    });
  });
  const lookup = createLookup({ fetchImpl, minIntervalMs: 0, maxWaitMs: 150 });
  const started = Date.now();
  await assert.rejects(() => lookup.brand('Zorvex'), (error) => error.code === 'busy' && error.status === 503);
  assert.ok(Date.now() - started < 1500, `${Date.now() - started} ms`);
  assert.ok(aborted.length >= 1, 'les requêtes amont en cours sont interrompues');
  assert.deepEqual(lookup.cache.size(), 0, 'rien n\'est mis en cache');

  const server = await startTestServer({ fetchImpl, lookupOptions: { maxWaitMs: 150 }, env: { RATE_LIMIT: '1000' } });
  t.after(() => server.close());
  const response = await server.get('/api/brand?q=Zorvex');
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('retry-after'), '5');
  assert.deepEqual(await response.json(), { error: 'busy' });
  const barcode = await server.get('/api/barcode/4006381333931');
  assert.equal(barcode.status, 503);
});

test('file de recherche courte : au-delà, refus immédiat (503), jamais une attente de plusieurs dizaines de secondes', async () => {
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const fetchImpl = async () => {
    await hold;
    return jsonResponse({ search: [] });
  };
  const lookup = createLookup({ fetchImpl, minIntervalMs: 0, concurrency: 2, maxQueue: 3 });
  const names = ['aaa', 'bbb', 'ccc', 'ddd', 'eee', 'fff', 'ggg'];
  const calls = names.map((name) => lookup.brand(name).then(() => 'ok', (error) => error.code));
  await new Promise((resolve) => setTimeout(resolve, 50));
  release();
  const results = await Promise.all(calls);
  assert.equal(results.filter((result) => result === 'busy').length, 2, JSON.stringify(results));
  assert.equal(results.filter((result) => result === 'ok').length, 5);
});

test('Open Food Facts : recherche limitée à 8 par minute (quota publié : 10) ; au-delà, réponse dégradée plutôt qu\'une longue attente', async () => {
  // horloge simulée : chaque attente avance le temps, rien ne dort pour de vrai
  let clock = 1_000_000;
  const now = () => clock;
  const upstream = fakeUpstream();
  const searches = [];
  const fetchImpl = async (url, init) => {
    if (new URL(String(url)).pathname === '/api/v2/search') searches.push(clock);
    return upstream.fetchImpl(url, init);
  };
  const lookup = createLookup({ fetchImpl, now, minIntervalMs: 1000, wait: async (ms) => { clock += ms; } });
  const results = [];
  for (let index = 0; index < 30; index += 1) results.push(await lookup.brand(`Zorvex ${index}`));
  assert.ok(searches.length >= 8 && searches.length < 30, `${searches.length} recherches`);
  // jamais plus de 8 recherches dans une fenêtre d'une minute, ni deux dans la même seconde
  for (let index = 0; index + 8 < searches.length; index += 1) {
    assert.ok(searches[index + 8] - searches[index] >= 60_000, `les recherches n° ${index + 1} à ${index + 9} tiennent en ${searches[index + 8] - searches[index]} ms`);
  }
  for (let index = 1; index < searches.length; index += 1) assert.ok(searches[index] - searches[index - 1] >= 1000);
  // les réponses privées de recherche sont signalées : jamais un « rien trouvé » trompeur
  const degraded = results.filter((result) => result.warnings);
  assert.equal(degraded.length, 30 - searches.length);
  for (const result of degraded) {
    assert.deepEqual(result.warnings, ['openfoodfacts_unavailable']);
    assert.equal(result.openFacts, null);
    assert.ok(result.matches.length > 0, 'Wikidata répond quand même');
  }
});

test('Open Food Facts saturé en parallèle : la marque est quand même renvoyée (Wikidata), signalée incomplète et non mise en cache', async () => {
  const upstream = fakeUpstream();
  const lookup = createLookup({ fetchImpl: upstream.fetchImpl, minIntervalMs: 0, searchPerMinute: 1, concurrency: 8, maxQueue: 8 });
  const results = await Promise.all(['alpha one', 'beta two', 'gamma three', 'delta four'].map((name) => lookup.brand(name)));
  const complete = results.filter((result) => !result.warnings);
  const degraded = results.filter((result) => result.warnings);
  assert.equal(complete.length, 1, 'une seule recherche passe dans la minute');
  assert.equal(degraded.length, 3);
  for (const result of degraded) {
    assert.deepEqual(result.warnings, ['openfoodfacts_unavailable']);
    assert.equal(result.openFacts, null);
    assert.ok(result.matches.length > 0, 'Wikidata répond quand même');
  }
  assert.equal(lookup.cache.size(), 1, 'seule la réponse complète est gardée');
});

test('cadence : plafond glissant (au plus N démarrages par fenêtre) et tâche abandonnée en file jamais exécutée', async () => {
  const pacer = createHostPacer({ minIntervalMs: 0, maxPerWindow: 3, windowMs: 200 });
  const starts = [];
  await Promise.all(Array.from({ length: 5 }, () => pacer.schedule('h', async () => { starts.push(Date.now()); })));
  assert.ok(starts[3] - starts[0] >= 190, `4e démarrage après ${starts[3] - starts[0]} ms`);
  assert.ok(starts[4] - starts[1] >= 190);
  assert.ok(starts[2] - starts[0] < 100, 'les 3 premiers partent tout de suite');

  const slow = createHostPacer({ minIntervalMs: 80 });
  const ran = [];
  const controller = new AbortController();
  const first = slow.schedule('h', async () => { ran.push('first'); });
  const second = slow.schedule('h', async () => { ran.push('second'); }, { signal: controller.signal });
  controller.abort(new HttpError('busy', 'x', { status: 503 }));
  await first;
  await assert.rejects(() => second, (error) => error.code === 'busy');
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.deepEqual(ran, ['first'], 'la tâche abandonnée n\'a jamais démarré');
});

test('portes : file avec délai maximal, tâche abandonnée retirée de la file, porte par clé libérée', async () => {
  const gate = createGate({ max: 1, maxQueue: 5, maxWaitMs: 60 });
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const running = gate.run(() => hold);
  await assert.rejects(() => gate.run(async () => 'late'), (error) => error.code === 'busy' && error.status === 503);
  const controller = new AbortController();
  const waiting = gate.run(async () => 'never', { signal: controller.signal });
  assert.equal(gate.stats().waiting, 1);
  controller.abort();
  await assert.rejects(() => waiting, (error) => error.code === 'aborted');
  assert.equal(gate.stats().waiting, 0);
  await assert.rejects(() => gate.run(async () => 'x', { signal: controller.signal }), (error) => error.code === 'aborted');
  release();
  await running;
  assert.deepEqual(gate.stats(), { active: 0, waiting: 0 });

  const keyed = createKeyedGate({ max: 1, maxQueue: 0, busyCode: 'ip_busy' });
  let free;
  const holdKey = new Promise((resolve) => { free = resolve; });
  const a = keyed.run('a', () => holdKey);
  await assert.rejects(() => keyed.run('a', async () => 'x'), (error) => error.code === 'ip_busy');
  assert.equal(await keyed.run('b', async () => 'other visitor'), 'other visitor');
  free();
  await a;
  assert.equal(keyed.size(), 0, 'plus aucune porte gardée en mémoire');
});

test('Wikidata et Open Food Facts : textes demandés en anglais (aucune chaîne localisée dans l\'API)', async () => {
  const upstream = fakeUpstream();
  await createLookup({ fetchImpl: upstream.fetchImpl, minIntervalMs: 0 }).brand('Zorvex');
  const wikidata = upstream.calls.filter((call) => call.url.hostname === 'www.wikidata.org');
  assert.ok(wikidata.length >= 3);
  for (const { url } of wikidata) {
    assert.ok(url.searchParams.get('language') === 'en' || url.searchParams.get('languages') === 'en', url.search);
  }
});
