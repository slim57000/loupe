const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const lib = (name) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'lib', name)).href);

test('normalizeUrl adds https, removes tracking and fragments', async () => {
  const { normalizeUrl } = await lib('safety.js');
  const r = normalizeUrl('  www.example.com/p/12?utm_source=x&color=blue&fbclid=abc#top ');
  assert.equal(r.ok, true);
  assert.equal(r.url, 'https://www.example.com/p/12?color=blue');
  assert.equal(r.domain, 'example.com');
  assert.equal(normalizeUrl('http://shop.example.co.uk/a').domain, 'example.co.uk');
});

test('normalizeUrl refuses empty, dangerous and private addresses', async () => {
  const { normalizeUrl } = await lib('safety.js');
  assert.equal(normalizeUrl('').reason, 'empty');
  assert.equal(normalizeUrl('javascript:alert(1)').reason, 'scheme');
  assert.equal(normalizeUrl('data:text/html,hi').reason, 'scheme');
  assert.equal(normalizeUrl('file:///etc/passwd').reason, 'scheme');
  assert.equal(normalizeUrl('mailto:a@b.co').reason, 'scheme');
  assert.equal(normalizeUrl('https://user:pw@example.com/').reason, 'credentials');
  assert.equal(normalizeUrl('http://127.0.0.1/admin').reason, 'private-host');
  assert.equal(normalizeUrl('http://192.168.0.2/x').reason, 'private-host');
  assert.equal(normalizeUrl('http://localhost:3000/').reason, 'invalid');
  assert.equal(normalizeUrl('http://printer.local/').reason, 'private-host');
  assert.equal(normalizeUrl('hello world').ok, false);
  assert.equal(normalizeUrl('x'.repeat(2500)).reason, 'too-long');
});

test('social network profiles are refused with a clear reason', async () => {
  const { checkLeadUrl } = await lib('safety.js');
  const refused = [
    'https://www.facebook.com/some.person',
    'https://m.facebook.com/profile.php?id=123',
    'https://instagram.com/someone/',
    'https://www.instagram.com/p/AbC123/',
    'https://twitter.com/someone',
    'https://x.com/someone/status/12',
    'https://www.tiktok.com/@someone',
    'https://www.snapchat.com/add/someone',
    'https://www.linkedin.com/in/someone',
    'https://www.youtube.com/@someone',
    'https://www.youtube.com/channel/UC123',
    'https://www.reddit.com/user/someone',
    'https://t.me/someone',
    'https://someone.tumblr.com/',
    'https://www.pinterest.com/someone/',
    'https://vk.com/id123'
  ];
  for (const url of refused) {
    const r = checkLeadUrl(url);
    assert.equal(r.ok, false, url);
    assert.equal(r.reason, 'social-profile', url);
  }
});

test('seller and member pages are refused as pages about a person', async () => {
  const { checkLeadUrl } = await lib('safety.js');
  for (const url of [
    'https://www.ebay.com/usr/someseller',
    'https://www.vinted.fr/member/12345-someone',
    'https://www.etsy.com/people/someone',
    'https://www.leboncoin.fr/profil/abc',
    'https://www.marktplaats.nl/u/someone/1234/'
  ]) {
    const r = checkLeadUrl(url);
    assert.equal(r.ok, false, url);
    assert.equal(r.reason, 'person-page', url);
  }
});

test('shops, catalogues, videos and marketplace items are accepted', async () => {
  const { checkLeadUrl } = await lib('safety.js');
  for (const url of [
    'https://www.amazon.com/dp/B000123',
    'https://www.ebay.com/itm/123456',
    'https://www.etsy.com/listing/123/blue-box',
    'https://www.facebook.com/marketplace/item/123456789/',
    'https://www.youtube.com/watch?v=abc',
    'https://www.pinterest.com/pin/1234/',
    'https://www.reddit.com/r/whatisthisthing/comments/abc/blue_box/',
    'https://www.google.com/maps/place/Hotel+Example',
    'https://www.example-shop.de/produkt/blaue-box'
  ]) {
    const r = checkLeadUrl(url);
    assert.equal(r.ok, true, url);
  }
});

test('search result pages and official pages are not leads', async () => {
  const { checkLeadUrl } = await lib('safety.js');
  assert.equal(checkLeadUrl('https://www.google.com/search?q=blue+box').reason, 'search-page');
  assert.equal(checkLeadUrl('https://lens.google.com/uploadbyurl?url=x').reason, 'search-page');
  assert.equal(checkLeadUrl('https://www.bing.com/images/search?q=x').reason, 'search-page');
  assert.equal(checkLeadUrl('https://yandex.com/images/search?rpt=imageview').reason, 'search-page');
  assert.equal(checkLeadUrl('https://tineye.com/search/abc').reason, 'search-page');
  assert.equal(checkLeadUrl('https://www.europol.europa.eu/stopchildabuse/6444').reason, 'official');
  assert.equal(checkLeadUrl('https://www.dhs.gov/know2protect').reason, 'official');
  assert.equal(checkLeadUrl('https://tips.fbi.gov/home').reason, 'official');
});

test('notes: e-mails, @usernames and phone numbers are refused, normal notes pass', async () => {
  const { checkNote } = await lib('safety.js');
  assert.equal(checkNote('Sold in Spain, same pattern on the lid').ok, true);
  assert.equal(checkNote('model 20240615 blue').ok, true);
  assert.equal(checkNote('contact bob@example.com').reason, 'email');
  assert.equal(checkNote('see @someone on there').reason, 'handle');
  assert.equal(checkNote('call 505-555-0134').reason, 'phone');
  assert.equal(checkNote('call +33 6 12 34 56 78').reason, 'phone');
  assert.equal(checkNote('0612345678').reason, 'phone');
  assert.equal(checkNote('x'.repeat(500)).text.length, 200);
  assert.equal(checkNote(null).ok, true);
});

test('short links are refused: we cannot see where they lead', async () => {
  const { checkLeadUrl, isShortLink } = await lib('safety.js');
  for (const url of [
    'https://bit.ly/3abcDEF', 'https://t.co/AbCdE', 'https://tinyurl.com/yabc', 'https://goo.gl/maps/abc', 'https://lnkd.in/abc',
    'https://amzn.to/3xYz', 'https://a.co/d/abc', 'https://ebay.us/abc', 'https://pin.it/abc', 'https://is.gd/abc', 'https://rb.gy/abc'
  ]) {
    assert.equal(checkLeadUrl(url).reason, 'short-link', url);
  }
  assert.equal(isShortLink('https://www.example-shop.de/produkt/blaue-box'), false);
  // a real video address stays valid
  assert.equal(checkLeadUrl('https://youtu.be/abc').ok, true);
});

test('redirectors are refused: the final page is hidden in the address', async () => {
  const { checkLeadUrl } = await lib('safety.js');
  for (const url of [
    'https://www.google.com/url?q=https://shop.example/a',
    'https://l.facebook.com/l.php?u=https%3A%2F%2Fshop.example%2Fa',
    'https://shop.example/redirect?url=https%3A%2F%2Fother.example%2Fa',
    'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fshop.example'
  ]) {
    assert.equal(checkLeadUrl(url).reason, 'redirector', url);
  }
  // an ordinary query that is not an address is fine
  assert.equal(checkLeadUrl('https://shop.example/p/1?q=blue').ok, true);
});

test('saved, archived and translated copies are refused', async () => {
  const { checkLeadUrl } = await lib('safety.js');
  for (const url of [
    'https://web.archive.org/web/2020/https://shop.example/p',
    'https://archive.ph/AbCd', 'https://archive.is/AbCd', 'https://archive.today/AbCd',
    'https://webcache.googleusercontent.com/search?q=cache:shop.example/p',
    'https://shop-example.translate.goog/p?_x_tr_sl=fr'
  ]) {
    assert.equal(checkLeadUrl(url).reason, 'mirror', url);
  }
});

test('more networks and bio pages are refused, product pages on the same sites still pass', async () => {
  const { checkLeadUrl } = await lib('safety.js');
  for (const url of [
    'https://www.threads.net/@someone', 'https://ok.ru/profile/123', 'https://weibo.com/u/123', 'https://linktr.ee/someone',
    'https://onlyfans.com/someone', 'https://www.twitch.tv/someone', 'https://beacons.ai/someone', 'https://bio.link/someone',
    'https://github.com/johndoe', 'https://medium.com/@someone/post', 'https://www.flickr.com/photos/johndoe/123',
    'https://nitter.net/someone', 'https://www.tripadvisor.com/Profile/abc', 'https://www.depop.com/someone/'
  ]) {
    assert.equal(checkLeadUrl(url).ok, false, url);
    assert.match(checkLeadUrl(url).reason, /social-profile|person-page/, url);
  }
  for (const url of ['https://www.pinterest.ca/pin/123/', 'https://www.depop.com/products/abc-123/', 'https://www.facebook.com/marketplace/item/123/']) {
    assert.equal(checkLeadUrl(url).ok, true, url);
  }
  for (const url of ['https://www.amazon.com/hz/wishlist/ls/ABC', 'https://whitepages.com/name/x']) {
    assert.equal(checkLeadUrl(url).reason, 'person-page', url);
  }
});

test('affiliate and tracking parameters are removed, product parameters are kept', async () => {
  const { checkLeadUrl } = await lib('safety.js');
  const amazon = checkLeadUrl('https://www.amazon.com/dp/B000123?tag=aff-20&ref=sr_1_1&th=1&psc=1&qid=123&keywords=x&color=blue&pd_rd_w=abc&linkCode=ll1');
  assert.equal(amazon.ok, true);
  assert.equal(amazon.url, 'https://www.amazon.com/dp/B000123?color=blue');
  const ebay = checkLeadUrl('https://www.ebay.com/itm/123?mkevt=1&mkcid=1&campid=5&customid=x&hash=item1');
  assert.equal(ebay.url, 'https://www.ebay.com/itm/123?hash=item1');
});

test('notes accept barcodes, dates, sizes and prices', async () => {
  const { checkNote } = await lib('safety.js');
  for (const note of [
    'Barcode 4006381333931', 'UPC 012345678905', 'EAN 4 006381 333931', 'sold 2019 03 2020', 'size 12 34 56', 'price 12.50 15.00 20.00',
    '2019-03-20', '03/20/2019', 'ref 2019 2020 2021', '10, 12, 14, 16', 'item #1234567', 'Sold in Spain, same pattern'
  ]) {
    assert.equal(checkNote(note).ok, true, note);
  }
});

test('notes still refuse real phone numbers, e-mails and handles', async () => {
  const { checkNote } = await lib('safety.js');
  for (const note of ['call (505) 555 0134', '06 12 34 56 78', '15055550134', '0033612345678', '555-0134']) {
    assert.equal(checkNote(note).reason, 'phone', note);
  }
  assert.equal(checkNote('mail me: a.b@example.org').reason, 'email');
  assert.equal(checkNote('ask @shop_owner').reason, 'handle');
  assert.equal(checkNote('@12.50').ok, true);
});

test('checkText: the same guard for details, words and brand (phones can be allowed for words)', async () => {
  const { checkText } = await lib('safety.js');
  assert.equal(checkText('Lisbon, Portugal', { max: 80 }).ok, true);
  assert.equal(checkText('2019', { max: 60 }).ok, true);
  assert.equal(checkText('call 505-555-0134', { max: 80 }).reason, 'phone');
  assert.equal(checkText('a@b.co', { max: 80 }).reason, 'email');
  assert.equal(checkText('@someone', { max: 80 }).reason, 'handle');
  const cut = checkText('x'.repeat(300), { max: 80 });
  assert.equal(cut.text.length, 80);
  assert.equal(checkText(undefined).ok, true);
  assert.equal(checkText('line one\nline two', { keepLines: true, max: 100 }).text, 'line one\nline two');
});

test('removePersonalData keeps the words of a label and drops phones, e-mails and handles', async () => {
  const { removePersonalData } = await lib('safety.js');
  const out = removePersonalData('SHOP TEL 505 555 0134 mail a@b.com @foo EST 1987\nline2 4006381333931');
  assert.doesNotMatch(out, /555|a@b|@foo/);
  assert.match(out, /SHOP/);
  assert.match(out, /EST 1987/);
  assert.match(out, /4006381333931/);
});
