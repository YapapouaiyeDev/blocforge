const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { isWin, killTree } = require("./util");

/**
 * Sait si Roblox Studio est en test (mode Play) en interrogeant le serveur MCP de Studio
 * (outil list_roblox_studios), comme le font les agents. Un seul client, réutilisé.
 */
const POLL_MS = 3000;

function mcpCommand() {
  if (!isWin) return null;
  const bat = path.join(process.env.LOCALAPPDATA || "", "Roblox", "mcp.bat");
  return fs.existsSync(bat) ? { file: process.env.ComSpec || "cmd.exe", args: ["/d", "/c", bat] } : null;
}

let proc = null;
let buf = "";
let nextId = 1;
const waiting = new Map();
let ready = null;

function stopClient() {
  if (proc) {
    try {
      killTree(proc); // cmd.exe + StudioMCP.exe
    } catch {}
  }
  proc = null;
  ready = null;
  for (const w of waiting.values()) w.reject(new Error("MCP arrêté"));
  waiting.clear();
}

function request(method, params, timeout = 8000) {
  return new Promise((resolve, reject) => {
    if (!proc) return reject(new Error("MCP absent"));
    const id = nextId++;
    const t = setTimeout(() => {
      waiting.delete(id);
      reject(new Error("MCP sans réponse"));
    }, timeout);
    waiting.set(id, { resolve: (v) => (clearTimeout(t), resolve(v)), reject: (e) => (clearTimeout(t), reject(e)) });
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

function startClient() {
  if (ready) return ready;
  const cmd = mcpCommand();
  if (!cmd) return Promise.reject(new Error("Studio MCP introuvable"));
  proc = spawn(cmd.file, cmd.args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  buf = "";
  proc.stdout.on("data", (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        const w = msg.id && waiting.get(msg.id);
        if (w) {
          waiting.delete(msg.id);
          msg.error ? w.reject(new Error(msg.error.message || "erreur MCP")) : w.resolve(msg.result);
        }
      } catch {}
    }
  });
  proc.on("exit", () => stopClient());
  proc.on("error", () => stopClient());
  ready = request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "blocforge-playwatch", version: "1.0.0" } }, 15000).then(() => {
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  });
  ready.catch(() => stopClient());
  return ready;
}

/** Liste des Studio ouverts : [{ name, placeId, mode }]. */
async function studios() {
  await startClient();
  const r = await request("tools/call", { name: "list_roblox_studios", arguments: {} });
  const text = ((r && r.content) || []).map((c) => c.text || "").join("");
  try {
    return (JSON.parse(text).studios || []).map((s) => ({ id: s.id, name: s.name, placeId: s.placeId, mode: s.mode }));
  } catch {
    return [];
  }
}

let current = { playing: false, studios: [], place: null };

/** Surveille Studio ; onChange({ playing, place }) à chaque changement. */
function watch(onChange) {
  let busy = false;
  let fails = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const list = await studios();
      fails = 0;
      const play = list.find((s) => /play|run/i.test(s.mode || ""));
      const next = { playing: !!play, studios: list, place: play ? play.name.replace(/\s*\(placeId:.*\)$/, "") : null };
      if (next.playing !== current.playing || next.place !== current.place) {
        current = next;
        onChange(current);
      } else current = next;
    } catch {
      // Studio fermé ou MCP indisponible : on considère qu'il n'y a pas de test en cours.
      if (++fails >= 2 && current.playing) {
        current = { playing: false, studios: [], place: null };
        onChange(current);
      }
      if (fails >= 3) stopClient(); // on relancera le client au prochain tour
    } finally {
      busy = false;
    }
  };
  tick();
  setInterval(tick, POLL_MS).unref();
}

function status() {
  return current;
}

/**
 * Fenêtres de plugins ouvertes dans Studio (lecture seule) : [{ title, widget }], regroupées par plugin.
 * Exemple : « Apex Animator - Values » et « Apex Animator - Ortho Views » → plugin « Apex Animator ».
 */
const LIST_PLUGINS = `
local out = {}
for _, w in ipairs(game:GetService("PluginGuiService"):GetChildren()) do
	local ok, title = pcall(function() return w.Title end)
	table.insert(out, (ok and title or "") .. "\\t" .. w.Name)
end
return table.concat(out, "\\n")`;

/** Exécute du Luau (lecture seule de préférence) dans le DataModel d'édition d'un Studio. Retourne le texte renvoyé. */
async function runLuau(code, studioId, timeout = 15000) {
  const r = await request("tools/call", { name: "execute_luau", arguments: { code, datamodel_type: "Edit", studio_id: studioId } }, timeout);
  const text = ((r && r.content) || []).map((c) => c.text || "").join("");
  if (r && r.isError) throw new Error(text || "Studio a refusé l'exécution.");
  return text;
}

async function plugins() {
  const list = await studios();
  const s = list.find((x) => /edit/i.test(x.mode || "")) || list[0];
  if (!s) throw new Error("Roblox Studio n'est pas ouvert (ou son serveur MCP n'est pas activé).");
  if (!/edit/i.test(s.mode || "")) throw new Error("Studio est en test : arrête le jeu puis réessaie.");
  const text = await runLuau(LIST_PLUGINS, s.id).catch((e) => {
    throw new Error(e.message || "Studio a refusé la lecture des plugins.");
  });
  const groups = new Map();
  for (const line of text.split(/\r?\n/)) {
    const [title = "", widget = ""] = line.split("\t");
    const label = (title || widget).trim();
    if (!label || /^(PluginGui|Rojo_soundPlayer)$/.test(label)) continue;
    const name = label.split(/\s+[-–]\s+/)[0].replace(/\s+\d+(\.\d+)+$/, "").trim(); // « Rojo 7.7.1 » → « Rojo »
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(label);
  }
  return [...groups.entries()].map(([name, windows]) => ({ name, windows })).sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { watch, status, stopClient, plugins, studios, runLuau };
