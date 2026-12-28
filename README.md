# Jarvis

Assistant personnel : page PWA (« Hey Jarvis », orbe, chat) → un service Node → `codex app-server` (abonnement ChatGPT) → gateway MCP → connecteurs. SQLite pour la mémoire. Accès par le tailnet uniquement. Spécification : `docs/`.

## Local
```bash
npm ci && npm run build && npm start   # http://localhost:3300
npm run typecheck && npm test
```
Données et secrets : `~/.jarvis/` (jamais dans le dépôt). Saisir une clé : `node scripts/set-secret.mjs NOM`.

## VPS
1. Mac : `bash scripts/push.sh`
2. VPS : `sudo bash ~/jarvis-release/deploy/install.sh` (utilisateur `jarvis`, service systemd, port 8444 du tailnet, sauvegarde 03 h 30).
3. Connexion ChatGPT propre au VPS :
   `sudo -u jarvis -H sh -c 'cd /var/lib/jarvis && CODEX_HOME=/var/lib/jarvis/codex /opt/jarvis/node_modules/.bin/codex login --device-auth'`
4. Clés : `sudo node /opt/jarvis/scripts/set-secret.mjs NOM /etc/jarvis/jarvis.env`, puis `sudo systemctl restart jarvis`.

| Fonction | Variables | Où les obtenir |
|---|---|---|
| Agents Hermes (Edith, Friday, Leaddev, Ultron) | `JARVIS_AGENT_KEY_*`, posées par `deploy/agents-setup.sh` | rien à saisir |
| Endurance | `ENDURANCE_MCP_TOKEN` | jeton brut de `scripts/create-access.mjs` (dépôt Endurance) |
| Transcription | `OPENAI_API_KEY` | platform.openai.com, avec un plafond de 4 $/mois réglé dans la console |
| Voix | `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | elevenlabs.io (Starter) ; choisir avec `scripts/voices.mjs` |
| Gmail, Agenda | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, puis `scripts/google-auth.mjs` | Google Cloud : APIs Gmail et Calendar, client « Application de bureau », statut **production** (sinon expire en 7 jours) |
| CRM | `AIRTABLE_TOKEN`, `AIRTABLE_BASE_IDS` | jeton limité aux bases utiles (`data.records:read/write`, `schema.bases:read`) |
| Notion | `NOTION_TOKEN` | intégration limitée aux pages partagées |
| Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_ID` | @BotFather ; identifiant via `scripts/telegram-id.mjs` |

Wake word : « Réglages voix » apprend « Hey Jarvis » sur la voix de Gabriel (le modèle d'origine rate l'accent français). Empreintes gardées dans le navigateur, à refaire par appareil. Sans clé OpenAI, la transcription passe par le navigateur (Chrome envoie l'audio à Google).

Une clé absente : le connecteur s'affiche « non connecté », le reste marche.

## Droits
- Lire : direct. Écrire chez soi : direct, journalisé, annulable quand l'outil le permet. Engager Gabriel : carte orange, clic, empreinte du contenu, une seule exécution. Payer, supprimer, déployer : aucun outil.
- Après lecture d'un mail, d'une page web ou d'une invitation externe, même les écritures internes du tour attendent un clic.
- Limites connues : les fiches Airtable et Notion sont signalées au modèle comme données, sans déclencher cette règle ; la recherche web de Codex pourrait faire sortir une information dans une requête si une page hostile trompait le modèle.

## Ajouter un connecteur
Un fichier dans `apps/server/src/gateway/connectors/` qui exporte une `ConnectorFactory` (voir `notion.ts`). Rien d'autre à modifier.

## Exploitation
```bash
journalctl -u jarvis -n 50 --no-pager
sudo systemctl start jarvis-backup && sudo ls /var/lib/jarvis/backups
```
Restaurer dans un dossier vide (remplacer `FICHIER`) :
```bash
sudo systemd-run --pty --uid=jarvis -p EnvironmentFile=/etc/jarvis/jarvis.env -E JARVIS_DATA_DIR=/var/lib/jarvis -E JARVIS_ENV_FILE=/dev/null /usr/bin/node /opt/jarvis/apps/server/dist/backup.js restore /var/lib/jarvis/backups/FICHIER /var/lib/jarvis/restore
```
Les sauvegardes restent sur le VPS : garder une copie de la clé ailleurs.

Modèles : `JARVIS_MODEL_FAST`, `JARVIS_MODEL_DEEP`. Prix et plafonds : `apps/server/prices.json`. Repli API (désactivé) : `JARVIS_BRAIN=api`. Mode Live : interface seule, désactivé (`live.ts`).
Le modèle openWakeWord `hey_jarvis` est sous licence CC BY-NC-SA 4.0 : usage personnel seulement.

## Menu Connexions

Bouton « Connexions » dans la page : Google (Gmail, Agenda, Drive), GitHub, Airtable, Notion, Endurance, Stripe (lecture seule), Telegram, OpenAI, ElevenLabs. Les clés sont écrites dans `connections.json` (mode 600) sur le serveur, ne reviennent jamais au navigateur et ne sont pas dans la sauvegarde. Sans code d'accès, tout appareil du tailnet et tout programme du VPS peut les remplacer.

## Initiative

Brief, relances, garde-fou argent, bilan, fiche avant appel, et veille toutes les 30 min entre 8 h et 22 h (mails importants, GitHub). Le modèle n'est appelé que s'il y a du nouveau. `JARVIS_WATCH_MINUTES=0` coupe la veille.
