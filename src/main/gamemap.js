const fs = require("fs");
const path = require("path");

/**
 * Carte du jeu : vue d'ensemble des systèmes, calculée localement (sans IA)
 * à partir du code source.
 */
function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}

function analyze(projectDir) {
  const src = path.join(projectDir, "src");
  const files = walk(src);
  const systems = [];
  const remotes = new Map();
  const adminCommands = [];
  let totalLines = 0;

  for (const file of files) {
    const code = fs.readFileSync(file, "utf8");
    const rel = path.relative(src, file).replace(/\\/g, "/");
    const lines = code.split(/\r?\n/).length;
    totalLines += lines;
    const side = rel.startsWith("server/") ? "server" : rel.startsWith("client/") ? "client" : "shared";

    const namespaces = [...code.matchAll(/export\s+namespace\s+(\w+)/g)].map((m) => m[1]);
    const classes = [...code.matchAll(/export\s+(?:default\s+)?class\s+(\w+)/g)].map((m) => m[1]);
    const fns = [...code.matchAll(/export\s+function\s+(\w+)/g)].map((m) => m[1]);
    const doc = (code.match(/\/\*\*([\s\S]*?)\*\//) || [])[1];
    const summary = doc
      ? doc
          .split(/\r?\n/)
          .map((l) => l.replace(/^\s*\*\s?/, "").trim())
          .filter(Boolean)
          .slice(0, 2)
          .join(" ")
      : "";

    for (const m of code.matchAll(/get(Event|Function)\("(\w+)"\)/g)) {
      const key = m[2];
      if (!remotes.has(key)) remotes.set(key, { name: key, kind: m[1] === "Event" ? "RemoteEvent" : "RemoteFunction", usedBy: new Set() });
      remotes.get(key).usedBy.add(side);
    }
    for (const m of code.matchAll(/register\(\s*"(\w+)"\s*,\s*"([^"]*)"/g)) adminCommands.push({ name: m[1], description: m[2] });

    systems.push({
      file: rel,
      side,
      name: namespaces[0] || classes[0] || path.basename(rel).replace(/\.(server|client)?\.?tsx?$/, ""),
      kind: /Service/.test(namespaces[0] || "") ? "service" : /Controller/.test(namespaces[0] || "") ? "controller" : rel.includes("/ui/") ? "ui" : namespaces.length || classes.length ? "module" : rel.includes("main.") ? "entry" : "module",
      exports: [...namespaces, ...classes, ...fns],
      summary,
      lines,
    });
  }

  let config = null;
  const configFile = path.join(src, "shared", "config.ts");
  if (fs.existsSync(configFile)) {
    const c = fs.readFileSync(configFile, "utf8");
    config = {
      currency: (c.match(/currencyName:\s*"([^"]+)"/) || [])[1],
      products: (c.match(/products:\s*{([\s\S]*?)}\s*as/) || [, ""])[1].split("\n").filter((l) => /^\s*\d+\s*:/.test(l)).length,
      passes: (c.match(/gamePasses:\s*{([\s\S]*?)}\s*as/) || [, ""])[1].split("\n").filter((l) => /^\s*\w+\s*:\s*\d+/.test(l)).length,
    };
  }

  return {
    systems: systems.sort((a, b) => a.side.localeCompare(b.side) || a.file.localeCompare(b.file)),
    remotes: [...remotes.values()].map((r) => ({ ...r, usedBy: [...r.usedBy] })),
    adminCommands,
    totalLines,
    fileCount: files.length,
    config,
  };
}

/* ---------- Carte en arbre (vue radiale) ---------- */
const PALETTE = ["#f08a3c", "#e3b341", "#4fc08d", "#5aa9e6", "#c678dd", "#e06c75", "#56b6c2", "#d19a66", "#98c379", "#61afef"];

function readMaybe(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** Champs de premier niveau d'une interface TypeScript. */
function interfaceFields(code, name) {
  const m = code.match(new RegExp(`interface\\s+${name}\\s*{([\\s\\S]*?)\\n}`));
  if (!m) return [];
  const out = [];
  let depth = 0;
  for (const line of m[1].split(/\r?\n/)) {
    const field = depth === 0 && line.match(/^\s*(\w+)\??\s*:/);
    if (field) out.push(field[1]);
    depth += (line.match(/{/g) || []).length - (line.match(/}/g) || []).length;
  }
  return out;
}

/**
 * Arbre du jeu : centre = le jeu, branches = catégories, feuilles = éléments.
 * Si l'agent maintient .blocforge/map.json (vision « gameplay »), on l'utilise ;
 * sinon on déduit les branches du code.
 */
function tree(projectDir, gameName) {
  const custom = (() => {
    try {
      return JSON.parse(readMaybe(path.join(projectDir, ".blocforge", "map.json")));
    } catch {
      return null;
    }
  })();
  const a = analyze(projectDir);
  let categories;
  if (custom && Array.isArray(custom.categories) && custom.categories.length) {
    categories = custom.categories.map((c) => ({
      name: String(c.name || "?"),
      items: (c.items || []).map((i) => (typeof i === "string" ? { name: i } : { name: String(i.name || "?"), detail: i.detail || "", children: (i.children || []).map((x) => (typeof x === "string" ? { name: x } : { name: String(x.name || "?"), detail: x.detail || "" })) })),
    }));
  } else {
    const src = path.join(projectDir, "src");
    const data = readMaybe(path.join(src, "shared", "data.ts"));
    const config = readMaybe(path.join(src, "shared", "config.ts"));
    const products = [...config.matchAll(/^\s*(\d+)\s*:\s*{\s*kind:\s*"(\w+)"(?:,\s*(?:amount|itemId):\s*"?([\w]+)"?)?/gm)].map((m) => ({ name: `Produit ${m[1]}`, detail: `${m[2]} ${m[3] || ""}`.trim() }));
    const passes = [...((config.match(/gamePasses:\s*{([\s\S]*?)}\s*as/) || [, ""])[1].matchAll(/^\s*(\w+)\s*:\s*(\d+)/gm))].map((m) => ({ name: m[1], detail: `Game Pass ${m[2]}` }));
    const sys = (side, kinds) => a.systems.filter((s) => s.side === side && kinds.includes(s.kind)).map((s) => ({ name: s.name, detail: s.summary || s.file }));
    categories = [
      { name: "Gameplay (serveur)", items: sys("server", ["service", "module"]) },
      { name: "Interface (client)", items: [...sys("client", ["controller", "ui", "module"])] },
      { name: "Données joueur", items: interfaceFields(data, "PlayerData").map((f) => ({ name: f })) },
      { name: "Boutique", items: [...products, ...passes] },
      { name: "Réseau", items: a.remotes.map((r) => ({ name: r.name, detail: `${r.kind} · ${r.usedBy.join(", ")}` })) },
      { name: "Commandes admin", items: a.adminCommands.map((c) => ({ name: c.name, detail: c.description })) },
    ];
  }
  categories = categories.map((c, i) => ({ ...c, color: c.color || PALETTE[i % PALETTE.length] }));
  return { name: (custom && custom.name) || gameName, custom: !!custom, categories, stats: { lines: a.totalLines, files: a.fileCount } };
}

module.exports = { analyze, tree };
