# Despliegue: sesiones seguras + MCP

> **Migración en curso (dic-2026):** el backend se está pasando de Railway a un
> VPS de costo fijo con dominios propios: `api.controlsas.com.co` y
> `mcp.controlsas.com.co` (URL del conector: `https://mcp.controlsas.com.co/mcp`).
> En el VPS, la API y el MCP son contenedores del mismo `docker-compose.yml`
> con un solo `.env`. Lo que esta guía dice de "variables del servicio en
> Railway" va en ese `.env`, y `railway run …` pasa a ser el túnel SSH. Todo
> está en `docs/despliegue-vps.md`. Lo de abajo describe Railway hasta el corte.

## Estado de producción en Railway (configurado el 2026-10-20, hasta el corte)

Proyecto Railway `confident-light`, entorno `production`:

| Servicio | Qué es | Dirección |
|---|---|---|
| `thriving-empathy` | API (Dockerfile de la raíz, `npm start` migra) | `https://thriving-empathy-production-2f17.up.railway.app` |
| `controlapp-mcp` | MCP + OAuth. Mismo repo y rama `main`; Start Command `npm --prefix contorlapp_backend run start:mcp`, healthcheck `/healthz` | `https://controlapp-mcp-production.up.railway.app` (URL del conector: `…/mcp`) |
| `Postgres-eee4` | Base compartida | interna |

- Web: `https://controlapp.controlsas.com.co` (Hostinger), en otro sitio que la API: por eso la API tiene `AUTH_COOKIE_SAMESITE=none` y `JWT_WEB_MINUTOS=480` (ver paso 1).
- Variables del MCP: `MCP_ENABLED=true`, `MCP_ISSUER`, `MCP_JWT_PRIVATE_KEY`, `MCP_REF_KEY` (generadas y guardadas directo en Railway), `DATABASE_URL=${{Postgres-eee4.DATABASE_URL}}`. Sin `TZ` (igual que la API) ni Redis.
- Gerentes con MCP habilitado: los dos gerentes activos.
- Si un día se pasa el MCP a `mcp.controlsas.com.co`, hay que cambiar `MCP_ISSUER` (MCP) y `MCP_PUBLIC_URL` (API), y cada gerente debe reconectar su asistente.
- Para correr scripts contra la base de producción desde un equipo: `railway run --service Postgres-eee4 -- bash -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" npx tsx scripts/mcp-gerente.ts listar'` (desde `contorlapp_backend`).

## Guía general

Orden recomendado. Los nombres de dominio usan `controlsas.com.co` como ejemplo: reemplázalos por los reales.

## 0. Antes de empezar

- Haz un respaldo de la base de producción (Railway → Postgres → Backups). Hay dos migraciones nuevas:
  - `20261020000000_sesiones_seguras`: columna `Usuario.versionSesion` y tabla `SesionRefresh`.
  - `20261021000000_mcp_integraciones_ia`: tablas `Mcp*` y `Gerente.mcpHabilitado`.
- Las aplica sola la API al arrancar (`npm start` ejecuta `prisma migrate deploy`). El servicio MCP **no** migra.
- Avisa a los usuarios: **todos deberán iniciar sesión una vez** (web y móvil). Los tokens anteriores no tienen emisor ni audiencia y dejan de valer.

## 1. Dominios (para la cookie de sesión web)

La renovación de sesión en la web usa una cookie HttpOnly. Solo viaja de forma confiable si la app y la API son del **mismo sitio**:

| Servicio | Dominio sugerido | Dónde |
|---|---|---|
| App web (Flutter) | `app.controlsas.com.co` | Hostinger |
| API | `api.controlsas.com.co` | Railway, servicio actual → Settings → Networking → Custom domain |
| MCP | `mcp.controlsas.com.co` | Railway, servicio nuevo (paso 3) |

En el DNS crea los CNAME que indique Railway. El TLS es automático.

Si todavía no puedes mover la API a un dominio propio, configura en la API `JWT_WEB_MINUTOS=480` y `AUTH_COOKIE_SAMESITE=none`. La web funcionará como antes, pero al recargar la página pedirá iniciar sesión, porque Safari y el iPad bloquean la cookie entre sitios distintos.

## 2. Servicio API (existente): variables nuevas o revisadas

| Variable | Valor |
|---|---|
| `CORS_ALLOWED_ORIGINS` | Origen exacto de la app web, p. ej. `https://app.controlsas.com.co`. La renovación de sesión exige que el `Origin` esté aquí |
| `FRONTEND_WEB_URL` | El mismo origen |
| `AUTH_COOKIE_SAMESITE` | `lax` con dominios hermanos. `none` solo si la API está en otro sitio |
| `AUTH_COOKIE_DOMAIN` | Vacío; la cookie queda solo para el host de la API |
| `JWT_WEB_MINUTOS` | `15` |
| `SESION_WEB_INACTIVIDAD_HORAS` | `24` |
| `SESION_WEB_MAX_DIAS` | `7` |
| `REDIS_URL` | Recomendado. Agrega un servicio Redis en Railway y referencia su URL. Sin Redis, la revocación de tokens y los límites de tasa son locales a cada proceso |
| `MCP_PUBLIC_URL` | `https://mcp.controlsas.com.co/mcp`. Es la URL que muestra el panel "Integraciones IA" |

Despliega la API y revisa en los logs que corrieron las dos migraciones.

## 3. Servicio MCP (nuevo)

1. En el proyecto de Railway: **New → GitHub Repo → el mismo repositorio** y nómbralo `controlapp-mcp`.
2. Configúralo así:
   - **Settings → Build**: `npm run build`. Es el mismo comando de la raíz: instala el backend y compila TypeScript.
   - **Settings → Deploy → Custom Start Command**: `npm --prefix contorlapp_backend run start:mcp`. **No** uses `npm start`, porque ese comando migra.
   - **Healthcheck path**: `/healthz`.
   - **Networking**: el dominio `mcp.controlsas.com.co` (paso 1).
3. Genera los secretos en tu equipo (no se guardan en disco):
   ```bash
   npm --prefix contorlapp_backend run mcp:claves
   ```
4. Variables del servicio `controlapp-mcp`:

| Variable | Valor |
|---|---|
| `MCP_ENABLED` | `false` al principio. Cámbialo a `true` cuando verifiques (paso 4) |
| `MCP_ISSUER` | `https://mcp.controlsas.com.co`, sin barra final |
| `MCP_JWT_PRIVATE_KEY` | Salida de `mcp:claves`, una sola línea con `\n` |
| `MCP_REF_KEY` | Salida de `mcp:claves` |
| `DATABASE_URL` | Referencia a la variable de Postgres: `${{Postgres.DATABASE_URL}}` |
| `REDIS_URL` | El mismo Redis de la API. Así revocar en el panel surte efecto de inmediato |
| `NODE_ENV` | `production` |
| `TZ` | `America/Bogota` |
| Opcionales | `MCP_ACCESS_TOKEN_MINUTOS` (60), `MCP_REFRESH_INACTIVIDAD_DIAS` (30), `MCP_CONEXION_MAX_DIAS` (90), `MCP_CLIENTES_PERMITIDOS`, `MCP_REDIRECTS_PERMITIDOS`, `MCP_DCR_HABILITADO` (`false`) |

Este servicio no necesita `JWT_SECRET`: sus tokens van firmados con su propia clave.

## 4. Verificar antes de habilitar

```bash
curl https://mcp.controlsas.com.co/healthz
```
```bash
curl https://mcp.controlsas.com.co/.well-known/oauth-protected-resource/mcp
```
```bash
curl https://mcp.controlsas.com.co/.well-known/oauth-authorization-server
```

- `resource` debe ser `https://mcp.controlsas.com.co/mcp` y `issuer` debe ser `https://mcp.controlsas.com.co`.
- Cambia `MCP_ENABLED=true` y redespliega.
- `POST /mcp` sin token debe responder `401` con la cabecera `WWW-Authenticate`.

## 5. Habilitar a un gerente

Desde tu equipo, apuntando a producción con la CLI de Railway (`railway link` y luego `railway run`):

```bash
railway run npm --prefix contorlapp_backend run mcp:gerente -- listar
```
```bash
railway run npm --prefix contorlapp_backend run mcp:gerente -- habilitar gerente@empresa.com --apply --permitir-remoto
```

Sin `--apply` solo simula.

Si `DATABASE_URL` apunta a `postgres.railway.internal`, no es accesible desde tu equipo. Antepón `DATABASE_URL=<DATABASE_PUBLIC_URL del servicio Postgres>` al comando, o ejecútalo desde la consola del servicio en Railway.

## 6. Conectar los clientes de IA

Los menús de Claude y ChatGPT cambian con frecuencia. Si no coinciden, busca "conectores" o "connectors" en su ayuda.

**Claude (web, escritorio y móvil, misma cuenta):**
1. Configuración → **Conectores** → **Agregar conector personalizado**.
2. Nombre: `ControlApp`. URL: `https://mcp.controlsas.com.co/mcp`. Sin client ID ni secreto: Claude se identifica con su documento CIMD.
3. **Conectar** → se abre la página de ControlApp: inicia sesión con tu cuenta de gerente y elige los permisos.
4. En planes Team o Enterprise, primero un Owner agrega el conector en la configuración de la organización y luego cada gerente lo conecta.

**ChatGPT (web y escritorio):**
1. Configuración → **Apps y conectores** → **Configuración avanzada** → activa **Modo desarrollador**. En Business o Enterprise lo habilita el administrador del espacio de trabajo.
2. **Crear** conector: nombre `ControlApp`, URL `https://mcp.controlsas.com.co/mcp`, autenticación **OAuth**.
3. **Conectar** → inicia sesión en la página de ControlApp → autoriza.
4. En un chat nuevo, elige el conector desde el menú `+` o el modo desarrollador.

**Otros clientes MCP:** solo funcionan si su documento CIMD está publicado bajo un prefijo de `MCP_CLIENTES_PERMITIDOS`. Claude Code y otros clientes locales (que redirigen a localhost) quedan fuera por diseño.

## 7. Comprobar de punta a punta

1. En Claude o ChatGPT, pregunta: "¿Qué conjuntos tengo en ControlApp?".
2. En ControlApp → menú del gerente → **Integraciones IA** debe aparecer la conexión con su último uso.
3. Pide "pasa a <operario> a <conjunto>": debe mostrarse una previsualización y pedir confirmación.
4. Revoca la conexión desde el panel: en menos de 30 s el asistente debe perder el acceso.

## 8. Frontend web

```bash
flutter build web --dart-define=API_BASE_URL=https://api.controlsas.com.co
node scripts/csp-web.js --api https://api.controlsas.com.co
```

El segundo comando pone al día el hash de la Content-Security-Policy (ver "Content-Security-Policy" en `docs/actualizacion-web.md`). Sube `build/web` a Hostinger (incluye `.htaccess`). El panel "Integraciones IA" queda en el menú del gerente.
