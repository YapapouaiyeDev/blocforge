"use strict";
/**
 * Effets du jeu : SFX + VFX dans un seul système.
 *
 * Le catalogue `.blocforge/fx.json` décrit l'identité du jeu (palette sonore et visuelle)
 * et chaque effet (quand il joue, quel son, quel VFX, quel volume). `.blocforge/fx.md`
 * en est la version lisible par les agents. Ce module :
 *   - lit / écrit / valide le catalogue (cohérence : rôles, volumes, sons orphelins…) ;
 *   - rend la carte des effets pour la section BloxForge de CLAUDE.md / project-map.md ;
 *   - analyse les directives « @ » écrites dans les scripts (-- @vfx, -- @sound, -- @plugin)
 *     et les transforme en commandes exécutées par le plugin Studio (BF.commands).
 *
 * Aucune dépendance à Electron : utilisé par l'app, le MCP Studio et scripts/ai-context.js.
 */
const fs = require("fs");
const path = require("path");

const FX_JSON = path.join(".blocforge", "fx.json");
const FX_MD = path.join(".blocforge", "fx.md");
const CUSTOM_FILE = path.join(".blocforge", "plugin-commands.json");
const SOUND_EXT = /\.(ogg|mp3|wav|flac)$/i;
const SCRIPT_EXT = /\.(luau|lua|tsx?)$/;
const ID_RE = /^[a-z0-9][a-z0-9_]*$/;
const SKIP_DIRS = new Set(["node_modules", "out", "include", "Packages", "ServerPackages", "DevPackages", ".git", "dist"]);

/**
 * Rôles d'un effet. C'est le cœur de la cohérence : un rôle fixe la plage de volume
 * et la zone de fréquences, pour que deux sons ne se masquent jamais.
 */
const ROLES = [
  {
    id: "feedback",
    label: "Action du joueur",
    hint: "pas, saut, ramassage, coup porté",
    volume: [0.35, 0.55],
    band: "300–2 000 Hz",
    shape: "très court, sec, petite montée",
    vfx: "petit, proche du joueur, sous 0,4 s",
  },
  {
    id: "reward",
    label: "Récompense",
    hint: "argent gagné, objet rare, niveau réussi",
    volume: [0.45, 0.65],
    band: "1 000–6 000 Hz",
    shape: "montant et brillant, 2 à 3 notes",
    vfx: "lumineux (or, vert), court, au-dessus de l'objet",
  },
  {
    id: "impact",
    label: "Impact",
    hint: "explosion, dégât, collision",
    volume: [0.55, 0.8],
    band: "60–400 Hz + bruit large",
    shape: "attaque immédiate puis chute rapide",
    vfx: "large, fort contraste, étincelles + fumée",
  },
  {
    id: "danger",
    label: "Danger",
    hint: "alerte, vie basse, ennemi proche",
    volume: [0.5, 0.7],
    band: "200–900 Hz",
    shape: "répétitif, dissonant, descendant",
    vfx: "rouge, pulsation, vignette d'écran",
  },
  {
    id: "ui",
    label: "Interface",
    hint: "clic, menu, achat validé",
    volume: [0.25, 0.4],
    band: "800–3 000 Hz",
    shape: "très court, discret, sans réverbération",
    vfx: "aucun, ou micro-feedback sur le bouton",
  },
  {
    id: "ambient",
    label: "Ambiance",
    hint: "fond sonore d'une zone",
    volume: [0.15, 0.3],
    band: "large, sans transitoires",
    shape: "boucle sans coupure audible",
    vfx: "continu et lent",
  },
];

/** Presets de VFX que le plugin Studio sait construire (les mêmes noms dans fx.js et le .lua). */
const VFX_PRESETS = [
  { id: "sparkle", label: "Étincelles", hint: "récompense, objet rare, magie" },
  { id: "burst", label: "Explosion", hint: "impact, dégâts, destruction" },
  { id: "shockwave", label: "Onde de choc", hint: "explosion, attaque lourde, saut" },
  { id: "smoke", label: "Fumée", hint: "dégâts, disparition, ambiance" },
  { id: "aura", label: "Aura", hint: "objet rare, buff, personnage puissant" },
  { id: "heal", label: "Soin", hint: "soin, régénération, checkpoint" },
];

/** Directives « @ » reconnues dans les scripts (en plus des commandes personnalisées). */
const BUILTIN_DIRECTIVES = ["vfx", "fx", "sound", "plugin"];

const ROLE_IDS = new Set(ROLES.map((r) => r.id));
const PRESET_IDS = new Set(VFX_PRESETS.map((p) => p.id));

/* ---------------------------------------------------------------- utilitaires */

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function readJson(file, fallback) {
  const text = readText(file);
  if (text == null) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/** Écrit seulement si le contenu change : pas de bruit dans git ni de boucle de watcher. */
function writeIfChanged(file, content) {
  if (readText(file) === content) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, file);
  return true;
}

const clampNumber = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const isHex = (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim());
const slug = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);

function soundPath(rel) {
  return String(rel || "").replace(/^assets\//, "").replace(/\\/g, "/");
}

/* ---------------------------------------------------------------- lecture */

function emptyCatalog() {
  return {
    version: 1,
    identity: { world: "", soundStyle: [], colors: [], masterVolume: 0.5, notes: "" },
    effects: [],
  };
}

function normalizeSound(raw) {
  if (!raw || typeof raw !== "object") return null;
  const pitch = Array.isArray(raw.pitch) ? raw.pitch : [];
  return {
    file: soundPath(raw.file),
    assetId: Number.isFinite(Number(raw.assetId)) && Number(raw.assetId) > 0 ? Math.floor(Number(raw.assetId)) : null,
    volume: clampNumber(raw.volume, 0.5, 0, 1),
    variants: Math.round(clampNumber(raw.variants, 1, 1, 5)),
    pitch: [clampNumber(pitch[0], 0.95, 0.5, 2), clampNumber(pitch[1], 1.05, 0.5, 2)],
  };
}

function normalizeVfx(raw) {
  if (!raw || typeof raw !== "object") return null;
  const colors = Array.isArray(raw.colors) ? raw.colors.filter(isHex).map((c) => c.toLowerCase()).slice(0, 4) : [];
  return {
    preset: PRESET_IDS.has(raw.preset) ? raw.preset : "sparkle",
    colors,
    intensity: clampNumber(raw.intensity, 0.5, 0, 1),
    lifetime: clampNumber(raw.lifetime, 0.6, 0.1, 10),
  };
}

function normalizeEffect(raw) {
  return {
    id: slug(raw.id || raw.name),
    when: String(raw.when || "").trim().slice(0, 240),
    role: ROLE_IDS.has(raw.role) ? raw.role : "feedback",
    sound: normalizeSound(raw.sound),
    vfx: normalizeVfx(raw.vfx),
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t)).slice(0, 12) : [],
    notes: String(raw.notes || "").trim().slice(0, 500),
  };
}

function normalize(raw) {
  const base = emptyCatalog();
  if (!raw || typeof raw !== "object") return base;
  const identity = { ...base.identity, ...(raw.identity && typeof raw.identity === "object" ? raw.identity : {}) };
  identity.world = String(identity.world || "").trim().slice(0, 240);
  identity.notes = String(identity.notes || "").trim().slice(0, 1000);
  identity.soundStyle = Array.isArray(identity.soundStyle) ? identity.soundStyle.map((s) => String(s)).filter(Boolean).slice(0, 10) : [];
  identity.colors = Array.isArray(identity.colors) ? identity.colors.filter(isHex).map((c) => c.toLowerCase()).slice(0, 8) : [];
  identity.masterVolume = clampNumber(identity.masterVolume, 0.5, 0, 1);
  const effects = [];
  const seen = new Set();
  for (const entry of Array.isArray(raw.effects) ? raw.effects : []) {
    if (!entry || typeof entry !== "object") continue;
    const effect = normalizeEffect(entry);
    if (!effect.id || seen.has(effect.id)) continue;
    seen.add(effect.id);
    effects.push(effect);
  }
  return { version: 1, identity, effects };
}

/** Fichiers audio du projet + IDs Roblox du manifeste (assets/manifest.json). */
function soundAssets(project) {
  const base = path.join(project, "assets");
  const manifest = readJson(path.join(base, "manifest.json"), {}) || {};
  const out = [];
  const walk = (dir, rel, depth) => {
    if (depth > 4) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, next, depth + 1);
      else if (SOUND_EXT.test(entry.name)) {
        const meta = manifest[next] || manifest[`assets/${next}`] || null;
        const id = Number(meta && typeof meta === "object" ? meta.assetId : NaN);
        out.push({
          file: next,
          name: entry.name,
          role: /(^|\/)music\//i.test(next) ? "music" : null,
          assetId: Number.isFinite(id) && id > 0 ? Math.floor(id) : null,
        });
      }
    }
  };
  walk(path.join(base, "sounds"), "sounds", 0);
  walk(path.join(base, "music"), "music", 0);
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

function roleOf(id) {
  return ROLES.find((r) => r.id === id) || ROLES[0];
}

/** Contrôles de cohérence : chaque problème a un niveau (error, warn, info) et une piste de correction. */
function validate(catalog, sounds) {
  const warnings = [];
  const add = (level, code, message, effect) => warnings.push({ level, code, message, effect: effect || null });
  if (!catalog.identity.world) {
    add("warn", "identity-missing", "L'identité du jeu n'est pas définie (univers, palette sonore, couleurs) : tous les effets risquent de partir dans des directions différentes. Demande à l'agent de la définir une fois pour tout le jeu.");
  }
  if (!catalog.identity.colors.length) {
    add("info", "palette-missing", "Aucune palette de couleurs VFX : les effets visuels ne partageront pas la même identité visuelle.");
  }
  if (!catalog.effects.length) {
    add("info", "no-effects", "Aucun effet enregistré pour l'instant : crée le premier avec l'outil Effet (SFX + VFX ensemble).");
  }
  const used = new Set();
  for (const effect of catalog.effects) {
    const role = roleOf(effect.role);
    const label = effect.id || "(sans id)";
    if (!ID_RE.test(effect.id)) add("error", "bad-id", `« ${label} » : l'identifiant doit être en minuscules, chiffres et _ (ex. coin_pickup).`, effect.id);
    if (!effect.when) add("warn", "no-context", `« ${label} » : écris quand l'effet se déclenche (contexte de jeu), c'est ce qui garantit que le son tombe juste.`, effect.id);
    if (effect.sound) {
      used.add(effect.sound.file);
      if (!effect.sound.file) add("error", "sound-no-file", `« ${label} » : aucun fichier de son indiqué.`, effect.id);
      else if (!sounds.some((s) => s.file === effect.sound.file)) add("error", "sound-missing", `« ${label} » : ${effect.sound.file} n'existe pas dans assets/.`, effect.id);
      else if (!effect.sound.assetId && !(sounds.find((s) => s.file === effect.sound.file) || {}).assetId) add("warn", "sound-not-uploaded", `« ${label} » : ${effect.sound.file} n'a pas encore d'ID Roblox (à noter dans assets/manifest.json).`, effect.id);
      const [min, max] = role.volume;
      if (effect.sound.volume < min || effect.sound.volume > max) add("warn", "volume-role", `« ${label} » : volume ${effect.sound.volume.toFixed(2)} hors de la plage du rôle « ${role.label} » (${min}–${max}).`, effect.id);
      const [pmin, pmax] = effect.sound.pitch;
      if (pmin < 0.8 || pmax > 1.25) add("warn", "pitch", `« ${label} » : hauteur ${pmin}–${pmax} trop large (garde 0,8–1,25 pour rester crédible).`, effect.id);
    } else if (effect.vfx) {
      add("warn", "vfx-without-sound", `« ${label} » a un VFX mais aucun son : un effet visuel muet casse la cohérence. Lie-lui un SFX.`, effect.id);
    }
    if (effect.vfx) {
      if (!PRESET_IDS.has(effect.vfx.preset)) add("warn", "vfx-preset", `« ${label} » : preset VFX inconnu.`, effect.id);
      if (effect.sound && !effect.vfx.colors.length && catalog.identity.colors.length) add("info", "vfx-colors", `« ${label} » : le VFX n'utilise pas la palette du jeu.`, effect.id);
    }
    if (effect.role !== "ui" && effect.role !== "ambient" && effect.sound && !effect.vfx) {
      add("warn", "no-vfx", `« ${label} » : effet de gameplay sans VFX. Chaque action importante doit se voir autant qu'elle s'entend.`, effect.id);
    }
  }
  for (const sound of sounds) {
    if (sound.role === "music" || used.has(sound.file)) continue;
    add("info", "orphan-sound", `${sound.file} n'est relié à aucun effet : utilise-le dans un effet ou supprime-le pour éviter les doublons.`);
  }
  return warnings;
}

/** Catalogue complet pour l'app / les outils MCP. */
function read(project) {
  const catalog = normalize(readJson(path.join(project, FX_JSON), null));
  const sounds = soundAssets(project);
  const warnings = validate(catalog, sounds);
  return { ...catalog, sounds, warnings, roles: ROLES, presets: VFX_PRESETS, file: FX_JSON.replace(/\\/g, "/") };
}

const plain = (data) => ({ version: 1, identity: data.identity, effects: data.effects });

/* ---------------------------------------------------------------- rendu */

function effectsTable(catalog) {
  if (!catalog.effects.length) return "_(aucun effet pour l'instant)_";
  const rows = catalog.effects.map((effect) => {
    const sound = effect.sound ? `\`${effect.sound.file}\`${effect.sound.assetId ? ` (${effect.sound.assetId})` : " _(pas d'ID Roblox)_"} · ${effect.sound.volume.toFixed(2)}` : "—";
    const vfx = effect.vfx ? `${effect.vfx.preset}${effect.vfx.colors.length ? ` · ${effect.vfx.colors.join(" ")}` : ""} · ${effect.vfx.intensity.toFixed(2)} · ${effect.vfx.lifetime}s` : "—";
    return `| \`${effect.id}\` | ${effect.role} | ${effect.when || "—"} | ${sound} | ${vfx} |`;
  });
  return ["| Effet | Rôle | Quand | Son | VFX |", "| --- | --- | --- | --- | --- |", ...rows].join("\n");
}

function rolesTable() {
  return [
    "| Rôle | Exemples | Volume | Fréquences | Forme sonore | VFX |",
    "| --- | --- | --- | --- | --- | --- |",
    ...ROLES.map((r) => `| \`${r.id}\` | ${r.hint} | ${r.volume[0]}–${r.volume[1]} | ${r.band} | ${r.shape} | ${r.vfx} |`),
  ].join("\n");
}

function warningsBlock(warnings) {
  const list = warnings.filter((w) => w.level !== "info");
  const infos = warnings.filter((w) => w.level === "info");
  const out = [];
  if (list.length) out.push(...list.map((w) => `- **${w.level === "error" ? "Erreur" : "À corriger"}** — ${w.message}`));
  if (infos.length) out.push(...infos.slice(0, 8).map((w) => `- ${w.message}`));
  return out.length ? out.join("\n") : "_Aucune alerte : les effets sont cohérents._";
}

function renderMd(data) {
  const identity = data.identity;
  return (
    [
      "# Effets du jeu — SFX et VFX",
      "",
      "> Généré par BloxForge. Source de vérité : `.blocforge/fx.json` (modifie-le avec l'outil MCP `fx_register`).",
      "> Chaque effet relie **un son et un VFX qui se déclenchent au même moment**, avec un rôle commun.",
      "",
      "## Identité",
      "",
      `- Univers : **${identity.world || "à définir"}**`,
      `- Style sonore : ${identity.soundStyle.length ? identity.soundStyle.join(", ") : "à définir"}`,
      `- Palette VFX : ${identity.colors.length ? identity.colors.join(" · ") : "à définir"}`,
      `- Volume maître : ${identity.masterVolume}`,
      identity.notes ? `- Notes : ${identity.notes}` : null,
      "",
      "## Rôles et équilibre (à respecter pour ne pas masquer les sons)",
      "",
      rolesTable(),
      "",
      "## Effets",
      "",
      effectsTable(data),
      "",
      "## Sons sans effet",
      "",
      data.sounds.filter((s) => s.role !== "music" && !data.effects.some((e) => e.sound && e.sound.file === s.file)).length
        ? data.sounds
            .filter((s) => s.role !== "music" && !data.effects.some((e) => e.sound && e.sound.file === s.file))
            .map((s) => `- \`${s.file}\`${s.assetId ? ` (${s.assetId})` : ""}`)
            .join("\n")
        : "_Tous les sons sont reliés à un effet._",
      "",
      "## Cohérence",
      "",
      warningsBlock(data.warnings),
      "",
      "## Commandes « @ » dans les scripts",
      "",
      "Écris une ligne de commentaire, puis exécute-la avec l'outil MCP `run_directives` :",
      "",
      "```lua",
      "-- @vfx sparkle at=Workspace.Coin color=#ffcc33 intensity=0.6 sound_id=123456789",
      "-- @sound coin_pickup at=Workspace.Coin volume=0.45 pitch=1",
      "-- @plugin \"Particle Studio\" open",
      "-- @plugin \"Particle Studio\" set Rate=64",
      "```",
      "",
      "`@vfx` et `@sound` passent par les presets du plugin Studio (mêmes volumes, mêmes couleurs).",
      "`@plugin` ouvre/ferme la fenêtre d'un plugin installé ou remplit ses champs ; les clics ne sont pas simulables.",
      "Une commande personnalisée peut être déclarée dans `.blocforge/plugin-commands.json`.",
    ]
      .filter((l) => l !== null)
      .join("\n") + "\n"
  );
}

/** Écrit fx.json et fx.md ; renvoie le catalogue relu et les fichiers modifiés. */
function sync(project) {
  const data = read(project);
  const written = [];
  if (writeIfChanged(path.join(project, FX_JSON), JSON.stringify(plain(data), null, 1) + "\n")) written.push(FX_JSON.replace(/\\/g, "/"));
  if (writeIfChanged(path.join(project, FX_MD), renderMd(data))) written.push(FX_MD.replace(/\\/g, "/"));
  return { ...data, written };
}

/** Ajoute ou met à jour un effet (et éventuellement l'identité), puis réécrit le catalogue. */
function register(project, patch) {
  const data = read(project);
  const raw = patch && patch.effect ? patch.effect : patch;
  if (!raw || typeof raw !== "object") throw new Error("fx_register : effet manquant.");
  const effect = normalizeEffect(raw);
  if (!effect.id) throw new Error("fx_register : « id » est obligatoire (minuscules, chiffres, _).");
  const index = data.effects.findIndex((e) => e.id === effect.id);
  if (index >= 0) {
    const prev = data.effects[index];
    data.effects[index] = {
      ...prev,
      ...effect,
      sound: raw.sound === null ? null : effect.sound || prev.sound,
      vfx: raw.vfx === null ? null : effect.vfx || prev.vfx,
      tags: raw.tags ? effect.tags : prev.tags,
    };
  } else {
    data.effects.push(effect);
  }
  if (patch && patch.identity && typeof patch.identity === "object") {
    const merged = normalize({ identity: { ...data.identity, ...patch.identity }, effects: data.effects });
    data.identity = merged.identity;
  }
  const written = [];
  if (writeIfChanged(path.join(project, FX_JSON), JSON.stringify(plain(data), null, 1) + "\n")) written.push(FX_JSON.replace(/\\/g, "/"));
  const next = read(project);
  if (writeIfChanged(path.join(project, FX_MD), renderMd(next))) written.push(FX_MD.replace(/\\/g, "/"));
  return { ...next, written, registered: effect.id };
}

/* ---------------------------------------------------------------- directives « @ » */

/** Découpe une ligne en mots, en respectant les guillemets ("Particle Studio"). */
function tokenize(rest) {
  const out = [];
  let current = "";
  let quote = null;
  for (const char of String(rest || "")) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) out.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current) out.push(current);
  return out;
}

function scalar(value) {
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}

function splitTokens(tokens) {
  const positional = [];
  const args = {};
  for (const token of tokens) {
    const eq = token.indexOf("=");
    if (eq > 0) args[token.slice(0, eq)] = scalar(token.slice(eq + 1));
    else positional.push(token);
  }
  return { positional, args };
}

function colorsArg(value) {
  if (value == null) return undefined;
  const list = String(value)
    .split(/[,|]/)
    .map((c) => c.trim())
    .filter(isHex)
    .map((c) => c.toLowerCase());
  return list.length ? list : undefined;
}

/** Commandes personnalisées : .blocforge/plugin-commands.json { commands: { nom: "luau" } }. */
function customCommands(project) {
  const raw = readJson(path.join(project, CUSTOM_FILE), null);
  const table = raw && raw.commands && typeof raw.commands === "object" ? raw.commands : raw && typeof raw === "object" ? raw : {};
  const out = new Map();
  for (const [name, value] of Object.entries(table)) {
    if (BUILTIN_DIRECTIVES.includes(name)) continue;
    const code = typeof value === "string" ? value : value && typeof value.luau === "string" ? value.luau : null;
    if (code) out.set(name, code);
  }
  return out;
}

const DIRECTIVE_RE = /^\s*(?:--|--\[\[|\/\*|\*|\/\/)\s*@([a-zA-Z][\w-]*)\s*(.*)$/;

function planFor(name, positional, args) {
  const key = name.toLowerCase();
  if (key === "vfx" || key === "fx") {
    return {
      command: "vfx.play",
      args: {
        preset: positional[0] || args.preset || "sparkle",
        target: args.at || args.target,
        colors: colorsArg(args.color || args.colors),
        intensity: args.intensity,
        lifetime: args.lifetime,
        light: args.light,
        sound: args.sound,
        sound_id: args.sound_id || args.id,
        volume: args.volume,
        pitch: args.pitch,
      },
    };
  }
  if (key === "sound") {
    return {
      command: "sound.play",
      args: {
        name: positional[0],
        target: args.at || args.target,
        sound_id: args.sound_id || args.id,
        volume: args.volume,
        pitch: args.pitch,
        loop: args.loop,
      },
    };
  }
  if (key === "plugin") {
    const properties = {};
    for (const [k, v] of Object.entries(args)) if (!["title", "action"].includes(k)) properties[k] = v;
    return {
      command: "plugin.control",
      args: {
        title: args.title || positional[0],
        action: (args.action || positional[1] || "open").toLowerCase(),
        properties,
      },
    };
  }
  return null;
}

/** Directives présentes dans les scripts du projet, prêtes à être exécutées. */
function directives(project) {
  const custom = customCommands(project);
  const sounds = soundAssets(project);
  const byName = new Map();
  for (const sound of sounds) {
    for (const key of [sound.file, sound.name, sound.name.replace(SOUND_EXT, ""), path.basename(sound.file, path.extname(sound.file))]) byName.set(String(key).toLowerCase(), sound);
  }
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 8) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!SCRIPT_EXT.test(entry.name)) continue;
      const text = readText(full);
      if (!text || !text.includes("@")) continue;
      const rel = path.relative(project, full).replace(/\\/g, "/");
      const lines = text.split(/\r?\n/);
      lines.forEach((line, index) => {
        const match = line.match(DIRECTIVE_RE);
        if (!match) return;
        const name = match[1].toLowerCase();
        if (!BUILTIN_DIRECTIVES.includes(name) && !custom.has(name)) return;
        const { positional, args } = splitTokens(tokenize(match[2]));
        const plan = planFor(name, positional, args);
        const entry = { file: rel, line: index + 1, name, raw: line.trim() };
        // « sound=coin_pickup » ou « @sound coin_pickup » : on retrouve l'ID Roblox dans le catalogue.
        if (plan && plan.args && plan.args.sound_id == null) {
          const ref = plan.args.sound != null ? plan.args.sound : plan.args.name;
          if (ref != null) {
            const hit = byName.get(String(ref).toLowerCase());
            if (hit && hit.assetId) plan.args.sound_id = hit.assetId;
          }
        }
        if (plan) Object.assign(entry, plan);
        else {
          entry.command = name;
          entry.customCode = custom.get(name);
          entry.args = { ...args, _: positional };
        }
        out.push(entry);
      });
    }
  };
  for (const target of ["src", "scripts"]) walk(path.join(project, target), 0);
  return out;
}

module.exports = {
  ROLES,
  VFX_PRESETS,
  BUILTIN_DIRECTIVES,
  FX_JSON,
  FX_MD,
  read,
  sync,
  register,
  renderMd,
  effectsTable,
  rolesTable,
  validate,
  soundAssets,
  directives,
  customCommands,
  normalize,
  tokenize,
  splitTokens,
  slug,
};
