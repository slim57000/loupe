'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cleanText, stripTipText, deriveTitle, extractJsonObject, mailtoParts, parseTraceObject, parseIdentify2Protect
} = require('../proxy/parsers');
const { fixture } = require('./helpers');

const EUROPOL_URL = 'https://www.europol.europa.eu/stopchildabuse';
const DHS_URL = 'https://www.dhs.gov/know2protect/identify2protect';

test('cleanText décode les entités, retire balises et espaces insécables', () => {
  assert.equal(cleanText('Have&nbsp;you   seen <b>this</b>&nbsp;t-shirt? &amp;nbsp;'), 'Have you seen this t-shirt?');
  assert.equal(cleanText('Hawai&#039;i &quot;ok&quot; &#x41;'), 'Hawai\'i "ok" A');
  assert.equal(cleanText('<p>a</p><p>b</p>'), 'a b');
  assert.equal(cleanText('x ​y\u0000z'), 'x y z');
  assert.equal(cleanText('1 < 2 > 0'), '1 2 0');
  assert.equal(cleanText('<script>alert(1)</script>ok<style>p{}</style>'), 'ok');
  assert.equal(cleanText('before <script>alert(1)'), 'before');
  assert.equal(cleanText(null), '');
  assert.equal(cleanText('a'.repeat(50), 10).length, 10);
});

test('stripTipText retire « Submit Tip… » sous toutes ses formes', () => {
  assert.equal(stripTipText('Do you recognize this? Submit Tip for Object Number 27-0003'), 'Do you recognize this?');
  assert.equal(stripTipText('Submit Tip for Object Number: 25-0008 Where is this?'), 'Where is this?');
  assert.equal(stripTipText('Look. Submit a tip.'), 'Look.');
  assert.equal(stripTipText('Nothing to remove'), 'Nothing to remove');
});

test('extractJsonObject compte les accolades hors chaînes', () => {
  const html = 'x window.SERVER_DATA={"a":"}; </b>","b":{"c":[1,2,{"d":"\\"}"}]}}; trailing {not json}';
  assert.deepEqual(extractJsonObject(html, 'window.SERVER_DATA='), { a: '}; </b>', b: { c: [1, 2, { d: '"}' }] } });
  assert.equal(extractJsonObject('nothing here', 'window.SERVER_DATA='), null);
  assert.equal(extractJsonObject('window.SERVER_DATA={"a":', 'window.SERVER_DATA='), null);
  assert.equal(extractJsonObject('window.SERVER_DATA={broken};', 'window.SERVER_DATA='), null);
});

test('deriveTitle : titre propre issu de la question, jamais la phrase entière', () => {
  const cases = [
    ['Can you provide more details about these tiles?', 'Tiles'],
    ['Have you seen this t-shirt?', 'T-shirt'],
    ['Is this blouse familiar to you?', 'Blouse'],
    ['Do you recognise this clothing item?', 'Clothing item'],
    ['Is this logo familiar to you?', 'Logo'],
    ['Do you recognise the logo on this clothing item?', 'Logo on clothing item'],
    ['Are you able to identify the depicted logo?', 'Logo']
  ];
  for (const [summary, expected] of cases) assert.equal(deriveTitle(summary, 'C1'), expected, summary);
  assert.equal(deriveTitle('What is this thing?', 'C46012025'), 'Object C46012025');
});

test('Europol : parseur sur la page SERVER_DATA', () => {
  const items = parseTraceObject(fixture('europol.html'), EUROPOL_URL);
  assert.equal(items.length, 6);
  const [tiles, shirt, logo] = items;

  assert.equal(tiles.reference, 'C46012025');
  assert.equal(tiles.title, 'Tiles');
  assert.equal(tiles.description, 'Can you provide more details about these tiles?');
  assert.equal(tiles.pageUrl, 'https://www.europol.europa.eu/stopchildabuse/6444');
  // plus grande vignette
  assert.equal(tiles.imageUrl, 'https://www.europol.europa.eu/cms/sites/default/files/styles/1940x/public/images/C46012025.png?itok=bcUq9sDY');

  // tiret typographique (U+2010) dans « TRACE AN OBJECT ‐ C45012025 », entités doublement encodées, accolades dans le texte
  assert.equal(shirt.reference, 'C45012025');
  assert.equal(shirt.title, 'T-shirt');
  assert.match(shirt.description, /^Have you seen this t-shirt\? Look at the \{logo\}; a closing \}; is just text\.$/);
  assert.equal(shirt.imageUrl, 'https://www.europol.europa.eu/cms/sites/default/files/styles/1940x/public/images/C45012025.PNG?itok=kYIko4VQ');

  // alias absolu accepté, image absolue prise dans mainImage.url
  assert.equal(logo.pageUrl, 'https://www.europol.europa.eu/stopchildabuse/6226');
  assert.equal(logo.title, 'Logo on clothing item');

  for (const item of items) {
    assert.doesNotMatch(item.description, /&|<|>|Submit Tip/);
    assert.notEqual(item.title, item.description);
  }
});

test('httpsUrl : valeur vide ou dangereuse => chaîne vide', () => {
  const { httpsUrl } = require('../proxy/parsers');
  const base = 'https://www.europol.europa.eu/stopchildabuse';
  assert.equal(httpsUrl('', base), '');
  assert.equal(httpsUrl(undefined, base), '');
  assert.equal(httpsUrl('  ', base), '');
  assert.equal(httpsUrl('javascript:alert(1)', base), '');
  assert.equal(httpsUrl('data:image/png;base64,AAAA', base), '');
  assert.equal(httpsUrl('http://www.europol.europa.eu/a.png', base), '');
  assert.equal(httpsUrl('https://user:pw@www.europol.europa.eu/a.png', base), '');
  assert.equal(httpsUrl('/a.png#frag', base), 'https://www.europol.europa.eu/a.png');
});

test('Europol : page cassée ou vide => liste vide, jamais d\'exception', () => {
  assert.deepEqual(parseTraceObject('', EUROPOL_URL), []);
  assert.deepEqual(parseTraceObject('<html>maintenance</html>', EUROPOL_URL), []);
  assert.deepEqual(parseTraceObject('<script>window.SERVER_DATA={"NodeLoader":{"node":{}}};</script>', EUROPOL_URL), []);
  assert.deepEqual(parseTraceObject('<script>window.SERVER_DATA={"NodeLoader":{"node":{"lists":[null,{"items":[null,42,"x"]}]}}};</script>', EUROPOL_URL), []);
});

test('DHS : parseur sur les cartes field__item', () => {
  const items = parseIdentify2Protect(fixture('dhs.html'), DHS_URL);
  // la carte sans bouton est ignorée, le doublon de référence aussi
  assert.deepEqual(items.map((item) => item.reference), ['27-0003', '25-0008', '25-0006']);
  const [apartment, tiles, ball] = items;

  assert.equal(apartment.title, 'Apartment Complex');
  assert.equal(apartment.description, 'Do you recognize this apartment complex?');
  assert.equal(apartment.imageUrl, 'https://www.dhs.gov/sites/default/files/2026-10/Identify2Protect%20Square%20Images_27-0003.jpg');
  assert.equal(apartment.pageUrl, DHS_URL);
  assert.equal(apartment.tipEmail, 'identify2protect@hsi.dhs.gov');

  // « (Object Number: 25-0008) » avec deux-points retiré du titre, &nbsp; / &amp;nbsp; et « Submit Tip » retirés
  assert.equal(tiles.title, 'Bathroom Tiles');
  assert.equal(tiles.description, 'This image depicts the tile design of a bathtub seen in Japan in 2010. Do you know where in Japan this is located?');

  assert.equal(ball.title, 'Monkey Ball');
  assert.equal(ball.description, "Do you recognize this object? It was seen in Hawai'i.");
  // l'adresse du bouton est lue telle quelle ici ; c'est la normalisation (lists.js) qui exige un domaine dhs.gov
  assert.equal(ball.tipEmail, 'attacker@evil.example');

  for (const item of items) assert.doesNotMatch(`${item.title} ${item.description}`, /&nbsp;|&amp;|Submit|Object Number/);
});

test('DHS : carte englobante ignorée au profit des cartes intérieures', () => {
  const html = `<div class="field__item">
    <div class="field__item"><a href="/a.jpg" target="_blank"></a><h3>First</h3><p>One <a class="usa-button" href="mailto:a@hsi.dhs.gov?subject=Object%3A%2011-0001">Submit Tip for Object Number 11-0001</a></p></div>
    <div class="field__item"><a href="/b.jpg" target="_blank"></a><h3>Second</h3><p>Two <a class="usa-button" href="mailto:a@hsi.dhs.gov?subject=Object%3A%2011-0002">Submit Tip for Object Number 11-0002</a></p></div>
  </div>`;
  const items = parseIdentify2Protect(html, DHS_URL);
  assert.deepEqual(items.map((item) => [item.reference, item.title, item.description]), [
    ['11-0001', 'First', 'One'],
    ['11-0002', 'Second', 'Two']
  ]);
});

test('DHS : page sans cartes => liste vide', () => {
  assert.deepEqual(parseIdentify2Protect('<html><body>Service unavailable</body></html>', DHS_URL), []);
  assert.deepEqual(parseIdentify2Protect('', DHS_URL), []);
});

test('DHS : seconde page, mêmes cartes', () => {
  const items = parseIdentify2Protect(fixture('dhs-extra.html'), 'https://www.dhs.gov/know2protect/additional-identify2protect-objects');
  assert.deepEqual(items.map((item) => [item.reference, item.title]), [['26-0001', 'Beach Towel'], ['26-0002', 'Lamp']]);
  assert.equal(items[0].pageUrl, 'https://www.dhs.gov/know2protect/additional-identify2protect-objects');
});

test('mailtoParts n\'accepte que des adresses sérieuses', () => {
  assert.deepEqual(mailtoParts('mailto:Identify2Protect@hsi.dhs.gov?subject=Identify2Protect%20Object%3A%2025-0002'), {
    address: 'identify2protect@hsi.dhs.gov', subject: 'Identify2Protect Object: 25-0002'
  });
  assert.equal(mailtoParts('https://example.org'), null);
  assert.equal(mailtoParts('mailto:not an address'), null);
  assert.equal(mailtoParts('mailto:%E0%A4%A@x.org'), null);
});
