---
name: game-design
description: Concevoir ou faire évoluer la boucle de jeu (core loop), la progression et l'équilibrage d'un jeu Roblox. À utiliser quand l'utilisateur décrit une idée de jeu, veut « rendre le jeu plus fun » ou ajuster des chiffres.
---

# Game design Roblox

## 1. Transformer une idée en boucle de jeu
Écris (pour toi, puis résume à l'utilisateur) :
- **Action principale** (5–30 s) : ce que le joueur fait en boucle (collecter, combattre, construire, courir…).
- **Récompense** : ce que l'action rapporte (monnaie, XP, objet).
- **Dépense** : à quoi sert la récompense (améliorations, zones, cosmétiques).
- **Objectif visible** : prochain palier affiché à l'écran (« 250 Coins pour débloquer la zone 2 »).

Genres qui marchent bien sur Roblox : simulator (clic/collecte + rebirth), tycoon (achats de machines),
obby (parcours + checkpoints), tower defense, survie/horreur coop, roleplay. Identifie le genre le plus proche
et reprends ses conventions, les joueurs les connaissent.

## 2. Premières 60 secondes
- Le joueur doit **faire l'action principale en moins de 10 s**, sans lire de texte.
- Première récompense en moins de 30 s, premier achat en moins de 2 min.
- Indique où aller (flèche, beam, panneau lumineux).

## 3. Progression et équilibrage
- Mets **tous** les chiffres dans `src/shared/config.ts` (prix, gains, cooldowns, PV).
- Coûts exponentiels doux : `prix(n) = base * 1.15^n` (tycoon/simulator) ; gains linéaires ou ×1.1.
- Vérifie le temps pour atteindre chaque palier : vise 2 min, 5 min, 15 min, 45 min, 2 h…
- Rebirth/prestige : remet à zéro contre un multiplicateur permanent (×1.5 à ×2), seulement après ~30 min.
- Calcule un petit tableau (palier → coût → temps estimé) et montre-le à l'utilisateur quand il demande d'équilibrer.

## 4. Rétention
- Récompense quotidienne (série de jours) stockée dans `PlayerData`.
- Objectifs/quêtes courtes, codes promo, classement (OrderedDataStore).
- Multijoueur : donne une raison de jouer ensemble (bonus d'équipe, échanges, coop).

## 5. Livraison
Implémente par petites étapes jouables : boucle de base → récompense → dépense → UI → polish (sons, effets).
Après chaque étape, playtest (skill `playtest`).
