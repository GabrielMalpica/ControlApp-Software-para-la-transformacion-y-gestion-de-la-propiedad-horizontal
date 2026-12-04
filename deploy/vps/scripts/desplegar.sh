#!/usr/bin/env bash
# Despliega en el VPS la última versión de main (API + MCP). Ver docs/despliegue-vps.md.
#
# Lo llama la acción "Desplegar backend (VPS)" por SSH (llave con comando
# forzado: solo puede pedir "desplegar" o "rollback"), o a mano como deploy:
#   ~/controlapp/deploy/vps/scripts/desplegar.sh              # trae origin/main y despliega
#   ~/controlapp/deploy/vps/scripts/desplegar.sh --rollback   # vuelve a la imagen anterior
#
# Pasos: compila la imagen nueva mientras la actual sigue atendiendo, guarda la
# actual como "anterior", recrea api y mcp (la API aplica las migraciones al
# arrancar) y espera /readyz. Si no queda lista, vuelve sola a la anterior.
#
# Todo va dentro de main(): el `git reset` cambia este mismo archivo mientras
# corre y bash ya lo leyó completo.
set -euo pipefail

main() {
  source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
  local rama="${RAMA:-main}"
  local accion="${1:-desplegar}"

  # Llave de GitHub Actions: authorized_keys fuerza este script y el comando
  # pedido llega en SSH_ORIGINAL_COMMAND.
  if [[ -n "${SSH_ORIGINAL_COMMAND+x}" ]]; then
    case "${SSH_ORIGINAL_COMMAND}" in
      "" | desplegar) accion="desplegar" ;;
      rollback) accion="--rollback" ;;
      *) echo "Comando no permitido: ${SSH_ORIGINAL_COMMAND}" >&2; exit 2 ;;
    esac
  fi

  exigir_env
  exec 9>"${TMPDIR:-/tmp}/controlapp-desplegar.lock"
  if ! flock -n 9; then
    echo "Ya hay un despliegue en curso." >&2
    exit 1
  fi

  if [[ "$accion" == "--rollback" ]]; then
    if ! docker image inspect "$IMAGEN:anterior" >/dev/null 2>&1; then
      echo "No hay imagen anterior para volver." >&2
      exit 1
    fi
    docker tag "$IMAGEN:anterior" "$IMAGEN:actual"
    recrear
    if esperar_listos; then
      echo "Rollback hecho: la versión anterior está atendiendo."
      exit 0
    fi
    echo "La versión anterior tampoco quedó lista. Revisar: docker compose logs api mcp" >&2
    exit 1
  elif [[ "$accion" != "desplegar" ]]; then
    echo "Uso: desplegar.sh [--rollback]" >&2
    exit 2
  fi

  git -C "$DIR_REPO" fetch --quiet origin "$rama"
  # El VPS nunca tiene cambios propios: queda igual a origin/main.
  git -C "$DIR_REPO" reset --quiet --hard "origin/$rama"
  local commit
  commit="$(git -C "$DIR_REPO" rev-parse --short HEAD)"
  echo "Compilando $commit..."
  docker build --quiet -t "$IMAGEN:$commit" "$DIR_REPO" >/dev/null

  if docker image inspect "$IMAGEN:actual" >/dev/null 2>&1; then
    local id_actual id_nueva
    id_actual="$(docker image inspect -f '{{.Id}}' "$IMAGEN:actual")"
    id_nueva="$(docker image inspect -f '{{.Id}}' "$IMAGEN:$commit")"
    if [[ "$id_actual" != "$id_nueva" ]]; then
      docker tag "$IMAGEN:actual" "$IMAGEN:anterior"
    fi
  fi
  docker tag "$IMAGEN:$commit" "$IMAGEN:actual"
  recrear

  if esperar_listos; then
    echo "Desplegado $commit."
  else
    echo "La versión $commit no quedó lista; volviendo a la anterior." >&2
    compose logs --tail=80 api mcp >&2 || true
    if docker image inspect "$IMAGEN:anterior" >/dev/null 2>&1; then
      docker tag "$IMAGEN:anterior" "$IMAGEN:actual"
      recrear
      esperar_listos || echo "La anterior tampoco responde: revisar a mano." >&2
    fi
    exit 1
  fi

  limpiar_imagenes
}

recrear() {
  # Postgres y Redis arriba y sanos antes de cambiar la API (en el primer
  # despliegue todavía no existen). Solo se recrean si cambió su configuración.
  compose up -d --remove-orphans --wait postgres redis
  compose up -d --no-deps --force-recreate api mcp
  compose up -d caddy
}

# Deja solo las etiquetas actual y anterior (y su caché de compilación reciente).
limpiar_imagenes() {
  local etiqueta
  while read -r etiqueta; do
    [[ "$etiqueta" == "actual" || "$etiqueta" == "anterior" ]] && continue
    # Quitar una etiqueta no borra la imagen si actual o anterior la usan.
    docker rmi "$IMAGEN:$etiqueta" >/dev/null 2>&1 || true
  done < <(docker image ls "$IMAGEN" --format '{{.Tag}}')
  docker image prune -f >/dev/null
  docker builder prune -f --filter "until=168h" >/dev/null 2>&1 || true
}

main "$@"; exit $?
