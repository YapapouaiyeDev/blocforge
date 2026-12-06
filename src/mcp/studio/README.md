# MCP BloxForge Studio

Un serveur MCP **brancé directement dans Roblox Studio** par un plugin, plus riche et plus
personnalisable que le MCP officiel de Studio.

```
agent (Claude Code, Freebuff, Codex…)
   │  stdio MCP
   ▼
server.js  ──►  pont local (bridge.js)  ◄── plugin BloxForgeBridge.lua  (dans Studio)
                       127.0.0.1                      HTTP, sondage 5×/s
```

- **`server.js`** : serveur MCP stdio, un par agent. Aucune dépendance npm.
- **`bridge.js`** : démon local unique (jeton, file de commandes par Studio, état des fenêtres).
- **`plugin/BloxForgeBridge.lua`** : plugin Studio installé par BloxForge dans
  `%LOCALAPPDATA%\Roblox\Plugins`. Il exécute le Luau reçu **dans le contexte du plugin** :
  `game`, `workspace`, `plugin`, `Selection`, `ChangeHistoryService`, `PluginGuiService`…
- **`official.js`** : pont vers le MCP officiel de Studio (`mcp.bat`), utilisé seulement pour ce que
  le plugin ne sait pas faire (assets IA, captures, Creator Store, Open Cloud).
- **`diff.js`** : diff unifié sans dépendance, pour comparer un script avant de l'écrire.

Tout passe par `127.0.0.1` : rien ne sort de l'ordinateur.

## Ce que ça permet en plus du MCP officiel

| | MCP officiel | BloxForge Studio |
|---|---|---|
| Exécuter du Luau | oui | oui, avec les aides `BF.*` |
| Scène | lecture/écriture | idem + arbre compact, recherche par tag/attribut |
| Une modification = une étape **Ctrl+Z** | partiel | oui (`TryBeginRecording`) |
| Sélection, caméra | non | oui |
| Undo / Redo depuis l'agent | non | oui |
| Console (print, erreurs) | oui | oui |
| Playtest | oui | oui (via le plugin ; en cas d'échec, Studio reste en mode Édition) |
| Scripts Studio | lecture | lecture, écriture, grep, liste |
| **Fenêtres des plugins installés** | non | lecture de l'arbre UI, ouverture/fermeture, modification des contrôles |
| **Outils personnalisés** | non | oui (`.blocforge/mcp-tools.json`) |
| **Lot = un seul Ctrl+Z** | non (`multi_edit` ne couvre que les scripts) | oui (`batch`, 50 opérations) |
| **Diff avant d'écrire un script** | non | oui (`diff_script`) |
| **Assets IA, captures, Open Cloud** | oui | via `official_call` |

Limite honnête : Roblox n'autorise pas à simuler un clic dans la fenêtre d'un autre plugin.
On peut lire ce qu'elle affiche, l'ouvrir/fermer, modifier ses champs (`Text`, `Visible`,
`Enabled`…), et `run_luau` peut appeler n'importe quelle API du DataModel à sa place.

## Outils fournis

`studio_status` · `run_luau` · `get_tree` · `find_instances` · `inspect_instance` ·
`get_properties` · `set_properties` · `create_instance` · `delete_instance` ·
`clone_instance` · `move_instance` · `set_attributes` · `set_tags` · `get_selection` ·
`set_selection` · `list_scripts` · `read_script` · `write_script` · `grep_scripts` ·
`get_camera` · `focus_camera` · `undo` · `redo` · `start_stop_play` · `get_console_output` ·
`insert_asset` · `list_studio_plugins` · `plugin_windows` · `set_plugin_window` ·
`reload_custom_tools` · `fx_catalog` · `fx_register` · `run_directives` ·
`batch` · `diff_script` · `official_tools` · `official_call`

Valeurs de propriétés acceptées : nombres, booléens, chaînes, `"Vector3(1, 2, 3)"`,
`"CFrame(...)"`, `"#ff8800"`, `"UDim2(...)"`, `{ "instance": "Workspace.Foo" }`,
`{ "enum": "Material.Neon" }`. Un nombre sur une propriété `*Id` devient `rbxassetid://…`.

Dans `run_luau`, le code reçoit ses arguments JSON dans `ARGS` et dispose de :

```lua
BF.resolve("Workspace.Map.Spawn")  -- instance par chemin
BF.ser(valeur)                     -- valeur -> JSON
BF.decode(valeur)                  -- JSON -> valeur Roblox
BF.setProps(inst, { Size = "Vector3(4, 1, 4)" })
BF.props(inst)                     -- propriétés utiles selon la classe
BF.attrs(inst)                     -- attributs
BF.tree(inst, { depth = 4 })       -- arbre compact
BF.record("nom", function() ... end) -- une étape d'annulation
BF.c BF.selection BF.history BF.run BF.logs BF.gui BF.insert
```

## Effets (SFX / VFX) et directives « @ »

`fx_catalog` lit le catalogue `.blocforge/fx.md` / `fx.json` (identité, rôles, volumes, effets,
sons, alertes, directives) ; `fx_register` enregistre un effet (son + VFX sous le même `id`).

`run_directives` exécute dans Studio les lignes `@` écrites dans les scripts du projet :

```lua
-- @vfx sparkle at=Workspace.Coin sound=coin_pickup color=#ffcc33 intensity=0.6
-- @sound coin_pickup at=Workspace.Coin volume=0.45
-- @plugin "Particle Studio" open
-- @plugin "Particle Studio" set Rate=64
```

Côté plugin, chaque directive devient un appel à `BF.commands` : `vfx.play` (presets `sparkle`,
`burst`, `shockwave`, `smoke`, `aura`, `heal`), `sound.play`, `plugin.control`. Le VFX et le son
partent du même point d'ancrage, avec les mêmes couleurs et le même volume. Une commande
personnalisée se déclare dans `.blocforge/plugin-commands.json` :

```json
{ "commands": { "mon_onde": "local part = BF.resolve(ARGS.at)\nreturn { ok = part:GetFullName() }" } }
```

puis s'utilise comme `-- @mon_onde at=Workspace.Spawn`. Un autre plugin peut aussi envoyer une
commande avec `_G.BloxForgeCommand("vfx.play", { target = "Workspace.Coin", preset = "sparkle" })`.

## Outils personnalisés

Créer `<jeu>/.blocforge/mcp-tools.json` (ou `%APPDATA%\BlocForge\studio-tools.json` pour
tous les jeux) :

```json
{
  "tools": [
    {
      "name": "build_checkpoint",
      "description": "Crée un checkpoint néon à la position demandée",
      "inputSchema": {
        "type": "object",
        "properties": { "x": { "type": "number" }, "y": { "type": "number" }, "z": { "type": "number" } }
      },
      "luau": "local part = Instance.new(\"Part\")\npart.Size = Vector3.new(8, 1, 8)\npart.Anchored = true\npart.Material = Enum.Material.Neon\npart.Color = Color3.fromHex(\"#33ffaa\")\npart.Position = Vector3.new(ARGS.x, ARGS.y, ARGS.z)\npart.Parent = workspace\nreturn { path = part:GetFullName() }"
    }
  ]
}
```

L'outil apparaît dans `tools/list` au prochain appel ; `reload_custom_tools` force la relecture
sans redémarrer l'agent. Les outils intégrés ne peuvent pas être écrasés.

## Lots d'opérations (`batch`)

`batch` exécute plusieurs outils en **une seule étape d'annulation** : les outils internes
n'ouvrent pas leur propre enregistrement, donc un décor complet (30 pièces, props, scripts)
revient d'un seul Ctrl+Z. Chaque étape reçoit son rapport ; une étape en erreur n'arrête pas
les suivantes. Sont refusés dans un lot : état, historique (`undo`/`redo`), playtest et les
outils qui ne tournent pas dans Studio.

## Diff avant écriture (`diff_script`)

`diff_script` lit le script actuel dans Studio, calcule un diff unifié (`@@ -l,n +l,n @@`,
lignes `-`/`+`) et ne modifie rien par défaut. `apply: true` écrit le source après comparaison.
C'est la seule façon de voir une réécriture avant de l'appliquer : `write_script` écrit
immédiatement.

## Pont vers le MCP officiel (`official_call`)

Le MCP officiel de Studio n'est pas déclaré aux agents, mais ses capacités uniques restent
accessibles : `official_tools` liste ses outils, `official_call` en appelle un (assets générés
par IA : `generate_mesh`, `generate_material`, `generate_animation`, `generate_avatar`,
`generate_procedural_model` ; `screen_capture` ; `search_asset`, `insert_asset` ;
`save_place` ; `open_cloud_invoke`). `start_stop_play` est refusé : le playtest reste géré
par BloxForge (lancement désactivé, file d'attente). Si Studio n'a pas son MCP activé, l'outil
répond par une erreur claire au lieu de bloquer.

## Installation et diagnostic

BloxForge fait tout au démarrage : copie du plugin dans le dossier des plugins locaux et
lancement du pont. Après la **première** installation, redémarrer Roblox Studio (Studio ne
scanne ce dossier qu'au lancement). Le bouton « Bridge » de la barre d'outils Studio indique
l'état de la connexion.

- Pont : `GET http://127.0.0.1:34872/health` (essayé aussi 34873…34876).
- Fichier d'état : `%APPDATA%\BlocForge\studio-bridge\bridge.json` (port + jeton).
- Si le plugin ne se connecte pas : Studio → Game Settings → Security, autoriser les requêtes
  HTTP, puis rouvrir Studio.
