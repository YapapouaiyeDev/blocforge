"use strict";
/**
 * Chemins partagés entre l'app Electron et les serveurs MCP (processus node séparés).
 * Tout est rangé dans le dossier de données de BloxForge (BlocForge sur disque, ancien nom gardé).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

function appDataDir() {
  if (process.platform === "win32") return process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support");
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
}

/** Dossier d'état du pont (jeton, port, verrou). */
function stateDir() {
  const dir = path.join(appDataDir(), "BlocForge", "studio-bridge");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const bridgeFile = () => path.join(stateDir(), "bridge.json");
const lockFile = () => path.join(stateDir(), "bridge.lock");

/** Fichier des outils personnalisés valables pour tous les jeux. */
const globalToolsFile = () => path.join(appDataDir(), "BlocForge", "studio-tools.json");

/** Dossiers où Roblox Studio charge les plugins locaux (.lua uniquement : un .luau est ignoré). */
function pluginDirs() {
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return [path.join(local, "Roblox", "Plugins")];
  }
  if (process.platform === "darwin") return [path.join(os.homedir(), "Documents", "Roblox", "Plugins")];
  return [path.join(os.homedir(), ".local", "share", "Roblox", "Plugins")];
}

module.exports = { appDataDir, stateDir, bridgeFile, lockFile, globalToolsFile, pluginDirs };
