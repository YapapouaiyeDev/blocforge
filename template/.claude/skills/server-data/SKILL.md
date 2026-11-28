---
name: server-data
description: Écrire de la logique serveur sûre (RemoteEvents, validation anti-triche, sauvegarde de données, classements). À utiliser pour tout nouveau système de gameplay ou de données.
---

# Serveur et données

## Nouveau système
1. Crée `src/server/services/MonSystemeService.ts` avec `export namespace MonSystemeService { export function start() {...} }`.
2. Ajoute `MonSystemeService.start();` dans `main.server.ts` (après `PlayerDataService.start()`).
3. Nouveau remote : ajoute son nom dans `REMOTE_EVENTS` (ou `REMOTE_FUNCTIONS`) de `shared/remotes.ts`, puis `getEvent("Nom")`.

## Anti-triche (obligatoire)
- Tout ce qui vient du client est suspect : vérifie le type (`typeIs(x, "string")`), les bornes, la distance (`(a - b).Magnitude < 15`), et un **cooldown** par joueur (`Map<Player, number>` avec `os.clock()`).
- Ne laisse jamais le client dire combien il gagne : il dit « j'ai cliqué sur X », le serveur décide la récompense.
- Nettoie les `Map<Player, …>` dans `Players.PlayerRemoving`.

## Données
- Lis/modifie via `PlayerDataService.update(player, (d) => { ... })` : ça réplique automatiquement au client.
- Ajoute les nouveaux champs à `PlayerData` + `createDefaultData()`. Ne renomme pas un champ existant (perte de données) ; ajoute-en un nouveau et migre.
- Changer `dataStoreName` dans la config **réinitialise tout le monde** : ne le fais que si l'utilisateur le demande explicitement.
- Classement global : `DataStoreService.GetOrderedDataStore("Leaderboard")`, mise à jour toutes les 60 s max, lecture `GetSortedAsync(false, 50)` avec `pcall`.

## Performance
- Pas de boucle `while true` sans `task.wait`. Préfère les événements (`Touched`, `Changed`) et `RunService.Heartbeat` pour le continu.
- Limite les RemoteEvents à ~10/s par joueur ; regroupe les mises à jour.
- Détruis ce que tu crées (`Destroy()`), déconnecte les connexions inutiles.
