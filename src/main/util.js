const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const isWin = process.platform === "win32";

/** Dossiers où les outils sont souvent installés mais absents du PATH d'une app GUI. */
function extraBinDirs() {
  const home = os.homedir();
  const dirs = [
    path.join(home, ".local", "bin"),
    path.join(home, ".cargo", "bin"),
    path.join(home, ".rokit", "bin"),
    path.join(home, ".aftman", "bin"),
    path.join(home, ".foreman", "bin"),
    path.join(home, ".opencode", "bin"),
  ];
  if (isWin) {
    if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, "npm"));
    if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, "Programs", "nodejs"), path.join(process.env.LOCALAPPDATA, "agy", "bin"));
    dirs.push("C:\\Program Files\\nodejs", "C:\\Program Files\\Git\\cmd");
  } else {
    dirs.push("/opt/homebrew/bin", "/usr/local/bin");
  }
  return dirs;
}

/** Environnement enrichi (PATH complet) passé à tous les processus enfants. */
function childEnv(extra = {}) {
  const sep = isWin ? ";" : ":";
  const current = (process.env.PATH || process.env.Path || "").split(sep);
  const merged = [...new Set([...current, ...extraBinDirs()])].filter(Boolean).join(sep);
  const env = { ...process.env, ...extra };
  delete env.Path;
  env.PATH = merged;
  // Évite que les CLIs croient tourner dans un terminal interactif.
  env.FORCE_COLOR = "0";
  env.NO_COLOR = "1";
  return env;
}

/** Trouve un exécutable (PATH + dossiers usuels). Retourne le chemin complet ou null. */
function which(name) {
  const sep = isWin ? ";" : ":";
  const dirs = childEnv().PATH.split(sep);
  const exts = isWin ? [".exe", ".cmd", ".bat", ".ps1", ""] : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, name + ext);
      try {
        if (fs.statSync(full).isFile()) return full;
      } catch {}
    }
  }
  return null;
}

function quoteWin(arg) {
  if (arg === "") return '""';
  if (!/[\s"&|<>^()%!]/.test(arg)) return arg;
  return '"' + arg.replace(/"/g, '""') + '"';
}

/**
 * Lance une commande. Sur Windows, les .cmd/.bat (npm, npx…) passent par cmd.exe.
 * Retourne le ChildProcess.
 */
function spawnTool(command, args, opts = {}) {
  const resolved = path.isAbsolute(command) ? command : which(command) || command;
  const env = childEnv(opts.env);
  const base = { cwd: opts.cwd, env, windowsHide: true, stdio: opts.stdio || ["pipe", "pipe", "pipe"] };
  if (isWin && /\.(cmd|bat)$/i.test(resolved)) {
    const line = [quoteWin(resolved), ...args.map(quoteWin)].join(" ");
    return spawn("cmd.exe", ["/d", "/s", "/c", `"${line}"`], { ...base, windowsVerbatimArguments: true });
  }
  return spawn(resolved, args, base);
}

/** Exécute et collecte la sortie. onLine reçoit chaque ligne (stdout+stderr). */
function run(command, args, opts = {}) {
  return new Promise((resolve) => {
    let out = "";
    let child;
    try {
      child = spawnTool(command, args, opts);
    } catch (err) {
      resolve({ code: -1, out: String(err) });
      return;
    }
    const onData = (buf) => {
      const text = buf.toString();
      out += text;
      if (opts.onLine) text.split(/\r?\n/).filter(Boolean).forEach(opts.onLine);
    };
    child.stdout && child.stdout.on("data", onData);
    child.stderr && child.stderr.on("data", onData);
    child.on("error", (err) => resolve({ code: -1, out: out + String(err) }));
    child.on("close", (code) => resolve({ code, out }));
    if (opts.timeoutMs) setTimeout(() => killTree(child), opts.timeoutMs);
  });
}

/** Tue un processus et ses enfants. */
function killTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (isWin) {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
}

/** Ouvre une commande interactive dans un nouveau terminal système. */
function openTerminal(cwd, commandLine, title = "BloxForge") {
  if (isWin) {
    const wt = which("wt");
    if (wt) {
      const args = ["-w", "new", "--title", title, "-d", cwd, "cmd", "/k", commandLine];
      spawn(wt, args, { detached: true, stdio: "ignore", env: childEnv() }).unref();
      return;
    }
    spawn("cmd.exe", ["/c", "start", `"${title}"`, "/D", `"${cwd}"`, "cmd", "/k", commandLine], {
      detached: true,
      stdio: "ignore",
      windowsVerbatimArguments: true,
      env: childEnv(),
    }).unref();
    return;
  }
  if (process.platform === "darwin") {
    const script = `tell application "Terminal" to do script "cd ${JSON.stringify(cwd).slice(1, -1)} && ${commandLine.replace(/"/g, '\\"')}"`;
    spawn("osascript", ["-e", script, "-e", 'tell application "Terminal" to activate'], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  spawn("x-terminal-emulator", ["-e", `bash -lc 'cd "${cwd}" && ${commandLine}; exec bash'`], { detached: true, stdio: "ignore" }).unref();
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}

module.exports = { isWin, which, spawnTool, run, killTree, openTerminal, childEnv, readJson, writeJson };
