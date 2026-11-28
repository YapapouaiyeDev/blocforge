---
name: release
description: Préparer et publier une version du jeu (checklist, réglages de la place, notes de version, correctifs après mise en ligne).
---

# Publier le jeu

## Checklist avant publication
1. `npx rbxtsc` sans erreur, Sync actif, playtest PASS (skill `playtest`) en 1 joueur et, si possible, 2 joueurs (Test → Local Server).
2. Pas de `print` de debug bavard ; les `warn` restent pour les vraies erreurs.
3. `GameConfig.adminUserIds` contient les bons comptes ; les commandes admin ne sont pas accessibles aux joueurs.
4. Produits / Game Passes : ids réels dans `config.ts`, testés en Studio.
5. Studio → Game Settings : Security → « Enable Studio Access to API Services » (DataStores) ; Avatar (R15/R6) ; Permissions (Public quand prêt).
6. Icône, miniatures, description, genre et questionnaire de maturité remplis dans le Creator Hub.

## Publication
L'utilisateur publie lui-même depuis Studio : **File → Publish to Roblox** (ses droits, son compte).
Ensuite, dans BlocForge, onglet **Versions** : créer un instantané nommé (ex. « v1.0 en ligne »).

## Après la mise en ligne
- Bug urgent : corrige, compile, playtest, republie. Les serveurs existants gardent l'ancienne version : Creator Hub → « Shut down all servers » (ou migrer) pour forcer la mise à jour.
- Rédige des notes de version courtes pour l'utilisateur (ce qui change pour les joueurs).
