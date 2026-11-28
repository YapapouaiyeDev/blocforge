const path = require("path");
const { run, readJson, writeJson } = require("./util");

/** Historique des versions du projet, basé sur git (local, gratuit, illimité). */
const GIT_ID = ["-c", "user.name=BlocForge", "-c", "user.email=blocforge@localhost", "-c", "core.autocrlf=false"];

function git(cwd, args) {
  return run("git", [...GIT_ID, ...args], { cwd, timeoutMs: 60000 });
}

async function init(cwd) {
  await git(cwd, ["init", "-q"]);
  await git(cwd, ["add", "-A"]);
  await git(cwd, ["commit", "-q", "-m", "Création du projet"]);
}

/** Crée un instantané si quelque chose a changé. Retourne true si un commit a été créé. */
async function snapshot(cwd, message) {
  await git(cwd, ["add", "-A"]);
  const status = await git(cwd, ["diff", "--cached", "--quiet"]);
  if (status.code === 0) return false;
  const r = await git(cwd, ["commit", "-q", "-m", message.slice(0, 200)]);
  return r.code === 0;
}

/**
 * Instantané limité à certains fichiers (ceux d'un agent), pour ne pas embarquer
 * le travail en cours des autres agents. Retourne true si un commit a été créé.
 */
async function snapshotFiles(cwd, message, files) {
  files = (files || []).filter((f) => typeof f === "string" && f && !f.startsWith(".."));
  if (!files.length) return false;
  await git(cwd, ["add", "-A", "--", ...files]);
  const status = await git(cwd, ["diff", "--cached", "--quiet", "--", ...files]);
  if (status.code === 0) return false;
  const r = await git(cwd, ["commit", "-q", "-m", message.slice(0, 200), "--", ...files]);
  return r.code === 0;
}

async function releases(cwd) {
  const SEP = "\u001f";
  const r = await git(cwd, ["tag", "-l", "release/*", "--format=%(refname:short)%1f%(objectname)%1f%(contents:subject)%1f%(creatordate:iso-strict)%1f%(*objectname)"]);
  if (r.code !== 0) return [];
  return r.out
    .split(/\r?\n/)
    .filter((l) => l.includes(SEP))
    .map((l) => {
      const [tag, obj, name, date, commit] = l.split(SEP);
      // Étiquette annotée : %(*objectname) = le commit pointé.
      return { tag, hash: commit || obj, name: name || tag.replace(/^release\//, ""), date };
    })
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}

/** Publie une release : instantané + étiquette git « release/… ». */
async function publishRelease(cwd, name) {
  name = String(name || "").trim().slice(0, 80) || `Release du ${new Date().toLocaleDateString("fr-FR")}`;
  await snapshot(cwd, `Avant la release « ${name} »`);
  const existing = await releases(cwd);
  const tag = `release/v${existing.length + 1}`;
  const r = await git(cwd, ["tag", "-a", tag, "-m", name]);
  if (r.code !== 0) throw new Error(r.out);
  return { tag, name };
}

function localFile(cwd) {
  return path.join(cwd, ".blocforge", "local.json");
}

/** Où en est le projet : au présent, ou revenu à une ancienne version (avec le point de retour). */
function timeTravel(cwd) {
  const l = readJson(localFile(cwd), {});
  return l.travel || null;
}

async function head(cwd) {
  return (await git(cwd, ["rev-parse", "HEAD"])).out.trim();
}

async function list(cwd, limit = 50) {
  const r = await git(cwd, ["log", `-${limit}`, "--format=%H%x1f%s%x1f%cI%x1f%h"]);
  if (r.code !== 0) return [];
  const entries = r.out
    .split(/\r?\n/)
    .filter((l) => l.includes("\x1f"))
    .map((l) => {
      const [hash, subject, date, short] = l.split("\x1f");
      return { hash, subject, date, short };
    });
  // Fichiers modifiés par version (pour l'affichage).
  for (const e of entries.slice(0, limit)) {
    const s = await git(cwd, ["show", "--stat", "--format=", e.hash]);
    const last = s.out.trim().split(/\r?\n/).pop() || "";
    e.stat = last.trim();
  }
  return entries;
}

/** Restaure le projet à une version (en gardant une sauvegarde de l'état actuel). */
async function restore(cwd, hash, opts = {}) {
  if (!/^[0-9a-f]{7,40}$/i.test(hash)) throw new Error("Version invalide");
  await snapshot(cwd, "Sauvegarde automatique avant restauration");
  if (!opts.returning) {
    // Mémorise le « présent » pour pouvoir y revenir (une seule fois, même après plusieurs retours en arrière).
    const l = readJson(localFile(cwd), {});
    if (!l.travel) l.travel = { present: await head(cwd), at: new Date().toISOString() };
    l.travel.target = hash;
    writeJson(localFile(cwd), l);
  }
  const subject = (await git(cwd, ["log", "-1", "--format=%s", hash])).out.trim();
  const r = await git(cwd, ["restore", `--source=${hash}`, "--staged", "--worktree", "--", "."]);
  if (r.code !== 0) throw new Error(r.out);
  await snapshot(cwd, `Restauration : ${subject}`);
  return true;
}

/** Revient au présent après un retour en arrière (les corrections faites entre-temps restent dans l'historique). */
async function backToPresent(cwd) {
  const l = readJson(localFile(cwd), {});
  if (!l.travel) return false;
  const present = l.travel.present;
  const fixes = (await git(cwd, ["log", "--format=%h %s", `${l.travel.target}..HEAD`])).out.trim();
  await restore(cwd, present, { returning: true });
  delete l.travel;
  writeJson(localFile(cwd), l);
  return { fixes };
}

async function diff(cwd, hash) {
  if (!/^[0-9a-f]{7,40}$/i.test(hash)) return "";
  const r = await git(cwd, ["show", "--stat", "--patch", "--format=%s%n%cI%n", hash]);
  return r.out.slice(0, 200000);
}

module.exports = { init, snapshot, snapshotFiles, list, restore, diff, releases, publishRelease, timeTravel, backToPresent };
