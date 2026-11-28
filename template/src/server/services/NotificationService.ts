import { Players } from "@rbxts/services";
import { getEvent, NotifyKind } from "shared/remotes";

/** Envoie des notifications (toasts) aux joueurs. */
export namespace NotificationService {
	export function notify(player: Player, text: string, kind: NotifyKind = "info", duration = 4) {
		getEvent("Notify").FireClient(player, text, kind, duration);
	}

	export function notifyAll(text: string, kind: NotifyKind = "info", duration = 4) {
		for (const player of Players.GetPlayers()) notify(player, text, kind, duration);
	}
}
