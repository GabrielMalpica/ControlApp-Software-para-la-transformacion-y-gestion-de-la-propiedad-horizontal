# Conexión FTP a Hostinger con curl, compartida por los scripts que suben a la
# web desde el workflow "App Android y web" (subir-android-json.sh y
# asegurar-estado-ftp.sh). Se carga con `source`, no se corre sola.
#
# Variables (las mismas del workflow):
#   HOSTINGER_FTP_SERVER, HOSTINGER_FTP_USER, HOSTINGER_FTP_PASSWORD,
#   HOSTINGER_FTP_DIR  carpeta de index.html desde la raíz de la cuenta FTP,
#                      terminada en / ("./" si la cuenta ya entra ahí).
#   FTP_PROTOCOLO      ftps (TLS explícito, por defecto), ftps-legacy (TLS
#                      implícito, puerto 990) o ftp (sin cifrar).
#   FTP_SEGURIDAD      strict (por defecto) o loose: no exige que el
#                      certificado tenga el nombre del servidor (el de
#                      Hostinger es *.hstgr.io); la conexión sigue cifrada.

# Revisa las variables y deja en FTP_BASE la URL de la carpeta de la web
# (termina en /) y en FTP_OPCIONES las opciones de curl del protocolo.
ftp_preparar() {
  local nombre esquema dir servidor
  for nombre in HOSTINGER_FTP_SERVER HOSTINGER_FTP_USER HOSTINGER_FTP_PASSWORD HOSTINGER_FTP_DIR; do
    [[ -n "${!nombre:-}" ]] || { echo "::error::Falta $nombre."; return 1; }
  done

  FTP_OPCIONES=()
  case "${FTP_PROTOCOLO:-ftps}" in
    ftps) esquema=ftp; FTP_OPCIONES+=(--ssl-reqd) ;;
    ftps-legacy) esquema=ftps ;;
    ftp) esquema=ftp ;;
    *) echo "::error::HOSTINGER_FTP_PROTOCOL debe ser ftps, ftps-legacy o ftp."; return 1 ;;
  esac
  case "${FTP_SEGURIDAD:-strict}" in
    strict) ;;
    loose) FTP_OPCIONES+=(--insecure) ;;
    *) echo "::error::HOSTINGER_FTP_SECURITY debe ser strict o loose."; return 1 ;;
  esac

  # En una URL de curl la ruta es relativa a la carpeta con la que entra la
  # cuenta; una ruta absoluta necesita %2F al comienzo.
  dir="${HOSTINGER_FTP_DIR#./}"
  if [[ "$dir" == /* ]]; then dir="%2F${dir#/}"; fi
  servidor="${HOSTINGER_FTP_SERVER#*://}"
  servidor="${servidor%/}"
  FTP_BASE="${esquema}://${servidor}/${dir}"
}

# curl con las opciones de ftp_preparar y los argumentos dados. Usuario y
# contraseña van por la configuración de curl (stdin), no en la línea de
# comandos.
ftp_curl() {
  printf 'user = "%s:%s"\n' "$(ftp_escapar "$HOSTINGER_FTP_USER")" "$(ftp_escapar "$HOSTINGER_FTP_PASSWORD")" |
    curl --config - --fail --silent --show-error \
      "${FTP_OPCIONES[@]}" --disable-epsv --connect-timeout 30 "$@"
}

# Dentro de comillas de la configuración de curl, \ y " van escapados.
ftp_escapar() {
  local s="${1//\\/\\\\}"
  printf '%s' "${s//\"/\\\"}"
}
