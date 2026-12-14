const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const lib = (name) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'lib', name)).href);

test('registrableDomain handles simple, multi-part and hosting domains', async () => {
  const { registrableDomain } = await lib('evidence.js');
  assert.equal(registrableDomain('www.example.com'), 'example.com');
  assert.equal(registrableDomain('shop.example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('www.shop.example.com.au'), 'example.com.au');
  assert.equal(registrableDomain('m.leboncoin.fr'), 'leboncoin.fr');
  assert.equal(registrableDomain('EXAMPLE.COM.'), 'example.com');
  assert.equal(registrableDomain('example'), 'example');
  assert.equal(registrableDomain('192.168.1.5'), '192.168.1.5');
  assert.equal(registrableDomain(''), '');
  // hosting platforms: every subdomain is another owner
  assert.equal(registrableDomain('shop-a.myshopify.com'), 'shop-a.myshopify.com');
  assert.equal(registrableDomain('www.shop-b.myshopify.com'), 'shop-b.myshopify.com');
  assert.equal(registrableDomain('someone.github.io'), 'someone.github.io');
});

test('domainOfUrl reads the domain of a full address and survives garbage', async () => {
  const { domainOfUrl } = await lib('evidence.js');
  assert.equal(domainOfUrl('https://www.amazon.co.uk/dp/B000?x=1'), 'amazon.co.uk');
  assert.equal(domainOfUrl('not a url'), '');
});

test('two exact leads on two different domains make the report ready', async () => {
  const { evaluate, isReady } = await lib('evidence.js');
  const leads = [
    { url: 'https://shop-a.example/p/1', level: 'exact' },
    { url: 'https://www.shop-b.example/item/9', level: 'exact' }
  ];
  const result = evaluate(leads);
  assert.equal(result.ready, true);
  assert.equal(result.exactCount, 2);
  assert.deepEqual(result.exactDomains, ['shop-a.example', 'shop-b.example']);
  assert.equal(isReady(leads), true);
});

test('two exact leads on the SAME domain are not enough', async () => {
  const { evaluate } = await lib('evidence.js');
  const result = evaluate([
    { url: 'https://shop.example/a', level: 'exact' },
    { url: 'https://www.shop.example/b', level: 'exact' }
  ]);
  assert.equal(result.ready, false);
  assert.equal(result.exactCount, 2);
  assert.equal(result.domainsMissing, 1);
});

test('brand, similar and unsure leads never count towards readiness', async () => {
  const { evaluate } = await lib('evidence.js');
  const result = evaluate([
    { url: 'https://a.example/1', level: 'exact' },
    { url: 'https://b.example/1', level: 'brand' },
    { url: 'https://c.example/1', level: 'similar' },
    { url: 'https://d.example/1', level: 'unsure' },
    { url: 'https://e.example/1', level: 'whatever' }
  ]);
  assert.equal(result.ready, false);
  assert.equal(result.exactCount, 1);
  assert.equal(result.byLevel.unsure, 2); // unknown levels count as unsure
});

test('empty, missing or invalid input is never ready', async () => {
  const { evaluate } = await lib('evidence.js');
  assert.equal(evaluate([]).ready, false);
  assert.equal(evaluate(null).ready, false);
  assert.equal(evaluate(undefined).ready, false);
  assert.equal(evaluate([{ level: 'exact' }, { level: 'exact', url: '' }]).ready, false);
  assert.equal(evaluate([{ url: 'garbage', level: 'exact' }, { url: 'also garbage', level: 'exact' }]).ready, false);
});

test('the same shop in two countries is ready (contract) but gets a warning', async () => {
  const { evaluate } = await lib('evidence.js');
  const result = evaluate([
    { url: 'https://www.amazon.de/dp/1', level: 'exact' },
    { url: 'https://www.amazon.fr/dp/1', level: 'exact' }
  ]);
  assert.equal(result.ready, true);
  assert.equal(result.sameShopWarning, true);
  const other = evaluate([
    { url: 'https://www.amazon.de/dp/1', level: 'exact' },
    { url: 'https://www.ebay.fr/itm/1', level: 'exact' }
  ]);
  assert.equal(other.sameShopWarning, false);
});

test('nextIdeas suggests useful next steps and never more than three', async () => {
  const { nextIdeas } = await lib('evidence.js');
  const none = nextIdeas({ leads: [] });
  assert.ok(none.includes('wholePicture'));
  assert.ok(none.length <= 3);
  const one = nextIdeas({ leads: [{ url: 'https://a.example/1', level: 'exact' }], words: 'abc', brand: 'x' });
  assert.ok(one.includes('otherWebsite'));
  const place = nextIdeas({ kind: 'place', leads: [] });
  assert.ok(place.includes('map') || place.length === 3);
  assert.deepEqual(nextIdeas(null).length <= 3, true);
});
