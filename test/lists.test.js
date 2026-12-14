'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { ListStore, NEW_WINDOW_MS, REMOVED_KEEP_MS, STARTUP_MIN_GAP_MS, isSensitive } = require('../proxy/lists');
const { PROGRAMS } = require('../proxy/programs');
const { silentLogger } = require('../proxy/log');
const { fixture, tempDir } = require('./helpers');

const DAY = 86_400_000;
const EUROPOL_URL = 'https://www.europol.europa.eu/stopchildabuse';
const DHS_URL = 'https://www.dhs.gov/know2protect/identify2protect';
const DHS_EXTRA_URL = 'https://www.dhs.gov/know2protect/additional-identify2protect-objects';

function europolPage(references, { summary = 'Have you seen this t-shirt?' } = {}) {
  const items = references.map((reference, index) => ({
    title: `TRACE AN OBJECT - ${reference}`,
    alias: `/stopchildabuse/${6000 + index}`,
    summary,
    mainImage: { url: `https://www.europol.europa.eu/cms/images/${reference}.png` }
  }));
  return `<script>window.SERVER_DATA=${JSON.stringify({ NodeLoader: { node: { lists: [{ items }] } } })};</script>`;
}

function dhsPage(references) {
  return references.map((reference) => `<div class="field__item">
    <a href="/sites/default/files/${reference}.jpg" target="_blank"></a><h3>Object ${reference}</h3>
    <p>Do you recognize this? <a class="usa-button" href="mailto:Identify2Protect@hsi.dhs.gov?subject=Object%3A%20${reference}">Submit Tip for Object Number ${reference}</a></p></div>`).join('');
}

function makeStore({ pages, clock, dataDir = null, log = silentLogger } = {}) {
  const state = { now: clock ?? Date.parse('2026-12-14T10:00:00Z') };
  const store = new ListStore({
    programs: PROGRAMS,
    dataDir,
    now: () => state.now,
    random: () => 0.5,
    log,
    fetchPage: async (url) => {
      const page = pages[url];
      if (page instanceof Error) throw page;
      if (page === undefined) throw new Error('unreachable');
      return page;
    }
  });
  return { store, state, pages };
}

const refs = (prefix, from, to) => Array.from({ length: to - from + 1 }, (_, index) => `${prefix}${String(from + index).padStart(8, '0')}`);

test('première importation : base de départ, rien n\'est « new »', async () => {
  const { store } = makeStore({ pages: { [EUROPOL_URL]: europolPage(['C11112025', 'C22222025']), [DHS_URL]: dhsPage(['27-0001']) } });
  await store.refreshAll();
  const payload = store.publicPayload();
  assert.deepEqual(payload.objects.map((object) => [object.id, object.state]), [
    ['europol-c11112025', 'active'], ['europol-c22222025', 'active'], ['dhs-27-0001', 'active']
  ]);
  assert.deepEqual(payload.programs.map((program) => [program.id, program.status, program.count]), [
    ['europol', 'ok', 2], ['dhs', 'ok', 1], ['ecap', 'link-only', 0], ['accce', 'link-only', 0]
  ]);
});

test('états new -> active après 14 jours, removed conservé 90 jours puis purgé, retour en active', async () => {
  const pages = { [EUROPOL_URL]: europolPage(['C11112025', 'C22222025']), [DHS_URL]: dhsPage(['27-0001']) };
  const { store, state } = makeStore({ pages });
  await store.refreshAll();

  // un nouvel objet apparaît : « new »
  state.now += 1 * DAY;
  pages[EUROPOL_URL] = europolPage(['C33333025', 'C11112025', 'C22222025']);
  await store.refreshAll();
  const byId = () => Object.fromEntries(store.publicPayload().objects.map((object) => [object.id, object]));
  assert.equal(byId()['europol-c33333025'].state, 'new');
  assert.equal(byId()['europol-c11112025'].state, 'active');
  assert.equal(byId()['europol-c33333025'].removedAt, null);

  // 14 jours plus tard : « active »
  state.now += NEW_WINDOW_MS - DAY + 1000;
  assert.equal(byId()['europol-c33333025'].state, 'new', 'encore dans la fenêtre');
  state.now += DAY;
  assert.equal(byId()['europol-c33333025'].state, 'active');

  // un objet disparaît : « removed », conservé
  pages[EUROPOL_URL] = europolPage(['C33333025', 'C11112025']);
  await store.refreshAll();
  const removed = byId()['europol-c22222025'];
  assert.equal(removed.state, 'removed');
  assert.equal(removed.removedAt, new Date(state.now).toISOString());
  assert.equal(store.publicPayload().programs[0].count, 2, 'count exclut les objets retirés');
  // les objets retirés passent après les actifs
  assert.deepEqual(store.publicPayload().objects.filter((object) => object.program === 'europol').map((object) => object.state), ['active', 'active', 'removed']);

  // il revient : de nouveau « active », firstSeen inchangé
  const firstSeen = removed.firstSeen;
  state.now += 30 * DAY;
  pages[EUROPOL_URL] = europolPage(['C33333025', 'C11112025', 'C22222025']);
  await store.refreshAll();
  assert.equal(byId()['europol-c22222025'].state, 'active');
  assert.equal(byId()['europol-c22222025'].removedAt, null);
  assert.equal(byId()['europol-c22222025'].firstSeen, firstSeen);

  // retiré puis oublié après 90 jours
  pages[EUROPOL_URL] = europolPage(['C33333025', 'C11112025']);
  await store.refreshAll();
  assert.equal(byId()['europol-c22222025'].state, 'removed');
  state.now += REMOVED_KEEP_MS - DAY;
  await store.refreshAll();
  assert.ok(byId()['europol-c22222025'], 'conservé avant 90 jours');
  state.now += 2 * DAY;
  await store.refreshAll();
  assert.equal(byId()['europol-c22222025'], undefined, 'purgé après 90 jours');
});

test('jamais de liste vide qui écrase une liste non vide', async () => {
  const pages = { [EUROPOL_URL]: europolPage(['C11112025', 'C22222025']), [DHS_URL]: dhsPage(['27-0001']) };
  const { store, state } = makeStore({ pages });
  await store.refreshAll();
  const before = store.publicPayload().objects.map((object) => [object.id, object.state]);

  // 1. page sans aucun objet (parseur cassé)
  state.now += 6 * 3600_000;
  pages[EUROPOL_URL] = '<html>maintenance</html>';
  pages[DHS_URL] = '<html>maintenance</html>';
  await store.refreshAll();
  let payload = store.publicPayload();
  assert.deepEqual(payload.objects.map((object) => [object.id, object.state]), before);
  assert.deepEqual(payload.programs.slice(0, 2).map((program) => [program.status, program.count]), [['stale', 2], ['stale', 1]]);
  assert.ok(payload.programs[0].lastOk, 'lastOk conservé');

  // 2. liste valide mais objets tous invalides (aucune image)
  pages[EUROPOL_URL] = `<script>window.SERVER_DATA=${JSON.stringify({ NodeLoader: { node: { lists: [{ items: [{ title: 'TRACE AN OBJECT - C99999025', summary: 'x' }] }] } } })};</script>`;
  await store.refreshAll();
  payload = store.publicPayload();
  assert.equal(payload.programs[0].status, 'stale');
  assert.equal(payload.objects.filter((object) => object.program === 'europol' && object.state !== 'removed').length, 2);

  // 3. erreur réseau
  pages[EUROPOL_URL] = new Error('network down');
  await store.refreshAll();
  assert.equal(store.publicPayload().programs[0].status, 'stale');

  // 4. retour à la normale
  pages[EUROPOL_URL] = europolPage(['C11112025', 'C22222025']);
  pages[DHS_URL] = dhsPage(['27-0001']);
  await store.refreshAll();
  assert.deepEqual(store.publicPayload().programs.slice(0, 2).map((program) => program.status), ['ok', 'ok']);
});

test('sans donnée ni réseau : statut error et objets vides', async () => {
  const { store } = makeStore({ pages: {} });
  await store.refreshAll();
  const payload = store.publicPayload();
  assert.deepEqual(payload.objects, []);
  assert.deepEqual(payload.programs.map((program) => program.status), ['error', 'error', 'link-only', 'link-only']);
  assert.equal(store.statusPayload().ok, false);
});

test('chute brutale suspecte : aucune disparition tant que la même liste réduite n\'est pas vue deux fois', async () => {
  const pages = { [EUROPOL_URL]: europolPage(refs('C', 1, 10)), [DHS_URL]: dhsPage(['27-0001']) };
  const { store, state } = makeStore({ pages });
  await store.refreshAll();
  state.now += 6 * 3600_000;
  pages[EUROPOL_URL] = europolPage(refs('C', 1, 2));
  await store.refreshAll();
  let program = store.publicPayload().programs[0];
  assert.equal(program.status, 'stale');
  assert.equal(program.count, 10);
  await store.refreshAll();
  program = store.publicPayload().programs[0];
  assert.equal(program.status, 'ok', 'même liste vue deux fois : acceptée');
  assert.equal(program.count, 2);
  assert.equal(store.publicPayload().objects.filter((object) => object.state === 'removed').length, 8);
});

test('Identify2Protect : seconde page best-effort, un échec n\'affecte jamais la première', async () => {
  const pages = { [EUROPOL_URL]: europolPage(['C11112025']), [DHS_URL]: dhsPage(['27-0001', '27-0002']), [DHS_EXTRA_URL]: new Error('503') };
  const { store, state } = makeStore({ pages });
  await store.refreshAll();
  let payload = store.publicPayload();
  assert.deepEqual(payload.objects.filter((object) => object.program === 'dhs').map((object) => object.id), ['dhs-27-0001', 'dhs-27-0002']);
  assert.equal(payload.programs[1].status, 'ok');

  // la seconde page se met à répondre : ses objets s'ajoutent, sans faux « new » (première lecture de cette page)
  state.now += DAY;
  pages[DHS_EXTRA_URL] = fixture('dhs-extra.html');
  await store.refreshAll();
  payload = store.publicPayload();
  const dhs = payload.objects.filter((object) => object.program === 'dhs');
  assert.deepEqual(dhs.map((object) => [object.id, object.state]), [
    ['dhs-27-0001', 'active'], ['dhs-27-0002', 'active'], ['dhs-26-0001', 'active'], ['dhs-26-0002', 'active']
  ]);
  assert.equal(dhs[2].pageUrl, DHS_EXTRA_URL);

  // elle retombe en panne : ses objets ne sont PAS marqués retirés
  state.now += DAY;
  pages[DHS_EXTRA_URL] = new Error('timeout');
  await store.refreshAll();
  assert.deepEqual(store.publicPayload().objects.filter((object) => object.program === 'dhs').map((object) => object.state), ['active', 'active', 'active', 'active']);

  // contenu non conforme (page remplacée) : rejeté en bloc, objets conservés
  pages[DHS_EXTRA_URL] = '<html><body><h1>Page not found</h1></body></html>';
  await store.refreshAll();
  assert.equal(store.publicPayload().objects.filter((object) => object.program === 'dhs' && object.state === 'active').length, 4);

  // elle répond de nouveau mais sans ses anciens objets : retirés (elle est lue avec succès)
  pages[DHS_EXTRA_URL] = fixture('dhs-extra.html').replace(/26-0002/g, '26-0003').replace('Lamp', 'Chair');
  await store.refreshAll();
  const states = Object.fromEntries(store.publicPayload().objects.map((object) => [object.id, object.state]));
  assert.equal(states['dhs-26-0002'], 'removed');
  assert.equal(states['dhs-26-0003'], 'new');
  assert.equal(states['dhs-26-0001'], 'active');
});

test('Identify2Protect : page secondaire douteuse (plus de 20 % de cartes invalides) rejetée', async () => {
  const bad = `${fixture('dhs-extra.html')}<div class="field__item"><a href="https://evil.example.org/x.jpg" target="_blank"></a><h3>Evil</h3><a class="usa-button" href="mailto:a@hsi.dhs.gov?subject=Object%3A%2026-0009">Submit Tip for Object Number 26-0009</a></div>`;
  const pages = { [EUROPOL_URL]: europolPage(['C11112025']), [DHS_URL]: dhsPage(['27-0001']), [DHS_EXTRA_URL]: bad };
  const { store } = makeStore({ pages });
  await store.refreshAll();
  // 2 cartes valides sur 3 = 67 % < 80 %
  assert.deepEqual(store.publicPayload().objects.filter((object) => object.program === 'dhs').map((object) => object.id), ['dhs-27-0001']);
});

test('objets invalides écartés : hôte d\'image non autorisé, image absente, lien de page dangereux', async () => {
  const { store } = makeStore({ pages: { [EUROPOL_URL]: fixture('europol.html'), [DHS_URL]: fixture('dhs.html') } });
  await store.refreshAll();
  const payload = store.publicPayload();
  const ids = payload.objects.map((object) => object.id);
  assert.deepEqual(ids.filter((id) => id.startsWith('europol')), ['europol-c46012025', 'europol-c45012025', 'europol-c18012025', 'europol-c77777777']);
  const fallback = payload.objects.find((object) => object.id === 'europol-c77777777');
  assert.equal(fallback.pageUrl, EUROPOL_URL, 'lien javascript: remplacé par la page du programme');
  for (const object of payload.objects) {
    assert.match(object.pageUrl, /^https:\/\/(www\.)?(europol\.europa\.eu|dhs\.gov)/);
    assert.match(object.imageUrl, /^https:\/\/www\.(europol\.europa\.eu|dhs\.gov)\//);
    assert.equal(object.image, `/api/objects/${object.id}/image`);
  }
});

test('Identify2Protect : tip.phone et tip.email (mailto de la page, domaine dhs.gov uniquement)', async () => {
  const { store } = makeStore({ pages: { [EUROPOL_URL]: europolPage(['C11112025']), [DHS_URL]: fixture('dhs.html') } });
  await store.refreshAll();
  const payload = store.publicPayload();
  const program = payload.programs.find((entry) => entry.id === 'dhs');
  assert.deepEqual(program.tip, { kind: 'email', url: DHS_URL, phone: '1-833-591-KNOW', email: 'identify2protect@hsi.dhs.gov' });
  for (const object of payload.objects.filter((entry) => entry.program === 'dhs')) {
    assert.equal(object.tip.phone, '1-833-591-KNOW');
    assert.equal(object.tip.email, 'identify2protect@hsi.dhs.gov');
  }
  assert.doesNotMatch(JSON.stringify(payload), /evil\.example|attacker/);
  const europol = payload.programs.find((entry) => entry.id === 'europol');
  assert.deepEqual(europol.tip, { kind: 'form', url: EUROPOL_URL, phone: null, email: null });
  assert.equal(payload.objects.find((object) => object.id === 'europol-c11112025').tip.url, 'https://www.europol.europa.eu/stopchildabuse/6000');
});

test('forme exacte du contrat pour les programmes et les objets', async () => {
  const { store } = makeStore({ pages: { [EUROPOL_URL]: europolPage(['C11112025']), [DHS_URL]: dhsPage(['27-0001']) } });
  await store.refreshAll();
  const payload = store.publicPayload();
  assert.deepEqual(Object.keys(payload), ['schema', 'generatedAt', 'programs', 'objects']);
  assert.equal(payload.schema, 1);
  assert.deepEqual(Object.keys(payload.programs[0]), ['id', 'name', 'agency', 'region', 'pageUrl', 'tip', 'linkOnly', 'status', 'lastOk', 'count']);
  assert.deepEqual(Object.keys(payload.objects[0]), ['id', 'program', 'reference', 'title', 'description', 'pageUrl', 'imageUrl', 'image', 'tip', 'firstSeen', 'lastSeen', 'removedAt', 'state', 'sensitive', 'titleGuessed']);
  assert.deepEqual(Object.keys(payload.objects[0].tip), ['kind', 'url', 'phone', 'email']);
  assert.deepEqual(payload.programs.map((program) => [program.id, program.linkOnly]), [['europol', false], ['dhs', false], ['ecap', true], ['accce', true]]);
  for (const linkOnly of payload.programs.filter((program) => program.linkOnly)) {
    assert.equal(linkOnly.status, 'link-only');
    assert.equal(linkOnly.count, 0);
    assert.match(linkOnly.tip.url, /^https:\/\//);
  }
  assert.ok(Number.isFinite(Date.parse(payload.generatedAt)));
  assert.deepEqual(Object.keys(store.statusPayload()), ['ok', 'generatedAt', 'programs']);
  assert.deepEqual(Object.keys(store.statusPayload().programs[0]), ['id', 'status', 'count', 'lastOk']);
});

test('un snapshot « ok » vieux de plus de 24 h est annoncé « stale »', async () => {
  const { store, state } = makeStore({ pages: { [EUROPOL_URL]: europolPage(['C11112025']), [DHS_URL]: dhsPage(['27-0001']) } });
  await store.refreshAll();
  assert.equal(store.publicPayload().programs[0].status, 'ok');
  state.now += 25 * 3600_000;
  assert.equal(store.publicPayload().programs[0].status, 'stale');
  assert.equal(store.statusPayload().ok, false);
});

test('persistance : écriture atomique, rechargement identique, aucune image', async () => {
  const dataDir = await tempDir();
  const pages = { [EUROPOL_URL]: europolPage(['C11112025', 'C22222025']), [DHS_URL]: fixture('dhs.html') };
  const first = makeStore({ pages, dataDir });
  await first.store.refreshAll();
  const files = await fsp.readdir(dataDir);
  assert.deepEqual(files, ['snapshot.json'], 'pas de fichier temporaire restant');
  const raw = await fsp.readFile(path.join(dataDir, 'snapshot.json'), 'utf8');
  assert.doesNotMatch(raw, /data:image|base64/);

  const second = makeStore({ pages: {}, dataDir, clock: first.state.now });
  const loaded = await second.store.load();
  assert.equal(loaded.loaded, true);
  assert.deepEqual(second.store.publicPayload(), first.store.publicPayload());

  // une liste vide ne réécrit pas le snapshot : réseau en panne au redémarrage
  await second.store.refreshAll();
  assert.equal(second.store.publicPayload().programs[0].status, 'stale');
  assert.equal(second.store.publicPayload().objects.length, first.store.publicPayload().objects.length);
  const reloaded = JSON.parse(await fsp.readFile(path.join(dataDir, 'snapshot.json'), 'utf8'));
  assert.equal(reloaded.objects.length, first.store.publicPayload().objects.length);
});

test('DATA_DIR non inscriptible : retombe sur la mémoire sans casser le serveur', async () => {
  const dataDir = await tempDir();
  const blocker = path.join(dataDir, 'not-a-directory');
  await fsp.writeFile(blocker, 'x');
  const messages = [];
  const log = { debug() {}, info() {}, error() {}, warn: (event) => messages.push(event) };
  const { store } = makeStore({ pages: { [EUROPOL_URL]: europolPage(['C11112025']), [DHS_URL]: dhsPage(['27-0001']) }, dataDir: path.join(blocker, 'sub'), log });
  await store.refreshAll();
  await store.refreshAll();
  assert.equal(store.persistent, false);
  assert.equal(store.publicPayload().objects.length, 2);
  assert.deepEqual(messages.filter((event) => event === 'snapshot_not_writable'), ['snapshot_not_writable'], 'un seul avertissement');
});

test('snapshot corrompu : mis de côté, jamais écrasé en silence, serveur utilisable', async () => {
  const dataDir = await tempDir();
  await fsp.writeFile(path.join(dataDir, 'snapshot.json'), '{"schema":1,"objects":[');
  const { store } = makeStore({ pages: {}, dataDir });
  const result = await store.load();
  assert.deepEqual(result, { loaded: false, reason: 'corrupt' });
  assert.deepEqual((await fsp.readdir(dataDir)).sort(), ['snapshot.json.corrupt']);
  assert.deepEqual(store.publicPayload().objects, []);

  await fsp.writeFile(path.join(dataDir, 'snapshot.json'), JSON.stringify({ schema: 99 }));
  assert.equal((await makeStore({ pages: {}, dataDir }).store.load()).reason, 'corrupt');
});

test('snapshot illisible (pas absent) : jamais écrasé par une liste vide', async () => {
  const dataDir = await tempDir();
  const good = JSON.stringify({ schema: 1, generatedAt: '2026-12-14T00:00:00.000Z', programs: [], objects: [] });
  // un dossier à la place du fichier : stat() réussit, readFile() échoue (EISDIR) => « illisible »
  await fsp.mkdir(path.join(dataDir, 'snapshot.json'));
  const { store } = makeStore({ pages: {}, dataDir });
  assert.equal((await store.load()).reason, 'unreadable');
  await store.refreshAll();
  assert.equal(store.persistBlocked, true);
  assert.equal((await fsp.stat(path.join(dataDir, 'snapshot.json'))).isDirectory(), true, 'rien n\'a été écrit à sa place');
  assert.ok(good);
});

test('un snapshot trafiqué ne peut pas injecter d\'hôte, de schéma ni de HTML', async () => {
  const dataDir = await tempDir();
  const forged = {
    schema: 1,
    generatedAt: '2026-12-14T00:00:00.000Z',
    programs: [{ id: 'europol', status: 'ok', lastOk: '2026-12-14T00:00:00.000Z' }],
    objects: [
      { program: 'europol', reference: 'C11112025', title: '<img src=x onerror=alert(1)>Tiles', description: '<script>x()</script>ok', pageUrl: 'javascript:alert(1)', imageUrl: 'https://www.europol.europa.eu/a.png', firstSeen: '2026-12-01T00:00:00Z' },
      { program: 'europol', reference: 'C22222025', title: 'Evil', imageUrl: 'https://evil.example.org/a.png' },
      { program: 'europol', reference: 'C33333025', title: 'Plain http', imageUrl: 'http://www.europol.europa.eu/a.png' },
      { program: 'ecap', reference: 'X1234', title: 'linkOnly never has objects', imageUrl: 'https://www.fbi.gov/a.png' },
      { program: 'nope', reference: 'C44444025', imageUrl: 'https://www.europol.europa.eu/a.png' }
    ]
  };
  await fsp.writeFile(path.join(dataDir, 'snapshot.json'), JSON.stringify(forged));
  const { store } = makeStore({ pages: {}, dataDir });
  await store.load();
  const objects = store.publicPayload().objects;
  assert.deepEqual(objects.map((object) => object.id), ['europol-c11112025']);
  assert.equal(objects[0].title, 'Tiles');
  assert.equal(objects[0].description, 'ok');
  assert.doesNotMatch(JSON.stringify(objects), /<|>|javascript:/);
});

test('graine de test : dates décalées sur « maintenant », états new et removed stables', async () => {
  const dir = await tempDir();
  const hundredDaysAgo = Date.now() - 100 * DAY;
  const at = (days) => new Date(hundredDaysAgo + days * DAY).toISOString();
  const seed = {
    schema: 1,
    generatedAt: at(0),
    programs: [{ id: 'europol', status: 'ok', lastOk: at(0), count: 3 }],
    objects: [
      { program: 'europol', reference: 'C11112025', title: 'Tiles', description: 'd', pageUrl: EUROPOL_URL, imageUrl: 'https://www.europol.europa.eu/a.png', firstSeen: at(-40), lastSeen: at(0), removedAt: null },
      { program: 'europol', reference: 'C22222025', title: 'Logo', description: 'd', pageUrl: EUROPOL_URL, imageUrl: 'https://www.europol.europa.eu/b.png', firstSeen: at(-2), lastSeen: at(0), removedAt: null },
      { program: 'europol', reference: 'C33333025', title: 'Shirt', description: 'd', pageUrl: EUROPOL_URL, imageUrl: 'https://www.europol.europa.eu/c.png', firstSeen: at(-40), lastSeen: at(-5), removedAt: at(-5) }
    ]
  };
  const file = path.join(dir, 'seed.json');
  await fsp.writeFile(file, JSON.stringify(seed));
  const { store } = makeStore({ pages: {}, clock: Date.now(), dataDir: dir });
  await store.loadSeed(file);
  const payload = store.publicPayload();
  assert.deepEqual(payload.objects.map((object) => [object.id, object.state]), [
    ['europol-c11112025', 'active'], ['europol-c22222025', 'new'], ['europol-c33333025', 'removed']
  ]);
  assert.ok(Math.abs(Date.parse(payload.generatedAt) - Date.now()) < 5000);
  assert.equal(payload.programs[0].status, 'ok');
  // une graine n'est jamais réécrite dans DATA_DIR
  await store.refreshAll().catch(() => {});
  assert.deepEqual(await fsp.readdir(dir), ['seed.json']);
});

test('planification : toutes les 6 h ± 20 min, plus tôt après un échec, démarrage sans harcèlement', async () => {
  const { store, state } = makeStore({ pages: { [EUROPOL_URL]: europolPage(['C11112025']), [DHS_URL]: dhsPage(['27-0001']) } });
  const sixHours = 6 * 3600_000;
  store.random = () => 0.5;
  assert.equal(store.nextDelay(), sixHours);
  store.random = () => 0;
  assert.equal(store.nextDelay(), sixHours - 20 * 60_000);
  store.random = () => 1;
  assert.equal(store.nextDelay(), sixHours + 20 * 60_000);
  store.random = () => 0.5;
  store.failures = 1;
  assert.equal(store.nextDelay(), 30 * 60_000);
  store.failures = 2;
  assert.equal(store.nextDelay(), 60 * 60_000);
  store.failures = 20;
  assert.equal(store.nextDelay(), sixHours);

  // redémarrage en boucle : dernière tentative < 10 min => on ne retape pas les sites officiels
  let calls = 0;
  const counting = new ListStore({
    programs: PROGRAMS, now: () => state.now, log: silentLogger,
    fetchPage: async (url) => { calls += 1; return url === EUROPOL_URL ? europolPage(['C11112025']) : dhsPage(['27-0001']); }
  });
  await counting.refreshAll({ startup: true });
  const firstRun = calls;
  assert.ok(firstRun >= 2);
  state.now += 5 * 60_000;
  await counting.refreshAll({ startup: true });
  assert.equal(calls, firstRun);
  state.now += 6 * 60_000;
  await counting.refreshAll({ startup: true });
  assert.ok(calls > firstRun);
});

test('refreshAll partagé et arrêt propre', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const store = new ListStore({
    programs: PROGRAMS, log: silentLogger,
    fetchPage: async (url) => { calls += 1; await gate; return url === EUROPOL_URL ? europolPage(['C11112025']) : dhsPage(['27-0001']); }
  });
  const a = store.refreshAll();
  const b = store.refreshAll();
  release();
  await Promise.all([a, b]);
  assert.equal(calls, 3, 'un seul rafraîchissement à la fois : Europol + 2 pages DHS, pas plus');
  store.start({ refreshOnStart: false });
  assert.ok(store.timer, 'minuterie armée');
  await store.stop();
  assert.equal(store.timer, null);
});

test('objet sensible : titre ou description évoquant une partie du corps ou une marque sur une personne', () => {
  for (const [title, description] of [
    ['Tattoo and/or Room', 'Do you recognize this tattoo or can you make out what it is?'],
    ['Tattoos', ''], ['Object 1', 'A scar on a forearm'], ['Object 2', 'a BIRTHMARK near the shoulder'], ['Object 3', 'a birth mark'],
    ['Object 4', 'visible skin'], ['Object 5', 'Is this a mole?'], ['Object 6', 'a navel piercing'], ['Object 7', 'a body part'],
    ['Object 8', 'a person\'s face'], ['Object 9', 'freckles and bruises'], ['Tattooed arm', '']
  ]) assert.equal(isSensitive(title, description), true, `${title} / ${description}`);
  for (const [title, description] of [
    ['Apartment Complex', 'Do you recognize this apartment complex?'], ['Bathroom Tiles', 'tile design of a bathtub seen in Japan in 2010'],
    ['T-shirt', 'Have you seen this t-shirt?'], ['Monkey Ball', 'It was seen in Hawai\'i'], ['Scarf', 'a red scarf'], ['Molecule poster', 'a poster'],
    ['Room', 'A room with a bed and a blanket'], ['Object 11-0001', '']
  ]) assert.equal(isSensitive(title, description), false, `${title} / ${description}`);
  assert.equal(isSensitive(null, undefined), false);
});

test('sensible : chaque objet de /api/objects porte `sensitive` (booléen) ; le DHS « Tattoo and/or Room » est sensible', async () => {
  const page = `<div class="field__item"><a href="/t.jpg" target="_blank"></a><h3>Tattoo and/or Room<br>(Object Number 25-0010)</h3>
    <p>Do you recognize this tattoo or can you make out what it is? <a class="usa-button" href="mailto:Identify2Protect@hsi.dhs.gov?subject=Object%3A%2025-0010">Submit Tip for Object Number 25-0010</a></p></div>
    <div class="field__item"><a href="/b.jpg" target="_blank"></a><h3>Bathroom Painting<br>(Object Number 25-0007)</h3>
    <p>Do you recognize this painting? <a class="usa-button" href="mailto:Identify2Protect@hsi.dhs.gov?subject=Object%3A%2025-0007">Submit Tip for Object Number 25-0007</a></p></div>`;
  const { store } = makeStore({ pages: { [EUROPOL_URL]: europolPage(['C11112025'], { summary: 'Have you seen this scar?' }), [DHS_URL]: page } });
  await store.refreshAll();
  const flags = Object.fromEntries(store.publicPayload().objects.map((object) => [object.id, object.sensitive]));
  assert.deepEqual(flags, { 'europol-c11112025': true, 'dhs-25-0010': true, 'dhs-25-0007': false });
  // le drapeau survit à la persistance (il est recalculé, jamais lu depuis un fichier)
  const reloaded = makeStore({ pages: {} }).store;
  reloaded.ingest(JSON.parse(store.serialize()));
  assert.deepEqual(Object.fromEntries(reloaded.publicPayload().objects.map((object) => [object.id, object.sensitive])), flags);
  const forged = JSON.parse(store.serialize());
  forged.objects.forEach((object) => { object.sensitive = false; });
  reloaded.ingest(forged);
  assert.equal(reloaded.publicPayload().objects.find((object) => object.id === 'dhs-25-0010').sensitive, true, 'un fichier trafiqué ne peut pas retirer le drapeau');
});

test('page piégée : refusée, statut « stale » ou « error », anciennes données conservées, jamais de gel', async () => {
  const trap = '<div class="field__item"><a class="usa-button" href="mailto:a@dhs.gov">x'.repeat(60_000);
  const { store, pages } = makeStore({ pages: { [EUROPOL_URL]: europolPage(['C11112025']), [DHS_URL]: dhsPage(['27-0001']) } });
  const started = Date.now();
  pages[DHS_URL] = trap;
  await store.refreshAll();
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
  const dhs = store.publicPayload().programs.find((program) => program.id === 'dhs');
  assert.equal(dhs.status, 'error');
  assert.equal(store.meta.get('dhs').error, 'page_not_strictly_valid');
  pages[DHS_URL] = dhsPage(['27-0001']);
  await store.refreshAll();
  assert.equal(store.publicPayload().programs.find((program) => program.id === 'dhs').status, 'ok');
  pages[DHS_URL] = trap;
  await store.refreshAll();
  const stale = store.publicPayload();
  assert.equal(stale.programs.find((program) => program.id === 'dhs').status, 'stale');
  assert.deepEqual(stale.objects.filter((object) => object.program === 'dhs').map((object) => object.id), ['dhs-27-0001'], 'données conservées');
});

test('redémarrage < 10 min après un premier échec : liste vide => on retente tout de suite (pas 6 h plus tard)', async () => {
  const dir = await tempDir();
  const pages = { [EUROPOL_URL]: new Error('blocked'), [DHS_URL]: new Error('blocked') };
  const first = makeStore({ pages, dataDir: dir });
  await first.store.refreshAll({ startup: true });
  assert.equal(first.store.publicPayload().objects.length, 0);
  assert.equal(first.store.publicPayload().programs[0].status, 'error');
  assert.ok(first.store.meta.get('europol').lastTry, 'la tentative est enregistrée');

  // l'opérateur corrige et redémarre 20 secondes plus tard : le snapshot dit « dernière tentative il y a 20 s »
  const calls = [];
  const second = makeStore({ pages: {}, dataDir: dir, clock: first.state.now + 20_000 });
  second.store.fetchPage = async (url) => {
    calls.push(url);
    return url === EUROPOL_URL ? europolPage(['C11112025']) : dhsPage(['27-0001']);
  };
  await second.store.load();
  assert.equal(second.store.publicPayload().objects.length, 0);
  await second.store.refreshAll({ startup: true });
  assert.ok(calls.includes(EUROPOL_URL) && calls.includes(DHS_URL), 'les deux programmes vides sont retentés malgré la garde de 10 min');
  assert.deepEqual(second.store.publicPayload().objects.map((object) => object.id).sort(), ['dhs-27-0001', 'europol-c11112025']);
});

test('redémarrage < 10 min : la garde anti-harcèlement ne protège que les programmes qui ont des données', async () => {
  const dir = await tempDir();
  const first = makeStore({ pages: { [EUROPOL_URL]: europolPage(['C11112025']), [DHS_URL]: new Error('down') }, dataDir: dir });
  await first.store.refreshAll();
  assert.equal(first.store.publicPayload().programs[1].status, 'error');

  const calls = [];
  const second = makeStore({ pages: {}, dataDir: dir, clock: first.state.now + 60_000 });
  second.store.fetchPage = async (url) => {
    calls.push(url);
    return url === EUROPOL_URL ? europolPage(['C11112025']) : dhsPage(['27-0001']);
  };
  await second.store.load();
  await second.store.refreshAll({ startup: true });
  assert.ok(!calls.includes(EUROPOL_URL));
  assert.ok(calls.includes(DHS_URL));
  assert.ok(STARTUP_MIN_GAP_MS >= 10 * 60_000);
});

test('planification : tant qu\'une liste est vide, nouvelle tentative rapide avec un backoff court (2, 4, 8, puis 15 min)', async () => {
  const { store, state, pages } = makeStore({ pages: { [EUROPOL_URL]: new Error('down'), [DHS_URL]: new Error('down') } });
  store.random = () => 0.5;
  const delays = [];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await store.refreshAll();
    state.now += 60_000;
    delays.push(store.nextDelay());
  }
  assert.deepEqual(delays.slice(0, 5), [2, 4, 8, 15, 15].map((minutes) => minutes * 60_000));
  assert.ok(delays.every((delay) => delay <= 15 * 60_000 * 1.2));

  // dès que les listes sont remplies : retour au rythme normal (6 h)
  pages[EUROPOL_URL] = europolPage(['C11112025']);
  pages[DHS_URL] = dhsPage(['27-0001']);
  await store.refreshAll();
  assert.equal(store.nextDelay(), 6 * 3600_000);
});

test('start() : l\'échéance suivante est recalculée une fois le premier rafraîchissement fini (échec => court, pas 6 h)', async () => {
  const { store } = makeStore({ pages: { [EUROPOL_URL]: new Error('down'), [DHS_URL]: new Error('down') } });
  store.random = () => 0.5;
  const delays = [];
  const real = store.nextDelay.bind(store);
  store.nextDelay = () => {
    delays.push(real());
    return 3_600_000;
  };
  store.start();
  while (store.refreshing) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 20));
  await store.stop();
  assert.equal(delays[0], 6 * 3600_000, 'première échéance, armée avant de savoir');
  assert.ok(delays.length >= 2, 'recalculée après le premier rafraîchissement');
  assert.ok(delays.at(-1) <= 15 * 60_000, `${delays.at(-1)} ms`);
});

test('titleGuessed : vrai pour Europol (titre déduit), faux pour DHS', async () => {
  const { store } = makeStore({ pages: { [EUROPOL_URL]: europolPage(['C11112025']), [DHS_URL]: dhsPage(['27-0001']) } });
  await store.refreshAll();
  const { objects } = store.publicPayload();
  assert.ok(objects.some((object) => object.program === 'europol') && objects.some((object) => object.program === 'dhs'));
  for (const object of objects) assert.equal(object.titleGuessed, object.program === 'europol');
});
