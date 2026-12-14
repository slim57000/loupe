'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { createHostPolicy, fetchBounded, HttpError } = require('../proxy/http');

const policy = createHostPolicy({ suffixes: ['europol.europa.eu', 'dhs.gov'], exact: ['www.wikidata.org'] });

test('politique d\'hôtes : sous-domaines officiels oui, imitations non', () => {
  for (const ok of [
    'https://www.europol.europa.eu/a.png', 'https://europol.europa.eu/a.png', 'https://www.dhs.gov/x', 'https://dhs.gov/x',
    'https://cdn.assets.dhs.gov/x', 'https://WWW.DHS.GOV/x', 'https://www.dhs.gov./x', 'https://www.wikidata.org/w/api.php', 'https://www.dhs.gov:443/x'
  ]) assert.ok(policy.allows(ok), ok);
  for (const bad of [
    'http://www.dhs.gov/x', 'https://evildhs.gov/x', 'https://dhs.gov.evil.example/x', 'https://www.dhs.gov.evil.example/x',
    'https://europol.europa.eu.evil.example/', 'https://www.europa.eu/x', 'https://sub.wikidata.org/x', 'https://www.dhs.gov:8443/x',
    'https://user@www.dhs.gov/x', 'https://user:pw@www.dhs.gov/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://169.254.169.254/x',
    'https://2130706433/x', 'ftp://www.dhs.gov/x', 'file:///etc/passwd', 'javascript:alert(1)', '//www.dhs.gov/x', '', 'not a url', 'https://www.dhs.gov@evil.example/x'
  ]) assert.equal(policy.allows(bad), false, bad);
});

test('hôte de test : uniquement l\'hôte:port exact, http ou https', () => {
  const testPolicy = createHostPolicy({ suffixes: ['dhs.gov'], testHost: '127.0.0.1:4010' });
  assert.ok(testPolicy.allows('http://127.0.0.1:4010/img/a.png'));
  assert.ok(testPolicy.allows('https://127.0.0.1:4010/img/a.png'));
  assert.equal(testPolicy.allows('http://127.0.0.1:4011/img/a.png'), false);
  assert.equal(testPolicy.allows('http://127.0.0.1/img/a.png'), false);
  assert.equal(testPolicy.allows('http://localhost:4010/img/a.png'), false);
  assert.equal(policy.allows('http://127.0.0.1:4010/img/a.png'), false, 'sans hôte de test configuré : refusé');
});

function streamOf(chunks, { onCancel } = {}) {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index >= chunks.length) controller.close();
      else controller.enqueue(chunks[index++]);
    },
    cancel() { onCancel?.(); }
  });
}

test('fetchBounded : lecture plafonnée en octets, flux annulé au dépassement', async () => {
  let cancelled = false;
  const chunk = new Uint8Array(100_000);
  const fetchImpl = async () => new Response(streamOf(Array.from({ length: 50 }, () => chunk), { onCancel: () => { cancelled = true; } }), { status: 200 });
  await assert.rejects(
    () => fetchBounded('https://www.dhs.gov/x', { policy, fetchImpl, maxBytes: 1_000_000 }),
    (error) => error.code === 'too_large'
  );
  assert.equal(cancelled, true);
  const small = await fetchBounded('https://www.dhs.gov/x', { policy, fetchImpl: async () => new Response('hello'), maxBytes: 10 });
  assert.equal(small.body.toString(), 'hello');
});

test('fetchBounded : Content-Length annoncé trop grand => refus sans lire le corps', async () => {
  let read = false;
  const fetchImpl = async () => new Response(new ReadableStream({ pull() { read = true; } }, { highWaterMark: 0 }), { status: 200, headers: { 'content-length': '99999999' } });
  await assert.rejects(() => fetchBounded('https://www.dhs.gov/x', { policy, fetchImpl, maxBytes: 1000 }), (error) => error.code === 'too_large');
  assert.equal(read, false);
});

test('fetchBounded : le plafond s\'applique aux octets DÉCOMPRESSÉS (bombe gzip)', async () => {
  const bomb = zlib.gzipSync(Buffer.alloc(20 * 1024 * 1024));
  assert.ok(bomb.length < 100_000, 'la bombe est petite une fois compressée');
  const { createServer } = require('node:http');
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip', 'Content-Length': bomb.length });
    res.end(bomb);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const local = createHostPolicy({ testHost: `127.0.0.1:${server.address().port}` });
    await assert.rejects(
      () => fetchBounded(`http://127.0.0.1:${server.address().port}/`, { policy: local, maxBytes: 1024 * 1024 }),
      (error) => error.code === 'too_large'
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('fetchBounded : redirections limitées à 3 et revalidées', async () => {
  const redirect = (location) => new Response(null, { status: 302, headers: { location } });
  const seen = [];
  const chain = async (url) => {
    seen.push(String(url));
    const step = seen.length;
    return step < 3 ? redirect(`/step${step + 1}`) : new Response('done');
  };
  const done = await fetchBounded('https://www.dhs.gov/start', { policy, fetchImpl: chain });
  assert.equal(done.body.toString(), 'done');
  assert.equal(done.url.toString(), 'https://www.dhs.gov/step3');

  await assert.rejects(() => fetchBounded('https://www.dhs.gov/a', { policy, fetchImpl: async () => redirect('/loop') }), (error) => error.code === 'too_many_redirects');
  await assert.rejects(() => fetchBounded('https://www.dhs.gov/a', { policy, fetchImpl: async () => redirect('https://evil.example.org/x') }), (error) => error.code === 'host_not_allowed');
  await assert.rejects(() => fetchBounded('https://www.dhs.gov/a', { policy, fetchImpl: async () => redirect('http://www.dhs.gov/x') }), (error) => error.code === 'host_not_allowed');
  await assert.rejects(() => fetchBounded('https://www.dhs.gov/a', { policy, fetchImpl: async () => new Response(null, { status: 302 }) }), (error) => error.code === 'bad_redirect');
});

test('fetchBounded : délai total, statuts d\'erreur, types de contenu, réseau', async () => {
  const hang = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const started = Date.now();
  await assert.rejects(() => fetchBounded('https://www.dhs.gov/x', { policy, fetchImpl: hang, timeoutMs: 60 }), (error) => error.code === 'timeout');
  assert.ok(Date.now() - started < 1000);

  // le délai couvre aussi la lecture du corps
  const slowBody = async (url, init) => new Response(new ReadableStream({
    start(controller) { init.signal.addEventListener('abort', () => controller.error(init.signal.reason)); }
  }));
  await assert.rejects(() => fetchBounded('https://www.dhs.gov/x', { policy, fetchImpl: slowBody, timeoutMs: 60 }), (error) => error.code === 'timeout');

  const status = await fetchBounded('https://www.dhs.gov/x', { policy, fetchImpl: async () => new Response('no', { status: 503 }) }).catch((error) => error);
  assert.ok(status instanceof HttpError);
  assert.equal(status.code, 'upstream_status');
  assert.equal(status.upstreamStatus, 503);
  const accepted = await fetchBounded('https://www.dhs.gov/x', { policy, fetchImpl: async () => new Response('{}', { status: 404 }), acceptStatuses: [404] });
  assert.equal(accepted.status, 404);

  const html = () => new Response('<p>x</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
  assert.ok(await fetchBounded('https://www.dhs.gov/x', { policy, fetchImpl: html, allowedTypes: [/^text\/html/] }));
  await assert.rejects(() => fetchBounded('https://www.dhs.gov/x', { policy, fetchImpl: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }), allowedTypes: [/^text\/html/] }), (error) => error.code === 'bad_type');

  await assert.rejects(() => fetchBounded('https://www.dhs.gov/x', { policy, fetchImpl: async () => { throw new TypeError('fetch failed'); } }), (error) => error.code === 'network');
  await assert.rejects(() => fetchBounded('https://evil.example.org/x', { policy, fetchImpl: async () => new Response('x') }), (error) => error.code === 'host_not_allowed');
});

test('fetchBounded : en-têtes sortants minimaux, redirect manuel, GET seulement', async () => {
  let captured;
  await fetchBounded('https://www.dhs.gov/x', { policy, headers: { Accept: 'text/html' }, fetchImpl: async (url, init) => { captured = init; return new Response('ok'); } });
  assert.equal(captured.method, 'GET');
  assert.equal(captured.redirect, 'manual');
  assert.deepEqual(Object.keys(captured.headers).sort(), ['Accept', 'User-Agent']);
});
