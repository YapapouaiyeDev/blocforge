const fs = require("fs");
const os = require("os");
const path = require("path");
const { which, run, isWin } = require("./util");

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

async function check() {
  const [node, npm, git, rojo, cargo, claude, codex, opencode, antigravity] = await Promise.all([
    version("node"),
    version("npm"),
    version("git"),
    version("rojo"),
    version("cargo"),
    version("claude"),
    version("codex"),
    version("opencode"),
    version("agy"),
  ]);
  return {
    tools: { node, npm, git, rojo, cargo, claude, codex, opencode, antigravity },
    studio: {
      installed: studioInstalled(),
      mcp: studioMcpPath(),
      rojoPlugin: rojoPluginInstalled(),
    },
  };
}

module.exports = { check, studioMcpPath };
