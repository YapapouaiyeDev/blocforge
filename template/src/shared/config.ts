/**
 * Configuration centrale du jeu. Les agents IA modifient ce fichier en priorité
 * pour régler l'équilibrage, les produits et les administrateurs.
 */
export const GameConfig = {
	/** Nom affiché du jeu. */
	gameName: "__NAME__",

	/** Monnaie principale (affichée dans le HUD et le leaderboard). */
	currencyName: "Coins",
	startingCurrency: 0,

	/** Clé du DataStore. Changer la version réinitialise toutes les sauvegardes. */
	dataStoreName: "PlayerData_v1",
	autosaveSeconds: 120,

	/**
	 * Administrateurs autorisés à utiliser la console F2 (UserId Roblox).
	 * Le créateur du jeu (ou le propriétaire du groupe) est toujours admin.
	 */
	adminUserIds: [] as number[],

	/**
	 * Developer Products : ProductId -> récompense.
	 * Créez le produit dans le Creator Hub puis collez son id ici.
	 */
	products: {
		// 123456789: { kind: "currency", amount: 1000 },
	} as Record<number, ProductReward>,

	/** Game Passes : nom logique -> GamePassId. */
	gamePasses: {
		// vip: 123456789,
	} as Record<string, number>,
};

export type ProductReward = { kind: "currency"; amount: number } | { kind: "item"; itemId: string; amount: number };
