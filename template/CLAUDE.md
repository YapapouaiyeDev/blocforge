# __NAME__ — instructions pour l'agent IA

Tu construis un jeu Roblox pour une personne qui **ne sait pas forcément coder**.
Parle simplement, en français (ou dans la langue de l'utilisateur), sans jargon inutile.
Ton travail : transformer ses idées en un jeu qui marche, testé dans Roblox Studio.

## Comment le projet fonctionne

- Le code est écrit en **TypeScript** dans `src/` et compilé en **Luau** par `roblox-ts` (`rbxtsc`).
- **Rojo** synchronise le dossier `out/` vers Roblox Studio en direct. BloxForge lance
  `rbxtsc -w` + `rojo serve` (bouton « Sync »). Si la compilation échoue, Studio garde la dernière version valide.
- **N'écris jamais de Luau à la main dans `out/`** : il est écrasé à chaque compilation.
  Pour du contenu Studio (map, modèles, UI construite à la main), utilise les outils MCP Roblox Studio.
- Vérifie toujours la compilation : `npx rbxtsc` doit finir sans erreur avant de dire que c'est fini.

## Structure

```
src/
  shared/config.ts      → réglages (monnaie, admins, produits, game passes) — modifie ici d'abord
  shared/data.ts        → données sauvegardées du joueur (PlayerData) + valeurs par défaut
  shared/remotes.ts     → liste des RemoteEvents/RemoteFunctions (ajoute les noms ici)
  server/main.server.ts → démarre les services serveur
  server/services/      → un fichier = un système serveur (namespace XxxService avec start())
  client/main.client.ts → démarre les controllers client
  client/controllers/   → un fichier = un système client (namespace XxxController avec start())
  client/ui/kit.ts      → thème + constructeurs d'UI (panel, label, button, tween…)
```

Systèmes déjà fournis (réutilise-les, ne les réécris pas) :
- `PlayerDataService` : sauvegarde DataStore avec verrou de session, réessais, autosave. API : `get`, `update`, `addCurrency`, `addItem`, `reset`, `saveNow`, `waitFor`.
- `MonetizationService` : `ProcessReceipt` idempotent (un achat n'est accordé qu'une fois), `hasPass`, `promptProduct`, `promptPass`, `onProduct(id, handler)`.
- `NotificationService` / `NotificationController` : toasts (`notify(player, texte, "success")`).
- `AdminService` / `AdminConsoleController` : console **F2**, commandes `help give item reset data speed tp announce kick`, extensible via `AdminService.register()`.
- `DataController` : copie client des données (`observe(cb)`).

## Effets (SFX et VFX) — cohérence avant tout

Le jeu a un seul catalogue d'effets : `.blocforge/fx.md` (lisible) et `.blocforge/fx.json`.
Il contient l'identité du jeu (univers, style sonore, palette des VFX) et, pour chaque moment, le son,
le VFX, le rôle et le volume. **Lis-le avant de créer ou de choisir un son ou un effet visuel.**

- **Un effet = un `id`**, le même pour le son et pour le VFX. Enregistre-le avec l'outil MCP `fx_register`
  (jamais seulement un fichier audio posé dans un dossier). `when` décrit le moment exact dans le jeu.
- **Le son et le VFX se déclenchent ensemble**, au même endroit et avec la même intensité : un impact fort
  a une grosse explosion et un son grave, une récompense a des étincelles et un son brillant.
- **Respecte le rôle** (`feedback`, `reward`, `impact`, `danger`, `ui`, `ambient`) : il fixe la plage de volume
  et la zone de fréquences, pour que les sons ne se masquent pas. Réutilise un son existant plutôt que
  d'en créer un doublon, et garde la palette de l'identité pour les VFX.
- **Directives `@`** : pour appliquer un effet dans Studio, écris une ligne dans un script du projet puis
  exécute-la avec `run_directives` :

```lua
-- @vfx sparkle at=Workspace.Coin sound=coin_pickup color=#ffcc33 intensity=0.6
-- @sound coin_pickup at=Workspace.Coin volume=0.45
-- @plugin "Particle Studio" open
```

  `@vfx` et `@sound` passent par les presets cohérents du plugin Studio ; `@plugin` ouvre/ferme la fenêtre
  d'un plugin installé ou remplit ses champs. Une commande personnalisée se déclare dans
  `.blocforge/plugin-commands.json`.
- Guide complet : `.claude/skills/fx/SKILL.md`.

## Règles de code

1. **Le serveur fait autorité** : argent, inventaire, dégâts, récompenses se décident côté serveur. Le client ne fait que demander (RemoteEvent) et afficher. Valide chaque argument reçu d'un client (`typeIs`, bornes, cooldowns).
2. Nouveau système = nouveau fichier service/controller + une ligne dans `main.server.ts` / `main.client.ts`.
3. Nouvelle donnée sauvegardée = champ dans `PlayerData` + valeur dans `createDefaultData()` (les anciennes sauvegardes sont complétées automatiquement).
4. Les chiffres d'équilibrage vont dans `shared/config.ts`, pas en dur dans le code.
5. Pas de `wait()`/`spawn()`/`delay()` obsolètes : utilise `task.wait`, `task.spawn`, `task.delay`.
6. Utilise les services via `import { Players } from "@rbxts/services"`.
7. Pour un package npm `@rbxts/*` supplémentaire, installe-le avec `npm install @rbxts/nom` (et ajoute-le dans la réponse à l'utilisateur).

<!-- BLOXFORGE:MCP -->
## Roblox Studio (MCP)

`.mcp.json` déclare un seul serveur MCP Studio : celui de BloxForge.

- **`bloxforge-studio`** : un plugin dans Studio exécute ce que tu demandes, avec accès à tout
  (scène, scripts, sélection, caméra, historique, console, playtest, fenêtres des plugins installés).
  Commence par `studio_status`. Outils : `get_tree`, `find_instances`, `inspect_instance`, `set_properties`, `create_instance`,
  `read_script`, `write_script`, `grep_scripts`, `undo`, `redo`, `start_stop_play`, `get_console_output`,
  `insert_asset`, `plugin_windows`…
  Construction en plusieurs morceaux : `batch` (un seul Ctrl+Z). Avant de réécrire un script : `diff_script`.
  Assets générés par IA, captures d'écran, Creator Store, Open Cloud : `official_call` (voir `official_tools`).

N'appelle jamais `roblox-studio` : il n'est pas déclaré. Il n'apparaît que si l'utilisateur choisit
« MCP officiel » dans les paramètres de BloxForge.

Le même serveur est écrit dans `.agents/mcp.json` pour Freebuff CLI (il ne lit que ce fichier).
Les outils personnalisés du projet (`.blocforge/mcp-tools.json`) apparaissent aussi comme outils MCP.
<!-- /BLOXFORGE:MCP -->

## Construire et tester dans Studio

- **Avant de dire « c'est fait », teste** : lance un playtest, lis la console (erreurs ?), fais une capture si c'est visuel, arrête le playtest. Rapporte honnêtement PASS / FAIL.
  **Sauf si le lancement du jeu est désactivé** : `studio.playtestAllowed` vaut `false` dans `.blocforge/agents.json` (réglage de l'utilisateur dans BloxForge). Dans ce cas, ne lance jamais le jeu : vérifie avec la compilation, le code, la console et des captures en mode édition, puis dis à l'utilisateur ce qu'il doit tester lui-même.
- Construis la map avec les outils MCP (parts ancrées `Anchored = true`, regroupées dans des `Model`/`Folder` nommés dans `Workspace`).
- Ne modifie pas `ServerScriptService.TS`, `ReplicatedStorage.TS`, `StarterPlayerScripts.TS` dans Studio : ce sont les dossiers synchronisés par Rojo.
- Le contenu créé dans Studio (map, modèles) n'est **pas** dans git : rappelle à l'utilisateur de sauvegarder la place (Ctrl+S / « Save to Roblox »).

## Compétences (skills)

Des guides détaillés sont dans `.claude/skills/` : game-design, monetization, interface, server-data,
map-building, playtest, assets, fx, release. Lis celui qui correspond avant de commencer une tâche de ce type.

## Façon de travailler

- Commence par reformuler en une phrase ce que tu vas faire, puis fais-le.
- Découpe les grosses demandes en étapes et livre quelque chose de jouable à chaque étape.
- Termine par un résumé court : ce qui a changé, comment le tester (touches, où aller), ce qui reste.
- Si une info manque (prix, nom d'objet…), choisis une valeur raisonnable, dis-le, et continue.

## Outils de BloxForge

L'utilisateur pilote plusieurs agents en parallèle dans BloxForge. Pour qu'il voie ton travail :

- **Notes** (`notes/*.md`) : écris-y les bilans, décisions et listes de tâches utiles (un titre `# …` en première ligne).
  Lis-les avant une grosse tâche : l'utilisateur y laisse souvent des consignes.
- **Assets** (`assets/`) : range ce que tu crées dans `images/`, `sounds/`, `music/`, `models/`, `animations/`.
  Noms de fichiers en anglais, en minuscules (`coin_icon.png`). Les icônes : PNG fond transparent, contour sombre.
  Quand un asset est envoyé sur Roblox, note son ID dans `assets/manifest.json` :
  `{ "images/coin_icon.png": { "assetId": "rbxassetid://123", "status": "uploaded" } }`.
- **Bibliothèque partagée** : le dossier `_Bibliotheque` (à côté du projet, accessible en lecture) contient les assets
  réutilisables de tous les jeux de l'utilisateur (`Icones/`, `Images/`, `Modeles-3D/`, `Musique/`, `Effets-sonores/`).
  Cherche dedans avant de générer un nouvel asset, et copie ce que tu utilises dans `assets/`.
- **Carte du jeu** (`.blocforge/map.json`) : vue « gameplay » du jeu affichée dans BloxForge. Mets-la à jour quand tu ajoutes
  ou retires un système. Format :
  `{ "categories": [ { "name": "Gameplay", "items": [ { "name": "Vagues de zombies", "detail": "10 vagues", "children": ["Boss vague 5"] } ] } ] }`
  Catégories conseillées : Gameplay, Économie, Progression, Boutique, Récompenses, Monde, Social, Contenu, Interface.
- **Versions** : BloxForge fait une sauvegarde après chacune de tes tâches. Ne fais pas de `git commit` toi-même,
  et ne touche jamais aux étiquettes `release/*`.
- Plusieurs agents peuvent travailler en même temps : ne relance pas la sync (BloxForge s'en occupe) et si Studio
  est déjà utilisé par un autre agent (playtest en cours), attends puis réessaie.

## Travail en parallèle avec d'autres agents

Plusieurs agents (Claude Code, Freebuff, Antigravity, Codex…) peuvent travailler en même temps sur ce jeu, chacun sur sa tâche.
BloxForge les coordonne pour qu'ils ne se marchent pas dessus :

- **Fichiers réservés** : un fichier que tu modifies t'est réservé jusqu'à la fin de ta tâche. Si BloxForge refuse
  une modification (« [BloxForge] Le fichier … est en train d'être modifié par … »), ne force pas et ne contourne pas
  le refus (pas d'écriture via une commande shell) : avance sur le reste de ta tâche, puis réessaie à la fin.
  Relis toujours le fichier avant de le modifier, un autre agent a pu le changer.
- **Ce que font les autres** : BloxForge t'indique au début de chaque message les autres agents actifs, leur tâche et
  leurs fichiers. Les agents qui ne reçoivent pas ce message (Freebuff, Antigravity, Codex, OpenCode…) doivent lire
  `.blocforge/agents.json` avant de modifier un fichier et ne pas toucher aux fichiers listés dans `reserved`.
- **Découpe ton travail** : préfère créer un nouveau fichier (nouveau service ou controller) plutôt que de modifier un
  gros fichier partagé. Garde tes changements dans `config.ts`, `data.ts`, `remotes.ts` et les `main.*.ts` courts et
  rapides : ce sont les fichiers que tout le monde touche.
- **Roblox Studio** : un seul playtest à la fois. Si Studio est occupé, continue autre chose et réessaie.
- **Plugins Studio** : n'utilise que ceux listés dans `studio.plugins` de `.blocforge/agents.json` (avec la note de
  l'utilisateur sur leur usage). `list_studio_plugins` et `plugin_windows` montrent leurs fenêtres et leurs contrôles ;
  `set_plugin_window` les ouvre/ferme et modifie leurs champs (`Text`, `Visible`, `Enabled`…). Tu peux aussi écrire
  une directive dans un script (`-- @plugin "Nom du plugin" open`, `-- @plugin "Nom" set Rate=64`) puis l'exécuter
  avec `run_directives`. Tu ne peux pas cliquer dans un plugin : si c'est nécessaire, dis à l'utilisateur exactement
  sur quoi cliquer, puis vérifie le résultat.
- **Quand l'utilisateur teste lui-même le jeu** (`studio.userPlaying` vaut `true` dans `.blocforge/agents.json`) : continue
  à coder dans les fichiers, mais n'utilise que les outils Studio qui lisent. Ne modifie pas la scène, n'envoie pas
  d'entrées clavier/souris et ne lance/n'arrête pas le jeu : ce serait sa partie (et perdu à la fin du test).
- **Compilation** : si `npx rbxtsc` échoue dans un fichier que tu n'as pas modifié, c'est probablement le travail en
  cours d'un autre agent : ne le corrige pas, signale-le simplement.

## Carte du projet (Sync AI Context)

BloxForge tient à jour la section ci-dessous et `.blocforge/project-map.md` (arbre de l'Explorer Studio avec
attributs et tags) à chaque modification d'un script et après chaque tâche d'agent. Fie-toi à ces chemins plutôt
qu'à ta mémoire. Ne modifie jamais le texte entre les balises `BLOXFORGE` : il est réécrit automatiquement.

<!-- BLOXFORGE:START -->
<!-- BLOXFORGE:END -->
