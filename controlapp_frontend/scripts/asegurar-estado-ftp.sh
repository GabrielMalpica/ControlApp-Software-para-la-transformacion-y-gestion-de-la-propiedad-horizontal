#!/usr/bin/env bash
# Deja en el servidor el archivo de estado de FTP-Deploy-Action
# (.ftp-deploy-sync-state.json) antes de subir la web. Lo usa el workflow
# "App Android y web"; ver docs/app-android-sin-conexion.md, "Publicar una
# versión".
#
# Sin ese archivo la acción hace una "primera publicación": intenta
# descargarlo, Hostinger cierra la conexión de datos del archivo que no
# existe, la librería FTP de la acción da por cerrada toda la conexión
# ("Client is closed because read ECONNRESET (data socket)") y la subida falla
# siempre, también en el reintento, porque la acción solo escribe el estado al
# terminar una subida completa. Pasa cuando la carpeta de la web se reemplaza
# a mano.
#
# Si el estado está y se puede leer, no toca nada (la subida es incremental).
# Si no está o está dañado, sube uno vacío: la acción lo lee sin problema y
# sube todo el build. Si no se puede comprobar, avisa y no toca nada.
#
# Uso: bash scripts/asegurar-estado-ftp.sh
# Variables: las de scripts/ftp-hostinger.sh y FTP_PAUSA_REINTENTO (segundos
# entre intentos de lectura, 15 por defecto).

set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/ftp-hostinger.sh"
ftp_preparar

ESTADO=".ftp-deploy-sync-state.json"
url="${FTP_BASE}${ESTADO}"
temporal="$(mktemp -d)"
trap 'rm -rf "$temporal"' EXIT

# curl: 78 = el servidor dice que el archivo no existe (550); 19 = respuesta
# rara a RETR. Los demás códigos son de conexión: se reintenta.
codigo=0
for intento in 1 2 3; do
  codigo=0
  ftp_curl --max-time 60 --output "$temporal/servidor.json" "$url" || codigo=$?
  case "$codigo" in
    0 | 19 | 78) break ;;
  esac
  echo "Intento $intento: no se pudo leer $ESTADO (curl $codigo)."
  if [[ "$intento" != 3 ]]; then sleep "${FTP_PAUSA_REINTENTO:-15}"; fi
done

case "$codigo" in
  0)
    if archivos="$(node -e '
      try {
        const estado = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
        if (!Array.isArray(estado.data)) process.exit(1);
        console.log(estado.data.length);
      } catch { process.exit(1); }
    ' "$temporal/servidor.json")"; then
      echo "El servidor tiene el estado de la última subida ($archivos archivos y carpetas): la subida será incremental."
      exit 0
    fi
    echo "::warning::$ESTADO está dañado: se reemplaza por uno vacío y esta vez se sube todo el build."
    ;;
  19 | 78)
    echo "::warning::El servidor no tiene $ESTADO (¿se reemplazó a mano la carpeta de la web?): se deja uno vacío y esta vez se sube todo el build."
    ;;
  *)
    echo "::warning::No se pudo comprobar $ESTADO (curl $codigo); la subida sigue sin cambios."
    exit 0
    ;;
esac

# Mismo formato que escribe la acción (versión 1.0.0 del estado), sin archivos.
node -e '
  require("fs").writeFileSync(process.argv[1], JSON.stringify({
    description: "DO NOT DELETE THIS FILE. This file is used to keep track of which files have been synced in the most recent deployment. If you delete this file a resync will need to be done (which can take a while) - read more: https://github.com/SamKirkland/FTP-Deploy-Action",
    version: "1.0.0",
    generatedTime: Date.now(),
    data: [],
  }, undefined, 4));
' "$temporal/vacio.json"

codigo=0
ftp_curl --max-time 60 --retry 5 --retry-delay 15 --retry-all-errors \
  --upload-file "$temporal/vacio.json" "$url" || codigo=$?
if [[ "$codigo" != 0 ]]; then
  echo "::error::No se pudo dejar $ESTADO en el servidor (curl $codigo): la subida de la web fallaría con ECONNRESET."
  exit 1
fi
echo "Estado vacío subido."
