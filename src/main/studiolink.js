const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { readJson, writeJson, isWin } = require("./util");

/**
 * Lien automatique avec Roblox Studio.
 *
 * - Plugin Rojo : active « Auto Reconnect » (Studio se reconnecte tout seul au serveur Rojo
 *   déjà utilisé pour cette place) et désactive la fenêtre de confirmation du premier envoi.
 * - Studio MCP : active le serveur MCP de Studio (les agents peuvent piloter Studio).
 *
 * Studio garde ces réglages en mémoire et réécrit ses fichiers quand il tourne : on ne les
 * modifie donc que lorsque Studio est fermé (sinon on réessaie plus tard).
 */
const ROJO_WANTED = { Rojo_autoReconnect: true, Rojo_confirmationBehavior: "Never", Rojo_syncReminderPolling: true };

function robloxDir() {
  return isWin ? path.join(process.env.LOCALAPPDATA || "", "Roblox") : path.join(require("os").homedir(), "Library", "Roblox");
}

/** Comptes Roblox connus de Studio (dossiers numériques). */
function accounts() {
  const dir = robloxDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => /^\d{3,}$/.test(n) && fs.existsSync(path.join(dir, n, "InstalledPlugins")));
}

function pluginSettingsFile(account) {
  return path.join(robloxDir(), account, "InstalledPlugins", "0", "settings.json");
}
function assistantFile(account) {
  return path.join(robloxDir(), "AssistantSettings", `${account}.json`);
}

/** Ce qu'il reste à régler (vide = tout est prêt). */
function missing() {
  const out = [];
  for (const acc of accounts()) {
    const s = readJson(pluginSettingsFile(acc), {});
    if (Object.entries(ROJO_WANTED).some(([k, v]) => s[k] !== v)) out.push({ account: acc, what: "rojo" });
    const a = readJson(assistantFile(acc), {});
    if (!(a["mcp-server"] && a["mcp-server"].enabled === true)) out.push({ account: acc, what: "mcp" });
  }
  return out;
}

function studioRunning() {
  return new Promise((resolve) => {
    if (!isWin) {
      execFile("pgrep", ["-f", "RobloxStudio"], (err, out) => resolve(!err && !!String(out).trim()));
      return;
    }
    execFile("tasklist", ["/FI", "IMAGENAME eq RobloxStudioBeta.exe", "/NH"], { windowsHide: true }, (err, out) => resolve(!err && /RobloxStudioBeta/i.test(String(out))));
  });
}

function backup(file) {
  const bak = `${file}.blocforge-backup`;
  if (fs.existsSync(file) && !fs.existsSync(bak)) fs.copyFileSync(file, bak);
}

function applyNow() {
  const done = [];
  for (const m of missing()) {
    if (m.what === "rojo") {
      const file = pluginSettingsFile(m.account);
      backup(file);
      writeJson(file, { ...readJson(file, {}), ...ROJO_WANTED });
    } else {
      const file = assistantFile(m.account);
      backup(file);
      const a = readJson(file, {});
      writeJson(file, { ...a, "mcp-server": { ...(a["mcp-server"] || {}), enabled: true } });
    }
    done.push(m);
  }
  return done;
}

let state = { ready: false, pending: false, studioOpen: false, applied: [] };
let onChange = () => {};

/** Règle Studio si c'est nécessaire et possible. Renvoie l'état. */
async function check() {
  const todo = missing();
  if (!todo.length) {
    state = { ...state, ready: true, pending: false };
    return state;
  }
  const open = await studioRunning();
  if (open) state = { ...state, ready: false, pending: true, studioOpen: true };
  else {
    let applied = [];
    try {
      applied = applyNow();
    } catch (err) {
      state = { ...state, ready: false, pending: true, studioOpen: false, error: err.message };
      return state;
    }
    state = { ready: missing().length === 0, pending: false, studioOpen: false, applied: [...state.applied, ...applied] };
  }
  return state;
}

/** Vérifie régulièrement : dès que Studio est fermé, les réglages en attente sont appliqués. */
function watch(cb) {
  onChange = cb || onChange;
  const tick = async () => {
    const before = JSON.stringify(state);
    await check().catch(() => {});
    if (JSON.stringify(state) !== before) onChange(state);
  };
  tick();
  setInterval(tick, 15000).unref();
}

function status() {
  return state;
}

/** Port Rojo propre à chaque jeu : Studio ne se reconnecte jamais au mauvais jeu. */
function portFor(project) {
  let h = 0;
  for (const c of path.resolve(project).toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 34900 + (h % 900);
}

module.exports = { check, watch, status, portFor, missing };
