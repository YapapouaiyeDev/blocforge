"use strict";
/**
 * Pont vers le MCP officiel de Roblox Studio (`mcp.bat`).
 *
 * Le MCP BloxForge reste le seul serveur déclaré aux agents : il délègue ici ce que le plugin
 * Studio ne sait pas faire — assets générés par IA (mesh, matériau, animation, avatar, modèle
 * procédural), captures d'écran, recherche/envoi d'assets du Creator Store, sauvegarde de la
 * place et Open Cloud (boutique, réglages, analytics).
 *
 * Aucune dépendance npm : client JSON-RPC stdio minimal. Si le MCP officiel n'est pas activé
 * dans Studio, l'outil répond par une erreur claire au lieu de planter.
 *
 * Chemin : variable d'environnement BLOCFORGE_OFFICIAL_MCP (script .js ou .bat/.exe), sinon
 * %LOCALAPPDATA%\Roblox\mcp.bat fourni par Studio.
 */
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const PROTOCOL = "2025-06-18";
const DEFAULT_TIMEOUT = 180000;
const MAX_TIMEOUT = 600000;

/** Chemin du serveur officiel : { command, args, label } ou null s'il est introuvable. */
function resolveCommand() {
  const custom = process.env.BLOCFORGE_OFFICIAL_MCP;
  if (custom) {
    if (!fs.existsSync(custom)) return null;
    if (/\.(c|m)?js$/i.test(custom)) return { command: process.execPath, args: [custom], label: custom };
    return { command: process.env.ComSpec || "cmd.exe", args: ["/d", "/c", custom], label: custom };
  }
  const bat = path.join(process.env.LOCALAPPDATA || "", "Roblox", "mcp.bat");
  if (!fs.existsSync(bat)) return null;
  return { command: process.env.ComSpec || "cmd.exe", args: ["/d", "/c", bat], label: bat };
}

/** État lisible par les agents, sans lancer le serveur officiel. */
function describe() {
  const cmd = resolveCommand();
  return {
    available: !!cmd,
    path: cmd ? cmd.label : null,
    hint: cmd
      ? undefined
      : "MCP officiel introuvable. Il vient avec Roblox Studio : mets Studio à jour, puis active « Studio as MCP server » (Assistant → Manage MCP Servers).",
  };
}

class OfficialServer {
  constructor() {
    this.proc = null;
    this.buffer = "";
    this.stderr = "";
    this.seq = 0;
    this.pending = new Map();
    this.tools = null;
    this.ready = null;
  }

  start() {
    if (this.proc) return;
    const cmd = resolveCommand();
    if (!cmd) throw new Error(describe().hint);
    const child = spawn(cmd.command, cmd.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.proc = child;
    this.stderr = "";

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      this.stderr = (this.stderr + chunk).slice(-4000);
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      this.buffer += chunk;
      let index;
      while ((index = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, index).trim();
        this.buffer = this.buffer.slice(index + 1);
        if (!line) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue; // bruit éventuel de mcp.bat
        }
        this.settle(message);
      }
    });
    child.on("error", (err) => this.fail(`Impossible de lancer le MCP officiel : ${err.message}`));
    child.on("exit", () => {
      this.proc = null;
      this.ready = null;
      this.tools = null;
      this.fail("Le MCP officiel s'est arrêté (Studio fermé ?).");
    });
  }

  fail(reason) {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
  }

  settle(message) {
    if (!message || message.id === undefined) return;
    const entry = this.pending.get(message.id);
    if (!entry) return;
    this.pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) entry.reject(new Error(message.error.message || "Erreur du MCP officiel."));
    else entry.resolve(message.result);
  }

  send(payload) {
    if (!this.proc || !this.proc.stdin.writable) throw new Error("Le MCP officiel n'est pas lancé. Réessaie.");
    this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  request(method, params, timeout = DEFAULT_TIMEOUT) {
    const limit = Math.max(5000, Math.min(Number(timeout) || DEFAULT_TIMEOUT, MAX_TIMEOUT));
    return new Promise((resolve, reject) => {
      this.start();
      const id = (this.seq += 1);
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Le MCP officiel n'a pas répondu en ${Math.round(limit / 1000)} s.`));
      }, limit);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  /** Démarre et initialise le serveur officiel (une fois par processus). */
  async ensure() {
    if (!this.ready) {
      this.ready = (async () => {
        const result = await this.request(
          "initialize",
          { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "bloxforge-studio", version: "1.1.0" } },
          20000,
        );
        this.send({ jsonrpc: "2.0", method: "notifications/initialized" });
        return result;
      })();
      this.ready.catch(() => {
        this.ready = null;
        this.close();
      });
    }
    return this.ready;
  }

  async list(refresh = false) {
    await this.ensure();
    if (!this.tools || refresh) {
      const result = await this.request("tools/list", {}, 20000);
      this.tools = Array.isArray(result && result.tools) ? result.tools : [];
    }
    return this.tools;
  }

  /** Appelle un outil officiel et renvoie { text, json, isError }. */
  async call(name, args, timeout) {
    await this.ensure();
    const result = await this.request("tools/call", { name, arguments: args && typeof args === "object" ? args : {} }, timeout);
    const content = Array.isArray(result && result.content) ? result.content : [];
    const text = content
      .filter((part) => part && part.type === "text")
      .map((part) => String(part.text || ""))
      .join("\n");
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    return { text, json, isError: !!(result && result.isError) };
  }

  close() {
    const child = this.proc;
    this.proc = null;
    this.tools = null;
    this.ready = null;
    if (!child) return;
    try {
      child.stdin.end();
    } catch {}
    try {
      child.kill();
    } catch {}
  }
}

const shared = new OfficialServer();

module.exports = { describe, resolveCommand, call: (name, args, timeout) => shared.call(name, args, timeout), list: (refresh) => shared.list(refresh), close: () => shared.close() };
