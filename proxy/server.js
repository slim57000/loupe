'use strict';

// Loupe 2 : serveur. Voir docs/ARCHITECTURE.md (contrat serveur <-> interface).
//
// Rôle : servir public/, publier la liste officielle des objets (métadonnées), relayer les images
// officielles, deux petites recherches gratuites (marque, code-barres). Rien d'autre :
// aucune clé, aucune route POST, aucune image conservée.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { loadConfig } = require('./config');
const { createLogger } = require('./log');
const { createHostPolicy, fetchBounded } = require('./http');
const { createGate, createHostPacer, createBudget } = require('./limits');
const { PROGRAMS } = require('./programs');
const { ListStore } = require('./lists');
const { createImageRouter } = require('./images');
const { createLookup, createLookupRouter } = require('./lookup');

const ROOT = path.join(__dirname, '..');
const API_PATH = /^\/api(?:\/|$)/;
const NO_PAGE_PATH = /^\/(?:api|vendor)(?:\/|$)/;

// Fichiers de l'interface : au plus 100 Mo par minute et par adresse (une première visite pèse une dizaine de Mo,
// le navigateur garde ensuite le moteur de lecture du texte 24 h). Le plafond de requêtes ne suffisait pas :
// 3000 requêtes d'un fichier de 4 Mo font 12 Go par minute.
const STATIC_BYTES_PER_MINUTE = 100 * 1024 * 1024;

const CSP_DIRECTIVES = {
  'default-src': ["'self'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'script-src': ["'self'", "'wasm-unsafe-eval'"],
  'worker-src': ["'self'", 'blob:'],
  'connect-src': ["'self'"],
  'style-src': ["'self'"],
  'frame-ancestors': ["'none'"],
  'base-uri': ["'self'"],
  'object-src': ["'none'"],
  'form-action': ["'self'"]
};

function resolveVendorDirs() {
  const locate = (name, ...rest) => {
    try {
      return path.join(path.dirname(require.resolve(`${name}/package.json`)), ...rest);
    } catch {
      return path.join(ROOT, 'node_modules', name, ...rest);
    }
  };
  return {
    tesseract: locate('tesseract.js', 'dist'),
    core: locate('tesseract.js-core'),
    // 4.0.0_best_int : modèle « best » en entiers, 2,9 Mo au lieu de 11 Mo, même précision pratique.
    lang: locate('@tesseract.js-data/eng', '4.0.0_best_int')
  };
}

function listDirectories(directory) {
  try {
    return new Set(fs.readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name));
  } catch {
    return new Set();
  }
}

function createServer(options = {}) {
  const config = options.config || loadConfig();
  const log = options.log || createLogger();
  const publicDir = options.publicDir || path.join(ROOT, 'public');
  const vendorDirs = options.vendorDirs || resolveVendorDirs();
  const fetchImpl = options.fetchImpl;

  const pagePolicies = new Map(PROGRAMS.map((def) => [def.id, createHostPolicy({ suffixes: def.hostSuffixes })]));
  const imagePolicy = createHostPolicy({ suffixes: ['europol.europa.eu', 'dhs.gov'], testHost: config.testImageHost });

  // Pages officielles : au plus une requête par seconde et par hôte (DHS : deux pages d'affilée).
  const pagePacer = createHostPacer({ minIntervalMs: options.pageIntervalMs ?? 1000 });
  async function fetchPage(url, def, { signal } = {}) {
    const { body } = await pagePacer.schedule(new URL(url).hostname, () => fetchBounded(url, {
      policy: pagePolicies.get(def.id),
      maxBytes: 4 * 1024 * 1024,
      timeoutMs: 15_000,
      signal,
      fetchImpl,
      headers: { Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en' },
      allowedTypes: [/^text\/html/, /^application\/xhtml/]
    }));
    return body.toString('utf8');
  }

  const store = new ListStore({
    programs: PROGRAMS,
    fetchPage: options.fetchPage || fetchPage,
    dataDir: options.dataDir === undefined ? config.dataDir : options.dataDir,
    testHost: config.testImageHost,
    now: options.now,
    log
  });
  const lookup = options.lookup || createLookup({ fetchImpl, minIntervalMs: options.lookupIntervalMs, ...options.lookupOptions });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: CSP_DIRECTIVES },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    frameguard: { action: 'deny' }
  }));
  app.use((req, res, next) => {
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    next();
  });

  // Santé : avant les limiteurs, une sonde ne doit jamais recevoir 429.
  app.get('/healthz', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ ok: true });
  });

  function makeLimiter(limit, { skip } = {}) {
    return rateLimit({
      windowMs: 60_000,
      limit,
      skip,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      handler: (req, res) => {
        const reset = req.rateLimit?.resetTime ? req.rateLimit.resetTime.getTime() : Date.now() + 60_000;
        const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1000));
        res.status(429).set({ 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' }).json({ error: 'rate_limited', retryAfter });
      }
    });
  }
  // Le limiteur passe AVANT tout le reste : un client refusé n'a jamais son corps lu.
  // (Aucun analyseur de corps n'existe ici : ce serveur n'a aucune route POST.)
  // Les fichiers de l'interface (GET/HEAD hors /api) ont leur propre plafond, large : une page revalide
  // une trentaine de fichiers à chaque visite, ils ne doivent pas épuiser le quota de l'API sur une IP partagée.
  const isStaticRequest = (req) => (req.method === 'GET' || req.method === 'HEAD') && !API_PATH.test(req.path);
  app.use(makeLimiter(config.rateLimit * 10, { skip: isStaticRequest }));
  app.use(makeLimiter(config.rateLimit * 50, { skip: (req) => !isStaticRequest(req) }));
  // ... et un budget d'octets : au-delà, 429 ; un transfert déjà commencé qui dépasse le plafond dur est coupé.
  const staticBudget = createBudget({ bytesPerWindow: options.staticBytesPerMinute ?? STATIC_BYTES_PER_MINUTE, overshootBytes: options.staticOvershootBytes });
  app.use((req, res, next) => {
    if (!isStaticRequest(req)) return next();
    const key = req.ip || 'unknown';
    const state = staticBudget.check(key);
    if (!state.allowed) {
      const retryAfter = Math.max(1, Math.ceil(state.retryAfterMs / 1000));
      return res.status(429).set({ 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' }).json({ error: 'rate_limited', retryAfter });
    }
    const write = res.write;
    const end = res.end;
    const cost = (chunk, encoding) => (chunk && typeof chunk !== 'function' ? Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : undefined) : 0);
    res.write = function limitedWrite(chunk, encoding, callback) {
      if (!staticBudget.spend(key, cost(chunk, encoding))) {
        this.destroy();
        return false;
      }
      return write.call(this, chunk, encoding, callback);
    };
    res.end = function limitedEnd(chunk, encoding, callback) {
      if (!staticBudget.spend(key, cost(chunk, encoding))) {
        this.destroy();
        return this;
      }
      return end.call(this, chunk, encoding, callback);
    };
    return next();
  });
  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    return res.status(405).set({ Allow: 'GET, HEAD', 'Cache-Control': 'no-store' }).json({ error: 'method_not_allowed' });
  });

  // Images : leur propre compteur (une liste en charge plusieurs d'un coup) et leur propre plafond.
  // 8 relais en parallèle au total, 16 en attente au plus et jamais plus de 6 s (sinon 503) ; un même
  // visiteur n'en occupe que 3 à la fois (voir images.js).
  const imageGate = createGate({ max: 8, maxQueue: 16, maxWaitMs: 6000, ...options.imageGate });
  // Cadence vers l'hôte officiel : deux départs d'image vers le même hôte sont espacés d'au moins 200 ms
  // (5 par seconde au plus, quel que soit le nombre de visiteurs). File courte : au-delà de 5 s d'attente, 503.
  const imagePacer = createHostPacer({ minIntervalMs: options.imageIntervalMs ?? 200, maxQueuePerHost: 12 });
  app.use(createImageRouter({
    store,
    policy: imagePolicy,
    gate: imageGate,
    pacer: imagePacer,
    limiter: makeLimiter(config.rateLimit * 4),
    log,
    fetchImpl,
    ...options.images
  }));

  app.use('/api', makeLimiter(config.rateLimit));

  app.get('/api/objects', (req, res) => {
    res.set('Cache-Control', 'public, max-age=300').json(store.publicPayload());
  });
  app.get('/api/status', (req, res) => {
    res.set('Cache-Control', 'no-store').json(store.statusPayload());
  });
  app.use(createLookupRouter({ lookup, log }));
  app.use('/api', (req, res) => {
    res.status(404).set('Cache-Control', 'no-store').json({ error: 'not_found' });
  });

  // OCR local (Tesseract.js) servi par ce serveur, sans CDN. Seuls les fichiers utiles sont exposés.
  function mountVendor(prefix, dir, pattern) {
    const files = express.static(dir, { index: false, dotfiles: 'ignore', maxAge: '1d', fallthrough: true });
    app.use(prefix, (req, res, next) => (pattern.test(req.path) ? files(req, res, next) : next()));
  }
  mountVendor('/vendor/tesseract', vendorDirs.tesseract, /^\/[\w.-]+\.(?:js|map|txt)$/);
  mountVendor('/vendor/tesseract-core', vendorDirs.core, /^\/tesseract-core[\w-]*(?:\.wasm)?\.(?:js|wasm)$/);
  mountVendor('/vendor/tesseract-lang', vendorDirs.lang, /^\/[\w.-]+\.traineddata(?:\.gz)?$/);

  // Fichiers de l'interface : revalidés à chaque visite (304 quasi gratuit), jamais périmés après un déploiement.
  app.use(express.static(publicDir, {
    index: 'index.html',
    dotfiles: 'ignore',
    maxAge: 0,
    setHeaders: (res) => res.set('Cache-Control', 'no-cache')
  }));

  // Page d'accueil pour « / » et pour toute adresse « de page » : sans point, hors /api et /vendor, et qui n'est
  // pas un dossier de l'interface. Tout le reste (fichier absent, /api/*, /vendor/*, chemin piégé) : 404.
  const assetDirs = listDirectories(publicDir);
  function isPagePath(req) {
    if (NO_PAGE_PATH.test(req.path)) return false;
    let decoded;
    try {
      decoded = decodeURIComponent(req.path);
    } catch {
      return false;
    }
    if (decoded.includes('.') || [...decoded].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return false;
    return !assetDirs.has(decoded.split('/')[1]);
  }
  app.use((req, res, next) => {
    if (!isPagePath(req) || !req.accepts('html')) return next();
    return res.sendFile('index.html', { root: publicDir, headers: { 'Cache-Control': 'no-cache' } }, (error) => {
      if (error) next();
    });
  });
  app.use((req, res) => {
    res.status(404).set('Cache-Control', 'no-store').type('text/plain').send('Not found');
  });
  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    // Adresse mal encodée (« %E0%A4%A »), ou toute erreur 4xx portée par Express : la faute est celle du client.
    const status = Number(error.status || error.statusCode);
    if (error instanceof URIError || (status >= 400 && status < 500)) {
      if (res.headersSent) return res.destroy();
      return res.status(status >= 400 && status < 500 ? status : 400).set('Cache-Control', 'no-store').json({ error: 'bad_request' });
    }
    log.error('request_failed', { reason: error.code || error.name || 'error' });
    if (res.headersSent) return res.destroy();
    return res.status(500).set('Cache-Control', 'no-store').json({ error: 'server_error' });
  });

  let server = null;
  let initialized = false;

  async function init() {
    if (initialized) return;
    initialized = true;
    if (config.seedSnapshot) {
      await store.loadSeed(config.seedSnapshot);
    } else {
      await store.load();
    }
  }

  // Les rafraîchissements réseau ne tournent jamais sous NODE_ENV=test (sauf demande explicite).
  function refreshEnabled() {
    if (options.refresh !== undefined) return Boolean(options.refresh);
    return !config.isTest;
  }

  async function listen(port = config.port, host = '0.0.0.0') {
    await init();
    server = http.createServer(app);
    server.headersTimeout = 20_000;
    server.requestTimeout = 60_000;
    // Plus long que le délai d'inactivité de Caddy (2 min) : pas de connexion coupée au mauvais moment.
    server.keepAliveTimeout = 125_000;
    server.maxConnections = 1000;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    if (refreshEnabled()) store.start();
    return server.address();
  }

  async function close({ graceMs = 8000 } = {}) {
    await store.stop();
    if (!server) return;
    const closing = new Promise((resolve) => server.close(() => resolve()));
    server.closeIdleConnections?.();
    const timer = setTimeout(() => server.closeAllConnections?.(), graceMs);
    timer.unref?.();
    await closing;
    clearTimeout(timer);
    server = null;
  }

  return { app, store, lookup, config, imageGate, init, listen, close, address: () => server?.address() ?? null };
}

async function main() {
  try {
    if (fs.existsSync(path.join(process.cwd(), '.env'))) process.loadEnvFile(path.join(process.cwd(), '.env'));
  } catch {
    // .env facultatif et sans secret : on continue avec l'environnement tel quel.
  }
  const config = loadConfig();
  const log = createLogger();
  const instance = createServer({ config, log });
  const address = await instance.listen();
  const { store } = instance;
  // « persistent » dit la vérité : false si le dossier n'est pas configuré ou si le snapshot existant est illisible
  // (le serveur ne l'écrasera pas : la liste reste en mémoire).
  log.info('listening', { port: address.port, persistent: Boolean(store.persistEnabled && !store.persistBlocked && store.persistent) });

  let stopping = false;
  const stop = (signal) => {
    if (stopping) return;
    stopping = true;
    log.info('stopping', { signal });
    const force = setTimeout(() => process.exit(1), 15_000);
    force.unref();
    instance.close().then(() => process.exit(0), () => process.exit(1));
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${JSON.stringify({ level: 'error', event: 'startup_failed', reason: error.message })}\n`);
    process.exit(1);
  });
}

module.exports = { createServer, CSP_DIRECTIVES };
