'use strict';

// Plafonds de concurrence et cadence vers l'amont. Rien de tout cela ne persiste sur disque.

const { HttpError } = require('./http');

// Au plus `max` tâches en parallèle, `maxQueue` en attente ; au-delà : refus immédiat (503).
function createGate({ max, maxQueue }) {
  let active = 0;
  const waiting = [];

  function release() {
    active -= 1;
    const next = waiting.shift();
    if (next) {
      active += 1;
      next();
    }
  }

  async function run(task) {
    if (active >= max) {
      if (waiting.length >= maxQueue) throw new HttpError('busy', 'Serveur occupé.', { status: 503 });
      await new Promise((resolve) => waiting.push(resolve));
    } else {
      active += 1;
    }
    try {
      return await task();
    } finally {
      release();
    }
  }

  return { run, stats: () => ({ active, waiting: waiting.length }) };
}

// Pas de unref() : une attente en cours (au plus une seconde) doit garder la boucle d'événements vivante.
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Cadence par hôte : deux démarrages de requête vers le même hôte sont espacés d'au moins
// `minIntervalMs` (1 s par défaut = « jamais plus de 1 requête/seconde par hôte »).
function createHostPacer({ minIntervalMs = 1000, maxQueuePerHost = 20, now = Date.now, wait = sleep } = {}) {
  const hosts = new Map();

  function schedule(host, task) {
    let entry = hosts.get(host);
    if (!entry) {
      entry = { tail: Promise.resolve(), lastStart: 0, pending: 0 };
      hosts.set(host, entry);
    }
    if (entry.pending >= maxQueuePerHost) {
      return Promise.reject(new HttpError('busy', 'Serveur occupé.', { status: 503 }));
    }
    entry.pending += 1;
    const run = entry.tail.then(async () => {
      const delay = entry.lastStart + minIntervalMs - now();
      if (delay > 0) await wait(delay);
      entry.lastStart = now();
    });
    entry.tail = run.catch(() => {});
    return run.then(task).finally(() => {
      entry.pending -= 1;
    });
  }

  return { schedule };
}

// Cache mémoire à durée de vie et taille bornées, avec fusion des requêtes identiques en cours.
function createCache({ maxEntries = 1000, now = Date.now } = {}) {
  const entries = new Map();
  const inflight = new Map();

  function get(key) {
    const hit = entries.get(key);
    if (!hit) return undefined;
    if (hit.expires <= now()) {
      entries.delete(key);
      return undefined;
    }
    entries.delete(key);
    entries.set(key, hit);
    return hit.value;
  }

  function set(key, value, ttlMs) {
    entries.delete(key);
    entries.set(key, { value, expires: now() + ttlMs });
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
  }

  // loader() retourne { value, ttlMs } ; ttlMs 0 = ne pas mettre en cache.
  async function remember(key, loader) {
    const cached = get(key);
    if (cached !== undefined) return cached;
    if (inflight.has(key)) return inflight.get(key);
    const promise = (async () => {
      const { value, ttlMs } = await loader();
      if (ttlMs > 0) set(key, value, ttlMs);
      return value;
    })().finally(() => inflight.delete(key));
    inflight.set(key, promise);
    return promise;
  }

  return { get, set, remember, size: () => entries.size };
}

module.exports = { createGate, createHostPacer, createCache, sleep };
