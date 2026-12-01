const fs = require("fs");
const path = require("path");
const aicontext = require("./aicontext");
const studiotree = require("./studiotree");
const { readJson } = require("./util");

/**
 * Orchestration du « Sync AI Context » (sans Electron : utilisé par l'app et par scripts/ai-context.js).
 *   - sync(dir, { studio }) : capture Studio (si demandé et possible) + régénère carte et CLAUDE.md ;
 *   - watch(dir, onEvent)   : auto-sync quand un script ou default.project.json change (anti-rebond),
 *                             avec une capture Studio au plus toutes les STUDIO_EVERY_MS.
 */
const DEBOUNCE_MS = 1500;
const STUDIO_EVERY_MS = 30000;

const running = new Map(); // dir -> Promise (une seule synchro à la fois par projet)
const lastStudio = new Map(); // dir -> date de la dernière tentative de capture

async function doSync(dir, opts) {
  const meta = readJson(path.join(dir, ".blocforge", "project.json"), null) || {};
  let studio = null;
  let studioReason = null;
  if (opts.studio) {
    lastStudio.set(dir, Date.now());
    const rojo = aicontext.readRojoProject(dir);
    try {
      const r = await studiotree.capture({ skipPaths: rojo.mounts.map((m) => m.instance), placeId: meta.placeId || null });
      studio = r.capture || null;
      studioReason = r.reason || null;
    } catch (err) {
      studioReason = `Capture Studio impossible : ${err.message}`;
    }
  }
  const result = aicontext.sync(dir, { studio, name: meta.name });
  return { ...result, studioReason, studioFresh: !!studio };
}

/** Une synchro à la fois par projet ; un appel pendant une synchro attend sa fin puis relance. */
function sync(dir, opts = {}) {
  const prev = running.get(dir) || Promise.resolve();
  const next = prev.catch(() => {}).then(() => doSync(dir, opts));
  running.set(dir, next);
  next.finally(() => running.get(dir) === next && running.delete(dir)).catch(() => {});
  return next;
}

/* ---------------------------------------------------------------- auto-sync */

const watchers = new Map(); // dir -> { fsw: FSWatcher[], timer }

function relevant(name) {
  if (!name) return true;
  const base = path.basename(String(name));
  // Script modifié, ou fichier/dossier sans extension (création, renommage, suppression de dossier).
  return aicontext.SCRIPT_EXT.test(base) || !/\.[^.]+$/.test(base);
}

function watch(dir, onEvent = () => {}) {
  unwatch(dir);
  const w = { fsw: [], timer: null };
  watchers.set(dir, w);
  const trigger = (restart) => {
    clearTimeout(w.timer);
    w.timer = setTimeout(async () => {
      if (restart) return watch(dir, onEvent); // montages Rojo changés : on resurveille les bons dossiers
      try {
        const studio = Date.now() - (lastStudio.get(dir) || 0) > STUDIO_EVERY_MS;
        const r = await sync(dir, { studio });
        if (r.written.length || r.errors.length) onEvent({ type: "synced", project: dir, auto: true, ...r });
      } catch (err) {
        onEvent({ type: "error", project: dir, error: err.message });
      }
    }, DEBOUNCE_MS);
  };
  const add = (target, opts, filter) => {
    try {
      const fsw = fs.watch(target, opts, (_ev, name) => filter(name) && trigger(false));
      fsw.on("error", () => {});
      w.fsw.push(fsw);
    } catch {}
  };
  for (const t of aicontext.watchTargets(dir)) if (fs.existsSync(t)) add(t, { recursive: fs.statSync(t).isDirectory() }, relevant);
  // Racine : default.project.json (montages) et package.json (Trove/Janitor installé ?).
  try {
    const fsw = fs.watch(dir, {}, (_ev, name) => {
      if (name === "default.project.json") trigger(true);
      else if (name === "package.json" || name === "wally.toml") trigger(false);
    });
    fsw.on("error", () => {});
    w.fsw.push(fsw);
  } catch {}
  trigger(false); // premier passage : la carte est à jour dès l'ouverture
  return true;
}

function unwatch(dir) {
  const w = watchers.get(dir);
  if (!w) return;
  clearTimeout(w.timer);
  w.fsw.forEach((f) => f.close());
  watchers.delete(dir);
}

function unwatchAll() {
  for (const dir of [...watchers.keys()]) unwatch(dir);
}

function watching(dir) {
  return watchers.has(dir);
}

module.exports = { sync, watch, unwatch, unwatchAll, watching };
