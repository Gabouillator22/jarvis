# Brief de revue : faire de ce projet le Jarvis d'Iron Man

## Ta mission
Challenger l'outil en entier (architecture, sécurité, fluidité, voix, interface, utilité réelle), puis proposer un plan priorisé et le mettre en œuvre.
But de Gabriel : un assistant live, proactif, qui travaille pour lui, orienté efficacité et argent. La Forge n'a pas encore de client signé par prospection : ce qui aide l'acquisition passe avant l'esthétique.
Budget : 20 à 30 € par mois au maximum, abonnement ChatGPT comme cerveau.

## Ce qui existe
- Monorepo TypeScript : `apps/web` (Vite, React, three.js, PWA), `apps/server` (Fastify, websocket, SQLite), `packages/shared`.
- Cerveau : Hermes (profil `jarvis`, API `/v1/responses` en flux), Codex `app-server` en secours.
- Toute action sur les comptes passe par la gateway (`apps/server/src/gateway`) : niveaux de droits, clic de validation, journal, méfiance après lecture de contenu tiers.
- Voix : wake word appris sur l'appareil + openWakeWord, transcription du navigateur ou ElevenLabs/OpenAI, voix Kokoro (dans le navigateur), ElevenLabs ou système.
- Accès au Mac : `apps/web/public/companion.mjs`, liste fermée d'actions.
- Hébergé sur un VPS (2 vCPU), accessible par Tailscale seulement. Déploiement : `scripts/push.sh` puis `deploy/install.sh`.
- Vision d'origine : `docs/JARVIS-CODEX-PROMPT-UNIQUE.md`. Plan de proactivité, non construit : `docs/PROACTIVITY-PLAN.md`.

## Mesures (26/12/2026, une seule prise chacune)
Hermes : premier mot 2,9 s sur une réponse simple, 4,0 s avec lecture de l'agenda. Codex seul : 1,1 à 2,9 s.

## Faiblesses connues
1. Notion est branché directement dans Hermes avec ses 66 outils : écritures, déplacements et annulations de réunions **sans clic de validation**, hors de la gateway.
2. La voix Kokoro n'a jamais été écoutée ; le wake word et l'interruption n'ont été essayés qu'avec des voix de synthèse.
3. Proactivité rudimentaire (tâches planifiées). Une alerte mail peut se perdre si l'appel IA échoue ; un onglet oublié coupe les alertes Telegram ; avec Hermes, la pause à 80 % de quota ne s'applique plus.
4. Telegram n'est pas configuré. Endurance n'est pas connecté.
5. Le compagnon Mac ne pilote pas le navigateur (pas de clic dans les pages).
6. Interface en français, réponses de Jarvis en anglais.
7. Pas de CI. 48 tests Vitest : `npm test`, `npm run typecheck`, `npm run build`.

## Règles à respecter
- Aucun secret dans le dépôt ; ne lis aucun `.env` ni `auth.json`.
- Aucun envoi réel (mail, message, invitation) pendant les tests sans accord.
- Sur le VPS, ne touche pas aux autres services ni aux autres profils Hermes. Jamais de Funnel.
- Hors périmètre à garder en tête pour la suite : montre connectée, casque Meta Quest 3S.
