'use strict';

// Relais des images officielles : GET /api/objects/:id/image
//
// - L'adresse source vient UNIQUEMENT du snapshot (jamais d'un paramètre : pas de SSRF).
// - Hôtes autorisés : europol.europa.eu, dhs.gov (+ sous-domaines), HTTPS seulement.
// - Flux direct vers le navigateur, aucune écriture disque, aucune copie en mémoire au-delà d'un bloc.
// - png / jpeg / webp / gif uniquement (pas de SVG), type vérifié par l'en-tête ET par les premiers octets.
// - 10 Mo maximum, comptés pendant le flux ; concurrence plafonnée ; abandon si le visiteur part ;
// - un seul visiteur ne peut pas occuper tous les emplacements : au plus `perIpMax` relais en cours par
//   adresse IP (les suivants patientent en file courte, puis 429) ;
// - délais : en-têtes amont (15 s), inactivité (8 s sans aucun octet lu ni vidé vers le visiteur) et
//   plafond total (60 s). Un lecteur trop lent est coupé, une requête abandonnée ne part jamais en amont ;
// - cadence : deux départs vers le même hôte officiel sont espacés (200 ms par défaut, voir server.js) ;
// - ETag : calculé d'après ce que l'AMONT annonce (ETag, Last-Modified, longueur), jamais d'après la seule adresse ;
//   un 304 n'est donné qu'après avoir revérifié ces en-têtes en amont (corps annulé, aucune image lue).

const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const express = require('express');
const { HttpError, openRequest, declaredLength } = require('./http');
const { createKeyedGate } = require('./limits');

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function declaredType(response) {
  const type = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  return type === 'image/jpg' ? 'image/jpeg' : type;
}

// Reconnaissance par signature : l'en-tête Content-Type de l'amont ne suffit pas.
function sniffImageType(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

// Une heure : une image remplacée en amont est revue au plus tard une heure après (et la liste elle-même
// est relue toutes les 6 heures).
const CACHE_CONTROL = 'public, max-age=3600';

// ETag d'après les validateurs de l'amont. Sans aucun validateur (ni ETag, ni Last-Modified, ni longueur),
// aucun ETag : jamais de 304 sur la seule foi de l'adresse.
function etagFor(object, response) {
  const validators = ['etag', 'last-modified', 'content-length'].map((name) => response.headers.get(name) || '');
  if (!validators.some(Boolean)) return null;
  const seed = [object.imageUrl, ...validators].join('\n');
  return `W/"${crypto.createHash('sha1').update(seed).digest('hex').slice(0, 20)}"`;
}

// « If-None-Match » peut porter plusieurs valeurs ; comparaison faible (le préfixe W/ ne compte pas).
function noneMatch(header, etag) {
  if (!header || !etag) return false;
  const bare = (value) => value.trim().replace(/^W\//, '');
  return String(header).split(',').some((value) => bare(value) === bare(etag));
}

function fail(res, status, code, headers = {}) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.status(status).set({ 'Cache-Control': 'no-store', ...headers }).json({ error: code });
}

function createImageRouter({
  store,
  policy,
  gate,
  pacer = null,
  paceWaitMs = 5_000,
  limiter,
  log,
  fetchImpl,
  maxBytes = MAX_IMAGE_BYTES,
  headerTimeoutMs = 15_000,
  idleTimeoutMs = 8_000,
  totalTimeoutMs = 60_000,
  perIpMax = 3,
  perIpQueue = 30,
  perIpWaitMs = 10_000
}) {
  const router = express.Router();
  const ipGate = createKeyedGate({ max: perIpMax, maxQueue: perIpQueue, maxWaitMs: perIpWaitMs, busyCode: 'ip_busy' });

  // `gone` : interrompu quand le visiteur part. Une requête abandonnée ne part jamais vers l'amont.
  async function relay(req, res, object, url, gone) {
    if (gone.signal.aborted) return;
    const controller = new AbortController();
    const onGone = () => controller.abort(gone.signal.reason);
    gone.signal.addEventListener('abort', onGone, { once: true });
    let timedOut = false;
    let idle = null;
    const expire = () => {
      timedOut = true;
      controller.abort(new HttpError('timeout', 'Délai dépassé.'));
      // Flux déjà commencé : le visiteur est trop lent (ou l'amont s'est tu), on libère l'emplacement.
      if (res.headersSent) res.destroy();
    };
    const arm = (ms) => {
      clearTimeout(idle);
      idle = setTimeout(expire, ms);
    };
    let handle;
    try {
      // Cadence vers l'hôte officiel : on attend notre tour AVANT d'ouvrir la requête (la tâche est vide, rien ne
      // peut fuir si le visiteur part pendant l'attente). File pleine ou attente trop longue : 503 « busy ».
      if (pacer) await pacer.schedule(url.hostname, () => undefined, { signal: controller.signal, startWithinMs: paceWaitMs });
      arm(headerTimeoutMs);
      handle = await openRequest(url.toString(), {
        policy,
        timeoutMs: totalTimeoutMs,
        signal: controller.signal,
        fetchImpl,
        headers: { Accept: 'image/png,image/jpeg,image/webp,image/gif;q=0.9', 'Accept-Encoding': 'identity' }
      });
      arm(idleTimeoutMs);
      const { response } = handle;
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return fail(res, 502, 'image_unavailable');
      }
      if (!ALLOWED_TYPES.has(declaredType(response))) {
        await response.body?.cancel().catch(() => {});
        return fail(res, 502, 'not_an_image');
      }
      const length = declaredLength(response);
      if (length !== null && length > maxBytes) {
        await response.body?.cancel().catch(() => {});
        return fail(res, 502, 'image_too_large');
      }
      if (!response.body) return fail(res, 502, 'image_unavailable');

      // Validation : l'ETag vient des en-têtes amont qu'on vient de lire. Même validateur => le visiteur a déjà
      // la bonne image : 304, corps amont annulé (rien n'est téléchargé ni transmis).
      const etag = etagFor(object, response);
      if (noneMatch(req.headers['if-none-match'], etag)) {
        await response.body.cancel().catch(() => {});
        res.status(304).set({ ETag: etag, 'Cache-Control': CACHE_CONTROL }).end();
        return undefined;
      }

      const reader = response.body.getReader();
      // Premiers octets : on ne répond qu'après avoir vérifié que c'est bien une image autorisée.
      let first = Buffer.alloc(0);
      while (first.length < 12) {
        const { done, value } = await reader.read();
        if (done) break;
        arm(idleTimeoutMs);
        first = Buffer.concat([first, Buffer.from(value.buffer, value.byteOffset, value.byteLength)]);
      }
      const sniffed = sniffImageType(first);
      if (!sniffed || !ALLOWED_TYPES.has(sniffed) || first.length > maxBytes) {
        await reader.cancel().catch(() => {});
        return fail(res, 502, sniffed ? 'image_too_large' : 'not_an_image');
      }

      res.status(200).set({
        'Content-Type': sniffed,
        'Cache-Control': CACHE_CONTROL,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'sandbox',
        'Content-Disposition': 'inline'
      });
      if (etag) res.set('ETag', etag);
      if (length !== null && !response.headers.get('content-encoding')) res.set('Content-Length', String(length));
      if (req.method === 'HEAD') {
        await reader.cancel().catch(() => {});
        return res.end();
      }

      async function* chunks() {
        let total = first.length;
        try {
          yield first;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            arm(idleTimeoutMs);
            total += value.byteLength;
            if (total > maxBytes) throw new HttpError('too_large', 'Image trop volumineuse.');
            yield Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
      }
      await pipeline(Readable.from(chunks(), { objectMode: false }), res);
    } catch (error) {
      if (timedOut) log.warn('image_relay_timeout', { id: object.id, started: res.headersSent });
      if (error.code === 'ERR_STREAM_PREMATURE_CLOSE' || error.code === 'aborted') return;
      if (res.headersSent) {
        if (!timedOut) log.warn('image_stream_failed', { id: object.id, reason: error.code || error.message });
        res.destroy();
        return;
      }
      // Une redirection vers un hôte non autorisé est un défaut de l'amont : 502, pas 403.
      if (!timedOut && error.code !== 'busy') log.warn('image_relay_failed', { id: object.id, reason: error.code || error.message });
      if (error.code === 'timeout') fail(res, 504, 'timeout');
      else if (error.code === 'busy') fail(res, 503, 'busy', { 'Retry-After': '3' });
      else fail(res, 502, 'image_unavailable');
    } finally {
      clearTimeout(idle);
      gone.signal.removeEventListener('abort', onGone);
      handle?.done();
    }
  }

  router.get('/api/objects/:id/image', limiter, async (req, res) => {
    const { id } = req.params;
    const object = ID_PATTERN.test(id) ? store.getObject(id) : null;
    if (!object) return fail(res, 404, 'not_found');

    let url;
    try {
      url = policy.check(object.imageUrl);
    } catch {
      return fail(res, 403, 'host_not_allowed');
    }
    // Visiteur parti : on quitte la file, rien ne part vers l'amont.
    const gone = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) gone.abort(new HttpError('aborted', 'Visiteur parti.'));
    };
    res.once('close', onClose);
    try {
      await ipGate.run(
        req.ip || 'unknown',
        () => gate.run(() => relay(req, res, object, url, gone), { signal: gone.signal }),
        { signal: gone.signal }
      );
    } catch (error) {
      if (error.code === 'aborted') return undefined;
      if (error.code === 'ip_busy') return fail(res, 429, 'too_many_requests', { 'Retry-After': '2' });
      if (error.code === 'busy') return fail(res, 503, 'busy', { 'Retry-After': '3' });
      log.error('image_route_crashed', { reason: error.message });
      return fail(res, 500, 'server_error');
    } finally {
      res.off('close', onClose);
    }
    return undefined;
  });

  return router;
}

module.exports = { createImageRouter, sniffImageType, MAX_IMAGE_BYTES, ALLOWED_TYPES };
