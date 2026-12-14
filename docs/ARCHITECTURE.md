# Loupe 2 — architecture et contrat serveur ↔ interface

## Principes (non négociables)

1. **Coût fixe zéro** : aucune API payante, aucune clé, aucun quota partagé. Le coût ne dépend pas du nombre de bénévoles.
2. **Zéro friction technique** : une personne de 71 ans, sur téléphone, sans compte ni installation, doit pouvoir s'en servir. Anglais par défaut (détection du navigateur), très gros texte, une question par écran, aucun jargon (pas de « OCR », « URL », « JSON », « score »).
3. **Qualité des pistes avant le volume** : pas de score chiffré, « rien trouvé » est une réponse valable, un signalement n'est préparé qu'avec deux sources indépendantes montrant le même objet.
4. **Garde-fous** : aucun traitement de personnes (pas de visages, pas de recherche de comptes ou de pseudos), aucune image stockée côté serveur, aucun contournement de protection. ECAP (FBI) et ACCCE : simples liens vers la page officielle.
5. **Le travail se fait dans le navigateur du bénévole** : OCR, zoom, recadrage, journal de pistes, tout est local. Les moteurs (Lens, Yandex, Bing, TinEye) s'ouvrent depuis son navigateur.

## Serveur (proxy/, Express, Node ≥ 22)

Rôle : servir `public/`, publier la liste officielle des objets (métadonnées), relayer les images officielles, deux petites recherches gratuites (marque, code-barres). Rien d'autre.

### Programmes (identifiants stables)

| id | nom | agence | mode |
|---|---|---|---|
| `europol` | Trace an Object | Europol | importé (parseur existant `parseTraceObject`) |
| `dhs` | Identify2Protect | DHS / HSI (États-Unis) | importé (parseur existant `parseIdentify2Protect`) |
| `ecap` | Endangered Child Alert Program | FBI / NCMEC | `linkOnly` (lien vers tips.fbi.gov et la page officielle) |
| `accce` | Trace an Object (Australie) | ACCCE / AFP | `linkOnly` |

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
      "state": "new"
    }
  ]
}
```

- `status` du programme : `ok` | `stale` (dernier rafraîchissement raté, données conservées) | `error` (jamais obtenu) | `link-only`.
- `state` de l'objet : `new` (vu pour la première fois il y a moins de 14 jours), `active`, `removed` (n'apparaît plus : « probablement résolu ou retiré », conservé 90 jours).
- `imageUrl` = URL publique officielle (sert aux moteurs de recherche par adresse) ; `image` = chemin relais same-origin (sert à l'affichage et au recadrage sans erreur CORS).
- `title` est le titre propre (« Apartment Complex »), jamais la description ; `description` ne contient ni `&nbsp;`, ni entités HTML, ni « Submit Tip… ».
- Programme DHS : `tip.phone = "1-833-591-KNOW"` et `tip.email` = adresse mailto lue sur la page si présente.

### `GET /api/objects/:id/image`

Relais en flux (aucune écriture disque) de l'image officielle de l'objet `:id`. L'adresse source vient **uniquement** du snapshot (jamais d'un paramètre utilisateur : pas de SSRF), hôtes autorisés `europol.europa.eu`, `dhs.gov` (+ sous-domaines), HTTPS seulement, 10 Mo max, type `image/*` obligatoire, `Cache-Control: public, max-age=86400`.

### `GET /api/brand?q=<marque>`

`{ "query": "...", "matches": [ { "label": "...", "wikidataId": "Q…", "description": "...", "originCountries": ["Germany"], "source": "wikidata" } ], "openFacts": { "countriesSold": ["france","germany"], "stores": ["..."], "manufacturingPlaces": ["..."], "source": "openfoodfacts" } }` — Wikidata (vérifie que l'entité est bien une marque ou une entreprise) + Open Food Facts. Résultats mis en cache, quota amont respecté (file d'attente, jamais plus de 1 requête/seconde par hôte). Le pays d'origine n'est **pas** le pays de vente : l'interface le dit.

### `GET /api/barcode/:code`

Valide la somme de contrôle GTIN (EAN-8/UPC-A/EAN-13), interroge Open Food/Products/Beauty Facts (une seule base par appel selon le résultat), met en cache. Réponse `{ "code": "...", "valid": true, "found": true, "product": { "name": "...", "brands": "...", "countries": [...], "stores": [...], "url": "..." } }`.

### Santé

`GET /healthz` → `200 {"ok":true}` ; `GET /api/status` → `{ ok, generatedAt, programs:[{id,status,count,lastOk}] }`.

### Rafraîchissement et fiabilité

- Rafraîchit au démarrage puis toutes les 6 h (± 20 min d'aléa), un programme à la fois, timeouts courts, taille de réponse plafonnée (lecture en flux, décompression plafonnée).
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
- Échelle de preuve d'une piste : `exact` (« le même objet est visible »), `brand` (« même marque ou fabricant seulement »), `similar` (« ressemble, rien de plus »), `unsure`. « Prêt à signaler » ⇔ au moins deux pistes `exact` sur deux domaines différents ; sinon l'interface propose les prochaines idées. Terminer une fiche par « rien trouvé » est valide.
- Accessibilité : texte ≥ 18 px, cibles ≥ 48 px, contraste AA, navigation clavier, `prefers-color-scheme` et `prefers-reduced-motion`, libellés explicites, `aria-live`.
- Bien-être : message d'accueil, rappel de pause après 30 minutes, bouton « Arrêter » toujours visible dans la fiche.
- Garde-fou : refus d'ajouter une piste qui est un profil personnel de réseau social ; avertissement « n'écrivez aucun nom de personne » sur les champs libres.
