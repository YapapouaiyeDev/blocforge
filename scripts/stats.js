/**
 * Affiche l'usage de BloxForge à partir des compteurs de téléchargement GitHub.
 *   npm run stats          affiche les chiffres (et crée la release « stats » si elle manque)
 *
 * L'app télécharge des petits fichiers de la release « stats » (voir src/main/stats.js) :
 *   install.txt  = installations      jour.txt = jours d'utilisation (1 par ordinateur et par jour)
 *   mission-*.txt = services « Mon jeu » lancés (1 par ordinateur, service et jour)
 * Chaque lancement garde un relevé dans scripts/stats-history.json pour afficher l'évolution.
 * Il faut être connecté avec `gh auth login`.
 */
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const pkg = require(path.join(ROOT, "package.json"));
const pub = pkg.build.publish[0];
const REPO = `${pub.owner}/${pub.repo}`;
const HISTORY = path.join(__dirname, "stats-history.json");
const FILES = ["install", "jour", "mission-analytics", "mission-thumbnails", "mission-wiki", "mission-launch"];
const LABELS = {
  install: "Installations",
  jour: "Jours d'utilisation",
  "mission-analytics": "Service Analytics",
  "mission-thumbnails": "Service Miniatures",
  "mission-wiki": "Service Wiki",
  "mission-launch": "Service Publication",
};

const gh = (args) => execFileSync("gh", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function ensureStatsRelease() {
  let assets = [];
  try {
    assets = JSON.parse(gh(["api", `repos/${REPO}/releases/tags/stats`])).assets.map((a) => a.name);
  } catch {
    // Pré-version, jamais « latest » : l'outil de mise à jour l'ignore complètement.
    console.log("[stats] Création de la release « stats »…");
    gh(["release", "create", "stats", "--repo", REPO, "--prerelease", "--latest=false", "--title", "stats", "--notes", "Compteurs d'usage anonymes de BloxForge. Ne pas supprimer."]);
  }
  const missing = FILES.filter((f) => !assets.includes(`${f}.txt`));
  if (missing.length) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bf-stats-"));
    const paths = missing.map((f) => {
      const p = path.join(dir, `${f}.txt`);
      fs.writeFileSync(p, "1\n");
      return p;
    });
    gh(["release", "upload", "stats", "--repo", REPO, ...paths]);
    console.log(`[stats] Fichiers ajoutés : ${missing.join(", ")}`);
  }
}

function main() {
  ensureStatsRelease();
  const releases = JSON.parse(gh(["api", `repos/${REPO}/releases?per_page=100`]));
  const now = {};
  const statsRel = releases.find((r) => r.tag_name === "stats");
  for (const a of (statsRel && statsRel.assets) || []) now[a.name.replace(/\.txt$/, "")] = a.download_count;
  const installers = releases
    .filter((r) => r.tag_name !== "stats")
    .map((r) => ({ v: r.tag_name, exe: (r.assets.find((a) => a.name.endsWith(".exe")) || {}).download_count || 0 }));

  let history = [];
  try {
    history = JSON.parse(fs.readFileSync(HISTORY, "utf8"));
  } catch {}
  const prev = history[history.length - 1];
  const since = (k) => (prev && prev.counts[k] != null ? `  (+${(now[k] || 0) - prev.counts[k]})` : "");

  console.log(`\nUsage de BloxForge${prev ? ` — évolution depuis le ${prev.at.slice(0, 16).replace("T", " ")}` : ""}\n`);
  for (const f of FILES) console.log(`  ${LABELS[f].padEnd(22)} ${String(now[f] || 0).padStart(6)}${since(f)}`);
  console.log("\n  Téléchargements de l'installateur (nouvelles installations + mises à jour) :");
  for (const r of installers) console.log(`    ${r.v.padEnd(10)} ${String(r.exe).padStart(6)}`);
  console.log("\n  Les compteurs démarrent au premier lancement de la version qui contient les statistiques.\n");

  history.push({ at: new Date().toISOString(), counts: now });
  fs.writeFileSync(HISTORY, JSON.stringify(history.slice(-200), null, 2));
}

try {
  main();
} catch (e) {
  console.error(`\n[stats] ERREUR : ${(e.stderr || e.message || e).toString().trim()}\n(Connecte-toi avec \`gh auth login\`.)\n`);
  process.exit(1);
}
