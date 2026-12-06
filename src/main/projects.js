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

/** Chemin du serveur MCP sur le disque (node ne lit pas dans app.asar). */
function mcpServerPath() {
  const packed = path.join(__dirname, "..", "mcp", "studio", "server.js");
  const unpacked = packed.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  return unpacked !== packed && fs.existsSync(unpacked) ? unpacked : packed;
}

/** Le MCP de BloxForge : plugin Studio + pont local (voir src/mcp/studio). */
function bloxforgeMcp() {
  return { command: "node", args: [mcpServerPath()] };
}

/** Serveur MCP Studio choisi dans les paramètres : maison par défaut, officiel seulement s'il est demandé. */
function studioMcpMode() {
  return settings.get().studioMcp === "official" ? "official" : "bloxforge";
}

/** MCP officiel de Studio, derrière le filtre BloxForge (playtest désactivé, Studio occupé…) quand il existe. */
function officialMcp() {
  const mcp = studioMcpPath();
  if (!mcp) return null;
  const proxy = path.join(app.getPath("userData"), "hooks", "studio-proxy.js");
  if (isWin && fs.existsSync(proxy)) return { command: "node", args: [proxy] };
  return isWin ? { command: "cmd.exe", args: ["/c", mcp] } : { command: mcp, args: [] };
}

/* ---------------- section « Roblox Studio (MCP) » des instructions ---------------- */

/** Balises de la section générée : entre elles, le texte est réécrit ; le reste du fichier est gardé. */
const MCP_DOC_START = "<!-- BLOXFORGE:MCP -->";
const MCP_DOC_END = "<!-- /BLOXFORGE:MCP -->";
const MCP_DOC_TOOLS =
  "`get_tree`, `find_instances`, `inspect_instance`, `set_properties`, `create_instance`,\n  `read_script`, `write_script`, `grep_scripts`, `undo`, `redo`, `start_stop_play`, `get_console_output`,\n  `insert_asset`, `plugin_windows`…";

/** Ancienne section du template (les deux serveurs) : migrée vers les balises au premier passage. */
const MCP_DOC_LEGACY = [
  "## Roblox Studio (MCP)",
  "",
  "`.mcp.json` contient deux serveurs MCP :",
  "",
  "- **`bloxforge-studio`** (à préférer) : un plugin dans Studio exécute ce que tu demandes, avec accès à tout",
  "  (scène, scripts, sélection, caméra, historique, console, playtest, fenêtres des plugins installés).",
  "  Commence par `studio_status`. Outils : `get_tree`, `find_instances`, `inspect_instance`,",
  "  `set_properties`, `create_instance`, `read_script`, `write_script`, `grep_scripts`, `undo`, `redo`,",
  "  `start_stop_play`, `get_console_output`, `insert_asset`, `plugin_windows`…",
  "- **`roblox-studio`** (MCP officiel) : garde-le pour les captures d'écran et la recherche d'assets.",
  "",
  "Les mêmes serveurs sont écrits dans `.agents/mcp.json` pour Freebuff CLI (il ne lit que ce fichier).",
  "Les outils personnalisés du projet (`.blocforge/mcp-tools.json`) apparaissent aussi comme outils MCP.",
].join("\n");

/** Contenu de la section pour le serveur choisi : un seul serveur, jamais les deux. */
function mcpDocSection(mode) {
  if (mode === "official") {
    return [
      "## Roblox Studio (MCP)",
      "",
      "`.mcp.json` déclare un seul serveur MCP Studio : le **MCP officiel de Roblox Studio** (`roblox-studio`),",
      "choisi dans les paramètres de BloxForge. C'est lui qui pilote Studio (scène, scripts, sélection, caméra,",
      "historique, console, playtest, captures, recherche d'assets).",
      "N'appelle jamais `bloxforge-studio` : il n'est pas déclaré dans ce mode.",
      "BloxForge filtre les appels (lancement du jeu désactivé, test de l'utilisateur en cours, file d'attente).",
      "",
      "Le même serveur est écrit dans `.agents/mcp.json` pour Freebuff CLI (il ne lit que ce fichier).",
    ].join("\n");
  }
  return [
    "## Roblox Studio (MCP)",
    "",
    "`.mcp.json` déclare un seul serveur MCP Studio : celui de BloxForge.",
    "",
    "- **`bloxforge-studio`** : un plugin dans Studio exécute ce que tu demandes, avec accès à tout",
    "  (scène, scripts, sélection, caméra, historique, console, playtest, fenêtres des plugins installés).",
    "  Commence par `studio_status`. Outils : " + MCP_DOC_TOOLS,
    "  Construction en plusieurs morceaux : `batch` (un seul Ctrl+Z). Avant de réécrire un script : `diff_script`.",
    "  Assets générés par IA, captures d'écran, Creator Store, Open Cloud : `official_call` (voir `official_tools`).",
    "",
    "N'appelle jamais `roblox-studio` : il n'est pas déclaré. Il n'apparaît que si l'utilisateur choisit",
    "« MCP officiel » dans les paramètres de BloxForge.",
    "",
    "Le même serveur est écrit dans `.agents/mcp.json` pour Freebuff CLI (il ne lit que ce fichier).",
    "Les outils personnalisés du projet (`.blocforge/mcp-tools.json`) apparaissent aussi comme outils MCP.",
  ].join("\n");
}

/** Bloc complet, balises comprises. */
function mcpDocBlock(mode) {
  return MCP_DOC_START + "\n" + mcpDocSection(mode) + "\n" + MCP_DOC_END;
}

/** Réécrit la section MCP des instructions d'un jeu existant (le reste du fichier est conservé). */
function syncMcpDocs(dir) {
  const block = mcpDocBlock(studioMcpMode());
  for (const name of ["CLAUDE.md", "AGENTS.md"]) {
    const file = path.join(dir, name);
    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    let next = text;
    const s = text.indexOf(MCP_DOC_START);
    const e = s === -1 ? -1 : text.indexOf(MCP_DOC_END, s);
    if (s !== -1 && e !== -1) {
      next = text.slice(0, s) + block + text.slice(e + MCP_DOC_END.length);
    } else if (text.includes(MCP_DOC_LEGACY)) {
      // Première migration : seule l'ancienne section est remplacée, les listes qui suivent sont gardées.
      next = text.replace(MCP_DOC_LEGACY, block);
      next = next.replace(MCP_DOC_END + "\n- **Avant de dire", MCP_DOC_END + "\n\n## Construire et tester dans Studio\n\n- **Avant de dire");
    }
    if (next !== text) fs.writeFileSync(file, next, "utf8");
  }
}

/**
 * MCP du projet pour Freebuff CLI : il ne lit que `.agents/mcp.json` (Claude Code lit
 * `.mcp.json`, OpenCode `opencode.json`). Sans ce fichier, Freebuff n'a aucun outil Studio :
 * ni `fx_register`, ni `run_directives` — il ne peut donc créer ni son ni effet dans le jeu.
 * Les serveurs déjà déclarés par l'utilisateur sont gardés.
 */
function writeAgentsMcp(dir) {
  const file = path.join(dir, ".agents", "mcp.json");
  const cur = readJson(file, {});
  const servers = { ...(cur && typeof cur.mcpServers === "object" && cur.mcpServers ? cur.mcpServers : {}) };
  if (studioMcpMode() === "official") {
    delete servers["bloxforge-studio"];
    const official = officialMcp();
    if (official) servers["roblox-studio"] = official;
  } else {
    delete servers["roblox-studio"];
    servers["bloxforge-studio"] = bloxforgeMcp();
  }
  const next = { ...cur, mcpServers: servers };
  if (JSON.stringify(next) !== JSON.stringify(cur)) writeJson(file, next);
}

/**
 * Serveurs MCP du projet (Claude Code, Codex… via .mcp.json).
 * Un seul serveur Studio, celui choisi dans les paramètres : `bloxforge-studio` (plugin maison, par
 * défaut) ou `roblox-studio` (MCP officiel). Jamais les deux : l'agent ne doit pas pouvoir se tromper.
 */
function writeMcpConfigs(dir) {
  const servers = {};
  if (studioMcpMode() === "official") {
    const official = officialMcp();
    if (official) servers["roblox-studio"] = official;
  } else {
    servers["bloxforge-studio"] = bloxforgeMcp();
  }
  writeJson(path.join(dir, ".mcp.json"), { mcpServers: servers });
  writeAgentsMcp(dir);
  syncMcpDocs(dir);
}

/** Configs MCP pour chaque agent (Claude Code, OpenCode). */
function writeAgentConfigs(dir) {
  writeMcpConfigs(dir);

  // Le serveur Studio non choisi est interdit : même s'il est déclaré ailleurs (config globale de
  // Claude Code, ancien projet), l'agent ne peut pas l'appeler.
  const bloxforgeMcpMode = studioMcpMode() === "bloxforge";
  writeJson(path.join(dir, ".claude", "settings.json"), {
    enableAllProjectMcpServers: true,
    permissions: {
      allow: ["Bash(npm:*)", "Bash(npx:*)", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)", bloxforgeMcpMode ? "mcp__bloxforge-studio" : "mcp__roblox-studio"],
      deny: ["Read(./.env)", "Read(./**/*.pem)", bloxforgeMcpMode ? "mcp__roblox-studio" : "mcp__bloxforge-studio"],
    },
  });

  writeOpencodeConfig(dir);


  // AGENTS.md (Freebuff, Codex, OpenCode, Antigravity…) = mêmes instructions que CLAUDE.md
  const claudeMd = path.join(dir, "CLAUDE.md");
  if (fs.existsSync(claudeMd)) fs.copyFileSync(claudeMd, path.join(dir, "AGENTS.md"));
}

/**
 * OpenCode 2.x : format « mcp.servers ». Studio passe par le filtre BloxForge (studio-proxy.js),
 * qui refuse ce qui est interdit (lancement du jeu désactivé, ton test en cours…) : OpenCode n'a pas de hooks.
 * Les autres réglages du fichier sont gardés ; l'ancien format (« mcp.roblox-studio ») est corrigé.
 */
function writeOpencodeConfig(dir) {
  const mode = studioMcpMode();
  const official = mode === "official" ? officialMcp() : null;
  const file = path.join(dir, "opencode.json");
  const cur = readJson(file, {});
  const { "roblox-studio": _old, "bloxforge-studio": _oldBridge, servers = {}, ...restMcp } = cur.mcp || {};
  const nextServers = { ...servers };
  if (official) nextServers["roblox-studio"] = { type: "local", command: [official.command, ...official.args] };
  else delete nextServers["roblox-studio"];
  if (mode === "official") delete nextServers["bloxforge-studio"];
  else {
    const bridge = bloxforgeMcp();
    nextServers["bloxforge-studio"] = { type: "local", command: [bridge.command, ...bridge.args] };
  }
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
const IGNORED = [".blocforge/sessions.json", ".blocforge/local.json", ".blocforge/agents.json", ".blocforge/studio-tree.json", ".blocforge/*.tmp", ".blocforge/*.log", ".agents/hooks.json", ".agents/mcp.json", ".opencode/plugin/blocforge.js"];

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
    writeMcpConfigs(dir);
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
