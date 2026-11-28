import { Players, RunService } from "@rbxts/services";
import { GameConfig } from "shared/config";
import { getEvent } from "shared/remotes";
import { NotificationService } from "./NotificationService";
import { PlayerDataService } from "./PlayerDataService";

/**
 * Console admin (ouverte avec F2 côté client).
 * Toutes les commandes sont vérifiées côté serveur.
 * Ajoutez vos commandes avec AdminService.register().
 */
type Command = {
	description: string;
	run: (caller: Player, args: string[]) => string;
};

const commands = new Map<string, Command>();

function isAdmin(player: Player) {
	if (RunService.IsStudio()) return true;
	if (GameConfig.adminUserIds.includes(player.UserId)) return true;
	if (game.CreatorType === Enum.CreatorType.User) return player.UserId === game.CreatorId;
	const [ok, rank] = pcall(() => player.GetRankInGroup(game.CreatorId));
	return ok && (rank as number) >= 255;
}

function findPlayer(caller: Player, query: string | undefined): Player | undefined {
	if (query === undefined || query === "me") return caller;
	const lower = query.lower();
	return Players.GetPlayers().find(
		(p) => p.Name.lower().sub(1, lower.size()) === lower || p.DisplayName.lower().sub(1, lower.size()) === lower,
	);
}

export namespace AdminService {
	export function register(name: string, description: string, run: Command["run"]) {
		commands.set(name.lower(), { description, run });
	}

	export function start() {
		register("help", "Liste des commandes", () => {
			const lines: string[] = [];
			for (const [name, cmd] of commands) lines.push(`${name} — ${cmd.description}`);
			lines.sort();
			return lines.join("\n");
		});
		register("give", "give <joueur|me> <montant> : donne de la monnaie", (caller, args) => {
			const target = findPlayer(caller, args[0]);
			const amount = tonumber(args[1]);
			if (!target || amount === undefined) return "Usage : give <joueur|me> <montant>";
			PlayerDataService.addCurrency(target, amount);
			return `+${amount} ${GameConfig.currencyName} pour ${target.Name}`;
		});
		register("item", "item <joueur|me> <itemId> [quantité]", (caller, args) => {
			const target = findPlayer(caller, args[0]);
			const itemId = args[1];
			const amount = tonumber(args[2]) ?? 1;
			if (!target || itemId === undefined) return "Usage : item <joueur|me> <itemId> [quantité]";
			PlayerDataService.addItem(target, itemId, amount);
			return `${amount}x ${itemId} pour ${target.Name}`;
		});
		register("reset", "reset <joueur|me> : remet les données à zéro", (caller, args) => {
			const target = findPlayer(caller, args[0]);
			if (!target) return "Joueur introuvable";
			PlayerDataService.reset(target);
			return `Données de ${target.Name} réinitialisées`;
		});
		register("data", "data <joueur|me> : affiche les données", (caller, args) => {
			const target = findPlayer(caller, args[0]);
			const data = target && PlayerDataService.get(target);
			if (!target || !data) return "Données introuvables";
			const items: string[] = [];
			for (const [id, n] of pairs(data.items)) items.push(`${id}=${n}`);
			return `${target.Name} : ${data.currency} ${GameConfig.currencyName}, objets [${items.join(", ")}], connexions ${data.stats.joins}`;
		});
		register("speed", "speed <joueur|me> <vitesse>", (caller, args) => {
			const target = findPlayer(caller, args[0]);
			const speed = tonumber(args[1]);
			const humanoid = target?.Character?.FindFirstChildOfClass("Humanoid");
			if (!humanoid || speed === undefined) return "Usage : speed <joueur|me> <vitesse>";
			humanoid.WalkSpeed = speed;
			return `Vitesse de ${target!.Name} : ${speed}`;
		});
		register("tp", "tp <joueur> [cible|me] : téléporte un joueur vers un autre", (caller, args) => {
			const from = findPlayer(caller, args[0]);
			const to = findPlayer(caller, args[1]);
			const fromRoot = from?.Character?.FindFirstChild("HumanoidRootPart") as BasePart | undefined;
			const toRoot = to?.Character?.FindFirstChild("HumanoidRootPart") as BasePart | undefined;
			if (!fromRoot || !toRoot) return "Usage : tp <joueur> [cible|me]";
			fromRoot.CFrame = toRoot.CFrame.add(new Vector3(0, 4, 0));
			return `${from!.Name} → ${to!.Name}`;
		});
		register("announce", "announce <message> : notification à tous", (_caller, args) => {
			NotificationService.notifyAll(args.join(" "), "info", 6);
			return "Annonce envoyée";
		});
		register("kick", "kick <joueur> [raison]", (caller, args) => {
			const target = findPlayer(caller, args[0]);
			if (!target || target === caller) return "Joueur introuvable";
			target.Kick(args.size() > 1 ? args.filter((_, i) => i > 0).join(" ") : "Expulsé par un admin");
			return `${target.Name} expulsé`;
		});

		const output = getEvent("AdminOutput");
		getEvent("AdminCommand").OnServerEvent.Connect((player, raw) => {
			if (!isAdmin(player)) {
				output.FireClient(player, "Accès refusé.");
				return;
			}
			if (!typeIs(raw, "string") || raw.size() > 500) return;
			const parts = raw.split(" ").filter((s) => s !== "");
			const name = parts.shift()?.lower();
			const cmd = name !== undefined ? commands.get(name) : undefined;
			if (!cmd) {
				output.FireClient(player, `Commande inconnue : ${name ?? ""}. Tape "help".`);
				return;
			}
			const [ok, result] = pcall(cmd.run, player, parts);
			output.FireClient(player, ok ? result : `Erreur : ${result}`);
		});
	}
}
