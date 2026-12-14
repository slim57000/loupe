const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const lib = (name) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'lib', name)).href);

test('image engines encode the picture address exactly once', async () => {
  const { imageSearchLinks } = await lib('engines.js');
  const image = 'https://www.europol.europa.eu/cms/sites/default/files/C 460&x=1?a=b#c/%C3%A9.png';
  const links = imageSearchLinks(image);
  assert.deepEqual(links.map((link) => link.id), ['lens', 'bing', 'yandex', 'tineye']);
  for (const link of links) {
    const url = new URL(link.url);
    assert.equal(url.protocol, 'https:');
    const value = url.searchParams.get('url') ?? url.searchParams.get('imgurl');
    assert.equal(value, image, link.id); // decoding once gives back the original
    assert.equal(link.url.includes(' '), false);
    assert.equal(link.url.split('?').length, 2); // the image's own "?" is escaped
  }
  assert.equal(new URL(links[0].url).hostname, 'lens.google.com');
  assert.equal(new URL(links[1].url).hostname, 'www.bing.com');
  assert.equal(new URL(links[2].url).hostname, 'yandex.com');
  assert.equal(new URL(links[3].url).hostname, 'tineye.com');
});

test('image engines give nothing for a missing or non-https picture address', async () => {
  const { imageSearchLinks } = await lib('engines.js');
  assert.deepEqual(imageSearchLinks(''), []);
  assert.deepEqual(imageSearchLinks(null), []);
  assert.deepEqual(imageSearchLinks('/api/objects/x/image'), []);
  assert.deepEqual(imageSearchLinks('http://example.com/a.png'), []);
  assert.deepEqual(imageSearchLinks('javascript:alert(1)'), []);
});

test('area search opens each engine home page (the area is pasted by the person)', async () => {
  const { areaSearchLinks } = await lib('engines.js');
  const links = areaSearchLinks();
  assert.equal(links.length, 4);
  for (const link of links) assert.equal(new URL(link.url).protocol, 'https:');
});

test('text and map searches encode accents, quotes and ampersands', async () => {
  const { textSearchLinks, mapSearchLinks } = await lib('engines.js');
  const query = '"Café & Fils" boîte #12';
  const text = textSearchLinks(query);
  assert.equal(text.length, 3);
  for (const link of text) assert.equal(new URL(link.url).searchParams.get('q'), query);
  assert.equal(new URL(text[2].url).searchParams.get('tbm'), 'isch');
  const maps = mapSearchLinks('Hotel Example, Lisbon');
  assert.equal(new URL(maps[0].url).searchParams.get('query'), 'Hotel Example, Lisbon');
  assert.equal(new URL(maps[1].url).searchParams.get('query'), 'Hotel Example, Lisbon');
  assert.deepEqual(textSearchLinks('   '), []);
  assert.deepEqual(mapSearchLinks(''), []);
});

test('shops: one search per shop, right country, query encoded', async () => {
  const { shopLinks, SHOP_COUNTRIES } = await lib('shops.js');
  const us = shopLinks('US', 'blue lunch box & lid');
  assert.deepEqual(us.map((s) => s.name), ['Amazon', 'eBay', 'Walmart', 'Etsy', 'AliExpress']);
  assert.equal(new URL(us[0].url).hostname, 'www.amazon.com');
  assert.equal(new URL(us[0].url).searchParams.get('k'), 'blue lunch box & lid');
  assert.equal(new URL(us[1].url).searchParams.get('_nkw'), 'blue lunch box & lid');
  const pl = shopLinks('pl', 'pudełko');
  assert.equal(pl[0].name, 'Allegro');
  assert.equal(new URL(pl[0].url).searchParams.get('string'), 'pudełko');
  const nl = shopLinks('NL', 'blauwe doos');
  assert.ok(nl.some((s) => s.name === 'Marktplaats' && s.url === 'https://www.marktplaats.nl/q/blauwe+doos/'));
  assert.ok(shopLinks('FR', 'boite').some((s) => s.name === 'Leboncoin'));
  assert.ok(shopLinks('DE', 'box').some((s) => s.name === 'Kleinanzeigen'));
  assert.ok(shopLinks('MX', 'caja azul').some((s) => s.name === 'Mercado Libre' && s.url.endsWith('/caja-azul')));
  assert.ok(SHOP_COUNTRIES.includes('XX') && SHOP_COUNTRIES[SHOP_COUNTRIES.length - 1] === 'XX');
  for (const code of SHOP_COUNTRIES) {
    for (const shop of shopLinks(code, 'x y', 'clothing')) assert.equal(new URL(shop.url).protocol, 'https:');
  }
});

test('shops: unknown country falls back to worldwide, empty query gives nothing, clothing shops only for clothing', async () => {
  const { shopLinks } = await lib('shops.js');
  assert.equal(shopLinks('ZZ', 'box').length > 0, true);
  assert.deepEqual(shopLinks('US', ''), []);
  assert.equal(shopLinks('DE', 'jacket').some((s) => s.name === 'Zalando'), false);
  assert.equal(shopLinks('DE', 'jacket', 'clothing').some((s) => s.name === 'Zalando'), true);
});

test('default shop country comes from the browser languages', async () => {
  const { defaultShopCountry } = await lib('shops.js');
  assert.equal(defaultShopCountry(['en-US', 'es']), 'US');
  assert.equal(defaultShopCountry(['fr-FR']), 'FR');
  assert.equal(defaultShopCountry(['fr']), 'FR');
  assert.equal(defaultShopCountry(['pl']), 'PL');
  assert.equal(defaultShopCountry(['en']), 'US');
  assert.equal(defaultShopCountry(['ja-JP']), 'XX');
  assert.equal(defaultShopCountry([]), 'XX');
  assert.equal(defaultShopCountry(undefined), 'XX');
});

test('queries: stop words and reference codes are dropped, brand leads', async () => {
  const { keywords, buildQueries, topReadWords } = await lib('queries.js');
  assert.deepEqual(keywords('Can you provide more details about these tiles?'), ['tiles']);
  assert.deepEqual(keywords('C46012025 Apartment Complex'), ['Apartment', 'Complex']);
  assert.deepEqual(topReadWords('BRIGHTLY a LUNCH box 250 ml BRIGHTLY'), ['BRIGHTLY', 'LUNCH', 'box']);
  const queries = buildQueries({ title: 'Tiles', description: 'Can you provide more details about these tiles?', brand: 'Marazzi' });
  assert.equal(queries[0].id, 'brand');
  assert.equal(queries[0].text, 'Marazzi Tiles');
  assert.ok(queries.length <= 4);
  for (const q of queries) assert.ok(q.text.length <= 90);
  const unique = new Set(queries.map((q) => q.text.toLowerCase()));
  assert.equal(unique.size, queries.length);
});

test('queries: words read give a plain search and a quoted phrase', async () => {
  const { buildQueries } = await lib('queries.js');
  const queries = buildQueries({ title: 'Packaging', words: 'Sunny Day Snacks\nnet wt 250 g\nMade in Portugal' });
  const ids = queries.map((q) => q.id);
  assert.ok(ids.includes('words'));
  assert.ok(ids.includes('phrase'));
  const phrase = queries.find((q) => q.id === 'phrase');
  assert.match(phrase.text, /^".+"$/);
  assert.deepEqual(buildQueries({}), []);
  assert.deepEqual(buildQueries(undefined), []);
});

test('queries: the description of the police is never used, only the cleaned title', async () => {
  const { buildQueries } = await lib('queries.js');
  const queries = buildQueries({ title: 'Flag and/or Tapestry', description: 'Do you recognize this flag or tapestry hanging behind the TV' });
  assert.deepEqual(queries.map((q) => q.text), ['Flag Tapestry']);
  // nothing plausible: no search at all, never an absurd one
  assert.deepEqual(buildQueries({ title: 'Can you identify this?', description: 'Have you seen this object?' }), []);
  assert.deepEqual(buildQueries({ description: 'Is this logo familiar to you? Are you able to identify the depicted logo?' }), []);
});

test('queries: words read by the machine wait for the volunteer to check them', async () => {
  const { buildQueries } = await lib('queries.js');
  const read = { title: 'Logo', words: 'ZORVEX\nSPORT' };
  assert.deepEqual(buildQueries({ ...read, wordsChecked: false }).map((q) => q.id), ['title']);
  assert.ok(buildQueries({ ...read, wordsChecked: true }).map((q) => q.id).includes('words'));
  assert.equal(buildQueries({ title: 'Logo', brand: 'Zorvex' })[0].text, 'Zorvex Logo');
});

test('queries: every title of the test list gives a plausible search (no police sentence words)', async () => {
  const { buildQueries } = await lib('queries.js');
  const snapshot = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'e2e', 'snapshot.json'), 'utf8'));
  assert.ok(snapshot.objects.length >= 16);
  for (const object of snapshot.objects) {
    const queries = buildQueries({ title: object.title, description: object.description });
    assert.ok(queries.length >= 1, object.title);
    for (const query of queries) {
      assert.doesNotMatch(query.text, /\b(have|you|familiar|recogni[sz]e|identify|depicted|details|provide|hanging|behind|information)\b/i, `${object.title} -> ${query.text}`);
      assert.ok(query.text.length <= 90);
    }
  }
});

test('country names from public data are turned into codes, so they can be shown in the reader\'s language', async () => {
  const { countryCodeFromName } = await lib('countries.js');
  assert.equal(countryCodeFromName('Germany'), 'DE');
  assert.equal(countryCodeFromName('en:united-states'), 'US');
  assert.equal(countryCodeFromName('france'), 'FR');
  assert.equal(countryCodeFromName('United Kingdom'), 'GB');
  assert.equal(countryCodeFromName('Czech Republic'), 'CZ');
  assert.equal(countryCodeFromName('Côte d’Ivoire'), 'CI');
  assert.equal(countryCodeFromName('Atlantis'), '');
  assert.equal(countryCodeFromName(''), '');
  assert.equal(countryCodeFromName(null), '');
});

test('a title that the server only guessed, and that is one generic word, gives no search to start from', async () => {
  const { buildQueries } = await lib('queries.js');
  // "Blanket" alone finds every blanket: the field stays empty until the person types or confirms words
  assert.deepEqual(buildQueries({ title: 'Blanket', titleGuessed: true }), []);
  assert.deepEqual(buildQueries({ title: 'Tiles', titleGuessed: true, words: '', brand: '' }), []);
  // two meaningful words are kept, and so is an official title of one word
  assert.equal(buildQueries({ title: 'Blue lunch box', titleGuessed: true })[0].text, 'Blue lunch box');
  assert.equal(buildQueries({ title: 'Blanket', titleGuessed: false })[0].text, 'Blanket');
  // what the person types or confirms is always used, and a guessed single word is not added to it
  const withBrand = buildQueries({ title: 'Blanket', titleGuessed: true, brand: 'Marazzi' });
  assert.equal(withBrand[0].text, 'Marazzi');
  assert.equal(withBrand.some((query) => query.id === 'title'), false);
});

test('the numbers to call in immediate danger: all four, the one of the browser region first', async () => {
  const { emergencyNumbers, regionOf } = await lib('help.js');
  const numbers = (languages) => emergencyNumbers(languages).map((group) => group.number);
  // never one single number: the program of the object says nothing about where the person is
  for (const languages of [[], ['en'], ['fr-FR'], ['es-MX'], ['xx'], undefined, 'en-GB']) {
    assert.deepEqual([...numbers(languages)].sort(), ['000', '112', '911', '999'], JSON.stringify(languages));
  }
  assert.equal(numbers(['en-US'])[0], '911');
  assert.equal(numbers(['en'])[0], '911');
  assert.equal(numbers(['fr-CA', 'fr'])[0], '911');
  assert.equal(numbers(['fr-FR'])[0], '112');
  assert.equal(numbers(['de'])[0], '112');
  assert.equal(numbers(['es-ES'])[0], '112');
  assert.equal(numbers(['en-GB'])[0], '999');
  assert.equal(numbers(['en-AU'])[0], '000');
  assert.equal(numbers(['zh-CN', 'fr-FR'])[0], '112', 'the first language that points to a region is used');
  assert.equal(regionOf('fr-CA'), 'CA');
  assert.equal(regionOf('fr'), 'FR');
  assert.equal(regionOf(''), '');
  assert.deepEqual(emergencyNumbers(['en-US']).find((group) => group.number === '911').regions, ['US', 'CA']);
});

test('a loading problem (lost connection) is told apart from a bug', async () => {
  const { isLoadProblem } = await lib('connection.js');
  assert.equal(isLoadProblem(new TypeError('Failed to fetch dynamically imported module: https://x/views/list.js')), true);
  assert.equal(isLoadProblem(new TypeError('Importing a module script failed.')), true);
  assert.equal(isLoadProblem(new Error('error loading dynamically imported module')), true);
  assert.equal(isLoadProblem(new TypeError('Load failed')), true);
  assert.equal(isLoadProblem(new Error('anything'), false), true, 'the browser says it is offline');
  assert.equal(isLoadProblem(new TypeError("Cannot read properties of undefined (reading 'x')"), true), false);
  assert.equal(isLoadProblem(null, true), false);
});

test('the hotlines are only home pages of the organizations, with texts that promise nothing we cannot check', async () => {
  const fs = require('node:fs');
  const { HOTLINES } = await lib('hotlines.js');
  for (const line of HOTLINES) {
    const url = new URL(line.url);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.pathname, '/', `${line.id}: no deep link`);
    assert.equal(url.search + url.hash, '');
  }
  const dir = path.join(__dirname, '..', 'public', 'i18n');
  for (const file of fs.readdirSync(dir).filter((name) => /^[a-z]{2}\.json$/.test(name))) {
    const catalog = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const text = Object.entries(catalog).filter(([key]) => key.startsWith('hotline.') || key.startsWith('help.')).map(([, value]) => value).join('\n');
    // nothing about an answer time, a result or a promise made on behalf of an organization
    assert.doesNotMatch(text, /\b(within|24 ?h|24 hours|guarantee|will answer|always answer)\b/i, file);
  }
  const fr = JSON.parse(fs.readFileSync(path.join(dir, 'fr.json'), 'utf8'));
  assert.match(fr['hotline.cybertipca.name'], /Cyberaide/);
  assert.match(fr['hotline.cybertipca.short'], /Cyberaide/);
});
