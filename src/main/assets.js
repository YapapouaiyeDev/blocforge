const fs = require("fs");
const path = require("path");
const settings = require("./settings");
const { readJson, writeJson } = require("./util");

/**
 * Assets du projet (assets/) et Bibliothèque partagée entre tous tes jeux
 * (<dossier des jeux>/_Bibliotheque). Les agents y déposent images, sons,
 * modèles 3D et animations ; assets/manifest.json garde les IDs Roblox.
 */
const KINDS = {
  image: [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".bmp", ".tga"],
  model: [".fbx", ".obj", ".glb", ".gltf", ".rbxm", ".rbxmx", ".blend"],
  sound: [".ogg", ".mp3", ".wav", ".flac"],
  animation: [".rbxanim", ".anim"],
};
const LIBRARY_CATEGORIES = [
  { id: "Icones", label: "Icônes", kind: "image" },
  { id: "Images", label: "Images", kind: "image" },
  { id: "Modeles-3D", label: "Modèles 3D", kind: "model" },
  { id: "Musique", label: "Musique", kind: "sound" },
  { id: "Effets-sonores", label: "Effets sonores", kind: "sound" },
];

function kindOf(file) {
  const ext = path.extname(file).toLowerCase();
  for (const [k, exts] of Object.entries(KINDS)) if (exts.includes(ext)) return k;
  return null;
}

function walk(dir, base, out = [], depth = 0) {
  if (!fs.existsSync(dir) || depth > 6) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out, depth + 1);
    else {
      const kind = kindOf(e.name);
      if (!kind) continue;
      const st = fs.statSync(full);
      const rel = path.relative(base, full).replace(/\\/g, "/");
      out.push({ name: e.name, rel, path: full, kind, size: st.size, updatedAt: st.mtime.toISOString() });
    }
  }
  return out;
}

/** Les sons dans un dossier « music/musique » sont classés en Musique. */
function refine(a) {
  if (a.kind === "sound" && /(^|\/)(music|musique|musics|ost)\//i.test(a.rel)) a.kind = "music";
  if (a.kind === "image" && /(^|\/)(anim|animations?)\//i.test(a.rel)) a.kind = "animation";
  return a;
}

function listProject(project) {
  const base = path.join(project, "assets");
  const manifest = readJson(path.join(base, "manifest.json"), {});
  return walk(base, base)
    .map(refine)
    .map((a) => ({ ...a, roblox: manifest[a.rel] || null }))
    .sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
}

function libraryDir() {
  const dir = path.join(settings.get().workspaceDir, "_Bibliotheque");
  fs.mkdirSync(dir, { recursive: true });
  for (const c of LIBRARY_CATEGORIES) fs.mkdirSync(path.join(dir, c.id), { recursive: true });
  const readme = path.join(dir, "LISEZ-MOI.md");
  if (!fs.existsSync(readme)) {
    fs.writeFileSync(
      readme,
      "# Bibliothèque BlocForge\n\nAssets partagés entre tous tes jeux. Range-les par catégorie :\n" +
        LIBRARY_CATEGORIES.map((c) => `- \`${c.id}/\` — ${c.label}`).join("\n") +
        "\n\nLes agents peuvent chercher ici (noms de fichiers en anglais conseillés) et copier un asset dans `assets/` du projet.\n",
      "utf8",
    );
  }
  return dir;
}

function listLibrary() {
  const base = libraryDir();
  const items = walk(base, base).map((a) => ({ ...a, category: a.rel.split("/")[0] }));
  return {
    dir: base,
    categories: LIBRARY_CATEGORIES.map((c) => ({ ...c, count: items.filter((i) => i.category === c.id).length })),
    items: items.sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)),
  };
}

function uniqueTarget(dir, name) {
  let target = path.join(dir, name);
  const ext = path.extname(name);
  const stem = path.basename(name, ext);
  let n = 2;
  while (fs.existsSync(target)) target = path.join(dir, `${stem}-${n++}${ext}`);
  return target;
}

function importToLibrary(files, category) {
  const base = libraryDir();
  const cat = LIBRARY_CATEGORIES.find((c) => c.id === category);
  let count = 0;
  for (const f of files) {
    const kind = kindOf(f);
    if (!kind) continue;
    const c = cat || LIBRARY_CATEGORIES.find((x) => x.kind === kind) || LIBRARY_CATEGORIES[1];
    fs.copyFileSync(f, uniqueTarget(path.join(base, c.id), path.basename(f)));
    count++;
  }
  return count;
}

function importToProject(project, files) {
  let count = 0;
  for (const f of files) {
    const kind = kindOf(f);
    if (!kind) continue;
    const sub = { image: "images", model: "models", sound: "sounds", animation: "animations" }[kind];
    const dir = path.join(project, "assets", sub);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(f, uniqueTarget(dir, path.basename(f)));
    count++;
  }
  return count;
}

/** Copie un asset de la bibliothèque dans le projet. */
function libraryToProject(project, rel) {
  const base = libraryDir();
  const src = path.resolve(base, rel);
  if (!src.startsWith(base) || !fs.existsSync(src)) throw new Error("Asset introuvable");
  importToProject(project, [src]);
  return true;
}

/** Ajoute un asset du projet à la bibliothèque partagée. */
function projectToLibrary(project, rel) {
  const base = path.join(project, "assets");
  const src = path.resolve(base, rel);
  if (!src.startsWith(base) || !fs.existsSync(src)) throw new Error("Asset introuvable");
  importToLibrary([src]);
  return true;
}

/** Résout un chemin d'asset demandé par l'interface (protocole bf-asset://) en restant dans les dossiers autorisés. */
function resolveAssetUrl(url, projectDirs) {
  const u = new URL(url);
  const scope = u.hostname; // "lib" ou "p"
  const rel = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (scope === "lib") {
    const base = libraryDir();
    const full = path.resolve(base, rel);
    return full.startsWith(base) ? full : null;
  }
  if (scope === "p") {
    const project = u.searchParams.get("project");
    if (!project || !projectDirs(project)) return null;
    const base = path.join(project, "assets");
    const full = path.resolve(base, rel);
    return full.startsWith(base) ? full : null;
  }
  return null;
}

module.exports = { listProject, listLibrary, libraryDir, importToLibrary, importToProject, libraryToProject, projectToLibrary, resolveAssetUrl, LIBRARY_CATEGORIES };
