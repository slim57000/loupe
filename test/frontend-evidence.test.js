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

test('the same shop in several countries counts as ONE site, so it is not ready', async () => {
  const { evaluate, siteName } = await lib('evidence.js');
  const result = evaluate([
    { url: 'https://www.amazon.com/dp/1', level: 'exact' },
    { url: 'https://www.amazon.co.uk/dp/1', level: 'exact' },
    { url: 'https://www.amazon.de/dp/1', level: 'exact' }
  ]);
  assert.equal(result.ready, false);
  assert.equal(result.exactCount, 3);
  assert.deepEqual(result.exactSites, ['amazon']);
  assert.equal(result.sitesMissing, 1);
  assert.equal(result.sameShop, true);
  // two merchants are enough, whatever their country
  const two = evaluate([
    { url: 'https://www.amazon.de/dp/1', level: 'exact' },
    { url: 'https://www.ebay.fr/itm/1', level: 'exact' }
  ]);
  assert.equal(two.ready, true);
  assert.equal(two.sameShop, false);
  assert.equal(two.sitesMissing, 0);
  // the name of a site: the merchant, without www, language or country ending
  assert.equal(siteName('www.amazon.co.uk'), 'amazon');
  assert.equal(siteName('m.ebay.de'), 'ebay');
  assert.equal(siteName('www.shop.example.com.au'), 'example');
  // hosted shops stay separate: every subdomain is another owner
  assert.notEqual(siteName('shop-a.myshopify.com'), siteName('shop-b.myshopify.com'));
});

test('leadKey: the same page written two ways is one page', async () => {
  const { leadKey } = await lib('evidence.js');
  assert.equal(leadKey('https://www.Amazon.com/dp/1/?b=2&a=1'), leadKey('https://m.amazon.com/dp/1?a=1&b=2'));
  assert.notEqual(leadKey('https://amazon.com/dp/1'), leadKey('https://amazon.com/dp/2'));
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

test('the same website under another name or on its picture host counts once (aliases)', async () => {
  const { evaluate, siteName } = await lib('evidence.js');
  const same = [
    ['www.amazon.com', 'amzn.com'], ['www.amazon.com', 'm.media-amazon.com'], ['www.amazon.com', 'images-na.ssl-images-amazon.com'], ['www.amazon.com', 'aax-us-east.amazon-adsystem.com'],
    ['www.ebay.com', 'i.ebayimg.com'], ['www.ebay.de', 'www.ebay-kleinanzeigen.de'], ['www.ebay.de', 'www.kleinanzeigen.de'], ['www.etsy.com', 'i.etsystatic.com'],
    ['www.aliexpress.com', 'ae01.alicdn.com'], ['www.walmart.com', 'i5.walmartimages.com'], ['fr.shein.com', 'img.ltwebstatic.com'], ['www.temu.com', 'img.kwcdn.com'],
    ['www.pinterest.com', 'i.pinimg.com'], ['www.facebook.com', 'www.fb.com'], ['www.youtube.com', 'youtu.be'], ['www.youtube.com', 'i.ytimg.com'],
    ['www.mercadolibre.com.mx', 'www.mercadolivre.com.br'], ['twitter.com', 'x.com']
  ];
  for (const [a, b] of same) {
    assert.equal(siteName(a), siteName(b), `${a} and ${b}`);
    const result = evaluate([{ url: `https://${a}/p/1`, level: 'exact' }, { url: `https://${b}/p/2`, level: 'exact' }]);
    assert.equal(result.ready, false, `${a} + ${b}`);
    assert.equal(result.sameShop, true, `${a} + ${b}`);
  }
  // other sites are not merged by the table
  assert.notEqual(siteName('www.amazon.com'), siteName('www.ebay.com'));
  assert.notEqual(siteName('www.etsy.com'), siteName('www.ebay.com'));
});

test('two-level public suffixes that were missing are known, so two shops there are two sites', async () => {
  const { registrableDomain, evaluate } = await lib('evidence.js');
  for (const suffix of ['com.cy', 'com.pa', 'co.cr', 'com.do', 'com.gt', 'co.ve', 'com.qa', 'com.kw', 'ac.nz', 'gov.au', 'com.sg', 'co.nz', 'com.ar']) {
    assert.equal(registrableDomain(`www.shop-a.${suffix}`), `shop-a.${suffix}`, suffix);
    const result = evaluate([{ url: `https://a.${suffix}/p/1`, level: 'exact' }, { url: `https://b.${suffix}/p/2`, level: 'exact' }]);
    assert.equal(result.ready, true, suffix);
  }
});

test('blogspot: the same blog in two countries is one site, two different blogs are two sites', async () => {
  const { registrableDomain, evaluate, siteName } = await lib('evidence.js');
  assert.equal(siteName('a.blogspot.co.uk'), siteName('a.blogspot.com'));
  assert.equal(siteName('a.blogspot.fr'), siteName('www.a.blogspot.com'));
  assert.notEqual(siteName('a.blogspot.com'), siteName('b.blogspot.com'));
  assert.equal(registrableDomain('x.a.blogspot.co.uk'), 'a.blogspot.co.uk', 'the blog is the owner, not blogspot.co.uk');
  assert.equal(evaluate([{ url: 'https://a.blogspot.co.uk/p/1', level: 'exact' }, { url: 'https://a.blogspot.com/p/1', level: 'exact' }]).ready, false);
  assert.equal(evaluate([{ url: 'https://a.blogspot.com/p/1', level: 'exact' }, { url: 'https://b.blogspot.com/p/1', level: 'exact' }]).ready, true);
});

test('two shop search pages can no longer make a report ready: they are refused before they become leads', async () => {
  const { checkLeadUrl } = await lib('safety.js');
  const { evaluate } = await lib('evidence.js');
  const checked = ['https://www.amazon.com/s?k=blue+lunch+box', 'https://www.ebay.com/sch/i.html?_nkw=blue+lunch+box'].map((url) => checkLeadUrl(url));
  assert.deepEqual(checked.map((result) => result.ok), [false, false]);
  const leads = checked.filter((result) => result.ok).map((result) => ({ url: result.url, level: 'exact' }));
  assert.equal(evaluate(leads).ready, false);
});
