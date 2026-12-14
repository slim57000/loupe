'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { startTestServer, startImageHost, tempDir, writeSeed, rawRequest, PNG_1X1 } = require('./helpers');

function parseCsp(header) {
  return Object.fromEntries(header.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [name, ...values] = part.split(/\s+/);
    return [name, values];
  }));
}

async function withSeededServer(t, { env = {}, images = { C11112025: '/ok.png', C22222025: '/ok.png' }, removed = ['C22222025'] } = {}) {
  const host = await startImageHost({ '/ok.png': (req, res) => res.writeHead(200, { 'Content-Type': 'image/png' }).end(PNG_1X1) });
  const dir = await tempDir();
  const seed = await writeSeed(dir, host.host, images, { removed });
  const server = await startTestServer({ seed, env: { LOUPE_TEST_IMAGE_HOST: host.host, ...env } });
  t.after(async () => {
    await server.close();
    await host.close();
  });
  return { server, host, dir };
}

test('GET /healthz répond 200 {"ok":true}', async (t) => {
  const { server } = await withSeededServer(t);
  const response = await server.get('/healthz');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.match(response.headers.get('cache-control'), /no-store/);
});

test('GET /api/objects : schéma du contrat, cache 5 min, ETag et 304', async (t) => {
  const { server } = await withSeededServer(t);
  const response = await server.get('/api/objects');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
  assert.match(response.headers.get('content-type'), /^application\/json/);
  const etag = response.headers.get('etag');
  assert.ok(etag);
  const body = await response.json();
  assert.equal(body.schema, 1);
  assert.deepEqual(body.programs.map((program) => program.id), ['europol', 'dhs', 'ecap', 'accce']);
  assert.deepEqual(body.objects.map((object) => [object.id, object.state]), [['europol-c11112025', 'active'], ['europol-c22222025', 'removed']]);
  assert.equal(body.objects[0].image, '/api/objects/europol-c11112025/image');
  assert.equal(body.programs[0].count, 1);

  // (fetch() ajoute lui-même « Cache-Control: no-cache » aux requêtes conditionnelles : requête HTTP brute ici)
  const again = await rawRequest(server.port, `GET /api/objects HTTP/1.1\r\nHost: x\r\nIf-None-Match: ${etag}\r\n\r\n`);
  assert.match(again.text, /^HTTP\/1\.1 304 /);
  assert.match(again.text, /cache-control: public, max-age=300/i);
});

test('GET /api/status', async (t) => {
  const { server } = await withSeededServer(t);
  const status = await server.json('/api/status');
  assert.equal(status.ok, true);
  assert.deepEqual(status.programs.map((program) => program.id), ['europol', 'dhs', 'ecap', 'accce']);
  assert.deepEqual(status.programs[0], { id: 'europol', status: 'ok', count: 1, lastOk: status.programs[0].lastOk });
  assert.equal(status.programs[2].status, 'link-only');
});

test('sans snapshot ni réseau amont : /api/objects répond quand même, objects vide, status error', async (t) => {
  const server = await startTestServer({});
  t.after(() => server.close());
  const response = await server.get('/api/objects');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.objects, []);
  assert.deepEqual(body.programs.map((program) => program.status), ['error', 'error', 'link-only', 'link-only']);
  assert.equal((await server.json('/api/status')).ok, false);
});

test('CSP du contrat sur toutes les réponses', async (t) => {
  const publicDir = await tempDir();
  await fsp.writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>x</title>');
  const { server } = await withSeededServer(t);
  const withPublic = await startTestServer({ publicDir });
  t.after(() => withPublic.close());

  for (const pathname of ['/', '/healthz', '/api/objects', '/api/status', '/api/inconnue', '/inconnu.js', '/vendor/tesseract/worker.min.js']) {
    const response = await withPublic.get(pathname);
    const csp = parseCsp(response.headers.get('content-security-policy') || '');
    assert.deepEqual(csp['default-src'], ["'self'"], pathname);
    assert.deepEqual(csp['img-src'], ["'self'", 'data:', 'blob:'], pathname);
    assert.deepEqual(csp['script-src'], ["'self'", "'wasm-unsafe-eval'"], pathname);
    assert.deepEqual(csp['worker-src'], ["'self'", 'blob:'], pathname);
    assert.deepEqual(csp['connect-src'], ["'self'"], pathname);
    assert.deepEqual(csp['style-src'], ["'self'"], pathname);
    assert.deepEqual(csp['frame-ancestors'], ["'none'"], pathname);
    assert.doesNotMatch(response.headers.get('content-security-policy'), /'unsafe-inline'|'unsafe-eval'|https:|\*/, pathname);
    await response.arrayBuffer();
  }
  assert.ok(server.base);
});

test('autres en-têtes de sécurité, aucun CORS, rien qui trahisse la pile', async (t) => {
  const { server } = await withSeededServer(t);
  const response = await server.get('/api/objects');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(response.headers.get('permissions-policy'), /camera=\(\)/);
  assert.match(response.headers.get('strict-transport-security'), /max-age=/);
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(response.headers.get('x-powered-by'), null);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal(response.headers.get('set-cookie'), null);
});

const REMOVED_ROUTES = [
  '/api/config', '/api/public-config', '/api/health', '/api/program/import', '/api/manual/inspect',
  '/api/vision/analyze', '/api/search/products', '/api/search/serpapi', '/api/search/web', '/api/search/tattoos',
  '/api/search/ebay', '/api/search/bestbuy', '/api/upc/lookup', '/api/wikidata/brand', '/api/ecap/import'
];

test('absence de toute route supprimée (Vision, SerpAPI, CSE, eBay, Best Buy, UPCitemdb, manual/inspect, tatouages, import ECAP)', async (t) => {
  const { server } = await withSeededServer(t, { env: { RATE_LIMIT: '1000' } });
  for (const route of REMOVED_ROUTES) {
    const get = await server.get(route);
    assert.equal(get.status, 404, `GET ${route}`);
    assert.deepEqual(await get.json(), { error: 'not_found' });
    const post = await server.get(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"imageUrl":"https://example.org/a.jpg"}' });
    assert.equal(post.status, 405, `POST ${route}`);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');
    await post.arrayBuffer();
  }
});

test('ce serveur n\'a aucune route POST (ni PUT, DELETE, PATCH, OPTIONS)', async (t) => {
  const { server } = await withSeededServer(t, { env: { RATE_LIMIT: '1000' } });
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    for (const route of ['/', '/api/objects', '/api/brand?q=nike', '/api/barcode/4006381333931', '/api/objects/europol-c11112025/image', '/healthz']) {
      const response = await server.get(route, { method });
      assert.equal(response.status, 405, `${method} ${route}`);
      await response.arrayBuffer();
    }
  }
});

test('limiteur : 429 avec Retry-After sur /api', async (t) => {
  const { server } = await withSeededServer(t, { env: { RATE_LIMIT: '3' } });
  for (let index = 0; index < 3; index += 1) assert.equal((await server.get('/api/status')).status, 200);
  const limited = await server.get('/api/status');
  assert.equal(limited.status, 429);
  const retryAfter = Number(limited.headers.get('retry-after'));
  assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60, `Retry-After = ${retryAfter}`);
  const body = await limited.json();
  assert.equal(body.error, 'rate_limited');
  assert.equal(body.retryAfter, retryAfter);
  assert.equal(limited.headers.get('cache-control'), 'no-store');
  // la sonde de santé n'est jamais limitée
  assert.equal((await server.get('/healthz')).status, 200);
});

test('limiteur AVANT toute lecture du corps : un POST géant refusé reçoit 429 sans que son corps soit lu', async (t) => {
  const { server } = await withSeededServer(t, { env: { RATE_LIMIT: '1' } }); // limite globale = 10 (hors fichiers statiques)
  for (let index = 0; index < 10; index += 1) await (await server.get('/anything', { method: 'OPTIONS' })).arrayBuffer();
  // en-têtes envoyés, corps de 50 Mo annoncé mais jamais envoyé : si le serveur attendait le corps, rien ne reviendrait
  const answer = await rawRequest(server.port, 'POST /api/objects HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 52428800\r\n\r\n{');
  assert.equal(answer.timedOut, false, 'réponse immédiate, corps non attendu');
  assert.match(answer.text, /^HTTP\/1\.1 429 /);
  assert.match(answer.text, /retry-after: \d+/i);
});

test('méthode refusée avant lecture du corps (405 immédiat)', async (t) => {
  const { server } = await withSeededServer(t);
  const answer = await rawRequest(server.port, 'POST /api/objects HTTP/1.1\r\nHost: x\r\nContent-Length: 52428800\r\n\r\n{');
  assert.equal(answer.timedOut, false);
  assert.match(answer.text, /^HTTP\/1\.1 405 /);
});

test('fichiers de l\'interface, page d\'accueil de repli, 404 propres', async (t) => {
  const publicDir = await tempDir();
  await fsp.mkdir(path.join(publicDir, 'js'));
  await fsp.writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>Loupe</title>');
  await fsp.writeFile(path.join(publicDir, 'js', 'main.js'), 'export const ok = true;');
  await fsp.writeFile(path.join(publicDir, '.secret'), 'hidden');
  const server = await startTestServer({ publicDir });
  t.after(() => server.close());

  const home = await server.get('/');
  assert.equal(home.status, 200);
  assert.equal(home.headers.get('cache-control'), 'no-cache');
  assert.match(await home.text(), /<title>Loupe/);
  const script = await server.get('/js/main.js');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  assert.equal(script.headers.get('cache-control'), 'no-cache');
  const page = await server.get('/une/page', { headers: { Accept: 'text/html' } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>Loupe/);
  assert.equal((await server.get('/js/absent.js')).status, 404);
  assert.equal((await server.get('/.secret')).status, 404);
  assert.equal((await server.get('/api/absent', { headers: { Accept: 'text/html' } })).status, 404);
  assert.equal((await server.get('/vendor/absent', { headers: { Accept: 'text/html' } })).status, 404);
  const traversal = await rawRequest(server.port, 'GET /..%2f..%2fpackage.json HTTP/1.1\r\nHost: x\r\nAccept: */*\r\n\r\n');
  assert.doesNotMatch(traversal.text, /^HTTP\/1\.1 200/);
});

test('OCR local : worker, noyau WebAssembly et données de langue existent vraiment', async (t) => {
  const server = await startTestServer({});
  t.after(() => server.close());

  const worker = await server.get('/vendor/tesseract/worker.min.js');
  assert.equal(worker.status, 200);
  assert.match(worker.headers.get('content-type'), /javascript/);
  assert.ok((await worker.arrayBuffer()).byteLength > 10_000);

  const library = await server.get('/vendor/tesseract/tesseract.min.js');
  assert.equal(library.status, 200);
  assert.match(await library.text(), /createWorker/);

  for (const file of ['tesseract-core.wasm.js', 'tesseract-core-simd.wasm.js', 'tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js']) {
    const core = await server.get(`/vendor/tesseract-core/${file}`);
    assert.equal(core.status, 200, file);
    assert.match(core.headers.get('content-type'), /javascript/, file);
    assert.ok((await core.arrayBuffer()).byteLength > 1_000_000, file);
  }
  const wasm = await server.get('/vendor/tesseract-core/tesseract-core.wasm');
  assert.equal(wasm.status, 200);
  assert.equal(wasm.headers.get('content-type'), 'application/wasm');
  await wasm.arrayBuffer();

  const lang = await server.get('/vendor/tesseract-lang/eng.traineddata.gz');
  assert.equal(lang.status, 200);
  const bytes = Buffer.from(await lang.arrayBuffer());
  assert.equal(bytes[0], 0x1f);
  assert.equal(bytes[1], 0x8b);
  assert.ok(bytes.length > 1_000_000);
  assert.equal(lang.headers.get('content-encoding'), null, 'le fichier .gz est servi tel quel (gzip: true côté Tesseract)');

  // seuls les fichiers utiles sont exposés
  for (const hidden of ['/vendor/tesseract-core/package.json', '/vendor/tesseract-core/index.js', '/vendor/tesseract-core/README.md', '/vendor/tesseract-lang/index.js', '/vendor/tesseract/', '/vendor/']) {
    const response = await server.get(hidden);
    assert.equal(response.status, 404, hidden);
    await response.arrayBuffer();
  }
});

test('arrêt propre : le port est libéré', async () => {
  const server = await startTestServer({});
  assert.equal((await server.get('/healthz')).status, 200);
  await server.close();
  await assert.rejects(() => fetch(`${server.base}/healthz`));
  assert.equal(server.address(), null);
});

test('aucune image n\'est écrite sur le disque par le relais', async (t) => {
  const host = await startImageHost({ '/ok.png': (req, res) => res.writeHead(200, { 'Content-Type': 'image/png' }).end(PNG_1X1) });
  const dir = await tempDir();
  const data = await tempDir('loupe-data-');
  const seed = await writeSeed(dir, host.host, { C11112025: '/ok.png' });
  const server = await startTestServer({ seed, dataDir: data, env: { LOUPE_TEST_IMAGE_HOST: host.host } });
  t.after(async () => {
    await server.close();
    await host.close();
  });
  const response = await server.get('/api/objects/europol-c11112025/image');
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG_1X1);
  await server.close();
  assert.deepEqual(await fsp.readdir(data), [], 'DATA_DIR ne contient aucune image (ni snapshot, la graine n\'est jamais réécrite)');
  assert.deepEqual(await fsp.readdir(dir), ['seed.json']);
});

test('rafraîchissement complet par le vrai chemin réseau (pages officielles simulées) puis rechargement après redémarrage', async (t) => {
  const { fixture } = require('./helpers');
  const html = { headers: { 'content-type': 'text/html; charset=utf-8' } };
  const seen = [];
  const fetchImpl = async (url, init) => {
    const address = String(url);
    seen.push([address, init.headers['User-Agent']]);
    if (address === 'https://www.europol.europa.eu/stopchildabuse') return new Response(null, { status: 302, headers: { location: '/stopchildabuse/' } });
    if (address === 'https://www.europol.europa.eu/stopchildabuse/') return new Response(fixture('europol.html'), html);
    if (address === 'https://www.dhs.gov/know2protect/identify2protect') return new Response(fixture('dhs.html'), html);
    if (address === 'https://www.dhs.gov/know2protect/additional-identify2protect-objects') return new Response('Not found', { status: 404, ...html });
    return new Response('?', { status: 500 });
  };
  const dataDir = await tempDir();
  const first = await startTestServer({ fetchImpl, refresh: true, dataDir, pageIntervalMs: 0, env: { RATE_LIMIT: '100000' } });
  let status;
  const deadline = Date.now() + 5000;
  do {
    await new Promise((resolve) => setTimeout(resolve, 25));
    status = await first.json('/api/status');
  } while (!(status.programs[0].status === 'ok' && status.programs[1].status === 'ok') && Date.now() < deadline);
  assert.deepEqual(status.programs.map((program) => [program.id, program.status, program.count]), [['europol', 'ok', 4], ['dhs', 'ok', 3], ['ecap', 'link-only', 0], ['accce', 'link-only', 0]]);
  assert.equal(status.ok, true, 'la seconde page DHS en échec ne change rien au statut');
  assert.ok(seen.every(([, agent]) => /^Loupe\/2\.0 /.test(agent)));
  assert.deepEqual([...new Set(seen.map(([address]) => new URL(address).hostname))].sort(), ['www.dhs.gov', 'www.europol.europa.eu']);
  const before = await first.json('/api/objects');
  await first.close();

  // redémarrage : le snapshot persistant est rechargé tel quel, et comme la dernière tentative date de
  // moins de 10 minutes, les sites officiels ne sont pas sollicités de nouveau
  let calls = 0;
  const second = await startTestServer({ fetchImpl: async () => { calls += 1; throw new TypeError('fetch failed'); }, refresh: true, dataDir, pageIntervalMs: 0, env: { RATE_LIMIT: '100000' } });
  t.after(() => second.close());
  await new Promise((resolve) => setTimeout(resolve, 150));
  const after = await second.json('/api/objects');
  assert.equal(calls, 0);
  assert.deepEqual(after.programs.slice(0, 2).map((program) => [program.status, program.count]), [['ok', 4], ['ok', 3]]);
  assert.deepEqual(after.objects, before.objects);
});

test('repli sur la page d\'accueil : seulement « / » et les chemins sans point hors /api et /vendor ; le reste est un vrai 404', async (t) => {
  const publicDir = await tempDir();
  await fsp.mkdir(path.join(publicDir, 'js'));
  await fsp.mkdir(path.join(publicDir, 'i18n'));
  await fsp.writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>Loupe</title>');
  await fsp.writeFile(path.join(publicDir, 'js', 'main.js'), 'export const ok = true;');
  const server = await startTestServer({ publicDir, env: { RATE_LIMIT: '1000' } });
  t.after(() => server.close());
  const html = { headers: { Accept: 'text/html' } };

  for (const page of ['/', '/une/page', '/liste']) {
    const response = await server.get(page, html);
    assert.equal(response.status, 200, page);
    assert.match(await response.text(), /<title>Loupe/);
  }
  const notFound = [
    '/api', '/api/', '/api/inconnue', '/api/objects/inconnu', '/api/barcode', '/vendor', '/vendor/', '/vendor/absent', '/vendor/tesseract-lang/absent.gz',
    '/.git/config', '/.env', '/a.b/c', '/js', '/js/', '/js/absent', '/i18n/', '/%00', '/%ff', '/etc/%00passwd'
  ];
  for (const pathname of notFound) {
    const response = await server.get(pathname, html);
    assert.equal(response.status, 404, pathname);
    assert.doesNotMatch(await response.text(), /<title>Loupe/, pathname);
  }
  const api = await server.get('/api/inconnue', html);
  assert.deepEqual(await api.json(), { error: 'not_found' });
  // sans « Accept: text/html » (robot, fetch), jamais la page d'accueil
  assert.equal((await server.get('/une/page', { headers: { Accept: 'application/json' } })).status, 404);
});

test('fichiers statiques : plafond séparé et généreux, ils ne consomment pas le quota des autres routes', async (t) => {
  const publicDir = await tempDir();
  await fsp.writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>Loupe</title>');
  await fsp.writeFile(path.join(publicDir, 'style.css'), 'body{}');
  const server = await startTestServer({ publicDir, env: { RATE_LIMIT: '2' } }); // API 2/min, global 20/min, statiques 100/min
  t.after(() => server.close());
  // 60 chargements de fichiers : bien au-delà du plafond global (20) sans le moindre 429
  for (let index = 0; index < 60; index += 1) {
    const response = await server.get('/style.css');
    assert.equal(response.status, 200, `statique ${index + 1}`);
    await response.arrayBuffer();
  }
  assert.equal((await server.get('/api/status')).status, 200, 'le quota de l\'API est intact');
  assert.equal((await server.get('/api/status')).status, 200);
  assert.equal((await server.get('/api/status')).status, 429, 'l\'API reste limitée');
  // les fichiers ont tout de même un plafond (50 x RATE_LIMIT)
  let limited = 0;
  for (let index = 0; index < 60; index += 1) {
    const response = await server.get('/style.css');
    if (response.status === 429) limited += 1;
    await response.arrayBuffer();
  }
  assert.ok(limited > 0, 'plafond statique atteint');
});

test('adresse mal encodée : 400 « bad_request » (jamais 500), pas d\'erreur dans le journal', async (t) => {
  const lines = [];
  const { createLogger } = require('../proxy/log');
  const log = createLogger({ level: 'debug', write: (line) => lines.push(line) });
  const { server } = await withSeededServer(t, { env: { RATE_LIMIT: '1000' } });
  const logged = await startTestServer({ log, env: { RATE_LIMIT: '1000' } });
  t.after(() => logged.close());
  for (const bad of ['/api/barcode/%', '/api/barcode/%E0%A4%A', '/api/objects/%E0%A4%A/image', '/api/objects/%/image']) {
    for (const target of [server, logged]) {
      const response = await target.get(bad);
      assert.equal(response.status, 400, bad);
      assert.deepEqual(await response.json(), { error: 'bad_request' });
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  }
  // chemins de fichiers : jamais 500 (404 ou 400)
  for (const bad of ['/%E0%A4%A', '/js/%E0%A4%A', '/vendor/%E0%A4%A', '/%']) {
    const response = await logged.get(bad);
    assert.ok([400, 404].includes(response.status), `${bad} : ${response.status}`);
    await response.arrayBuffer();
  }
  assert.ok(!lines.some((line) => /"level":"error"/.test(line)), lines.join('\n'));
});

test('`sensitive` : booléen sur chaque objet ; vrai pour une partie du corps ou une marque sur une personne, le relais d\'image reste', async (t) => {
  const host = await startImageHost({ '/ok.png': (req, res) => res.writeHead(200, { 'Content-Type': 'image/png' }).end(PNG_1X1) });
  const dir = await tempDir();
  const seed = await writeSeed(dir, host.host, { C11112025: '/ok.png', C22222025: '/ok.png', '25-0010': '/ok.png', '25-0007': '/ok.png' }, {
    details: {
      C11112025: { title: 'T-shirt', description: 'Have you seen this t-shirt?' },
      C22222025: { title: 'Scar', description: 'Can you identify this scar?' },
      '25-0010': { title: 'Tattoo and/or Room', description: 'Do you recognize this tattoo or can you make out what it is?' },
      '25-0007': { title: 'Bathroom Painting', description: 'Do you recognize this painting?' }
    }
  });
  const server = await startTestServer({ seed, env: { LOUPE_TEST_IMAGE_HOST: host.host, RATE_LIMIT: '1000' } });
  t.after(async () => {
    await server.close();
    await host.close();
  });
  const body = await server.json('/api/objects');
  assert.ok(body.objects.every((object) => typeof object.sensitive === 'boolean'));
  assert.deepEqual(Object.fromEntries(body.objects.map((object) => [object.id, object.sensitive])), {
    'europol-c11112025': false, 'europol-c22222025': true, 'dhs-25-0010': true, 'dhs-25-0007': false
  });
  const image = await server.get('/api/objects/dhs-25-0010/image');
  assert.equal(image.status, 200, 'le relais d\'image reste disponible pour un objet sensible');
  await image.arrayBuffer();
});

test('tout texte d\'agence ou de pays renvoyé par l\'API est en anglais (aucun accent, aucun mot français)', async (t) => {
  const { server } = await withSeededServer(t);
  const body = await server.json('/api/objects');
  const texts = body.programs.flatMap((program) => [program.name, program.agency, program.region, program.tip.kind]);
  assert.deepEqual(body.programs.map((program) => program.agency), ['Europol', 'DHS / HSI (United States)', 'FBI / NCMEC', 'ACCCE / AFP']);
  assert.deepEqual(body.programs.map((program) => program.name), ['Trace an Object', 'Identify2Protect', 'Endangered Child Alert Program', 'Trace an Object (Australia)']);
  for (const text of texts) {
    assert.match(text, /^[\x20-\x7e]+$/, `« ${text} » n'est pas de l'ASCII anglais`);
    assert.doesNotMatch(text, /États|Etats|Australie|France|Allemagne|Royaume/i);
  }
});

test('/api/status et /api/objects : `count` ne compte que les objets non retirés, par programme', async (t) => {
  const { server } = await withSeededServer(t); // un objet actif et un objet retiré, tous deux Europol
  const body = await server.json('/api/objects');
  assert.equal(body.objects.length, 2);
  assert.equal(body.programs[0].count, 1);
  assert.equal((await server.json('/api/status')).programs[0].count, 1);
});
