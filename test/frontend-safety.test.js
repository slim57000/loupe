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
