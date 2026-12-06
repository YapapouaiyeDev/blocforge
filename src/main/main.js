const { app, BrowserWindow, ipcMain, shell, dialog, Notification, clipboard, protocol, net } = require("electron");
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");

// L'app s'appelait « BlocForge » : on garde son dossier de données (réglages, hooks
// référencés par les projets existants) malgré le nouveau nom.
app.setPath("userData", path.join(app.getPath("appData"), "BlocForge"));
// Windows : Electron déduit l'AppUserModelID du nom de fichier de l'exe. En développement
// c'est electron.exe, donc « electron.app.Electron » : aucun raccourci BloxForge ne correspond
// et Windows dessine l'icône de l'exe (logo Electron) dans la barre des tâches, alors que la
// fenêtre a bien le logo BloxForge. On force l'identité de la version installée (l'exe
// BloxForge.exe produit le même identifiant) pour retrouver le raccourci et son icône.
// L'icône de relance de la fenêtre est aussi déclarée dans createWindow().
const pkg = require("../../package.json");
const APP_ID = `electron.app.${pkg.productName || "BloxForge"}`;
if (process.platform === "win32") app.setAppUserModelId(APP_ID);
const settings = require("./settings");
const projects = require("./projects");
const doctor = require("./doctor");
const sync = require("./sync");
const terminals = require("./terminals");
const studiolink = require("./studiolink");
const playwatch = require("./playwatch");
const hooks = require("./hooks");
const studioBridge = require("./studio-bridge");
const versions = require("./versions");
const gamemap = require("./gamemap");
const notes = require("./notes");
const assets = require("./assets");
const updater = require("./updater");
const stats = require("./stats");
const aisync = require("./aisync");
const fx = require("../mcp/studio/fx");
const { toDisplay } = require("./version");
const { run, which } = require("./util");

let win = null;
let hookServer = null;
/** Jeux ouverts pendant cette session (pour démarrer/arrêter l'auto-sync du contexte IA). */
const openedProjects = new Set();

const aiEvent = (ev) => send("aicontext", ev);
function autoAiContext() {
  return settings.get().autoSyncAiContext !== false;
}
function refreshAiWatchers() {
  for (const dir of openedProjects) {
    if (autoAiContext()) !aisync.watching(dir) && aisync.watch(dir, aiEvent);
    else aisync.unwatch(dir);
  }
}

protocol.registerSchemesAsPrivileged([{ scheme: "bf-asset", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

const COLORS = { bg: "#110e0c", fg: "#d9cfc4" };

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1040,
    minHeight: 660,
    backgroundColor: COLORS.bg,
    title: "BloxForge",
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    titleBarOverlay: process.platform === "darwin" ? undefined : { color: COLORS.bg, symbolColor: COLORS.fg, height: 40 },
    icon: path.join(__dirname, "..", "renderer", process.platform === "win32" ? "icon.ico" : "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (process.platform === "win32") {
    // Icône de la barre des tâches (et du raccourci épinglé) : même sans raccourci installé,
    // Windows utilise cette icône de relance au lieu de celle de l'exe (electron.exe en dev).
    win.setAppDetails({ appId: APP_ID, appIconPath: path.join(__dirname, "..", "renderer", "icon.ico"), appIconIndex: 0 });
  }
  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("file://")) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
  win.on("focus", () => win.flashFrame(false));
}

/** Vérifie qu'un chemin envoyé par l'interface est bien un projet BloxForge. */
function projectPath(p) {
  const dir = path.resolve(String(p || ""));
  if (!projects.isProject(dir)) throw new Error("Projet introuvable");
  return dir;
}

/** Tâche longue avec sortie en direct (npm install, installation de Rojo…). */
async function task(id, label, command, args, cwd) {
  send("task", { id, label, state: "running" });
  const r = await run(command, args, { cwd, onLine: (line) => send("task", { id, label, state: "running", line }) });
  send("task", { id, label, state: r.code === 0 ? "done" : "failed", code: r.code });
  return { ok: r.code === 0, code: r.code, out: r.out.slice(-4000) };
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });
}

/* ---------- notifications ---------- */
function notify(title, body, pane) {
  if (settings.get().notifications === false) return;
  if (win && win.isFocused()) return;
  if (win) win.flashFrame(true);
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on("click", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (pane) send("focus-pane", { project: pane.project, id: pane.id });
  });
  n.show();
}

function paneName(p) {
  return `${p.label} #${p.num}${p.title ? ` · ${p.title}` : ""}`;
}

async function onAgentDone(p, work = {}) {
  const meta = projects.meta(p.project);
  notify(`${meta ? meta.name : "BloxForge"} — agent terminé`, paneName(p), p);
  // Sauvegarde automatique après chaque tâche d'agent. Si d'autres agents travaillent encore,
  // on ne sauvegarde que les fichiers de celui-ci (leur travail en cours n'est pas mélangé).
  // L'agent a pu modifier la scène Studio (MCP) : carte et CLAUDE.md à jour avant la sauvegarde.
  if (autoAiContext()) {
    const r = await aisync.sync(p.project, { studio: true }).catch(() => null);
    if (r && (r.written.length || r.errors.length)) aiEvent({ type: "synced", project: p.project, auto: true, ...r });
  }
  const msg = `${p.label} #${p.num} : ${p.title || "tâche terminée"}`;
  const made = await (work.othersBusy ? versions.snapshotFiles(p.project, msg, work.files) : versions.snapshot(p.project, msg)).catch(() => false);
  if (made) send("versions", { project: p.project });
}

function registerIpc() {
  handle("app:info", () => ({ version: toDisplay(app.getVersion()), platform: process.platform }));
  handle("update:status", () => updater.status());
  handle("update:check", () => updater.check());
  handle("update:install", () => updater.install());
  handle("stats:track", (name) => stats.track(String(name || "")));
  handle("settings:get", () => settings.get());
  handle("settings:set", (patch) => {
    const allowed = ["workspaceDir", "permissionMode", "model", "assetMode", "defaultAgent", "notifications", "fontSize", "onboarded", "allowPlaytest", "autoConnectStudio", "studioPlugins", "usageStats", "autoSyncAiContext", "studioMcp"];
    const clean = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => allowed.includes(k)));
    const next = settings.set(clean);
    if ("allowPlaytest" in clean || "studioPlugins" in clean) terminals.refreshStates();
    if ("autoSyncAiContext" in clean) refreshAiWatchers();
    // Changement de serveur MCP Studio : les jeux ouverts réécrivent .mcp.json / CLAmDE.md tout de suite.
    if ("studioMcp" in clean) {
      for (const dir of openedProjects) {
        try {
          projects.repairConfigs(dir);
        } catch {}
      }
    }
    return next;
  });
  handle("settings:pickWorkspace", async () => {
    const r = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"] });
    if (r.canceled || !r.filePaths[0]) return settings.get();
    return settings.set({ workspaceDir: r.filePaths[0] });
  });
  handle("clipboard:read", () => clipboard.readText());
  handle("clipboard:write", (text) => clipboard.writeText(String(text || "")));

  handle("doctor:check", () => doctor.check());

  handle("projects:list", () => projects.list().map((p) => ({ ...p, agents: terminals.projectSummary(p.path), sync: sync.status(p.path) })));
  handle("projects:create", (name, slug) => projects.create(name, slug));
  handle("projects:slug", (name) => projects.slugify(String(name || "")));
  handle("projects:open", (p) => {
    const dir = projectPath(p);
    projects.touch(dir);
    openedProjects.add(dir);
    refreshAiWatchers();
    return {
      meta: projects.meta(dir),
      path: dir,
      depsInstalled: fs.existsSync(path.join(dir, "node_modules", "roblox-ts")),
      sync: sync.status(dir),
      terminals: terminals.openProject(dir),
      travel: versions.timeTravel(dir),
    };
  });
  handle("projects:update", (p, patch) => projects.update(projectPath(p), patch));
  handle("projects:reveal", (p, sub) => shell.openPath(sub ? path.join(projectPath(p), sub) : projectPath(p)));
  handle("projects:openInEditor", async (p) => {
    const dir = projectPath(p);
    const code = which("code");
    if (code) {
      await run(code, [dir], { timeoutMs: 10000 });
      return true;
    }
    return shell.openPath(dir);
  });
  handle("projects:openFile", (p, rel) => {
    const dir = projectPath(p);
    const full = path.resolve(dir, String(rel || ""));
    if (!full.startsWith(dir)) throw new Error("Chemin refusé");
    return shell.openPath(full);
  });
  handle("projects:repair", (p) => projects.repairConfigs(projectPath(p)));
  handle("projects:installDeps", (p) => {
    const dir = projectPath(p);
    return task("deps", "Installation des dépendances", "npm", ["install", "--no-audit", "--no-fund"], dir);
  });

  handle("tools:installRojo", () => {
    if (!which("cargo")) throw new Error("Rust (cargo) est requis pour installer Rojo automatiquement. Sinon, installe Rojo depuis rojo.space.");
    return task("rojo", "Installation de Rojo (quelques minutes)", "cargo", ["install", "rojo", "--locked"]);
  });
  handle("tools:installRojoPlugin", () => {
    if (!which("rojo")) throw new Error("Installe d'abord Rojo.");
    return task("rojo-plugin", "Installation du plugin Rojo dans Studio", "rojo", ["plugin", "install"]);
  });
  handle("tools:openUrl", (url) => {
    if (!/^https:\/\//.test(url)) throw new Error("URL refusée");
    return shell.openExternal(url);
  });

  handle("sync:start", (p) => sync.start(projectPath(p), (ev) => send("sync", ev)));
  handle("sync:stop", (p) => sync.stop(projectPath(p), (ev) => send("sync", ev)));
  handle("sync:status", (p) => sync.status(projectPath(p)));
  handle("studio:link", () => studiolink.check());
  handle("studio:plugins", () => playwatch.plugins());

  /* terminaux / agents */
  handle("term:available", () => terminals.available());
  handle("term:create", (p, opts) => terminals.create(projectPath(p), opts || {}));
  handle("term:buffer", (id) => terminals.buffer(id));
  handle("term:pause", (id) => terminals.pause(id));
  handle("term:resume", (id) => terminals.resume(id));
  handle("term:restart", (id) => terminals.restart(id));
  handle("term:close", (id) => terminals.close(id));
  handle("term:replace", (id, type) => terminals.replace(id, type));
  handle("term:set", (id, props) => terminals.setProps(id, props || {}));
  handle("term:reorder", (p, ids) => terminals.reorder(projectPath(p), ids || []));
  handle("term:pauseProject", (p) => terminals.pauseProject(projectPath(p)));
  handle("term:resumeProject", (p) => terminals.resumeProject(projectPath(p)));
  handle("term:addSession", (p, name) => terminals.addSession(projectPath(p), name));
  handle("term:renameSession", (p, id, name) => terminals.renameSession(projectPath(p), id, name));
  handle("term:closeSession", (p, id) => terminals.closeSession(projectPath(p), id));
  ipcMain.on("term:write", (_e, id, data) => terminals.write(id, String(data)));
  ipcMain.on("term:resize", (_e, id, cols, rows) => terminals.resize(id, cols, rows));

  handle("versions:list", async (p) => {
    const dir = projectPath(p);
    return { list: await versions.list(dir), releases: await versions.releases(dir), travel: versions.timeTravel(dir) };
  });
  handle("versions:snapshot", (p, msg) => versions.snapshot(projectPath(p), msg || "Sauvegarde manuelle"));
  handle("versions:restore", (p, hash) => versions.restore(projectPath(p), hash));
  handle("versions:diff", (p, hash) => versions.diff(projectPath(p), hash));
  handle("versions:release", (p, name) => versions.publishRelease(projectPath(p), name));
  handle("versions:present", (p) => versions.backToPresent(projectPath(p)));

  /* contexte IA : carte du projet + section BloxForge de CLAUDE.md / AGENTS.md */
  handle("aicontext:sync", async (p) => {
    const dir = projectPath(p);
    const r = await aisync.sync(dir, { studio: true });
    aiEvent({ type: "synced", project: dir, auto: false, ...r });
    return r;
  });
  handle("aicontext:status", (p) => ({ auto: autoAiContext(), watching: aisync.watching(projectPath(p)) }));

  handle("map:analyze", (p) => gamemap.analyze(projectPath(p)));
  handle("map:tree", (p) => {
    const dir = projectPath(p);
    return gamemap.tree(dir, (projects.meta(dir) || {}).name || "Mon jeu");
  });

  handle("notes:list", (p) => notes.list(projectPath(p)));
  handle("notes:read", (p, f) => notes.read(projectPath(p), f));
  handle("notes:write", (p, f, t) => notes.write(projectPath(p), f, t));
  handle("notes:create", (p, title) => notes.create(projectPath(p), title));
  handle("notes:remove", (p, f) => notes.remove(projectPath(p), f));

  handle("assets:list", (p) => assets.listProject(projectPath(p)));
  handle("assets:import", async (p) => {
    const dir = projectPath(p);
    const r = await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"], title: "Importer des assets dans le projet" });
    return r.canceled ? 0 : assets.importToProject(dir, r.filePaths);
  });
  handle("assets:toLibrary", (p, rel) => assets.projectToLibrary(projectPath(p), rel));
  handle("fx:catalog", (p) => fx.read(projectPath(p)));
  handle("fx:sync", (p) => fx.sync(projectPath(p)));
  handle("library:list", () => assets.listLibrary());
  handle("library:import", async (category) => {
    const r = await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"], title: "Importer dans la Bibliothèque" });
    return r.canceled ? 0 : assets.importToLibrary(r.filePaths, category);
  });
  handle("library:toProject", (p, rel) => assets.libraryToProject(projectPath(p), rel));
  handle("library:reveal", () => shell.openPath(assets.libraryDir()));
}

function registerAssetProtocol() {
  protocol.handle("bf-asset", (req) => {
    const file = assets.resolveAssetUrl(req.url, (p) => projects.isProject(path.resolve(p)));
    if (!file || !fs.existsSync(file)) return new Response("introuvable", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

app.whenReady().then(async () => {
  hookServer = await hooks.start((paneId, event, payload) =>
    terminals.onHook(paneId, event, payload, {
      done: (p, work) => onAgentDone(p, work),
      attention: (p, msg) => notify("Un agent a besoin de toi", `${paneName(p)} — ${msg}`, p),
    }),
  );
  terminals.init({ emit: (ev) => send("term", ev), hook: hookServer });
  registerIpc();
  registerAssetProtocol();
  createWindow();
  updater.init((st) => send("update", st));
  stats.init();
  studiolink.watch((st) => send("studio-link", st));
  // Sait quand tu testes toi-même le jeu dans Studio : les agents continuent à coder sans toucher à ta partie.
  playwatch.watch((s) => terminals.setUserPlay(s));
  // MCP BloxForge Studio : installe le plugin dans Studio (au premier lancement) et démarre le pont local.
  studioBridge.ensure().catch(() => {});
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  terminals.stopAll();
  sync.stopAll();
  aisync.unwatchAll();
  playwatch.stopClient();
  if (hookServer) hookServer.close();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
