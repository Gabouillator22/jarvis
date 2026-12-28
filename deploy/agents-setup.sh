#!/usr/bin/env bash
# Donne à Jarvis l'accès aux autres agents Hermes. Appelé par install.sh ; relançable seul avec sudo.
# Lit la clé d'API de chaque profil sans rien modifier chez lui, et l'écrit dans /etc/jarvis/jarvis.env (root, 600).
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "À lancer avec sudo." >&2; exit 1; }
ENVFILE=/etc/jarvis/jarvis.env
ROOT=/home/agent/.hermes
BASE=http://127.0.0.1:8642
get() { [[ -f $1 ]] && sed -n "s/^$2=//p" "$1" | tail -1 | tr -d "\"'" || true; }
setvar() { sed -i "/^$1=/d" "$ENVFILE"; printf '%s=%s\n' "$1" "$2" >> "$ENVFILE"; }
JKEY=$(get "$ENVFILE" HERMES_API_KEY)
[[ -n $JKEY ]] || { echo "Hermes n'est pas branché sur Jarvis (lancer d'abord scripts/hermes-setup.sh)."; exit 0; }
HDR=$(mktemp); trap 'rm -f "$HDR"' EXIT; chmod 600 "$HDR"
# La clé passe par un fichier : jamais dans la liste des processus ni à l'écran.
code() { printf 'authorization: Bearer %s\n' "$2" > "$HDR"; curl -s -m 8 -o /dev/null -w '%{http_code}' -H @"$HDR" "$BASE/p/$1/v1/models" || true; }

echo "== Accès aux agents"
for id in edith friday leaddev ultron; do
  VAR=JARVIS_AGENT_KEY_${id^^}
  [[ -d $ROOT/profiles/$id ]] || { echo "$id : profil absent"; continue; }
  found=""
  for key in "$JKEY" "$(get "$ROOT/profiles/$id/.env" API_SERVER_KEY)" "$(get "$ROOT/.env" API_SERVER_KEY)"; do
    [[ -n $key && $(code "$id" "$key") == 200 ]] && { found=$key; break; }
  done
  if [[ -z $found ]]; then echo "$id : aucune clé acceptée, Jarvis ne pourra pas l'appeler"; continue; fi
  if [[ $found == "$JKEY" ]]; then sed -i "/^$VAR=/d" "$ENVFILE"; else setvar "$VAR" "$found"; fi
  echo "$id : accès OK"
done
systemctl restart jarvis
# La passerelle Hermes relit la liste des outils de Jarvis à son redémarrage (tous les profils, quelques secondes).
sleep 20
sudo -u agent -H env XDG_RUNTIME_DIR="/run/user/$(id -u agent)" /home/agent/.local/bin/hermes gateway restart </dev/null 2>&1 | tail -2 || echo "Redémarrage de la passerelle non confirmé"
