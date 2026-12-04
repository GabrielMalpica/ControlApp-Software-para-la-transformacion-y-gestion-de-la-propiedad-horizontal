#!/usr/bin/env bash
# Copia la base de Railway al Postgres del VPS (ensayo y corte de la migración).
# Ver docs/despliegue-vps.md, "Migración desde Railway".
#
# La URL pública de la base de Railway llega por la entrada estándar, para que
# no quede en el historial ni en pantalla. Desde el PC (en la carpeta del repo):
#   railway run --service Postgres-eee4 -- bash -c 'printf %s "$DATABASE_PUBLIC_URL"' \
#     | ssh deploy@<IP-del-VPS> '~/controlapp/deploy/vps/scripts/importar-desde-railway.sh'
#
# Detiene la API y el MCP del VPS, reemplaza la base "controlapp" con la copia
# (pg_dump de Railway hecho con el pg_dump 18 del contenedor), muestra conteos
# de ambos lados para compararlos y vuelve a subir la API (sin migraciones
# pendientes si Railway ya tenía las mismas) y el MCP.
#
# No toca Railway: para el corte real, detener antes la API y el MCP allá.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
exigir_env

IFS= read -r url_railway || true
if [[ "$url_railway" != postgres://* && "$url_railway" != postgresql://* ]]; then
  echo "No llegó la URL de Railway por la entrada estándar (ver el encabezado del script)." >&2
  exit 2
fi
export URL_RAILWAY="$url_railway"

conteos='SELECT (SELECT count(*) FROM "Usuario") AS usuarios, (SELECT count(*) FROM "Conjunto") AS conjuntos, (SELECT count(*) FROM "Tarea") AS tareas, (SELECT count(*) FROM "_prisma_migrations") AS migraciones;'

echo "== Railway =="
compose exec -T -e URL_RAILWAY postgres sh -c 'psql "$URL_RAILWAY" -v ON_ERROR_STOP=1 -c "$0"' "$conteos"

compose up -d --wait postgres redis
compose stop api mcp

psql_admin() { compose exec -T postgres psql -v ON_ERROR_STOP=1 -U controlapp -d postgres "$@"; }
psql_admin -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'controlapp' AND pid <> pg_backend_pid();" >/dev/null
psql_admin -c 'DROP DATABASE IF EXISTS "controlapp";'
psql_admin -c 'CREATE DATABASE "controlapp" OWNER controlapp;'

echo "Copiando (pg_dump | pg_restore)..."
compose exec -T -e URL_RAILWAY postgres bash -c \
  'set -eo pipefail; pg_dump "$URL_RAILWAY" -Fc --no-owner --no-acl | pg_restore -U controlapp -d controlapp --no-owner --no-acl --exit-on-error'

echo "== VPS =="
compose exec -T postgres psql -U controlapp -d controlapp -c "$conteos"

compose up -d api mcp
if esperar_listos; then
  echo "Copia lista y API/MCP atendiendo."
else
  echo "La copia terminó pero la API no quedó lista: docker compose logs api" >&2
  exit 1
fi
