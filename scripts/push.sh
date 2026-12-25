#!/usr/bin/env bash
# Depuis le Mac : construit, envoie le paquet dans ~/jarvis-release sur le VPS, installe les dépendances. Aucun sudo.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
HOST="${JARVIS_VPS:-gabriel@179.197.243.57}"
npm run build
SEED=apps/server/profile.seed.md; [[ -f $SEED ]] || SEED=
rsync -azR --delete --exclude '*.map' \
  package.json package-lock.json README.md deploy scripts \
  packages/shared/package.json packages/shared/dist \
  apps/server/package.json apps/server/prices.json apps/server/migrations apps/server/dist \
  apps/web/package.json apps/web/dist $SEED \
  "$HOST:jarvis-release/"
ssh "$HOST" 'cd ~/jarvis-release && npm ci --omit=dev --workspace=@jarvis/server --workspace=@jarvis/shared --include-workspace-root --no-audit --no-fund'
echo "Paquet prêt. Sur le VPS : sudo bash ~/jarvis-release/deploy/install.sh"
