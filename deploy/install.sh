#!/usr/bin/env bash
# Installation de Jarvis sur le VPS. À relire puis lancer : sudo bash deploy/install.sh
# Idempotent. Touche uniquement : utilisateur jarvis, /opt/jarvis, /etc/jarvis, /var/lib/jarvis,
# trois unités systemd jarvis*, et le port 8444 de « tailscale serve ».
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "À lancer avec sudo." >&2; exit 1; }
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP=/opt/jarvis ; CONF=/etc/jarvis ; DATA=/var/lib/jarvis ; ENVFILE=$CONF/jarvis.env

for f in apps/server/dist/main.js apps/web/dist/index.html node_modules/.bin/codex; do
  [[ -e "$SRC/$f" ]] || { echo "Paquet incomplet : $f manque. Relancer scripts/push.sh depuis le Mac." >&2; exit 1; }
done

# Port 8444 : ne rien écraser.
SERVE="$(tailscale serve status --json)"
CURRENT="$(node -e 'const s=JSON.parse(process.argv[1]||"{}");const k=Object.keys(s.Web||{}).find(k=>k.endsWith(":8444"));console.log(k?s.Web[k].Handlers["/"]?.Proxy??"autre":"")' "$SERVE")"
if [[ -n "$CURRENT" && "$CURRENT" != "http://127.0.0.1:3300" ]]; then
  echo "Le port 8444 de tailscale serve sert déjà « $CURRENT ». Arrêt." >&2; exit 1
fi
if ss -ltnH 'sport = :3300' | grep -q . && ! systemctl is-active --quiet jarvis; then
  echo "Le port 3300 est déjà pris par un autre programme. Arrêt." >&2; exit 1
fi

id jarvis &>/dev/null || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin jarvis
install -d -o jarvis -g jarvis -m 700 "$DATA" "$DATA/codex"
install -d -o root -g root -m 755 "$APP"
install -d -o root -g root -m 700 "$CONF"

rsync -a --delete --chown=root:root "$SRC"/ "$APP"/
chmod -R go-w "$APP"

if [[ ! -f $ENVFILE ]]; then
  HOST="$(tailscale status --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,"")))')"
  ( umask 077
    cat > "$ENVFILE" <<CONF
JARVIS_ACCESS_CODE=$(openssl rand -hex 12)
JARVIS_BACKUP_KEY=$(openssl rand -hex 24)
JARVIS_ALLOWED_ORIGINS=https://$HOST:8444
JARVIS_TZ=Asia/Bangkok
JARVIS_SCHEDULER=on
CONF
  )
fi
chmod 600 "$ENVFILE"

install -m 644 "$APP"/deploy/jarvis.service "$APP"/deploy/jarvis-backup.service "$APP"/deploy/jarvis-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --quiet jarvis jarvis-backup.timer
systemctl restart jarvis
systemctl start jarvis-backup.timer

# Tailnet uniquement. Jamais de Funnel.
tailscale serve --bg --https=8444 http://127.0.0.1:3300

sleep 3
curl -fsS -H 'Host: 127.0.0.1:3300' http://127.0.0.1:3300/api/health && echo
echo "Installé. Étapes suivantes : voir $APP/README.md (connexion Codex, puis les clés)."
