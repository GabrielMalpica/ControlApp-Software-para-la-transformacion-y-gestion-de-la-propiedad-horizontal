#!/usr/bin/env bash
# Respaldo diario de la base (cron de las 3:00, lo instala preparar-servidor.sh).
# Ver docs/despliegue-vps.md, "Respaldos".
#
# 1. pg_dump (formato custom) desde el contenedor de Postgres.
# 2. Cifrado con gpg (AES256) usando RESPALDO_CLAVE del .env.
# 3. Copia local en ~/respaldos (quedan las últimas RESPALDO_COPIAS_LOCALES, 7).
# 4. Subida a Drive (carpeta DRIVE_RESPALDOS_ROOT_ID), que borra allá los de
#    más de RESPALDO_DIAS_DRIVE días (30) y nunca el más reciente.
# 5. Si RESPALDO_PING_URL está, avisa ahí que terminó bien (healthchecks.io
#    u otro monitor de cron), para enterarse si un día deja de correr.
#
# Si la subida a Drive falla, la copia local queda y el script termina con error.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
exigir_env

DIR_RESPALDOS="${DIR_RESPALDOS:-$HOME/respaldos}"
mkdir -p "$DIR_RESPALDOS"
chmod 700 "$DIR_RESPALDOS"

clave="$(leer_env RESPALDO_CLAVE)"
if [[ ${#clave} -lt 20 ]]; then
  echo "RESPALDO_CLAVE falta o es muy corta (mínimo 20 caracteres)." >&2
  exit 1
fi
copias="$(leer_env RESPALDO_COPIAS_LOCALES)"
[[ "$copias" =~ ^[0-9]+$ && "$copias" -gt 0 ]] || copias=7

nombre="controlapp_$(date +%Y-%m-%d_%H%M).dump.gpg"
archivo="$DIR_RESPALDOS/$nombre"
parcial="$archivo.parcial"
trap 'rm -f "$parcial"' EXIT

echo "$(date -Is) Respaldando en $nombre"
compose exec -T postgres pg_dump -U controlapp -d controlapp -Fc --no-owner --no-acl \
  | gpg --batch --yes --quiet --pinentry-mode loopback --symmetric --cipher-algo AES256 \
      --passphrase-fd 3 -o "$parcial" 3<<<"$clave"

if [[ ! -s "$parcial" ]]; then
  echo "El respaldo quedó vacío." >&2
  exit 1
fi
mv "$parcial" "$archivo"
chmod 600 "$archivo"
echo "$(date -Is) Respaldo local listo ($(du -h "$archivo" | cut -f1))"

# Copias locales: las más nuevas.
ls -1t "$DIR_RESPALDOS"/controlapp_*.dump.gpg 2>/dev/null | tail -n +"$((copias + 1))" | xargs -r rm -f

compose run --rm --no-deps -T -v "$DIR_RESPALDOS:/respaldos:ro" api \
  node /app/contorlapp_backend/dist/herramientas/respaldosDrive.js subir "/respaldos/$nombre"

ping_url="$(leer_env RESPALDO_PING_URL)"
if [[ -n "$ping_url" ]]; then
  curl -fsS -m 10 --retry 3 "$ping_url" >/dev/null || echo "No se pudo avisar al monitor." >&2
fi
echo "$(date -Is) Respaldo terminado."
