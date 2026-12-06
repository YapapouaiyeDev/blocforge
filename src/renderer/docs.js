/* Documentation intégrée (Markdown). */
window.BF_DOCS = `# Documentation BloxForge

BloxForge est une application **gratuite et open source** pour créer des jeux Roblox avec tes agents IA.
Tu utilises tes propres abonnements (Claude, ChatGPT, Google…), ou Freebuff, gratuit : rien n'est revendu, rien ne passe par un serveur BloxForge.

## Le principe

- Tes jeux sont des projets sur ton PC, écrits en **TypeScript** (roblox-ts). Le compilateur refuse le code faux : les agents voient l'erreur et la corrigent, et seul le code qui compile arrive dans Studio.
- Les agents **codent directement sur ta machine**, donc plusieurs agents peuvent travailler en même temps sur des tâches différentes.
- Pour la construction, les playtests et les captures, ils pilotent **Roblox Studio** via le **MCP BloxForge** (un plugin installé dans Studio). Si plusieurs agents veulent Studio en même temps, ils attendent leur tour. Le serveur MCP officiel de Studio reste disponible : Réglages → MCP Studio.

## La barre du haut

- **Accueil** puis un onglet par jeu ouvert. Le nombre à côté du nom = agents actifs.
- **Rechercher** (Ctrl K) : ouvre n'importe quel jeu ou action.

## La barre d'outils d'un jeu

| Bouton | Rôle |
|---|---|
| Agents | La grille de terminaux. Glisse un en-tête pour réorganiser, double-clic pour agrandir. |
| Bibliothèque | Tes assets partagés entre tous tes jeux (icônes, images, modèles 3D, musiques, sons). |
| Versions | Une sauvegarde après chaque tâche d'agent, les releases, le retour dans le passé. |
| Carte | Le jeu vu comme une carte : systèmes, économie, boutique… |
| Sessions | Plusieurs onglets d'agents par jeu (ex. « Gameplay », « Interface »). |
| Studio | Connexion à Roblox Studio (compilation + Rojo). |
| Mon jeu | Infos du jeu et services : analytics, miniatures, wiki GitBook, publication. |
| Assets | Tout ce que les agents ont créé pour ce jeu. |
| Son | Décris un son (quoi, dans quel contexte, style, durée) : BloxForge écrit le prompt et un nouvel agent le génère dans assets/sounds, au bon rôle et au bon volume. |
| Effet | Décris un effet visuel : il est construit autour d'un son déjà là (même rôle, même volume), donc l'image et le son tombent ensemble. |
| Notes | Tes notes et celles des agents (dossier notes/). |
| Ajouter un agent | Claude Code, Freebuff, Antigravity, Codex, OpenCode… en un clic (ou un raccourci clavier). |
| Pause | Met tous les agents du jeu en pause ; « Reprendre » relance les conversations là où elles étaient. |

## Raccourcis

- **Ctrl K** : rechercher
- **Ctrl Maj N** : ajouter un agent (l'agent par défaut des Réglages)
- **Ctrl Maj 1 à 9** : ajouter un agent précis (dans l'ordre du menu « Ajouter un agent », où chaque raccourci est indiqué)
- **Ctrl Maj T** : ajouter un terminal PowerShell
- **Maj + Entrée** dans un agent : aller à la ligne
- **Clic droit** dans un terminal : copier la sélection, ou coller
- **Ctrl C** avec du texte sélectionné : copier (sans sélection : interrompt l'agent)

## Versions et releases

1. Quand tu publies une mise à jour sur Roblox, clique **Publier une release**.
2. Un bug urgent en ligne ? Dans **Versions**, clique **Revenir à cette release** : le code revient à la version en ligne.
3. Fais corriger le bug par un agent, publie le correctif.
4. Clique **Revenir au présent** : tu retrouves ton travail en cours, et BloxForge te propose de faire reporter la correction par un agent.

La map construite dans Studio n'est pas dans ces versions : sauvegarde la place dans Studio (Ctrl S).

## Notifications

Quand un agent Claude Code termine ou a besoin de toi, et que BloxForge n'est pas au premier plan, tu reçois une notification Windows. Tu peux la désactiver dans les Réglages.

## Contexte IA (Sync AI Context)

Pour que les agents n'inventent pas de chemins, BloxForge leur donne une carte exacte du jeu :

- \`.blocforge/project-map.md\` : dossiers synchronisés par Rojo, scripts avec leur chemin dans Studio, RemoteEvents / RemoteFunctions, et l'arbre de l'Explorer Studio (noms, classes, attributs, tags — sans les propriétés lourdes).
- Dans \`CLAUDE.md\` (et \`AGENTS.md\`) : une section entre \`<!-- BLOXFORGE:START -->\` et \`<!-- BLOXFORGE:END -->\` avec ces chemins et les règles Roblox à respecter. **Écris tes propres consignes en dehors de ces balises** : elles ne sont jamais modifiées.

La carte se met à jour toute seule quand un script change et après chaque tâche d'agent (réglage *Auto-sync CLAUDE.md on save*). Bouton manuel : **Sync AI Context** dans la Carte du jeu, ou \`Ctrl K\`. Roblox Studio doit être ouvert sur le jeu pour capturer l'Explorer ; sinon la dernière capture est gardée.

## Effets cohérents (SFX et VFX)

Tous les sons et effets visuels du jeu passent par un seul catalogue, \`.blocforge/fx.md\` (le \`.json\` à côté est sa version éditable). Il retient :

- l'**identité** du jeu (univers, style sonore, palette de couleurs des VFX) ;
- pour chaque moment, un **effet** avec un identifiant unique, un **rôle** (action, récompense, impact, danger, interface, ambiance), son **son** et son **VFX** ;
- les **volumes** et zones de fréquences de chaque rôle, pour que les sons ne se masquent jamais ;
- les **alertes** : son sans effet, VFX sans son, volume hors rôle, fichier sans ID Roblox…

Les agents lisent ce catalogue avant de créer un son ou un effet, et l'enregistrent après (outil MCP \`fx_register\`). Un effet de gameplay a toujours les deux : l'image et le son du même instant. Pour appliquer un effet dans Studio, une ligne dans un script suffit :

\`\`\`lua
-- @vfx sparkle at=Workspace.Coin sound=coin_pickup color=#ffcc33 intensity=0.6
-- @plugin "Particle Studio" open
\`\`\`

L'agent exécute ces directives avec l'outil \`run_directives\` : le plugin BloxForge construit le VFX et joue le son au même endroit. \`@plugin\` ouvre la fenêtre d'un plugin installé ou remplit ses champs (Roblox n'autorise pas à cliquer à ta place).

## Générer des images, des sons et des modèles 3D

Claude ne génère pas d'images lui-même. Plusieurs options gratuites ou incluses dans tes abonnements :

- les outils de génération de **Roblox Studio** (textures, matériaux, modèles) via le MCP ;
- **Codex** (abonnement ChatGPT) pour les images et les icônes : lance un agent Codex et demande-lui ;
- **Blender** en mode headless pour les modèles 3D : installe Blender, puis demande à un agent de modéliser par script ;
- la **Bibliothèque** : importe une fois tes assets favoris, réutilise-les partout.

## FAQ

**Les agents ne voient pas Studio ?** Ouvre Studio sur une place, puis vérifie la pastille *Studio* et l'onglet Préparation (Roblox Studio MCP).

**La sync ne démarre pas ?** Installe les dépendances du jeu et Rojo (pastille Studio), puis dans Studio : *Plugins → Rojo → Connect*.

**Mes agents ont disparu après un redémarrage ?** Ils sont en pause : clique **Reprendre**. Les conversations Claude Code reprennent où elles s'étaient arrêtées.

**C'est vraiment gratuit ?** Oui. Tu paies uniquement ton abonnement IA si tu en as un (ou rien du tout avec Freebuff).
`;
