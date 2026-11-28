import { ReplicatedStorage, RunService } from "@rbxts/services";

/**
 * Registre des RemoteEvents / RemoteFunctions.
 * Le serveur les crée, le client les attend. Ajoutez un nom ici pour en créer un nouveau.
 */
export const REMOTE_EVENTS = ["DataChanged", "Notify", "AdminCommand", "AdminOutput"] as const;
export const REMOTE_FUNCTIONS = ["GetData"] as const;

export type RemoteEventName = (typeof REMOTE_EVENTS)[number];
export type RemoteFunctionName = (typeof REMOTE_FUNCTIONS)[number];

const FOLDER_NAME = "Remotes";

function getFolder(): Folder {
	if (RunService.IsServer()) {
		let folder = ReplicatedStorage.FindFirstChild(FOLDER_NAME) as Folder | undefined;
		if (!folder) {
			folder = new Instance("Folder");
			folder.Name = FOLDER_NAME;
			folder.Parent = ReplicatedStorage;
		}
		return folder;
	}
	return ReplicatedStorage.WaitForChild(FOLDER_NAME) as Folder;
}

export function getEvent(name: RemoteEventName): RemoteEvent {
	const folder = getFolder();
	if (RunService.IsServer()) {
		let remote = folder.FindFirstChild(name) as RemoteEvent | undefined;
		if (!remote) {
			remote = new Instance("RemoteEvent");
			remote.Name = name;
			remote.Parent = folder;
		}
		return remote;
	}
	return folder.WaitForChild(name) as RemoteEvent;
}

export function getFunction(name: RemoteFunctionName): RemoteFunction {
	const folder = getFolder();
	if (RunService.IsServer()) {
		let remote = folder.FindFirstChild(name) as RemoteFunction | undefined;
		if (!remote) {
			remote = new Instance("RemoteFunction");
			remote.Name = name;
			remote.Parent = folder;
		}
		return remote;
	}
	return folder.WaitForChild(name) as RemoteFunction;
}

/** À appeler une fois au démarrage du serveur. */
export function createAllRemotes() {
	for (const name of REMOTE_EVENTS) getEvent(name);
	for (const name of REMOTE_FUNCTIONS) getFunction(name);
}

export type NotifyKind = "info" | "success" | "warning" | "error";
