const { app, safeStorage } = require("electron");
const path = require("path");
const fs = require("fs");
const { readJson, writeJson } = require("./util");

const DEFAULTS = {
  workspaceDir: "",
  /** acceptEdits : l'agent modifie les fichiers et lance npm/npx/git + outils Studio. bypassPermissions : tout. */
  permissionMode: "acceptEdits",
  model: "",
  assetMode: "hybrid",
  defaultAgent: "claude",
  language: "fr",
  notifications: true,
  fontSize: 13,
  /** Les agents peuvent-ils lancer le jeu (playtest) dans Roblox Studio ? Désactivé par défaut. */
  allowPlaytest: false,
  /** Serveur MCP qui pilote Studio : "bloxforge" (plugin maison, par défaut) ou "official" (MCP de Roblox Studio). */
  studioMcp: "bloxforge",
  /** À l'ouverture d'un jeu : installe les dépendances si besoin et démarre la sync avec Studio. */
  autoConnectStudio: true,
  /** Régénère la carte du projet et la section BloxForge de CLAUDE.md / AGENTS.md quand un script change. */
  autoSyncAiContext: true,
  /** Plugins Studio que les agents peuvent utiliser : [{ name, note }]. */
  studioPlugins: [],
  /** Statistiques d'usage anonymes (voir stats.js). */
  usageStats: true,
};

function file() {
  return path.join(app.getPath("userData"), "settings.json");
}

function raw() {
  return readJson(file(), {});
}

/** Réglages envoyés à l'interface : les secrets n'en sortent jamais, seulement leur présence. */
function get() {
  const r = raw();
  const s = { ...DEFAULTS, ...r };
  delete s.secrets;
  // Dossier des jeux supprimé ou introuvable (disque débranché, dossier temporaire effacé…) :
  // on revient au dossier par défaut plutôt que d'afficher une liste vide.
  if (s.workspaceDir && !fs.existsSync(s.workspaceDir)) s.workspaceDir = "";
  if (!s.workspaceDir) {
    // Ancien nom « BlocForge » : on garde ce dossier s'il existe déjà.
    const legacy = path.join(app.getPath("documents"), "BlocForge");
    s.workspaceDir = fs.existsSync(legacy) ? legacy : path.join(app.getPath("documents"), "BloxForge");
  }
  return s;
}

function set(patch) {
  const next = { ...raw(), ...patch };
  if (!next.workspaceDir) next.workspaceDir = get().workspaceDir;
  writeJson(file(), next);
  return get();
}

/** Secret chiffré avec le coffre de Windows (DPAPI) via safeStorage. Valeur vide = suppression. */
function setSecret(name, value) {
  const r = raw();
  r.secrets = r.secrets || {};
  value = String(value || "").trim();
  if (!value) delete r.secrets[name];
  else if (safeStorage.isEncryptionAvailable()) r.secrets[name] = { enc: safeStorage.encryptString(value).toString("base64") };
  else r.secrets[name] = { plain: value };
  writeJson(file(), r);
  return get();
}

function getSecret(name) {
  const s = (raw().secrets || {})[name];
  if (!s) return "";
  try {
    if (s.enc) return safeStorage.decryptString(Buffer.from(s.enc, "base64"));
    return s.plain || "";
  } catch {
    return "";
  }
}

module.exports = { get, set, setSecret, getSecret };
