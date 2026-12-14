const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const lib = (name) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'lib', name)).href);

const europol = { id: 'europol', name: 'Trace an Object', agency: 'Europol', tip: { kind: 'form', url: 'https://www.europol.europa.eu/stopchildabuse', phone: null, email: null } };
const dhs = { id: 'dhs', name: 'Identify2Protect', agency: 'DHS / HSI', tip: { kind: 'phone', url: 'https://www.dhs.gov/know2protect', phone: '1-833-591-KNOW', email: 'mailto:tips@example.gov' } };
const object = { id: 'europol-c46012025', program: 'europol', reference: 'C46012025', title: 'Tiles', pageUrl: 'https://www.europol.europa.eu/stopchildabuse/6444' };
const work = {
  kind: 'package',
  brand: 'Marazzi',
  words: 'MARAZZI  Made in Italy',
  leads: [
    { url: 'https://shop-a.example/p/1', level: 'exact', country: 'DE', note: 'Same pattern on the box' },
    { url: 'https://shop-b.example/p/2', level: 'exact', country: 'FR', note: '' },
    { url: 'https://shop-c.example/p/3', level: 'brand', country: '', note: '' },
    { url: 'https://shop-d.example/p/4', level: 'similar', country: '', note: '' }
  ],
  details: { when: '2019', where: '' }
};

test('Europol report: reference, object, where, when, sources with their level', async () => {
  const { buildReport } = await lib('report.js');
  const text = buildReport({ program: europol, object, work });
  assert.match(text, /Reference: C46012025/);
  assert.match(text, /Official page: https:\/\/www\.europol\.europa\.eu\/stopchildabuse\/6444/);
  assert.match(text, /Object: Tiles/);
  assert.match(text, /What it looks like: packaging or a product/);
  assert.match(text, /Where it was sold or seen: Germany, France/);
  assert.match(text, /When: 2019/);
  assert.match(text, /Pages where the same object is clearly visible:\n1\. https:\/\/shop-a\.example\/p\/1 \| sold in: Germany\n   Note: Same pattern on the box\n2\. https:\/\/shop-b\.example\/p\/2 \| sold in: France/);
  assert.match(text, /Less certain pages:/);
  assert.match(text, /\(Same brand or maker only\)/);
  assert.match(text, /\(Looks similar only\)/);
  assert.match(text, /Words I read in the picture \(may contain mistakes\): MARAZZI Made in Italy/);
  assert.doesNotMatch(text, /Tipline/);
  assert.match(text, /no personal information/);
});

test('DHS report: object number, tipline and e-mail from the list', async () => {
  const { buildReport } = await lib('report.js');
  const dhsObject = { ...object, id: 'dhs-25-0004', program: 'dhs', reference: '25-0004', pageUrl: 'https://www.dhs.gov/know2protect/identify2protect/25-0004', tip: dhs.tip };
  const text = buildReport({ program: dhs, object: dhsObject, work });
  assert.match(text, /Object number: 25-0004/);
  assert.match(text, /Tipline: 1-833-591-KNOW/);
  assert.match(text, /E-mail: tips@example\.gov/);
  assert.doesNotMatch(text, /mailto:/);
});

test('the report is in English and has no leftovers when data is missing', async () => {
  const { buildReport } = await lib('report.js');
  const text = buildReport({ program: europol, object: { reference: 'X1', title: '' }, work: { leads: [] } });
  assert.doesNotMatch(text, /undefined|null|\[object/);
  assert.match(text, /Reference: X1/);
  assert.doesNotMatch(text, /Pages where the same object/);
  assert.doesNotMatch(text, /Where it was sold/);
  assert.ok(buildReport({}).length > 0);
});

test('the where field typed by the person wins over the countries of the leads', async () => {
  const { buildReport } = await lib('report.js');
  const text = buildReport({ program: europol, object, work: { ...work, details: { where: 'Lisbon, Portugal', when: '' } } });
  assert.match(text, /Where it was sold or seen: Lisbon, Portugal/);
  assert.doesNotMatch(text, /\nWhen:/);
});

test('mailto link only when the list gives an address, body limited', async () => {
  const { mailtoLink, cleanEmail } = await lib('report.js');
  assert.equal(cleanEmail('mailto:tips@example.gov?subject=x'), 'tips@example.gov');
  assert.equal(cleanEmail('not an email'), '');
  assert.equal(mailtoLink({ email: null }, 's', 'b'), '');
  const link = mailtoLink({ email: 'mailto:tips@example.gov' }, 'Object 25-0004', 'line1\nline2 & more');
  assert.match(link, /^mailto:tips@example\.gov\?subject=Object%2025-0004&body=line1%0Aline2%20%26%20more$/);
  assert.ok(mailtoLink({ email: 'a@b.co' }, 's', 'x'.repeat(5000)).length < 1700);
});
