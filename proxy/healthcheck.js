'use strict';

// Sonde de santé du conteneur (HEALTHCHECK du Dockerfile) : GET /healthz sur le port local.
// Code de sortie 0 = en bonne santé, 1 = pas de réponse, mauvais statut ou mauvaise réponse.
// Écrite en Node (fetch, présent dans Node 22) pour ne dépendre d'aucun outil de l'image (wget busybox, curl).

const port = Number.parseInt(process.env.PORT, 10) || 3000;

async function check() {
  const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(3000) });
  const body = await response.json();
  return response.ok && body?.ok === true;
}

check().then((healthy) => process.exit(healthy ? 0 : 1), () => process.exit(1));
