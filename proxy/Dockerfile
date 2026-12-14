# Loupe 2 : image de production. Construire depuis la racine du dépôt :
#   docker build -f proxy/Dockerfile -t loupe .
# Aucune clé, aucun secret dans l'image. Seules les dépendances de PRODUCTION sont embarquées
# (express, helmet, node-html-parser et l'OCR local tesseract.js : worker, noyau, langue anglaise).

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-alpine
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data
WORKDIR /app
RUN apk add --no-cache dumb-init \
    && mkdir -p /data \
    && chown node:node /data
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY proxy ./proxy
COPY public ./public

# /data : seul dossier inscriptible, ne contient que le snapshot de métadonnées (jamais d'image).
VOLUME ["/data"]
USER node
EXPOSE 3000

# Sonde écrite en Node (proxy/healthcheck.js, fetch de Node 22) : aucune dépendance aux outils ni aux options de l'image Alpine.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "proxy/healthcheck.js"]

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "proxy/server.js"]
