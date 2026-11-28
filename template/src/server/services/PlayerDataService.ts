import { DataStoreService, HttpService, Players, RunService } from "@rbxts/services";
import { GameConfig } from "shared/config";
import { createDefaultData, PlayerData, reconcile } from "shared/data";
import { getEvent, getFunction } from "shared/remotes";

/**
 * Sauvegarde des joueurs :
 * - chargement avec réessais,
 * - verrou de session (évite la duplication entre deux serveurs),
 * - sauvegarde auto + à la déconnexion + à la fermeture du serveur,
 * - réplication des données au client (DataChanged).
 */
interface StoredRecord {
	data: PlayerData;
	lock?: { jobId: string; time: number };
}

const LOCK_EXPIRY_SECONDS = 1800;
const MAX_RETRIES = 5;

const store = DataStoreService.GetDataStore(GameConfig.dataStoreName);
const profiles = new Map<Player, PlayerData>();
/** Joueurs dont les données ne sont pas sauvegardées (mode hors-ligne Studio). */
const offline = new Set<Player>();
const loadedSignal = new Instance("BindableEvent");
const jobId = RunService.IsStudio() ? `studio-${HttpService.GenerateGUID(false)}` : game.JobId;

function keyFor(player: Player) {
	return `player_${player.UserId}`;
}

function withRetries<T>(label: string, fn: () => T): T | undefined {
	for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
		const [ok, result] = pcall(fn);
		if (ok) return result as T;
		warn(`[PlayerData] ${label} échec (${attempt}/${MAX_RETRIES}) : ${result}`);
		task.wait(attempt * 1.5);
	}
	return undefined;
}

function loadProfile(player: Player): PlayerData | undefined {
	let loaded: PlayerData | undefined;
	const ok = withRetries("chargement", () => {
		store.UpdateAsync(keyFor(player), (old: unknown) => {
			const record = (old as StoredRecord | undefined) ?? { data: createDefaultData() };
			const now = os.time();
			const lockedElsewhere =
				record.lock !== undefined && record.lock.jobId !== jobId && now - record.lock.time < LOCK_EXPIRY_SECONDS;
			if (lockedElsewhere && !RunService.IsStudio()) {
				// Session encore ouverte ailleurs : on ne modifie rien et on réessaie.
				error("session verrouillée par un autre serveur");
			}
			record.data = reconcile(record.data ?? {}, createDefaultData());
			record.lock = { jobId, time: now };
			loaded = record.data;
			return $tuple(record);
		});
		return true;
	});
	return ok ? loaded : undefined;
}

function saveProfile(player: Player, release: boolean) {
	const data = profiles.get(player);
	if (!data || offline.has(player)) return;
	withRetries("sauvegarde", () => {
		store.UpdateAsync(keyFor(player), (old: unknown) => {
			const record = (old as StoredRecord | undefined) ?? { data };
			if (record.lock && record.lock.jobId !== jobId) {
				warn(`[PlayerData] Sauvegarde ignorée pour ${player.Name} : verrou d'un autre serveur.`);
				return $tuple(undefined);
			}
			record.data = data;
			record.lock = release ? undefined : { jobId, time: os.time() };
			return $tuple(record);
		});
		return true;
	});
}

function createLeaderstats(player: Player, data: PlayerData) {
	const folder = new Instance("Folder");
	folder.Name = "leaderstats";
	const value = new Instance("IntValue");
	value.Name = GameConfig.currencyName;
	value.Value = data.currency;
	value.Parent = folder;
	folder.Parent = player;
}

function replicate(player: Player) {
	const data = profiles.get(player);
	if (!data) return;
	getEvent("DataChanged").FireClient(player, data);
	const stat = player.FindFirstChild("leaderstats")?.FindFirstChild(GameConfig.currencyName) as IntValue | undefined;
	if (stat) stat.Value = data.currency;
}

export namespace PlayerDataService {
	/** Données d'un joueur (undefined tant qu'elles ne sont pas chargées). */
	export function get(player: Player) {
		return profiles.get(player);
	}

	/** Attend le chargement des données (max 30 s). */
	export function waitFor(player: Player): PlayerData | undefined {
		const start = os.clock();
		while (!profiles.has(player) && player.Parent && os.clock() - start < 30) {
			loadedSignal.Event.Wait();
		}
		return profiles.get(player);
	}

	/** Modifie les données puis les réplique au client. */
	export function update(player: Player, mutator: (data: PlayerData) => void) {
		const data = profiles.get(player);
		if (!data) return false;
		mutator(data);
		replicate(player);
		return true;
	}

	export function addCurrency(player: Player, amount: number) {
		return update(player, (data) => {
			data.currency = math.max(0, data.currency + amount);
		});
	}

	export function addItem(player: Player, itemId: string, amount = 1) {
		return update(player, (data) => {
			data.items[itemId] = (data.items[itemId] ?? 0) + amount;
		});
	}

	export function reset(player: Player) {
		return update(player, (data) => {
			const fresh = createDefaultData();
			fresh.purchaseHistory = data.purchaseHistory;
			for (const [key, value] of pairs(fresh)) {
				(data as unknown as Record<string, unknown>)[key] = value;
			}
		});
	}

	/** Force une sauvegarde immédiate (ex. après un achat). */
	export function saveNow(player: Player) {
		saveProfile(player, false);
	}

	export function start() {
		const onJoin = (player: Player) => {
			let data = loadProfile(player);
			if (!data && RunService.IsStudio()) {
				warn(
					"[PlayerData] DataStore indisponible en Studio (jeu non publié ou accès API désactivé). Données temporaires utilisées.",
				);
				data = createDefaultData();
				offline.add(player);
			}
			if (!data) {
				player.Kick("Impossible de charger tes données. Réessaie dans quelques instants.");
				return;
			}
			if (!player.Parent) {
				// Parti pendant le chargement : on libère le verrou.
				profiles.set(player, data);
				saveProfile(player, true);
				profiles.delete(player);
				return;
			}
			data.stats.joins += 1;
			profiles.set(player, data);
			createLeaderstats(player, data);
			replicate(player);
			loadedSignal.Fire(player);
		};

		Players.PlayerAdded.Connect((player) => task.spawn(onJoin, player));
		for (const player of Players.GetPlayers()) task.spawn(onJoin, player);

		Players.PlayerRemoving.Connect((player) => {
			saveProfile(player, true);
			profiles.delete(player);
			offline.delete(player);
		});

		getFunction("GetData").OnServerInvoke = (player) => profiles.get(player);

		// Temps de jeu + sauvegarde automatique.
		task.spawn(() => {
			let elapsed = 0;
			while (true) {
				task.wait(1);
				elapsed += 1;
				for (const [, data] of profiles) data.stats.playTimeSeconds += 1;
				if (elapsed >= GameConfig.autosaveSeconds) {
					elapsed = 0;
					for (const [player] of profiles) task.spawn(saveProfile, player, false);
				}
			}
		});

		game.BindToClose(() => {
			const pending: thread[] = [];
			for (const [player] of profiles) {
				pending.push(task.spawn(saveProfile, player, true));
			}
			const deadline = os.clock() + 25;
			while (os.clock() < deadline && pending.some((t) => coroutine.status(t) !== "dead")) {
				task.wait(0.1);
			}
		});
	}
}
