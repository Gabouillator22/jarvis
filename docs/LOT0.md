# Lot 0 : prérequis (25/12/2026)

## Mesuré sur le Mac
| Test | Résultat |
|---|---|
| `codex-cli 0.154.0`, `account/read` | connexion `chatgpt`, offre `plus` |
| `model/list` | `gpt-6-astra`, `gpt-5.6-luna` |
| Quota au test | 4 % (5 h), 29 % (semaine) |
| Verrouillage app-server | shell, plugins, apps désactivés ; autres serveurs MCP désactivables (0 outil) |
| Chat réel via la gateway MCP | outil `memory_remember` appelé, 1er mot 8,8 s à froid avec outil, 1,5 s fil chaud |

`~/.codex/config.toml` n'a pas été modifié (il indique toujours `gpt-6.2-astra`) : Jarvis passe le modèle explicitement.

## VPS (lecture seule)
Ubuntu 26.04, Node 22.22.1 (SQLite + FTS5 intégrés : on le garde au lieu de Node 24), 5,6 Go disponibles.
Port 3300 libre, 8444 libre. `tailscale serve` : 443 → 3100, 8443 → 3200 (inchangés). Codex absent : installé avec les dépendances de Jarvis.

## Authentification
La voie retenue est celle de la spécification : `codex login --device-auth` sous l'utilisateur `jarvis`, sans copier `auth.json`.
Réserve : les pages « ChatGPT plan usage » (developers.openai.com/siwc/token-sharing-open-source) visent les apps open source
hébergées localement et renvoient les apps hébergées à distance vers un formulaire. Elles ne disent rien de `--device-auth`.
L'usage sur VPS n'est donc ni interdit ni explicitement autorisé. Repli codé : `JARVIS_BRAIN=api` (sans connecteurs, sous plafond).

## Panne du MCP Endurance (diagnostic, rien modifié)
- `https://endurance-os-gabriel.onrender.com/api/health` répond 200, mais cette route ne touche pas la base.
- `initialize` / `tools/list` répondent ; `get_week`, `list_tasks`, `list_goals` échouent : les trois sont les premiers à lire Postgres.
- Cause probable : la base Supabase n'est plus joignable (projet mis en pause après inactivité, ou URL/mot de passe changés). **Non confirmé** : sans accès aux logs Render.

Correctif, dans l'ordre :
1. Render → service `endurance-os-gabriel` → Logs, chercher `MCP tool` : la ligne donne l'erreur exacte.
2. Supabase → projet d'Endurance : s'il est « Paused », cliquer *Restore*.
3. Si l'erreur est `ENOTFOUND`, `ENETUNREACH` ou `Tenant or user not found` : remettre dans `ENDURANCE_DATABASE_URL` l'URL du pooler « session ».
4. Ensuite (code, à déployer avec ton accord) : faire exécuter `select 1` par `/api/health` pour que Render voie la panne.
