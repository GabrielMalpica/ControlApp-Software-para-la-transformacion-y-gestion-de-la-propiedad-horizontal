# Funciones compartidas por los scripts del VPS (se carga con `source`).
# Ver docs/despliegue-vps.md.

DIR_VPS="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR_REPO="$(cd "$DIR_VPS/../.." && pwd)"
IMAGEN="controlapp-backend"

compose() {
  docker compose --project-directory "$DIR_VPS" -f "$DIR_VPS/docker-compose.yml" "$@"
}

exigir_env() {
  if [[ ! -f "$DIR_VPS/.env" ]]; then
    echo "Falta $DIR_VPS/.env (copiar .env.example y completarlo; ver docs/despliegue-vps.md)" >&2
    exit 1
  fi
}

# Lee una variable del .env sin ejecutarlo (los valores pueden traer JSON o $).
# Quita las comillas simples o dobles que la rodeen.
leer_env() {
  local linea valor
  linea="$(grep -E "^$1=" "$DIR_VPS/.env" | tail -n 1 || true)"
  valor="${linea#*=}"
  if [[ "$valor" == \'*\' || "$valor" == \"*\" ]]; then
    valor="${valor:1:${#valor}-2}"
  fi
  printf '%s' "$valor"
}

# Pide /readyz a la API y /healthz al MCP desde dentro de sus contenedores.
servicios_listos() {
  compose exec -T api node -e \
    "fetch('http://127.0.0.1:4000/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
    >/dev/null 2>&1 &&
    compose exec -T mcp node -e \
      "fetch('http://127.0.0.1:3100/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
      >/dev/null 2>&1
}

esperar_listos() {
  local intento
  for intento in $(seq 1 "${1:-40}"); do
    if servicios_listos; then return 0; fi
    sleep 3
  done
  return 1
}
