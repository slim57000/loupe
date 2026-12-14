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
    ...['package.json', '.env.example', 'docker-compose.yml', 'Caddyfile', '.dockerignore', '.github/workflows/ci.yml', 'README.md', 'CONTRIBUTING.md']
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

test('.env.example : seulement PORT, RATE_LIMIT, DATA_DIR, CADDY_DOMAIN actifs ; TRUST_PROXY en commentaire (loopback par défaut)', () => {
  const text = read('.env.example');
  const names = text.split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split('=')[0]);
  assert.deepEqual(names.sort(), ['CADDY_DOMAIN', 'DATA_DIR', 'PORT', 'RATE_LIMIT']);
  // copier ce fichier pour `npm start` ne doit pas faire confiance à tout un réseau privé : exemple seulement commenté
  assert.match(text, /^# TRUST_PROXY=loopback, linklocal, uniquelocal$/m);
  assert.doesNotMatch(text, /^TRUST_PROXY=/m);
  assert.equal(loadConfig({ NODE_ENV: 'production' }).trustProxy, 'loopback', 'sans variable : loopback');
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
  // sonde en Node (fetch), pas de wget busybox : même résultat sur toute image
  assert.match(dockerfile, /^HEALTHCHECK[\s\S]*CMD \["node", "proxy\/healthcheck\.js"\]/m);
  assert.doesNotMatch(dockerfile, /wget|curl/);
  assert.match(read('proxy/healthcheck.js'), /\/healthz/);
  assert.match(dockerfile, /^COPY proxy \.\/proxy$/m, 'la sonde est dans proxy/, copiée avec le serveur');
  assert.match(dockerfile, /DATA_DIR=\/data/);
  assert.match(dockerfile, /chown node:node \/data/);
  assert.match(dockerfile, /COPY .*node_modules/);
  assert.doesNotMatch(dockerfile, /\.env|API|KEY/);

  const compose = read('docker-compose.yml');
  assert.match(compose, /mem_limit:/);
  assert.match(compose, /pids_limit:/);
  assert.doesNotMatch(compose, /wget/);
  assert.doesNotMatch(compose, /^\s*image:\s*\S*loupe/m, 'build seul : aucune image de registre pour Loupe');
  assert.match(compose, /loupe_data:\/data/);
  assert.match(compose, /DATA_DIR: \/data/);
  assert.match(compose, /no-new-privileges/);
  assert.match(compose, /cap_drop:\s*\n\s*- ALL/);
  assert.match(compose, /^volumes:\s*\n(?:\s+\w+:\s*\n)*\s+loupe_data:/m);
});

test('docker-compose : Caddy ne dépend pas d\'une sonde fragile, HTTP/3 cohérent entre Compose et Caddyfile', () => {
  const compose = read('docker-compose.yml').split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');
  assert.match(compose, /depends_on:\s*\n\s+loupe:\s*\n\s+condition: service_started/);
  assert.doesNotMatch(compose, /service_healthy/);
  const publishesUdp = /^\s*-\s*"?(?:[\d.]+:)?443:443\/udp"?\s*$/m.test(compose);
  const http3Disabled = /protocols\s+h1\s+h2\s*$/m.test(read('Caddyfile'));
  assert.equal(http3Disabled, !publishesUdp, 'HTTP/3 désactivé dans Caddy exactement quand 443/udp n\'est pas publié');
});

test('CI : npm ci, lint, test, audit de production, validation du fichier Compose', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /npm ci/);
  assert.match(ci, /npm run lint/);
  assert.match(ci, /npm test/);
  assert.match(ci, /npm audit --omit=dev --audit-level=high/);
  assert.match(ci, /docker compose --profile https config/);
  assert.doesNotMatch(ci, /docker build|docker compose [^\n]*(?:up|build)/, 'la CI ne construit pas l\'image (le README le dit)');
  assert.match(ci, /node-version: ?22/);
  assert.match(ci, /permissions:\s*\n\s+contents: read/);
});

test('.gitignore et .dockerignore : données et secrets hors dépôt et hors image', () => {
  assert.match(read('.gitignore'), /^\/?data\/?$/m);
  assert.match(read('.gitignore'), /^\.env$/m);
  assert.match(read('.gitignore'), /^\.env\.\*$/m, '.env.local, .env.production...');
  assert.match(read('.gitignore'), /^!\.env\.example$/m);
  assert.match(read('.dockerignore'), /^\.env$/m);
  assert.match(read('.dockerignore'), /^\.env\.\*$/m);
  assert.match(read('.dockerignore'), /^data$/m);
});

test('docker-compose : aucune injection du .env entier, liste explicite de variables', () => {
  const compose = read('docker-compose.yml');
  assert.doesNotMatch(compose, /^\s*env_file:/m, 'env_file injecterait toutes les variables du .env (dont d\'anciennes clés)');
  const service = compose.slice(compose.indexOf('  loupe:'), compose.indexOf('  caddy:'));
  const names = [...service.matchAll(/^ {6}([A-Z][A-Z0-9_]*):/gm)].map((match) => match[1]);
  assert.deepEqual(names.sort(), ['DATA_DIR', 'NODE_ENV', 'PORT', 'RATE_LIMIT', 'TRUST_PROXY']);
  assert.match(service, /RATE_LIMIT: \$\{RATE_LIMIT:-60\}/);
  assert.match(service, /TRUST_PROXY: \$\{TRUST_PROXY:-loopback, linklocal, uniquelocal\}/);
});

test('Caddyfile : aucun en-tête de sécurité en double (ils viennent de Node), compression et masquage de Server conservés', () => {
  const caddyfile = read('Caddyfile');
  for (const name of ['Strict-Transport-Security', 'X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', 'Content-Security-Policy']) {
    assert.doesNotMatch(caddyfile, new RegExp(`^\\s*${name}\\b`, 'mi'), name);
  }
  assert.match(caddyfile, /^\s*-Server\s*$/m);
  assert.match(caddyfile, /encode zstd gzip/);
  assert.match(caddyfile, /reverse_proxy loupe:3000/);
});

test('installeur VPS : prévient quand un ancien .env contient des clés (jamais transmises au conteneur)', () => {
  const installer = read('deploy/installer-vps.sh');
  assert.match(installer, /_KEY\|_ID\|_SECRET\|_TOKEN/);
});

test('README et CONTRIBUTING décrivent la version actuelle (aucune clé, aucun Vercel, aucun api/, variables à jour)', () => {
  const readme = read('README.md');
  const contributing = read('CONTRIBUTING.md');
  for (const [name, text] of [['README.md', readme], ['CONTRIBUTING.md', contributing]]) {
    assert.doesNotMatch(text, /vercel|(?<![\w/])api\/|public\/app\.js|public\/i18n\.js|trust-proxy\.test|MAX_IMAGE_MB|code d'accès|codes d'accès/i, name);
  }
  for (const variable of ['PORT', 'RATE_LIMIT', 'TRUST_PROXY', 'DATA_DIR', 'CADDY_DOMAIN']) assert.match(readme, new RegExp(`\`${variable}\``), variable);
  assert.match(readme, /Limites honnêtes/);
  assert.match(readme, /docs\/ARCHITECTURE\.md/);
  // chaque fichier de proxy/ cité dans CONTRIBUTING existe vraiment
  for (const [, file] of contributing.matchAll(/`(proxy\/[\w.-]+\.js|public\/[\w./-]+\.(?:html|css)|docs\/[\w.-]+\.md|deploy\/[\w.-]+\.sh)`/g)) assert.ok(exists(file), file);
});

test('contrat : la section « Mises à jour phase 2 » documente les champs ajoutés', () => {
  const doc = read('docs/ARCHITECTURE.md');
  assert.match(doc, /## Mises à jour phase 2/);
  for (const term of ['sensitive', 'count', 'firstSeen', 'base de référence', 'warnings', 'incomplete', 'reason', 'openFacts', 'Allow: GET, HEAD', 'Retry-After', 'tip.email', 'DHS / HSI (United States)']) {
    assert.ok(doc.includes(term), term);
  }
  assert.doesNotMatch(doc, /États-Unis|Australie\)/);
});
