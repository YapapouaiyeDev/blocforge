---
name: fx
description: Créer des sons (SFX) et des effets visuels (VFX) cohérents entre eux, comprendre le jeu et son catalogue d'effets, et les appliquer dans Roblox Studio avec les directives « @ ».
---

# Effets (SFX + VFX)

Un effet réussi n'est pas un beau son ou de belles particules : c'est **le son et l'image du même moment,
avec la même intention et la même intensité**. Toute décision se prend en lisant le catalogue.

## Le catalogue, source de vérité

- `.blocforge/fx.md` : identité (univers, style sonore, palette VFX), rôles et volumes, effets existants,
  sons sans effet, alertes de cohérence.
- `.blocforge/fx.json` : la version éditable. Ne l'écris pas à la main : utilise l'outil MCP `fx_register`.
- Outil MCP `fx_catalog` : renvoie tout ça en JSON, plus les directives `@` trouvées dans les scripts.

**Avant toute création** : `fx_catalog`, puis cherche un effet qui existe déjà (même partiellement) dans
`fx.md`, `_Bibliotheque/Effets-sonores` et `assets/sounds`. Reprendre un son déjà entendu rend le jeu plus
cohérent que d'en inventer un nouveau.

## Les rôles (à respecter, c'est ce qui évite le masquage)

| Rôle | Volume | Fréquences | Forme |
| --- | --- | --- | --- |
| `feedback` (action du joueur) | 0.35–0.55 | 300–2 000 Hz | très court, sec |
| `reward` (argent, objet rare) | 0.45–0.65 | 1 000–6 000 Hz | montant, brillant |
| `impact` (explosion, dégât) | 0.55–0.8 | 60–400 Hz + bruit | attaque puis chute |
| `danger` (alerte) | 0.5–0.7 | 200–900 Hz | répétitif, descendant |
| `ui` (clic, menu) | 0.25–0.4 | 800–3 000 Hz | très court, sans réverbération |
| `ambient` (fond de zone) | 0.15–0.3 | large | boucle sans coupure |

Deux sons du même rôle doivent avoir le même volume perçu. Un impact ne doit jamais couvrir une récompense :
c'est le rôle, pas le hasard, qui décide du niveau.

## Un son (SFX)

1. Cherche d'abord dans le catalogue et la Bibliothèque.
2. Sinon, génère : outil de génération audio si disponible, sinon synthèse procédurale Node.js sans dépendance
   (oscillateurs, bruit, ADSR, filtres, glissements), WAV 44,1 kHz 16 bits, script gardé dans `.blocforge/sounds/`.
3. Fondu d'entrée/sortie (aucun clic), crête à -1 dBFS, pas de silence au début. Boucle = même phase au début et à la fin.
4. Fichier en anglais, snake_case, variantes `_1` à `_3` quand le son est très répété.
5. `fx_register` avec `{ id, when, role, sound: { file, volume, variants } }`.
6. Pour l'entendre dans le jeu : `-- @sound <nom_du_son> at=Workspace.Objet volume=0.45` puis `run_directives`.
   (L'ID Roblox vient de `assets/manifest.json` ; s'il manque, envoie le fichier sur Roblox et note-le.)

## Un effet visuel (VFX)

Les presets du plugin Studio, à réutiliser (mêmes noms dans `fx.js` et dans le plugin) :
`sparkle`, `burst`, `shockwave`, `smoke`, `aura`, `heal`.

1. Choisis **le son d'abord**, puis le preset qui raconte la même chose (récompense → sparkle + son brillant,
   impact → burst + son grave, soin → heal + son doux).
2. Applique-le avec une directive dans un script, puis `run_directives` :

```lua
-- @vfx sparkle at=Workspace.Coin sound=coin_pickup color=#ffcc33 intensity=0.6 lifetime=0.5
```

   L'outil `run_directives` exécute la directive dans Studio, au même endroit pour le son et l'image.
3. Pour un effet qui se rejoue en jeu, garde le même preset dans un module client réutilisable
   (`src/client/effects/<id>.ts`) : le serveur décide QUAND, le client affiche le VFX et joue le son.
4. Règles de lisibilité : un effet ponctuel dure moins d'une seconde, ne cache pas le joueur, et suit la
   palette de l'identité. Aura en boucle pour les objets rares uniquement.
5. `fx_register` avec le **même `id`** que le son, `vfx: { preset, colors, intensity, lifetime }`.

## Plugins Studio et « @ »

- `-- @plugin "Nom du plugin" open` (ou `close`, `toggle`, `list`) ouvre la fenêtre.
- `-- @plugin "Nom du plugin" set Chemin/Du/Controle=64` remplit ses champs.
- Roblox n'autorise pas à simuler un clic dans un autre plugin : remplis ses champs, puis demande à
  l'utilisateur de cliquer et vérifie le résultat.
- Une commande personnalisée se déclare dans `.blocforge/plugin-commands.json`
  (`{ "commands": { "mon_outil": "…Luau avec ARGS…" } }`) et s'utilise comme `-- @mon_outil …`.

## Vérifier

Lance le jeu (si `studio.playtestAllowed` le permet), regarde et écoute le résultat, lis la console.
Un effet qui clignote, masque l'action ou jure avec les autres est à corriger : le but est la cohérence,
pas l'esbroufe. Termine par ce que le joueur voit et entend, et par les alertes restantes de `fx.md`.
