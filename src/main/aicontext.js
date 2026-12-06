const fs = require("fs");
const path = require("path");
const fx = require("../mcp/studio/fx");

/**
 * AI Context & Project Map Generator.
 *
 * Construit, sans IA et sans Electron (utilisable aussi en ligne de commande), une carte du jeu
 * que les agents peuvent croire sur parole :
 *   - les dossiers synchronisés par Rojo (default.project.json) et leur place dans Studio ;
 *   - les scripts (Script / LocalScript / ModuleScript) avec leur chemin Studio exact ;
 *   - les RemoteEvents / RemoteFunctions (registre du code, instances déclarées, capture Studio) ;
 *   - l'arbre Explorer de Studio (capture légère : Name, ClassName, Attributes, Tags), si disponible.
 *
 * Sorties :
 *   .blocforge/project-map.json   carte complète (machine)
 *   .blocforge/project-map.md     carte lisible (agents)
 *   CLAUDE.md / AGENTS.md         section entre <!-- BLOXFORGE:START --> et <!-- BLOXFORGE:END -->,
 *                                 le reste du fichier (notes de l'utilisateur) n'est jamais touché.
 */

const START = "<!-- BLOXFORGE:START -->";
const END = "<!-- BLOXFORGE:END -->";
const MAP_JSON = path.join(".blocforge", "project-map.json");
const MAP_MD = path.join(".blocforge", "project-map.md");
const STUDIO_CACHE = path.join(".blocforge", "studio-tree.json");
/** Fichiers d'instructions mis à jour. CLAUDE.md est créé s'il manque ; les autres seulement s'ils existent. */
const INSTRUCTION_FILES = ["CLAUDE.md", "AGENTS.md", "GEMINI.md"];

const REMOTE_CLASSES = ["RemoteEvent", "RemoteFunction", "UnreliableRemoteEvent"];
const SCRIPT_EXT = /\.(luau|lua|tsx?)$/;

/* ---------------------------------------------------------------- utilitaires */

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** JSON tolérant (tsconfig accepte commentaires et virgules finales). */
function readJsonLoose(file) {
  const text = readText(file);
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch {}
  try {
    const stripped = text
      .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str || "")
      .replace(/,(\s*[}\]])/g, "$1");
    return JSON.parse(stripped);
  } catch {
    return null;
  }
}

/** Écrit seulement si le contenu change (pas de bruit dans git ni de boucle de watcher). Écriture atomique. */
function writeIfChanged(file, content) {
  if (readText(file) === content) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, file);
  return true;
}

const posix = (p) => p.replace(/\\/g, "/");

/* ---------------------------------------------------------------- projet Rojo */

function projectKind(dir) {
  const pkg = readJsonLoose(path.join(dir, "package.json")) || {};
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  return deps["roblox-ts"] || fs.existsSync(path.join(dir, "node_modules", "roblox-ts")) ? "roblox-ts" : "luau";
}

/** Bibliothèque de nettoyage de connexions disponible dans le projet (Trove, Janitor, Maid). */
function cleanupLib(dir) {
  const pkg = readJsonLoose(path.join(dir, "package.json")) || {};
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  for (const name of ["@rbxts/trove", "@rbxts/janitor", "@rbxts/maid"]) if (deps[name]) return name;
  const wally = readText(path.join(dir, "wally.toml")) || "";
  const m = wally.match(/^\s*(\w+)\s*=\s*"[^"]*\/(trove|janitor|maid)@/im);
  return m ? `${m[2]} (Wally : ${m[1]})` : null;
}

/** tsconfig rootDir/outDir : out/server ↔ src/server pour les projets roblox-ts. */
function tsDirs(dir) {
  const ts = readJsonLoose(path.join(dir, "tsconfig.json"));
  const o = (ts && ts.compilerOptions) || {};
  return o.rootDir && o.outDir ? { rootDir: posix(o.rootDir).replace(/^\.\//, "").replace(/\/$/, ""), outDir: posix(o.outDir).replace(/^\.\//, "").replace(/\/$/, "") } : null;
}

function sideOf(instancePath) {
  const root = instancePath.split(".")[0];
  if (root === "ServerScriptService" || root === "ServerStorage") return "server";
  if (root === "StarterPlayer" || root === "StarterGui" || root === "StarterPack" || root === "ReplicatedFirst") return "client";
  if (root === "ReplicatedStorage") return "shared";
  if (root === "Workspace") return "workspace";
  return "other";
}

/**
 * Parcourt default.project.json : points de montage ($path) et instances déclarées ($className sans $path).
 * Les montages vers node_modules / include (packages roblox-ts) sont marqués « vendor » et ne sont pas détaillés.
 */
function readRojoProject(dir) {
  const file = path.join(dir, "default.project.json");
  const proj = readJsonLoose(file);
  if (!proj || !proj.tree) return { name: path.basename(dir), mounts: [], declared: [], found: false };
  const ts = tsDirs(dir);
  const mounts = [];
  const declared = [];
  const visit = (node, segs) => {
    const instance = segs.join(".");
    if (node.$path) {
      const rel = posix(typeof node.$path === "string" ? node.$path : node.$path.optional || "");
      let source = rel;
      if (ts && (rel === ts.outDir || rel.startsWith(ts.outDir + "/"))) source = ts.rootDir + rel.slice(ts.outDir.length);
      const vendor = /(^|\/)(node_modules|include|Packages|ServerPackages|DevPackages)(\/|$)/.test(rel);
      if (segs.length) mounts.push({ instance, path: rel, source, side: sideOf(instance), vendor, compiled: source !== rel });
    } else if (segs.length > 1 && node.$className) {
      declared.push({ instance, className: node.$className, attributes: node.$attributes || (node.$properties && node.$properties.Attributes) || undefined });
    }
    for (const [k, v] of Object.entries(node)) if (!k.startsWith("$") && v && typeof v === "object") visit(v, [...segs, k]);
  };
  visit(proj.tree, []);
  return { name: proj.name || path.basename(dir), mounts, declared, found: true };
}

/* ---------------------------------------------------------------- scripts */

/** Règles de nommage Rojo / roblox-ts : X.server.* → Script, X.client.* → LocalScript, init/index → le dossier parent. */
function scriptInfo(fileName) {
  if (/\.d\.ts$/.test(fileName) || /\.(spec|test|story)\.(luau|lua|tsx?)$/.test(fileName)) return null;
  const m = fileName.match(/^(.*?)(?:\.(server|client))?\.(luau|lua|tsx?)$/);
  if (!m) return null;
  const className = m[2] === "server" ? "Script" : m[2] === "client" ? "LocalScript" : "ModuleScript";
  return { name: m[1], className, isInit: m[1] === "init" || m[1] === "index" };
}

function scanMount(dir, mount, out) {
  const root = path.join(dir, mount.source);
  let stat;
  try {
    stat = fs.statSync(root);
  } catch {
    return;
  }
  const add = (full, instanceParent, fileName) => {
    const info = scriptInfo(fileName);
    if (!info) return;
    const instance = info.isInit ? instanceParent : `${instanceParent}.${info.name}`;
    const rel = posix(path.relative(dir, full));
    const code = readText(full) || "";
    out.push({ instance, className: info.className, file: rel, side: mount.side, lines: code.split(/\r?\n/).length, strict: /^--!strict/m.test(code) || undefined });
  };
  if (stat.isFile()) {
    // Montage d'un fichier unique : l'instance porte le nom de la clé du project.json.
    const info = scriptInfo(path.basename(root));
    if (info) {
      const code = readText(root) || "";
      out.push({ instance: mount.instance, className: info.className, file: posix(mount.source), side: mount.side, lines: code.split(/\r?\n/).length });
    }
    return;
  }
  const walk = (abs, instance) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const full = path.join(abs, e.name);
      if (e.isDirectory()) walk(full, `${instance}.${e.name}`);
      else if (SCRIPT_EXT.test(e.name)) add(full, instance, e.name);
    }
  };
  walk(root, mount.instance);
}

/* ---------------------------------------------------------------- remotes (analyse statique) */

function remoteKey(r) {
  return `${r.className}:${r.name}`;
}

/**
 * Trouve les remotes déclarés dans le code :
 *   - registre roblox-ts du template (REMOTE_EVENTS / REMOTE_FUNCTIONS + FOLDER_NAME) ;
 *   - Instance.new("RemoteEvent") / new Instance("RemoteEvent") suivi d'un .Name = "X".
 */
function staticRemotes(dir, scripts) {
  const found = new Map();
  const add = (r) => {
    const k = remoteKey(r);
    const cur = found.get(k);
    if (cur) cur.declaredIn = [...new Set([...cur.declaredIn, ...r.declaredIn])];
    else found.set(k, { usedBy: [], ...r });
  };
  for (const s of scripts) {
    const code = readText(path.join(dir, s.file)) || "";
    const folder = (code.match(/FOLDER_NAME\s*=\s*["'](\w+)["']/) || [])[1] || "Remotes";
    const parent = /ReplicatedStorage/.test(code) ? "ReplicatedStorage" : null;
    for (const [re, className] of [
      [/REMOTE_EVENTS\s*=\s*\[([^\]]*)\]/, "RemoteEvent"],
      [/REMOTE_FUNCTIONS\s*=\s*\[([^\]]*)\]/, "RemoteFunction"],
      [/UNRELIABLE_(?:REMOTE_)?EVENTS\s*=\s*\[([^\]]*)\]/, "UnreliableRemoteEvent"],
    ]) {
      const m = code.match(re);
      if (!m) continue;
      for (const n of m[1].matchAll(/["'](\w+)["']/g)) {
        add({ name: n[1], className, instance: parent ? `${parent}.${folder}.${n[1]}` : null, declaredIn: [s.file], runtime: true });
      }
    }
    for (const m of code.matchAll(/(?:Instance\.new|new\s+Instance)\(\s*["'](RemoteEvent|RemoteFunction|UnreliableRemoteEvent)["']\s*\)/g)) {
      const after = code.slice(m.index, m.index + 400);
      const name = (after.match(/\.Name\s*=\s*["'](\w+)["']/) || [])[1];
      // Parent direct sur un service connu : game.ReplicatedStorage, game:GetService("ReplicatedStorage"), ReplicatedStorage
      const svc = (after.match(/\.Parent\s*=\s*(?:game\.|game:GetService\(\s*["'])?(ReplicatedStorage|Workspace|workspace)\b(?:["']\s*\))?\s*(?:[;\n]|$)/) || [])[1];
      const parentPath = svc ? (svc === "workspace" ? "Workspace" : svc) : null;
      if (name) add({ name, className: m[1], instance: parentPath ? `${parentPath}.${name}` : null, declaredIn: [s.file], runtime: true });
    }
  }
  return found;
}

/** Côtés (server/client/shared) qui utilisent chaque remote : getEvent("X"), WaitForChild("X"), Remotes.X… */
function remoteUsage(dir, scripts, remotes) {
  if (!remotes.length) return;
  const codes = scripts.map((s) => ({ s, code: readText(path.join(dir, s.file)) || "" }));
  for (const r of remotes) {
    const re = new RegExp(`(?:getEvent|getFunction|getRemote|WaitForChild|FindFirstChild)\\(\\s*["']${r.name}["']|Remotes\\.${r.name}\\b`);
    const sides = new Set(r.usedBy);
    for (const { s, code } of codes) if (re.test(code)) sides.add(s.side);
    r.usedBy = [...sides].sort();
  }
}

/* ---------------------------------------------------------------- capture Studio */

/** Parcourt l'arbre Studio compact ({n,c,a,t,v,k,x,s,m}) en donnant le chemin complet de chaque nœud. */
function eachStudioNode(nodes, fn, prefix = "") {
  for (const n of nodes || []) {
    const p = prefix ? `${prefix}.${n.n}` : n.n;
    fn(n, p);
    eachStudioNode(n.k, fn, p);
  }
}

function readStudioCache(dir) {
  const c = readJsonLoose(path.join(dir, STUDIO_CACHE));
  return c && Array.isArray(c.services) ? c : null;
}

/**
 * Enregistre une nouvelle capture Studio. Si l'arbre n'a pas changé, la date de capture d'origine est gardée :
 * CLAUDE.md et la carte ne changent pas pour rien.
 */
function saveStudioCache(dir, capture) {
  const prev = readStudioCache(dir);
  const same = prev && JSON.stringify({ ...prev, capturedAt: 0 }) === JSON.stringify({ ...capture, capturedAt: 0 });
  const next = same ? prev : capture;
  writeIfChanged(path.join(dir, STUDIO_CACHE), JSON.stringify(next, null, 1) + "\n");
  return next;
}

/* ---------------------------------------------------------------- carte complète */

function buildProjectMap(dir, opts = {}) {
  const rojo = readRojoProject(dir);
  const kind = projectKind(dir);
  const scripts = [];
  for (const m of rojo.mounts) if (!m.vendor) scanMount(dir, m, scripts);
  scripts.sort((a, b) => a.instance.localeCompare(b.instance));

  const remotes = staticRemotes(dir, scripts);
  for (const d of rojo.declared) {
    if (REMOTE_CLASSES.includes(d.className)) {
      const name = d.instance.split(".").pop();
      const k = `${d.className}:${name}`;
      const cur = remotes.get(k);
      if (cur) (cur.instance = cur.instance || d.instance), cur.declaredIn.push("default.project.json");
      else remotes.set(k, { name, className: d.className, instance: d.instance, declaredIn: ["default.project.json"], usedBy: [] });
    }
  }

  const studio = opts.studio === undefined ? readStudioCache(dir) : opts.studio;
  const tags = {};
  const studioModules = [];
  if (studio) {
    const mounted = rojo.mounts.map((m) => m.instance);
    eachStudioNode(studio.services, (n, p) => {
      for (const t of n.t || []) tags[t] = (tags[t] || 0) + 1;
      if (REMOTE_CLASSES.includes(n.c)) {
        const k = `${n.c}:${n.n}`;
        const cur = remotes.get(k);
        if (cur) {
          cur.instance = p;
          cur.inStudio = true;
        } else remotes.set(k, { name: n.n, className: n.c, instance: p, declaredIn: ["Studio"], usedBy: [], inStudio: true });
      }
      const synced = mounted.some((m) => p === m || p.startsWith(m + "."));
      if (n.c === "ModuleScript" && !synced) studioModules.push({ instance: p, className: "ModuleScript", file: null, side: sideOf(p), studioOnly: true });
    });
    // Comptes exacts renvoyés par Studio (CollectionService), plus fiables que l'arbre résumé.
    if (studio.tags && typeof studio.tags === "object" && !Array.isArray(studio.tags)) {
      for (const k of Object.keys(tags)) delete tags[k];
      Object.assign(tags, studio.tags);
    }
  }
  const remoteList = [...remotes.values()].sort((a, b) => a.className.localeCompare(b.className) || a.name.localeCompare(b.name));
  remoteUsage(dir, scripts, remoteList);

  return {
    version: 1,
    generator: "BloxForge AI Context",
    project: { name: opts.name || rojo.name, kind, cleanupLib: cleanupLib(dir), rojoProject: rojo.found ? "default.project.json" : null },
    mounts: rojo.mounts,
    declared: rojo.declared.filter((d) => !REMOTE_CLASSES.includes(d.className)),
    scripts: [...scripts, ...studioModules],
    remotes: remoteList,
    fx: fx.read(dir),
    tags: Object.fromEntries(Object.entries(tags).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))),
    studio: studio ? { place: studio.place, placeId: studio.placeId, studio: studio.studio, capturedAt: studio.capturedAt, truncated: !!studio.truncated, services: studio.services } : null,
  };
}

/* ---------------------------------------------------------------- rendu Markdown */

function fmtValue(v) {
  if (typeof v === "string") return JSON.stringify(v);
  return String(v);
}

function studioLine(n) {
  let s = `${n.n} : ${n.c}`;
  if (n.v !== undefined) s += ` = ${fmtValue(n.v)}`;
  if (n.a) s += `  {${Object.entries(n.a).map(([k, v]) => `${k}=${fmtValue(v)}`).join(", ")}}`;
  if (n.t && n.t.length) s += `  ${n.t.map((t) => `#${t}`).join(" ")}`;
  if (n.s) s += "  ⟵ synchronisé par Rojo (voir les scripts)";
  return s;
}

function renderStudioTree(services) {
  const out = [];
  const visit = (nodes, depth) => {
    for (const n of nodes || []) {
      const pad = "  ".repeat(depth);
      out.push(`${pad}- ${studioLine(n)}`);
      visit(n.k, depth + 1);
      if (n.x && Object.keys(n.x).length) out.push(`${pad}  - … ${Object.entries(n.x).map(([c, k]) => `${k}× ${c}`).join(", ")}`);
      if (n.m) out.push(`${pad}  - … ${n.m} enfant(s) non détaillé(s)`);
    }
  };
  visit(services, 0);
  return out.join("\n");
}

function table(head, rows) {
  if (!rows.length) return "_(aucun)_";
  const esc = (c) => String(c == null ? "" : c).replace(/\|/g, "\\|");
  return [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(esc).join(" | ")} |`)].join("\n");
}

const SIDE_LABEL = { server: "Serveur", client: "Client", shared: "Partagé", workspace: "Workspace", other: "Autre" };

function mountsTable(map) {
  return table(
    ["Dossier local", "Instance Roblox Studio", "Côté"],
    map.mounts.map((m) => [
      m.vendor ? `\`${m.path}\` (packages, ne pas modifier)` : m.compiled ? `\`${m.source}/\` (compilé vers \`${m.path}/\`)` : `\`${m.source}\``,
      `\`${m.instance}\``,
      SIDE_LABEL[m.side] || m.side,
    ]),
  );
}

function remotesTable(map) {
  return table(
    ["Nom", "Classe", "Chemin Studio", "Déclaré dans", "Utilisé côté"],
    map.remotes.map((r) => [
      `\`${r.name}\``,
      r.className,
      r.instance ? `\`${r.instance}\`${r.runtime && !r.inStudio ? " (créé au démarrage du serveur)" : ""}` : "_(créé au runtime, chemin inconnu)_",
      r.declaredIn.map((f) => (f === "Studio" ? "Studio" : `\`${f}\``)).join(", "),
      r.usedBy.map((s) => SIDE_LABEL[s] || s).join(", ") || "—",
    ]),
  );
}

function scriptsTable(list) {
  return table(
    ["Chemin Studio", "Classe", "Fichier"],
    list.map((s) => [`\`${s.instance}\``, s.className, s.file ? `\`${s.file}\`` : "_(Studio uniquement)_"]),
  );
}

/** Section « Effets (SFX / VFX) » ajoutée à la carte du projet. */
function fxSection(map) {
  const data = map.fx;
  if (!data) return [];
  const alerts = data.warnings.filter((w) => w.level !== "info");
  const identity = data.identity;
  return [
    "",
    "## Effets (SFX / VFX)",
    "",
    "Catalogue : `.blocforge/fx.md` (lisible) et `.blocforge/fx.json` (éditable avec l'outil MCP `fx_register`).",
    `Identité : **${identity.world || "à définir"}** · styles sonores : ${identity.soundStyle.join(", ") || "—"} · palette : ${identity.colors.join(" ") || "—"} · volume maître ${identity.masterVolume}`,
    "",
    fx.effectsTable(data),
    alerts.length ? `\n**${alerts.length} alerte(s) de cohérence** : ${alerts.slice(0, 8).map((a) => a.message).join(" ")}` : "",
  ];
}

function fxRules() {
  return [
    "### Effets (SFX et VFX) — cohérence maximale",
    "",
    "1. **Lis `.blocforge/fx.md` avant de créer un son ou un effet visuel**, et n'utilise que les rôles et volumes du tableau : c'est ce qui empêche les effets de se masquer entre eux.",
    "2. **Un effet = une entrée** : même `id` pour le son et le VFX, enregistrée avec l'outil MCP `fx_register` (jamais seulement dans un fichier audio). `when` décrit le moment exact dans le jeu.",
    "3. **Le son et le VFX se déclenchent au même instant**, sur le même objet, avec la même intensité : un impact fort a une explosion forte, une récompense a des étincelles et un son brillant.",
    "4. **Réutilise avant de générer** : cherche dans `.blocforge/fx.md` et la Bibliothèque un effet ou un son existant qui convient ; copie-le et dis-le, plutôt que d'ajouter un doublon.",
    "5. **Le VFX a toujours un son** (sauf UI), et suit la palette de l'identité. Pas de particules opaques plein écran, pas plus de 1 s pour un effet ponctuel.",
    "6. **Directives `@`** : pour appliquer un effet dans Studio, écris `-- @vfx sparkle at=Workspace.Coin sound_id=…` (ou `-- @sound`, `-- @plugin`) dans un script, puis exécute-les avec l'outil MCP `run_directives`. Ouvre le jeu, lis la console, vérifie visuellement, et rends compte honnêtement.",
    "7. **Nommage** : fichiers en anglais, minuscules, snake_case (`coin_pickup.ogg`), variantes `_1` à `_3`. Rien de tout cela ne doit écraser un effet existant.",
  ].join("\n");
}

function renderProjectMapMd(map) {
  const parts = [
    `# Carte du projet — ${map.project.name}`,
    "",
    "> Générée par BloxForge (Sync AI Context). Ne pas modifier à la main : ce fichier est réécrit à chaque synchronisation.",
    "> Toute instance absente de cette carte n'existe pas encore : si tu en as besoin, crée-la explicitement et dis-le.",
    "",
    `Type de projet : **${map.project.kind}**${map.project.cleanupLib ? ` · nettoyage des connexions : \`${map.project.cleanupLib}\`` : ""}`,
    "",
    "## Dossiers synchronisés (Rojo)",
    "",
    mountsTable(map),
    "",
    "## RemoteEvents / RemoteFunctions",
    "",
    remotesTable(map),
    "",
    "## Scripts",
    "",
    scriptsTable(map.scripts),
    ...fxSection(map),
  ];
  if (map.declared.length) {
    parts.push("", "## Instances déclarées dans default.project.json", "", table(["Chemin Studio", "Classe"], map.declared.map((d) => [`\`${d.instance}\``, d.className])));
  }
  if (Object.keys(map.tags).length) {
    parts.push("", "## Tags CollectionService", "", Object.entries(map.tags).map(([t, n]) => `- \`${t}\` × ${n}`).join("\n"));
  }
  parts.push("", "## Explorer Roblox Studio", "");
  if (map.studio) {
    parts.push(
      `Capture du ${map.studio.capturedAt} (place « ${map.studio.place} »${map.studio.placeId ? `, placeId ${map.studio.placeId}` : ""})${map.studio.truncated ? " — **tronquée** (trop d'instances)" : ""}.`,
      "Format : `Nom : Classe = valeur {Attributs} #Tags`. Les pièces / soudures / décorations sans attribut ni tag sont résumées (« … 12× Part »).",
      "",
      renderStudioTree(map.studio.services),
    );
  } else {
    parts.push("_Pas encore de capture : ouvre le jeu dans Roblox Studio (serveur MCP activé) puis lance « Sync AI Context »._");
  }
  return parts.join("\n") + "\n";
}

/* ---------------------------------------------------------------- section CLAUDE.md */

const MAX_LISTED = 80;

function rules(map) {
  const rbxts = map.project.kind === "roblox-ts";
  const cleanup = map.project.cleanupLib
    ? `\`${map.project.cleanupLib}\` est installé : utilise-le pour regrouper connexions et instances à nettoyer`
    : "garde chaque `RBXScriptConnection` et appelle `:Disconnect()` (ou un Trove/Maid si le projet en ajoute un)";
  return [
    "### Règles Roblox (obligatoires)",
    "",
    "1. **Séparation Client / Serveur stricte.**" +
      (rbxts
        ? " `*.server.ts` → `Script` (serveur), `*.client.ts` → `LocalScript` (client), le reste → `ModuleScript`. Le code de `src/client` ne doit jamais importer `src/server`."
        : " `*.server.luau` → `Script` (serveur), `*.client.luau` → `LocalScript` (client), le reste → `ModuleScript`. Un `LocalScript` ne `require` jamais un module de `ServerScriptService` / `ServerStorage`."),
    "2. **Le serveur fait autorité et valide tout** ce qui arrive par `OnServerEvent` / `OnServerInvoke` : type de chaque argument (" +
      (rbxts ? "`typeIs`, `typeOf`" : "`typeof`") +
      "), bornes, appartenance (le joueur possède-t-il l'objet ?), cooldown / limite de fréquence. Le client ne décide jamais d'un montant, de dégâts ou d'une récompense. Pas de `InvokeClient` depuis le serveur.",
    "3. **Planificateur `task` uniquement** : `task.wait()`, `task.spawn()`, `task.delay()`, `task.defer()`. Jamais `wait()`, `spawn()`, `delay()` (obsolètes).",
    "4. **Typage strict** : " +
      (rbxts ? "TypeScript en mode `strict` (pas de `any` ni de cast `as` pour masquer une erreur) ; pour un fichier Luau écrit à la main, `--!strict` en première ligne." : "`--!strict` en première ligne de chaque nouveau script / module, types explicites sur les fonctions exportées.") +
      ` Connexions : ${cleanup} ; nettoie à \`PlayerRemoving\` / \`Destroying\`.`,
    "5. **N'invente aucune instance.** N'utilise que les chemins listés ici ou dans `.blocforge/project-map.md`. Si une instance manque (Remote, dossier, pièce…), crée-la explicitement" +
      (rbxts ? " (pour un remote : ajoute son nom dans le registre de `src/shared/remotes.ts`)" : "") +
      " et annonce-la dans ta réponse. Côté client, accède aux instances répliquées avec `WaitForChild`.",
    "6. **Ne modifie jamais les dossiers générés** : " +
      (rbxts ? "`out/`, ni dans Studio les dossiers synchronisés par Rojo (tableau ci-dessus)." : "dans Studio, les dossiers synchronisés par Rojo (tableau ci-dessus) : modifie les fichiers locaux."),
    "7. **Workflow** : découpe en petites briques testables ; ne modifie que les fichiers concernés par la demande ; après chaque brique, vérifie (" +
      (rbxts ? "`npx rbxtsc` sans erreur, " : "") +
      "console Studio). En cas d'erreur, demande les logs de la fenêtre **Output** de Studio (ou lis la console via le MCP) au lieu de deviner.",
  ].join("\n");
}

function renderClaudeBlock(map) {
  const synced = map.scripts.filter((s) => !s.studioOnly);
  const modules = map.scripts.filter((s) => s.className === "ModuleScript");
  const runners = synced.filter((s) => s.className !== "ModuleScript");
  const cap = (list) => (list.length > MAX_LISTED ? [list.slice(0, MAX_LISTED), list.length - MAX_LISTED] : [list, 0]);
  const [mods, moreMods] = cap(modules);
  const studioInfo = map.studio
    ? `Explorer Studio capturé le ${map.studio.capturedAt} (place « ${map.studio.place} »).`
    : "Pas encore de capture de l'Explorer Studio (ouvre Studio puis « Sync AI Context »).";
  const tags = Object.entries(map.tags);
  return [
    "<!-- Section générée par BloxForge (Sync AI Context). Ne la modifie pas : elle est réécrite à chaque synchronisation. Écris tes propres notes en dehors des balises BLOXFORGE. -->",
    "## Carte du projet (générée automatiquement)",
    "",
    `Source de vérité : \`.blocforge/project-map.md\` (arbre Explorer complet, attributs, tags) et \`.blocforge/project-map.json\`. ${studioInfo}`,
    "",
    "### Dossiers synchronisés (`default.project.json`)",
    "",
    mountsTable(map),
    "",
    "### RemoteEvents / RemoteFunctions existants",
    "",
    remotesTable(map),
    "",
    "### Scripts et LocalScripts",
    "",
    scriptsTable(runners),
    "",
    "### ModuleScripts",
    "",
    scriptsTable(mods),
    moreMods ? `\n… et ${moreMods} autre(s) : voir \`.blocforge/project-map.md\`.` : null,
    tags.length ? `\n### Tags CollectionService\n\n${tags.slice(0, 40).map(([t, n]) => `\`${t}\` (${n})`).join(" · ")}` : null,
    "",
    "### Effets (SFX / VFX) enregistrés",
    "",
    map.fx ? fx.effectsTable({ ...map.fx, effects: map.fx.effects.slice(0, 40) }) : "_(catalogue indisponible)_",
    map.fx && map.fx.effects.length > 40 ? `\n… et ${map.fx.effects.length - 40} autre(s) : voir \`.blocforge/fx.md\`.` : null,
    "",
    rules(map),
    "",
    fxRules(),
  ]
    .filter((l) => l !== null)
    .join("\n");
}

/**
 * Remplace la section entre les balises (ou l'ajoute à la fin). Tout le reste du fichier est conservé à l'octet près.
 * Balises cassées (une seule, ou en double) : on refuse d'écrire plutôt que de risquer d'effacer des notes.
 */
function upsertBlock(text, inner) {
  const eol = text && text.includes("\r\n") ? "\r\n" : "\n";
  const block = [START, inner.trim(), END].join("\n").replace(/\r?\n/g, eol);
  const s = text.indexOf(START);
  const e = s === -1 ? -1 : text.indexOf(END, s + START.length);
  const count = (m) => text.split(m).length - 1;
  if (count(START) > 1 || count(END) > 1) throw new Error(`Balises ${START} / ${END} en double : corrige le fichier à la main.`);
  if (s === -1 && text.includes(END)) throw new Error(`Balise ${START} manquante (${END} trouvée).`);
  if (s !== -1 && e === -1) throw new Error(`Balise ${END} manquante après ${START}.`);
  if (s === -1) {
    const base = text.replace(/\s+$/, "");
    return (base ? base + eol + eol : `# Instructions pour l'agent IA${eol}${eol}`) + block + eol;
  }
  return text.slice(0, s) + block + text.slice(e + END.length);
}

/* ---------------------------------------------------------------- point d'entrée */

/**
 * Régénère la carte et les fichiers d'instructions.
 * opts.studio : capture Studio fraîche (sinon la dernière capture en cache est utilisée).
 * Retourne { written: [...fichiers modifiés], errors: [...], stats }.
 */
function sync(dir, opts = {}) {
  const studio = opts.studio ? saveStudioCache(dir, opts.studio) : undefined;
  const map = buildProjectMap(dir, { ...opts, studio });
  const written = [];
  const errors = [];
  // Catalogue des effets (SFX / VFX) à jour avant la carte : les agents lisent `.blocforge/fx.md`.
  try {
    written.push(...fx.sync(dir).written);
  } catch (err) {
    errors.push(`fx : ${err.message}`);
  }
  if (writeIfChanged(path.join(dir, MAP_JSON), JSON.stringify(map, null, 1) + "\n")) written.push(posix(MAP_JSON));
  if (writeIfChanged(path.join(dir, MAP_MD), renderProjectMapMd(map))) written.push(posix(MAP_MD));
  const inner = renderClaudeBlock(map);
  for (const name of INSTRUCTION_FILES) {
    const file = path.join(dir, name);
    const text = readText(file);
    if (text == null && name !== "CLAUDE.md") continue;
    try {
      if (writeIfChanged(file, upsertBlock(text || "", inner))) written.push(name);
    } catch (err) {
      errors.push(`${name} : ${err.message}`);
    }
  }
  return {
    written,
    errors,
    stats: {
      scripts: map.scripts.filter((s) => s.className !== "ModuleScript").length,
      modules: map.scripts.filter((s) => s.className === "ModuleScript").length,
      remotes: map.remotes.length,
      effects: map.fx ? map.fx.effects.length : 0,
      fxWarnings: map.fx ? map.fx.warnings.filter((w) => w.level !== "info").length : 0,
      tags: Object.keys(map.tags).length,
      studio: map.studio ? { place: map.studio.place, capturedAt: map.studio.capturedAt } : null,
    },
  };
}

/** Dossiers locaux à surveiller pour l'auto-sync (sources des montages Rojo, hors packages). */
function watchTargets(dir) {
  const rojo = readRojoProject(dir);
  return [...new Set(rojo.mounts.filter((m) => !m.vendor).map((m) => path.join(dir, m.source)))];
}

module.exports = { sync, buildProjectMap, renderProjectMapMd, renderClaudeBlock, upsertBlock, readRojoProject, readStudioCache, watchTargets, START, END, SCRIPT_EXT };
