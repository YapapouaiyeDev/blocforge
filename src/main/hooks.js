const { app } = require("electron");
const fs = require("fs");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const { writeJson } = require("./util");

/**
 * Petit serveur HTTP local (127.0.0.1, port aléatoire, jeton secret) qui reçoit
 * les hooks de Claude Code : début/fin de tâche, attention, et avant/après chaque
 * modification de fichier (coordination entre agents). La réponse JSON est renvoyée
 * à Claude Code par le script client : refus d'une modification, contexte ajouté…
 * Le fichier de réglages est passé à Claude avec --settings : rien n'est écrit
 * dans le projet de l'utilisateur.
 */
async function start(onEvent) {
  const token = crypto.randomBytes(24).toString("hex");
  const server = http.createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/hook" || req.headers["x-blocforge-token"] !== token) {
      res.writeHead(404).end();
      return;
    }
    let body = "";
    req.on("data", (c) => {
      body += c;
      if (body.length > 200_000) req.destroy();
    });
    req.on("end", () => {
      let out = null;
      try {
        const msg = JSON.parse(body);
        if (typeof msg.pane === "string" && typeof msg.event === "string") out = onEvent(msg.pane, msg.event, msg.payload || {});
      } catch {}
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out || {}));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  // Le script est copié hors de l'archive de l'app (node ne lit pas dans un .asar).
  const dir = path.join(app.getPath("userData"), "hooks");
  fs.mkdirSync(dir, { recursive: true });
  const client = path.join(dir, "hook-client.js");
  fs.copyFileSync(path.join(__dirname, "hook-client.js"), client);
  // Barres obliques : la commande peut passer par bash (Git Bash) ou cmd.
  const clientPath = client.split(path.sep).join("/");
  const cmd = (ev) => ({ type: "command", command: `node "${clientPath}" ${ev}`, timeout: 10 });
  // Outils surveillés : modifications de fichiers et playtest Roblox Studio.
  // Tous les outils MCP : pendant que l utilisateur teste le jeu, ceux qui modifient Studio sont refusés.
  const TOOLS = "Edit|Write|MultiEdit|NotebookEdit|mcp__.*";
  const settingsFile = path.join(dir, "claude-hooks.json");
  writeJson(settingsFile, {
    hooks: {
      UserPromptSubmit: [{ hooks: [cmd("UserPromptSubmit")] }],
      Stop: [{ hooks: [cmd("Stop")] }],
      Notification: [{ hooks: [cmd("Notification")] }],
      PreToolUse: [{ matcher: TOOLS, hooks: [cmd("PreToolUse")] }],
      // Après chaque action (pas seulement les modifications) : sert aussi à prévenir un agent que Studio est libre.
      PostToolUse: [{ matcher: ".*", hooks: [cmd("PostToolUse")] }],
    },
  });
  // Antigravity CLI : même serveur, autre format de hooks (voir agy-hook.js).
  const agyHook = path.join(dir, "agy-hook.js");
  fs.copyFileSync(path.join(__dirname, "agy-hook.js"), agyHook);
  // Filtre Studio MCP pour les agents sans hooks (OpenCode) + adresse locale de BloxForge pour le joindre.
  fs.copyFileSync(path.join(__dirname, "studio-proxy.js"), path.join(dir, "studio-proxy.js"));
  writeJson(path.join(dir, "server.json"), { port, token });
  return { port, token, settingsFile, agyHook: agyHook.split(path.sep).join("/"), close: () => server.close() };
}

module.exports = { start };
