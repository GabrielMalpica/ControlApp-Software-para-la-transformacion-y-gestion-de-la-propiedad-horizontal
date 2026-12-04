#!/usr/bin/env bash
# Prepara un VPS Ubuntu 24.04 recién comprado para ControlApp. Se corre UNA vez,
# como root, desde el PC (en la carpeta del repo):
#
#   scp deploy/vps/scripts/preparar-servidor.sh root@<IP>:/root/
#   ssh root@<IP> 'bash /root/preparar-servidor.sh </dev/null'
#
# (No con `bash -s < script`: un comando que lea la entrada se comería el resto
# del script.)
#
# Antes: al comprar el VPS se carga la llave SSH pública del PC (queda en
# /root/.ssh/authorized_keys). Este script la copia al usuario "deploy" y
# después cierra el acceso de root y por contraseña, así que entrar luego es
# `ssh deploy@<IP>`.
#
# Hace: actualizaciones automáticas de seguridad, zona horaria de Bogotá, swap
# de 4 GB, Docker, usuario deploy (grupo docker), SSH solo con llave, firewall
# (22/80/443), fail2ban, llave de solo lectura para clonar el repo y el cron
# del respaldo diario. Se puede volver a correr sin dañar nada.
# Ver docs/despliegue-vps.md, "Primera instalación".
set -euo pipefail

USUARIO="${USUARIO:-deploy}"
HOME_USUARIO="/home/$USUARIO"

if [[ $EUID -ne 0 ]]; then
  echo "Correr como root." >&2
  exit 1
fi
if [[ ! -s /root/.ssh/authorized_keys ]]; then
  echo "root no tiene llave SSH en /root/.ssh/authorized_keys: cargarla antes (si no, quedarías sin acceso)." >&2
  exit 1
fi

echo "== Paquetes del sistema =="
export DEBIAN_FRONTEND=noninteractive
# Sin preguntas por archivos de configuración cambiados (se queda el actual) y
# esperando el candado de apt si las actualizaciones del primer arranque lo tienen.
APT_OPCIONES=(-y -q -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)
apt-get "${APT_OPCIONES[@]}" update
apt-get "${APT_OPCIONES[@]}" upgrade
apt-get "${APT_OPCIONES[@]}" install ca-certificates curl git gnupg ufw fail2ban unattended-upgrades
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
timedatectl set-timezone America/Bogota

echo "== Swap de 4 GB =="
if ! swapon --show | grep -q '/swapfile'; then
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi
sysctl -q -w vm.swappiness=10
echo 'vm.swappiness=10' >/etc/sysctl.d/90-controlapp.conf

echo "== Docker =="
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    >/etc/apt/sources.list.d/docker.list
  apt-get "${APT_OPCIONES[@]}" update
  apt-get "${APT_OPCIONES[@]}" install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker

echo "== Usuario $USUARIO =="
if ! id "$USUARIO" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$USUARIO"
fi
usermod -aG docker "$USUARIO"
install -d -m 700 -o "$USUARIO" -g "$USUARIO" "$HOME_USUARIO/.ssh" "$HOME_USUARIO/respaldos"
touch "$HOME_USUARIO/.ssh/authorized_keys"
# Agrega las llaves de root (la del PC) sin duplicar las que ya estén.
while IFS= read -r llave; do
  [[ -z "$llave" ]] && continue
  grep -qxF "$llave" "$HOME_USUARIO/.ssh/authorized_keys" || echo "$llave" >>"$HOME_USUARIO/.ssh/authorized_keys"
done </root/.ssh/authorized_keys
chown "$USUARIO:$USUARIO" "$HOME_USUARIO/.ssh/authorized_keys"
chmod 600 "$HOME_USUARIO/.ssh/authorized_keys"

echo "== Llave para clonar el repo (deploy key de solo lectura) =="
LLAVE_GITHUB="$HOME_USUARIO/.ssh/github_controlapp"
if [[ ! -f "$LLAVE_GITHUB" ]]; then
  sudo -u "$USUARIO" ssh-keygen -q -t ed25519 -N "" -C "controlapp-vps-deploy-key" -f "$LLAVE_GITHUB"
fi
if ! grep -q 'github_controlapp' "$HOME_USUARIO/.ssh/config" 2>/dev/null; then
  cat >>"$HOME_USUARIO/.ssh/config" <<EOF
Host github.com
  IdentityFile $LLAVE_GITHUB
  IdentitiesOnly yes
EOF
fi
sudo -u "$USUARIO" sh -c "ssh-keyscan -t ed25519 github.com >> '$HOME_USUARIO/.ssh/known_hosts' 2>/dev/null"
sort -u -o "$HOME_USUARIO/.ssh/known_hosts" "$HOME_USUARIO/.ssh/known_hosts"
chown "$USUARIO:$USUARIO" "$HOME_USUARIO/.ssh/config" "$HOME_USUARIO/.ssh/known_hosts"
chmod 600 "$HOME_USUARIO/.ssh/config"

echo "== SSH solo con llave, sin root =="
# sshd se queda con el PRIMER valor que lee y los archivos de sshd_config.d van
# en orden alfabético: "00-" gana sobre el 50-cloud-init.conf de la imagen,
# que suele traer PasswordAuthentication yes.
cat >/etc/ssh/sshd_config.d/00-controlapp.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
EOF
sshd -t
systemctl reload ssh 2>/dev/null || systemctl restart ssh
sshd -T | grep -Ei '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication) '

echo "== Firewall =="
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
systemctl enable --now fail2ban

echo "== Cron del respaldo diario (3:00 a. m.) =="
cat >/etc/cron.d/controlapp-respaldo <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 3 * * * $USUARIO $HOME_USUARIO/controlapp/deploy/vps/scripts/respaldar-bd.sh >> $HOME_USUARIO/respaldos/respaldo.log 2>&1
EOF
chmod 644 /etc/cron.d/controlapp-respaldo

cat <<EOF

Listo. Pasos que siguen (docs/despliegue-vps.md, "Primera instalación"):
 1. Clonar como $USUARIO. El repo es público: por HTTPS, sin llave. Si un
    día pasa a privado, agregar esta deploy key en GitHub (Settings → Deploy
    keys, SIN permiso de escritura) y clonar con git@github.com:...
$(cat "$LLAVE_GITHUB.pub")
 2. ssh $USUARIO@<IP> 'git clone https://github.com/GabrielMalpica/ControlApp-Software-para-la-transformacion-y-gestion-de-la-propiedad-horizontal.git ~/controlapp'
 3. cp ~/controlapp/deploy/vps/.env.example ~/controlapp/deploy/vps/.env
    chmod 600 ~/controlapp/deploy/vps/.env   (y completarlo)
 4. ~/controlapp/deploy/vps/scripts/desplegar.sh
EOF
