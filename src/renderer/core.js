/* BloxForge — cœur de l'interface : état, onglets de jeux, barre d'outils, palette, événements. */
"use strict";

const md = window.renderMarkdown;

// replaceChildren/append ignorent les valeurs vides (permet `cond ? el : null` partout).
for (const name of ["replaceChildren", "append"]) {
  const orig = Element.prototype[name];
  Element.prototype[name] = function (...kids) {
    return orig.apply(this, kids.filter((k) => k !== null && k !== undefined && k !== false));
  };
}

const state = {
  settings: null,
  projects: [],
  doctor: null,
  agentTypes: [],
  open: [], // chemins des jeux ouverts en onglets
  active: null, // null = Accueil, sinon chemin du jeu
  home: "projects", // projects | new | setup | settings | docs
  P: new Map(), // chemin -> état du jeu ouvert
  syncLog: new Map(),
  tasks: new Map(),
};

/* ---------- utilitaires DOM ---------- */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function toast(text, kind = "info", ms = 4500) {
  const el = h("div", { class: `toast ${kind}` }, text);
  document.getElementById("toasts").append(el);
  setTimeout(() => el.remove(), ms);
}

async function safe(fn, okText) {
  try {
    const r = await fn();
    if (okText) toast(okText, "success");
    return r;
  } catch (err) {
    toast(err.message || String(err), "error", 7000);
    return undefined;
  }
}

function dialog(build, cls = "") {
  const d = document.getElementById("dialog");
  d.className = cls;
  d.replaceChildren(...build(() => d.close()));
  d.showModal();
  return d;
}

function confirmDialog(title, text, okLabel = "Confirmer", danger = false) {
  return new Promise((resolve) => {
    const d = dialog((close) => [
      h("h2", {}, title),
      h("p", { class: "muted" }, text),
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { class: "btn", onclick: () => (close(), resolve(false)) }, "Annuler"),
        h("button", { class: `btn ${danger ? "danger" : "primary"}`, onclick: () => (close(), resolve(true)) }, okLabel),
      ),
    ]);
    d.addEventListener("cancel", () => resolve(false), { once: true });
  });
}

function promptDialog(title, label, value = "", okLabel = "OK", hint = "") {
  return new Promise((resolve) => {
    const input = h("input", { class: "input", value });
    const ok = () => {
      document.getElementById("dialog").close();
      resolve(input.value.trim());
    };
    input.addEventListener("keydown", (e) => e.key === "Enter" && ok());
    const d = dialog((close) => [
      h("h2", {}, title),
      h("label", { class: "field", style: "margin:12px 0 0" }, h("span", {}, label), input, hint ? h("small", {}, hint) : null),
      h("div", { class: "dialog-actions" }, h("button", { class: "btn", onclick: () => (close(), resolve(null)) }, "Annuler"), h("button", { class: "btn primary", onclick: ok }, okLabel)),
    ]);
    d.addEventListener("cancel", () => resolve(null), { once: true });
    setTimeout(() => (input.focus(), input.select()), 30);
  });
}

function timeAgo(iso) {
  if (!iso) return "";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return "à l'instant";
  if (s < 3600) return `il y a ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  if (s < 86400 * 7) return `il y a ${Math.round(s / 86400)} j`;
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

function fmtSize(n) {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko`;
  return `${(n / 1024 / 1024).toFixed(1)} Mo`;
}

/** Menu contextuel ancré sous un élément. items: [{label, icon, onclick, disabled, hint} | "-" | {label:"…", section:true}] */
function openMenu(anchor, items, align = "left") {
  const m = document.getElementById("menu");
  m.replaceChildren(
    ...items.map((it) => {
      if (it === "-") return h("hr");
      if (it.section) return h("div", { class: "label" }, it.label);
      return h(
        "button",
        {
          disabled: it.disabled,
          onclick: () => {
            closeMenu();
            it.onclick && it.onclick();
          },
        },
        it.iconEl || (it.icon ? icon(it.icon, 15) : null),
        h("span", {}, it.label),
        it.hint ? h("small", {}, it.hint) : null,
      );
    }),
  );
  m.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = m.offsetWidth;
  let left = align === "right" ? r.right - w : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
  m.style.left = `${left}px`;
  m.style.top = `${r.bottom + 6}px`;
  setTimeout(() => document.addEventListener("mousedown", outsideMenu), 0);
}
function outsideMenu(e) {
  if (!document.getElementById("menu").contains(e.target)) closeMenu();
}
function closeMenu() {
  document.getElementById("menu").hidden = true;
  document.removeEventListener("mousedown", outsideMenu);
}

/* ---------- icône de jeu ---------- */
const GAME_COLORS = ["#ee7a30", "#f3b15c", "#5cc47f", "#6aa8e8", "#c678dd", "#e5584f", "#56b6c2", "#d19a66"];
function gameIcon(meta, lg = false, live = false) {
  const name = (meta && meta.name) || "?";
  let hash = 0;
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  const el = h("span", { class: `gicon ${lg ? "lg" : ""}`, style: { background: GAME_COLORS[Math.abs(hash) % GAME_COLORS.length] } }, name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 1).toUpperCase() || "?");
  if (live) el.append(h("span", { class: "live" }));
  return el;
}

function agentColor(type) {
  const t = state.agentTypes.find((x) => x.id === type);
  return t ? t.color : "#888";
}

/* ---------- état des jeux ---------- */
function cur() {
  return state.active ? state.P.get(state.active) : null;
}

function saveOpenTabs() {
  try {
    localStorage.setItem("bf.tabs", JSON.stringify({ open: state.open, active: state.active }));
  } catch {}
}

async function refreshProjects() {
  state.projects = (await safe(() => bf.projects.list())) || [];
}

async function openProject(path, opts = {}) {
  let ps = state.P.get(path);
  const data = await safe(() => bf.projects.open(path));
  if (!data) {
    state.open = state.open.filter((p) => p !== path);
    saveOpenTabs();
    return;
  }
  if (!ps) {
    ps = {
      path,
      view: "agents",
      session: data.terminals.sessions[0].id,
      libOpen: false,
      notesOpen: false,
      maximized: null,
      focused: null,
      assetFilter: "all",
      assetSel: null,
      mygame: "overview",
      note: null,
      notePreview: false,
      panes: new Map(),
      order: [],
    };
    state.P.set(path, ps);
  }
  ps.meta = data.meta;
  ps.depsInstalled = data.depsInstalled;
  ps.sync = data.sync;
  ps.travel = data.travel;
  ps.sessions = data.terminals.sessions;
  if (!ps.sessions.some((s) => s.id === ps.session)) ps.session = ps.sessions[0].id;
  for (const info of data.terminals.panes) ps.panes.set(info.id, info);
  ps.order = data.terminals.panes.map((p) => p.id);
  if (!state.open.includes(path)) state.open.push(path);
  if (opts.activate !== false) state.active = path;
  saveOpenTabs();
  render();
  autoConnectStudio(ps);
}

/** À l'ouverture d'un jeu : dépendances si besoin, puis sync avec Studio, sans rien demander. */
async function autoConnectStudio(ps) {
  if (!state.settings || state.settings.autoConnectStudio === false) return;
  if (ps.autoConnecting || (ps.sync && ps.sync.running) || ps.travel) return;
  ps.autoConnecting = true;
  try {
    if (!ps.depsInstalled) {
      toast(`${(ps.meta && ps.meta.name) || "Ton jeu"} : installation des dépendances, puis connexion à Studio…`, "info", 5000);
      const r = await bf.projects.installDeps(ps.path).catch(() => null);
      if (!r || !r.ok) {
        toast("Connexion automatique à Studio : l'installation des dépendances a échoué (détails dans la carte de tâche en bas à gauche).", "error", 8000);
        return;
      }
      ps.depsInstalled = true;
    }
    const st = await bf.sync.start(ps.path);
    if (st) ps.sync = st;
    renderTabs();
    if (state.active === ps.path) renderToolbar();
  } catch (err) {
    const msg = String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
    toast(`Connexion automatique à Studio impossible : ${msg}`, "error", 8000);
  } finally {
    ps.autoConnecting = false;
  }
}

function closeTab(path) {
  const ps = state.P.get(path);
  const running = ps ? [...ps.panes.values()].filter((p) => p.status === "running").length : 0;
  const go = () => {
    state.open = state.open.filter((p) => p !== path);
    if (state.active === path) state.active = state.open[state.open.length - 1] || null;
    saveOpenTabs();
    render();
  };
  if (!running) return go();
  confirmDialog("Fermer l'onglet ?", `${running} agent(s) tournent dans ce jeu. Ils seront mis en pause (tu pourras les reprendre).`, "Mettre en pause et fermer").then(async (ok) => {
    if (!ok) return;
    await safe(() => bf.term.pauseProject(path));
    go();
  });
}

function goHome(view = "projects") {
  state.active = null;
  state.home = view;
  saveOpenTabs();
  render();
}

function setView(view) {
  const ps = cur();
  if (!ps) return;
  ps.view = view;
  render();
}

/* ---------- rendu global ---------- */
function render() {
  closeMenu();
  renderTabs();
  renderToolbar();
  renderMain();
  renderDrawers();
}

function renderTabs() {
  const nav = document.getElementById("tabs");
  const home = h("button", { class: `tab ${state.active ? "" : "active"}`, onclick: () => goHome(state.home === "new" ? "projects" : state.home) }, icon("home", 15), h("span", { class: "name" }, "Accueil"));
  const tabs = state.open.map((path) => {
    const ps = state.P.get(path);
    const meta = ps ? ps.meta : state.projects.find((p) => p.path === path);
    const panes = ps ? [...ps.panes.values()] : [];
    const running = panes.filter((p) => p.status === "running").length;
    const busy = panes.filter((p) => p.busy).length;
    const st = ps && ps.sync;
    const el = h(
      "button",
      { class: `tab ${state.active === path ? "active" : ""}`, title: path, onclick: () => openProject(path) },
      gameIcon(meta, false, st && st.running),
      h("span", { class: "name" }, (meta && meta.name) || path.split(/[\\/]/).pop()),
      panes.length ? h("span", { class: `count ${busy ? "" : "idle"}`, title: `${running} agent(s) actif(s), ${busy} au travail` }, icon("terminal", 12), String(busy || running)) : null,
      h("span", { class: "x", title: "Fermer l'onglet", onclick: (e) => (e.stopPropagation(), closeTab(path)) }, icon("close", 13)),
    );
    el.addEventListener("auxclick", (e) => e.button === 1 && closeTab(path));
    return el;
  });
  const add = h("button", { class: "tab-add", title: "Ouvrir ou créer un jeu", onclick: (e) => openGamesMenu(e.currentTarget) }, icon("plus", 15));
  nav.replaceChildren(home, ...tabs, add);
}

function openGamesMenu(anchor) {
  const closed = state.projects.filter((p) => !state.open.includes(p.path));
  openMenu(anchor, [
    { label: "Nouveau jeu", icon: "plus", onclick: () => goHome("new") },
    ...(closed.length ? ["-", { label: "Ouvrir un jeu", section: true }, ...closed.slice(0, 12).map((p) => ({ label: p.name, iconEl: gameIcon(p), hint: timeAgo(p.openedAt), onclick: () => openProject(p.path) }))] : []),
  ]);
}

/** Qui a lancé le jeu dans Studio, et combien d'agents attendent. */
function playtestPill(ps) {
  const panes = [...ps.panes.values()];
  const holder = panes.find((p) => p.playtest);
  const waiting = panes.filter((p) => p.playtestQueue).sort((a, b) => a.playtestQueue - b.playtestQueue);
  if (!holder && state.userPlay && state.userPlay.playing)
    return h(
      "span",
      {
        class: "studio-pill playtest-pill user",
        title: `Tu testes ${state.userPlay.place || "le jeu"} dans Studio.\nLes agents continuent à coder dans les fichiers, sans toucher à ta partie.\nTu verras leurs changements à ton prochain test.`,
      },
      h("span", { class: "dot ok" }),
      "Tu testes le jeu",
    );
  if (!holder && !waiting.length) return null;
  const label = holder ? `${holder.label} #${holder.num} teste le jeu` : "Studio libre";
  const tip = [holder ? `Playtest en cours : ${holder.label} #${holder.num}` : "Personne ne teste le jeu", ...waiting.map((p) => `n°${p.playtestQueue} : ${p.label} #${p.num}`)].join("\n");
  return h(
    "button",
    {
      class: "studio-pill playtest-pill",
      title: tip,
      onclick: () => {
        const target = holder || waiting[0];
        ps.session = target.session;
        ps.view = "agents";
        ps.focused = target.id;
        render();
        focusPane(target.id);
      },
    },
    icon("play", 11),
    label,
    waiting.length ? h("span", { class: "badge info" }, `${waiting.length} en attente`) : null,
  );
}

function syncState(ps) {
  const st = ps.sync || {};
  if (!st.running) return { cls: "", label: "Studio : non connecté" };
  if (st.compile === "error") return { cls: "err", label: "Erreur de compilation" };
  if (st.rojo === "error" || st.rojo === "stopped") return { cls: "err", label: "Rojo en erreur" };
  if (st.compile === "compiling" || st.rojo === "starting") return { cls: "busy", label: "Synchronisation…" };
  return { cls: "ok", label: `Sync active · :${st.port}` };
}

function renderToolbar() {
  const bar = document.getElementById("toolbar");
  const ps = cur();
  if (!ps) return bar.replaceChildren();
  const tool = (id, ic, label, onclick, extra = {}) =>
    h("button", { class: `tool ${extra.active ? "active" : ""} ${extra.on ? "on" : ""}`, onclick, title: extra.title || label }, icon(ic, 15), label ? h("span", {}, label) : null, extra.pip ? h("span", { class: "pip" }) : null);
  const panes = [...ps.panes.values()];
  const anyRunning = panes.some((p) => p.status === "running");
  const anyPaused = panes.some((p) => p.status !== "running");
  const sessionsEl = h(
    "div",
    { class: "sessions" },
    ...ps.sessions.map((s) => {
      const sp = panes.filter((p) => p.session === s.id);
      const dotCls = sp.some((p) => p.busy) ? "busy" : sp.some((p) => p.status === "running") ? "ok" : "";
      const el = h(
        "button",
        { class: `session-tab ${ps.view === "agents" && ps.session === s.id ? "active" : ""}`, onclick: () => ((ps.session = s.id), (ps.maximized = null), setView("agents")), title: "Double-clic pour renommer" },
        h("span", { class: `dot ${dotCls}` }),
        s.name,
        ps.sessions.length > 1 ? h("span", { class: "x", onclick: (e) => (e.stopPropagation(), closeSession(ps, s)) }, icon("close", 12)) : null,
      );
      el.addEventListener("dblclick", async () => {
        const name = await promptDialog("Renommer la session", "Nom", s.name, "Renommer");
        if (name) {
          ps.sessions = (await safe(() => bf.term.renameSession(ps.path, s.id, name))) || ps.sessions;
          renderToolbar();
        }
      });
      return el;
    }),
    h(
      "button",
      {
        class: "iconbtn",
        title: "Nouvelle session (onglet d'agents)",
        onclick: async () => {
          const list = await safe(() => bf.term.addSession(ps.path));
          if (list) {
            ps.sessions = list;
            ps.session = list[list.length - 1].id;
            setView("agents");
          }
        },
      },
      icon("plus", 14),
    ),
  );
  const ss = syncState(ps);
  bar.replaceChildren(
    tool("agents", "grid", "Agents", () => setView("agents"), { active: ps.view === "agents" }),
    tool("library", "box", "Bibliothèque", () => toggleLibrary(), { on: ps.libOpen }),
    tool("versions", "branch", "Versions", () => setView("versions"), { active: ps.view === "versions", pip: !!ps.travel, title: ps.travel ? "Tu es revenu à une ancienne version" : "Versions" }),
    tool("map", "map", "Carte", () => setView("map"), { active: ps.view === "map" }),
    h("span", { class: "tool-sep" }),
    sessionsEl,
    h("span", { class: "spacer" }),
    playtestPill(ps),
    h("button", { class: "studio-pill", onclick: () => openStudioDialog(ps), title: "Connexion à Roblox Studio" }, h("span", { class: `dot ${ss.cls}` }), ss.label),
    tool("mygame", "gamepad", "Mon jeu", () => setView("mygame"), { active: ps.view === "mygame" }),
    tool("assets", "image", "Assets", () => setView("assets"), { active: ps.view === "assets" }),
    tool("sound", "volume", "Son", () => openSoundMaker(ps), { title: "Créer un son avec un agent", on: ps.view === "assets" && ps.soundOpen }),
    tool("fx", "sparkles", "Effet", () => openFxMaker(ps), { title: "Créer un effet visuel lié aux sons du jeu", on: ps.view === "assets" && ps.fxOpen }),
    tool("notes", "note", "Notes", () => toggleNotes(), { on: ps.notesOpen }),
    tool("term", "terminal", "", () => addAgent(ps, "shell"), { title: "Ouvrir un terminal" }),
    h("span", { class: "tool-sep" }),
    h("button", { class: "tool", onclick: (e) => openAddAgentMenu(e.currentTarget, ps) }, icon("plus", 15), h("span", {}, "Ajouter un agent"), icon("chevron", 13)),
    anyRunning
      ? tool("pause", "pause", "Pause", () => pauseAll(ps), { title: "Mettre tous les agents de ce jeu en pause" })
      : anyPaused
        ? h("button", { class: "tool on", onclick: () => resumeAll(ps), title: "Reprendre tous les agents" }, icon("play", 14), h("span", {}, "Reprendre"))
        : tool("pause", "pause", "Pause", () => {}, { title: "Aucun agent actif" }),
  );
}

async function closeSession(ps, s) {
  const count = [...ps.panes.values()].filter((p) => p.session === s.id).length;
  if (count && !(await confirmDialog(`Fermer « ${s.name} » ?`, `Les ${count} agent(s) de cette session seront fermés.`, "Fermer", true))) return;
  const list = await safe(() => bf.term.closeSession(ps.path, s.id));
  if (!list) return;
  ps.sessions = list;
  for (const [id, p] of ps.panes) if (p.session === s.id) dropPane(ps, id);
  if (!list.some((x) => x.id === ps.session)) ps.session = list[0].id;
  render();
}

/** Revérifie les agents installés (un agent installé pendant que BloxForge est ouvert doit apparaître tout de suite). */
async function refreshAgentTypes() {
  const list = await bf.term.available().catch(() => null);
  if (list) state.agentTypes = list;
  return state.agentTypes;
}

async function openAddAgentMenu(anchor, ps) {
  await refreshAgentTypes();
  openMenu(
    anchor,
    [
      { label: "Agents (ajout en un clic)", section: true },
      ...shortcutAgents().map((t, i) => ({
        label: `Ajouter ${t.label}`,
        iconEl: h("span", { class: "agent-dot sm", style: { background: t.color } }, icon("terminal", 11)),
        disabled: !t.installed,
        hint: t.installed ? (i < 9 ? `Ctrl+Maj+${i + 1}` : "") : "non installé",
        onclick: () => addAgent(ps, t.id),
      })),
      "-",
      { label: "Agent par défaut", icon: "plus", hint: "Ctrl+Maj+N", onclick: () => addAgent(ps, defaultAgentType()) },
      { label: "Terminal", icon: "terminal", hint: "Ctrl+Maj+T", onclick: () => addAgent(ps, "shell") },
      { label: "Installer d'autres agents…", icon: "settings", onclick: () => goHome("setup") },
    ],
    "right",
  );
}

/* ---------- raccourcis : ajouter des agents ---------- */
/** Agents dans l'ordre du menu (hors terminal) : Ctrl+Maj+1 = le premier, etc. */
function shortcutAgents() {
  return state.agentTypes.filter((t) => t.id !== "shell");
}

/** Ctrl+Maj+N (agent par défaut), Ctrl+Maj+T (terminal), Ctrl+Maj+1…9 (agent précis). Indépendant du clavier (AZERTY/QWERTY). */
function isAgentShortcut(e) {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return false;
  return e.code === "KeyN" || e.code === "KeyT" || /^(Digit|Numpad)[1-9]$/.test(e.code);
}

function runAgentShortcut(e) {
  const ps = cur();
  if (!ps) {
    toast("Ouvre d'abord un jeu pour y ajouter un agent.", "info", 3000);
    return;
  }
  if (e.code === "KeyN") return addAgent(ps, defaultAgentType());
  if (e.code === "KeyT") return addAgent(ps, "shell");
  const t = shortcutAgents()[Number(e.code.slice(-1)) - 1];
  if (!t) return;
  if (!t.installed) return toast(`${t.label} n'est pas installé sur ce PC.`, "error", 4000);
  addAgent(ps, t.id);
}

/* ---------- tiroirs ---------- */
function toggleLibrary() {
  const ps = cur();
  ps.libOpen = !ps.libOpen;
  render();
}
function toggleNotes() {
  const ps = cur();
  ps.notesOpen = !ps.notesOpen;
  render();
}
function renderDrawers() {
  const left = document.getElementById("drawer-left");
  const right = document.getElementById("drawer-right");
  const ps = cur();
  left.hidden = !(ps && ps.libOpen);
  right.hidden = !(ps && ps.notesOpen);
  if (ps && ps.libOpen) renderLibrary(left, ps);
  if (ps && ps.notesOpen) renderNotes(right, ps);
}

/* ---------- zone principale ---------- */
function renderMain() {
  const main = document.getElementById("main");
  const ps = cur();
  if (!ps) {
    detachPanes();
    main.replaceChildren(renderHome());
    return;
  }
  if (ps.view !== "agents") detachPanes();
  const views = { agents: renderAgents, versions: renderVersions, map: renderMap, assets: renderAssets, mygame: renderMyGame };
  const v = (views[ps.view] || renderAgents)(ps);
  if (v) main.replaceChildren(v);
}

/* ---------- connexion Roblox Studio (sync) ---------- */
function openStudioDialog(ps) {
  const d = state.doctor;
  const t = d && d.tools;
  const st = ps.sync || {};
  const row = (ok, title, desc, actions = []) =>
    h("div", { class: "card check-row" }, h("div", { class: `state ${ok ? "ok" : "no"}` }, ok ? "✓" : "!"), h("div", {}, h("div", { class: "t" }, title), h("div", { class: "d" }, desc)), h("div", { class: "actions" }, ...(ok ? [] : actions)));
  const log = h("div", { class: "log", id: "sync-log" });
  for (const l of state.syncLog.get(ps.path) || []) log.append(logLine(l));
  setTimeout(() => (log.scrollTop = log.scrollHeight), 0);
  const connected = st.running && st.rojo === "listening";
  dialog(
    (close) => [
      h(
        "div",
        { class: "connect-hero" },
        h("div", { class: "side" }, gameIcon(ps.meta, true), "BloxForge"),
        h("div", { class: `dots ${connected ? "ok" : ""}` }, h("span"), h("span"), h("span")),
        h("div", { class: "side" }, h("span", { class: "gicon lg", style: { background: "#2a221c", color: "#ede4d9" } }, icon("studio", 22)), "Roblox Studio"),
      ),
      h("h2", { style: "text-align:center" }, connected ? "Sync active" : "Connecter à Roblox Studio"),
      h(
        "p",
        { class: "muted", style: "text-align:center;margin-top:0" },
        connected
          ? `La première fois pour ce jeu : dans Studio, Plugins → Rojo → Connect (localhost:${st.port}). Ensuite, Studio se reconnecte tout seul. Seul le code qui compile est envoyé.`
          : "Le code TypeScript est compilé en direct et envoyé dans Studio par Rojo.",
      ),
      row(ps.depsInstalled, "Dépendances du projet", "roblox-ts et les types Roblox (npm install).", [h("button", { class: "btn small primary", onclick: () => (close(), installDeps(ps)) }, "Installer")]),
      row(t && t.rojo.ok, "Rojo", t && t.rojo.ok ? t.rojo.version : "Envoie le code compilé dans Studio.", rojoActions(close)),
      row(d && d.studio.rojoPlugin, "Plugin Rojo dans Studio", "Le plugin qui reçoit le code dans Roblox Studio.", [
        h("button", { class: "btn small", disabled: !(t && t.rojo.ok), onclick: () => (close(), runTask(() => bf.tools.installRojoPlugin())) }, "Installer le plugin"),
      ]),
      row(d && d.studio.mcp, "Roblox Studio MCP", d && d.studio.mcp ? "Les agents peuvent voir et piloter Studio (scène, playtests, captures)." : "Mets Roblox Studio à jour pour que les agents puissent le piloter.", [
        h("button", { class: "btn small", onclick: () => safe(() => bf.projects.repair(ps.path), "Configuration régénérée.") }, "Régénérer"),
      ]),
      (() => {
        const l = state.studioLink || {};
        return row(
          !!l.ready,
          "Connexion automatique",
          l.ready
            ? "Studio se reconnecte tout seul à BloxForge (Rojo : reconnexion auto, sans confirmation) et le serveur MCP de Studio est activé."
            : l.pending
              ? "Ferme Roblox Studio une fois : BloxForge finira de le régler (Studio réécrit ses réglages tant qu'il est ouvert)."
              : "Vérification…",
          [],
        );
      })(),
      (() => {
        const n = ((state.settings && state.settings.studioPlugins) || []).length;
        return h(
          "div",
          { class: "card check-row" },
          h("div", { class: `state ${n ? "ok" : "opt"}` }, n ? "✓" : "–"),
          h("div", {}, h("div", { class: "t" }, "Plugins pour les agents"), h("div", { class: "d" }, n ? `${n} plugin(s) que les agents peuvent utiliser.` : "Choisis les plugins Studio que les agents peuvent utiliser.")),
          h("div", { class: "actions" }, h("button", { class: "btn small", onclick: () => (close(), openPluginsDialog()) }, "Choisir")),
        );
      })(),
      st.errors && st.errors.length ? h("div", { class: "msg error", style: "margin:8px 0" }, st.errors.join("\n")) : null,
      st.rojoError ? h("div", { class: "msg error", style: "margin:8px 0" }, st.rojoError) : null,
      h("div", { style: "margin-top:10px" }, log),
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { class: "btn", onclick: close }, "Fermer"),
        st.running
          ? h("button", { class: "btn danger", onclick: async () => (close(), await stopSync(ps)) }, "Arrêter la sync")
          : h("button", { class: "btn primary", disabled: !ps.depsInstalled || !(t && t.rojo.ok), onclick: async () => (close(), await startSync(ps)) }, "Démarrer la sync"),
      ),
    ],
    "",
  );
}

function rojoActions(close) {
  const t = state.doctor && state.doctor.tools;
  const actions = [];
  if (t && t.cargo.ok) actions.push(h("button", { class: "btn small primary", onclick: () => (close && close(), runTask(() => bf.tools.installRojo())) }, "Installer Rojo"));
  actions.push(h("button", { class: "btn small", onclick: () => bf.tools.openUrl("https://rojo.space/docs/v7/getting-started/installation/") }, "Guide"));
  return actions;
}

async function startSync(ps) {
  const st = await safe(() => bf.sync.start(ps.path));
  if (st) ps.sync = st;
  render();
}
async function stopSync(ps) {
  const st = await safe(() => bf.sync.stop(ps.path));
  if (st) ps.sync = st;
  render();
}
async function installDeps(ps) {
  const r = await safe(() => bf.projects.installDeps(ps.path));
  if (r && r.ok) {
    ps.depsInstalled = true;
    toast("Dépendances installées.", "success");
    render();
  } else if (r) toast("L'installation a échoué. Regarde la carte de tâche en bas à gauche.", "error", 8000);
}
async function runTask(fn) {
  const r = await safe(fn);
  state.doctor = await bf.doctor.check().catch(() => state.doctor);
  render();
  return r;
}

function logLine(l) {
  const err = /error|erreur/i.test(l.line);
  return h("div", { class: `${l.source} ${err ? "err" : ""}` }, `[${l.source}] ${l.line}`);
}

function onSyncEvent(ev) {
  const ps = state.P.get(ev.project);
  if (ev.type === "log") {
    const arr = state.syncLog.get(ev.project) || [];
    arr.push(ev);
    if (arr.length > 500) arr.splice(0, arr.length - 500);
    state.syncLog.set(ev.project, arr);
    const el = document.getElementById("sync-log");
    if (el && state.active === ev.project) {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      el.append(logLine(ev));
      if (near) el.scrollTop = el.scrollHeight;
    }
  } else if (ev.type === "status") {
    if (ps) ps.sync = ev.status;
    renderTabs();
    if (state.active === ev.project) renderToolbar();
  } else if (ev.type === "compiled" && !ev.ok) {
    toast(`Erreur de compilation : ${(ev.errors[0] || "").slice(0, 160)}`, "error", 6000);
  } else if (ev.type === "rojo-error") {
    toast(`Rojo n'a pas pu démarrer : ${ev.error.split("\n").slice(-1)[0].slice(0, 200)}`, "error", 8000);
  }
}

/* ---------- tâches longues ---------- */
function onTaskEvent(ev) {
  const box = document.getElementById("tasks");
  let t = state.tasks.get(ev.id);
  if (!t) {
    const pre = h("pre", {}, "");
    const dot = h("span", { class: "dot busy" });
    const el = h("div", { class: "task" }, h("div", { class: "h" }, dot, h("span", {}, ev.label)), pre);
    box.append(el);
    t = { el, pre, dot, lines: [] };
    state.tasks.set(ev.id, t);
  }
  if (ev.line) {
    t.lines.push(ev.line);
    t.lines = t.lines.slice(-6);
    t.pre.textContent = t.lines.join("\n");
  }
  if (ev.state === "done" || ev.state === "failed") {
    t.dot.className = `dot ${ev.state === "done" ? "ok" : "err"}`;
    const el = t.el;
    state.tasks.delete(ev.id);
    setTimeout(() => el.remove(), ev.state === "done" ? 3500 : 15000);
  }
}

/* ---------- contexte IA (carte du projet + CLAUDE.md) ---------- */
function aiContextSummary(r) {
  const s = r.stats;
  const parts = [`${s.remotes} remote(s)`, `${s.modules} ModuleScript(s)`, `${s.scripts} script(s)`];
  if (s.tags) parts.push(`${s.tags} tag(s)`);
  return parts.join(" · ");
}

async function syncAiContext(ps) {
  const r = await safe(() => bf.aiContext.sync(ps.path));
  if (!r) return;
  if (r.errors.length) return toast(`Contexte IA : ${r.errors.join(" — ")}`, "error", 9000);
  const what = r.written.length ? `CLAUDE.md et la carte du projet sont à jour (${aiContextSummary(r)}).` : `Rien n'a changé (${aiContextSummary(r)}).`;
  const studio = r.studioFresh ? " Explorer Studio capturé." : r.studioReason ? ` Studio non capturé : ${r.studioReason}` : "";
  toast(what + studio, r.studioFresh || !r.studioReason ? "success" : "info", 7000);
}

function onAiContextEvent(ev) {
  // L'auto-sync est silencieuse ; on ne prévient que si une balise BLOXFORGE est cassée.
  if (ev.type === "synced" && ev.auto && ev.errors && ev.errors.length) toast(`Contexte IA non mis à jour : ${ev.errors[0]}`, "error", 9000);
  else if (ev.type === "error") toast(`Contexte IA : ${ev.error}`, "error", 7000);
}

/* ---------- palette (Ctrl K) ---------- */
let paletteItems = [];
let paletteSel = 0;
function openPalette() {
  const pal = document.getElementById("palette");
  const input = document.getElementById("palette-input");
  pal.hidden = false;
  input.value = "";
  buildPalette("");
  input.focus();
}
function closePalette() {
  document.getElementById("palette").hidden = true;
}
function paletteCommands() {
  const ps = cur();
  const cmds = [];
  if (ps) {
    const g = ps.meta ? ps.meta.name : "Jeu";
    shortcutAgents().forEach((t, i) => t.installed && cmds.push({ group: g, label: `Ajouter ${t.label}`, icon: "terminal", hint: i < 9 ? `Ctrl+Maj+${i + 1}` : "", run: () => addAgent(ps, t.id) }));
    cmds.push({ group: g, label: "Ajouter un terminal", icon: "terminal", hint: "Ctrl+Maj+T", run: () => addAgent(ps, "shell") });
    cmds.push(
      { group: g, label: "Agents", icon: "grid", run: () => setView("agents") },
      { group: g, label: "Versions", icon: "branch", run: () => setView("versions") },
      { group: g, label: "Carte du jeu", icon: "map", run: () => setView("map") },
      { group: g, label: "Sync AI Context (CLAUDE.md + carte du projet)", icon: "sparkles", run: () => syncAiContext(ps) },
      { group: g, label: "Assets", icon: "image", run: () => setView("assets") },
      { group: g, label: "Mon jeu", icon: "gamepad", run: () => setView("mygame") },
      { group: g, label: "Notes", icon: "note", run: () => ((ps.notesOpen = true), render()) },
      { group: g, label: "Bibliothèque", icon: "box", run: () => ((ps.libOpen = true), render()) },
      { group: g, label: ps.sync && ps.sync.running ? "Arrêter la sync" : "Démarrer la sync Studio", icon: "studio", run: () => (ps.sync && ps.sync.running ? stopSync(ps) : startSync(ps)) },
      { group: g, label: "Publier une release", icon: "rocket", run: () => publishRelease(ps) },
      { group: g, label: "Sauvegarder une version", icon: "save", run: () => snapshotNow(ps) },
      { group: g, label: "Mettre tous les agents en pause", icon: "pause", run: () => pauseAll(ps) },
      { group: g, label: "Ouvrir le dossier du jeu", icon: "folder", run: () => bf.projects.reveal(ps.path) },
      { group: g, label: "Ouvrir dans l'éditeur de code", icon: "code", run: () => bf.projects.openInEditor(ps.path) },
    );
  }
  for (const p of state.projects) cmds.push({ group: "Jeux", label: p.name, iconEl: gameIcon(p), hint: timeAgo(p.openedAt), run: () => openProject(p.path) });
  cmds.push(
    { group: "BloxForge", label: "Nouveau jeu", icon: "plus", run: () => goHome("new") },
    { group: "BloxForge", label: "Préparation (outils installés)", icon: "check", run: () => goHome("setup") },
    { group: "BloxForge", label: "Réglages", icon: "settings", run: () => goHome("settings") },
    { group: "BloxForge", label: "Documentation", icon: "book", run: () => goHome("docs") },
  );
  return cmds;
}
function buildPalette(q) {
  const list = document.getElementById("palette-list");
  const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const nq = norm(q.trim());
  paletteItems = paletteCommands().filter((c) => !nq || norm(c.label).includes(nq) || norm(c.group).includes(nq));
  paletteSel = Math.min(paletteSel, Math.max(0, paletteItems.length - 1));
  if (!q) paletteSel = 0;
  const out = [];
  let group = null;
  paletteItems.forEach((c, i) => {
    if (c.group !== group) {
      group = c.group;
      out.push(h("div", { class: "palette-group" }, group));
    }
    out.push(
      h(
        "button",
        { class: `palette-item ${i === paletteSel ? "sel" : ""}`, onmousemove: () => i !== paletteSel && ((paletteSel = i), buildPalette(document.getElementById("palette-input").value)), onclick: () => runPalette(i) },
        c.iconEl || icon(c.icon || "box", 15),
        h("span", {}, c.label),
        c.hint ? h("small", {}, c.hint) : null,
      ),
    );
  });
  if (!paletteItems.length) out.push(h("div", { class: "empty" }, "Aucun résultat"));
  list.replaceChildren(...out);
  const sel = list.querySelector(".sel");
  if (sel) sel.scrollIntoView({ block: "nearest" });
}
function runPalette(i) {
  const c = paletteItems[i];
  closePalette();
  if (c) c.run();
}

/* ---------- événements globaux ---------- */
function setupGlobalEvents() {
  document.getElementById("btn-palette").onclick = openPalette;
  document.getElementById("btn-docs").onclick = () => goHome("docs");
  document.getElementById("btn-settings").onclick = () => goHome("settings");
  const input = document.getElementById("palette-input");
  input.addEventListener("input", () => buildPalette(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") (paletteSel = Math.min(paletteItems.length - 1, paletteSel + 1)), buildPalette(input.value), e.preventDefault();
    else if (e.key === "ArrowUp") (paletteSel = Math.max(0, paletteSel - 1)), buildPalette(input.value), e.preventDefault();
    else if (e.key === "Enter") runPalette(paletteSel);
    else if (e.key === "Escape") closePalette();
  });
  document.getElementById("palette").addEventListener("mousedown", (e) => e.target.id === "palette" && closePalette());
  window.addEventListener(
    "keydown",
    (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopPropagation();
        openPalette();
      } else if (isAgentShortcut(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) runAgentShortcut(e);
      } else if (e.key === "Escape") closeMenu();
    },
    true,
  );
  window.addEventListener("resize", closeMenu);
}

/* ---------- mises à jour de BloxForge ---------- */
function onUpdateStatus(st) {
  const was = state.update;
  state.update = st;
  if (st.state === "downloading" && !(was && was.state === "downloading")) {
    // Dès qu'une version est trouvée : on prévient, puis elle se pré-installe en arrière-plan.
    toast(`Une mise à jour de BloxForge est disponible (${st.version}). On la pré-installe en arrière-plan : elle s'appliquera au prochain redémarrage.`, "info", 9000);
  }
  if (st.state === "ready" && !(was && was.state === "ready")) {
    // Toast persistant : la mise à jour s'installe toute seule à la fermeture, ou tout de suite via le bouton.
    const el = h(
      "div",
      { class: "toast success update-toast" },
      h("div", {}, `La mise à jour ${st.version} est pré-installée. Elle se fera au prochain redémarrage de BloxForge.`),
      h(
        "div",
        { class: "row", style: { marginTop: "8px", gap: "8px" } },
        h("button", { class: "btn small primary", onclick: () => safe(() => bf.update.install()) }, "Redémarrer maintenant"),
        h("button", { class: "btn small", onclick: () => el.remove() }, "Plus tard"),
      ),
    );
    document.getElementById("toasts").append(el);
  }
  const field = document.getElementById("update-field");
  if (field) field.replaceWith(renderUpdateField());
  renderUpdatePill();
}

/** Pastille de la barre de titre : visible seulement pendant le téléchargement et quand la mise à jour attend le redémarrage. */
function renderUpdatePill() {
  const btn = document.getElementById("btn-update");
  if (!btn) return;
  const st = state.update || {};
  const ready = st.state === "ready";
  btn.hidden = !(ready || st.state === "downloading");
  btn.classList.toggle("ready", ready);
  btn.title = ready ? `La version ${st.version} est prête. Clique pour redémarrer maintenant, sinon elle s'installera à la fermeture.` : `Pré-installation de la version ${st.version || ""}…`;
  btn.replaceChildren(icon(ready ? "refresh" : "download", 14), h("span", {}, ready ? "Redémarrer pour mettre à jour" : `Mise à jour ${st.progress || 0} %`));
  btn.onclick = () => (ready ? safe(() => bf.update.install()) : goHome("settings"));
}

function updateText(st) {
  switch (st && st.state) {
    case "dev":
      return "Mode développement : les mises à jour automatiques ne fonctionnent que dans l'app installée.";
    case "checking":
      return "Recherche d'une mise à jour…";
    case "downloading":
      return `Pré-installation de la version ${st.version || ""}… ${st.progress || 0} %`;
    case "ready":
      return `La version ${st.version} est pré-installée : elle se fera au prochain redémarrage de BloxForge.`;
    case "latest":
      return "BloxForge est à jour.";
    case "error":
      return `Impossible de vérifier les mises à jour : ${st.error || "erreur inconnue"}`;
    default:
      return "BloxForge vérifie les mises à jour au démarrage puis toutes les 4 heures.";
  }
}

function renderUpdateField() {
  const st = state.update || {};
  const busy = st.state === "checking" || st.state === "downloading";
  return h(
    "div",
    { class: "field", id: "update-field", style: { marginTop: "28px" } },
    h("span", {}, `Mises à jour — version installée ${state.appVersion || ""}`),
    h("small", {}, updateText(st)),
    h(
      "div",
      { class: "row", style: { marginTop: "8px" } },
      st.state === "ready"
        ? h("button", { class: "btn small primary", onclick: () => safe(() => bf.update.install()) }, "Redémarrer et installer")
        : h("button", { class: "btn small", disabled: busy || st.state === "dev" ? true : null, onclick: () => safe(() => bf.update.check()) }, "Vérifier maintenant"),
    ),
  );
}

async function boot() {
  hydrateIcons();
  setupGlobalEvents();
  bf.on.term(onTermEvent);
  bf.on.sync(onSyncEvent);
  bf.on.studioLink((st) => {
    const was = state.studioLink;
    state.studioLink = st;
    if (was && was.pending && st.ready) toast("Roblox Studio est configuré : il se connectera tout seul à BloxForge.", "success", 6000);
  });
  bf.sync.link().then((st) => (state.studioLink = st)).catch(() => {});
  bf.on.task(onTaskEvent);
  bf.on.aiContext(onAiContextEvent);
  bf.on.versions((ev) => {
    const ps = state.P.get(ev.project);
    if (ps && state.active === ev.project && ps.view === "versions") render();
    if (ps && ps.notesOpen && state.active === ev.project) renderDrawers();
  });
  bf.on.update(onUpdateStatus);
  bf.update.status().then((st) => ((state.update = st), renderUpdatePill())).catch(() => {});
  bf.app.info().then((i) => {
    state.appVersion = i.version;
    // Une fois par version : confirme que la mise à jour s'est bien installée.
    let last = null;
    try {
      last = localStorage.getItem("bf.lastVersion");
      localStorage.setItem("bf.lastVersion", i.version);
    } catch {}
    if (last !== i.version) toast(last ? `BloxForge a été mis à jour : ${last} → ${i.version}.` : `BloxForge est en version ${i.version}.`, "success", 8000);
  }).catch(() => {});
  bf.on.focusPane(async (ev) => {
    await openProject(ev.project);
    const ps = state.P.get(ev.project);
    const p = ps && ps.panes.get(ev.id);
    if (p) {
      ps.session = p.session;
      ps.view = "agents";
      ps.focused = p.id;
      render();
      focusPane(p.id);
    }
  });
  state.settings = await bf.settings.get();
  state.agentTypes = (await safe(() => bf.term.available())) || [];
  await refreshProjects();
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem("bf.tabs") || "{}");
  } catch {}
  const known = new Set(state.projects.map((p) => p.path));
  for (const p of (saved.open || []).filter((x) => known.has(x))) await openProject(p, { activate: false });
  state.active = saved.active && state.open.includes(saved.active) ? saved.active : null;
  if (!state.projects.length) state.home = state.settings.onboarded ? "projects" : "projects";
  render();
  state.doctor = await bf.doctor.check().catch(() => null);
  render();
  setInterval(() => {
    // Rafraîchit les « il y a x min ».
    document.querySelectorAll("[data-ago]").forEach((el) => (el.textContent = timeAgo(el.dataset.ago)));
  }, 30000);
}
