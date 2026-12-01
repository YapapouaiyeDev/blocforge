const { app } = require("electron");
const fs = require("fs");
const path = require("path");
const settings = require("./settings");
const versions = require("./versions");
const { studioMcpPath } = require("./doctor");
const { readJson, writeJson, isWin } = require("./util");

const TEXT_EXT = new Set([".ts", ".tsx", ".json", ".md", ".txt", ".lua", ".luau", ".toml", ""]);

function templateDir() {
  const packaged = path.join(process.resourcesPath || "", "template");
  if (app.isPackaged && fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "..", "..", "template");
}

/** "Mon Jeu Épique!" -> "Mon-Jeu-Epique" */
function slugify(name) {
  return (
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .replace(/[^A-Za-z0-9_-]/g, "")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "mon-jeu"
  );
}

function copyTemplate(src, dest, tokens) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (["node_modules", "out", "include"].includes(entry.name)) continue;
    const from = path.join(src, entry.name);
    const targetName = entry.name === "_gitignore" ? ".gitignore" : entry.name;
    const to = path.join(dest, targetName);
    if (entry.isDirectory()) {
      copyTemplate(from, to, tokens);
    } else if (TEXT_EXT.has(path.extname(entry.name)) || entry.name.startsWith("_")) {
      let content = fs.readFileSync(from, "utf8");
      for (const [k, v] of Object.entries(tokens)) content = content.split(k).join(v);
      fs.writeFileSync(to, content, "utf8");
    } else {
      fs.copyFileSync(from, to);
    }
  }
}

/** Configs MCP pour chaque agent (Claude Code, OpenCode). */
function writeAgentConfigs(dir) {
  const mcp = studioMcpPath();
  const studio = mcp ? (isWin ? { command: "cmd.exe", args: ["/c", mcp] } : { command: mcp, args: [] }) : null;

  // Si Claude Code a déjà Roblox Studio en MCP global, on ne le duplique pas au niveau projet.
  const claudeCfg = readJson(path.join(require("os").homedir(), ".claude.json"), {});
  const globalRoblox = Object.keys(claudeCfg.mcpServers || {}).some((n) => /roblox/i.test(n));
  writeJson(path.join(dir, ".mcp.json"), { mcpServers: studio && !globalRoblox ? { "roblox-studio": studio } : {} });

  writeJson(path.join(dir, ".claude", "settings.json"), {
    enableAllProjectMcpServers: true,
    permissions: {
      allow: ["Bash(npm:*)", "Bash(npx:*)", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)", "mcp__roblox-studio"],
      deny: ["Read(./.env)", "Read(./**/*.pem)"],
    },
  });

  writeOpencodeConfig(dir);


  // AGENTS.md (Codex, OpenCode, Antigravity…) = mêmes instructions que CLAUDE.md
  const claudeMd = path.join(dir, "CLAUDE.md");
  if (fs.existsSync(claudeMd)) fs.copyFileSync(claudeMd, path.join(dir, "AGENTS.md"));
}

/**
 * OpenCode 2.x : format « mcp.servers ». Studio passe par le filtre BloxForge (studio-proxy.js),
 * qui refuse ce qui est interdit (lancement du jeu désactivé, ton test en cours…) : OpenCode n'a pas de hooks.
 * Les autres réglages du fichier sont gardés ; l'ancien format (« mcp.roblox-studio ») est corrigé.
 */
function writeOpencodeConfig(dir) {
  const mcp = studioMcpPath();
  const proxy = path.join(require("electron").app.getPath("userData"), "hooks", "studio-proxy.js");
  const server = isWin && mcp && fs.existsSync(proxy)
    ? { type: "local", command: ["node", proxy] }
    : mcp
      ? { type: "local", command: isWin ? ["cmd.exe", "/c", mcp] : [mcp] }
      : null;
  const file = path.join(dir, "opencode.json");
  const cur = readJson(file, {});
  const { "roblox-studio": _old, servers = {}, ...restMcp } = cur.mcp || {};
  const nextServers = { ...servers };
  if (server) nextServers["roblox-studio"] = server;
  else delete nextServers["roblox-studio"];
  const next = {
    $schema: "https://opencode.ai/config.json",
    ...cur,
    instructions: cur.instructions || ["CLAUDE.md"],
    mcp: { ...restMcp, servers: nextServers },
  };
  if (JSON.stringify(next) !== JSON.stringify(cur)) writeJson(file, next);
}

function meta(dir) {
  const m = readJson(path.join(dir, ".blocforge", "project.json"), null);
  if (!m) return null;
  // Données locales (non versionnées) : date de dernière ouverture.
  const local = readJson(path.join(dir, ".blocforge", "local.json"), {});
  return { ...m, openedAt: local.openedAt || m.createdAt };
}

function list() {
  const root = settings.get().workspaceDir;
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => path.join(root, e.name))
    .map((dir) => {
      const m = meta(dir);
      if (!m) return null;
      return {
        ...m,
        path: dir,
        depsInstalled: fs.existsSync(path.join(dir, "node_modules", "roblox-ts")),
      };
    })
    .filter(Boolean)
    .sort((a, b) => (b.openedAt || b.createdAt).localeCompare(a.openedAt || a.createdAt));
}

async function create(name, customSlug) {
  name = String(name || "").trim();
  if (!name) throw new Error("Donne un nom à ton jeu.");
  const root = settings.get().workspaceDir;
  fs.mkdirSync(root, { recursive: true });
  const slug = slugify(customSlug || name);
  let dir = path.join(root, slug);
  let n = 2;
  while (fs.existsSync(dir)) dir = path.join(root, `${slug}-${n++}`);

  copyTemplate(templateDir(), dir, { __NAME__: name.replace(/"/g, "'"), __SLUG__: path.basename(dir).toLowerCase() });
  writeAgentConfigs(dir);
  const now = new Date().toISOString();
  writeJson(path.join(dir, ".blocforge", "project.json"), { name, slug: path.basename(dir), createdAt: now });
  writeJson(path.join(dir, ".blocforge", "local.json"), { openedAt: now });
  // Carte du projet + section BloxForge de CLAUDE.md / AGENTS.md dès la création (sans Studio).
  try {
    require("./aicontext").sync(dir, { name });
  } catch {}
  ensureIgnored(dir);
  await versions.init(dir);
  return { name, slug: path.basename(dir), path: dir, createdAt: now, depsInstalled: false };
}

/** Met à jour les infos du jeu (nom, IDs Roblox). */
function update(dir, patch) {
  const file = path.join(dir, ".blocforge", "project.json");
  const m = readJson(file, null);
  if (!m) throw new Error("Projet introuvable");
  for (const k of ["name", "placeId", "universeId", "groupId", "description"]) {
    if (patch && typeof patch[k] === "string") m[k] = patch[k].trim().slice(0, 200);
  }
  writeJson(file, m);
  return meta(dir);
}

/** Fichiers propres à BloxForge qui ne doivent jamais entrer dans les versions (ajoutés aussi aux anciens jeux). */
const IGNORED = [".blocforge/sessions.json", ".blocforge/local.json", ".blocforge/agents.json", ".blocforge/studio-tree.json", ".blocforge/*.tmp", ".blocforge/*.log", ".agents/hooks.json", ".opencode/plugin/blocforge.js"];

function ensureIgnored(dir) {
  const file = path.join(dir, ".gitignore");
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {}
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const missing = IGNORED.filter((l) => !lines.includes(l));
  if (missing.length) fs.writeFileSync(file, text.replace(/\s*$/, "\n") + missing.join("\n") + "\n", "utf8");
}

function touch(dir) {
  if (!meta(dir)) return;
  ensureIgnored(dir);
  try {
    writeOpencodeConfig(dir);
  } catch {}
  writeJson(path.join(dir, ".blocforge", "local.json"), { openedAt: new Date().toISOString() });
}

/** Régénère les configs MCP (utile si Studio a été installé après la création). */
function repairConfigs(dir) {
  writeAgentConfigs(dir);
}

function isProject(dir) {
  return !!meta(dir);
}

module.exports = { list, create, touch, update, slugify, repairConfigs, isProject, meta };
