# Contribuer à Loupe

Les contributions de code, de traduction, de tests, de documentation et d'expertise métier sont bienvenues.

## Avant de commencer

1. Lisez le [README](README.md) et le contrat [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) : la section « Mises à jour phase 2 » fait foi.
2. N'ajoutez aucun contenu explicite, aucune image interdite et aucun exemple issu d'un cas réel non public.
3. Loupe n'a besoin d'**aucune clé, aucun compte, aucun service payant**, et cela ne doit pas changer : ne proposez pas de dépendance à une API à clé ou à quota payant. N'ajoutez aucun secret, aucune donnée personnelle, aucun fichier `.env`.
4. Gardez l'outil orienté signalement : pas de surveillance de personnes, pas de désanonymisation, pas de recherche de compte ou de pseudo, pas de contact direct avec un suspect.
5. N'ajoutez pas de scraping qui contourne les conditions d'un service, une authentification, une limitation de débit ou une protection d'accès.
6. Respectez la documentation officielle de chaque service appelé, et gardez ses quotas : au plus une requête par seconde et par hôte, et un plafond plus strict quand le service en publie un.

## Développement local

```bash
npm ci
npm start          # http://localhost:3000
npm run lint       # syntaxe de tout le JavaScript
npm test           # node --test
```

Node.js 22 ou plus récent est requis. Sans accès aux sites officiels, le serveur démarre quand même (liste vide, statut `error`). Pour travailler hors ligne, `NODE_ENV=test` active deux variables réservées aux tests et ignorées en production : `LOUPE_SEED_SNAPSHOT=<fichier>` (charge une liste sans réseau, dates recalées sur « maintenant ») et `LOUPE_TEST_IMAGE_HOST=127.0.0.1:<port>` (autorise un faux hôte d'images local).

## Vérifications avant une pull request

```bash
npm run lint
npm test
npm audit --omit=dev --audit-level=high
docker build --file proxy/Dockerfile --tag loupe:test .
```

La CI GitHub lance les trois premières. Si l'image Docker ne peut pas être construite dans votre environnement, indiquez-le dans la pull request. Ajoutez un test pour chaque défaut corrigé : les tests du serveur utilisent un faux amont (jamais le réseau réel) et une horloge injectable.

## Structure

- `proxy/server.js` : application Express, en-têtes de sécurité, limiteurs, repli sur la page d'accueil.
- `proxy/lists.js` : liste officielle (snapshot, états `new`/`active`/`removed`, rafraîchissement, objet `sensitive`).
- `proxy/parsers.js` : parseurs des pages Europol et DHS, nettoyage du texte, garde-fous contre le HTML piégé.
- `proxy/programs.js` : les quatre programmes du contrat (textes en anglais).
- `proxy/images.js` : relais des images officielles (flux, plafonds par visiteur, délais).
- `proxy/lookup.js` : recherches de marque (Wikidata, Open Food Facts) et de code-barres.
- `proxy/http.js`, `proxy/limits.js`, `proxy/config.js`, `proxy/log.js` : accès sortant borné, portes et cadence, configuration, journal.
- `proxy/Dockerfile`, `docker-compose.yml`, `Caddyfile`, `.env.example` : déploiement. `deploy/` : scripts d'installation et de durcissement d'un VPS Ubuntu.
- `public/index.html`, `public/style.css`, `public/js/` : interface en JavaScript natif (modules ES, sans build). `public/js/lib/` : logique pure, sans DOM, testable. `public/i18n/` : un catalogue JSON par langue (`en` est la référence).
- `test/*.test.js` : tests du serveur ; `test/frontend-*.test.js` : tests de la logique de l'interface ; `test/fixtures/` : pages officielles reconstituées ; `test/helpers.js` : serveur de test, faux hôte d'images.
- `docs/ARCHITECTURE.md` : le contrat entre le serveur et l'interface.

## Principes d'interface

- Des mots compréhensibles par un débutant, une question par écran, texte lisible et cibles larges.
- Présenter les résultats comme des pistes à vérifier, jamais comme une identification ni un score.
- Afficher la source exacte de chaque affirmation.
- Ne jamais conserver une image sur le serveur.
- Pour un objet `sensitive`, ne proposer aucune recherche par image.
- Préférer un lien officiel à une copie d'information susceptible d'être périmée.
- Signaler une urgence par le canal officiel approprié, pas par Loupe.

## Dons

Le projet ne vend pas de service, ne prend aucun paiement et ne collecte aucune donation. Le soutien passe par le partage du projet, les contributions de code, la traduction, les tests et les signalements d'erreurs.
