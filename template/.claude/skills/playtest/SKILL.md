---
name: playtest
description: Tester réellement le jeu dans Roblox Studio (playtest, console, captures, vérifications) avant d'annoncer qu'une fonctionnalité marche. À utiliser après chaque changement jouable.
---

# Playtest dans Studio

**D'abord** : si `studio.playtestAllowed` vaut `false` dans `.blocforge/agents.json`, l'utilisateur a désactivé le lancement
du jeu par les agents. Ne lance pas de playtest : compile, relis le code, regarde la console et fais des captures en mode
édition, puis dis à l'utilisateur ce qu'il doit tester lui-même.

## Avant
1. `npx rbxtsc` doit compiler sans erreur (sinon Studio a encore l'ancienne version).
2. Attends 1–2 s que Rojo synchronise.

## Pendant (outils MCP roblox-studio)
1. Démarre le playtest (mode Play).
2. Attends que le serveur imprime `Serveur prêt` dans la console.
3. Exécute le scénario : déplace le personnage, simule l'action (exécution Luau côté serveur ou contrôle du personnage), attends.
4. **Lis la console** : toute erreur rouge = FAIL, même si « ça a l'air de marcher ».
5. Vérifie l'état : valeurs `leaderstats`, objets créés, positions, données (`PlayerDataService`).
6. Capture d'écran si c'est visuel (UI, map, effet).
7. Arrête le playtest.

## Après
Rapporte en une ligne : **PASS**, **FAIL** (avec l'erreur et ce que tu corriges) ou **NON CONCLUANT** (ce que tu n'as pas pu vérifier).
Ne prétends jamais qu'un test est passé si tu ne l'as pas exécuté.

## Audits rapides (Luau en mode édition)
- Parts non ancrées dans `Workspace.Map` ; parts sous Y = -50 (tombées).
- UI : éléments dont `AbsolutePosition` sort de l'écran.
- Perf : nombre de descendants de `Workspace` (`#workspace:GetDescendants()`).
