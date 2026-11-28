const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const pty = require("node-pty");
const settings = require("./settings");
const coord = require("./coord");
const { which, childEnv, readJson, writeJson, isWin } = require("./util");

/**
 * Agents = vrais terminaux (node-pty) dans lesquels tournent les CLIs officielles
 * (Claude Code, Antigravity, Codex, OpenCode…). Chaque projet a des « sessions »
 * (onglets) contenant des panneaux. Les sessions Claude Code sont reprises après
 * une pause ou un redémarrage de l'app (--resume).
 */

const AGENT_TYPES = {
  claude: { label: "Claude Code", cmd: "claude", color: "#e8773a", resumable: true },
  antigravity: { label: "Antigravity", cmd: "agy", color: "#5b8def" },
  codex: { label: "Codex", cmd: "codex", color: "#9aa4ff" },
  opencode: { label: "OpenCode", cmd: "opencode", color: "#c9c9c9" },
  grok: { label: "Grok CLI", cmd: "grok", color: "#d8d8d8" },
  qwen: { label: "Qwen Code", cmd: "qwen", color: "#b48cff" },
  shell: { label: "Terminal", cmd: isWin ? "powershell" : process.env.SHELL || "bash", color: "#8f8a84" },
};

const MAX_BUFFER = 600_000; // caractères gardés par panneau pour réafficher l'historique

let emit = () => {};
let hookInfo = { port: 0, token: "", settingsFile: "" };
const panes = new Map(); // id -> pane
const projectState = new Map(); // projectDir -> { sessions: [{id,name}], order: [paneId] }

function init(opts) {
  emit = opts.emit;
  hookInfo = opts.hook;
  coord.init({
    paneInfo: (id) => (panes.has(id) ? info(panes.get(id)) : null),
    // L'état du playtest a changé : tous les panneaux du jeu sont mis à jour (contour bleu, file d'attente).
    onChange: (project) => {
      const st = projectState.get(project);
      if (st) st.order.forEach((id) => panes.has(id) && update(panes.get(id)));
    },
    onFreed: (project, paneId) => playtestTurn(paneId),
  });
}

function available() {
  return Object.entries(AGENT_TYPES).map(([id, t]) => ({ id, label: t.label, color: t.color, installed: id === "shell" || !!which(t.cmd) }));
}

/* ---------- persistance ---------- */
function stateFile(dir) {
  return path.join(dir, ".blocforge", "sessions.json");
}

function loadProject(dir) {
  if (projectState.has(dir)) return projectState.get(dir);
  const saved = readJson(stateFile(dir), {});
  const st = {
    sessions: Array.isArray(saved.sessions) && saved.sessions.length ? saved.sessions : [{ id: "s1", name: "Session 1" }],
    order: [],
  };
  projectState.set(dir, st);
  for (const p of Array.isArray(saved.panes) ? saved.panes : []) {
    if (!AGENT_TYPES[p.type]) continue;
    const pane = makePane(dir, p);
    pane.status = "paused";
    st.order.push(pane.id);
  }
  return st;
}

function persist(dir) {
  const st = projectState.get(dir);
  if (!st) return;
  const list = st.order.map((id) => panes.get(id)).filter(Boolean);
  writeJson(stateFile(dir), {
    sessions: st.sessions,
    panes: list.map((p) => ({
      id: p.id,
      type: p.type,
      num: p.num,
      title: p.title,
      session: p.session,
      sessionId: p.sessionId,
      hasTurns: p.hasTurns,
      createdAt: p.createdAt,
      lastDoneAt: p.lastDoneAt,
      fontSize: p.fontSize,
    })),
  });
}

/* ---------- panneaux ---------- */
function makePane(dir, data) {
  const pane = {
    id: data.id || crypto.randomUUID(),
    project: dir,
    type: data.type,
    num: data.num || 1,
    title: data.title || "",
    session: data.session || "s1",
    sessionId: data.sessionId || (AGENT_TYPES[data.type].resumable ? crypto.randomUUID() : null),
    hasTurns: !!data.hasTurns,
    createdAt: data.createdAt || new Date().toISOString(),
    lastDoneAt: data.lastDoneAt || null,
    fontSize: data.fontSize || 0,
    status: "starting", // running | paused | exited | starting
    busy: false,
    attention: null,
    proc: null,
    buffer: "",
    cols: 120,
    rows: 32,
    pending: "",
    flushTimer: null,
  };
  panes.set(pane.id, pane);
  return pane;
}

function info(p) {
  return {
    id: p.id,
    project: p.project,
    type: p.type,
    label: AGENT_TYPES[p.type].label,
    color: AGENT_TYPES[p.type].color,
    num: p.num,
    title: p.title,
    session: p.session,
    status: p.status,
    busy: p.busy,
    attention: p.attention,
    createdAt: p.createdAt,
    lastDoneAt: p.lastDoneAt,
    fontSize: p.fontSize,
    resumable: !!AGENT_TYPES[p.type].resumable,
    reserved: coord.claimsOf(p.id, p.project).filter((x) => !/playtest/.test(x)),
    playtest: coord.playtestHolder(p.project) === p.id,
    playtestQueue: coord.queuePosition(p.id, p.project),
  };
}

function update(p) {
  emit({ type: "pane", pane: info(p) });
}

function commandFor(p, initialPrompt) {
  const t = AGENT_TYPES[p.type];
  const s = settings.get();
  const args = [];
  if (p.type === "claude") {
    // --add-dir est variadique : il doit venir avant les options à valeur unique et le prompt.
    const lib = libraryDir();
    if (lib) args.push("--add-dir", lib);
    if (p.hasTurns) args.push("--resume", p.sessionId);
    else args.push("--session-id", p.sessionId);
    if (s.permissionMode && s.permissionMode !== "default") args.push("--permission-mode", s.permissionMode);
    if (s.model) args.push("--model", s.model);
    if (hookInfo.settingsFile) args.push("--settings", hookInfo.settingsFile);
    if (initialPrompt && !p.hasTurns) args.push("--", initialPrompt);
  } else if (p.type === "antigravity") {
    // Antigravity CLI (Google). Ses hooks (.agents/hooks.json) passent par BlocForge : vrais blocages.
    ensureAgyHooks(p.project);
    const lib = libraryDir();
    if (lib) args.push("--add-dir", lib);
    if (s.permissionMode === "bypassPermissions") args.push("--dangerously-skip-permissions");
    else if (s.permissionMode === "acceptEdits") args.push("--mode", "accept-edits");
    if (initialPrompt) args.push("-i", initialPrompt);
  } else if (p.type === "codex" && initialPrompt) {
    args.push(initialPrompt);
  } else if (p.type === "opencode") {
    // --prompt est envoyé automatiquement au démarrage de l'interface.
    if (s.permissionMode === "bypassPermissions") args.push("--auto");
    if (initialPrompt) args.push("--prompt", initialPrompt);
  } else if (p.type === "qwen" && initialPrompt) {
    args.push("-i", initialPrompt);
  } else if (p.type === "shell" && isWin) {
    args.push("-NoLogo");
  }
  let file = which(t.cmd) || t.cmd;
  let finalArgs = args;
  if (isWin && /\.(cmd|bat)$/i.test(file)) {
    // cmd.exe interprète « " » et « % » même entre guillemets : on les neutralise dans le prompt.
    const safeArg = (a) => (a === initialPrompt ? a.replace(/"/g, "'").replace(/%/g, " pour cent") : a);
    finalArgs = ["/d", "/c", file, ...args.map(safeArg)];
    file = process.env.ComSpec || "cmd.exe";
  }
  return { file, args: finalArgs };
}

/**
 * Hooks d'Antigravity pour ce jeu : la clé « blocforge » de .agents/hooks.json (les autres hooks
 * éventuels de l'utilisateur sont gardés). Hors de BlocForge, le script ne fait rien.
 */
function ensureAgyHooks(project) {
  if (!hookInfo.agyHook) return;
  try {
    const file = path.join(project, ".agents", "hooks.json");
    const cur = readJson(file, {});
    const cmd = { type: "command", command: `node "${hookInfo.agyHook}"`, timeout: 10 };
    const tools = "call_mcp_tool|write_to_file|replace_file_content|multi_replace_file_content|edit_file|create_file";
    const want = {
      PreInvocation: [cmd],
      PreToolUse: [{ matcher: tools, hooks: [cmd] }],
      PostToolUse: [{ matcher: tools, hooks: [cmd] }],
      Stop: [cmd],
    };
    if (JSON.stringify(cur.blocforge) === JSON.stringify(want)) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeJson(file, { ...cur, blocforge: want });
  } catch {}
}

function libraryDir() {
  const dir = path.join(settings.get().workspaceDir, "_Bibliotheque");
  return fs.existsSync(dir) ? dir : null;
}

function spawnPane(p, initialPrompt) {
  const t = AGENT_TYPES[p.type];
  if (p.type !== "shell" && !which(t.cmd)) {
    p.status = "exited";
    p.buffer += `\r\n\x1b[33m${t.label} n'est pas installé sur ce PC.\x1b[0m\r\nOuvre l'onglet Préparation pour l'installer.\r\n`;
    update(p);
    return;
  }
  const { file, args } = commandFor(p, initialPrompt);
  const env = childEnv({
    BLOCFORGE_PANE: p.id,
    BLOCFORGE_HOOK_PORT: String(hookInfo.port || ""),
    BLOCFORGE_HOOK_TOKEN: hookInfo.token || "",
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
  });
  delete env.NO_COLOR;
  delete env.FORCE_COLOR;
  // Si BlocForge a été lancé depuis une session Claude Code, ses variables ne doivent pas fuiter :
  // elles transformeraient l'agent en « sous-session » (pas d'historique, pas de titre de terminal…).
  if (env.CLAUDECODE || env.CLAUDE_CODE_SESSION_ID) {
    for (const k of Object.keys(env)) if (/^(CLAUDE|CLAUDECODE$)/.test(k)) delete env[k];
    delete env.ANTHROPIC_BASE_URL;
  }
  let proc;
  try {
    proc = pty.spawn(file, args, { name: "xterm-256color", cols: p.cols, rows: p.rows, cwd: p.project, env, useConpty: true });
  } catch (err) {
    p.status = "exited";
    p.buffer += `\r\n\x1b[31mImpossible de lancer ${t.label} : ${err.message}\x1b[0m\r\n`;
    update(p);
    return;
  }
  p.proc = proc;
  p.status = "running";
  p.attention = null;
  proc.onData((data) => onData(p, data));
  if (initialPrompt && TYPED_PROMPT.has(p.type)) typeWhenReady(p, proc, initialPrompt);
  proc.onExit(({ exitCode }) => {
    if (p.proc !== proc) return;
    p.proc = null;
    p.busy = false;
    coord.release(p.id, p.project);
    if (p.status !== "paused") {
      p.status = "exited";
      pushData(p, `\r\n\x1b[90m[${t.label} s'est arrêté (code ${exitCode})]\x1b[0m\r\n`);
    }
    update(p);
    persist(p.project);
  });
  update(p);
}

/** Agents sans option de prompt au lancement : on tape le prompt une fois leur interface affichée. */
const TYPED_PROMPT = new Set(["grok"]);

function typeWhenReady(p, proc, text) {
  const started = Date.now();
  let last = Date.now();
  let seen = false;
  const sub = proc.onData(() => ((seen = true), (last = Date.now())));
  const timer = setInterval(() => {
    if (p.proc !== proc) return stop();
    const quiet = Date.now() - last > 1500;
    if ((seen && quiet) || Date.now() - started > 20000) {
      stop();
      proc.write(text);
      setTimeout(() => p.proc === proc && proc.write("\r"), 400);
    }
  }, 300);
  function stop() {
    clearInterval(timer);
    sub.dispose();
  }
}

const OSC_TITLE =/\x1b\][02];([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
const GENERIC_TITLE = /^((windows )?powershell.*|claude( code)?|codex|antigravity|agy|opencode|cmd|node|administrator.*|.*\\.*|.*\.(exe|cmd|bat))$/i;

function onData(p, data) {
  // Titre du terminal (Claude Code y met le sujet de la tâche en cours).
  for (const m of data.matchAll(OSC_TITLE)) {
    const t = m[1].replace(/^[^\p{L}\p{N}]+/u, "").trim();
    if (t && !GENERIC_TITLE.test(t) && t.length < 120 && t !== p.title) {
      p.title = t;
      update(p);
      persist(p.project);
    }
  }
  pushData(p, data);
}

function pushData(p, data) {
  p.buffer += data;
  if (p.buffer.length > MAX_BUFFER) p.buffer = p.buffer.slice(-Math.floor(MAX_BUFFER * 0.8));
  p.pending += data;
  if (!p.flushTimer) {
    p.flushTimer = setTimeout(() => {
      p.flushTimer = null;
      const chunk = p.pending;
      p.pending = "";
      if (chunk) emit({ type: "data", id: p.id, data: chunk });
    }, 12);
  }
}

/* ---------- API ---------- */
/** Réécrit agents.json de chaque jeu ouvert (après un changement de réglage). */
function refreshStates() {
  for (const dir of projectState.keys()) coord.writeState(dir);
}

/** Studio passe en test ou en sort (surveillé par playwatch). */
function setUserPlay(s) {
  const before = coord.userPlaying();
  coord.setUserPlay(s);
  const now = coord.userPlaying();
  if (before !== now) {
    // Les agents en plein travail l'apprennent à leur prochaine action (hook PostToolUse).
    const msg = now ? `[BlocForge] ${coord.USER_PLAY_LINE()}` : "[BlocForge] L'utilisateur a fini de tester le jeu : tu peux de nouveau utiliser les outils de Roblox Studio.";
    for (const p of panes.values()) if (p.type === "claude" && p.status === "running" && p.busy) coord.notify(p.id, msg);
  }
  refreshStates();
  emit({ type: "user-play", playing: now, place: s && s.place });
}

function openProject(dir) {
  const st = loadProject(dir);
  coord.writeState(dir); // les agents sans hooks lisent le réglage « lancement du jeu » dans agents.json
  return { sessions: st.sessions, panes: st.order.map((id) => info(panes.get(id))).filter(Boolean) };
}

function create(dir, { type = "claude", session = "s1", prompt = "", title = "" } = {}) {
  if (!AGENT_TYPES[type]) throw new Error("Agent inconnu");
  const st = loadProject(dir);
  if (!st.sessions.some((s) => s.id === session)) session = st.sessions[0].id;
  const num = Math.max(0, ...st.order.map((id) => panes.get(id)).filter((p) => p && p.type === type).map((p) => p.num)) + 1;
  const p = makePane(dir, { type, session, num, title });
  st.order.push(p.id);
  let first = prompt ? String(prompt).replace(/[\r\n]+/g, " ").slice(0, 4000) : "";
  // Les agents sans hooks ne peuvent pas être bloqués : on leur rappelle la consigne dans le prompt.
  if (first && type !== "claude" && type !== "shell" && !coord.playtestAllowed()) first += ` (Consigne BlocForge : ${coord.PLAYTEST_OFF_SHORT})`;
  if (first && type !== "claude" && type !== "shell" && coord.userPlaying()) first += ` (En ce moment : ${coord.USER_PLAY_LINE()})`;
  // OpenCode, Codex… n'ont pas de contexte ajouté à chaque message : les plugins autorisés vont dans le prompt.
  if (first && !["claude", "antigravity", "shell"].includes(type) && coord.pluginsText()) first += ` (${coord.pluginsText().replace(/\n/g, " ")})`;
  spawnPane(p, first);
  persist(dir);
  return info(p);
}

function get(id) {
  const p = panes.get(id);
  if (!p) throw new Error("Agent introuvable");
  return p;
}

function write(id, data) {
  const p = panes.get(id);
  if (p && p.proc) p.proc.write(data);
}

function resize(id, cols, rows) {
  const p = panes.get(id);
  if (!p || !cols || !rows) return;
  p.cols = Math.max(20, Math.min(500, cols | 0));
  p.rows = Math.max(5, Math.min(200, rows | 0));
  if (p.proc) {
    try {
      p.proc.resize(p.cols, p.rows);
    } catch {}
  }
}

/** Historique déjà envoyé (sans la part en attente, qui arrivera par l'événement « data » suivant). */
function buffer(id) {
  const p = get(id);
  return p.pending ? p.buffer.slice(0, p.buffer.length - p.pending.length) : p.buffer;
}

function killProc(p) {
  coord.release(p.id, p.project);
  coord.forget(p.id, p.project);
  if (!p.proc) return;
  const proc = p.proc;
  p.proc = null;
  try {
    proc.kill();
  } catch {}
}

function pause(id) {
  const p = get(id);
  if (p.status !== "running") return info(p);
  p.status = "paused";
  p.busy = false;
  killProc(p);
  pushData(p, "\r\n\x1b[90m[En pause]\x1b[0m\r\n");
  update(p);
  persist(p.project);
  return info(p);
}

function resume(id) {
  const p = get(id);
  if (p.status === "running") return info(p);
  if (!AGENT_TYPES[p.type].resumable) pushData(p, "\x1b[2J\x1b[H");
  else pushData(p, "\r\n\x1b[90m[Reprise de la session…]\x1b[0m\r\n");
  spawnPane(p);
  persist(p.project);
  return info(p);
}

function restart(id) {
  const p = get(id);
  p.status = "paused";
  killProc(p);
  setTimeout(() => resume(id), 300);
  return info(p);
}

function close(id) {
  const p = panes.get(id);
  if (!p) return true;
  p.status = "closed";
  killProc(p);
  panes.delete(id);
  const st = projectState.get(p.project);
  if (st) st.order = st.order.filter((x) => x !== id);
  persist(p.project);
  emit({ type: "closed", id });
  return true;
}

/** Remplace un agent par un autre type d'agent, à la même place dans la grille. */
function replace(id, type) {
  const old = get(id);
  if (!AGENT_TYPES[type]) throw new Error("Agent inconnu");
  const st = loadProject(old.project);
  const num = Math.max(0, ...st.order.map((x) => panes.get(x)).filter((x) => x && x.type === type).map((x) => x.num)) + 1;
  const p = makePane(old.project, { type, session: old.session, num, fontSize: old.fontSize });
  const at = st.order.indexOf(id);
  st.order.splice(at < 0 ? st.order.length : at, 0, p.id);
  spawnPane(p);
  close(id);
  return { pane: info(p), order: st.order.slice() };
}

function setProps(id, props) {
  const p = get(id);
  if (typeof props.title === "string") p.title = props.title.slice(0, 120);
  if (typeof props.fontSize === "number") p.fontSize = Math.max(0, Math.min(28, props.fontSize));
  if (typeof props.session === "string") p.session = props.session;
  if (props.clearAttention) p.attention = null;
  update(p);
  persist(p.project);
  return info(p);
}

function reorder(dir, ids) {
  const st = loadProject(dir);
  const known = new Set(st.order);
  const next = ids.filter((id) => known.has(id));
  for (const id of st.order) if (!next.includes(id)) next.push(id);
  st.order = next;
  persist(dir);
  return true;
}

function pauseProject(dir) {
  const st = loadProject(dir);
  for (const id of st.order) {
    const p = panes.get(id);
    if (p && p.status === "running") pause(id);
  }
  return openProject(dir);
}

function resumeProject(dir) {
  const st = loadProject(dir);
  for (const id of st.order) {
    const p = panes.get(id);
    if (p && p.status !== "running") resume(id);
  }
  return openProject(dir);
}

/* ---------- sessions (onglets) ---------- */
function addSession(dir, name) {
  const st = loadProject(dir);
  const n = st.sessions.length + 1;
  const s = { id: `s${Date.now().toString(36)}`, name: name || `Session ${n}` };
  st.sessions.push(s);
  persist(dir);
  return st.sessions;
}

function renameSession(dir, id, name) {
  const st = loadProject(dir);
  const s = st.sessions.find((x) => x.id === id);
  if (s && name) s.name = String(name).slice(0, 40);
  persist(dir);
  return st.sessions;
}

function closeSession(dir, id) {
  const st = loadProject(dir);
  if (st.sessions.length <= 1) throw new Error("Il faut garder au moins une session.");
  for (const pid of [...st.order]) {
    const p = panes.get(pid);
    if (p && p.session === id) close(pid);
  }
  st.sessions = st.sessions.filter((s) => s.id !== id);
  persist(dir);
  return st.sessions;
}

/**
 * Studio est libre et c'est au tour de cet agent. S'il travaille encore, il est prévenu
 * à sa prochaine action ; s'il avait fini (il attendait Studio), on lui écrit directement.
 */
const TURN_MSG = "[BlocForge] Roblox Studio est libre et c'est ton tour : tu peux lancer ton playtest maintenant (tu as la priorité pendant 90 secondes). Arrête-le dès que tu as fini.";
function playtestTurn(paneId) {
  const p = panes.get(paneId);
  if (!p || !p.proc) return;
  emit({ type: "playtest-turn", pane: info(p) });
  if (p.busy) {
    coord.notify(paneId, TURN_MSG);
    return;
  }
  p.proc.write(TURN_MSG.replace("[BlocForge] ", "BlocForge : "));
  setTimeout(() => p.proc && p.proc.write("\r"), 300);
}

/* ---------- hooks Claude Code ---------- */
/** Retourne la réponse à renvoyer à Claude Code (ou null). */
function onHook(paneId, event, payload, handlers) {
  const p = panes.get(paneId);
  payload = payload || {};
  // Filtre Studio (studio-proxy.js) : vérifie un appel sans toucher à l'état « occupé » de l'agent.
  if (event === "Gate") {
    const reason = p ? coord.beforeTool(p.id, p.project, payload.tool_name, payload.tool_input) : coord.gateExternal(payload.tool_name, payload.tool_input);
    if (!reason) return null;
    if (p) emit({ type: "conflict", pane: info(p), reason });
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `[BlocForge] ${reason}` } };
  }
  if (event === "Released") {
    if (p) coord.afterTool(p.id, p.project, payload.tool_name, payload.tool_input);
    return null;
  }
  if (!p) return null;
  // L'identifiant réel de la conversation (celui que --resume attend) arrive avec chaque hook.
  if (typeof payload.session_id === "string" && /^[\w-]{8,}$/.test(payload.session_id)) p.sessionId = payload.session_id;
  if (event === "UserPromptSubmit") {
    p.busy = true;
    p.hasTurns = true;
    p.attention = null;
    if (!p.title && typeof payload.prompt === "string") {
      const clean = payload.prompt.replace(/\s+/g, " ").trim();
      p.title = clean.length > 56 ? clean.slice(0, 56).replace(/\s+\S*$/, "") + "…" : clean;
    }
    update(p);
    persist(p.project);
    // Ce que font les autres agents du même jeu, ajouté au message.
    const st = projectState.get(p.project);
    const others = st ? st.order.map((id) => panes.get(id)).filter(Boolean).map(info) : [];
    const ctx = coord.contextFor(p.id, p.project, others);
    return ctx ? { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: ctx } } : null;
  }
  if (event === "PreToolUse") {
    p.busy = true;
    const reason = coord.beforeTool(p.id, p.project, payload.tool_name, payload.tool_input);
    if (reason) {
      emit({ type: "conflict", pane: info(p), reason });
      return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `[BlocForge] ${reason}` } };
    }
    update(p);
    return null;
  }
  if (event === "Invoke") {
    // Antigravity (PreInvocation) : avant chaque appel du modèle. On n'ajoute le contexte que
    // s'il a changé, ou s'il y a un message en attente (ex. « c'est ton tour », « test fini »).
    const wasBusy = p.busy;
    p.busy = true;
    p.hasTurns = true;
    p.attention = null;
    if (!p.title && typeof payload.prompt === "string" && payload.prompt.trim()) {
      const clean = payload.prompt.replace(/\s+/g, " ").trim();
      p.title = clean.length > 56 ? clean.slice(0, 56).replace(/\s+\S*$/, "") + "…" : clean;
    }
    if (!wasBusy) update(p);
    const st = projectState.get(p.project);
    const others = st ? st.order.map((id) => panes.get(id)).filter(Boolean).map(info) : [];
    const ctx = coord.contextFor(p.id, p.project, others);
    const notice = coord.takeNotice(p.id);
    const parts = [];
    if (ctx && ctx !== p.lastCtx) parts.push(ctx);
    if (notice) parts.push(notice);
    p.lastCtx = ctx;
    return { context: parts.join("\n") };
  }
  if (event === "PostToolUse") {
    coord.afterTool(p.id, p.project, payload.tool_name, payload.tool_input);
    if (payload.noInject) return null; // le message attendra le prochain « Invoke »
    const notice = coord.takeNotice(p.id);
    return notice ? { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: notice } } : null;
  }
  if (event === "Stop") {
    p.busy = false;
    p.lastDoneAt = new Date().toISOString();
    const files = coord.takeTouched(p.id);
    coord.release(p.id, p.project);
    // Prévenu trop tard (message « c'est ton tour » pas encore lu) : on le relance directement.
    if (coord.takeNotice(p.id)) setTimeout(() => playtestTurn(p.id), 500);
    update(p);
    persist(p.project);
    // Les autres agents encore au travail : la sauvegarde ne doit contenir que les fichiers de celui-ci.
    const st = projectState.get(p.project);
    const othersBusy = st ? st.order.some((id) => id !== p.id && panes.get(id) && panes.get(id).busy) : false;
    handlers.done && handlers.done(info(p), { files, othersBusy });
    return null;
  }
  if (event === "Notification") {
    const msg = payload && payload.message ? String(payload.message) : "L'agent a besoin de toi.";
    // Le message « en attente » arrive aussi quand l'agent a simplement fini : on ne garde que les vraies demandes.
    if (/permission|approve|autoris/i.test(msg)) {
      p.attention = msg.slice(0, 200);
      update(p);
      handlers.attention && handlers.attention(info(p), msg);
    }
  }
}

function projectSummary(dir) {
  const st = projectState.get(dir);
  if (!st) return { total: 0, running: 0, busy: 0 };
  const list = st.order.map((id) => panes.get(id)).filter(Boolean);
  return { total: list.length, running: list.filter((p) => p.status === "running").length, busy: list.filter((p) => p.busy).length };
}

function stopAll() {
  for (const p of panes.values()) {
    if (p.proc) {
      p.status = "paused";
      killProc(p);
      persist(p.project);
    }
  }
}

module.exports = {
  init,
  replace,
  available,
  openProject,
  refreshStates,
  setUserPlay,
  create,
  write,
  resize,
  buffer,
  pause,
  resume,
  restart,
  close,
  setProps,
  reorder,
  pauseProject,
  resumeProject,
  addSession,
  renameSession,
  closeSession,
  onHook,
  projectSummary,
  stopAll,
  AGENT_TYPES,
};
