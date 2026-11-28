import { MarketplaceService, Players } from "@rbxts/services";
import { GameConfig, ProductReward } from "shared/config";
import { NotificationService } from "./NotificationService";
import { PlayerDataService } from "./PlayerDataService";

/**
 * Developer Products et Game Passes.
 * ProcessReceipt est idempotent : un achat n'est accordé qu'une seule fois,
 * même si Roblox rappelle le callback (historique sauvegardé dans le profil).
 */
const HISTORY_SIZE = 50;
const passCache = new Map<string, boolean>();

type CustomHandler = (player: Player) => boolean;
const customHandlers = new Map<number, CustomHandler>();

function grantReward(player: Player, reward: ProductReward) {
	if (reward.kind === "currency") {
		return PlayerDataService.addCurrency(player, reward.amount);
	}
	return PlayerDataService.addItem(player, reward.itemId, reward.amount);
}

export namespace MonetizationService {
	/** Gestionnaire personnalisé pour un produit (retourne true si accordé). */
	export function onProduct(productId: number, handler: CustomHandler) {
		customHandlers.set(productId, handler);
	}

	/** Le joueur possède-t-il ce Game Pass ? (nom logique défini dans GameConfig.gamePasses) */
	export function hasPass(player: Player, passName: string): boolean {
		const passId = GameConfig.gamePasses[passName];
		if (passId === undefined) return false;
		const cacheKey = `${player.UserId}:${passId}`;
		const cached = passCache.get(cacheKey);
		if (cached !== undefined) return cached;
		// Les typings récents attendent un `User`, mais le moteur accepte toujours l'UserId numérique.
		const [ok, owns] = pcall(() => MarketplaceService.UserOwnsGamePassAsync(player.UserId as never, passId));
		const result = ok && owns === true;
		if (ok) passCache.set(cacheKey, result);
		return result;
	}

	export function promptProduct(player: Player, productId: number) {
		MarketplaceService.PromptProductPurchase(player, productId);
	}

	export function promptPass(player: Player, passName: string) {
		const passId = GameConfig.gamePasses[passName];
		if (passId !== undefined) MarketplaceService.PromptGamePassPurchase(player, passId);
	}

	export function start() {
		MarketplaceService.PromptGamePassPurchaseFinished.Connect((player, passId, purchased) => {
			if (!purchased) return;
			passCache.set(`${player.UserId}:${passId}`, true);
			NotificationService.notify(player, "Merci pour ton achat !", "success");
		});

		Players.PlayerRemoving.Connect((player) => {
			for (const [key] of passCache) {
				if (key.sub(1, tostring(player.UserId).size() + 1) === `${player.UserId}:`) passCache.delete(key);
			}
		});

		MarketplaceService.ProcessReceipt = (receipt) => {
			const player = Players.GetPlayerByUserId(receipt.PlayerId);
			if (!player) return Enum.ProductPurchaseDecision.NotProcessedYet;

			const data = PlayerDataService.waitFor(player);
			if (!data) return Enum.ProductPurchaseDecision.NotProcessedYet;

			if (data.purchaseHistory.includes(receipt.PurchaseId)) {
				return Enum.ProductPurchaseDecision.PurchaseGranted;
			}

			let granted = false;
			const custom = customHandlers.get(receipt.ProductId);
			const reward = GameConfig.products[receipt.ProductId];
			if (custom) {
				const [ok, result] = pcall(custom, player);
				granted = ok && result === true;
			} else if (reward) {
				granted = grantReward(player, reward);
			} else {
				warn(`[Monetization] Produit ${receipt.ProductId} non configuré dans GameConfig.products`);
			}
			if (!granted) return Enum.ProductPurchaseDecision.NotProcessedYet;

			PlayerDataService.update(player, (d) => {
				d.purchaseHistory.push(receipt.PurchaseId);
				while (d.purchaseHistory.size() > HISTORY_SIZE) d.purchaseHistory.shift();
			});
			PlayerDataService.saveNow(player);
			NotificationService.notify(player, "Achat reçu, merci !", "success");
			return Enum.ProductPurchaseDecision.PurchaseGranted;
		};
	}
}
