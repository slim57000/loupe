'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadConfig, parseTrustProxy, parseTestImageHost } = require('../proxy/config');
const { createServer } = require('../proxy/server');
const { silentLogger } = require('../proxy/log');

const ROOT = path.join(__dirname, '..');

test('configuration : valeurs par défaut sûres', () => {
  const config = loadConfig({}, '/srv/loupe');
  assert.equal(config.port, 3000);
  assert.equal(config.rateLimit, 60);
  assert.equal(config.trustProxy, 'loopback');
  assert.equal(config.dataDir, path.resolve('/srv/loupe', 'data'));
  assert.equal(config.seedSnapshot, null);
  assert.equal(config.testImageHost, null);
  assert.equal(config.isTest, false);
});

test('configuration : valeurs invalides ignorées', () => {
  const config = loadConfig({ PORT: 'abc', RATE_LIMIT: '-4', DATA_DIR: '  ' }, '/srv/loupe');
  assert.equal(config.port, 3000);
  assert.equal(config.rateLimit, 60);
  assert.equal(config.dataDir, path.resolve('/srv/loupe', 'data'));
  assert.equal(loadConfig({ PORT: '8080', RATE_LIMIT: '120', DATA_DIR: '/data' }).port, 8080);
  assert.equal(loadConfig({ PORT: '8080', RATE_LIMIT: '120', DATA_DIR: '/data' }).rateLimit, 120);
  assert.equal(loadConfig({ DATA_DIR: '/data' }).dataDir, '/data');
  assert.equal(loadConfig({ PORT: '70000' }).port, 3000);
});

test('TRUST_PROXY : défaut « loopback », listes, nombres de sauts', () => {
  assert.equal(parseTrustProxy(''), 'loopback');
  assert.equal(parseTrustProxy(undefined), 'loopback');
  assert.equal(parseTrustProxy('loopback, linklocal, uniquelocal'), 'loopback, linklocal, uniquelocal');
  assert.equal(parseTrustProxy('1'), 1);
  assert.equal(parseTrustProxy('false'), false);
});

test('le proxy de confiance d\'Express vient de TRUST_PROXY', () => {
  const make = (env) => createServer({ config: loadConfig(env), log: silentLogger, dataDir: null }).app.get('trust proxy');
  assert.equal(make({ NODE_ENV: 'test', TRUST_PROXY: 'loopback, linklocal, uniquelocal' }), 'loopback, linklocal, uniquelocal');
  assert.equal(make({ NODE_ENV: 'test' }), 'loopback');
});

test('variables de test (graine, hôte d\'images) ignorées hors NODE_ENV=test', () => {
  const env = { LOUPE_SEED_SNAPSHOT: '/tmp/seed.json', LOUPE_TEST_IMAGE_HOST: '127.0.0.1:4010' };
  for (const nodeEnv of ['production', undefined, 'development', '']) {
    const config = loadConfig({ ...env, NODE_ENV: nodeEnv });
    assert.equal(config.seedSnapshot, null, String(nodeEnv));
    assert.equal(config.testImageHost, null, String(nodeEnv));
  }
  const test = loadConfig({ ...env, NODE_ENV: 'test' }, '/work');
  assert.equal(test.seedSnapshot, '/tmp/seed.json');
  assert.equal(test.testImageHost, '127.0.0.1:4010');
  assert.equal(test.isTest, true);
});

test('hôte d\'images de test : boucle locale uniquement', () => {
  assert.equal(parseTestImageHost('127.0.0.1:4010'), '127.0.0.1:4010');
  assert.equal(parseTestImageHost('LOCALHOST:80'), 'localhost:80');
  assert.equal(parseTestImageHost('[::1]:8080'), '[::1]:8080');
  for (const bad of ['10.0.0.5:80', '169.254.169.254:80', 'example.org:80', '127.0.0.1', '127.0.0.1:0', '127.0.0.1:99999', 'http://127.0.0.1:80', '', undefined]) {
    assert.equal(parseTestImageHost(bad), null, String(bad));
  }
});

// ---------------------------------------------------------------------------------------------
// Hygiène du dépôt : le contrat « coût zéro, aucune clé, aucune route payante »
// ---------------------------------------------------------------------------------------------

function listFiles(directory, filter = () => true) {
  const out = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, filter));
    else if (filter(full)) out.push(full);
  }
  return out;
}

const exists = (relative) => fs.existsSync(path.join(ROOT, relative));
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

const FORBIDDEN = /GOOGLE_VISION|SERPAPI|GOOGLE_CSE|EBAY_|BESTBUY|UPCITEMS|vision\.googleapis|serpapi\.com|googleapis\.com\/customsearch|api\.ebay|api\.bestbuy|upcitemdb|api[_-]?key/i;

test('aucune clé, aucune API payante dans le serveur, la configuration et le déploiement', () => {
  const files = [
    ...listFiles(path.join(ROOT, 'proxy')),
    ...['package.json', '.env.example', 'docker-compose.yml', 'Caddyfile', '.dockerignore', '.github/workflows/ci.yml']
      .filter(exists).map((relative) => path.join(ROOT, relative)),
    ...listFiles(path.join(ROOT, 'deploy'))
  ];
  assert.ok(files.length > 10);
  for (const file of files) {
    const match = FORBIDDEN.exec(fs.readFileSync(file, 'utf8'));
    assert.equal(match, null, `${path.relative(ROOT, file)} mentionne « ${match?.[0]} »`);
  }
});

test('cible Vercel supprimée, ancien code supprimé', () => {
  assert.equal(exists('api'), false);
  assert.equal(exists('vercel.json'), false);
});

test('le serveur n\'a ni route POST, ni analyseur de corps, ni CDN', () => {
  for (const file of listFiles(path.join(ROOT, 'proxy'), (name) => name.endsWith('.js'))) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /\b(app|router|server)\.(post|put|patch|delete|all)\(/, `${path.basename(file)} : route d'écriture`);
    assert.doesNotMatch(source, /express\.(json|urlencoded|raw|text)|body-parser|bodyParser/, `${path.basename(file)} : analyseur de corps`);
    assert.doesNotMatch(source, /cdn\.jsdelivr|unpkg\.com|cdnjs/, `${path.basename(file)} : CDN`);
  }
});

test('.env.example : seulement PORT, RATE_LIMIT, TRUST_PROXY, DATA_DIR, CADDY_DOMAIN', () => {
  const names = read('.env.example').split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split('=')[0]);
  assert.deepEqual(names.sort(), ['CADDY_DOMAIN', 'DATA_DIR', 'PORT', 'RATE_LIMIT', 'TRUST_PROXY']);
});

test('package.json : OCR local, pas de dotenv, scripts qui couvrent proxy/ et public/js/', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const name of ['tesseract.js', 'tesseract.js-core', '@tesseract.js-data/eng', 'express', 'express-rate-limit', 'helmet']) {
    assert.ok(pkg.dependencies[name], name);
  }
  assert.match(pkg.dependencies['tesseract.js'], /^\^?5\./);
  assert.equal(pkg.dependencies.dotenv, undefined);
  assert.ok(Object.keys(pkg.dependencies).length <= 9);
  assert.equal(pkg.devDependencies, undefined);
  for (const script of ['lint', 'test', 'build', 'start']) assert.ok(pkg.scripts[script], script);
  assert.match(pkg.scripts.lint, /check-syntax/);
  assert.match(pkg.scripts.test, /node --test/);
  assert.match(pkg.scripts.build, /lint/);
  assert.match(pkg.scripts.build, /test/);
  assert.ok(Number(pkg.engines.node.match(/\d+/)[0]) >= 22);
});

test('Docker : utilisateur non-root, volume de données, limites, santé, dépendances de production', () => {
  const dockerfile = read('proxy/Dockerfile');
  assert.match(dockerfile, /^FROM node:22/m);
  assert.match(dockerfile, /npm ci --omit=dev/);
  assert.match(dockerfile, /^USER node$/m);
  assert.match(dockerfile, /^HEALTHCHECK[\s\S]*\/healthz/m);
  assert.match(dockerfile, /DATA_DIR=\/data/);
  assert.match(dockerfile, /chown node:node \/data/);
  assert.match(dockerfile, /COPY .*node_modules/);
  assert.doesNotMatch(dockerfile, /\.env|API|KEY/);

  const compose = read('docker-compose.yml');
  assert.match(compose, /mem_limit:/);
  assert.match(compose, /pids_limit:/);
  assert.match(compose, /healthcheck:/);
  assert.match(compose, /loupe_data:\/data/);
  assert.match(compose, /DATA_DIR: \/data/);
  assert.match(compose, /no-new-privileges/);
  assert.match(compose, /cap_drop:\s*\n\s*- ALL/);
  assert.match(compose, /^volumes:\s*\n(?:\s+\w+:\s*\n)*\s+loupe_data:/m);
});

test('CI : npm ci, lint, test, audit de production', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /npm ci/);
  assert.match(ci, /npm run lint/);
  assert.match(ci, /npm test/);
  assert.match(ci, /npm audit --omit=dev --audit-level=high/);
  assert.match(ci, /node-version: ?22/);
  assert.match(ci, /permissions:\s*\n\s+contents: read/);
});

test('.gitignore et .dockerignore : données et secrets hors dépôt et hors image', () => {
  assert.match(read('.gitignore'), /^\/?data\/?$/m);
  assert.match(read('.gitignore'), /^\.env$/m);
  assert.match(read('.dockerignore'), /^\.env$/m);
  assert.match(read('.dockerignore'), /^data$/m);
});
