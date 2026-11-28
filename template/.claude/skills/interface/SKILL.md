---
name: interface
description: Créer ou modifier l'interface joueur (HUD, menus, boutiques, inventaire, popups) en restant lisible sur mobile, tablette, PC et console.
---

# Interface Roblox

## Base
- Construis l'UI en code avec `src/client/ui/kit.ts` (`screen`, `panel`, `label`, `button`, `make`, `tween`, `Theme`).
- Un controller par écran (`client/controllers/ShopController.ts`…) démarré dans `main.client.ts`.
- Les données affichées viennent de `DataController.observe()` — jamais d'un calcul local qui pourrait diverger du serveur.

## Mobile d'abord (≈ 60 % des joueurs)
- Tailles en **Scale** + `UISizeConstraint`/`UIAspectRatioConstraint` ; évite les tailles en pixels fixes trop grandes.
- Boutons ≥ 44 px de haut, espacés de 8 px minimum.
- Rien dans les 60 px du haut à gauche (menu Roblox) ni sur le joystick (bas gauche) ou le bouton saut (bas droite).
- Texte ≥ 14 px, contraste fort ; `TextScaled` seulement avec `UITextSizeConstraint`.
- Toute fonction clavier (ex. F2, E) doit avoir un bouton tactile équivalent (sauf la console admin).

## Lisibilité
- Un seul panneau modal ouvert à la fois ; bouton fermer (X) en haut à droite, et fermeture en cliquant à côté.
- Animations courtes (0.15–0.3 s) avec `tween`.
- Couleurs depuis `Theme` pour garder une identité cohérente ; ajoute des couleurs au thème plutôt qu'en dur.

## Vérifier
Lance un playtest, prends une capture d'écran, vérifie : pas de texte coupé, rien hors écran, pas de chevauchement.
Si possible, teste aussi en émulation téléphone (Device Emulator de Studio).
