# BloxForge

Application de bureau **gratuite et open source** pour créer des jeux Roblox avec tes agents IA
(Claude Code, Freebuff, Antigravity, Codex, OpenCode…). Tu utilises tes propres abonnements (ou Freebuff, gratuit) : BloxForge ne revend rien,
et tout reste sur ton ordinateur.

## Fonctionnalités

| | |
|---|---|
| **Onglets de jeux** | Plusieurs jeux ouverts en même temps, chacun avec ses agents. Le nombre d'agents actifs est affiché sur l'onglet. |
| **Agents en grille** | Les vraies CLIs (Claude Code, Freebuff, Antigravity, Codex, OpenCode, Grok, Qwen, PowerShell) tournent dans des terminaux intégrés. Nombre d'agents illimité ; on peut les déplacer en les glissant, les agrandir, zoomer le texte et les répartir en **sessions** (onglets). |
| **Pause / Reprendre** | Met en pause tous les agents d'un jeu ; les conversations Claude Code reprennent là où elles s'étaient arrêtées (aussi après un redémarrage de l'app). |
| **Titres et notifications** | Le titre d'un panneau reprend la tâche en cours. Une notification Windows prévient quand un agent a fini ou a besoin de toi (hooks Claude Code). |
| **Projet prêt à l'emploi** | Template roblox-ts : sauvegarde DataStore avec verrou de session, achats Robux idempotents, Game Passes, notifications, console admin **F2**, kit d'UI. Le compilateur TypeScript bloque le code faux avant qu'il n'arrive dans Studio. |
| **Roblox Studio** | MCP maison **BloxForge Studio** branché dans Studio par un plugin : scène, scripts, sélection, caméra, historique, console, playtest, fenêtres des plugins installés outils personnalisés, lots d'opérations annulés d'un seul Ctrl+Z, diff avant écriture, et pont vers le MCP officiel pour les assets IA, les captures et Open Cloud (le MCP officiel reste aussi disponible dans les réglages). Sync en direct `rbxtsc -w` + Rojo depuis la pastille *Studio*. |
| **Versions & releases** | Une sauvegarde git après chaque tâche d'agent. Releases pour marquer les mises à jour publiées, retour à une release pour corriger un bug urgent, puis retour au présent. |
| **Carte du jeu** | Vue radiale des systèmes (déduite du code, ou tenue par les agents dans `.blocforge/map.json`). |
| **Contexte IA** | *Sync AI Context* (Carte du jeu, `Ctrl K`) : carte exacte du projet pour les agents (`.blocforge/project-map.md` : dossiers Rojo, scripts, Remotes, arbre Explorer Studio avec attributs et tags) et section `<!-- BLOXFORGE:START -->…<!-- BLOXFORGE:END -->` dans `CLAUDE.md` / `AGENTS.md` (règles Luau, chemins exacts) sans toucher aux notes autour. Auto-sync à chaque modification de script et après chaque tâche d'agent. En CLI : `npm run ai-context -- <dossier> [--watch]`. |
| **Assets** | Galerie des images, sons, musiques, modèles 3D et animations du jeu (`assets/`), avec l'ID Roblox une fois l'asset envoyé. |
| **Bibliothèque** | Assets partagés entre tous tes jeux (`_Bibliotheque/`), consultables par les agents. |
| **Effets (SFX + VFX)** | Un seul catalogue pour tous les effets (`.blocforge/fx.md`) : identité du jeu, rôles et volumes, sons et VFX d'un même moment. Les agents le lisent avant de créer quoi que ce soit, et l'outil *Effet* construit le VFX à partir du son existant. Les scripts peuvent déclencher des commandes Studio avec `-- @vfx`, `-- @sound`, `-- @plugin`. |
| **Notes** | Notes Markdown du jeu (`notes/`), lues et écrites aussi par les agents. |
| **Mon jeu** | Aperçu et services lancés par un agent : analytics, miniatures, wiki GitBook (pages Markdown dans `wiki/`, publiées via GitBook), revue de publication. |
| **Palette** | `Ctrl K` pour retrouver un jeu ou une action. |

## Lancer

```powershell
npm install
npm start
```

Prérequis : Node.js, Git, Roblox Studio, Rojo (installable depuis l'app si Rust/cargo est présent) et au moins un agent IA.

## Créer un installateur

```powershell
npm run dist
```

## Publier une mise à jour

Le code est dans le repo privé `YapapouaiyeDev/blocforge`. Les installateurs sont publiés dans les releases
du repo public `YapapouaiyeDev/blocforge-releases` (il ne contient que les installateurs, pas le code).
L'app installée vérifie ce repo au démarrage puis toutes les 4 heures, télécharge la nouvelle version en
arrière-plan et l'installe à la fermeture (ou tout de suite avec **Redémarrer maintenant**).

1. Augmente `version` dans `package.json` (ex. `0.1.0` → `0.1.1`).
2. Publie, depuis le dossier `blocforge` (celui qui contient `package.json`) :

```powershell
npm run release
```

`npm run release` ([scripts/release.js](scripts/release.js)) construit l'installateur et crée la release `v<version>`
avec `BloxForge-Setup-<version>.exe`, son `.blockmap` et `latest.yml` (le fichier que lit l'app pour savoir s'il y a
une mise à jour), puis pose le tag `v<version>` sur le repo du code. Il refuse de publier une version qui existe déjà.
`npm run release -- --dry` construit sans rien publier. Il faut être connecté avec `gh auth login`.

## Structure

```
src/main/      processus principal Electron
  terminals.js   agents = terminaux (node-pty), sessions, pause/reprise
  hooks.js       serveur local qui reçoit les hooks Claude Code (fin de tâche, attention)
  versions.js    sauvegardes git, releases, retour au présent
  sync.js        rbxtsc -w + rojo serve
  gamemap.js     carte du jeu
  aicontext.js   carte du projet pour les agents + section BloxForge de CLAUDE.md (sans Electron)
  studiotree.js  capture de l'Explorer Studio via le MCP (Luau en lecture seule)
  aisync.js      Sync AI Context : capture + génération, auto-sync (fs.watch)
  assets.js      assets du jeu et Bibliothèque partagée
  notes.js       notes Markdown
  updater.js     mises à jour automatiques (electron-updater, releases GitHub)
src/renderer/  interface (HTML/CSS/JS sans build, xterm.js)
template/      projet de jeu généré pour chaque nouveau jeu
scripts/       test de fumée (lance l'app, pilote l'interface, prend des captures)
```

## Sécurité

- Claude Code est lancé avec le mode d'autonomie choisi dans les Réglages (Standard par défaut ; *Autonomie totale* à activer en connaissance de cause).
- Le serveur de hooks n'écoute que sur `127.0.0.1`, sur un port aléatoire, avec un jeton secret.
- Les connexions aux comptes IA restent dans les outils officiels de chaque fournisseur ; BloxForge ne lit aucun jeton.
