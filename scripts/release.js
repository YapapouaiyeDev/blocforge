/**
 * Publie une nouvelle version de BloxForge (mise à jour automatique pour tous les utilisateurs).
 *   npm run release            construit l'installateur et crée la release GitHub
 *   npm run release -- 0.1.7.5 idem, en réglant d'abord la version (3 ou 4 parties, ou patch / minor / major)
 *   npm run release -- --dry   construit seulement, sans rien publier
 *
 * Construit avec electron-builder (--publish never) puis envoie les fichiers avec `gh`
 * en une seule fois : l'envoi intégré d'electron-builder crée la release en parallèle
 * et peut la laisser sans installateur.
 */
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

// Numéro de version en argument : `npm run release -- 0.1.7.5` (3 ou 4 parties) ou `-- patch|minor|major`.
// package.json garde « displayVersion » (0.1.7.5, ce que voient les utilisateurs) et « version » (semver encodé,
// 0.1.1705, ce que comprennent les mises à jour automatiques) : voir src/main/version.js.
const V = require("../src/main/version");
{
  const want = process.argv.slice(2).find((a) => !a.startsWith("--"));
  if (want) {
    const file = path.join(ROOT, "package.json");
    const raw = fs.readFileSync(file, "utf8");
    const json = JSON.parse(raw);
    const curDisplay = json.displayVersion || V.toDisplay(json.version);
    const c = V.parts(curDisplay);
    if (!c) throw new Error("Version actuelle illisible dans package.json");
    const display = { patch: `${c[0]}.${c[1]}.${c[2] + 1}`, minor: `${c[0]}.${c[1] + 1}.0`, major: `${c[0] + 1}.0.0` }[want] || want;
    const semver = V.toSemver(display);
    if (!semver) {
      console.error(`
[release] ERREUR : version « ${want} » refusée. Utilise 3 ou 4 parties (ex. 0.1.8, 0.1.7.5, 1.1.0), la 4e <= 99, ou patch / minor / major.
`);
      process.exit(1);
    }
    if (V.compare(semver, json.version) <= 0) {
      console.error(`
[release] ERREUR : ${display} n'est pas plus récent que la version actuelle (${curDisplay}) : les mises à jour ne seraient pas proposées.
`);
      process.exit(1);
    }
    json.version = semver;
    json.displayVersion = display;
    fs.writeFileSync(file, JSON.stringify(json, null, 2) + (raw.endsWith("\n") ? "\n" : ""), "utf8");
    console.log(`[release] version : ${curDisplay} -> ${display} (technique : ${semver})`);
  }
}
const pkg = require(path.join(ROOT, "package.json"));
const pub = pkg.build.publish[0];
const REPO = `${pub.owner}/${pub.repo}`;
const version = pkg.version;
const display = pkg.displayVersion || V.toDisplay(version);
// Le tag reste en semver (electron-updater le relit tel quel) ; le titre montre le numéro lisible.
const tag = `v${version}`;
const dry = process.argv.includes("--dry");
const isWin = process.platform === "win32";

const log = (...a) => console.log("[release]", ...a);
function fail(msg) {
  console.error(`\n[release] ERREUR : ${msg}\n`);
  process.exit(1);
}
function run(cmd, args, opts = {}) {
  // npx est un .cmd sous Windows (shell requis) ; gh et git sont de vrais .exe (pas de shell : arguments intacts).
  return execFileSync(cmd, args, { cwd: ROOT, stdio: opts.quiet ? "pipe" : "inherit", encoding: "utf8", shell: isWin && cmd === "npx" });
}
function ok(cmd, args) {
  try {
    run(cmd, args, { quiet: true });
    return true;
  } catch {
    return false;
  }
}

if (!ok("gh", ["auth", "status"])) fail("GitHub CLI (gh) n'est pas connecté. Lance : gh auth login");
if (ok("gh", ["release", "view", tag, "--repo", REPO])) {
  fail(`La release ${tag} existe déjà sur ${REPO}.\nChoisis un nouveau numéro : npm run release -- patch (ou -- 0.1.8.1).`);
}
const dirty = run("git", ["status", "--porcelain"], { quiet: true }).trim();
if (dirty) log("Attention : des modifications ne sont pas commitées (elles seront quand même dans l'installateur).");

log(`Construction de BloxForge ${display} (${version})…`);
fs.rmSync(path.join(ROOT, "dist"), { recursive: true, force: true });
run("npx", ["--no-install", "electron-builder", "--win", "--x64", "--publish", "never"]);

const exe = pkg.build.win.artifactName.replace("${version}", version).replace("${ext}", "exe");
const files = [exe, `${exe}.blockmap`, "latest.yml"].map((f) => path.join("dist", f));
for (const f of files) if (!fs.existsSync(path.join(ROOT, f))) fail(`Fichier manquant après la construction : ${f}`);
log("Fichiers prêts :", files.join(", "));

if (dry) {
  log("--dry : rien n'est publié.");
  process.exit(0);
}

log(`Publication de ${tag} sur ${REPO}…`);
const notes = `Mise à jour BloxForge ${display}.\n\nL'app installée la télécharge et l'installe toute seule. Nouvelle installation : télécharge **${exe}** et lance-le.`;
run("gh", ["release", "create", tag, "--repo", REPO, "--target", "main", "--title", `BloxForge ${display}`, "--notes", notes, ...files]);

// Marque aussi la version dans le repo du code (privé).
if (!ok("git", ["rev-parse", "-q", "--verify", `refs/tags/${tag}`])) run("git", ["tag", tag]);
if (!ok("git", ["push", "-q", "origin", tag])) log(`Le tag ${tag} n'a pas pu être poussé sur le repo du code (fais-le avec : git push origin ${tag}).`);

log(`Terminé : https://github.com/${REPO}/releases/tag/${tag}`);
log("Les utilisateurs recevront la mise à jour au prochain démarrage (ou dans les 4 heures).");
