const fs = require("fs");
const path = require("path");
const { spawnTool, killTree, which } = require("./util");

/**
 * Synchronisation code → Studio :
 *   rbxtsc -w   (TypeScript → Luau, ne publie que ce qui compile)
 *   rojo serve  (out/ → Roblox Studio via le plugin Rojo)
 */
const sessions = new Map(); // projectPath -> session

function ensureDirs(dir) {
  for (const sub of ["out/server", "out/shared", "out/client", "include"]) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
}

function status(dir) {
  const s = sessions.get(dir);
  if (!s) return { running: false, compile: "idle", rojo: "stopped", errors: [], port: null };
  return { running: true, compile: s.compile, rojo: s.rojo, rojoError: s.rojoError, errors: s.errors, port: s.port, lastCompile: s.lastCompile };
}

function start(dir, emit) {
  if (sessions.has(dir)) return status(dir);
  if (!fs.existsSync(path.join(dir, "node_modules", "roblox-ts"))) {
    throw new Error("Dépendances manquantes : clique d'abord sur « Installer les dépendances ».");
  }
  const rojoBin = which("rojo");
  if (!rojoBin) throw new Error("Rojo n'est pas installé : va dans l'onglet Préparation.");
  ensureDirs(dir);

  const s = { compile: "compiling", rojo: "starting", errors: [], port: null, lastCompile: null, procs: [], pendingErrors: [], rojoError: null, rojoLines: [] };
  sessions.set(dir, s);
  const push = (source, line) => emit({ type: "log", project: dir, source, line });
  const update = () => emit({ type: "status", project: dir, status: status(dir) });

  const compiler = spawnTool("npx", ["rbxtsc", "-w"], { cwd: dir });
  const onCompilerLine = (line) => {
    const clean = line.replace(/\x1b\[[0-9;]*m/g, "");
    push("compiler", clean);
    if (/error TS\d+|error:/i.test(clean)) s.pendingErrors.push(clean.trim());
    const found = clean.match(/Found (\d+) errors?/i);
    if (found) {
      const n = Number(found[1]);
      s.compile = n === 0 ? "ok" : "error";
      s.errors = n === 0 ? [] : s.pendingErrors.slice(-20);
      s.pendingErrors = [];
      s.lastCompile = new Date().toISOString();
      update();
      emit({ type: "compiled", project: dir, ok: n === 0, errors: s.errors });
    } else if (/File change detected|Starting compilation|Starting incremental compilation/i.test(clean)) {
      s.compile = "compiling";
      update();
    }
  };
  wireLines(compiler, onCompilerLine);
  compiler.on("close", (code) => {
    push("compiler", `[compilateur arrêté, code ${code}]`);
    stop(dir, emit);
  });

  // Port propre à chaque jeu : Studio (Auto Reconnect) ne se reconnecte jamais au mauvais jeu.
  const rojo = spawnTool(rojoBin, ["serve", "default.project.json", "--port", String(require("./studiolink").portFor(dir))], { cwd: dir });
  wireLines(rojo, (raw) => {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, "");
    push("rojo", line);
    s.rojoLines = [...s.rojoLines.slice(-15), line];
    const port = line.match(/Port:\s*(\d+)/i);
    if (port) {
      s.port = Number(port[1]);
      s.rojo = "listening";
      update();
    }
    if (/error/i.test(line) && s.rojo !== "listening") {
      s.rojo = "error";
      update();
    }
  });
  rojo.on("close", (code) => {
    push("rojo", `[Rojo arrêté, code ${code}]`);
    if (sessions.has(dir)) {
      s.rojo = code === 0 ? "stopped" : "error";
      if (code !== 0) {
        // Rojo met la cause sur les lignes qui suivent « [ERROR rojo] » (ex. « Caused by: ... »).
        const i = s.rojoLines.findIndex((l) => /ERROR/.test(l));
        s.rojoError = (i >= 0 ? s.rojoLines.slice(i) : s.rojoLines.slice(-4)).map((l) => l.trim()).filter(Boolean).join("\n").slice(0, 800);
      }
      update();
      if (code !== 0) emit({ type: "rojo-error", project: dir, error: s.rojoError || `Rojo s'est arrêté (code ${code}).` });
    }
  });

  s.procs.push(compiler, rojo);
  update();
  return status(dir);
}

function wireLines(child, onLine) {
  let buffer = "";
  const handle = (buf) => {
    buffer += buf.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    lines.filter((l) => l.trim()).forEach(onLine);
  };
  child.stdout.on("data", handle);
  child.stderr.on("data", handle);
}

function stop(dir, emit) {
  const s = sessions.get(dir);
  if (!s) return status(dir);
  sessions.delete(dir);
  s.procs.forEach(killTree);
  emit && emit({ type: "status", project: dir, status: status(dir) });
  return status(dir);
}

function stopAll() {
  for (const dir of [...sessions.keys()]) stop(dir);
}

module.exports = { start, stop, stopAll, status };
