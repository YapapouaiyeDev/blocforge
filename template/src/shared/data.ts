import { GameConfig } from "./config";

/** Données sauvegardées pour chaque joueur. Ajoutez vos champs ici. */
export interface PlayerData {
	currency: number;
	items: Record<string, number>;
	stats: {
		joins: number;
		playTimeSeconds: number;
	};
	/** Derniers achats traités (idempotence des Developer Products). */
	purchaseHistory: string[];
}

export function createDefaultData(): PlayerData {
	return {
		currency: GameConfig.startingCurrency,
		items: {},
		stats: { joins: 0, playTimeSeconds: 0 },
		purchaseHistory: [],
	};
}

/** Complète récursivement les champs manquants (anciennes sauvegardes). */
export function reconcile<T extends object>(data: object, template: T): T {
	const result: Record<string, unknown> = {};
	for (const [key, value] of pairs(data as Record<string, unknown>)) result[key] = value;
	for (const [key, templateValue] of pairs(template as Record<string, unknown>)) {
		const current = result[key];
		if (current === undefined) {
			result[key] = templateValue;
		} else if (typeIs(current, "table") && typeIs(templateValue, "table")) {
			result[key] = reconcile(current as object, templateValue as object);
		}
	}
	return result as T;
}
