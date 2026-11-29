#!/usr/bin/env node
/**
 * Filtre BloxForge devant le serveur MCP de Roblox Studio (pour les agents sans hooks, ex. OpenCode).
 * Il lance le vrai serveur (mcp.bat), transmet tout, mais demande d'abord à BloxForge si chaque
 * appel d'outil est permis (lancement du jeu désactivé, test de l'utilisateur en cours, file d'attente…).
 * Un appel refusé reçoit une réponse d'erreur expliquant pourquoi ; il n'atteint jamais Studio.
 * Si BloxForge ne répond pas, l'appel est transmis (le filtre ne bloque jamais Studio par erreur).
 */
const http = require("http");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");

// Adresse de BloxForge : variables du panneau, sinon le fichier écrit par BloxForge à côté de ce script
// (OpenCode lance ses serveurs MCP depuis son service d'arrière-plan, sans nos variables).
let port = Number(process.env.BLOCFORGE_HOOK_PORT || 0);
let token = process.env.BLOCFORGE_HOOK_TOKEN || "";
const pane = process.env.BLOCFORGE_PANE || "";
function refreshServer() {
  if (process.env.BLOCFORGE_HOOK_PORT) return;
  try {
    const s = JSON.parse(fs.readFileSync(path.join(__dirname, "server.json"), "utf8"));
    port = Number(s.port || 0);
    token = s.token || "";
  } catch {
    port = 0;
  }
}
const SERVER = "roblox-studio";

const bat = path.join(process.env.LOCALAPPDATA || "", "Roblox", "mcp.bat");
if (!fs.existsSync(bat)) {
  process.stderr.write("Roblox Studio MCP introuvable (mcp.bat).\n");
  process.exit(1);
}
const child = spawn(process.env.ComSpec || "cmd.exe", ["/d", "/c", bat], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
child.stdout.pipe(process.stdout);
child.on("exit", (code) => process.exit(code || 0));
const quit = () => {
  try {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
  } catch {}
  setTimeout(() => process.exit(0), 300);
};
process.stdin.on("end", quit);
process.on("SIGTERM", quit);

function ask(event, payload) {
  refreshServer(); // BloxForge a pu redémarrer depuis (nouveau port)
  return new Promise((resolve) => {
    if (!port || !token) return resolve(null);
    const req = http.request(
      { host: "127.0.0.1", port, path: "/hook", method: "POST", headers: { "content-type": "application/json", "x-blocforge-token": token }, timeout: 4000 },
      (res) => {
        let out = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (out += c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(out || "{}"));
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => (req.destroy(), resolve(null)));
    req.end(JSON.stringify({ pane, event, payload: { ...payload, cwd: process.cwd() } }));
  });
}

// Les messages sont traités dans l'ordre (un appel en attente de réponse de BloxForge bloque la suite).
let buf = "";
let chain = Promise.resolve();
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    chain = chain.then(() => handle(line));
  }
});

async function handle(line) {
  let msg = null;
  try {
    msg = JSON.parse(line);
  } catch {}
  if (msg && msg.method === "tools/call" && msg.params && msg.id !== undefined) {
    const args = msg.params.arguments || {};
    const tool_name = `mcp__${SERVER}__${msg.params.name}`;
    const tool_input = { is_start: args.is_start };
    const r = await ask("Gate", { tool_name, tool_input });
    const h = r && r.hookSpecificOutput;
    if (h && h.permissionDecision === "deny") {
      // resultType : exigé par la révision 2026-07-28 du protocole MCP (ignoré par les plus anciennes).
      const reply = { jsonrpc: "2.0", id: msg.id, result: { resultType: "complete", content: [{ type: "text", text: h.permissionDecisionReason || "Refusé par BloxForge." }], isError: true } };
      process.stdout.write(JSON.stringify(reply) + "\n");
      return;
    }
    // Arrêt du jeu : BloxForge libère Studio pour les autres agents.
    if (/start_stop_play$/.test(tool_name) && args.is_start === false) ask("Released", { tool_name, tool_input });
  }
  child.stdin.write(line + "\n");
}
