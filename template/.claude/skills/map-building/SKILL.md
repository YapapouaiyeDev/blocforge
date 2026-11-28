---
name: map-building
description: Construire ou modifier la map / le décor dans Roblox Studio via les outils MCP (terrain, parts, modèles, éclairage, spawn).
---

# Construction de map

## Méthode
1. Inspecte d'abord la scène (outils MCP de recherche dans l'arbre / inspection) pour ne pas écraser le travail existant.
2. Construis avec du **Luau exécuté dans Studio** via MCP (mode édition, pas pendant un playtest) :
   - Tout dans `Workspace.Map` (Folder), sous-groupé par zone (`Map.Zone1`, `Map.Lobby`…).
   - `Anchored = true` pour tout le décor ; `CanCollide = false` pour les éléments décoratifs fins ; `CastShadow = false` sur les petits objets.
   - Noms clairs (`Checkpoint_3`, `ShopCounter`) : le code serveur les retrouve par nom.
3. `SpawnLocation` ancrée, dégagée, orientée vers l'objectif.
4. Éclairage : `Lighting.Technology = Future` ou `ShadowMap`, `Atmosphere` + `Sky` pour l'ambiance.

## Échelle Roblox
- Personnage ≈ 5 studs de haut. Portes 8×10, couloirs ≥ 10 de large, saut ≈ 7 studs de haut / 12 de long (obby : écarts de 6–10).
- Zones jouables compactes : le joueur doit voir l'objectif suivant.

## Qualité
- Pas de parts flottantes non voulues, pas de chevauchements qui scintillent (z-fighting) : décale de 0.01.
- Reste sous ~10 000 parts pour une map mobile ; fusionne/réutilise des modèles.
- Assets : voir le skill `assets` (bibliothèque Roblox ou génération).

## Après construction
Playtest + capture d'écran depuis le point de spawn. Rappelle à l'utilisateur de sauvegarder la place dans Studio (Ctrl+S) : la map n'est pas dans le code.
