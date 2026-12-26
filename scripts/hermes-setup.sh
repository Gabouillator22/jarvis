#!/usr/bin/env bash
# Branche Jarvis sur le profil Hermes « jarvis ». sudo bash ~/jarvis-release/scripts/hermes-setup.sh
# Modifie uniquement ce profil et /etc/jarvis/jarvis.env, puis redémarre la passerelle Hermes (tous les profils, quelques secondes).
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "À lancer avec sudo." >&2; exit 1; }
ENVFILE=/etc/jarvis/jarvis.env
P=/home/agent/.hermes/profiles/jarvis
H=/home/agent/.local/bin/hermes
URL=http://127.0.0.1:8642/p/jarvis
OUT=/home/${SUDO_USER:-gabriel}/hermes-setup.txt
[[ -d $P && -f $ENVFILE ]] || { echo "Profil jarvis ou $ENVFILE introuvable." >&2; exit 1; }
: > "$OUT"; chown "${SUDO_USER:-gabriel}" "$OUT"; chmod 600 "$OUT"
say() { echo "$*" | tee -a "$OUT"; }
agent() { sudo -u agent -H env XDG_RUNTIME_DIR="/run/user/$(id -u agent)" "$@"; }
hj() { agent "$H" -p jarvis "$@" </dev/null 2>&1 | tail -3 | tee -a "$OUT"; }
get() { sed -n "s/^$2=//p" "$1" | tail -1; }

KEY=$(get "$ENVFILE" HERMES_API_KEY); [[ -n $KEY ]] || KEY=$(openssl rand -hex 32)
MCP=$(get "$ENVFILE" JARVIS_MCP_TOKEN); [[ -n $MCP ]] || MCP=$(openssl rand -hex 32)

# Secrets écrits par stdin : jamais dans la liste des processus ni à l'écran.
setvar() { sed -i "/^$2=/d" "$1"; printf '%s=%s\n' "$2" "$3" >> "$1"; }
for pair in "HERMES_URL $URL" "HERMES_API_KEY $KEY" "JARVIS_MCP_TOKEN $MCP"; do setvar "$ENVFILE" ${pair% *} "${pair#* }"; done
agent test -f "$P/.env" || agent install -m 600 /dev/null "$P/.env"
agent sed -i '/^API_SERVER_KEY=/d;/^JARVIS_MCP_TOKEN=/d' "$P/.env"
printf 'API_SERVER_KEY=%s\nJARVIS_MCP_TOKEN=%s\n' "$KEY" "$MCP" | agent tee -a "$P/.env" >/dev/null

agent test -f "$P/config.yaml.avant-jarvis" || agent cp -p "$P/config.yaml" "$P/config.yaml.avant-jarvis"
say "== Jarvis (jeton fixe pour ses outils)"
systemctl restart jarvis; sleep 35   # le temps de charger les connecteurs
say "== Profil Hermes jarvis"
hj config set mcp_servers.jarvis-gateway.url http://127.0.0.1:3300/mcp
hj config set mcp_servers.jarvis-gateway.headers.Authorization 'Bearer ${JARVIS_MCP_TOKEN}'
# Outils envoyés directement au modèle : sans ça, Hermes les cherche avant de s'en servir.
hj config set tools.tool_search.enabled off
# Jarvis lit des mails et le web : ni terminal, ni fichiers, ni code sur le serveur.
hj tools disable --platform api_server terminal file code_execution browser cronjob connections mobile_device image_gen
# Notion est branché en direct, sans le clic de validation de Jarvis : lecture et création seulement.
if grep -q '^  notion:' "$P/config.yaml"; then
  agent python3 -I - "$P/config.yaml" notion notion-search notion-fetch notion-create-pages notion-query-data-sources < "$(dirname "${BASH_SOURCE[0]}")/mcp-include.py" | tee -a "$OUT"
fi
say "== Redémarrage de la passerelle Hermes"
agent "$H" gateway restart </dev/null 2>&1 | tail -4 | tee -a "$OUT" || say "Redémarrage non confirmé"

HDR=$(mktemp); trap 'rm -f "$HDR"' EXIT; chmod 600 "$HDR"
printf 'authorization: Bearer %s\ncontent-type: application/json\n' "$KEY" > "$HDR"
CODE=000
for _ in $(seq 20); do CODE=$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H @"$HDR" "$URL/v1/models" || true); [[ $CODE == 200 ]] && break; sleep 3; done
say "API Hermes jarvis : $CODE"
say "== Outils actifs"
agent "$H" -p jarvis tools list --platform api_server </dev/null 2>&1 | grep -E 'enabled|jarvis' | tee -a "$OUT" || true
if [[ $CODE != 200 ]]; then say "Hermes ne répond pas : Jarvis reste sur Codex."; exit 1; fi

ask() {
  say "== $1"
  curl -sN -m 90 -H @"$HDR" -d "{\"input\":\"$1\",\"stream\":true,\"model_options\":{\"reasoning_effort\":\"low\"}}" "$URL/v1/responses" \
    | python3 -I -c '
import sys,json,time
t=time.time(); first=None; text=""; tools=[]
for l in sys.stdin:
    if not l.startswith("data:"): continue
    try: e=json.loads(l[5:])
    except Exception: continue
    if e.get("type")=="response.output_text.delta":
        first=first or time.time()-t; text+=e["delta"]
    i=e.get("item") or {}
    if e.get("type")=="response.output_item.added" and i.get("type")=="function_call": tools.append(i.get("name"))
    if e.get("type")=="response.failed": text="ECHEC "+json.dumps(e)[:300]
print(f"premier mot {first or -1:.1f}s, total {time.time()-t:.1f}s, outils {tools}: {text[:200]}")
' | tee -a "$OUT"
}
ask "Reply with exactly: ready"
ask "Use the jarvis gateway calendar tool and tell me only the number of events today."

setvar "$ENVFILE" JARVIS_BRAIN hermes
systemctl restart jarvis; sleep 3
curl -fsS -H 'Host: 127.0.0.1:3300' http://127.0.0.1:3300/api/health | tee -a "$OUT"; echo
say "Jarvis utilise Hermes (Codex en secours)."
