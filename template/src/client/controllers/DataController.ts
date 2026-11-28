import { PlayerData } from "shared/data";
import { getEvent, getFunction } from "shared/remotes";

/** Copie locale (lecture seule) des données du joueur, tenue à jour par le serveur. */
let current: PlayerData | undefined;
const listeners: Array<(data: PlayerData) => void> = [];

export namespace DataController {
	export function get() {
		return current;
	}

	/** Appelé à chaque changement (et immédiatement si les données sont déjà là). */
	export function observe(listener: (data: PlayerData) => void) {
		listeners.push(listener);
		if (current) task.spawn(listener, current);
	}

	export function start() {
		getEvent("DataChanged").OnClientEvent.Connect((data: unknown) => {
			current = data as PlayerData;
			for (const listener of listeners) task.spawn(listener, current);
		});
		task.spawn(() => {
			const data = getFunction("GetData").InvokeServer() as PlayerData | undefined;
			if (data && !current) {
				current = data;
				for (const listener of listeners) task.spawn(listener, data);
			}
		});
	}
}
