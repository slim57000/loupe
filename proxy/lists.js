'use strict';

// Liste officielle des objets : snapshot, états, rafraîchissement.
//
// Règles :
//  - on ne persiste que des MÉTADONNÉES (DATA_DIR/snapshot.json), jamais une image ;
//  - une liste vide ne remplace JAMAIS une liste non vide (parseur cassé => status « stale ») ;
//  - un objet qui disparaît passe « removed » (conservé 90 jours), il revient « active » s'il reparaît ;
//  - la première importation d'un programme est une base de départ : ses objets ne sont pas « new ».

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHostPolicy } = require('./http');
const { cleanText, stripTipText, mailtoParts } = require('./parsers');
const { silentLogger } = require('./log');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NEW_WINDOW_MS = 14 * DAY;
const REMOVED_KEEP_MS = 90 * DAY;
const STALE_AFTER_MS = 24 * HOUR;
const REFRESH_EVERY_MS = 6 * HOUR;
const REFRESH_JITTER_MS = 20 * MINUTE;
const STARTUP_MIN_GAP_MS = 10 * MINUTE;
const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024;
const SNAPSHOT_FILE = 'snapshot.json';
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
// Liste vide : on réessaie vite (2 min, puis le double à chaque échec, plafonné à 15 min) tant qu'un programme n'a aucun objet.
const EMPTY_RETRY_BASE_MS = 2 * MINUTE;
const EMPTY_RETRY_MAX_MS = 15 * MINUTE;

// Objet « sensible » : le titre ou la description évoque une partie du corps ou une marque sur une
// personne. L'interface ne propose AUCUNE recherche par image pour ces objets (jamais d'identification
// de personnes). Liste volontairement prudente : un faux positif coûte un outil, un faux négatif pas.
const SENSITIVE_PATTERN = new RegExp([
  'tattoos?', 'tattooed', 'tattooing', 'tatoos?',
  'scars?', 'scarred', 'birth[- ]?marks?', 'skin', 'body', 'bodies', 'faces?', 'facial',
  'moles?', 'piercings?', 'pierced', 'freckles?', 'wounds?', 'bruises?', 'bruised',
  'nude', 'naked', 'nudity', 'genitals?'
].map((word) => `\\b${word}\\b`).join('|'), 'i');

function isSensitive(title, description) {
  return SENSITIVE_PATTERN.test(`${title || ''} ${description || ''}`);
}

function iso(ms) {
  return new Date(ms).toISOString();
}

function isoOrNull(value, shiftMs = 0) {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? iso(ms + shiftMs) : null;
}

function freshMeta() {
  return { status: 'error', lastOk: null, lastTry: null, error: null, pendingDrop: null, tipEmail: null };
}

class ListStore {
  constructor({
    programs,
    fetchPage,
    dataDir = null,
    testHost = null,
    now = Date.now,
    random = Math.random,
    log = silentLogger
  }) {
    this.programs = programs;
    this.defs = new Map(programs.map((def) => [def.id, def]));
    this.policies = new Map(programs.map((def) => [def.id, createHostPolicy({ suffixes: def.hostSuffixes, testHost })]));
    this.fetchPage = fetchPage;
    this.dataDir = dataDir;
    this.now = now;
    this.random = random;
    this.log = log;
    this.meta = new Map(programs.map((def) => [def.id, freshMeta()]));
    this.objects = new Map();
    this.generatedAt = iso(now());
    this.persistEnabled = Boolean(dataDir);
    this.persistent = true;
    this.persistBlocked = false;
    this.dirty = false;
    this.timer = null;
    this.refreshing = null;
    this.stopped = false;
    this.failures = 0;
    this.emptyStreak = 0;
    this.abort = new AbortController();
  }

  // ------------------------------------------------------------------ normalisation

  objectId(def, reference) {
    return `${def.id}-${reference.toLowerCase()}`;
  }

  validEmail(def, address) {
    if (!address || !def.emailDomains.length) return null;
    const parts = mailtoParts(`mailto:${address}`);
    if (!parts) return null;
    const domain = parts.address.split('@')[1];
    return def.emailDomains.some((suffix) => domain === suffix || domain.endsWith(`.${suffix}`)) ? parts.address : null;
  }

  // Objet brut (parseur ou fichier) -> objet interne propre, ou null s'il est inutilisable.
  normalizeObject(def, raw, { src = 'main', pos = 0 } = {}) {
    if (!raw || typeof raw !== 'object') return null;
    const policy = this.policies.get(def.id);
    const reference = String(raw.reference ?? '').trim().toUpperCase();
    if (!def.referencePattern.test(reference)) return null;
    const id = this.objectId(def, reference);
    if (!ID_PATTERN.test(id)) return null;
    const imageUrl = String(raw.imageUrl ?? '').trim();
    if (imageUrl.length > 2048 || !policy.allows(imageUrl)) return null;
    const rawPage = String(raw.pageUrl ?? '').trim();
    const pageUrl = rawPage.length <= 2048 && policy.allows(rawPage) ? new URL(rawPage).toString() : def.pageUrl;
    const description = stripTipText(cleanText(raw.description, 1500)).slice(0, 1500);
    let title = cleanText(raw.title, 120);
    if (!title || title.toLowerCase() === description.toLowerCase()) title = `Object ${reference}`;
    const email = this.validEmail(def, raw.tipEmail ?? raw.tip?.email);
    return {
      id,
      program: def.id,
      reference,
      title,
      description,
      pageUrl,
      imageUrl: new URL(imageUrl).toString(),
      tipEmail: email,
      src: src === 'extra' ? 'extra' : 'main',
      pos,
      baseline: Boolean(raw.baseline),
      firstSeen: null,
      lastSeen: null,
      removedAt: null
    };
  }

  // ------------------------------------------------------------------ lecture publique

  stateOf(object, nowMs) {
    if (object.removedAt) return 'removed';
    if (!object.baseline && nowMs - Date.parse(object.firstSeen) < NEW_WINDOW_MS) return 'new';
    return 'active';
  }

  programStatus(def, nowMs) {
    if (def.linkOnly) return 'link-only';
    const meta = this.meta.get(def.id);
    if (meta.status === 'ok' && (!meta.lastOk || nowMs - Date.parse(meta.lastOk) > STALE_AFTER_MS)) return 'stale';
    return meta.status;
  }

  activeObjects(def) {
    return [...this.objects.values()].filter((object) => object.program === def.id && !object.removedAt);
  }

  publicProgram(def, nowMs) {
    const meta = this.meta.get(def.id);
    return {
      id: def.id,
      name: def.name,
      agency: def.agency,
      region: def.region,
      pageUrl: def.pageUrl,
      tip: def.tip(def.pageUrl, meta.tipEmail),
      linkOnly: def.linkOnly,
      status: this.programStatus(def, nowMs),
      lastOk: def.linkOnly ? null : meta.lastOk,
      count: this.activeObjects(def).length
    };
  }

  publicObject(object, nowMs) {
    const def = this.defs.get(object.program);
    const meta = this.meta.get(object.program);
    return {
      id: object.id,
      program: object.program,
      reference: object.reference,
      title: object.title,
      description: object.description,
      pageUrl: object.pageUrl,
      imageUrl: object.imageUrl,
      image: `/api/objects/${object.id}/image`,
      tip: def.tip(object.pageUrl, object.tipEmail || meta.tipEmail),
      firstSeen: object.firstSeen,
      lastSeen: object.lastSeen,
      removedAt: object.removedAt,
      state: this.stateOf(object, nowMs),
      sensitive: isSensitive(object.title, object.description),
      // Europol ne publie pas de titre (seulement la référence) : le nôtre est déduit de la question de police.
      titleGuessed: object.program === 'europol'
    };
  }

  sortedObjects() {
    const order = new Map(this.programs.map((def, index) => [def.id, index]));
    return [...this.objects.values()].sort((a, b) => (
      order.get(a.program) - order.get(b.program)
      || Number(Boolean(a.removedAt)) - Number(Boolean(b.removedAt))
      || a.pos - b.pos
      || Date.parse(b.firstSeen) - Date.parse(a.firstSeen)
      || a.id.localeCompare(b.id)
    ));
  }

  publicPayload() {
    const nowMs = this.now();
    return {
      schema: 1,
      generatedAt: this.generatedAt,
      programs: this.programs.map((def) => this.publicProgram(def, nowMs)),
      objects: this.sortedObjects().map((object) => this.publicObject(object, nowMs))
    };
  }

  statusPayload() {
    const nowMs = this.now();
    const programs = this.programs.map((def) => ({
      id: def.id,
      status: this.programStatus(def, nowMs),
      count: this.activeObjects(def).length,
      lastOk: def.linkOnly ? null : this.meta.get(def.id).lastOk
    }));
    const importable = programs.filter((program) => program.status !== 'link-only');
    return {
      ok: importable.every((program) => program.status === 'ok'),
      generatedAt: this.generatedAt,
      programs
    };
  }

  getObject(id) {
    return this.objects.get(id) || null;
  }

  // ------------------------------------------------------------------ persistance

  serialize() {
    const nowMs = this.now();
    return JSON.stringify({
      schema: 1,
      generatedAt: this.generatedAt,
      programs: this.programs.map((def) => ({ ...this.publicProgram(def, nowMs), ...this.persistedMeta(def) })),
      objects: this.sortedObjects().map((object) => ({
        ...this.publicObject(object, nowMs),
        tipEmail: object.tipEmail,
        src: object.src,
        pos: object.pos,
        baseline: object.baseline
      }))
    });
  }

  persistedMeta(def) {
    const meta = this.meta.get(def.id);
    return { lastTry: meta.lastTry, error: meta.error, pendingDrop: meta.pendingDrop, tipEmail: meta.tipEmail, storedStatus: meta.status };
  }

  // Charge un snapshot (fichier persistant ou seed de test). `shiftMs` décale toutes les dates
  // (seed de test : le snapshot de fixture ne « vieillit » jamais).
  ingest(data, { shiftMs = 0 } = {}) {
    if (!data || typeof data !== 'object' || data.schema !== 1) throw new Error('snapshot_schema');
    const objects = new Map();
    const metas = new Map(this.programs.map((def) => [def.id, freshMeta()]));
    const metaList = Array.isArray(data.programs) ? data.programs : [];
    for (const entry of metaList) {
      const def = this.defs.get(entry?.id);
      if (!def || def.linkOnly) continue;
      const stored = String(entry.storedStatus || entry.status || '');
      metas.set(def.id, {
        status: ['ok', 'stale', 'error'].includes(stored) ? stored : 'error',
        lastOk: isoOrNull(entry.lastOk, shiftMs),
        lastTry: isoOrNull(entry.lastTry, shiftMs),
        error: typeof entry.error === 'string' ? entry.error.slice(0, 60) : null,
        pendingDrop: typeof entry.pendingDrop === 'string' ? entry.pendingDrop.slice(0, 80) : null,
        tipEmail: this.validEmail(def, entry.tipEmail ?? entry.tip?.email)
      });
    }
    const fallbackNow = iso(this.now());
    const generated = isoOrNull(data.generatedAt, shiftMs) || fallbackNow;
    let dropped = 0;
    const rawObjects = Array.isArray(data.objects) ? data.objects.slice(0, 2000) : [];
    rawObjects.forEach((raw, index) => {
      const def = this.defs.get(raw?.program);
      if (!def || def.linkOnly) {
        dropped += 1;
        return;
      }
      const object = this.normalizeObject(def, raw, {
        src: raw.src,
        pos: Number.isFinite(raw.pos) ? raw.pos : index
      });
      if (!object || objects.has(object.id)) {
        dropped += 1;
        return;
      }
      object.firstSeen = isoOrNull(raw.firstSeen, shiftMs) || generated;
      object.lastSeen = isoOrNull(raw.lastSeen, shiftMs) || object.firstSeen;
      object.removedAt = isoOrNull(raw.removedAt, shiftMs);
      if (raw.removedAt && !object.removedAt) object.removedAt = object.lastSeen;
      objects.set(object.id, object);
    });
    // Un programme sans date de réussite mais avec des objets : données anciennes, donc « stale ».
    for (const def of this.programs) {
      const meta = metas.get(def.id);
      const has = [...objects.values()].some((object) => object.program === def.id);
      if (has && meta.status === 'error') meta.status = 'stale';
    }
    this.meta = metas;
    this.objects = objects;
    this.generatedAt = generated;
    this.purgeRemoved(this.now());
    return { objects: objects.size, dropped };
  }

  async load() {
    if (!this.dataDir) return { loaded: false, reason: 'no_data_dir' };
    const file = path.join(this.dataDir, SNAPSHOT_FILE);
    let text;
    try {
      const stat = await fs.stat(file);
      if (stat.size > MAX_SNAPSHOT_BYTES) throw new Error('snapshot_too_large');
      text = await fs.readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return { loaded: false, reason: 'missing' };
      // Fichier présent mais illisible : on ne l'écrasera pas avec une liste vide.
      this.persistBlocked = true;
      this.log.warn('snapshot_unreadable', { code: error.code || error.message });
      return { loaded: false, reason: 'unreadable' };
    }
    try {
      const result = this.ingest(JSON.parse(text));
      this.log.info('snapshot_loaded', result);
      return { loaded: true, ...result };
    } catch (error) {
      // Fichier corrompu : on le met de côté pour ne pas l'écraser sans trace.
      this.log.warn('snapshot_corrupt', { reason: error.message });
      await fs.rename(file, `${file}.corrupt`).catch(() => {});
      return { loaded: false, reason: 'corrupt' };
    }
  }

  // Seed de test : charge un snapshot sans réseau, dates recalées sur « maintenant ».
  async loadSeed(file) {
    const text = await fs.readFile(file, 'utf8');
    const data = JSON.parse(text);
    const generatedMs = Date.parse(data?.generatedAt);
    const shiftMs = Number.isFinite(generatedMs) ? this.now() - generatedMs : 0;
    const result = this.ingest(data, { shiftMs });
    this.persistEnabled = false;
    this.log.info('seed_loaded', result);
    if (result.dropped) this.log.warn('seed_objects_dropped', { dropped: result.dropped });
    return result;
  }

  async save() {
    if (!this.persistEnabled || !this.dirty || this.persistBlocked) return false;
    const file = path.join(this.dataDir, SNAPSHOT_FILE);
    const temp = `${file}.${process.pid}.tmp`;
    try {
      await fs.mkdir(this.dataDir, { recursive: true });
      await fs.writeFile(temp, this.serialize(), { mode: 0o644 });
      await fs.rename(temp, file);
      this.dirty = false;
      this.persistent = true;
      return true;
    } catch (error) {
      if (this.persistent) this.log.warn('snapshot_not_writable', { code: error.code || 'unknown' });
      this.persistent = false;
      await fs.unlink(temp).catch(() => {});
      return false;
    }
  }

  // ------------------------------------------------------------------ rafraîchissement

  purgeRemoved(nowMs) {
    for (const [id, object] of this.objects) {
      if (object.removedAt && nowMs - Date.parse(object.removedAt) > REMOVED_KEEP_MS) {
        this.objects.delete(id);
        this.dirty = true;
      }
    }
  }

  // Lit les pages d'un programme. La première page est obligatoire ; les pages optionnelles ne
  // sont jamais bloquantes et sont rejetées si leur contenu n'est pas strictement conforme.
  async collect(def) {
    const items = [];
    const okSources = new Set();
    const seen = new Set();
    let position = 0;
    for (const page of def.pages) {
      try {
        const html = await this.fetchPage(page.url, def, { signal: this.abort.signal });
        const rawItems = page.parse(html, page.url);
        const normalized = [];
        for (const raw of rawItems) {
          const object = this.normalizeObject(def, { ...raw, pageUrl: raw.pageUrl || page.url }, { src: page.key, pos: 0 });
          if (object) normalized.push(object);
        }
        if (!normalized.length) throw new Error('no_items');
        if (page.optional && normalized.length < rawItems.length * 0.8) throw new Error('page_not_strictly_valid');
        for (const object of normalized) {
          if (seen.has(object.id)) continue;
          seen.add(object.id);
          object.pos = position;
          position += 1;
          items.push(object);
        }
        if (normalized.length < rawItems.length) this.log.warn('items_rejected', { program: def.id, page: page.key, rejected: rawItems.length - normalized.length });
        okSources.add(page.key);
      } catch (error) {
        if (!page.optional) throw error;
        this.log.warn('optional_page_failed', { program: def.id, page: page.key, reason: error.code || error.message });
      }
    }
    return { items, okSources };
  }

  async refreshProgram(def) {
    if (def.linkOnly) return null;
    const meta = this.meta.get(def.id);
    const nowMs = this.now();
    meta.lastTry = iso(nowMs);
    this.dirty = true;
    let collected;
    try {
      collected = await this.collect(def);
    } catch (error) {
      const reason = String(error.code || error.message || 'error').slice(0, 60);
      meta.status = meta.lastOk ? 'stale' : 'error';
      meta.error = reason;
      this.log.warn('refresh_failed', { program: def.id, reason, status: meta.status });
      return { ok: false, reason };
    }
    return this.apply(def, collected, nowMs);
  }

  apply(def, { items, okSources }, nowMs) {
    const meta = this.meta.get(def.id);
    const stamp = iso(nowMs);
    const previous = [...this.objects.values()].filter((object) => object.program === def.id);
    // Première importation d'une page = base de départ (rien n'y est « new »), page par page :
    // une seconde page qui se met à répondre plus tard ne déclenche pas de faux « new ».
    const baselineBySource = new Map([...okSources].map((src) => [src, !previous.some((object) => object.src === src)]));
    const baseline = previous.length === 0;
    const activeBefore = previous.filter((object) => !object.removedAt && okSources.has(object.src));
    const seenIds = new Set(items.map((object) => object.id));
    const survivors = activeBefore.filter((object) => seenIds.has(object.id)).length;

    // Chute brutale (parseur à moitié cassé ?) : on n'enregistre aucune disparition tant que la
    // même liste réduite n'est pas vue deux fois de suite.
    const signature = items.map((object) => object.id).sort().join('|').slice(0, 4000);
    const suspicious = activeBefore.length >= 5 && survivors < activeBefore.length * 0.4;
    const confirmed = suspicious && meta.pendingDrop === signature;
    const holdRemovals = suspicious && !confirmed;

    for (const item of items) {
      const existing = this.objects.get(item.id);
      if (existing) {
        Object.assign(existing, {
          title: item.title,
          description: item.description,
          pageUrl: item.pageUrl,
          imageUrl: item.imageUrl,
          tipEmail: item.tipEmail,
          src: item.src,
          pos: item.pos,
          lastSeen: stamp,
          removedAt: null
        });
      } else {
        this.objects.set(item.id, { ...item, baseline: baselineBySource.get(item.src) === true, firstSeen: stamp, lastSeen: stamp, removedAt: null });
      }
    }
    if (!holdRemovals) {
      for (const object of activeBefore) {
        if (!seenIds.has(object.id)) {
          object.removedAt = stamp;
          object.pos = Number.MAX_SAFE_INTEGER;
        }
      }
      meta.pendingDrop = null;
    } else {
      meta.pendingDrop = signature;
    }
    this.purgeRemoved(nowMs);

    const emails = new Map();
    for (const item of items) if (item.tipEmail) emails.set(item.tipEmail, (emails.get(item.tipEmail) || 0) + 1);
    const topEmail = [...emails.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (topEmail) meta.tipEmail = topEmail;

    if (holdRemovals) {
      meta.status = 'stale';
      meta.error = 'suspicious_drop';
      this.log.warn('refresh_held', { program: def.id, before: activeBefore.length, seen: survivors });
      return { ok: false, reason: 'suspicious_drop' };
    }
    meta.status = 'ok';
    meta.lastOk = stamp;
    meta.error = null;
    this.dirty = true;
    this.log.info('refresh_ok', { program: def.id, count: this.activeObjects(def).length, baseline });
    return { ok: true };
  }

  // Un programme importable sans aucun objet actif : la liste est vide pour les visiteurs.
  hasEmptyProgram() {
    return this.programs.some((def) => !def.linkOnly && this.activeObjects(def).length === 0);
  }

  async refreshAll({ startup = false } = {}) {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      let anyFailure = false;
      try {
        for (const def of this.programs) {
          if (this.stopped) break;
          if (def.linkOnly) continue;
          const meta = this.meta.get(def.id);
          // Au démarrage, ne pas harceler les sites officiels si le serveur redémarre en boucle, mais
          // seulement quand on a déjà des données à servir : une liste vide ne justifie jamais d'attendre.
          if (startup && meta.lastTry && this.now() - Date.parse(meta.lastTry) < STARTUP_MIN_GAP_MS && this.activeObjects(def).length > 0) {
            // Dernière tentative récente mais ratée : on la compte comme un échec pour retenter plus tôt.
            if (meta.status !== 'ok') anyFailure = true;
            continue;
          }
          const result = await this.refreshProgram(def);
          if (result && !result.ok) anyFailure = true;
        }
        this.generatedAt = iso(this.now());
        this.dirty = true;
        this.failures = anyFailure ? this.failures + 1 : 0;
        this.emptyStreak = this.hasEmptyProgram() ? this.emptyStreak + 1 : 0;
        await this.save();
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  nextDelay() {
    const jitter = (this.random() * 2 - 1) * REFRESH_JITTER_MS;
    let delay = REFRESH_EVERY_MS + jitter;
    if (this.failures > 0) delay = Math.min(delay, Math.min(30 * MINUTE * 2 ** (this.failures - 1), REFRESH_EVERY_MS));
    if (this.emptyStreak > 0) {
      // Liste vide : nouvelle tentative rapide (2 min, 4, 8, puis 15 min), avec ±20 % d'aléa.
      const retry = Math.min(EMPTY_RETRY_BASE_MS * 2 ** (this.emptyStreak - 1), EMPTY_RETRY_MAX_MS);
      delay = Math.min(delay, retry * (0.8 + 0.4 * this.random()));
    }
    return Math.max(MINUTE, Math.round(delay));
  }

  start({ refreshOnStart = true } = {}) {
    this.stopped = false;
    const schedule = () => {
      if (this.stopped) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(async () => {
        try {
          await this.refreshAll();
        } catch (error) {
          this.log.error('refresh_crashed', { reason: error.message });
        }
        schedule();
      }, this.nextDelay());
      this.timer.unref?.();
    };
    schedule();
    if (refreshOnStart) {
      // La prochaine échéance dépend du résultat du premier rafraîchissement (échec, liste vide) :
      // on la recalcule dès qu'il est fini, au lieu de garder les 6 h calculées avant de savoir.
      this.refreshAll({ startup: true })
        .catch((error) => this.log.error('refresh_crashed', { reason: error.message }))
        .finally(() => schedule());
    }
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = null;
    this.abort.abort();
    if (this.refreshing) await this.refreshing.catch(() => {});
    await this.save();
  }
}

module.exports = { ListStore, NEW_WINDOW_MS, REMOVED_KEEP_MS, STALE_AFTER_MS, SNAPSHOT_FILE, STARTUP_MIN_GAP_MS, isSensitive };
