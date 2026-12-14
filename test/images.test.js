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

async function setup(t, { env = {}, extraRoutes = {}, serverOptions = {} } = {}) {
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
  const server = await startTestServer({ seed, env: { LOUPE_TEST_IMAGE_HOST: host.host, RATE_LIMIT: '1000', ...env }, ...serverOptions });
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
    assert.equal(response.headers.get('cache-control'), 'public, max-age=3600');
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

test('relais : ETag d\'après l\'amont ; 304 seulement après avoir revérifié les en-têtes amont (corps annulé)', async (t) => {
  const { server, hits } = await setup(t);
  const first = await server.get('/api/objects/europol-c11112025/image');
  const etag = first.headers.get('etag');
  assert.match(etag, /^W\/"[0-9a-f]{20}"$/);
  await first.arrayBuffer();
  const again = await server.get('/api/objects/europol-c11112025/image', { headers: { 'If-None-Match': etag } });
  assert.equal(again.status, 304);
  assert.equal(again.headers.get('etag'), etag);
  assert.equal(again.headers.get('cache-control'), 'public, max-age=3600');
  assert.equal((await again.arrayBuffer()).byteLength, 0);
  assert.equal(hits.length, 2, 'le 304 a été précédé d\'une revérification en amont (jamais sur la seule adresse)');
  // plusieurs validateurs, comparaison faible
  const list = await server.get('/api/objects/europol-c11112025/image', { headers: { 'If-None-Match': `"autre", ${etag.replace('W/', '')}` } });
  assert.equal(list.status, 304);
  const other = await server.get('/api/objects/europol-c11112025/image', { headers: { 'If-None-Match': 'W/"0000000000000000dead"' } });
  assert.equal(other.status, 200);
  await other.arrayBuffer();
});

test('relais : une image remplacée en amont à la même adresse n\'obtient jamais un 304 périmé', async (t) => {
  let version = { body: PNG_1X1, modified: 'Mon, 01 Dec 2026 10:00:00 GMT' };
  const { server } = await setup(t, {
    extraRoutes: {
      '/changing.png': (req, res) => {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': version.body.length, 'Last-Modified': version.modified }).end(version.body);
      }
    }
  });
  const [id] = addObjects(server, 1, '/changing.png');
  const first = await server.get(`/api/objects/${id}/image`);
  const etag = first.headers.get('etag');
  assert.ok(etag);
  await first.arrayBuffer();
  assert.equal((await server.get(`/api/objects/${id}/image`, { headers: { 'If-None-Match': etag } })).status, 304, 'inchangée : 304');

  // même adresse, même longueur, autre date de modification
  version = { body: PNG_1X1, modified: 'Tue, 02 Dec 2026 10:00:00 GMT' };
  const touched = await server.get(`/api/objects/${id}/image`, { headers: { 'If-None-Match': etag } });
  assert.equal(touched.status, 200);
  assert.notEqual(touched.headers.get('etag'), etag);
  await touched.arrayBuffer();

  // même adresse, autre longueur, sans aucune date : la longueur suffit
  version = { body: Buffer.concat([PNG_1X1, Buffer.alloc(16)]), modified: 'Tue, 02 Dec 2026 10:00:00 GMT' };
  const longer = await server.get(`/api/objects/${id}/image`, { headers: { 'If-None-Match': touched.headers.get('etag') } });
  assert.equal(longer.status, 200);
  assert.equal((await longer.arrayBuffer()).byteLength, version.body.length);
});

test('relais : sans aucun validateur amont (ni ETag, ni date, ni longueur), pas d\'ETag et jamais de 304', async (t) => {
  const { server } = await setup(t, {
    extraRoutes: {
      '/chunked.png': (req, res) => {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.write(PNG_1X1.subarray(0, 20));
        setTimeout(() => res.end(PNG_1X1.subarray(20)), 20);
      }
    }
  });
  const [id] = addObjects(server, 1, '/chunked.png');
  const response = await server.get(`/api/objects/${id}/image`);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG_1X1);
  assert.equal(response.headers.get('etag'), null);
  const again = await server.get(`/api/objects/${id}/image`, { headers: { 'If-None-Match': '*' } });
  assert.equal(again.status, 200);
  await again.arrayBuffer();
});

test('relais : cadence par hôte amont (au moins 200 ms entre deux départs), file courte', async (t) => {
  const starts = [];
  const { server } = await setup(t, {
    serverOptions: { imageIntervalMs: 200 },
    extraRoutes: {
      '/paced.png': (req, res) => {
        starts.push(Date.now());
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG_1X1.length }).end(PNG_1X1);
      }
    }
  });
  const ids = addObjects(server, 5, '/paced.png');
  const agent = new http.Agent({ keepAlive: false, maxSockets: 20 });
  const answers = await Promise.all(ids.map((id, index) => getAs(server, `203.0.113.${index + 1}`, id, agent)));
  agent.destroy();
  assert.deepEqual(answers.map((answer) => answer.status), [200, 200, 200, 200, 200]);
  assert.equal(starts.length, 5);
  for (let index = 1; index < starts.length; index += 1) {
    assert.ok(starts[index] - starts[index - 1] >= 170, `départ ${index} trop proche du précédent : ${starts[index] - starts[index - 1]} ms`);
  }
});

test('relais : cadence trop longue à attendre => 503 « busy » avec Retry-After, rien ne part en amont', async (t) => {
  const starts = [];
  const { server } = await setup(t, {
    serverOptions: { imageIntervalMs: 300, images: { paceWaitMs: 100 } },
    extraRoutes: {
      '/paced.png': (req, res) => {
        starts.push(Date.now());
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG_1X1.length }).end(PNG_1X1);
      }
    }
  });
  const ids = addObjects(server, 3, '/paced.png');
  const agent = new http.Agent({ keepAlive: false, maxSockets: 20 });
  const answers = await Promise.all(ids.map((id, index) => getAs(server, `203.0.113.${index + 1}`, id, agent)));
  agent.destroy();
  const statuses = answers.map((answer) => answer.status).sort();
  assert.deepEqual(statuses, [200, 503, 503]);
  assert.equal(starts.length, 1);
  assert.equal(answers.find((answer) => answer.status === 503).headers['retry-after'], '3');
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

// Remplit le magasin d'objets dont l'image vient de `path` sur l'hôte d'images de test.
function addObjects(server, count, path, prefix = 'c') {
  const base = server.store.getObject('europol-c11112025');
  const ids = [];
  for (let index = 0; index < count; index += 1) {
    const id = `europol-${prefix}${String(index).padStart(8, '0')}`;
    server.store.objects.set(id, { ...base, id, imageUrl: `http://${server.config.testImageHost}${path}?${prefix}${index}` });
    ids.push(id);
  }
  return ids;
}

// GET sur le serveur de test avec une adresse IP de visiteur simulée (le proxy loopback est de confiance).
function getAs(server, ip, id, agent) {
  return new Promise((resolve) => {
    const request = http.get(`${server.base}/api/objects/${id}/image`, { agent, headers: { 'X-Forwarded-For': ip } }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    request.on('error', () => resolve({ status: 0, headers: {} }));
    return request;
  });
}

test('relais : plafond de concurrence, au-delà de la file => 503 avec Retry-After', async (t) => {
  const waiting = [];
  const { server } = await setup(t, {
    env: { RATE_LIMIT: '100000' },
    extraRoutes: {
      '/slow.png': (req, res) => { waiting.push(res); }
    }
  });
  const ids = addObjects(server, 40, '/slow.png');
  const agent = new http.Agent({ keepAlive: false, maxSockets: 100 });
  // 40 visiteurs différents : seul le plafond global joue ici (voir le test suivant pour un même visiteur)
  const results = [];
  const requests = ids.map((id, index) => getAs(server, `203.0.113.${index + 1}`, id, agent).then((answer) => {
    results.push(answer.status);
    return answer.headers;
  }));
  // 8 en cours + 16 en file = 24 acceptées ; les 16 suivantes sont refusées tout de suite
  const deadline = Date.now() + 3000;
  while (results.filter((status) => status === 503).length < 16 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(results.filter((status) => status === 503).length, 16);
  // libère les requêtes amont une par une jusqu'à ce que tout soit terminé
  const release = setInterval(() => {
    while (waiting.length) waiting.shift().writeHead(200, { 'Content-Type': 'image/png' }).end(PNG_1X1);
  }, 20);
  const headers = await Promise.all(requests);
  clearInterval(release);
  agent.destroy();
  assert.equal(results.filter((status) => status === 200).length, 24);
  assert.ok(headers.some((entry) => entry['retry-after'] === '3'));
});

test('relais : un seul visiteur ne peut pas saturer le relais (au plus N flux à la fois, puis file courte, puis 429)', async (t) => {
  const waiting = [];
  const { server } = await setup(t, {
    serverOptions: { images: { perIpMax: 2, perIpQueue: 1 } },
    extraRoutes: { '/slow.png': (req, res) => { waiting.push(res); } }
  });
  const slow = addObjects(server, 4, '/slow.png');
  const agent = new http.Agent({ keepAlive: false, maxSockets: 100 });
  const attacker = '198.51.100.7';
  const answers = slow.map((id) => getAs(server, attacker, id, agent));
  // 2 en cours, 1 en file : la 4e est refusée aussitôt (429 + Retry-After), sans toucher à l'amont
  const refused = await Promise.race(answers);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers['retry-after'], '2');
  // un AUTRE visiteur est servi tout de suite, pendant que les 3 premières requêtes sont toujours bloquées
  const other = await getAs(server, '192.0.2.44', 'europol-c11112025', agent);
  assert.equal(other.status, 200);
  assert.equal(server.imageGate.stats().active, 2, 'le visiteur lent n\'occupe que 2 emplacements du relais');
  // libération : tout le monde finit par être servi (les 2 en cours, puis la 3e en file)
  const release = setInterval(() => {
    while (waiting.length) waiting.shift().writeHead(200, { 'Content-Type': 'image/png' }).end(PNG_1X1);
  }, 20);
  const done = await Promise.all(answers);
  clearInterval(release);
  agent.destroy();
  assert.deepEqual(done.map((answer) => answer.status).sort(), [200, 200, 200, 429]);
});

test('relais : flux amont muet => coupé après le délai d\'inactivité, l\'emplacement est libéré', async (t) => {
  const upstreamClosed = [];
  const { server } = await setup(t, {
    serverOptions: { images: { idleTimeoutMs: 250, headerTimeoutMs: 250 } },
    extraRoutes: {
      '/stall.png': (req, res) => {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.write(PNG_1X1.subarray(0, 20)); // quelques octets valides, puis le silence
        req.on('close', () => upstreamClosed.push('stall'));
      },
      '/silent.png': (req, res) => {
        // jamais d'en-têtes
        req.on('close', () => upstreamClosed.push('silent'));
      }
    }
  });
  const [stall] = addObjects(server, 1, '/stall.png', 'a');
  const [silent] = addObjects(server, 1, '/silent.png', 'b');

  const started = Date.now();
  const response = await server.get(`/api/objects/${stall}/image`);
  assert.equal(response.status, 200);
  await assert.rejects(() => response.arrayBuffer(), 'le flux est coupé avant la fin');
  assert.ok(Date.now() - started < 3000, `coupé en ${Date.now() - started} ms`);

  const noHeaders = await server.get(`/api/objects/${silent}/image`);
  assert.equal(noHeaders.status, 504);
  assert.deepEqual(await noHeaders.json(), { error: 'timeout' });

  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(upstreamClosed.sort(), ['silent', 'stall'], 'les deux connexions amont sont fermées');
  assert.deepEqual(server.imageGate.stats(), { active: 0, waiting: 0 });
});

test('relais : lecteur trop lent (ne lit rien) => coupé, l\'emplacement est libéré', async (t) => {
  let upstreamClosed = false;
  const block = Buffer.alloc(64 * 1024);
  const { server } = await setup(t, {
    serverOptions: { images: { idleTimeoutMs: 300 } },
    extraRoutes: {
      '/big.png': (req, res) => {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.write(PNG_1X1);
        let sent = 0;
        const pump = () => {
          while (sent < 9 * 1024 * 1024) {
            sent += block.length;
            if (!res.write(block)) return res.once('drain', pump);
          }
          return res.end();
        };
        req.on('close', () => { upstreamClosed = true; sent = Infinity; });
        pump();
      }
    }
  });
  const [id] = addObjects(server, 1, '/big.png');
  // le visiteur ouvre la connexion puis ne lit plus rien du tout
  const socket = require('node:net').connect(server.port, '127.0.0.1');
  await new Promise((resolve) => socket.once('connect', resolve));
  socket.pause();
  socket.write(`GET /api/objects/${id}/image HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
  const deadline = Date.now() + 4000;
  while ((!upstreamClosed || server.imageGate.stats().active > 0) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  socket.destroy();
  assert.equal(upstreamClosed, true, 'amont fermé');
  assert.equal(server.imageGate.stats().active, 0, 'emplacement libéré malgré un visiteur qui ne lit plus');
});

test('relais : requêtes abandonnées pendant l\'attente => elles ne partent jamais vers l\'amont', async (t) => {
  const waiting = [];
  const { server } = await setup(t, {
    env: { RATE_LIMIT: '100000' },
    serverOptions: { imageGate: { max: 1, maxQueue: 20, maxWaitMs: 0 } },
    extraRoutes: { '/slow.png': (req, res) => { waiting.push(res); } }
  });
  const ids = addObjects(server, 12, '/slow.png');
  const agent = new http.Agent({ keepAlive: false, maxSockets: 100 });
  const controllers = ids.map(() => new AbortController());
  const calls = ids.map((id, index) => fetch(`${server.base}/api/objects/${id}/image`, { signal: controllers[index].signal, headers: { 'X-Forwarded-For': `203.0.113.${index + 1}` } }).catch(() => null));
  const deadline = Date.now() + 3000;
  while (waiting.length < 1 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(waiting.length, 1, 'une seule requête a franchi la file');
  // les 11 autres visiteurs partent pendant qu'ils attendent
  controllers.slice(1).forEach((controller) => controller.abort());
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.deepEqual(server.imageGate.stats(), { active: 1, waiting: 0 }, 'la file est vide');
  // la première se termine : aucune requête abandonnée ne démarre derrière
  waiting.shift().writeHead(200, { 'Content-Type': 'image/png' }).end(PNG_1X1);
  assert.equal((await calls[0]).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(waiting.length, 0, 'aucune requête amont n\'est partie pour un visiteur déjà parti');
  agent.destroy();
});

test('relais : attente en file limitée (refus 503 au-delà du délai d\'attente)', async (t) => {
  const waiting = [];
  const { server } = await setup(t, {
    env: { RATE_LIMIT: '100000' },
    serverOptions: { imageGate: { max: 1, maxQueue: 5, maxWaitMs: 200 } },
    extraRoutes: { '/slow.png': (req, res) => { waiting.push(res); } }
  });
  const [first, second] = addObjects(server, 2, '/slow.png');
  const holder = fetch(`${server.base}/api/objects/${first}/image`, { headers: { 'X-Forwarded-For': '203.0.113.1' } });
  while (waiting.length < 1) await new Promise((resolve) => setTimeout(resolve, 20));
  const started = Date.now();
  const refused = await fetch(`${server.base}/api/objects/${second}/image`, { headers: { 'X-Forwarded-For': '203.0.113.2' } });
  assert.equal(refused.status, 503);
  assert.equal(refused.headers.get('retry-after'), '3');
  assert.ok(Date.now() - started < 2000);
  await refused.arrayBuffer();
  waiting.shift().writeHead(200, { 'Content-Type': 'image/png' }).end(PNG_1X1);
  await (await holder).arrayBuffer();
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
