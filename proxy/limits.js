'use strict';

// Plafonds de concurrence et cadence vers l'amont. Rien de tout cela ne persiste sur disque.

const { HttpError } = require('./http');

function abortError(signal) {
  const reason = signal?.reason;
  return reason instanceof HttpError ? reason : new HttpError('aborted', 'Requête abandonnée.');
}

// Au plus `max` tâches en parallèle, `maxQueue` en attente ; au-delà : refus immédiat (503).
// - `maxWaitMs` : une tâche qui attend plus longtemps que cela est refusée (0 = pas de limite) ;
// - `signal` : une tâche encore en file quand le signal est interrompu (visiteur parti) en sort
//   aussitôt et ne démarre jamais ;
// - `busyCode` : code de l'erreur de refus (« busy » par défaut).
function createGate({ max, maxQueue, maxWaitMs = 0, busyCode = 'busy' }) {
  let active = 0;
  const waiting = [];

  const busy = () => new HttpError(busyCode, 'Serveur occupé.', { status: 503 });

  function release() {
    active -= 1;
    const next = waiting.shift();
    if (next) {
      next.cleanup();
      active += 1;
      next.grant();
    }
  }

  function acquire(signal) {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    if (active < max) {
      active += 1;
      return Promise.resolve();
    }
    if (waiting.length >= maxQueue) return Promise.reject(busy());
    return new Promise((resolve, reject) => {
      const entry = {
        grant: resolve,
        timer: null,
        onAbort: null,
        cleanup() {
          clearTimeout(this.timer);
          if (this.onAbort) signal.removeEventListener('abort', this.onAbort);
        }
      };
      const leave = (error) => {
        const index = waiting.indexOf(entry);
        if (index >= 0) waiting.splice(index, 1);
        entry.cleanup();
        reject(error);
      };
      if (maxWaitMs > 0) {
        // Pas de unref() : une attente en cours doit garder la boucle vivante ; la minuterie est toujours effacée.
        entry.timer = setTimeout(() => leave(busy()), maxWaitMs);
      }
      if (signal) {
        entry.onAbort = () => leave(abortError(signal));
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      waiting.push(entry);
    });
  }

  async function run(task, { signal } = {}) {
    await acquire(signal);
    try {
      return await task();
    } finally {
      release();
    }
  }

  return { run, stats: () => ({ active, waiting: waiting.length }) };
}

// Une porte par clé (adresse IP d'un visiteur, par exemple). Les portes inutilisées sont oubliées :
// la mémoire est bornée par le nombre de visiteurs actifs au même instant.
function createKeyedGate(options) {
  const gates = new Map();

  async function run(key, task, { signal } = {}) {
    let entry = gates.get(key);
    if (!entry) {
      entry = { gate: createGate(options), users: 0 };
      gates.set(key, entry);
    }
    entry.users += 1;
    try {
      return await entry.gate.run(task, { signal });
    } finally {
      entry.users -= 1;
      if (entry.users === 0) gates.delete(key);
    }
  }

  return { run, size: () => gates.size };
}

// Pas de unref() : une attente en cours (au plus une seconde) doit garder la boucle d'événements vivante.
// Une attente interrompue par `signal` rend la main aussitôt et libère sa minuterie.
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function raceAbort(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError(signal));
      return;
    }
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

// Cadence par hôte : deux démarrages de requête vers le même hôte sont espacés d'au moins
// `minIntervalMs` (1 s par défaut = « jamais plus de 1 requête/seconde par hôte »).
// `maxPerWindow` > 0 ajoute un plafond glissant (au plus N démarrages par fenêtre de `windowMs`) :
// c'est ce qui permet de respecter un quota publié « 10 requêtes par minute ».
// Une tâche dont le `signal` est interrompu avant son tour ne démarre jamais (et ne consomme aucune cadence).
// `startWithinMs` (par tâche) : si la cadence l'obligerait à attendre davantage avant de démarrer, elle est refusée
// tout de suite (« busy ») au lieu de patienter : mieux vaut une réponse dégradée qu'une attente de plusieurs dizaines de secondes.
function createHostPacer({
  minIntervalMs = 1000,
  maxQueuePerHost = 20,
  maxPerWindow = 0,
  windowMs = 60_000,
  now = Date.now,
  wait = sleep
} = {}) {
  const hosts = new Map();

  function schedule(host, task, { signal, startWithinMs = 0 } = {}) {
    let entry = hosts.get(host);
    if (!entry) {
      entry = { tail: Promise.resolve(), lastStart: 0, pending: 0, starts: [] };
      hosts.set(host, entry);
    }
    if (entry.pending >= maxQueuePerHost) {
      return Promise.reject(new HttpError('busy', 'Serveur occupé.', { status: 503 }));
    }
    entry.pending += 1;
    const queuedAt = now();
    const run = entry.tail.then(async () => {
      for (;;) {
        if (signal?.aborted) throw abortError(signal);
        let delay = entry.lastStart + minIntervalMs - now();
        if (maxPerWindow > 0) {
          const cutoff = now() - windowMs;
          while (entry.starts.length && entry.starts[0] <= cutoff) entry.starts.shift();
          if (entry.starts.length >= maxPerWindow) delay = Math.max(delay, entry.starts[0] + windowMs - now());
        }
        if (delay <= 0) break;
        if (startWithinMs > 0 && now() + delay - queuedAt > startWithinMs) throw new HttpError('busy', 'Serveur occupé.', { status: 503 });
        await wait(delay, signal);
      }
      entry.lastStart = now();
      if (maxPerWindow > 0) entry.starts.push(entry.lastStart);
    });
    entry.tail = run.catch(() => {});
    const finished = run.then(task);
    finished.then(() => {}, () => {}).finally(() => {
      entry.pending -= 1;
    });
    return raceAbort(finished, signal);
  }

  return { schedule };
}

// Budget d'octets par clé (adresse IP) et par fenêtre : les fichiers statiques sont comptés en octets
// réellement écrits, pas en requêtes (un fichier de 4 Mo ne pèse pas autant qu'une feuille de style).
// - `check(clé)` : le budget de la fenêtre en cours est-il épuisé ? (sinon, `retryAfterMs` avant la fenêtre suivante)
// - `spend(clé, octets)` : débite ; retourne false au-delà de `bytesPerWindow + overshootBytes` (plafond dur :
//   des transferts déjà commencés peuvent finir, mais pas indéfiniment, quel que soit leur nombre).
// La mémoire est bornée (`maxKeys`) : les fenêtres expirées sont oubliées.
function createBudget({ bytesPerWindow, windowMs = 60_000, overshootBytes = 8 * 1024 * 1024, maxKeys = 20_000, now = Date.now }) {
  const windows = new Map();

  function prune(at) {
    // L'ordre d'insertion est l'ordre des débuts de fenêtre : on s'arrête à la première fenêtre encore valable.
    for (const [key, item] of windows) {
      if (item.start + windowMs > at && windows.size <= maxKeys) break;
      windows.delete(key);
    }
  }

  function current(key) {
    const at = now();
    let item = windows.get(key);
    if (!item || item.start + windowMs <= at) {
      windows.delete(key);
      item = { start: at, used: 0 };
      windows.set(key, item);
      if (windows.size > maxKeys) prune(at);
    }
    return item;
  }

  function check(key) {
    const item = current(key);
    return { allowed: item.used < bytesPerWindow, used: item.used, retryAfterMs: Math.max(0, item.start + windowMs - now()) };
  }

  function spend(key, bytes) {
    const item = current(key);
    item.used += bytes;
    return item.used <= bytesPerWindow + overshootBytes;
  }

  return { check, spend, size: () => windows.size };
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

module.exports = { createGate, createKeyedGate, createHostPacer, createBudget, createCache, sleep };
