# Imagen del backend (API y MCP). La usan el VPS (deploy/vps/docker-compose.yml)
# y Railway mientras dure la migración. Ver docs/despliegue-vps.md.
FROM node:22-bookworm-slim

# Prisma necesita OpenSSL y certificados. Nada más hace falta a nivel del
# sistema: sharp, bcrypt y @napi-rs/canvas traen binarios precompilados y
# tesseract.js es WASM con el idioma dentro de node_modules.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /app/contorlapp_backend

COPY contorlapp_backend/package.json contorlapp_backend/package-lock.json ./
COPY contorlapp_backend/prisma ./prisma
RUN npm ci --include=dev

COPY contorlapp_backend/tsconfig.json ./
COPY contorlapp_backend/src ./src
COPY contorlapp_backend/scripts ./scripts
RUN npm run build && npm prune --omit=dev

WORKDIR /app
COPY package.json ./

# Railway inyecta PORT; en el VPS lo fija docker-compose (API 4000, MCP 3100).
EXPOSE 4000
# `npm start` aplica las migraciones y arranca la API (lo que usa Railway).
# En el VPS docker-compose cambia el comando para que node reciba las señales.
CMD ["npm", "start"]
