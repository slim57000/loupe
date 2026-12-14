# Loupe

Loupe est un outil gratuit pour les bénévoles qui veulent aider les enquêteurs à retrouver l'origine d'**objets du quotidien** (vêtements, décors, emballages, logos, lieux) montrés dans les images publiées par des programmes officiels : [Trace an Object](https://www.europol.europa.eu/stopchildabuse) (Europol) et [Identify2Protect](https://www.dhs.gov/know2protect/identify2protect) (DHS / HSI). Les programmes ECAP (FBI) et ACCCE (Australie) ne sont que des liens vers leur page officielle.

Il aide à regarder l'image de près, à chercher, à noter une piste précise avec sa source, puis à préparer un message à copier et à envoyer soi-même à l'agence. Il ne contacte personne, n'identifie aucune personne, ne cherche aucun compte ni pseudo, et ne transmet rien automatiquement. Une piste est un point de départ à vérifier, pas une certitude.

## Coût zéro

Aucune clé, aucun compte, aucune API payante, aucune publicité. Le coût ne dépend pas du nombre de bénévoles : un petit VPS et un nom de domaine suffisent. Les services tiers utilisés sont gratuits et sans clé (Wikidata, Open Food Facts, Open Products Facts, Open Beauty Facts), appelés avec un plafond de débit strict.

## Architecture en 5 lignes

1. `proxy/` : un serveur Node 22 + Express, sans base de données, sans route d'écriture (GET seulement).
2. Il lit toutes les 6 heures les pages officielles, garde une liste de **métadonnées** (jamais d'image) dans `DATA_DIR/snapshot.json`, et la publie sur `GET /api/objects`.
3. Il relaie les images officielles en flux (`/api/objects/:id/image`) et propose deux petites recherches gratuites : marque (`/api/brand`) et code-barres (`/api/barcode/:code`).
4. `public/` : l'interface, en JavaScript natif sans build, qui fait tout le travail dans le navigateur du bénévole (zoom, recadrage, lecture du texte par OCR local, journal de pistes enregistré dans le navigateur).
5. Le contrat exact entre les deux est dans [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) ; en production, Caddy ajoute HTTPS devant le serveur.

## Garde-fous

- Aucun traitement de personnes : pas de visage, pas de recherche de compte ou de pseudo ; les profils de réseaux sociaux sont refusés comme pistes.
- Les objets dont le titre ou la description évoque une partie du corps ou une marque sur une personne (tatouage, cicatrice, grain de beauté...) sont marqués `sensitive` par le serveur : l'interface n'y propose **aucune recherche par image**.
- Aucune image n'est stockée par le serveur. Le travail du bénévole reste dans son navigateur ; il peut l'exporter dans un fichier, sans image.
- Aucun contournement de protection : le serveur n'appelle que les hôtes officiels et les services gratuits prévus, en HTTPS, avec une liste blanche, des plafonds de taille et des délais.

## Variables d'environnement

Toutes sont facultatives et sans secret. Le modèle est `.env.example`.

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3000` | Port d'écoute hors Docker (dans le conteneur, toujours `3000`). |
| `RATE_LIMIT` | `60` | Requêtes API par minute et par adresse IP. Les images comptent 4 fois plus, les autres routes 10 fois plus, les fichiers de l'interface ont un plafond séparé (50 fois). Un même visiteur ne tient que 3 flux d'image à la fois. |
| `TRUST_PROXY` | `loopback` (Docker : `loopback, linklocal, uniquelocal`) | Proxys de confiance pour lire la vraie adresse du visiteur derrière Caddy. Mal réglé, tous les visiteurs partagent le même quota. |
| `DATA_DIR` | `./data` (Docker : `/data`) | Dossier du snapshot de métadonnées. S'il n'est pas inscriptible, le serveur garde la liste en mémoire et le dit dans son journal. |
| `CADDY_DOMAIN` | `loupe.example.org` | Nom de domaine public, lu uniquement par Caddy (profil `https`). |

Docker Compose ne transmet au conteneur que `RATE_LIMIT` et `TRUST_PROXY` (avec `NODE_ENV`, `PORT` et `DATA_DIR`) : le reste du `.env` n'y entre pas.

## Lancer en local

Node.js 22 ou plus récent.

```bash
npm ci
npm start          # http://localhost:3000
```

Avec Docker : `docker compose up -d --build`, puis `http://localhost:3000`. Arrêt : `docker compose down`.

## Déploiement sur un VPS (Docker + Caddy)

Prérequis : un VPS Ubuntu, un nom de domaine dont l'enregistrement DNS A pointe vers lui, les ports 80 et 443 ouverts.

```bash
sudo ./deploy/installer-vps.sh loupe.exemple.org
```

Le script installe Docker, ouvre les ports 22, 80 et 443, clone le dépôt dans `/opt/loupe`, écrit `.env` (avec le domaine) et lance `docker compose --profile https up -d --build`. Il peut être relancé pour mettre à jour. Caddy obtient seul le certificat TLS.

À la main : copier `.env.example` en `.env`, renseigner `CADDY_DOMAIN`, puis `docker compose --profile https up -d --build`. Le port 3000 du serveur reste lié à `127.0.0.1`.

`deploy/secure-vps.sh` durcit un VPS Ubuntu (root interdit en SSH, fail2ban, mises à jour de sécurité) en gardant l'accès par mot de passe.

Commandes utiles : `docker compose --profile https logs -f loupe`, `docker compose ps`, `curl https://loupe.exemple.org/api/status`.

Si le certificat n'arrive pas : le DNS ne pointe pas encore vers le serveur, les ports 80 et 443 sont bloqués en amont, ou un autre service occupe le port 80. `docker compose --profile https logs caddy` donne la raison.

## Rafraîchissement des données

- Au démarrage, puis toutes les 6 heures (± 20 minutes), un programme à la fois, avec une requête par seconde au plus vers chaque site.
- Le serveur ne remplace **jamais** une liste non vide par une liste vide : si une page change de forme, le programme passe en `stale` et les anciennes données restent servies. `GET /api/status` donne l'état de chaque programme.
- Après un échec, nouvelle tentative à 30 minutes, 1 heure... Tant qu'une liste est **vide**, nouvelle tentative à 2, 4, 8 puis 15 minutes. Redémarrer le conteneur retente tout de suite une liste vide ; une liste qui a des données n'est pas réinterrogée si la dernière tentative date de moins de 10 minutes.
- Un objet qui disparaît de la page officielle passe `removed` et reste visible 90 jours (« probablement résolu ou retiré »). Le premier import fixe une base de référence : seuls les objets apparus ensuite sont `new` (14 jours).
- Pour forcer un rafraîchissement : `docker compose restart loupe`.

## Limites honnêtes : ce qui n'est pas vérifié

- **Les parseurs officiels n'ont pas été testés sur le HTML réel dans cette phase.** Les sites officiels étaient injoignables depuis l'environnement de développement ; les tests utilisent des pages reconstituées d'après la structure observée le 2026-12-14. Si une page change, le programme passe en `stale` ou `error` ; il ne se vide pas.
- **La deuxième page DHS** (`additional-identify2protect-objects`) n'a jamais été confirmée en ligne ; son échec est sans effet sur la première page.
- **Les adresses des moteurs** (Google Lens, Bing, Yandex, TinEye) et des boutiques par pays sont construites d'après leur format connu, sans avoir été essayées en ligne. Un moteur peut refuser l'image servie par Loupe. Les liens des lignes d'aide sont à contrôler à la main.
- **Docker et Caddy n'ont jamais été exécutés** (pas de démon Docker disponible) : seuls `docker compose config`, la lecture des fichiers et `bash -n` ont été faits. Le premier déploiement est un essai : vérifier `/healthz`, les en-têtes (`curl -sI https://domaine/`) et les journaux.
- **Les quotas amont** (10 requêtes par minute pour la recherche Open Food Facts, environ 1 requête par seconde pour Wikidata) viennent de leur documentation publique, non reconfirmée en ligne. La recherche de marque est lente quand plusieurs personnes cherchent en même temps ; au-delà de 15 secondes d'attente, le serveur répond « occupé ».
- **Pas de test automatique dans un vrai navigateur** dans le dépôt : les tests couvrent le serveur et la logique pure de l'interface. L'interface a été essayée par des scénarios hors dépôt (iPhone 13 émulé, Chromium), jamais sur un vrai téléphone ni avec un vrai lecteur d'écran.
- Le serveur plafonne une page officielle à 4 Mo ; une page réelle plus grande serait refusée (statut `stale`).
- Aucun mode hors ligne complet : sans réseau, l'interface ne montre que la dernière liste mise en cache.

## Développement

```bash
npm run lint       # vérifie la syntaxe de tout le JavaScript (pas de règles de style)
npm test           # tests du serveur et de la logique de l'interface (node --test)
npm audit --omit=dev --audit-level=high
```

La CI GitHub (`.github/workflows/ci.yml`) lance ces trois commandes. Voir [CONTRIBUTING.md](CONTRIBUTING.md) pour la structure du dépôt et les règles.

## Licence et soutien

Loupe est distribué sous licence [MIT](LICENSE). Le projet reste gratuit, sans publicité, sans abonnement, et ne collecte aucun paiement ni aucune donation : le meilleur soutien est de le partager, d'améliorer le code, la traduction et les tests, et de signaler les erreurs.
