const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const src = (...parts) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', ...parts)).href);
const snapshot = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'e2e', 'snapshot.json'), 'utf8'));

test('the list of the server is read as it is: sensitive objects stay flagged, others are not', async () => {
  const { normalizeSnapshot } = await src('api.js');
  const data = normalizeSnapshot(snapshot);
  assert.equal(data.objects.length, 18);
  assert.deepEqual(data.objects.filter((o) => o.sensitive).map((o) => o.id), ['dhs-25-0010']);
  // agency names come in English from the server and are shown as they are
  assert.equal(data.programs.find((p) => p.id === 'dhs').agency, 'DHS / HSI (United States)');
});

test('the server flag wins; without the flag a body word in the text is enough to be careful', async () => {
  const { isSensitive } = await src('lib', 'objects.js');
  assert.equal(isSensitive({ sensitive: false, title: 'Tattoo' }), false);
  assert.equal(isSensitive({ sensitive: true, title: 'Blanket' }), true);
  assert.equal(isSensitive({ title: 'Tattoo and/or Room' }), true);
  assert.equal(isSensitive({ title: 'Blanket', description: 'a scar on the arm' }), true);
  assert.equal(isSensitive({ title: 'Blanket', description: 'Do you recognize this blanket?' }), false);
  assert.equal(isSensitive(null), false);
});

test('a title that is a guess or the generic fallback is not shown as the official title', async () => {
  const { officialTitle } = await src('lib', 'objects.js');
  assert.equal(officialTitle({ title: 'Tiles' }), 'Tiles');
  assert.equal(officialTitle({ title: 'Tiles', titleGuessed: true }), '');
  assert.equal(officialTitle({ title: 'Object C46012025' }), '');
  assert.equal(officialTitle({ title: 'Object' }), '');
  assert.equal(officialTitle({ title: 'Bathroom Tiles' }), 'Bathroom Tiles');
  assert.equal(officialTitle(null), '');
  const { normalizeSnapshot } = await src('api.js');
  const raw = { ...snapshot, objects: [{ ...snapshot.objects[0], titleSource: 'guessed' }, { ...snapshot.objects[1], titleGuessed: true }, snapshot.objects[2]] };
  assert.deepEqual(normalizeSnapshot(raw).objects.map((o) => o.titleGuessed), [true, true, false]);
});

test('a bad list is refused, a good one keeps only what the interface uses', async () => {
  const { normalizeSnapshot, ApiError } = await src('api.js');
  for (const bad of [null, {}, { schema: 2, programs: [], objects: [] }, { schema: 1, programs: {}, objects: [] }]) {
    assert.throws(() => normalizeSnapshot(bad), (error) => error instanceof ApiError && error.code === 'bad');
  }
  const data = normalizeSnapshot({
    schema: 1,
    programs: [{ id: 'dhs', name: 'X', pageUrl: 'javascript:alert(1)', tip: { url: 'http://insecure.example/', email: 'a@dhs.gov' } }],
    objects: [{ id: '../evil', program: 'dhs' }, { id: 'dhs-1', program: 'dhs', imageUrl: 'http://x.example/a.png', image: '//evil.example/a.png', extra: 1 }]
  });
  assert.equal(data.programs[0].pageUrl, '');
  assert.equal(data.programs[0].tip.url, '');
  assert.equal(data.objects.length, 1);
  assert.equal(data.objects[0].image, '');
  assert.equal(data.objects[0].imageUrl, '');
  assert.equal('extra' in data.objects[0], false);
});

function withFetch(handler, run) {
  const saved = globalThis.fetch;
  globalThis.fetch = handler;
  return Promise.resolve(run()).finally(() => { globalThis.fetch = saved; });
}
const answer = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('a brand check that half worked is "incomplete", never plain "nothing found"', async () => {
  const { lookupBrand } = await src('api.js');
  await withFetch(answer(200, { matches: [], openFacts: null, warnings: ['wikidata_unavailable'] }), async () => {
    const result = await lookupBrand('Zorvex');
    assert.equal(result.incomplete, true);
    assert.deepEqual(result.warnings, ['wikidata_unavailable']);
    assert.deepEqual(result.matches, []);
  });
  await withFetch(answer(200, { matches: [], openFacts: { countriesSold: [], stores: [], manufacturingPlaces: [], productCount: 0 } }), async () => {
    const result = await lookupBrand('Zorvex');
    assert.equal(result.incomplete, false);
  });
  await withFetch(answer(200, { matches: [{ label: 'Zorvex', originCountries: ['Portugal'] }], openFacts: null, incomplete: true }), async () => {
    const result = await lookupBrand('Zorvex');
    assert.equal(result.incomplete, true);
    assert.equal(result.matches[0].label, 'Zorvex');
  });
});

test('a busy server (503), a rate limit (429) and no connection are told apart', async () => {
  const { lookupBrand } = await src('api.js');
  await withFetch(answer(503, { error: 'busy' }), () => assert.rejects(lookupBrand('Zorvex'), (e) => e.code === 'busy'));
  await withFetch(answer(429, { error: 'rate_limited' }), () => assert.rejects(lookupBrand('Zorvex'), (e) => e.code === 'limit'));
  await withFetch(answer(502, { error: 'upstream_unavailable' }), () => assert.rejects(lookupBrand('Zorvex'), (e) => e.code === 'server'));
  await withFetch(async () => { throw new TypeError('network'); }, () => assert.rejects(lookupBrand('Zorvex'), (e) => e.code === 'server' || e.code === 'offline'));
  await assert.rejects(lookupBrand('   '), (e) => e.code === 'bad');
});

test('an empty or odd answer for a brand is "we could not check", never "nothing found"', async () => {
  const { lookupBrand } = await src('api.js');
  const full = { matches: [], openFacts: { countriesSold: [], stores: [], manufacturingPlaces: [], productCount: 0 } };
  for (const body of [{}, null, [], 'ok', 42, { matches: [] }, { openFacts: null }, { matches: 'none', openFacts: null }, { matches: {}, openFacts: full.openFacts }]) {
    await withFetch(answer(200, body), () => assert.rejects(lookupBrand('Zorvex'), (e) => e.code === 'bad', JSON.stringify(body)));
  }
  // not JSON at all
  await withFetch(async () => ({ status: 200, ok: true, json: async () => { throw new SyntaxError('x'); } }), () => assert.rejects(lookupBrand('Zorvex'), (e) => e.code === 'bad'));
  // the contract answers still work; "openFacts: null" alone means Open Food Facts did not answer: incomplete
  await withFetch(answer(200, full), async () => assert.equal((await lookupBrand('Zorvex')).incomplete, false));
  await withFetch(answer(200, { matches: [], openFacts: null }), async () => assert.equal((await lookupBrand('Zorvex')).incomplete, true));
});

test('the fallback list of body words covers at least every word of the server list', async () => {
  const { isSensitive } = await src('lib', 'objects.js');
  const server = require('../proxy/lists.js');
  const phrases = ['tattoo', 'tattoos', 'tattooed', 'tattooing', 'tatoo', 'tatoos', 'scar', 'scars', 'scarred', 'birthmark', 'birth mark', 'birth-marks',
    'skin', 'body', 'bodies', 'face', 'faces', 'facial', 'mole', 'moles', 'piercing', 'piercings', 'pierced', 'freckle', 'freckles', 'wound', 'wounds',
    'bruise', 'bruises', 'bruised', 'nude', 'naked', 'nudity', 'genital', 'genitals'];
  for (const word of phrases) {
    const title = `Blanket with a ${word} on it`;
    if (server.isSensitive(title, '')) assert.equal(isSensitive({ title }), true, `the server flags "${word}", the fallback must too`);
  }
  // the words really are flagged by the server (the list above is not empty by mistake)
  assert.ok(phrases.filter((word) => server.isSensitive(`a ${word}`, '')).length >= 30);
});
