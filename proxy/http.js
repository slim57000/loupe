'use strict';

// Accès réseau sortant borné. Toute requête vers l'extérieur passe par ici :
//  - liste d'hôtes autorisés (jamais une adresse fournie par un visiteur),
//  - HTTPS seulement (sauf l'hôte de test en boucle locale, NODE_ENV=test),
//  - redirections suivies à la main, 3 au plus, chacune revalidée,
//  - délai total (connexion + lecture), lecture en flux plafonnée en octets
//    DÉCOMPRESSÉS (un « zip bomb » ne passe pas).

const { USER_AGENT } = require('./config');

class HttpError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = 'HttpError';
    this.code = code;
    Object.assign(this, extra);
  }
}

function normalizeHostname(hostname) {
  return String(hostname || '').toLowerCase().replace(/\.$/, '');
}

// suffixes : « dhs.gov » autorise dhs.gov et *.dhs.gov (jamais « evildhs.gov »).
// exact    : noms d'hôtes complets.
// testHost : « 127.0.0.1:4010 » (tests uniquement), http ou https.
function createHostPolicy({ suffixes = [], exact = [], testHost = null } = {}) {
  const suffixList = suffixes.map((value) => normalizeHostname(value));
  const exactSet = new Set(exact.map((value) => normalizeHostname(value)));
  const testHostValue = testHost ? String(testHost).toLowerCase() : null;

  function hostAllowed(hostname) {
    if (exactSet.has(hostname)) return true;
    return suffixList.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
  }

  // Retourne l'objet URL ou lève HttpError('host_not_allowed').
  function check(value) {
    let url;
    try {
      url = new URL(String(value));
    } catch {
      throw new HttpError('host_not_allowed', 'Adresse invalide.');
    }
    if (url.username || url.password) throw new HttpError('host_not_allowed', 'Identifiants refusés.');
    if (testHostValue && url.host.toLowerCase() === testHostValue && (url.protocol === 'http:' || url.protocol === 'https:')) {
      return url;
    }
    if (url.protocol !== 'https:') throw new HttpError('host_not_allowed', 'HTTPS obligatoire.');
    if (url.port && url.port !== '443') throw new HttpError('host_not_allowed', 'Port refusé.');
    const hostname = normalizeHostname(url.hostname);
    if (!hostname || hostname.includes(':') || /^[\d.]+$/.test(hostname) || !hostAllowed(hostname)) {
      throw new HttpError('host_not_allowed', 'Hôte non autorisé.');
    }
    return url;
  }

  function allows(value) {
    try {
      check(value);
      return true;
    } catch {
      return false;
    }
  }

  return { check, allows };
}

function withDeadline(signal, timeoutMs) {
  const controller = new AbortController();
  // Minuterie volontairement non « unref » : elle est toujours effacée par done(), et une requête
  // en cours ne doit jamais pouvoir être abandonnée en silence par la fin de la boucle d'événements.
  const timer = setTimeout(() => controller.abort(new HttpError('timeout', 'Délai dépassé.')), timeoutMs);
  const onAbort = () => controller.abort(signal.reason);
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    abort: (reason) => controller.abort(reason),
    done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };
}

function translateNetworkError(error, signal) {
  if (error instanceof HttpError) return error;
  if (signal?.aborted && signal.reason instanceof HttpError) return signal.reason;
  if (signal?.aborted) return new HttpError('aborted', 'Requête interrompue.');
  return new HttpError('network', 'Service externe injoignable.');
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

// Ouvre une requête GET et retourne la réponse (corps non lu) après redirections contrôlées.
// L'appelant doit appeler handle.done() quand il a fini de lire (ou en cas d'erreur).
async function openRequest(rawUrl, {
  policy,
  headers = {},
  timeoutMs = 15_000,
  maxRedirects = 3,
  signal,
  fetchImpl = globalThis.fetch
}) {
  if (!policy) throw new Error('policy requise');
  const deadline = withDeadline(signal, timeoutMs);
  try {
    let url = policy.check(rawUrl);
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      let response;
      try {
        response = await fetchImpl(url, {
          method: 'GET',
          redirect: 'manual',
          signal: deadline.signal,
          headers: { 'User-Agent': USER_AGENT, ...headers }
        });
      } catch (error) {
        throw translateNetworkError(error, deadline.signal);
      }
      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!location) throw new HttpError('bad_redirect', 'Redirection invalide.');
        let next;
        try {
          next = new URL(location, url);
        } catch {
          throw new HttpError('bad_redirect', 'Redirection invalide.');
        }
        url = policy.check(next.toString());
        continue;
      }
      return { response, url, abort: deadline.abort, done: deadline.done, signal: deadline.signal };
    }
    throw new HttpError('too_many_redirects', 'Trop de redirections.');
  } catch (error) {
    deadline.done();
    throw translateNetworkError(error, deadline.signal);
  }
}

function declaredLength(response) {
  const raw = response.headers.get('content-length');
  if (raw === null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

// Lit tout le corps en flux, abandonne dès que `maxBytes` octets décompressés sont dépassés.
async function readCapped(response, maxBytes, signal) {
  const length = declaredLength(response);
  if (length !== null && length > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new HttpError('too_large', 'Réponse trop volumineuse.');
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpError('too_large', 'Réponse trop volumineuse.');
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw translateNetworkError(error, signal);
  }
  return Buffer.concat(chunks, size);
}

// GET borné : retourne { status, headers, body: Buffer, url }.
// Un statut hors 2xx lève HttpError('upstream_status', { upstreamStatus }) sauf si `acceptStatuses` le prévoit.
async function fetchBounded(rawUrl, {
  policy,
  maxBytes = 4 * 1024 * 1024,
  timeoutMs = 15_000,
  maxRedirects = 3,
  headers = {},
  signal,
  fetchImpl,
  acceptStatuses = [],
  allowedTypes = null
}) {
  const handle = await openRequest(rawUrl, { policy, headers, timeoutMs, maxRedirects, signal, fetchImpl });
  try {
    const { response } = handle;
    if (!response.ok && !acceptStatuses.includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      throw new HttpError('upstream_status', `Statut ${response.status}`, { upstreamStatus: response.status });
    }
    if (allowedTypes) {
      const type = String(response.headers.get('content-type') || '').toLowerCase();
      if (!allowedTypes.some((pattern) => pattern.test(type))) {
        await response.body?.cancel().catch(() => {});
        throw new HttpError('bad_type', 'Type de contenu inattendu.');
      }
    }
    const body = await readCapped(response, maxBytes, handle.signal);
    return { status: response.status, headers: response.headers, body, url: handle.url };
  } finally {
    handle.done();
  }
}

module.exports = {
  HttpError,
  createHostPolicy,
  openRequest,
  readCapped,
  declaredLength,
  fetchBounded,
  normalizeHostname
};
