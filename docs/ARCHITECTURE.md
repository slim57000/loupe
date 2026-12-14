# Loupe 2 — architecture et contrat serveur ↔ interface

## Principes (non négociables)

1. **Coût fixe zéro** : aucune API payante, aucune clé, aucun quota partagé. Le coût ne dépend pas du nombre de bénévoles.
2. **Zéro friction technique** : une personne de 71 ans, sur téléphone, sans compte ni installation, doit pouvoir s'en servir. Anglais par défaut (détection du navigateur), très gros texte, une question par écran, aucun jargon (pas de « OCR », « URL », « JSON », « score »).
3. **Qualité des pistes avant le volume** : pas de score chiffré, « rien trouvé » est une réponse valable, un signalement n'est préparé qu'avec deux sources indépendantes montrant le même objet.
4. **Garde-fous** : aucun traitement de personnes (pas de visages, pas de recherche de comptes ou de pseudos), aucune image stockée côté serveur, aucun contournement de protection. ECAP (FBI) et ACCCE : simples liens vers la page officielle.
5. **Le travail se fait dans le navigateur du bénévole** : OCR, zoom, recadrage, journal de pistes, tout est local. Les moteurs (Lens, Yandex, Bing, TinEye) s'ouvrent depuis son navigateur.

## Serveur (proxy/, Express, Node ≥ 22)

Rôle : servir `public/`, publier la liste officielle des objets (métadonnées), relayer les images officielles, une recherche de marque gratuite (utilisée par l'interface) et une recherche de code-barres gratuite (route disponible et testée, **non appelée par l'interface actuelle**). Rien d'autre.

### Programmes (identifiants stables)

| id | nom | agence | mode |
|---|---|---|---|
| `europol` | Trace an Object | Europol | importé (parseur existant `parseTraceObject`) |
| `dhs` | Identify2Protect | DHS / HSI (United States) | importé (parseur existant `parseIdentify2Protect`) |
| `ecap` | Endangered Child Alert Program | FBI / NCMEC | `linkOnly` (lien vers tips.fbi.gov et la page officielle) |
| `accce` | Trace an Object (Australia) | ACCCE / AFP | `linkOnly` |

### `GET /api/objects`

Réponse JSON (`Cache-Control: public, max-age=300`, `ETag`), schéma exact :

```json
{
  "schema": 1,
  "generatedAt": "2026-12-14T10:00:00.000Z",
  "programs": [
    {
      "id": "europol",
      "name": "Trace an Object",
      "agency": "Europol",
      "region": "EU",
      "pageUrl": "https://www.europol.europa.eu/stopchildabuse",
      "tip": { "kind": "form", "url": "https://www.europol.europa.eu/stopchildabuse", "phone": null, "email": null },
      "linkOnly": false,
      "status": "ok",
      "lastOk": "2026-12-14T09:59:00.000Z",
      "count": 10
    }
  ],
  "objects": [
    {
      "id": "europol-c46012025",
      "program": "europol",
      "reference": "C46012025",
      "title": "Tiles",
      "description": "Can you provide more details about these tiles?",
      "pageUrl": "https://www.europol.europa.eu/stopchildabuse/6444",
      "imageUrl": "https://www.europol.europa.eu/cms/…/C46012025.png",
      "image": "/api/objects/europol-c46012025/image",
      "tip": { "kind": "form", "url": "https://www.europol.europa.eu/stopchildabuse/6444", "phone": null, "email": null },
      "firstSeen": "2026-12-01T00:00:00.000Z",
      "lastSeen": "2026-12-14T09:59:00.000Z",
      "removedAt": null,
      "state": "new",
      "sensitive": false
    }
  ]
}
```

- `status` du programme : `ok` | `stale` (dernier rafraîchissement raté, données conservées) | `error` (jamais obtenu) | `link-only`.
- `state` de l'objet : `new` (vu pour la première fois il y a moins de 14 jours), `active`, `removed` (n'apparaît plus : « probablement résolu ou retiré », conservé 90 jours).
- `imageUrl` = URL publique officielle (sert aux moteurs de recherche par adresse) ; `image` = chemin relais same-origin (sert à l'affichage et au recadrage sans erreur CORS).
- `title` est le titre propre (« Apartment Complex »), jamais la description ; `description` ne contient ni `&nbsp;`, ni entités HTML, ni « Submit Tip… ».
- Programme DHS : `tip.phone = "1-833-591-KNOW"` et `tip.email` = adresse mailto lue sur la page si présente.
- `sensitive`, `count`, `firstSeen`, `warnings`, `incomplete`, `reason`, codes HTTP et limites : voir « Mises à jour phase 2 » plus bas, qui fait foi en cas de divergence.

### `GET /api/objects/:id/image`

Relais en flux (aucune écriture disque) de l'image officielle de l'objet `:id`. L'adresse source vient **uniquement** du snapshot (jamais d'un paramètre utilisateur : pas de SSRF), hôtes autorisés `europol.europa.eu`, `dhs.gov` (+ sous-domaines), HTTPS seulement, 10 Mo max, type `image/*` obligatoire, `Cache-Control: public, max-age=3600`. `ETag` (faible) calculé d'après les validateurs que l'**amont** annonce (son `ETag`, `Last-Modified`, `Content-Length`) avec l'adresse : jamais d'après l'adresse seule. Un `If-None-Match` qui correspond n'obtient `304` qu'après une revérification des en-têtes amont (corps annulé, rien n'est téléchargé) ; sans aucun validateur amont, pas d'`ETag` et jamais de `304`. Deux départs vers le même hôte amont sont espacés d'au moins 200 ms.

### `GET /api/brand?q=<marque>`

`{ "query": "...", "matches": [ { "label": "...", "wikidataId": "Q…", "description": "...", "originCountries": ["Germany"], "source": "wikidata" } ], "openFacts": { "countriesSold": ["france","germany"], "stores": ["..."], "manufacturingPlaces": ["..."], "productCount": 12, "source": "openfoodfacts" } }` — Wikidata (vérifie que l'entité est bien une marque ou une entreprise) + Open Food Facts. Résultats mis en cache, quota amont respecté (file d'attente, jamais plus de 1 requête/seconde par hôte, recherche Open Food Facts limitée à 8 par minute). Le pays d'origine n'est **pas** le pays de vente : l'interface le dit. `openFacts` vaut `null` quand Open Food Facts n'a pas pu répondre (voir `warnings`).

### `GET /api/barcode/:code`

_Route disponible et testée, mais l'interface actuelle (`public/`) ne l'appelle pas : elle ne fait partie d'aucun écran._ Valide la somme de contrôle GTIN (EAN-8/UPC-A/EAN-13), interroge Open Food/Products/Beauty Facts (une seule base par appel selon le résultat), met en cache. Réponse `{ "code": "...", "valid": true, "found": true, "product": { "name": "...", "brands": "...", "countries": [...], "stores": [...], "url": "..." } }`.

### Santé

`GET /healthz` → `200 {"ok":true}` (jamais limité ; c'est la sonde du conteneur, `proxy/healthcheck.js`, écrite en Node) ; `GET /api/status` → `{ ok, generatedAt, programs:[{id,status,count,lastOk}] }`.

### Rafraîchissement et fiabilité

- Rafraîchit au démarrage puis toutes les 6 h (± 20 min d'aléa), un programme à la fois, timeouts courts, taille de réponse plafonnée (lecture en flux, décompression plafonnée). Détail des reprises après échec ou liste vide : voir « Mises à jour phase 2 ».
- Persiste uniquement des **métadonnées** dans `DATA_DIR/snapshot.json` (défaut `./data`, retombe sur la mémoire si non inscriptible). Aucune image.
- Ne remplace **jamais** une liste non vide par une liste vide (parseur cassé ⇒ `status: "stale"`, anciennes données conservées).
- Sans snapshot et sans réseau amont : `/api/objects` répond quand même avec `objects: []` et `status: "error"`.
- Environnement de test (`NODE_ENV=test` uniquement) : `LOUPE_SEED_SNAPSHOT=<chemin>` charge un snapshot sans réseau et `LOUPE_TEST_IMAGE_HOST=<host:port>` ajoute un hôte d'image autorisé. Ces variables sont ignorées en production.

### Sécurité / coût

- Limiteur de débit **avant** tout analyseur de corps ; ce serveur n'a plus de route POST ; `express.json` supprimé ou limité à 16 ko.
- Plafond de concurrence sur les relais d'images et appels amont ; timeouts partout ; `Retry-After` sur 429.
- CSP stricte : `default-src 'self'`; `img-src 'self' data: blob:`; `script-src 'self' 'wasm-unsafe-eval'`; `worker-src 'self' blob:`; `connect-src 'self'`; `style-src 'self'`; `frame-ancestors 'none'`.
- Plus aucune route payante ni exposant une clé : suppression de Vision, SerpAPI, Google CSE, eBay, Best Buy, UPCitemdb, `manual/inspect`, tatouages, import ECAP, cible Vercel (`api/`, `vercel.json`).

### OCR local (Tesseract.js, servi par le serveur, sans CDN)

Dépendances npm `tesseract.js` (v5), `tesseract.js-core`, `@tesseract.js-data/eng`, servies en statique :

- `/vendor/tesseract/` → `node_modules/tesseract.js/dist/` (`tesseract.min.js`, `worker.min.js`)
- `/vendor/tesseract-core/` → `node_modules/tesseract.js-core/`
- `/vendor/tesseract-lang/` → dossier des données de langue anglaise (`eng.traineddata.gz`)

Utilisation côté interface : `Tesseract.createWorker('eng', 1, { workerPath: '/vendor/tesseract/worker.min.js', corePath: '/vendor/tesseract-core/', langPath: '/vendor/tesseract-lang', gzip: true })`, chargé **à la demande** seulement.

## Interface (public/, JavaScript natif en modules ES, sans build)

- `index.html`, `style.css`, `js/main.js`, modules dans `js/` ; logique pure (sans DOM) dans `js/lib/*.js`, testable par `node --test`.
- Langues : catalogues `public/i18n/<code>.json` (`en` obligatoire et complet ; `fr`, `es` complets ; `de`, `nl`, `it`, `pl` ensuite) ; clé absente ⇒ repli sur `en`.
- Stockage local : `localStorage` clé `loupe.v2`, schéma versionné + migrations, sauvegarde automatique, export/import d'un fichier. Aucune image n'est conservée.
- Parcours : Accueil → Liste d'objets → Fiche objet guidée (que voyez-vous ? → chercher → noter une piste → prêt ?) → Signalement à copier.
- Échelle de preuve d'une piste : `exact` (« le même objet est visible »), `brand` (« même marque ou fabricant seulement »), `similar` (« ressemble, rien de plus »), `unsure`. « Prêt à signaler » ⇔ au moins deux pistes `exact` sur deux sites différents (un même commerçant sur plusieurs pays, p. ex. amazon.com et amazon.co.uk, ou plusieurs sous-domaines d'un même site, compte pour une seule source) ; sinon l'interface propose les prochaines idées. Terminer une fiche par « rien trouvé » est valide.
- Accessibilité : texte ≥ 18 px, cibles ≥ 48 px, contraste AA, navigation clavier, `prefers-color-scheme` et `prefers-reduced-motion`, libellés explicites, `aria-live`.
- Bien-être : message d'accueil, rappel de pause après 30 minutes, bouton « Arrêter » toujours visible dans la fiche.
- Garde-fou (`public/js/lib/urlguard.js`, liste jamais exhaustive) : refus d'une piste qui est un profil personnel, une page de résultats de recherche ou de boutique, un fichier image direct ou un CDN d'images, un raccourcisseur/redirecteur, une copie archivée ou un miroir ; plusieurs adresses collées ensemble sont refusées, jamais fusionnées. Même site = même libellé de domaine après alias (fb.com = facebook, youtu.be = youtube, amazon.* = amazon…) ; avertissement « n'écrivez aucun nom de personne » sur les champs libres.

## Mises à jour phase 2 (corrections après relecture indépendante)

Cette section **complète et corrige** le reste du document. L'interface (`public/`) la lit ; en cas de divergence, c'est elle qui fait foi.

### 1. Objets « sensibles » : aucune recherche par image

Chaque objet de `/api/objects` porte `sensitive: boolean` (dernier champ de l'objet). Il vaut `true` quand le **titre ou la description** évoque une partie du corps ou une marque sur une personne : mots entiers, sans tenir compte de la casse, parmi `tattoo(s|ed|ing)`, `scar(s|red)`, `birthmark`/`birth mark`, `skin`, `body`, `face(s)`/`facial`, `mole(s)`, `piercing(s)`/`pierced`, `freckle(s)`, `wound(s)`, `bruise(s)`/`bruised`, `nude`/`naked`/`nudity`, `genital(s)`. La liste est volontairement prudente (un faux positif coûte un outil, un faux négatif touche une personne) ; elle est calculée à chaque lecture par le serveur (jamais lue depuis le snapshot) et définie à un seul endroit (`proxy/lists.js`, `SENSITIVE_PATTERN`). Exemple : le DHS 25-0010 « Tattoo and/or Room » est `sensitive: true`.

Chaque objet porte aussi `titleGuessed: boolean` : `true` quand le titre n'est pas publié par le programme mais déduit du texte (tous les objets Europol). L'interface n'affiche alors pas ce titre comme s'il était officiel (référence + description officielle à la place).

Règle pour l'interface : pour un objet `sensitive: true`, **aucune** recherche par image (Lens, Bing, Yandex, TinEye, recadrage envoyé à un moteur) n'est proposée. Le relais d'image `/api/objects/:id/image` reste disponible (affichage, lecture locale). Le lien vers le signalement officiel reste proposé.

### 2. Textes d'agence et de pays en anglais

Tout texte d'agence, de programme ou de pays renvoyé par l'API est en **anglais** : `DHS / HSI (United States)`, `Trace an Object (Australia)`, et les pays de Wikidata (`originCountries`, demandés en `en`) ; Open Food Facts renvoie des étiquettes de pays en minuscules et en anglais (`france`, `united-kingdom`). L'interface les traduit si elle le souhaite, par une table identifiant → libellé, jamais en les réécrivant ; le message préparé pour l'agence est toujours en anglais. Un test refuse tout accent ou mot français dans les champs de `programs`.

### 3. Sémantique des champs

- `programs[].count` : nombre d'objets **non retirés** (`removedAt: null`) du programme. Toujours `0` pour un programme `linkOnly`. Le même nombre est repris dans `/api/status`.
- `objects[].firstSeen` : date à laquelle **Loupe** a vu l'objet pour la première fois (ce n'est pas la date de publication officielle, que Loupe ne connaît pas). `lastSeen` : dernier rafraîchissement où il figurait sur la page.
- **Base de référence** : le premier import d'une page (par programme et par page source) fixe l'état de départ. Ses objets reçoivent `firstSeen` = date de cet import mais ne sont **jamais** `new`. Un objet est `new` uniquement s'il apparaît lors d'un rafraîchissement ultérieur, pendant 14 jours. Une seconde page qui se met à répondre plus tard a sa propre base de référence (pas de faux `new`).
- `state` : `new` | `active` | `removed`. Un objet retiré garde `removedAt`, reste servi 90 jours (image comprise) puis disparaît ; il redevient `active` (et `removedAt: null`) s'il reparaît.
- `tip.kind` : `form` (Europol, ACCCE, ECAP : utiliser `tip.url`), `phone` (DHS sans adresse lue), `email` (DHS avec adresse lue : `tip.email` et `tip.phone` sont tous deux renseignés). `tip.email` est une adresse **nue, en minuscules**, sans `mailto:` ni paramètres, et seulement d'un domaine `dhs.gov` ou sous-domaine ; sinon `null`. `tip.phone` : texte affichable (`1-833-591-KNOW`, `1-800-CALL-FBI`) à transformer en lien `tel:` côté interface.
- **mailto DHS** : le serveur lit et valide l'adresse correctement (test « Identify2Protect : tip.phone et tip.email »). L'interface doit fabriquer le lien `mailto:` **au moment du clic** (ou à chaque changement du texte), avec `encodeURIComponent` pour le sujet et le corps, et prévenir si le corps dépasse la limite des clients de messagerie (environ 1 500 caractères), plutôt que de couper en silence.
- `status` d'un programme : `ok` | `stale` | `error` | `link-only` (inchangé). `lastOk` : dernier rafraîchissement réussi, `null` si jamais.
- `generatedAt` : dernier rafraîchissement terminé (réussi ou non).

### 4. Champs facultatifs des recherches (marque, code-barres)

- `GET /api/brand` : `warnings` (liste de chaînes) n'est présent que si une source n'a pas répondu : `wikidata_unavailable`, `openfoodfacts_unavailable` (aussi quand la recherche Open Food Facts est refusée par le plafond de 8 par minute). Alors la réponse est **incomplète** : `matches: []` ou `openFacts: null` ne veut **pas** dire « rien trouvé » ; l'interface affiche « nous n'avons pas pu tout vérifier, réessayez plus tard », pas « rien ». Une réponse avec `warnings` n'est jamais mise en cache (ni côté serveur, ni dans le navigateur).
- `openFacts` est un **objet ou `null`** (jamais absent) : `null` si Open Food Facts n'a pas répondu ; sinon `{ countriesSold, stores, manufacturingPlaces, productCount, source }` (`productCount: 0` = marque inconnue d'Open Food Facts, réponse complète).
- `GET /api/barcode/:code` : `valid: false` + `reason` (`not_digits` | `bad_length` | `bad_checksum`) pour un code invalide (aucune requête amont). `incomplete: true` quand une base Open ... Facts n'a pas pu répondre et qu'aucune autre n'a trouvé le produit : `found: false` ne veut alors pas dire « inconnu ». Jamais mis en cache dans ce cas.
- `Cache-Control` : `public, max-age=3600` pour une réponse complète, `no-store` pour toute réponse avec `warnings` ou `incomplete`, et pour toutes les erreurs.
- Délai maximal : une recherche attendue plus de 15 s (file, cadence amont, réseau) est abandonnée : `503 {"error":"busy"}` + `Retry-After: 5`. La file de recherche est courte (6 en attente) : au-delà, refus immédiat avec le même 503. L'interface affiche un message patient et un bouton « Réessayer ».
- Une requête de marque contenant un caractère invisible ou de contrôle Unicode (bidi, largeur nulle, trait d'union conditionnel, caractères d'étiquette) est refusée (`400 invalid_query`).

### 5. Codes HTTP et erreurs (corps JSON `{ "error": "<code>" }`, `Cache-Control: no-store`)

| Statut | `error` | Cas |
|---|---|---|
| 400 | `bad_request` | adresse mal encodée (`/api/barcode/%`), toute erreur 4xx d'Express |
| 400 | `invalid_query` / `invalid_code` | marque ou code-barres mal formé |
| 404 | `not_found` | route `/api/*` inconnue, objet inconnu ; hors API : texte `Not found` |
| 405 | `method_not_allowed` | toute méthode autre que GET/HEAD, avec `Allow: GET, HEAD` |
| 429 | `rate_limited` (+ `retryAfter`) | limiteur ; en-tête `Retry-After` en secondes. Pour un relais d'image trop sollicité par un même visiteur : `too_many_requests` + `Retry-After: 2` |
| 502 | `upstream_unavailable` / `image_unavailable` / `not_an_image` / `image_too_large` | l'amont ne répond pas ou n'est pas ce qu'on attend |
| 503 | `busy` | file pleine ou attente trop longue ; `Retry-After` (3 s images, 5 s recherches) |
| 504 | `timeout` | l'amont n'a pas répondu à temps |

### 6. Limiteurs (par adresse IP, fenêtre d'une minute) et plafonds

| Périmètre | Plafond par défaut (`RATE_LIMIT` = 60) |
|---|---|
| Routes `/api/*` | `RATE_LIMIT` |
| Images `/api/objects/:id/image` | `RATE_LIMIT` × 4 (en plus du compteur global) |
| Tout ce qui n'est pas un fichier (API, méthodes refusées) | `RATE_LIMIT` × 10 |
| Fichiers de l'interface (GET/HEAD hors `/api`) | `RATE_LIMIT` × 50 requêtes, compteur **séparé** : charger une page revalide une trentaine de fichiers, ils ne doivent pas épuiser le quota de l'API sur une IP partagée. **Plus un budget d'octets : 100 Mio par minute et par adresse** (octets réellement écrits par Node). Budget épuisé : `429` + `Retry-After` jusqu'à la fin de la minute ; un transfert déjà commencé qui dépasse le budget de plus de 8 Mio est coupé. Une première visite pèse une dizaine de Mio (les fichiers du moteur de lecture du texte sont gardés 24 h par le navigateur) |
| `/healthz` | jamais limité |

Relais d'images : au plus **3 flux simultanés par visiteur** (les suivants attendent jusqu'à 10 s dans une file de 30, puis `429` + `Retry-After: 2`) et 8 flux au total (16 en attente au plus, 6 s d'attente maximale, sinon `503` + `Retry-After: 3`). Délais : en-têtes amont 15 s (sinon `504`), **8 s sans aucun octet** lu ni écrit (un lecteur trop lent est coupé) et 60 s au total. Une requête abandonnée par le visiteur quitte la file et ne part jamais vers l'amont. **Cadence amont** : deux départs vers le même hôte officiel sont espacés d'au moins 200 ms (5 par seconde au plus, quel que soit le nombre de visiteurs) ; si la cadence obligeait à attendre plus de 5 s, `503` + `Retry-After: 3`. L'interface charge les images en différé (`loading="lazy"`) et doit prévoir de réessayer après un `429`/`503` d'image (`Retry-After`).

### 7. Pages et fichiers

- Repli sur `index.html` (200) uniquement pour `/` et les chemins **sans point** hors `/api` et `/vendor`, hors dossiers de l'interface (`/js`, `/i18n`...), et pour une requête qui accepte `text/html`. Tout le reste est un vrai `404` (texte brut, ou JSON `not_found` sous `/api`), y compris `/vendor/*` inexistant, `/.git/config`, `/js/`.
- Les fichiers de l'interface sont servis `Cache-Control: no-cache` (revalidation par ETag).
- Les en-têtes de sécurité (CSP, HSTS, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`...) sont posés **uniquement par Node** ; le `Caddyfile` n'en ajoute aucun (retire seulement `Server`).

### 8. Rafraîchissement : reprises après échec ou liste vide

- Premier rafraîchissement au démarrage, puis toutes les 6 h ± 20 min. L'échéance suivante est **recalculée dès que le premier rafraîchissement est terminé** (et pas avant).
- Après un échec : nouvelle tentative à 30 min, puis 1 h, 2 h... plafonné à 6 h.
- **Liste vide** (un programme importable sans aucun objet) : nouvelle tentative à 2 min, 4, 8, puis 15 min (± 20 %), tant que la liste est vide.
- Au démarrage, la garde « pas deux tentatives en moins de 10 min » ne protège que les programmes qui ont déjà des objets. Un programme vide est retenté immédiatement, même si la dernière tentative date de 20 secondes ; un redémarrage ne laisse donc plus jamais un site vide pendant 6 h.
- HTML piégé : le texte est plafonné (20 000 caractères par champ), le balisage mesuré en temps linéaire avant tout parseur (profondeur 200, 150 000 balises, 500 cartes DHS au plus), les anciennes regex quadratiques sont remplacées. Une page refusée donne `error: "page_not_strictly_valid"` (statut `stale` ou `error`), jamais un gel du serveur. Plafond de taille d'une page : 4 Mo.

### 9. Déploiement (rappel du contrat)

- `docker-compose.yml` : un seul service construit (`build:` sans `image:`, aucune image tirée d'un registre pour Loupe) ; sonde de santé = celle du `Dockerfile` (`node proxy/healthcheck.js`, aucune dépendance à `wget`/`curl`) ; Caddy dépend du serveur par `service_started` (pas de dépendance à une sonde : Caddy répond `502` pendant les premières secondes).
- `Caddyfile` : `admin off` (donc pas de `caddy reload` : modifier le fichier exige de redémarrer le conteneur Caddy) ; `servers { protocols h1 h2 }` : HTTP/3 désactivé tant que 443/udp n'est pas publié.
- `TRUST_PROXY` : absent ⇒ `loopback` (hors Docker) ou `loopback, linklocal, uniquelocal` (Compose). `.env`, `.env.*` (sauf `.env.example`) ne sont ni versionnés ni copiés dans l'image.
- `deploy/installer-vps.sh` et `deploy/secure-vps.sh` sont **relançables** : la seconde exécution reconnaît son propre Caddy sur 80/443, détecte le port SSH réel pour le pare-feu et n'appelle aucun service tiers.
- Journal de démarrage `listening` : `persistent` vaut `false` si `DATA_DIR` n'est pas utilisable ou si le snapshot existant est illisible (il n'est alors jamais écrasé).
