'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cleanText, stripTipText, deriveTitle, extractJsonObject, mailtoParts, parseTraceObject, parseIdentify2Protect,
  markupIsBounded, PageRejected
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
  // mots trop généraux : jamais un titre trompeur
  for (const summary of ['Can you identify where this picture was taken?', 'Please watch this and tell us more', 'Do you know this game?', 'Is this bed familiar?']) {
    assert.equal(deriveTitle(summary, 'C46012025'), 'Object C46012025', summary);
  }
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

// ---------------------------------------------------------------------------------------------
// HTML piégé : avant correction, ces entrées gelaient la boucle d'événements de 2 s à plus d'une minute.
// Les seuils (1 s, 2 s) sont très au-dessus du temps réel (quelques millisecondes) et très en dessous
// de l'ancien comportement : le test ne dépend pas de la vitesse de la machine.
// ---------------------------------------------------------------------------------------------

function elapsed(task) {
  const started = process.hrtime.bigint();
  const result = task();
  return { result, ms: Number(process.hrtime.bigint() - started) / 1e6 };
}

test('cleanText : texte piégé (balises ouvertes sans fin) traité en temps borné', () => {
  const traps = {
    scripts: '<script '.repeat(100_000),
    divs: '<div>'.repeat(200_000),
    bolds: '<b>'.repeat(1_300_000),
    links: '<a href="x">'.repeat(100_000),
    mismatched: '<b></i>'.repeat(300_000),
    lowers: '<'.repeat(2_000_000),
    comment: `<!-- ${'x'.repeat(2_000_000)}`
  };
  for (const [name, trap] of Object.entries(traps)) {
    const { result, ms } = elapsed(() => cleanText(trap, 200));
    assert.ok(ms < 1000, `${name} : ${Math.round(ms)} ms`);
    assert.equal(typeof result, 'string', name);
  }
  // l'entrée est plafonnée : un texte légitime très long est simplement coupé, jamais refusé
  assert.equal(cleanText(`${'a '.repeat(40_000)}`, 50).length, 50);
});

test('cleanText : script et style retirés, y compris imbriqués dans des entités et sans fermeture', () => {
  assert.equal(cleanText('a<script>x</script>b<SCRIPT type="x">y</SCRIPT >c<style>p{}</style>d'), 'a b c d');
  assert.equal(cleanText('&lt;script&gt;alert(1)&lt;/script&gt;visible'), 'visible');
  assert.equal(cleanText('x<script src=a>never closed'), 'x');
  assert.equal(cleanText('<p>one</p><p>two</p>'), 'one two');
});

test('markupIsBounded : profondeur et nombre de balises plafonnés, balisage normal accepté', () => {
  assert.equal(markupIsBounded(fixture('dhs.html')), true);
  assert.equal(markupIsBounded(fixture('dhs-extra.html')), true);
  assert.equal(markupIsBounded('<div>'.repeat(300)), false, 'profondeur');
  assert.equal(markupIsBounded('<div>'.repeat(150) + '</div>'.repeat(150)), true, 'bien refermé');
  assert.equal(markupIsBounded('<b>'.repeat(10) + '</i>'.repeat(10) + '<b></i>'.repeat(300)), false, 'fermetures qui ne ferment rien');
  assert.equal(markupIsBounded('<p>a<p>b<li>c<li>d'.repeat(500)), true, 'fermetures facultatives');
  assert.equal(markupIsBounded('<div></div>'.repeat(1000), { maxTags: 100 }), false, 'nombre de balises');
  assert.equal(markupIsBounded('<script>' + '<div>'.repeat(10_000) + '</script><div></div>'), true, 'le contenu d\'un script n\'est pas du balisage');
  assert.equal(markupIsBounded('<!-- ' + '<div>'.repeat(10_000) + ' -->'), true);
  assert.equal(markupIsBounded('a < b and c > d'), true);
});

test('DHS : page piégée refusée sans geler (balises ouvertes à la chaîne, cartes imbriquées, trop de cartes)', () => {
  const card = (n) => `<div class="field__item"><a class="usa-button" href="mailto:a@dhs.gov">Submit Tip for Object Number 11-${String(n).padStart(4, '0')}</a>`;
  const traps = {
    nested: Array.from({ length: 50_000 }, (_, n) => card(n % 9000)).join(''),
    inline: '<a class="usa-button" href="mailto:a@dhs.gov">x'.repeat(80_000),
    divs: '<div>'.repeat(500_000),
    flood: Array.from({ length: 2000 }, (_, n) => `${card(n)}</div>`).join('')
  };
  for (const [name, html] of Object.entries(traps)) {
    const { ms } = elapsed(() => assert.throws(() => parseIdentify2Protect(html, DHS_URL), (error) => error instanceof PageRejected && error.code === 'page_not_strictly_valid', name));
    assert.ok(ms < 1500, `${name} : ${Math.round(ms)} ms`);
  }
});

test('DHS : une page de plusieurs centaines de cartes bien formées reste lue en temps raisonnable', () => {
  const html = Array.from({ length: 300 }, (_, n) => `<div class="field__item"><a href="/i${n}.jpg" target="_blank"></a><h3>Object ${n}</h3><p>Text ${n} <a class="usa-button" href="mailto:a@hsi.dhs.gov?subject=Object%3A%2011-${String(n).padStart(4, '0')}">Submit Tip for Object Number 11-${String(n).padStart(4, '0')}</a></p></div>`).join('');
  const { result, ms } = elapsed(() => parseIdentify2Protect(html, DHS_URL));
  assert.equal(result.length, 300);
  assert.ok(ms < 1500, `${Math.round(ms)} ms`);
});

test('Europol : JSON piégé (entrées géantes, balises ouvertes) traité en temps borné', () => {
  const entries = Array.from({ length: 400 }, (_, n) => ({
    title: `TRACE AN OBJECT - C${String(n).padStart(8, '0')}`,
    alias: `/stopchildabuse/${n}`,
    summary: '<b>'.repeat(20_000),
    mainImage: { url: `https://www.europol.europa.eu/cms/images/${n}.png` }
  }));
  const html = `<script>window.SERVER_DATA=${JSON.stringify({ NodeLoader: { node: { lists: [{ items: entries }] } } })};</script>`;
  const { result, ms } = elapsed(() => parseTraceObject(html, EUROPOL_URL));
  assert.ok(result.length <= 300);
  assert.ok(ms < 2000, `${Math.round(ms)} ms`);
});
