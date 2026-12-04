# Despliegue del backend en el VPS (Contabo)

El backend (API + MCP) corre en un VPS de costo fijo en lugar de Railway, que
cobraba por uso. La web y la descarga del APK siguen en Hostinger
(`docs/actualizacion-web.md`, `docs/app-android-sin-conexion.md`).

## Resumen

| Pieza | Dónde |
|---|---|
| VPS | Contabo Cloud VPS 4 (4 vCPU, 8 GB RAM, 100 GB SSD), región US East, Ubuntu 24.04, usuario `deploy` |
| API | `https://api.controlsas.com.co` → contenedor `api` (puerto interno 4000) |
| MCP | `https://mcp.controlsas.com.co` (conector: `…/mcp`) → contenedor `mcp` (3100) |
| Base | Contenedor `postgres` (PostgreSQL 18), solo en `127.0.0.1:5432` del VPS |
| Redis | Contenedor `redis`, sin puerto publicado ni persistencia (caché y límites) |
| HTTPS | Contenedor `caddy` (Let's Encrypt automático), único con puertos públicos (80/443) |
| Respaldos | Cada noche a las 3:00, cifrados, en `~/respaldos` (7) y en Drive (30 días) |
| Archivos | `Dockerfile` (raíz), `deploy/vps/` (compose, Caddyfile, `.env.example`, scripts) |

El `.env` de producción vive solo en el VPS: `~/controlapp/deploy/vps/.env`
(permisos 600, nunca en git). Plantilla: `deploy/vps/.env.example`.

### Capacidad

Medido en Railway (nov-2026): API ~0,8 GB estable, Postgres ~0,25 GB (base de
103 MB), Redis 8 MB, CPU casi en cero, unas 180 peticiones a la API cada 12 h.
En reposo el VPS usa ~1,5 GB de 8: quedan para los informes PDF con fotos, el
OCR de comprobantes y para compilar la imagen en el propio VPS (TypeScript
pide hasta 4 GB; hay 4 GB de swap de respaldo).

Cuándo subir a Cloud VPS 6 (12 GB, 6 vCPU, desde el panel de Contabo, sin
reinstalar): si `docker stats` o `free -h` muestran la RAM por encima del 70 %
de forma sostenida, o la CPU alta en horas de trabajo.

El MCP tiene una fuga de memoria (en Railway subía hasta 4 GB). Mientras se
corrige, su contenedor tiene tope de 768 MB: si lo alcanza, Docker lo
reinicia (unos segundos sin MCP) en vez de llenar el VPS.

## Cómo se suben los cambios

- **Backend:** `git push` a `main` con cambios en `contorlapp_backend/`,
  `Dockerfile` o `deploy/vps/` → la acción **"Desplegar backend (VPS)"** entra
  por SSH y corre `deploy/vps/scripts/desplegar.sh`:
  1. Trae `origin/main` y compila la imagen mientras la versión actual sigue atendiendo.
  2. Recrea `api` y `mcp`. La API aplica las migraciones al arrancar (`prisma migrate deploy`).
  3. Espera `/readyz` de la API y `/healthz` del MCP. Si no responden, vuelve sola a la imagen anterior y la acción falla.

  Hay unos 10–20 s sin API por despliegue. La app Android guarda cierres y
  asistencias en su cola mientras tanto.
- **Volver atrás:** Actions → "Desplegar backend (VPS)" → Run workflow →
  `rollback`, o por SSH `~/controlapp/deploy/vps/scripts/desplegar.sh --rollback`.
  Ojo: el rollback cambia el código, no deshace migraciones. Las migraciones
  que solo agregan cosas no molestan a la versión anterior. Si una migración
  borra o renombra, hay que pensarlo antes de desplegar.
- **Web + APK:** igual que siempre: Actions → "App Android y web" → Run workflow
  (ya apunta a `https://api.controlsas.com.co` y comprueba que responda antes
  de compilar). Si un cambio toca backend y front, primero el push (backend) y
  después la web y la app.

## Operación diaria

Todo desde `ssh deploy@<IP>` y `cd ~/controlapp/deploy/vps`:

| Para | Comando |
|---|---|
| Ver estado | `docker compose ps` |
| Logs de la API (en vivo) | `docker compose logs -f --tail=100 api` |
| Logs del MCP / Caddy | `docker compose logs --tail=100 mcp` / `caddy` |
| Memoria y CPU por contenedor | `docker stats --no-stream` |
| Disco y RAM del VPS | `df -h /` y `free -h` |
| Reiniciar la API | `docker compose restart api` |
| Apagar el MCP (kill switch total) | `docker compose stop mcp` (volver: `docker compose up -d mcp`) |
| Cambiar una variable | editar `.env` y `docker compose up -d --force-recreate api mcp` |
| Consola SQL | `docker compose exec postgres psql -U controlapp` |

Los logs se rotan solos (10 MB × 5 por contenedor). Las actualizaciones de
seguridad de Ubuntu se instalan solas; un reinicio del VPS levanta todo solo
(`restart: unless-stopped`).

### Scripts contra la base de producción

Lo que antes era `railway run …`: abrir un túnel SSH y apuntar `DATABASE_URL`
a él. En una terminal del PC (no usar el puerto 55432, que Windows reserva):

```bash
ssh -N -L 15432:127.0.0.1:5432 deploy@<IP>
```

Y en otra, desde `contorlapp_backend` (la contraseña es `POSTGRES_PASSWORD` del `.env` del VPS):

```bash
DATABASE_URL="postgresql://controlapp:<contraseña>@localhost:15432/controlapp" npx tsx scripts/mcp-gerente.ts listar
```

Lo mismo para `mcp:gerente`, `mcp:config` y los scripts de migración de
datos: primero simulación, `--apply` solo con aprobación.

## Respaldos

`deploy/vps/scripts/respaldar-bd.sh` corre cada día a las 3:00 (cron
`/etc/cron.d/controlapp-respaldo`; registro en `~/respaldos/respaldo.log`):

1. Hace `pg_dump -Fc` dentro del contenedor de Postgres.
2. Cifra el volcado con gpg (AES256) y la clave `RESPALDO_CLAVE` del `.env`. **Esa clave también va en el gestor de contraseñas de la empresa: sin ella los respaldos no sirven.**
3. Deja la copia en `~/respaldos`, donde se guardan las últimas 7.
4. Lo sube a Drive, a la carpeta `DRIVE_RESPALDOS_ROOT_ID`, con `dist/herramientas/respaldosDrive.js` (código en `contorlapp_backend/src/herramientas/respaldosDrive.ts`). Allá borra los de más de 30 días, nunca el más reciente.
5. Opcional: si `RESPALDO_PING_URL` está definida (un chequeo gratis de healthchecks.io), avisa ahí. Si una noche no llega el aviso, el monitor manda un correo.

La carpeta de Drive la crea y la ve solo la cuenta de servicio (no se
comparte). Por eso se lista y se descarga con la misma herramienta.

Crear la carpeta (una vez, en el VPS, después del primer despliegue):

```bash
docker compose run --rm --no-deps -T api node /app/contorlapp_backend/dist/herramientas/respaldosDrive.js crear-carpeta
```

Copiar el id que muestra a `DRIVE_RESPALDOS_ROOT_ID` en el `.env`.

Probar a mano: `~/controlapp/deploy/vps/scripts/respaldar-bd.sh`.

### Restaurar

Listar y bajar un respaldo de Drive (en el VPS; en el PC sirve
`npx tsx src/herramientas/respaldosDrive.ts …` con las mismas variables):

```bash
docker compose run --rm --no-deps -T api node /app/contorlapp_backend/dist/herramientas/respaldosDrive.js listar
```
```bash
docker compose run --rm --no-deps -T -v ~/respaldos:/respaldos api node /app/contorlapp_backend/dist/herramientas/respaldosDrive.js descargar <nombre> /respaldos
```

Restaurar en una base aparte (`controlapp_restaurada`) y ver conteos:

```bash
~/controlapp/deploy/vps/scripts/restaurar-bd.sh ~/respaldos/<nombre>
```

Devolver producción a un respaldo (detiene la API y el MCP, pide escribir
`REEMPLAZAR`): `restaurar-bd.sh <archivo> --sobre-produccion`.

**Prueba mensual:** restaurar el respaldo de la noche en la base aparte,
comparar los conteos con producción y borrarla:

```bash
docker compose exec postgres dropdb -U controlapp controlapp_restaurada
```

Si el VPS se pierde del todo: VPS nuevo → "Primera instalación" → bajar el
último respaldo de Drive desde el PC → `scp` → `restaurar-bd.sh … --sobre-produccion`.

## Monitoreo

- Monitores gratis en UptimeRobot (o similar), alerta por correo:
  - `https://api.controlsas.com.co/healthz`: la API vive.
  - `https://api.controlsas.com.co/readyz`: la base responde. Si Redis cae, también da 503 aunque la app siga funcionando en modo degradado.
  - `https://mcp.controlsas.com.co/healthz`
- Respaldo: `RESPALDO_PING_URL` (healthchecks.io, plan gratis).
- Cada mes: `df -h /` (disco), `docker stats --no-stream` y la prueba de restauración.

## Primera instalación

1. **Comprar** Contabo Cloud VPS 4, región US East, imagen Ubuntu 24.04, y
   cargar la llave SSH pública del PC en el formulario. La contraseña de root
   no se usa.
2. **Preparar** (desde el PC, en la carpeta del repo):
   ```bash
   scp deploy/vps/scripts/preparar-servidor.sh root@<IP>:/root/
   ssh root@<IP> 'bash /root/preparar-servidor.sh </dev/null'
   ```
   Si al final queda `/var/run/reboot-required` (kernel nuevo), reiniciar
   desde el panel de Contabo: `deploy` no tiene `sudo` y `root` ya no entra
   por SSH.
   Instala Docker, crea `deploy`, deja SSH solo con llave y sin root, firewall
   22/80/443, fail2ban, actualizaciones automáticas, swap de 4 GB, zona
   horaria de Bogotá y el cron del respaldo. Al final muestra una llave pública.
3. **Clonar.** El repo es público, así que va por HTTPS y sin llave:
   ```bash
   ssh deploy@<IP> 'git clone https://github.com/GabrielMalpica/ControlApp-Software-para-la-transformacion-y-gestion-de-la-propiedad-horizontal.git ~/controlapp'
   ```
4. **Si el repo pasa a privado,** `git fetch` deja de funcionar y los
   despliegues fallan. Para seguir:
   - Agregar la llave pública que imprimió el paso 2 como deploy key **sin**
     permiso de escritura: GitHub → repo → Settings → Deploy keys. Solo la ve
     el dueño del repo.
   - Cambiar el remoto en el VPS: `git -C ~/controlapp remote set-url origin
     git@github.com:GabrielMalpica/<repo>.git`.
   - Los scripts tienen el bit de ejecución en git (`100755`). Si un script
     nuevo se sube desde Windows sin ese bit, el cron y la llave de Actions no
     lo pueden ejecutar: `git update-index --chmod=+x <script>`.
5. **`.env`:** desde el PC, con la CLI de Railway enlazada, generarlo con las
   variables de producción (no muestra valores; incluye `POSTGRES_PASSWORD` y
   `RESPALDO_CLAVE` nuevas):
   ```bash
   node deploy/vps/scripts/variables-railway.js --salida <carpeta-fuera-del-repo>/controlapp.env
   scp <carpeta>/controlapp.env deploy@<IP>:~/controlapp/deploy/vps/.env
   ```
   Después: borrar la copia local, `chmod 600 ~/controlapp/deploy/vps/.env` en
   el VPS y guardar `RESPALDO_CLAVE` en el gestor de contraseñas. El MCP lee el
   mismo `.env`, así que tiene `GOOGLE_CREDENTIALS` para las fotos de Plan
   Esperanza.
6. **Primer despliegue:** `~/controlapp/deploy/vps/scripts/desplegar.sh`
   (crea la base vacía y aplica las migraciones). Luego crear la carpeta de
   respaldos (ver "Respaldos").
7. **Llave de GitHub Actions** (en el PC):
   ```bash
   ssh-keygen -t ed25519 -N "" -C "github-actions-deploy" -f <carpeta>/vps_actions
   ```
   En el VPS, agregar a `~/.ssh/authorized_keys` una línea que obliga a esa
   llave a solo poder desplegar:
   ```
   command="/home/deploy/controlapp/deploy/vps/scripts/desplegar.sh",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty ssh-ed25519 AAAA… github-actions-deploy
   ```
   Secretos del repo (Settings → Secrets and variables → Actions):
   - `VPS_HOST`: la IP.
   - `VPS_USUARIO`: `deploy`.
   - `VPS_LLAVE_SSH`: el contenido de `vps_actions`, la privada. Después se borra del PC.
   - `VPS_KNOWN_HOSTS`: la salida de `ssh-keyscan -t ed25519 <IP>`.

## Migración desde Railway (una vez)

Railway no deja desplegar mientras haya una factura pendiente. Por eso no se
pasa primero a dominios propios sobre Railway: los dominios nuevos apuntan
directo al VPS. Railway sigue atendiendo con lo que ya tiene (commit
`1368025`, 21-nov) hasta la noche del corte.

- Los APK instalados tienen compilada la URL de Railway, pero no hace falta
  que esa URL siga viva.
  - La app revisa `descargas/android.json` en Hostinger (no en la API), y con
    `minimaVersionCode` obliga a actualizar.
  - La APK nueva usa `api.controlsas.com.co`.
  - Lo que un operario cierre sin señal se queda en la cola del teléfono y
    sale hacia el VPS al actualizar. Android conserva los datos porque la
    firma y el `applicationId` son los mismos.
- El primer arranque en el VPS publica todo lo que Railway no alcanzó a
  desplegar desde el 21-nov (piscinas, cotizaciones, expediente laboral,
  arreglos) y aplica sus migraciones sobre la copia de la base. La web y la
  APK se publican esa misma noche desde `main`, así que quedan al día con la
  API.
- Hay una copia local de la base del 2026-12-04 (`pg_dump -Fc`, probada
  restaurándola) en el PC de desarrollo, fuera de OneDrive. Tiene datos
  personales: borrarla cuando el VPS ya tenga sus propios respaldos.

### Fase 1: montar el VPS (Railway sigue atendiendo)

1. Hacer "Primera instalación", pasos 1 a 7.
2. En Hostinger (hPanel → Dominios → DNS de `controlsas.com.co`), crear
   registros **A** `api` y `mcp` con la IP del VPS y TTL 300.
   - Nadie usa todavía esos nombres, así que no afecta a nadie, y Caddy saca
     los certificados solo.
   - **No crear registros AAAA (IPv6)**: Docker atiende IPv6 con un proxy
     que oculta la IP real del cliente, y los límites de peticiones por IP
     dejarían de servir.
3. Ensayo con una copia real de la base, sin tocar Railway:
   ```bash
   railway run --service Postgres-eee4 -- bash -c 'printf %s "$DATABASE_PUBLIC_URL"' | ssh deploy@<IP> '~/controlapp/deploy/vps/scripts/importar-desde-railway.sh'
   ```
   Muestra los conteos de Railway y del VPS para comparar. Después, comprobar
   `https://api.controlsas.com.co/readyz`, `https://mcp.controlsas.com.co/healthz`
   y las migraciones en `docker compose logs api`.
4. Probar un respaldo y su restauración ("Respaldos").

### Fase 2: corte (de noche, unos 45 minutos)

1. Avisar ese día: durante el corte la app no responde. En Android se puede
   seguir cerrando tareas y marcando asistencia; se envían después.
2. Congelar Railway para que nadie escriba en la base vieja.
   - Lo normal: Railway → `thriving-empathy` y `controlapp-mcp` → detener el
     despliegue.
   - Si Railway no lo deja por la deuda: dejar la base en solo lectura y
     cerrar las conexiones abiertas (se deshace con `= off`):
     ```bash
     railway run --service Postgres-eee4 -- bash -c 'psql "$DATABASE_PUBLIC_URL" -c "ALTER DATABASE railway SET default_transaction_read_only = on" -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()"'
     ```
3. Repetir la copia de la Fase 1, paso 3. El script reemplaza la base del
   ensayo y vuelve a comparar los conteos.
4. Actions → "App Android y web" → Run workflow, con la URL por defecto
   (`https://api.controlsas.com.co`) y `minima_version_code` igual a la
   versión que se publica. Publica la web y la APK, y cada teléfono pide
   actualizar al abrir la app.
5. En el `wp-config.php` de la tienda, cambiar a `https://api.controlsas.com.co`:
   - `CONTROLAPP_WEB_URL`.
   - `CONTROLAPP_PAGOS_URL`, si existe.
   - Si algún día se configuran los webhooks de WooCommerce o Factus Pay, ya
     van con esa URL.
6. Cada gerente reconecta su Claude o ChatGPT **una vez**, con la URL
   `https://mcp.controlsas.com.co/mcp` (`docs/mcp/despliegue.md`, paso 6).
7. Comprobar:
   - Web: entrar (cada quien entra una vez, porque la cookie era del host anterior).
   - App Android: actualizar, cerrar una tarea con foto y revisar la marca de agua y Drive; asistencia QR.
   - Informe PDF y OCR de un comprobante.
   - Conector MCP de un gerente.
   - Un `git push` pequeño que dispare "Desplegar backend (VPS)".
8. Redis no se copia: es caché y límites. Las sesiones siguen vivas porque
   `SesionRefresh` está en la base y `JWT_SECRET` es el mismo.
9. Dejar Railway detenido, sin borrar, una o dos semanas. Después borrar los
   servicios (incluidos Postgres y Redis) y cancelar el plan.
10. Con la web y la API ya en el mismo sitio (`controlsas.com.co`), se puede
    pasar a `AUTH_COOKIE_SAMESITE=lax` y `JWT_WEB_MINUTOS=15` en el `.env`
    (`docs/mcp/despliegue.md`, paso 1).

## Seguridad

- SSH solo con llave, sin root (`/etc/ssh/sshd_config.d/00-controlapp.conf`), fail2ban y firewall 22/80/443.
- Docker publica sus puertos por fuera de ufw: por eso solo Caddy publica (80/443) y Postgres queda en `127.0.0.1`. No agregar `ports:` a la API, el MCP ni Redis.
- La API y el MCP confían en un salto de proxy (`trust proxy 1`). Caddy reemplaza las cabeceras `X-Forwarded-*` que manda el cliente, así los límites por IP ven la IP real. Probado: un `X-Forwarded-For` falso no llega al log de acceso. Solo registros A en el DNS, sin AAAA (ver el corte).
- La llave de GitHub Actions solo puede correr `desplegar.sh` (comando forzado). La deploy key del repo es de solo lectura.
- Secretos: solo en el `.env` del VPS y en el gestor de contraseñas. `variables-railway.js` los pasa sin mostrarlos.
