#!/usr/bin/env bash
# Lecture seule : décrit l'installation Hermes sans afficher aucun secret. sudo bash ~/jarvis-release/scripts/hermes-inspect.sh
set -u
[[ $EUID -eq 0 ]] || { echo "À lancer avec sudo." >&2; exit 1; }
OUT=/home/${SUDO_USER:-gabriel}/hermes-inspect.txt
{
  sudo -u agent -H bash -lc '
    cd "$HOME"
    H=$(command -v hermes || echo "$HOME/.local/bin/hermes"); echo "BIN $H"
    for c in "--version" "profile list" "profile create --help" "auth add --help" "tools --help" "tools list --platform api_server" "config --help" "gateway --help" "skills --help"; do
      echo "===== hermes $c"; timeout 30 "$H" $c 2>&1 </dev/null | head -60
    done
    echo "===== profils"; ls -1 .hermes/profiles 2>&1
    echo "===== config (sections sans secret)"
    for f in .hermes/config.yaml .hermes/profiles/*/config.yaml; do
      [ -f "$f" ] || continue
      echo "--- $f"
      awk "/^[A-Za-z_]+:/{show=(\$1 ~ /^(model|platform_toolsets|mcp_servers|gateway|platforms|agent|multiplex_profiles|streaming):/)} show" "$f" \
        | sed -E "s/((key|token|secret|password|authorization|cookie)[A-Za-z_]*[[:space:]]*:).*/\1 <masque>/I" \
        | sed -E "s#(https?://)[^/@[:space:]]+@#\1<masque>@#g" | head -90
    done
    echo "===== noms des variables (sans valeurs)"
    for f in .hermes/.env .hermes/profiles/*/.env; do [ -f "$f" ] && { echo "--- $f"; sed -nE "s/^[[:space:]]*(export[[:space:]]+)?([A-Z][A-Z0-9_]*)=.*/\2/p" "$f"; }; done
  '
} > "$OUT"
chown "${SUDO_USER:-gabriel}" "$OUT"; chmod 600 "$OUT"
echo "Écrit dans $OUT"
