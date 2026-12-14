'use strict';

// Configuration du serveur. Tout vient de variables d'environnement, aucune n'est un secret.
//
//   PORT          port d'écoute (défaut 3000)
//   RATE_LIMIT    requêtes API par minute et par adresse IP (défaut 60)
//   TRUST_PROXY   proxy de confiance pour lire la vraie IP (défaut « loopback »)
//   DATA_DIR      dossier du snapshot de métadonnées (défaut ./data)
//
// Réservées aux tests, ignorées hors NODE_ENV=test :
//   LOUPE_SEED_SNAPSHOT   chemin d'un snapshot chargé sans aucun accès réseau
//   LOUPE_TEST_IMAGE_HOST hôte:port local (boucle locale uniquement) autorisé pour les images

const path = require('node:path');

// Même forme que l'ancien User-Agent, qui était accepté par les sites officiels le 2026-12-14.
const USER_AGENT = 'Loupe/2.0 (+https://github.com/slim57000/loupe)';

function intFrom(value, fallback, min, max) {
  const number = Number.parseInt(String(value ?? '').trim(), 10);
  if (!Number.isFinite(number) || number < min || number > max) return fallback;
  return number;
}

function parseTrustProxy(value) {
  const text = String(value ?? '').trim();
  if (!text) return 'loopback';
  if (/^\d{1,2}$/.test(text)) return Number(text);
  if (text === 'true') return true;
  if (text === 'false') return false;
  return text;
}

// Seule la boucle locale est acceptée : même par erreur, ce crochet de test ne peut pas
// servir à joindre une machine du réseau interne.
function parseTestImageHost(value) {
  const text = String(value ?? '').trim().toLowerCase();
  const match = /^(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/.exec(text);
  if (!match) return null;
  const port = Number(match[2]);
  return port >= 1 && port <= 65535 ? text : null;
}

function loadConfig(env = process.env, cwd = process.cwd()) {
  const isTest = env.NODE_ENV === 'test';
  const rawSeed = isTest ? String(env.LOUPE_SEED_SNAPSHOT || '').trim() : '';
  return {
    isTest,
    isProduction: env.NODE_ENV === 'production',
    port: intFrom(env.PORT, 3000, 0, 65535),
    rateLimit: intFrom(env.RATE_LIMIT, 60, 1, 100000),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    dataDir: path.resolve(cwd, String(env.DATA_DIR || '').trim() || 'data'),
    seedSnapshot: rawSeed ? path.resolve(cwd, rawSeed) : null,
    testImageHost: isTest ? parseTestImageHost(env.LOUPE_TEST_IMAGE_HOST) : null
  };
}

module.exports = { loadConfig, parseTrustProxy, parseTestImageHost, USER_AGENT };
