#!/usr/bin/env bash
# Restaura un respaldo cifrado (de ~/respaldos o bajado de Drive) en una base
# APARTE, para revisarlo o para la prueba mensual de restauración.
# Ver docs/despliegue-vps.md, "Restaurar".
#
#   restaurar-bd.sh ~/respaldos/controlapp_2026-12-04_0300.dump.gpg
#   restaurar-bd.sh <archivo> controlapp_prueba
#
# Por defecto crea (o reemplaza) la base "controlapp_restaurada" y muestra
# cuántos registros tienen algunas tablas, para compararlas con producción.
# Para devolver producción a un respaldo hace falta --sobre-produccion, que
# detiene la API y el MCP, reemplaza la base "controlapp" y los vuelve a subir.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
exigir_env

archivo="${1:-}"
destino="${2:-controlapp_restaurada}"
if [[ -z "$archivo" || ! -f "$archivo" ]]; then
  echo "Uso: restaurar-bd.sh <respaldo.dump.gpg> [base | --sobre-produccion]" >&2
  exit 2
fi

sobre_produccion=false
if [[ "$destino" == "--sobre-produccion" ]]; then
  sobre_produccion=true
  destino="controlapp"
  read -r -p "Esto REEMPLAZA la base de producción con $archivo. Escribe REEMPLAZAR para seguir: " ok
  [[ "$ok" == "REEMPLAZAR" ]] || { echo "Cancelado."; exit 1; }
elif [[ "$destino" == "controlapp" || ! "$destino" =~ ^[a-z_][a-z0-9_]*$ ]]; then
  echo "Base de destino no válida: $destino (para producción usar --sobre-produccion)" >&2
  exit 2
fi

clave="$(leer_env RESPALDO_CLAVE)"
psql_admin() { compose exec -T postgres psql -v ON_ERROR_STOP=1 -U controlapp -d postgres "$@"; }

if $sobre_produccion; then
  compose stop api mcp
fi

psql_admin -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$destino' AND pid <> pg_backend_pid();" >/dev/null
psql_admin -c "DROP DATABASE IF EXISTS \"$destino\";"
psql_admin -c "CREATE DATABASE \"$destino\" OWNER controlapp;"

gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 -d "$archivo" 3<<<"$clave" \
  | compose exec -T postgres pg_restore -U controlapp -d "$destino" --no-owner --no-acl --exit-on-error

compose exec -T postgres psql -U controlapp -d "$destino" -c \
  'SELECT (SELECT count(*) FROM "Usuario") AS usuarios, (SELECT count(*) FROM "Conjunto") AS conjuntos, (SELECT count(*) FROM "Tarea") AS tareas, (SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name DESC LIMIT 1) AS ultima_migracion;'

if $sobre_produccion; then
  compose up -d api mcp
  esperar_listos && echo "Producción restaurada y atendiendo." || echo "Restaurada, pero la API no quedó lista: revisar logs." >&2
else
  echo "Restaurado en la base \"$destino\". Borrarla cuando ya no se necesite:"
  echo "  docker compose exec postgres dropdb -U controlapp $destino"
fi
