'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startTestServer, startImageHost, tempDir, writeSeed, PNG_1X1 } = require('./helpers');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(40, 1)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(40, 1)]);

const IMAGES = {
  C11112025: '/ok.png',
  C22222025: '/page.html',
  C33333025: '/vector.svg',
  C44444025: '/fake.png',
  C55555025: '/error500',
  C66666025: '/missing',
  C77777025: '/declared-big',
  C88888025: '/streamed-big',
  C99999025: '/redirect-evil',
  C10101025: '/redirect-ok',
  C20202025: '/redirect-loop',
  C30303025: '/ok.jpg',
  C40404025: '/ok.gif',
  C50505025: '/ok.webp',
  C60606025: '/octet.png',
  '27-0001': '/ok.png'
};

async function setup(t, { env = {}, extraRoutes = {} } = {}) {
  const hits = [];
  const upstream = [];
  const send = (type, body) => (req, res) => {
    hits.push(req.url);
    upstream.push(req.headers);
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length }).end(body);
  };
  const host = await startImageHost({
    '/ok.png': send('image/png', PNG_1X1),
    '/ok.jpg': send('image/jpeg', JPEG),
    '/ok.gif': send('image/gif', GIF),
    '/ok.webp': send('image/webp', WEBP),
    '/octet.png': send('application/octet-stream', PNG_1X1),
    '/page.html': send('text/html', Buffer.from('<h1>hello</h1>')),
    '/vector.svg': send('image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')),
    '/fake.png': send('image/png', Buffer.from('<html>not a png at all</html>')),
    '/error500': (req, res) => { hits.push(req.url); res.writeHead(500).end('boom'); },
    '/declared-big': (req, res) => {
      hits.push(req.url);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(11 * 1024 * 1024) });
      res.write(PNG_1X1);
      res.end(); // l'annonce suffit : le relais ne doit même pas commencer
    },
    '/streamed-big': (req, res) => {
      hits.push(req.url);
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.write(PNG_1X1);
      const block = Buffer.alloc(256 * 1024);
      let sent = 0;
      const pump = () => {
        while (sent < 14 * 1024 * 1024) {
          sent += block.length;
          if (!res.write(block)) return res.once('drain', pump);
        }
        return res.end();
      };
      req.on('close', () => { hits.push('streamed-big:closed'); sent = Infinity; });
      pump();
    },
    '/redirect-evil': (req, res) => { hits.push(req.url); res.writeHead(302, { Location: 'https://evil.example.org/a.png' }).end(); },
    '/redirect-ok': (req, res) => { hits.push(req.url); res.writeHead(302, { Location: '/ok.png' }).end(); },
    '/redirect-loop': (req, res) => { hits.push(req.url); res.writeHead(302, { Location: '/redirect-loop' }).end(); },
    ...extraRoutes
  });
  const dir = await tempDir();
  const seed = await writeSeed(dir, host.host, IMAGES, { removed: ['C60606025'] });
  const server = await startTestServer({ seed, env: { LOUPE_TEST_IMAGE_HOST: host.host, RATE_LIMIT: '1000', ...env } });
  t.after(async () => {
    await server.close();
    await host.close();
  });
  return { server, host, hits, upstream };
}

test('relais : png, jpeg, gif, webp servis avec les en-têtes de sécurité', async (t) => {
  const { server, hits } = await setup(t);
  const expected = { C11112025: ['image/png', PNG_1X1], C30303025: ['image/jpeg', JPEG], C40404025: ['image/gif', GIF], C50505025: ['image/webp', WEBP] };
  for (const [reference, [type, bytes]] of Object.entries(expected)) {
    const response = await server.get(`/api/objects/europol-${reference.toLowerCase()}/image`);
    assert.equal(response.status, 200, reference);
    assert.equal(response.headers.get('content-type'), type);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('content-security-policy'), 'sandbox');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=86400');
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.match(response.headers.get('etag'), /^W\/"[0-9a-f]{20}"$/);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
  assert.equal(hits.length, 4);
});

test('relais : un objet « removed » reste servi, le DHS aussi', async (t) => {
  const { server } = await setup(t);
  assert.equal((await server.get('/api/objects/europol-c60606025/image')).status, 502, 'type octet-stream refusé même retiré');
  const dhs = await server.get('/api/objects/dhs-27-0001/image');
  assert.equal(dhs.status, 200);
  await dhs.arrayBuffer();
});

test('relais : la requête amont est anonyme et honnête (pas de cookie, pas de Referer, pas de données du visiteur)', async (t) => {
  const { server, upstream } = await setup(t);
  const response = await server.get('/api/objects/europol-c11112025/image', {
    headers: { Cookie: 'session=secret', Referer: 'https://loupesearch.fr/', Authorization: 'Bearer x', 'X-Forwarded-For': '203.0.113.9' }
  });
  assert.equal(response.status, 200);
  await response.arrayBuffer();
  const sent = upstream[0];
  assert.match(sent['user-agent'], /^Loupe\/2\.0 /);
  for (const header of ['cookie', 'referer', 'authorization', 'x-forwarded-for', 'origin']) assert.equal(sent[header], undefined, header);
  assert.equal(sent['accept-encoding'], 'identity');
});

test('relais : l\'adresse source vient uniquement du snapshot, jamais d\'un paramètre', async (t) => {
  const { server, hits } = await setup(t);
  const response = await server.get('/api/objects/europol-c11112025/image?url=https://evil.example.org/x.png&imageUrl=http://127.0.0.1:1/x');
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG_1X1);
  assert.deepEqual(hits, ['/ok.png']);
});

test('relais : identifiant inconnu ou mal formé => 404, aucune requête amont', async (t) => {
  const { server, hits } = await setup(t);
  for (const id of ['europol-c00000000', 'nope', '..%2f..%2fetc%2fpasswd', 'EUROPOL-C11112025', 'europol-c11112025%00', 'a'.repeat(200)]) {
    const response = await server.get(`/api/objects/${id}/image`);
    assert.equal(response.status, 404, id);
    assert.deepEqual(await response.json(), { error: 'not_found' });
  }
  assert.deepEqual(hits, []);
});

test('relais : refus d\'hôte non autorisé (adresse du snapshot), avant tout accès réseau', async (t) => {
  const { server, hits } = await setup(t);
  const base = server.store.getObject('europol-c11112025');
  const inject = (id, imageUrl) => server.store.objects.set(id, { ...base, id, reference: id.toUpperCase(), imageUrl });
  const cases = {
    'europol-evil1': 'https://evil.example.org/a.png',
    'europol-evil2': 'https://europol.europa.eu.evil.example.org/a.png',
    'europol-evil3': 'https://evildhs.gov/a.png',
    'europol-evil4': 'http://www.europol.europa.eu/a.png',
    'europol-evil5': 'https://www.europol.europa.eu:8443/a.png',
    'europol-evil6': 'https://user:pw@www.europol.europa.eu/a.png',
    'europol-evil7': 'https://169.254.169.254/latest/meta-data/',
    'europol-evil8': 'https://127.0.0.1/a.png',
    'europol-evil9': 'file:///etc/passwd',
    'europol-evil10': 'http://127.0.0.1:9/a.png',
    'europol-evil11': 'not a url'
  };
  for (const [id, imageUrl] of Object.entries(cases)) inject(id, imageUrl);
  for (const id of Object.keys(cases)) {
    const response = await server.get(`/api/objects/${id}/image`);
    assert.equal(response.status, 403, `${id} ${cases[id]}`);
    assert.deepEqual(await response.json(), { error: 'host_not_allowed' });
  }
  assert.deepEqual(hits, []);
});

test('relais : type non image, SVG, signature fausse, statut amont en erreur => 502', async (t) => {
  const { server } = await setup(t);
  const expected = {
    C22222025: 'not_an_image', C33333025: 'not_an_image', C44444025: 'not_an_image', C60606025: 'not_an_image',
    C55555025: 'image_unavailable', C66666025: 'image_unavailable'
  };
  for (const [reference, error] of Object.entries(expected)) {
    const response = await server.get(`/api/objects/europol-${reference.toLowerCase()}/image`);
    assert.equal(response.status, 502, reference);
    assert.deepEqual(await response.json(), { error });
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('relais : taille maximale de 10 Mo (annoncée ou constatée en flux)', async (t) => {
  const { server, hits } = await setup(t);
  const declared = await server.get('/api/objects/europol-c77777025/image');
  assert.equal(declared.status, 502);
  assert.deepEqual(await declared.json(), { error: 'image_too_large' });

  // taille non annoncée : le flux est coupé dès que 10 Mo sont dépassés, la connexion amont fermée
  let received = 0;
  let failed = false;
  try {
    const response = await server.get('/api/objects/europol-c88888025/image');
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
    }
  } catch {
    failed = true;
  }
  assert.ok(received <= 10 * 1024 * 1024 + 64 * 1024, `reçu ${received}`);
  assert.ok(failed || received <= 10 * 1024 * 1024, 'réponse tronquée ou refusée');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(hits.includes('streamed-big:closed'), 'connexion amont fermée');
});

test('relais : redirections amont revalidées (hôte étranger refusé, boucle refusée, redirection locale suivie)', async (t) => {
  const { server } = await setup(t);
  assert.equal((await server.get('/api/objects/europol-c99999025/image')).status, 502);
  assert.equal((await server.get('/api/objects/europol-c20202025/image')).status, 502);
  const ok = await server.get('/api/objects/europol-c10101025/image');
  assert.equal(ok.status, 200);
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), PNG_1X1);
});

test('relais : ETag et 304 sans requête amont', async (t) => {
  const { server, hits } = await setup(t);
  const first = await server.get('/api/objects/europol-c11112025/image');
  const etag = first.headers.get('etag');
  await first.arrayBuffer();
  const again = await server.get('/api/objects/europol-c11112025/image', { headers: { 'If-None-Match': etag } });
  assert.equal(again.status, 304);
  assert.equal(hits.length, 1);
});

test('relais : HEAD répond sans corps', async (t) => {
  const { server } = await setup(t);
  const response = await server.get('/api/objects/europol-c11112025/image', { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal((await response.arrayBuffer()).byteLength, 0);
});

test('relais : visiteur parti => requête amont interrompue', async (t) => {
  let upstreamClosed = false;
  const { server } = await setup(t, {
    extraRoutes: {
      '/hang': (req, res) => {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.write(PNG_1X1);
        req.on('close', () => { upstreamClosed = true; });
      }
    }
  });
  server.store.objects.set('europol-c11111111', { ...server.store.getObject('europol-c11112025'), id: 'europol-c11111111', imageUrl: `http://${server.config.testImageHost}/hang` });
  const controller = new AbortController();
  const response = await server.get('/api/objects/europol-c11111111/image', { signal: controller.signal });
  assert.equal(response.status, 200);
  controller.abort();
  await response.body?.cancel().catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(upstreamClosed, true, 'le relais a abandonné la requête amont');
});

test('relais : plafond de concurrence, au-delà de la file => 503 avec Retry-After', async (t) => {
  const waiting = [];
  const { server } = await setup(t, {
    env: { RATE_LIMIT: '100000' },
    extraRoutes: {
      '/slow.png': (req, res) => { waiting.push(res); }
    }
  });
  const base = server.store.getObject('europol-c11112025');
  for (let index = 0; index < 40; index += 1) {
    const id = `europol-c${String(index).padStart(8, '0')}`;
    server.store.objects.set(id, { ...base, id, imageUrl: `http://${server.config.testImageHost}/slow.png?${index}` });
  }
  const agent = new http.Agent({ keepAlive: false, maxSockets: 100 });
  const results = [];
  const requests = Array.from({ length: 40 }, (_, index) => new Promise((resolve) => {
    const id = `europol-c${String(index).padStart(8, '0')}`;
    http.get(`${server.base}/api/objects/${id}/image`, { agent }, (res) => {
      res.resume();
      res.on('end', () => { results.push(res.statusCode); resolve(res.headers); });
    }).on('error', () => resolve({}));
  }));
  // 8 en cours + 24 en file = 32 acceptées ; les 8 suivantes sont refusées tout de suite
  const deadline = Date.now() + 3000;
  while (results.filter((status) => status === 503).length < 8 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(results.filter((status) => status === 503).length, 8);
  // libère les requêtes amont une par une jusqu'à ce que tout soit terminé
  const release = setInterval(() => {
    while (waiting.length) waiting.shift().writeHead(200, { 'Content-Type': 'image/png' }).end(PNG_1X1);
  }, 20);
  const headers = await Promise.all(requests);
  clearInterval(release);
  agent.destroy();
  assert.equal(results.filter((status) => status === 200).length, 32);
  assert.ok(headers.some((entry) => entry['retry-after'] === '3'));
});

test('relais : limiteur dédié (4 x RATE_LIMIT par minute), 429 avec Retry-After', async (t) => {
  const { server } = await setup(t, { env: { RATE_LIMIT: '2' } });
  for (let index = 0; index < 8; index += 1) {
    const response = await server.get('/api/objects/europol-c11112025/image');
    assert.equal(response.status, 200, `requête ${index + 1}`);
    await response.arrayBuffer();
  }
  const limited = await server.get('/api/objects/europol-c11112025/image');
  assert.equal(limited.status, 429);
  assert.match(limited.headers.get('retry-after'), /^\d+$/);
  // les images n'épuisent pas le quota des autres routes API
  assert.equal((await server.get('/api/status')).status, 200);
});
