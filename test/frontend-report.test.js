const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const lib = (name) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'lib', name)).href);

const europol = { id: 'europol', name: 'Trace an Object', agency: 'Europol', tip: { kind: 'form', url: 'https://www.europol.europa.eu/stopchildabuse', phone: null, email: null } };
const dhs = { id: 'dhs', name: 'Identify2Protect', agency: 'DHS / HSI (États-Unis)', tip: { kind: 'phone', url: 'https://www.dhs.gov/know2protect', phone: '1-833-591-KNOW', email: 'mailto:tips@example.gov' } };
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
  assert.match(text, /Pages where the volunteer believes the same object is shown:\n1\. https:\/\/shop-a\.example\/p\/1 \| sold in: Germany\n   Note: Same pattern on the box\n2\. https:\/\/shop-b\.example\/p\/2 \| sold in: France/);
  assert.match(text, /Less certain pages:/);
  assert.match(text, /\(Same brand or maker only\)/);
  assert.match(text, /\(Looks similar only\)/);
  assert.match(text, /Brand or maker read by the volunteer: Marazzi/);
  assert.match(text, /Words read by the volunteer in the picture \(may contain mistakes\): MARAZZI Made in Italy/);
  // one voice: the volunteer is "the volunteer", never "I"
  assert.doesNotMatch(text, /\bI (read|checked|believe|saw)\b/);
  assert.doesNotMatch(text, /Tipline|E-mail:/);
  // Loupe makes no promise for the volunteer: no "clearly", no "no personal information" sentence
  assert.doesNotMatch(text, /clearly|no personal information|I checked/i);
  assert.match(text, /lead to check, not a certainty/);
});

test('DHS report: object number from the list, no tipline or e-mail line (the message goes TO the agency)', async () => {
  const { buildReport } = await lib('report.js');
  const dhsObject = { ...object, id: 'dhs-25-0004', program: 'dhs', reference: '25-0004', pageUrl: 'https://www.dhs.gov/know2protect/identify2protect/25-0004', tip: dhs.tip };
  const text = buildReport({ program: dhs, object: dhsObject, work });
  assert.match(text, /Object number: 25-0004/);
  assert.doesNotMatch(text, /Tipline|E-mail|1-833|tips@example/);
  assert.doesNotMatch(text, /mailto:/);
  // the agency is always named in English, even when the list gave a French name
  assert.match(text, /Program: Identify2Protect \(DHS \/ HSI\)/);
  assert.doesNotMatch(text, /États|Etats|United States|\(Australie\)/);
});

test('a removed object is said to be possibly solved, and a place has a country, not a shop', async () => {
  const { buildReport } = await lib('report.js');
  const text = buildReport({ program: europol, object: { ...object, state: 'removed', removedAt: '2026-03-02T10:00:00Z' }, work: { ...work, kind: 'place' } });
  assert.match(text, /no longer listed on the official page \(it disappeared on 2026-03-02\)\. It may already be solved\./);
  assert.match(text, /\| country: Germany/);
  assert.doesNotMatch(text, /sold in:/);
});

test('a title that the server only guessed never appears in the message', async () => {
  const { buildReport } = await lib('report.js');
  const guessed = buildReport({ program: europol, object: { ...object, title: 'Tiles', titleGuessed: true }, work });
  assert.doesNotMatch(guessed, /Object: /);
  assert.match(guessed, /Reference: C46012025/);
  assert.match(buildReport({ program: europol, object, work }), /Object: Tiles/);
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

test('mailtoInfo says when the message was cut, and cuts by whole lines', async () => {
  const { mailtoInfo } = await lib('report.js');
  const short = mailtoInfo({ email: 'tips@example.gov' }, 'Subject', 'one\ntwo');
  assert.equal(short.truncated, false);
  assert.match(short.href, /^mailto:tips@example\.gov\?subject=Subject&body=one%0Atwo$/);
  const long = mailtoInfo({ email: 'tips@example.gov' }, 'Subject', 'a full line of the report\n'.repeat(200));
  assert.equal(long.truncated, true);
  assert.ok(long.href.length < 1700);
  const body = decodeURIComponent(long.href.split('body=')[1]);
  assert.match(body, /\n\[\.\.\.\]$/);
  assert.ok(body.split('\n').slice(0, -1).every((row) => row === 'a full line of the report' || row === ''));
  assert.deepEqual(mailtoInfo({ email: null }, 's', 'b'), { href: '', truncated: false });
});

test('the message changes with the details: the mail link is rebuilt from the new text', async () => {
  const { buildReport, mailtoInfo } = await lib('report.js');
  const first = mailtoInfo(dhs.tip, 'S', buildReport({ program: dhs, object, work: { ...work, details: { when: '', where: '' } } }));
  const second = mailtoInfo(dhs.tip, 'S', buildReport({ program: dhs, object, work: { ...work, details: { when: '2021', where: 'Lisbon' } } }));
  assert.notEqual(first.href, second.href);
  assert.match(decodeURIComponent(second.href), /When: 2021/);
});
