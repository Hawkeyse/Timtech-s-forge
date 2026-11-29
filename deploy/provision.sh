#!/usr/bin/env bash
#
# Provision a fresh Debian 12 / Ubuntu 24.04 box to run TimTech.
#
#   scp -r . root@YOUR_SERVER:/opt/timtech
#   ssh root@YOUR_SERVER 'bash /opt/timtech/deploy/provision.sh'
#
# Safe to run more than once. It installs Node and the bot runtimes, creates an
# unprivileged user to run the platform, generates real secrets, opens the port
# range bots are assigned from, and starts the service under systemd.
#
# On Oracle Cloud it also stands the image's own iptables rules down, which
# would otherwise hold the bot ports shut whatever ufw is told. The VCN
# security list still has to be opened by hand — see deploy/ORACLE-CLOUD.md.
#
# It does NOT set up TLS — do that after you have pointed a domain at the box:
#   apt install -y certbot python3-certbot-nginx
#   certbot --nginx -d yourdomain.com

set -euo pipefail

APP_DIR=${APP_DIR:-/opt/timtech}
APP_USER=${APP_USER:-timtech}
NODE_MAJOR=${NODE_MAJOR:-22}
PORT_RANGE_START=${PORT_RANGE_START:-26000}
PORT_RANGE_END=${PORT_RANGE_END:-26999}

say() { printf '\n\033[1m▸ %s\033[0m\n' "$1"; }

[[ $EUID -eq 0 ]] || { echo "run this as root"; exit 1; }

# Oracle Cloud's free Ampere shape is the box this is most often run on, and it
# needs two things no other host does: its image firewall taken out of the way,
# and a warning that it is ARM. Detect it once, here.
IS_OCI=false
if [[ "$(cat /sys/class/dmi/id/chassis_asset_tag 2>/dev/null || true)" == "OracleCloud.com" ]]; then
  IS_OCI=true
fi

say "Installing packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  ca-certificates curl gnupg git ufw nginx \
  python3 python3-pip python3-venv \
  p7zip-full unrar-free \
  build-essential

# Node from NodeSource — the distro packages lag well behind.
if ! command -v node >/dev/null || [[ "$(node -v | cut -c2- | cut -d. -f1)" -lt "$NODE_MAJOR" ]]; then
  say "Installing Node.js ${NODE_MAJOR}"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y -qq nodejs
fi
echo "  node $(node -v), npm $(npm -v), python $(python3 --version | cut -d' ' -f2)"

# The free Ampere shape is ARM. The platform itself is fine on it, but the
# customer bots this box exists to run may not be.
if [[ "$(uname -m)" == "aarch64" || "$(uname -m)" == "arm64" ]]; then
  cat <<'ARM'

  NOTE  This is an ARM64 machine. TimTech runs here — better-sqlite3 compiles
        against the build-essential installed above — but any customer bot
        whose npm or pip dependencies ship x86-only prebuilt binaries will
        fail at deploy time. Say so on the signup page rather than letting
        people discover it when their first deploy breaks.
ARM
fi

say "Creating the ${APP_USER} user"
# The platform executes customer code. It must not run as root.
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"

say "Installing the application"
mkdir -p "$APP_DIR/data/bots"
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund

say "Writing .env"
if [[ -f "$APP_DIR/.env" ]]; then
  echo "  .env already exists — leaving it alone"
else
  JWT=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  ADMIN_PASS=$(node -e "console.log(require('crypto').randomBytes(9).toString('base64url'))")
  HOSTNAME_GUESS=$(hostname -f 2>/dev/null || hostname)

  cat > "$APP_DIR/.env" <<EOF
NODE_ENV=production
PORT=3000
PUBLIC_URL=http://${HOSTNAME_GUESS}
PUBLIC_HOST=${HOSTNAME_GUESS}

JWT_SECRET=${JWT}
ENCRYPTION_KEY=${KEY}

ADMIN_EMAIL=admin@${HOSTNAME_GUESS}
ADMIN_PASSWORD=${ADMIN_PASS}
ADMIN_NAME=TimTech Admin

RUNTIME=local
BOT_DATA_DIR=${APP_DIR}/data/bots
PORT_RANGE_START=${PORT_RANGE_START}
PORT_RANGE_END=${PORT_RANGE_END}
EOF
  chmod 600 "$APP_DIR/.env"
  echo "  generated fresh secrets"
  echo "  ADMIN PASSWORD: ${ADMIN_PASS}   <-- write this down, it is shown once"
fi

say "Seeding the database"
sudo -u "$APP_USER" env $(grep -v '^#' "$APP_DIR/.env" | xargs -d '\n') node src/db/seed.js || true

chown -R "$APP_USER:$APP_USER" "$APP_DIR/data" "$APP_DIR/.env"

say "Firewall"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
# The range each bot's SERVER_PORT is drawn from.
ufw allow "${PORT_RANGE_START}:${PORT_RANGE_END}/tcp" >/dev/null

# Enable before touching Oracle's rules below. ufw's ruleset replaces the
# filter table wholesale, and OpenSSH is allowed above, so the SSH session
# running this script survives the handover.
ufw --force enable >/dev/null
echo "  opened 80, 443 and ${PORT_RANGE_START}-${PORT_RANGE_END}"

if [[ "$IS_OCI" == true ]]; then
  # Oracle's images carry an iptables ruleset of their own: an INPUT chain that
  # REJECTs everything except 22, written to /etc/iptables/rules.v4 and restored
  # on every boot by netfilter-persistent. ufw has just taken over the live
  # table, but on the next reboot netfilter-persistent would put the REJECT back
  # and the bot ports would close again — with ufw still cheerfully reporting
  # them open. Park the rules and stop the service that restores them.
  say "Oracle Cloud: standing down the image firewall"
  if [[ -f /etc/iptables/rules.v4 ]]; then
    mv /etc/iptables/rules.v4 /etc/iptables/rules.v4.pre-timtech
    echo "  moved rules.v4 -> rules.v4.pre-timtech"
  fi
  if [[ -f /etc/iptables/rules.v6 ]]; then
    mv /etc/iptables/rules.v6 /etc/iptables/rules.v6.pre-timtech
    echo "  moved rules.v6 -> rules.v6.pre-timtech"
  fi
  systemctl disable --now netfilter-persistent >/dev/null 2>&1 || true
  systemctl mask netfilter-persistent >/dev/null 2>&1 || true
  echo "  netfilter-persistent disabled — ufw owns the firewall now"

  cat <<WARN

  ⚠  That is only the host half. Oracle also blocks these ports at the VCN,
     which can only be opened from the console:

       Networking -> Virtual Cloud Networks -> your VCN -> Security Lists
       -> Default Security List -> Add Ingress Rules

     Stateless: no.  Source: 0.0.0.0/0.  IP protocol: TCP.
     Destination port ranges: 80 , 443 , ${PORT_RANGE_START}-${PORT_RANGE_END}

     Until that is done this box answers on 22 and nothing else, however
     healthy the rest of this script's output looks.
WARN
fi

say "systemd service"
sed "s|/opt/timtech|${APP_DIR}|g; s|User=timtech|User=${APP_USER}|; s|Group=timtech|Group=${APP_USER}|" \
  "$APP_DIR/deploy/timtech.service" > /etc/systemd/system/timtech.service
systemctl daemon-reload
systemctl enable --now timtech
sleep 3
systemctl --no-pager --lines=8 status timtech || true

say "nginx"
if [[ ! -f /etc/nginx/sites-available/timtech ]]; then
  # A plain HTTP proxy to begin with; certbot rewrites this when you add TLS.
  cat > /etc/nginx/sites-available/timtech <<'EOF'
server {
  listen 80 default_server;
  server_name _;
  client_max_body_size 256m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade           $http_upgrade;
    proxy_set_header Connection        "upgrade";
    proxy_read_timeout 600s;
    proxy_send_timeout 600s;
    proxy_buffering off;
  }
}
EOF
  ln -sf /etc/nginx/sites-available/timtech /etc/nginx/sites-enabled/timtech
  rm -f /etc/nginx/sites-enabled/default
fi
nginx -t && systemctl reload nginx

say "Done"
IP=$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || echo "your-server-ip")

OCI_STEP=""
if [[ "$IS_OCI" == true ]]; then
  OCI_STEP="
    0. Open 80, 443 and ${PORT_RANGE_START}-${PORT_RANGE_END} as ingress rules in the VCN
       security list, in the Oracle console. Nothing below is reachable until
       that is done."
fi

cat <<EOF

  TimTech is running.

    Dashboard   http://${IP}/app
    Health      http://${IP}/api/health
    Logs        journalctl -u timtech -f

  Next:${OCI_STEP}
    1. Point a domain at ${IP}, then set PUBLIC_URL and PUBLIC_HOST in .env.
    2. certbot --nginx -d yourdomain.com     (TLS — do this before taking payments)
    3. Set PAYSTACK_SECRET_KEY in .env, or checkout stays on the mock gateway.
    4. Back up ${APP_DIR}/data/timtech.db on a schedule. It is the whole business.
    5. Once strangers are paying you, set RUNTIME=docker so each bot gets a
       container with real memory and CPU ceilings instead of a bare process.

EOF
