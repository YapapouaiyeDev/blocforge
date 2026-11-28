---
name: monetization
description: Ajouter des Developer Products, Game Passes, boutique ou abonnements Robux de façon sûre et équitable. À utiliser pour tout ce qui touche aux achats Robux.
---

# Monétisation Roblox

## Ce qui existe déjà
- `MonetizationService` gère `ProcessReceipt` de façon **idempotente** (historique `purchaseHistory` dans `PlayerData`).
- Produits simples : ajoute `[productId]: { kind: "currency", amount: 1000 }` ou `{ kind: "item", itemId, amount }` dans `GameConfig.products`.
- Produit avec logique sur mesure : `MonetizationService.onProduct(productId, (player) => { ...; return true; })` — retourne `true` seulement si la récompense est bien donnée.
- Game Pass : ajoute `vip: <id>` dans `GameConfig.gamePasses`, puis `MonetizationService.hasPass(player, "vip")` côté serveur.

## Règles
1. **Ne jamais accorder un achat côté client.** Le client appelle seulement `MarketplaceService.PromptProductPurchase` (ou passe par un RemoteEvent).
2. `ProcessReceipt` ne doit être assigné **qu'une seule fois** (déjà fait). N'en crée pas un second.
3. Un Game Pass donne un avantage **permanent** ; un Developer Product est **consommable** (monnaie, boost temporaire).
4. Les IDs se créent dans le Creator Hub (Monétisation → Passes / Developer Products) — l'utilisateur doit les créer et te donner l'id. Si l'outil MCP Open Cloud est disponible, tu peux proposer de les créer.
5. Reste équitable : pas de pay-to-win écrasant en PvP, prix lisibles, pas de boîtes aléatoires payantes trompeuses (respecte les règles Roblox sur les loot boxes : afficher les probabilités).

## Boutique (UI)
- Bouton « Boutique » dans le HUD → panneau avec cartes (icône, nom, prix en Robux ⏣, bouton Acheter).
- Utilise `client/ui/kit.ts`. Prix indicatifs courants : petit pack 25–50 R$, moyen 99–199 R$, VIP 199–499 R$.
- Après achat : notification (déjà envoyée par le service) + mise à jour du HUD via `DataChanged`.

## Test
En Studio, les achats sont simulés (aucun Robux débité). Vérifie : récompense reçue une seule fois, sauvegarde OK après rejoin.
