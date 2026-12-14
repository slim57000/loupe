const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const lib = (name) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'lib', name)).href);
const NOW = '2026-12-14T10:00:00.000Z';

test('empty, broken or alien storage gives clean default data', async () => {
  const { parseStored, migrate, CURRENT_SCHEMA } = await lib('schema.js');
  assert.equal(parseStored(null).data.schema, CURRENT_SCHEMA);
  assert.deepEqual(parseStored('').data.work, {});
  const broken = parseStored('{not json');
  assert.equal(broken.broken, true);
  assert.deepEqual(broken.data.work, {});
  assert.deepEqual(migrate([1, 2, 3]).data.work, {});
  assert.deepEqual(migrate('text').data.work, {});
});

test('migration: unversioned data is brought to the current schema without loss', async () => {
  const { migrate, CURRENT_SCHEMA } = await lib('schema.js');
  const raw = { lang: 'fr', work: { 'europol-c1': { status: 'doing', kind: 'place', brand: 'Acme', leads: [{ url: 'https://shop.example/a', level: 'exact' }] } } };
  const result = migrate(raw);
  assert.equal(result.from, 0);
  assert.equal(result.changed, true);
  assert.equal(result.data.schema, CURRENT_SCHEMA);
  assert.equal(result.data.lang, 'fr');
  assert.equal(result.data.work['europol-c1'].status, 'doing');
  assert.equal(result.data.work['europol-c1'].kind, 'place');
  assert.equal(result.data.work['europol-c1'].leads[0].url, 'https://shop.example/a');
});

test('migration: steps run in order and a failing step never loses data', async () => {
  const { migrate } = await lib('schema.js');
  const calls = [];
  const steps = {
    1: (d) => { calls.push(1); return { ...d, schema: 2, lang: 'es' }; },
    2: () => { calls.push(2); throw new Error('boom'); },
    3: (d) => { calls.push(3); return { ...d, schema: 4 }; }
  };
  const result = migrate({ schema: 1, work: { 'dhs-1': { status: 'done' } } }, steps, 4);
  assert.deepEqual(calls, [1, 2, 3]);
  assert.equal(result.data.lang, 'es');
  assert.equal(result.data.work['dhs-1'].status, 'done');
});

test('data from a newer Loupe is read leniently and flagged', async () => {
  const { migrate, CURRENT_SCHEMA } = await lib('schema.js');
  const result = migrate({ schema: CURRENT_SCHEMA + 5, work: { 'dhs-1': { status: 'done', futureField: 1 } }, extra: true });
  assert.equal(result.future, true);
  assert.equal(result.data.work['dhs-1'].status, 'done');
  assert.equal(result.data.work['dhs-1'].futureField, undefined);
});

test('sanitize drops unsafe leads, bad levels, personal data in notes and clips long texts', async () => {
  const { sanitizeWork } = await lib('schema.js');
  const work = sanitizeWork({
    status: 'nonsense',
    kind: 'banana',
    words: 'x'.repeat(5000),
    leads: [
      { url: 'https://www.instagram.com/someone', level: 'exact' },
      { url: 'javascript:alert(1)', level: 'exact' },
      { url: 'https://shop.example/a?utm_source=z', level: 'weird', note: 'mail me bob@example.com' },
      { url: 'https://shop.example/a', level: 'exact' },
      null
    ],
    checked: { lens: true, 'bad key!': true, bing: 'yes' },
    shopCountry: 'de'
  }, NOW);
  assert.equal(work.status, 'todo');
  assert.equal(work.kind, null);
  assert.equal(work.words.length, 1000);
  assert.equal(work.leads.length, 1); // profile, bad scheme and duplicate removed
  assert.equal(work.leads[0].level, 'unsure');
  assert.equal(work.leads[0].note, '');
  assert.deepEqual(work.checked, { lens: true });
  assert.equal(work.shopCountry, 'DE');
});

test('export then import gives the same work', async () => {
  const { sanitizeData, buildExport, parseImport, exportFileName } = await lib('schema.js');
  const data = sanitizeData({
    lang: 'es',
    work: { 'europol-c46012025': { status: 'done', kind: 'package', brand: 'Acme', leads: [{ url: 'https://a.example/1', level: 'exact', country: 'DE' }, { url: 'https://b.example/1', level: 'exact' }] } }
  }, NOW);
  const file = JSON.stringify(buildExport(data, new Date(NOW)));
  assert.equal(exportFileName(new Date(NOW)), 'loupe-my-work-2026-12-14.json');
  const back = parseImport(file, NOW);
  assert.equal(back.ok, true);
  assert.equal(back.kind, 'v2');
  assert.equal(back.imported, 1);
  assert.deepEqual(back.data.work['europol-c46012025'].leads.map((l) => l.url), ['https://a.example/1', 'https://b.example/1']);
  assert.equal(back.data.work['europol-c46012025'].status, 'done');
});

test('import of the OLD Loupe export keeps program, reference, status and notes only', async () => {
  const { parseImport } = await lib('schema.js');
  const legacy = {
    application: 'Loupe', version: 1, exportedAt: '2026-11-01T10:00:00.000Z', notice: 'x',
    items: [
      { id: 'a', program: 'traceObject', type: 'object', reference: 'C46012025', imageUrl: 'https://x', sourceUrl: 'https://www.europol.europa.eu/x', description: 'blue tiles', notes: 'looks like Acme', status: 'lead_found', createdAt: '2026-10-01T10:00:00.000Z', updatedAt: '2026-10-02T10:00:00.000Z', analysis: { big: 'data' } },
      { id: 'b', program: 'identify2protect', reference: '25-0004', status: 'reported' },
      { id: 'c', program: 'ecap', reference: 'John Doe', status: 'to_review' },
      { id: 'd', program: 'traceObject', reference: '', status: 'to_review' },
      'garbage'
    ]
  };
  const result = parseImport(JSON.stringify(legacy), NOW);
  assert.equal(result.ok, true);
  assert.equal(result.kind, 'legacy');
  assert.equal(result.imported, 2);
  assert.equal(result.skipped, 3);
  const a = result.data.work['europol-c46012025'];
  assert.equal(a.status, 'doing');
  assert.match(a.legacyNote, /looks like Acme/);
  assert.equal(a.leads.length, 0);
  assert.equal(a.updatedAt, '2026-10-02T10:00:00.000Z');
  assert.equal(result.data.work['dhs-25-0004'].status, 'done');
  assert.equal(JSON.stringify(result.data).includes('analysis'), false);
  // a bare array of old items works too
  assert.equal(parseImport(JSON.stringify(legacy.items), NOW).ok, true);
});

test('unknown or unreadable files never throw and say why', async () => {
  const { parseImport } = await lib('schema.js');
  assert.deepEqual(parseImport('not json at all'), { ok: false, reason: 'not-readable' });
  assert.equal(parseImport('{"hello":"world"}').reason, 'unknown');
  assert.equal(parseImport('[1,2]').reason, 'unknown');
  assert.equal(parseImport('null').reason, 'unknown');
  assert.equal(parseImport('{"application":"Loupe","items":[{"program":"ecap","reference":"x"}]}').reason, 'nothing-usable');
  assert.equal(parseImport(undefined).ok, false);
});

test('merge keeps the most recent record and joins clues', async () => {
  const { mergeData, sanitizeData } = await lib('schema.js');
  const mine = sanitizeData({ work: {
    'europol-1': { status: 'doing', updatedAt: '2026-12-01T00:00:00.000Z', leads: [{ url: 'https://a.example/1', level: 'exact' }] },
    'europol-2': { status: 'done', updatedAt: '2026-12-01T00:00:00.000Z' }
  } }, NOW);
  const theirs = sanitizeData({ work: {
    'europol-1': { status: 'done', updatedAt: '2026-12-05T00:00:00.000Z', leads: [{ url: 'https://b.example/1', level: 'exact' }] },
    'europol-3': { status: 'doing', updatedAt: '2026-12-05T00:00:00.000Z' }
  } }, NOW);
  const merged = mergeData(mine, theirs);
  assert.equal(merged.work['europol-1'].status, 'done');
  assert.deepEqual(merged.work['europol-1'].leads.map((l) => l.url).sort(), ['https://a.example/1', 'https://b.example/1']);
  assert.ok(merged.work['europol-2'] && merged.work['europol-3']);
});

test('lookupWork finds saved work by id, then by program and reference', async () => {
  const { lookupWork, sanitizeData } = await lib('schema.js');
  const data = sanitizeData({ work: { 'europol-c1': { status: 'done' }, 'old-x': { status: 'doing', ref: { program: 'dhs', reference: '25-0004' } } } }, NOW);
  assert.equal(lookupWork(data.work, { id: 'europol-c1', program: 'europol', reference: 'C1' }).id, 'europol-c1');
  assert.equal(lookupWork(data.work, { id: 'dhs-weird-id', program: 'dhs', reference: '25-0004' }).id, 'old-x');
  assert.equal(lookupWork(data.work, { id: 'dhs-other', program: 'dhs', reference: '25-0009' }), null);
  assert.equal(lookupWork(null, null), null);
});

test('sanitize: brand, words and details go through the same personal-data guard as notes', async () => {
  const { sanitizeWork } = await lib('schema.js');
  const work = sanitizeWork({
    brand: 'call 505-555-0134',
    words: 'ZORVEX SPORT 505 555 0134 shop@example.com @owner EST 1987',
    details: { when: '2019', where: 'bob@example.com' }
  }, NOW);
  assert.equal(work.brand, '');
  assert.doesNotMatch(work.words, /555|@/);
  assert.match(work.words, /ZORVEX SPORT/);
  assert.match(work.words, /EST 1987/);
  assert.equal(work.details.when, '2019');
  assert.equal(work.details.where, '');
  // a barcode in the words stays
  assert.match(sanitizeWork({ words: 'EAN 4006381333931' }, NOW).words, /4006381333931/);
});

test('sanitize: words read by the machine stay unchecked until the volunteer confirms them', async () => {
  const { sanitizeWork, defaultWork } = await lib('schema.js');
  assert.equal(defaultWork(NOW).wordsChecked, false);
  assert.equal(sanitizeWork({ words: 'ABC DEF', wordsChecked: false }, NOW).wordsChecked, false);
  assert.equal(sanitizeWork({ words: 'ABC DEF', wordsChecked: true }, NOW).wordsChecked, true);
  assert.equal(sanitizeWork({ words: 'ABC DEF' }, NOW).wordsChecked, true, 'older saved work: typed words');
});

test('sanitize: the same page written two ways is kept once, the shop with tracking is cleaned', async () => {
  const { sanitizeWork } = await lib('schema.js');
  const work = sanitizeWork({
    leads: [
      { url: 'https://www.amazon.com/dp/B000123?tag=aff-20&ref=sr_1_1', level: 'exact' },
      { url: 'https://m.amazon.com/dp/B000123/', level: 'exact' },
      { url: 'https://bit.ly/abc', level: 'exact' },
      { url: 'https://web.archive.org/web/2020/https://shop.example/a', level: 'exact' }
    ]
  }, NOW);
  assert.equal(work.leads.length, 1);
  assert.equal(work.leads[0].url, 'https://www.amazon.com/dp/B000123');
});
