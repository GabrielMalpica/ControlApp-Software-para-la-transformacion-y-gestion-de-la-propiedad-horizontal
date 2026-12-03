#!/usr/bin/env bash
# Sube descargas/android.json a Hostinger por FTP (lo usa el workflow
# "App Android y web" después de subir el resto de la web; ver
# docs/app-android-sin-conexion.md, "Publicar una versión").
#
# Uso: bash scripts/subir-android-json.sh <ruta de android.json>
# Variables: las de scripts/ftp-hostinger.sh (las mismas del workflow).
#
# Es un solo archivo: no guarda estado en el servidor y curl reintenta con una
# conexión nueva si Hostinger la corta.

set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/ftp-hostinger.sh"

archivo="${1:?Falta la ruta de android.json}"
[[ -f "$archivo" ]] || { echo "::error::No existe $archivo."; exit 1; }
ftp_preparar

ftp_curl --ftp-create-dirs --max-time 120 \
  --retry 5 --retry-delay 15 --retry-all-errors \
  --upload-file "$archivo" "${FTP_BASE}descargas/android.json"

echo "android.json subido."
