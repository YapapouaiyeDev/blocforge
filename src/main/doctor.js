const fs = require("fs");
const os = require("os");
const path = require("path");
const { which, run, isWin, readJson } = require("./util");

/** Chemin du lanceur MCP officiel de Roblox Studio (installé avec Studio). */
function studioMcpPath() {
  if (isWin) {
    const p = path.join(process.env.LOCALAPPDATA || "", "Roblox", "mcp.bat");
    return fs.existsSync(p) ? p : null;
  }
  const mac = path.join(os.homedir(), "Library", "Application Support", "Roblox", "mcp.sh");
  return fs.existsSync(mac) ? mac : null;
}

function studioInstalled() {
  if (isWin) {
    const dir = path.join(process.env.LOCALAPPDATA || "", "Roblox", "Versions");
    try {
      return fs.readdirSync(dir).some((v) => fs.existsSync(path.join(dir, v, "RobloxStudioBeta.exe")));
    } catch {
      return false;
    }
  }
  return fs.existsSync("/Applications/RobloxStudio.app");
}

/** Plugin BloxForge Bridge : le MCP maison ne marche que s'il est dans Studio. */
function bridgePluginInstalled() {
  try {
    const { pluginDirs } = require("../mcp/studio/paths");
    return pluginDirs().some((dir) => fs.existsSync(path.join(dir, "BloxForgeBridge.lua")));
  } catch {
    return false;
  }
}

function rojoPluginInstalled() {
  const dir = isWin
    ? path.join(process.env.LOCALAPPDATA || "", "Roblox", "Plugins")
    : path.join(os.homedir(), "Documents", "Roblox", "Plugins");
  try {
    return fs.readdirSync(dir).some((f) => /rojo/i.test(f));
  } catch {
    return false;
  }
}

async function version(cmd, args = ["--version"]) {
  const bin = which(cmd);
  if (!bin) return { ok: false, path: null, version: null };
  const r = await run(bin, args, { timeoutMs: 15000 });
  const line = (r.out || "").split(/\r?\n/).find((l) => l.trim()) || "";
  return { ok: r.code === 0, path: bin, version: line.trim().slice(0, 80) };
}

/**
 * Freebuff : on ne l'exécute pas pour connaître sa version. À son premier lancement, le CLI
 * télécharge ~47 Mo et affiche sa progression : le sonder au démarrage de BloxForge
 * déclencherait ce téléchargement (et le délai de 15 s pourrait le tuer en plein milieu).
 * On lit donc la version du paquet npm installé, à côté du lanceur.
 */
function freebuffCheck() {
  const bin = which("freebuff");
  if (!bin) return { ok: false, path: null, version: null };
  let dir = path.dirname(bin);
  try {
    dir = path.dirname(fs.realpathSync(bin));
  } catch {}
  for (let i = 0; i < 8; i++) {
    for (const file of [path.join(dir, "package.json"), path.join(dir, "node_modules", "freebuff", "package.json")]) {
      const pkg = readJson(file, null);
      if (pkg && pkg.name === "freebuff" && pkg.version) return { ok: true, path: bin, version: String(pkg.version).slice(0, 80) };
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return { ok: true, path: bin, version: null };
}

async function check() {
  const [node, npm, git, rojo, cargo, claude, freebuff, codex, opencode, antigravity] = await Promise.all([
    version("node"),
    version("npm"),
    version("git"),
    version("rojo"),
    version("cargo"),
    version("claude"),
    freebuffCheck(),
    version("codex"),
    version("opencode"),
    version("agy"),
  ]);
  return {
    tools: { node, npm, git, rojo, cargo, claude, freebuff, codex, opencode, antigravity },
    studio: {
      installed: studioInstalled(),
      mcp: studioMcpPath(),
      rojoPlugin: rojoPluginInstalled(),
      bridgePlugin: bridgePluginInstalled(),
    },
  };
}

module.exports = { check, studioMcpPath };
