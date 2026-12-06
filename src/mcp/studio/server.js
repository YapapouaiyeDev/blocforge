#!/usr/bin/env node
"use strict";
/**
 * MCP BloxForge Studio — serveur stdio.
 *
 * Remplace et étend le MCP officiel de Roblox Studio : au lieu de passer par `mcp.bat`,
 * il parle à un plugin Studio qui exécute le Luau demandé dans le contexte du plugin.
 * Résultat : accès à tout Studio (DataModel, scripts, sélection, caméra, historique,
 * console, playtest, fenêtres et actions des plugins installés), plus des outils
 * personnalisés définis par l'utilisateur.
 *
 * Ce fichier ne dépend d'aucun paquet npm : il est lancé directement par les agents
 * (`node src/mcp/studio/server.js`) via .mcp.json / opencode.json.
 */
const http = require("http");
const path = require("path");
const { ensureBridge, BridgeClient, readJson, VERSION } = require("./bridge");
const { TOOLS, byName, builtinNames } = require("./tools");
const { loadCustomTools } = require("./custom-tools");
const { stateDir } = require("./paths");
const official = require("./official");

const PROTOCOL = "2025-06-18";
const SERVER_NAME = "bloxforge-studio";

const INSTRUCTIONS = `Serveur MCP BloxForge Studio : pilote Roblox Studio directement via le plugin BloxForge Bridge.

À faire en premier : studio_status pour voir si Studio est connecté (et quel jeu est ouvert).
Outils principaux :
- run_luau : exécute n'importe quel Luau DANS Studio (le plus puissant ; BF.* et ARGS disponibles).
- get_tree, find_instances, inspect_instance : lire la scène ; set_properties, create_instance,
  clone_instance, move_instance, delete_instance, set_attributes, set_tags pour la modifier.
- read_script, write_script, grep_scripts, list_scripts : scripts Studio (pas les fichiers du projet).
- get_selection, set_selection, focus_camera, undo, redo : éditeur.
- start_stop_play, get_console_output : tester le jeu et lire les erreurs.
- insert_asset : insérer un modèle Roblox par ID.
- list_studio_plugins, plugin_windows, set_plugin_window : utiliser les plugins installés dans Studio
  (lire/piloter leurs fenêtres ; les clics ne sont pas simulables).
- fx_catalog, fx_register : lire et tenir le catalogue des effets (SFX + VFX) du jeu ; c'est la source
  de cohérence (rôles, volumes, palette, sons existants). À consulter avant tout son ou effet visuel.
- run_directives : exécuter dans Studio les directives « @ » écrites dans les scripts (-- @vfx, -- @sound, -- @plugin).
- batch : plusieurs modifications en UNE étape d'annulation (un seul Ctrl+Z). À préférer dès deux opérations.
- diff_script : diff unifié d'une réécriture de script AVANT de l'appliquer (apply=true pour écrire).
- official_tools, official_call : délèguent au MCP officiel de Studio ce que le plugin ne sait pas faire
  (assets générés par IA : mesh, matériau, animation, avatar ; capture d'écran ; Creator Store ; Open Cloud).
Les outils personnalisés de l'utilisateur (.blocforge/mcp-tools.json) apparaissent aussi dans la liste.
Toute modification de la scène est une étape d'annulation Studio : utilise undo pour revenir en arrière.`;

let client = null;
let clientInfo = null;

/* ---------- connexion au pont ---------- */

async function getClient() {
  if (client) {
    const st = await client.status(3000).catch(() => null);
    if (st && st.ok) return client;
    client = null;
  }
  const info = await ensureBridge();
  if (!info) {
    throw new Error(
      "Le pont BloxForge Studio n'a pas pu démarrer. Vérifie que Node.js est installé, puis rouvre Roblox Studio et réessaie.",
    );
  }
  client = new BridgeClient(info);
  clientInfo = info;
  return client;
}

/* ---------- garde-fous BloxForge (playtest, test de l'utilisateur) ---------- */

function gateInfo() {
  const port = Number(process.env.BLOCFORGE_HOOK_PORT || 0);
  const token = process.env.BLOCFORGE_HOOK_TOKEN || "";
  if (port && token) return { port, token };
  const saved = readJson(path.join(stateDir(), "..", "hooks", "server.json"), null);
  return saved && saved.port && saved.token ? saved : null;
}

function postJson(info, body, timeout = 4000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    let req;
    try {
      req = http.request(
        {
          host: "127.0.0.1",
          port: info.port,
          path: "/hook",
          method: "POST",
          timeout,
          headers: { "content-type": "application/json", "x-blocforge-token": info.token },
        },
        (res) => {
          let out = "";
          res.setEncoding("utf8");
          res.on("data", (c) => (out += c));
          res.on("end", () => {
            try {
              finish(JSON.parse(out || "null"));
            } catch {
              finish(null);
            }
          });
        },
      );
    } catch {
      finish(null);
      return;
    }
    req.on("error", () => finish(null));
    req.on("timeout", () => {
      req.destroy();
      finish(null);
    });
    req.end(JSON.stringify(body));
  });
}

/** null = autorisé, sinon raison du refus (sans BloxForge ouvert, on ne bloque rien). */
async function gate(tool, args) {
  const info = gateInfo();
  if (!info) return null;
  const r = await postJson(info, {
    pane: process.env.BLOCFORGE_PANE || "",
    event: "Gate",
    payload: { tool_name: `mcp__${SERVER_NAME}__${tool}`, tool_input: args || {}, cwd: process.cwd() },
  });
  const h = r && r.hookSpecificOutput;
  if (h && h.permissionDecision === "deny") return h.permissionDecisionReason || "Refusé par BloxForge.";
  return null;
}

function release(tool, args) {
  const info = gateInfo();
  if (!info) return;
  postJson(info, {
    pane: process.env.BLOCFORGE_PANE || "",
    event: "Released",
    payload: { tool_name: `mcp__${SERVER_NAME}__${tool}`, tool_input: args || {}, cwd: process.cwd() },
  }).catch(() => {});
}

/* ---------- outils ---------- */

/**
 * Réponse lisible par un agent : du JSON pur (donc facile à relire), sans y mélanger du texte.
 * Les print() du chunk exécuté reviennent dans `studioOutput`. Une valeur texte reste telle quelle.
 */
function formatResult(r) {
  const value = r && r.value;
  const logs = r && Array.isArray(r.logs) ? r.logs.slice(0, 100) : [];
  let text;
  if (logs.length) text = JSON.stringify({ result: value === undefined ? null : value, studioOutput: logs }, null, 2);
  else if (typeof value === "string") text = value;
  else if (value === undefined || value === null) text = "OK";
  else text = JSON.stringify(value, null, 2);
  return text.length > 60000 ? `${text.slice(0, 60000)}\n… (tronqué)` : text;
}

function customTools() {
  return loadCustomTools(process.cwd(), new Set(builtinNames));
}

async function statusReport() {
  const info = await ensureBridge();
  if (!info) {
    return JSON.stringify(
      {
        bridge: "arrêté",
        connected: false,
        hint: "Le pont local n'a pas démarré (Node.js introuvable ?). Ouvre BloxForge, puis Roblox Studio.",
      },
      null,
      2,
    );
  }
  const st = await new BridgeClient(info).status(4000).catch(() => null);
  const studios = (st && st.studios) || [];
  return JSON.stringify(
    {
      bridge: { version: VERSION, port: info.port, up: !!st },
      studios,
      connected: studios.some((s) => s.online),
      hint: studios.some((s) => s.online)
        ? undefined
        : "Aucun Studio connecté. Ouvre Roblox Studio ; le plugin « BloxForge Bridge » doit être présent dans l'onglet Plugins (BloxForge l'installe au démarrage, redémarre Studio après la première installation).",
      official: official.describe(),
      customTools: customTools().warnings,
    },
    null,
    2,
  );
}

async function runTool(name, args) {
  if (name === "studio_status") return statusReport();

  if (name === "reload_custom_tools") {
    const { tools, warnings } = customTools();
    return JSON.stringify({ count: tools.length, tools: tools.map((t) => ({ name: t.name, description: t.description })), warnings }, null, 2);
  }

  const builtin = byName.get(name);
  const custom = builtin ? null : customTools().tools.find((t) => t.name === name);
  const tool = builtin || custom;
  if (!tool) throw new Error(`Outil inconnu : ${name} (utilise reload_custom_tools si tu viens d'ajouter un outil personnalisé).`);

  // Outils qui tournent côté node (catalogue des effets, exécution des directives…).
  if (builtin && typeof builtin.execute === "function") {
    const blocked = await gate(name, args);
    if (blocked) throw new Error(blocked);
    const exec = async (code, luauArgs, studioId, timeout) => {
      const cli = await getClient();
      return cli.exec(code, { args: luauArgs || {}, studioId, timeout });
    };
    const out = await builtin.execute(args || {}, { exec });
    return typeof out === "string" ? out : JSON.stringify(out, null, 2);
  }

  const blocked = await gate(name, args);
  if (blocked) throw new Error(blocked);

  const cli = await getClient();
  const studioId = args && args.studio_id;
  const timeout = typeof tool.timeout === "function" ? tool.timeout(args) : tool.timeout;

  let code;
  let luauArgs;
  if (builtin) {
    code = tool.code(args);
    luauArgs = builtin.raw ? args.args || {} : { ...args };
  } else {
    code = tool.code;
    luauArgs = { ...args };
  }
  delete luauArgs.studio_id;

  const r = await cli.exec(code, { args: luauArgs, studioId, timeout });
  if (name === "start_stop_play" && args && args.is_start === false) release(name, args);
  if (!r || r.ok === false) throw new Error((r && r.error) || "Studio a refusé la commande.");
  return formatResult(r);
}

/* ---------- protocole MCP (stdio, un message JSON par ligne) ---------- */

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function result(id, payload) {
  write({ jsonrpc: "2.0", id, result: payload });
}

function toolText(id, text) {
  result(id, { resultType: "complete", content: [{ type: "text", text: String(text) }] });
}

function toolFailure(id, message) {
  result(id, { resultType: "complete", content: [{ type: "text", text: String(message) }], isError: true });
}

function error(id, code, message) {
  write({ jsonrpc: "2.0", id: id === undefined ? null : id, error: { code, message } });
}

async function handle(message) {
  const { id, method, params } = message;

  if (method === undefined) return; // réponse ou notification sans intérêt
  if (method === "initialize") {
    return result(id, {
      protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion : PROTOCOL,
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: SERVER_NAME, version: VERSION },
      instructions: INSTRUCTIONS,
    });
  }
  if (method === "notifications/initialized" || method === "notifications/cancelled") return;

  if (method === "ping") return result(id, {});

  if (method === "tools/list") {
    const custom = customTools();
    const tools = [
      ...TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
      ...custom.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
    ];
    return result(id, { tools });
  }

  if (method === "tools/call") {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    if (!name) return error(id, -32602, "Paramètre « name » manquant.");
    try {
      const text = await runTool(name, args);
      return toolText(id, text);
    } catch (err) {
      return toolFailure(id, err && err.message ? err.message : String(err));
    }
  }

  if (method === "resources/list") return result(id, { resources: [] });
  if (method === "resources/templates/list") return result(id, { resourceTemplates: [] });
  if (method === "prompts/list") return result(id, { prompts: [] });

  return error(id, -32601, `Méthode inconnue : ${method}`);
}

function main() {
  process.stderr.write(`[bloxforge-studio] MCP prêt (v${VERSION})\n`);
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        error(null, -32700, "JSON invalide.");
        continue;
      }
      handle(message).catch((err) => {
        process.stderr.write(`[bloxforge-studio] ${err && err.stack ? err.stack : err}\n`);
        if (message && message.id !== undefined) toolFailure(message.id, err && err.message ? err.message : String(err));
      });
    }
  });
  process.stdin.on("end", () => process.exit(0));
  process.on("uncaughtException", (err) => {
    process.stderr.write(`[bloxforge-studio] erreur : ${err && err.stack ? err.stack : err}\n`);
  });
}

if (require.main === module) main();

module.exports = { runTool, statusReport };
