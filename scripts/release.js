/**
 * Publie une nouvelle version de BloxForge (mise à jour automatique pour tous les utilisateurs).
 *   npm run release            construit l'installateur et crée la release GitHub
 *   npm run release -- 0.1.7   idem, en réglant d'abord la version (ou patch / minor / major)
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

// Numéro de version en argument : `npm run release -- 0.1.7` ou `-- patch|minor|major`.
// Le numéro doit avoir exactement 3 parties (x.y.z) : c'est ce que comprennent les mises à jour automatiques.
{
  const want = process.argv.slice(2).find((a) => !a.startsWith("--"));
  if (want) {
    const file = path.join(ROOT, "package.json");
    const text = fs.readFileSync(file, "utf8");
    const cur = (text.match(/"version":\s*"(\d+)\.(\d+)\.(\d+)"/) || []).slice(1).map(Number);
    if (cur.length !== 3) throw new Error("Version actuelle illisible dans package.json");
    const next = { patch: [cur[0], cur[1], cur[2] + 1], minor: [cur[0], cur[1] + 1, 0], major: [cur[0] + 1, 0, 0] }[want] || (/^\d+\.\d+\.\d+$/.test(want) ? want.split(".").map(Number) : null);
    if (!next) {
      console.error(`\n[release] ERREUR : version « ${want} » refusée. Utilise x.y.z (ex. 0.1.7, 1.1.0) ou patch / minor / major.\nPas de 4e partie (0.1.6.5) : les mises à jour automatiques ne la comprennent pas.\n`);
      process.exit(1);
    }
    fs.writeFileSync(file, text.replace(/"version":\s*"[^"]*"/, `"version": "${next.join(".")}"`), "utf8");
    console.log(`[release] version : ${cur.join(".")} -> ${next.join(".")}`);
  }
}
const pkg = require(path.join(ROOT, "package.json"));
const pub = pkg.build.publish[0];
const REPO = `${pub.owner}/${pub.repo}`;
const version = pkg.version;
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
  fail(`La release ${tag} existe déjà sur ${REPO}.\nAugmente "version" dans package.json (ex. ${version} -> ${version.replace(/(\d+)$/, (n) => Number(n) + 1)}) puis relance.`);
}
const dirty = run("git", ["status", "--porcelain"], { quiet: true }).trim();
if (dirty) log("Attention : des modifications ne sont pas commitées (elles seront quand même dans l'installateur).");

log(`Construction de BloxForge ${version}…`);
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
const notes = `Mise à jour BloxForge ${version}.\n\nL'app installée la télécharge et l'installe toute seule. Nouvelle installation : télécharge **${exe}** et lance-le.`;
run("gh", ["release", "create", tag, "--repo", REPO, "--target", "main", "--title", `BloxForge ${version}`, "--notes", notes, ...files]);

// Marque aussi la version dans le repo du code (privé).
if (!ok("git", ["rev-parse", "-q", "--verify", `refs/tags/${tag}`])) run("git", ["tag", tag]);
if (!ok("git", ["push", "-q", "origin", tag])) log(`Le tag ${tag} n'a pas pu être poussé sur le repo du code (fais-le avec : git push origin ${tag}).`);

log(`Terminé : https://github.com/${REPO}/releases/tag/${tag}`);
log("Les utilisateurs recevront la mise à jour au prochain démarrage (ou dans les 4 heures).");
