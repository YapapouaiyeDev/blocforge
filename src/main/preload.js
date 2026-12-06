const { contextBridge, ipcRenderer } = require("electron");

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

function on(channel, cb) {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("bf", {
  platform: process.platform,
  app: { info: () => call("app:info") },
  stats: { track: (name) => call("stats:track", name) },
  update: { status: () => call("update:status"), check: () => call("update:check"), install: () => call("update:install") },
  clipboard: { read: () => call("clipboard:read"), write: (t) => call("clipboard:write", t) },
  settings: {
    get: () => call("settings:get"),
    set: (patch) => call("settings:set", patch),
    pickWorkspace: () => call("settings:pickWorkspace"),
  },
  doctor: { check: () => call("doctor:check") },
  projects: {
    list: () => call("projects:list"),
    create: (name, slug) => call("projects:create", name, slug),
    slug: (name) => call("projects:slug", name),
    open: (p) => call("projects:open", p),
    update: (p, patch) => call("projects:update", p, patch),
    reveal: (p, sub) => call("projects:reveal", p, sub),
    openInEditor: (p) => call("projects:openInEditor", p),
    openFile: (p, rel) => call("projects:openFile", p, rel),
    repair: (p) => call("projects:repair", p),
    installDeps: (p) => call("projects:installDeps", p),
  },
  tools: {
    installRojo: () => call("tools:installRojo"),
    installRojoPlugin: () => call("tools:installRojoPlugin"),
    openUrl: (url) => call("tools:openUrl", url),
  },
  sync: {
    start: (p) => call("sync:start", p),
    stop: (p) => call("sync:stop", p),
    status: (p) => call("sync:status", p),
    link: () => call("studio:link"),
    plugins: () => call("studio:plugins"),
  },
  term: {
    available: () => call("term:available"),
    create: (p, opts) => call("term:create", p, opts),
    buffer: (id) => call("term:buffer", id),
    pause: (id) => call("term:pause", id),
    resume: (id) => call("term:resume", id),
    restart: (id) => call("term:restart", id),
    close: (id) => call("term:close", id),
    replace: (id, type) => call("term:replace", id, type),
    set: (id, props) => call("term:set", id, props),
    reorder: (p, ids) => call("term:reorder", p, ids),
    pauseProject: (p) => call("term:pauseProject", p),
    resumeProject: (p) => call("term:resumeProject", p),
    addSession: (p, name) => call("term:addSession", p, name),
    renameSession: (p, id, name) => call("term:renameSession", p, id, name),
    closeSession: (p, id) => call("term:closeSession", p, id),
    write: (id, data) => ipcRenderer.send("term:write", id, data),
    resize: (id, cols, rows) => ipcRenderer.send("term:resize", id, cols, rows),
  },
  versions: {
    list: (p) => call("versions:list", p),
    snapshot: (p, msg) => call("versions:snapshot", p, msg),
    restore: (p, hash) => call("versions:restore", p, hash),
    diff: (p, hash) => call("versions:diff", p, hash),
    release: (p, name) => call("versions:release", p, name),
    present: (p) => call("versions:present", p),
  },
  map: { analyze: (p) => call("map:analyze", p), tree: (p) => call("map:tree", p) },
  aiContext: { sync: (p) => call("aicontext:sync", p), status: (p) => call("aicontext:status", p) },
  notes: {
    list: (p) => call("notes:list", p),
    read: (p, f) => call("notes:read", p, f),
    write: (p, f, t) => call("notes:write", p, f, t),
    create: (p, title) => call("notes:create", p, title),
    remove: (p, f) => call("notes:remove", p, f),
  },
  assets: {
    list: (p) => call("assets:list", p),
    import: (p) => call("assets:import", p),
    toLibrary: (p, rel) => call("assets:toLibrary", p, rel),
  },
  fx: {
    catalog: (p) => call("fx:catalog", p),
    sync: (p) => call("fx:sync", p),
  },
  library: {
    list: () => call("library:list"),
    import: (category) => call("library:import", category),
    toProject: (p, rel) => call("library:toProject", p, rel),
    reveal: () => call("library:reveal"),
  },
  on: {
    term: (cb) => on("term", cb),
    sync: (cb) => on("sync", cb),
    studioLink: (cb) => on("studio-link", cb),
    task: (cb) => on("task", cb),
    versions: (cb) => on("versions", cb),
    focusPane: (cb) => on("focus-pane", cb),
    update: (cb) => on("update", cb),
    aiContext: (cb) => on("aicontext", cb),
  },
});
