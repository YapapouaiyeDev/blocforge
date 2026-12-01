/**
 * Mises à jour automatiques de BloxForge (electron-updater).
 * Les installateurs sont publiés dans les releases GitHub du repo public
 * YapapouaiyeDev/blocforge-releases (voir "build.publish" dans package.json).
 * Vérifie au démarrage puis toutes les 4 heures, télécharge en arrière-plan,
 * et installe au prochain redémarrage (ou tout de suite si l'utilisateur le demande).
 */
const { app } = require("electron");
const { toDisplay } = require("./version");

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

let updater = null;
let emit = () => {};
let status = { state: "idle", version: null, progress: 0, error: null };

function set(patch) {
  status = { ...status, ...patch };
  emit(status);
}

function init(onStatus) {
  emit = onStatus || emit;
  // En développement (npm start), pas de mises à jour : il n'y a rien d'installé à remplacer.
  if (!app.isPackaged) {
    set({ state: "dev" });
    return;
  }
  ({ autoUpdater: updater } = require("electron-updater"));
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on("checking-for-update", () => set({ state: "checking", error: null }));
  updater.on("update-available", (info) => set({ state: "downloading", version: toDisplay(info.version), progress: 0 }));
  updater.on("update-not-available", () => set({ state: "latest", version: null }));
  updater.on("download-progress", (p) => set({ state: "downloading", progress: Math.round(p.percent || 0) }));
  updater.on("update-downloaded", (info) => set({ state: "ready", version: toDisplay(info.version), progress: 100 }));
  updater.on("error", (err) => set({ state: "error", error: (err && err.message ? err.message : String(err)).split("\n")[0] }));
  setTimeout(check, 10 * 1000);
  setInterval(check, CHECK_EVERY_MS);
}

async function check() {
  if (!updater) return status;
  // Ne relance pas une vérification pendant un téléchargement ou quand la mise à jour attend le redémarrage.
  if (status.state === "downloading" || status.state === "ready") return status;
  try {
    await updater.checkForUpdates();
  } catch (err) {
    set({ state: "error", error: (err && err.message ? err.message : String(err)).split("\n")[0] });
  }
  return status;
}

function install() {
  if (!updater || status.state !== "ready") throw new Error("Aucune mise à jour prête à installer.");
  // isSilent = true : pas d'assistant NSIS ; isForceRunAfter = true : BloxForge se relance après.
  setImmediate(() => updater.quitAndInstall(true, true));
  return true;
}

module.exports = { init, check, install, status: () => status };
