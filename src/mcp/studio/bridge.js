#!/usr/bin/env node
"use strict";
/**
 * Pont BloxForge ⇄ Roblox Studio.
 *
 * Un seul pont tourne par ordinateur (démon node détaché). Le plugin Roblox Studio
 * (`plugin/BloxForgeBridge.lua`) l'interroge en boucle sur 127.0.0.1 ; les serveurs MCP
 * des agents (un par agent) s'y connectent avec un jeton et lui demandent d'exécuter du Luau.
 *
 * Pourquoi un démon séparé : plusieurs agents ouvrent plusieurs serveurs MCP, mais un seul
 * Studio n'a qu'un plugin. Le pont est la boîte aux lettres unique (file de commandes par Studio).
 *
 * Sécurité : écoute uniquement sur 127.0.0.1. Le canal de commande exige le jeton écrit dans
 * bridge.json (lisible par l'utilisateur seulement) ; le canal du plugin exige l'en-tête
 * `x-bf-bridge` et refuse toute requête portant un en-tête Origin (donc un site web).
 */
const fs = require("fs");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { bridgeFile, lockFile, stateDir } = require("./paths");

const VERSION = "1.0.0";
const SERVICE = "bloxforge-studio-bridge";
/** Ports essayés dans l'ordre (le plugin les connaît aussi). */
const PORTS = [34872, 34873, 34874, 34875, 34876];
/** Un Studio qui n'a pas interrogé le pont depuis ce délai est considéré fermé. */
const ONLINE_MS = 4000;
const OFFLINE_GRACE_MS = 9000;

/* ---------- petits outils ---------- */

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function pidAlive(pid) {
  if (!pid || !Number.isFinite(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === "EPERM";
  }
}

/** Requête HTTP locale avec délai borné. Ne jette jamais. */
function request(opts) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    let req;
    try {
      req = http.request(opts, (res) => {
        let out = "";
        res.setEncoding("utf8");
        res.on("data", (c) => {
          out += c;
          if (out.length > 4 * 1024 * 1024) req.destroy();
        });
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(out || "null");
          } catch {}
          finish({ status: res.statusCode || 0, json, text: out });
        });
      });
    } catch {
      finish({ status: 0, json: null, text: "" });
      return;
    }
    req.on("error", () => finish({ status: 0, json: null, text: "" }));
    req.setTimeout(opts.timeout || 5000, () => {
      req.destroy();
      finish({ status: 0, json: null, text: "" });
    });
    if (opts.body !== undefined) {
      try {
        req.write(JSON.stringify(opts.body));
      } catch {
        finish({ status: 0, json: null, text: "" });
        return;
      }
    }
    req.end();
  });
}

async function healthy(info) {
  if (!info || !info.port) return false;
  const r = await request({ host: "127.0.0.1", port: info.port, path: "/health", method: "GET", timeout: 1200 });
  return !!(r.json && r.json.service === SERVICE);
}

function readBody(req) {
  return new Promise((resolve) => {
    let out = "";
    req.setEncoding("utf8");
    req.on("data", (c) => {
      out += c;
      if (out.length > 8 * 1024 * 1024) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(out || "{}"));
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}

/* ---------- le pont ---------- */

/** Crée un pont en mémoire (sans écouter) : utilisé par le démon et par les tests. */
function createBridge() {
  const token = crypto.randomBytes(18).toString("hex");
  const studios = new Map();
  const pending = new Map();
  let seq = 0;

  const now = () => Date.now();
  const online = (s) => !!s && now() - s.lastSeen < ONLINE_MS;

  function publicStudios() {
    return [...studios.values()]
      .map((s) => ({
        id: s.id,
        name: s.name,
        placeId: s.placeId,
        gameId: s.gameId,
        mode: s.mode,
        pluginVersion: s.version,
        online: online(s),
        busy: s.busy,
        lastSeen: s.lastSeen,
      }))
      .sort((a, b) => b.lastSeen - a.lastSeen);
  }

  function pick(studioId) {
    const list = [...studios.values()].filter(online);
    if (!list.length) {
      throw new Error(
        "Roblox Studio n'est pas connecté au pont BloxForge. Ouvre Studio : le plugin « BloxForge Bridge » doit être installé et activé (BloxForge l'installe au démarrage ; redémarre Studio après la première installation).",
      );
    }
    if (studioId) {
      const found = list.find((s) => s.id === studioId || s.name === studioId || String(s.placeId) === String(studioId));
      if (!found) {
        const names = list.map((s) => `${s.name} (${s.id.slice(0, 8)}${s.mode === "play" ? ", en test" : ""})`).join(", ");
        throw new Error(`Studio introuvable : ${studioId}. Studios connectés : ${names}.`);
      }
      return found;
    }
    const edit = list.filter((s) => s.mode === "edit");
    if (edit.length) return edit.sort((a, b) => b.lastSeen - a.lastSeen)[0];
    return list.sort((a, b) => b.lastSeen - a.lastSeen)[0];
  }

  /** Enregistre un Studio qui interroge le pont ; renvoie ses commandes en attente. */
  function touch(info) {
    if (!info || typeof info.id !== "string" || !info.id) return null;
    let studio = studios.get(info.id);
    if (!studio) {
      studio = { id: info.id, name: "Roblox Studio", placeId: null, gameId: null, mode: "edit", version: "", lastSeen: 0, busy: 0, commands: [] };
      studios.set(info.id, studio);
    }
    if (info.name) studio.name = String(info.name).slice(0, 120);
    if (info.placeId != null) studio.placeId = info.placeId;
    if (info.gameId != null) studio.gameId = info.gameId;
    if (info.mode) studio.mode = String(info.mode).slice(0, 20);
    if (info.version) studio.version = String(info.version).slice(0, 20);
    studio.lastSeen = now();
    const commands = studio.commands.splice(0, studio.commands.length);
    return { studio, commands };
  }

  /** Met en file une commande Luau et attend la réponse du Studio concerné. */
  function exec({ studioId, code, args, timeout } = {}) {
    return new Promise((resolve) => {
      let studio;
      try {
        studio = pick(studioId);
      } catch (err) {
        resolve({ ok: false, error: err.message, noStudio: true });
        return;
      }
      const id = `c${(seq += 1)}`;
      const limit = Math.max(2000, Math.min(Number(timeout) || 25000, 120000));
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        studio.busy = Math.max(0, studio.busy - 1);
        resolve({
          ok: false,
          error: `Studio n'a pas répondu en ${Math.round(limit / 1000)} s (chunk Luau trop long, Studio occupé, ou fenêtre modale ouverte).`,
        });
      }, limit);
      pending.set(id, {
        studioId: studio.id,
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
      });
      studio.busy += 1;
      studio.commands.push({ id, op: "luau", code: String(code || ""), args: args && typeof args === "object" ? args : {} });
    });
  }

  function settle(msg) {
    const cmd = msg && pending.get(msg.id);
    if (!cmd) return false;
    pending.delete(msg.id);
    const studio = studios.get(cmd.studioId);
    if (studio) studio.busy = Math.max(0, studio.busy - 1);
    cmd.resolve({
      ok: msg.ok !== false,
      value: msg.value,
      error: msg.error,
      logs: Array.isArray(msg.logs) ? msg.logs : [],
    });
    return true;
  }

  /** Les Studio fermés ne doivent pas laisser d'agents bloqués. */
  function sweep() {
    const t = now();
    for (const [id, cmd] of pending) {
      const studio = studios.get(cmd.studioId);
      if (!studio || t - studio.lastSeen > OFFLINE_GRACE_MS) {
        pending.delete(id);
        cmd.resolve({ ok: false, error: "Roblox Studio s'est déconnecté (Studio fermé ou plugin désactivé)." });
      }
    }
  }

  async function handle(req, res) {
    const reply = (status, body) => {
      if (res.writableEnded) return;
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname === "/health") {
        return reply(200, { ok: true, service: SERVICE, version: VERSION, studios: publicStudios().filter((s) => s.online).length });
      }
      // Aucune page web ne doit pouvoir piloter Studio depuis le navigateur.
      if (req.headers.origin) return reply(403, { ok: false, error: "Requêtes d'origine navigateur refusées." });

      const body = req.method === "POST" ? await readBody(req) : {};
      if (body === null) return reply(400, { ok: false, error: "Corps JSON invalide." });

      if (url.pathname === "/studio/poll") {
        if (req.headers["x-bf-bridge"] !== "1") return reply(403, { ok: false, error: "En-tête x-bf-bridge manquant." });
        const r = touch(body);
        if (!r) return reply(400, { ok: false, error: "Studio sans identifiant." });
        return reply(200, { ok: true, bridge: VERSION, commands: r.commands });
      }

      if (url.pathname === "/studio/result") {
        if (req.headers["x-bf-bridge"] !== "1") return reply(403, { ok: false, error: "En-tête x-bf-bridge manquant." });
        return reply(200, { ok: settle(body) });
      }

      if (url.pathname === "/mcp") {
        if (req.headers["x-bf-token"] !== token) return reply(401, { ok: false, error: "Jeton invalide." });
        const op = body && body.op;
        if (op === "status") return reply(200, { ok: true, bridge: VERSION, studios: publicStudios() });
        if (op === "exec") return reply(200, await exec(body));
        return reply(400, { ok: false, error: `Opération inconnue : ${op}` });
      }

      return reply(404, { ok: false, error: "Route inconnue." });
    } catch (err) {
      return reply(500, { ok: false, error: err && err.message ? err.message : String(err) });
    }
  }

  function listen(port) {
    return new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        handle(req, res);
      });
      const onError = (err) => resolve({ error: err });
      server.once("error", onError);
      server.listen(port, "127.0.0.1", () => {
        server.removeListener("error", onError);
        resolve({ server, port });
      });
    });
  }

  return { token, handle, listen, exec, settle, sweep, touch, pick, publicStudios, studios, pending };
}

/* ---------- démon (un seul par ordinateur) ---------- */

let lockFd = null;

function acquireLock() {
  try {
    lockFd = fs.openSync(lockFile(), "wx");
    fs.writeSync(lockFd, String(process.pid));
    return true;
  } catch {
    if (pidAlive(lockOwner())) return false;
    try {
      fs.unlinkSync(lockFile());
    } catch {}
    try {
      lockFd = fs.openSync(lockFile(), "wx");
      fs.writeSync(lockFd, String(process.pid));
      return true;
    } catch {
      return false;
    }
  }
}

function releaseLock() {
  try {
    if (lockFd !== null) fs.closeSync(lockFd);
  } catch {}
  lockFd = null;
  try {
    fs.unlinkSync(lockFile());
  } catch {}
}

function lockOwner() {
  try {
    return Number(fs.readFileSync(lockFile(), "utf8")) || 0;
  } catch {
    return 0;
  }
}

async function runDaemon() {
  // Un pont déjà vivant : on ne fait rien.
  const existing = readJson(bridgeFile(), null);
  if (existing && (await healthy(existing))) process.exit(0);

  if (!acquireLock()) {
    // Un autre démon démarre : on lui laisse la place.
    const owner = lockOwner();
    if (!pidAlive(owner)) process.exit(1);
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      await delay(150);
      const info = readJson(bridgeFile(), null);
      if (info && (await healthy(info))) process.exit(0);
    }
    process.exit(0);
  }

  const bridge = createBridge();
  let bound = null;
  for (const port of PORTS) {
    const r = await bridge.listen(port);
    if (r.server) {
      bound = r;
      break;
    }
  }
  if (!bound) {
    releaseLock();
    process.exit(1);
  }

  writeJson(bridgeFile(), {
    port: bound.port,
    token: bridge.token,
    pid: process.pid,
    version: VERSION,
    startedAt: new Date().toISOString(),
  });

  const sweep = setInterval(() => bridge.sweep(), 1500);
  sweep.unref();

  const stop = () => {
    const info = readJson(bridgeFile(), null);
    if (info && info.pid === process.pid) {
      try {
        fs.unlinkSync(bridgeFile());
      } catch {}
    }
    releaseLock();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("exit", () => {
    try {
      fs.unlinkSync(lockFile());
    } catch {}
  });
}

/* ---------- côté client (serveurs MCP, app Electron) ---------- */

/** Dans l'app empaquetée, node ne peut pas lire dans app.asar : on lance la copie dépaquetée. */
function diskFile(file) {
  const unpacked = file.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  try {
    if (unpacked !== file && fs.existsSync(unpacked)) return unpacked;
  } catch {}
  return file;
}

function spawnDaemon() {
  const env = { ...process.env };
  // Lancé depuis Electron, execPath est electron.exe : sans ce drapeau, il rouvrirait l'app.
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = "1";
  const child = spawn(process.execPath, [diskFile(__filename), "--daemon"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    cwd: stateDir(),
    env,
  });
  child.unref();
  return child;
}

/** Renvoie { port, token, pid } du pont vivant, en le démarrant si besoin. */
async function ensureBridge({ autoStart = true } = {}) {
  const info = readJson(bridgeFile(), null);
  if (info && (await healthy(info))) return info;
  if (!autoStart) return null;
  spawnDaemon();
  const deadline = Date.now() + 7000;
  while (Date.now() < deadline) {
    await delay(150);
    const next = readJson(bridgeFile(), null);
    if (next && (await healthy(next))) return next;
  }
  return null;
}

class BridgeClient {
  constructor(info) {
    this.info = info;
  }

  async rpc(op, payload = {}, timeout = 90000) {
    const r = await request({
      host: "127.0.0.1",
      port: this.info.port,
      path: "/mcp",
      method: "POST",
      timeout,
      headers: { "x-bf-token": this.info.token, "content-type": "application/json" },
      body: { op, ...payload },
    });
    if (!r.json) throw new Error("Le pont BloxForge Studio ne répond plus. Redémarre ton agent pour le relancer.");
    return r.json;
  }

  status(timeout = 5000) {
    return this.rpc("status", {}, timeout);
  }

  exec(code, { args, studioId, timeout } = {}) {
    const limit = Math.max(2000, Math.min(Number(timeout) || 25000, 120000));
    return this.rpc("exec", { code, args: args || {}, studioId, timeout: limit }, limit + 8000);
  }
}

if (require.main === module) {
  runDaemon().catch(() => process.exit(1));
}

module.exports = { VERSION, SERVICE, PORTS, createBridge, ensureBridge, spawnDaemon, BridgeClient, healthy, request, readJson, writeJson };
