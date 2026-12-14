'use strict';

// Outils communs des tests du serveur (ce fichier n'est pas un test : il ne finit pas par .test.js).

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../proxy/server');
const { loadConfig } = require('../proxy/config');
const { silentLogger } = require('../proxy/log');

const FIXTURES = path.join(__dirname, 'fixtures');

function fixture(name) {
  return fs.readFileSync(path.join(FIXTURES, name), 'utf8');
}

// Dossiers temporaires créés pendant l'exécution de CE fichier de test (un processus par fichier) :
// supprimés à la fin, qu'il y ait eu un échec ou non. Sans cela chaque `npm test` en laissait des dizaines dans /tmp.
const tempDirs = new Set();
let cleanupHooked = false;

function cleanupTempDirs() {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // meilleur effort : un dossier de test qui reste n'est pas une erreur de test
    }
  }
  tempDirs.clear();
}

async function tempDir(prefix = 'loupe-test-') {
  // `exit` est synchrone et passe aussi quand le processus s'arrête sur un échec : pas besoin d'un crochet after() par test.
  if (!cleanupHooked) {
    cleanupHooked = true;
    process.once('exit', cleanupTempDirs);
  }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.add(dir);
  return dir;
}

// PNG 1x1 valide (signature + IHDR + IDAT + IEND).
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

// Serveur HTTP local jouant le rôle d'hôte d'images (autorisé via LOUPE_TEST_IMAGE_HOST).
async function startImageHost(routes) {
  const server = http.createServer((req, res) => {
    const handler = routes[req.url.split('?')[0]];
    if (!handler) {
      res.writeHead(404).end('nope');
      return;
    }
    handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${server.address().port}`;
  return {
    host,
    url: (pathname) => `http://${host}${pathname}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(resolve);
    })
  };
}

// Démarre le vrai serveur sur un port libre, sans réseau sortant ni rafraîchissement.
async function startTestServer({ env = {}, seed = null, dataDir = null, ...options } = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    ...(seed ? { LOUPE_SEED_SNAPSHOT: seed } : {}),
    ...env
  }, process.cwd());
  const instance = createServer({
    config,
    log: silentLogger,
    dataDir: dataDir === null ? null : dataDir,
    lookupIntervalMs: 0,
    imageIntervalMs: 0,
    ...options
  });
  const address = await instance.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${address.port}`;
  return {
    ...instance,
    base,
    port: address.port,
    get: (pathname, init) => fetch(`${base}${pathname}`, init),
    json: async (pathname) => (await fetch(`${base}${pathname}`)).json()
  };
}

// Requête HTTP brute (pour tester ce qui se passe AVANT la lecture du corps).
function rawRequest(port, text, { waitMs = 1500 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(text));
    let received = '';
    const timer = setTimeout(() => {
      socket.destroy();
      resolve({ text: received, timedOut: true });
    }, waitMs);
    socket.on('data', (chunk) => {
      received += chunk.toString('latin1');
      if (received.includes('\r\n\r\n')) {
        // L'en-tête suffit : on ne lit pas plus loin (le corps n'a de toute façon jamais été envoyé).
        clearTimeout(timer);
        socket.destroy();
        resolve({ text: received, timedOut: false });
      }
    });
    socket.on('error', (error) => {
      clearTimeout(timer);
      if (received) resolve({ text: received, timedOut: false });
      else reject(error);
    });
  });
}

// Écrit un snapshot de graine (forme de GET /api/objects) dont les images pointent vers `imageHost`.
// `images` : { reference: chemin sur l'hôte d'images } ; programme d'après la forme de la référence.
// `details` : { reference: { title, description } } pour fixer le texte d'un objet.
async function writeSeed(dir, imageHost, images, { removed = [], file = 'seed.json', details = {} } = {}) {
  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 40 * 86_400_000).toISOString();
  const objects = Object.entries(images).map(([reference, imagePath], index) => {
    const program = /^\d{2}-\d{4}$/.test(reference) ? 'dhs' : 'europol';
    return {
      program,
      reference,
      title: details[reference]?.title ?? `Object ${reference}`,
      description: details[reference]?.description ?? 'Fixture object',
      pageUrl: program === 'dhs' ? 'https://www.dhs.gov/know2protect/identify2protect' : 'https://www.europol.europa.eu/stopchildabuse/6000',
      imageUrl: `http://${imageHost}${imagePath}`,
      firstSeen: earlier,
      lastSeen: now,
      removedAt: removed.includes(reference) ? now : null,
      pos: index
    };
  });
  const seed = {
    schema: 1,
    generatedAt: now,
    programs: [
      { id: 'europol', status: 'ok', lastOk: now },
      { id: 'dhs', status: 'ok', lastOk: now }
    ],
    objects
  };
  const target = path.join(dir, file);
  await fsp.writeFile(target, JSON.stringify(seed));
  return target;
}

function jsonResponse(data, init = {}) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init
  });
}

module.exports = { fixture, tempDir, cleanupTempDirs, PNG_1X1, startImageHost, startTestServer, rawRequest, jsonResponse, writeSeed, FIXTURES };
