const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PUBLIC = path.join(__dirname, '..', 'public');
const lib = (name) => import(pathToFileURL(path.join(PUBLIC, 'js', 'lib', name)).href);
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(PUBLIC, 'i18n', file), 'utf8'));

const index = readJson('index.json');
const catalogs = Object.fromEntries(index.map((entry) => [entry.code, readJson(`${entry.code}.json`)]));
const en = catalogs.en;

function sourceFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',');

// ---------- the language files ----------

test('index.json lists exactly the language files, English first, with a native name', () => {
  assert.ok(Array.isArray(index) && index.length >= 3);
  assert.equal(index[0].code, 'en');
  const codes = index.map((entry) => entry.code);
  assert.equal(new Set(codes).size, codes.length, 'no duplicate code');
  for (const entry of index) {
    assert.match(entry.code, /^[a-z]{2,3}$/);
    assert.ok(entry.nativeName && entry.nativeName.trim(), `${entry.code} has a native name`);
  }
  const files = fs.readdirSync(path.join(PUBLIC, 'i18n')).filter((name) => name.endsWith('.json') && name !== 'index.json').map((name) => name.replace(/\.json$/, '')).sort();
  assert.deepEqual(files, [...codes].sort(), 'every file is in index.json and every entry has a file');
});

test('every language has exactly the keys of English, never empty, with the same placeholders', () => {
  for (const [code, catalog] of Object.entries(catalogs)) {
    if (code === 'en') continue;
    const missing = Object.keys(en).filter((key) => !(key in catalog));
    const extra = Object.keys(catalog).filter((key) => !(key in en));
    assert.deepEqual(missing, [], `${code}: missing keys`);
    assert.deepEqual(extra, [], `${code}: keys that English does not have`);
    for (const [key, value] of Object.entries(catalog)) {
      assert.equal(typeof value, 'string', `${code}.${key} is text`);
      assert.ok(value.trim().length > 0, `${code}.${key} is empty`);
      assert.equal(placeholders(value), placeholders(en[key]), `${code}.${key}: placeholders differ from English`);
    }
  }
  for (const [key, value] of Object.entries(en)) assert.ok(String(value).trim(), `en.${key} is empty`);
});

test('plural keys come with both forms', () => {
  for (const [code, catalog] of Object.entries(catalogs)) {
    for (const key of Object.keys(catalog)) {
      const base = key.replace(/\.(one|other)$/, '');
      if (base === key) continue;
      assert.ok(`${base}.one` in catalog && `${base}.other` in catalog, `${code}: ${base} needs .one and .other`);
    }
  }
});

test('no jargon on screen in any language: OCR, URL, JSON, score, API', () => {
  const banned = /\b(ocr|url|urls|json|score|scores|api|apis)\b/i;
  for (const [code, catalog] of Object.entries(catalogs)) {
    for (const [key, value] of Object.entries(catalog)) {
      assert.ok(!banned.test(value), `${code}.${key} contains jargon: ${value}`);
    }
  }
});

test('the safety promises are present in every language', () => {
  for (const [code, catalog] of Object.entries(catalogs)) {
    for (const key of ['home.safety1', 'home.safety2', 'home.safety3', 'report.nothingSent', 'found.noteWarning', 'sheet.stop']) {
      assert.ok(catalog[key], `${code}.${key}`);
    }
  }
});

// ---------- the keys used by the code exist ----------

test('every translation key used in the code exists in English', () => {
  const namespaces = new Set(Object.keys(en).map((key) => key.split('.')[0]));
  const known = (key) => key in en || `${key}.one` in en || `${key}.other` in en;
  const looksLikeKey = (text) => /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9-]+)+$/.test(text) && namespaces.has(text.split('.')[0]);
  const missing = [];
  for (const file of sourceFiles(path.join(PUBLIC, 'js'))) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/'([^'\n]+)'/g)) {
      if (looksLikeKey(match[1]) && !known(match[1])) missing.push(`${path.relative(PUBLIC, file)}: ${match[1]}`);
    }
    // keys built like `level.${value}`: at least one key must start with the fixed part
    for (const match of source.matchAll(/`([a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9-]+)*\.)\$\{/g)) {
      if (!namespaces.has(match[1].split('.')[0])) continue;
      assert.ok(Object.keys(en).some((key) => key.startsWith(match[1])), `${path.relative(PUBLIC, file)}: no key starts with ${match[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('families of keys built in the code are complete', async () => {
  const { LEVELS } = await lib('evidence.js');
  const { KINDS, STEPS } = await lib('schema.js');
  const { HOTLINES } = await lib('hotlines.js');
  const { SHOP_COUNTRIES } = await lib('shops.js');
  const needs = [];
  for (const level of LEVELS) needs.push(`level.${level}`, `level.${level}.hint`);
  for (const kind of KINDS) needs.push(`kind.${kind}`);
  for (const step of STEPS) needs.push(`sheet.step.${step}`);
  for (const line of HOTLINES) needs.push(`hotline.${line.id}.name`, `hotline.${line.id}.desc`, `hotline.${line.id}.action`, `hotline.${line.id}.short`);
  for (let n = 1; n <= 4; n += 1) needs.push(`how.s${n}.title`, `how.s${n}.text`, `how.s${n}.example`);
  for (const code of ['wholePicture', 'readWords', 'area', 'betterMatch', 'otherWebsite', 'otherCountry', 'brand', 'map', 'zoomDetail']) needs.push(`ready.idea.${code}`);
  const absent = needs.filter((key) => !(key in en));
  assert.deepEqual(absent, []);
  // the block "if you see something shocking" and the screen of objects that show a person
  for (const key of ['help.title', 'help.text', 'help.emergency.us', 'help.emergency.eu', 'help.emergency.any', 'help.hotlines',
    'sensitive.title', 'sensitive.text', 'sensitive.text2', 'sensitive.official', 'sensitive.another']) assert.ok(key in en, key);
  for (const key of ['viewer.contrastLevel0', 'viewer.contrastLevel1', 'viewer.contrastLevel2', 'list.linkOnly.default', 'list.sendTip', 'list.linkOnly.ecap', 'list.tip.ecap']) assert.ok(key in en, key);
  for (const status of ['todo', 'doing', 'done', 'skipped']) assert.ok(`status.${status}` in en, `status.${status}`);
  assert.ok(SHOP_COUNTRIES.length > 5);
});

test('every reason the code can give for refusing an address, a note or a file has a human sentence', async () => {
  const { checkLeadUrl, checkNote } = await lib('safety.js');
  const { parseImport } = await lib('schema.js');
  const reasons = new Set();
  for (const input of ['', 'x'.repeat(3000), 'not a link', 'ftp://a.example/x', 'https://user:pw@shop.example/x', 'http://10.0.0.1/a',
    'https://www.instagram.com/someone/', 'https://www.facebook.com/jane.doe', 'https://www.google.com/search?q=a', 'https://www.europol.europa.eu/stopchildabuse',
    'https://bit.ly/abc', 'https://l.facebook.com/l.php?u=https%3A%2F%2Fshop.example', 'https://web.archive.org/web/2020/https://shop.example/a', 'https://www.ebay.com/usr/someone']) {
    const result = checkLeadUrl(input, { officialHosts: ['europol.europa.eu'] });
    assert.equal(result.ok, false, input);
    reasons.add(`found.err.${result.reason}`);
  }
  assert.ok(reasons.size >= 12, `saw ${[...reasons].join(', ')}`);
  for (const reason of ['short-link', 'redirector', 'mirror']) assert.ok(reasons.has(`found.err.${reason}`), reason);
  for (const input of ['write jane@example.com', 'call 06 12 34 56 78', 'seen by @jane_doe']) {
    const result = checkNote(input);
    assert.equal(result.ok, false, input);
    reasons.add(`found.err.note-${result.reason}`);
  }
  for (const input of ['nope', '{"hello":1}', '{"application":"Loupe","items":[{"program":"ecap","reference":"1"}]}']) {
    const result = parseImport(input);
    assert.equal(result.ok, false, input);
    reasons.add(`work.loadFailed.${result.reason}`);
  }
  reasons.add('found.err.duplicate').add('found.err.level');
  const missing = [...reasons].filter((key) => !(key in en));
  assert.deepEqual(missing, []);
});

// ---------- choosing a language ----------

test('language fallback: stored choice, then the browser order, then English', async () => {
  const { pickLanguage } = await lib('lang.js');
  const available = ['en', 'fr', 'es'];
  assert.equal(pickLanguage({ stored: 'es', preferred: ['fr-FR'], available }), 'es', 'the saved choice wins');
  assert.equal(pickLanguage({ stored: 'xx', preferred: ['fr-CA', 'en'], available }), 'fr', 'an unknown saved choice is ignored');
  assert.equal(pickLanguage({ stored: null, preferred: ['de-DE', 'es-MX', 'fr'], available }), 'es', 'first browser language that we have');
  assert.equal(pickLanguage({ stored: null, preferred: ['de', 'nl'], available }), 'en', 'nothing matches: English');
  assert.equal(pickLanguage({ stored: null, preferred: [], available }), 'en');
  assert.equal(pickLanguage({ stored: null, preferred: undefined, available: undefined }), 'en');
  assert.equal(pickLanguage({ stored: 'FR', preferred: [], available }), 'fr', 'case does not matter');
  // a language added later by dropping one more file in index.json is picked up without code changes
  assert.equal(pickLanguage({ stored: null, preferred: ['de-AT'], available: [...available, 'de'] }), 'de');
});

test('translator: a key missing in the chosen language falls back to English, then shows the key', async () => {
  const { makeTranslator, interpolate } = await lib('lang.js');
  const { t, tn, has } = makeTranslator({
    lang: 'fr',
    catalogs: {
      en: { hello: 'Hello {name}', only: 'Only English', 'count.one': '{n} picture', 'count.other': '{n} pictures' },
      fr: { hello: 'Bonjour {name}', 'count.one': '{n} image', 'count.other': '{n} images' }
    }
  });
  assert.equal(t('hello', { name: 'Anne' }), 'Bonjour Anne');
  assert.equal(t('only'), 'Only English');
  assert.equal(t('nowhere.at.all'), 'nowhere.at.all');
  assert.equal(has('only'), true);
  assert.equal(has('nowhere.at.all'), false);
  assert.equal(tn('count', 1), '1 image');
  assert.equal(tn('count', 5), '5 images');
  assert.equal(interpolate('Hi {a} {b}', { a: 'x' }), 'Hi x {b}', 'unknown names stay visible');
  const unknownLang = makeTranslator({ lang: 'zz', catalogs: { en: { a: 'A' } } });
  assert.equal(unknownLang.t('a'), 'A');
});

test('the real catalogs work with the real translator for every language', async () => {
  const { makeTranslator } = await lib('lang.js');
  for (const code of Object.keys(catalogs)) {
    const { t, tn } = makeTranslator({ lang: code, catalogs });
    assert.notEqual(t('home.start'), 'home.start', `${code}: home.start`);
    assert.match(tn('list.count', 1), /1/);
    assert.match(tn('list.count', 7), /7/);
    assert.notEqual(tn('list.count', 1), tn('list.count', 7));
  }
});

// ---------- hotlines and the tip line ----------

test('hotlines are plain https pages of the organisations, each with its three texts', async () => {
  const { HOTLINES } = await lib('hotlines.js');
  assert.ok(HOTLINES.length >= 3);
  const ids = new Set();
  for (const line of HOTLINES) {
    assert.ok(!ids.has(line.id), 'unique id');
    ids.add(line.id);
    assert.match(line.url, /^https:\/\/[a-z0-9.-]+\/$/, `${line.id}: only the root page, so it never goes stale`);
    for (const part of ['name', 'desc', 'action']) assert.ok(en[`hotline.${line.id}.${part}`], `hotline.${line.id}.${part}`);
  }
});

test('the DHS tip line number becomes a phone link', async () => {
  const { telLink, mailtoLink, cleanEmail } = await lib('report.js');
  assert.equal(telLink('1-833-591-KNOW'), 'tel:+18335915669');
  assert.equal(telLink('+1 (833) 591-5669'), 'tel:+18335915669');
  assert.equal(telLink(''), '');
  assert.equal(cleanEmail('mailto:Know2Protect@hq.dhs.gov'), 'Know2Protect@hq.dhs.gov');
  assert.equal(cleanEmail('Know2Protect@hq.dhs.gov'), 'Know2Protect@hq.dhs.gov');
  const link = mailtoLink({ email: 'Know2Protect@hq.dhs.gov' }, 'Subject here', 'Body & more');
  assert.match(link, /^mailto:Know2Protect@hq\.dhs\.gov\?subject=Subject%20here&body=Body%20%26%20more$/);
  assert.equal(mailtoLink({}, 'x', 'y'), '');
});

// ---------- wording rules of the English catalog ----------

test('English is US English, plain, and the only person to contact is the official agency', () => {
  const all = Object.values(en).join('\n');
  assert.doesNotMatch(all, /\b(colour|colours|catalogue|favourite|neighbour|centre|licence)\b/i);
  assert.doesNotMatch(all, /\b(Mac|iPad|iPhone|Android|Windows)\b/);
  assert.match(en['home.safety1'], /official agency/i);
  assert.doesNotMatch(en['home.safety1'], /^Never contact anyone\./);
  assert.match(en['report.onlyAgency'], /official agency/i);
  assert.doesNotMatch(all, /no personal information/i);
});

test('the three new refusal texts ask for the final page address', () => {
  assert.match(en['found.err.short-link'], /final page address/);
  assert.match(en['found.err.redirector'], /final page address/);
  assert.match(en['found.err.mirror'], /real page/);
});

test('a half-working brand check never says "nothing found" without saying it could not check', () => {
  assert.match(en['tools.brand.incomplete'], /does not mean there is nothing/i);
  assert.match(en['tools.brand.error'], /does not mean nothing/i);
  assert.match(en['ready.removed'], /solved/);
});
