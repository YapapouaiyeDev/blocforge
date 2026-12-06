---
name: assets
description: Trouver, insérer ou générer des assets (modèles 3D, textures, matériaux, icônes, sons) pour le jeu, gratuitement via la bibliothèque Roblox et les outils de génération de Studio.
---

# Assets (gratuits)

Le mode d'assets choisi dans BloxForge est indiqué dans tes instructions de session :
- **Bibliothèque** : uniquement des assets existants (Creator Store).
- **Hybride** (défaut) : cherche d'abord dans la bibliothèque, génère si rien ne convient.
- **Génération** : génère des assets sur mesure.

## Bibliothèque Roblox (Creator Store)
- Utilise les outils MCP de recherche/insertion d'assets (requêtes en **anglais**, courtes : `"wooden crate"`, `"fantasy tree"`).
- Préfère les modèles de créateurs vérifiés, peu de parts, **sans scripts**. Après insertion, supprime tout `Script`/`LocalScript` inattendu (risque de backdoor) et signale-le.
- Range dans `Workspace.Map` ou `ReplicatedStorage.Assets` (modèles clonés par le code).

## Génération (outils Studio)
- Modèles 3D, textures, matériaux : outils MCP de génération (mesh, texture, material, modèle procédural).
- Décris la forme, le style (« low poly », « cartoon »), la couleur et la taille en studs.
- Vérifie l'échelle après insertion (personnage ≈ 5 studs).

## Sons et icônes
- Sons : cherche dans le Creator Store (catégorie Audio). Pour un son **du jeu** (ramassage, impact, récompense),
suis `.claude/skills/fx/SKILL.md` et le catalogue `.blocforge/fx.md` : même `id`, même rôle et même volume que
le VFX associé, volume 0.3–0.6, `SoundService` pour les sons d'UI.
- Icônes d'UI : images du Creator Store (`rbxassetid://…`) ou formes simples en UI (cadres arrondis + texte/emoji).

## Règles
- Un asset doit respecter les règles de la communauté Roblox. Pas de marques/personnages protégés.
- Note les ids utilisés dans `src/shared/assets.ts` (crée-le si besoin) pour les retrouver.
