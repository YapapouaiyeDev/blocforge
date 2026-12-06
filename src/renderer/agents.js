/* BloxForge — grille d'agents : vrais terminaux (xterm.js) reliés aux CLIs dans le processus principal. */
"use strict";

const T = new Map(); // id -> { root, term, fit, host, title, when, cover, waiting, opened, lastSize }

const XTERM_THEME = {
  background: "#0d0b09",
  foreground: "#e6ddd2",
  cursor: "#ee7a30",
  cursorAccent: "#0d0b09",
  selectionBackground: "rgba(238,122,48,0.35)",
  black: "#1a1512",
  red: "#e5584f",
  green: "#5cc47f",
  yellow: "#e6b450",
  blue: "#6aa8e8",
  magenta: "#c678dd",
  cyan: "#56b6c2",
  white: "#d9cfc4",
  brightBlack: "#6f6458",
  brightRed: "#ff8a80",
  brightGreen: "#7fdc9d",
  brightYellow: "#ffd27a",
  brightBlue: "#93c2f2",
  brightMagenta: "#dca5ec",
  brightCyan: "#8ad7e0",
  brightWhite: "#ffffff",
};

const SUGGESTIONS = [
  "Crée un obby de 10 niveaux avec checkpoints et un chrono",
  "Fais un simulateur de clics avec boutique, rebirth et classement",
  "Ajoute un Game Pass VIP qui double les Coins",
  "Construis une petite arène médiévale dans Studio",
  "Fais une interface de boutique animée, avec des sons",
  "Ajoute un tutoriel d'arrivée en 3 étapes",
];

function gridCols(n) {
  if (n <= 1) return 1;
  if (n <= 3) return n;
  if (n === 4) return 2;
  if (n <= 6) return 3;
  if (n <= 8) return 4;
  if (n === 9) return 3;
  return 4;
}

function sessionPanes(ps) {
  return ps.order.map((id) => ps.panes.get(id)).filter((p) => p && p.session === ps.session);
}

/* ---------- vue Agents ---------- */
function renderAgents(ps) {
  const list = sessionPanes(ps);
  if (!list.length) return renderLauncher(ps);
  const shown = ps.maximized && list.some((p) => p.id === ps.maximized) ? list.filter((p) => p.id === ps.maximized) : list;
  const cols = gridCols(shown.length);
  const rows = Math.ceil(shown.length / cols);
  const grid = h("div", { class: "agents", style: { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` } });
  for (const info of shown) grid.append(paneRoot(ps, info).root);
  // Le terminal s'ouvre une fois l'élément dans la page (pour mesurer la taille des caractères).
  // requestAnimationFrame est suspendu quand la fenêtre est réduite : un délai prend le relais (openTerm ne fait rien deux fois).
  const open = () => shown.forEach((info) => openTerm(info));
  requestAnimationFrame(open);
  setTimeout(open, 60);
  return grid;
}

function renderLauncher(ps) {
  // Si un agent vient d'être installé, les cartes se mettent à jour.
  const before = JSON.stringify(state.agentTypes.map((t) => t.installed));
  refreshAgentTypes().then((list) => {
    if (JSON.stringify(list.map((t) => t.installed)) !== before && state.active === ps.path && ps.view === "agents" && !sessionPanes(ps).length) render();
  });
  const installed = state.agentTypes.filter((t) => t.id !== "shell");
  const input = h("input", { class: "input", style: { height: "46px", fontSize: "14.5px" }, placeholder: "Décris ce que tu veux construire… (Entrée pour lancer un agent)" });
  const launch = () => {
    const text = input.value.trim();
    if (text) addAgent(ps, defaultAgentType(), { prompt: text });
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && launch());
  setTimeout(() => input.focus(), 50);
  return h(
    "div",
    { class: "agents-empty" },
    h(
      "div",
      { class: "launcher" },
      h("h1", {}, "Lance tes agents"),
      h("p", { class: "lead" }, "Chaque agent travaille dans son propre terminal, en parallèle, sur le code de ", h("b", {}, (ps.meta && ps.meta.name) || "ton jeu"), ". Ils utilisent tes abonnements IA — ou Freebuff, gratuit."),
      h("div", { class: "row", style: { marginBottom: "18px" } }, input, h("button", { class: "btn primary big", onclick: launch }, icon("play", 14), "Lancer")),
      h("div", { class: "chips", style: { marginBottom: "28px", justifyContent: "center" } }, ...SUGGESTIONS.map((s) => h("button", { class: "chip", onclick: () => addAgent(ps, defaultAgentType(), { prompt: s }) }, icon("sparkles", 13), s))),
      h("div", { class: "agent-cards" }, ...installed.map((t) => agentCard(ps, t)), agentCard(ps, state.agentTypes.find((t) => t.id === "shell") || { id: "shell", label: "Terminal", color: "#8f8a84", installed: true })),
      h(
        "p",
        { class: "faint", style: { textAlign: "center", fontSize: "12.5px" } },
        "Astuce : ",
        h("span", { class: "kbd" }, "Ctrl K"),
        " pour tout retrouver · ",
        h("span", { class: "kbd" }, "Ctrl Maj N"),
        " nouvel agent · ",
        h("span", { class: "kbd" }, "Ctrl Maj T"),
        " terminal · ",
        h("span", { class: "kbd" }, "Maj + Entrée"),
        " pour aller à la ligne.",
      ),
    ),
  );
}

const AGENT_DESC = {
  claude: "Recommandé · abonnement Claude",
  freebuff: "Gratuit, sans abonnement",
  codex: "Abonnement ChatGPT",
  antigravity: "Compte Google",
  opencode: "Tous fournisseurs, API",
  grok: "xAI",
  qwen: "Qwen",
  shell: "PowerShell dans le projet",
};

function agentCard(ps, t) {
  return h(
    "button",
    { class: `agent-card ${t.installed ? "" : "disabled"}`, onclick: () => (t.installed ? addAgent(ps, t.id) : goHome("setup")), title: t.installed ? `Ajouter ${t.label}` : "Non installé — voir Préparation" },
    h("span", { class: "agent-dot", style: { background: t.color } }, icon("terminal", 14)),
    h("span", { class: "t" }, t.label),
    h("span", { class: "d" }, t.installed ? AGENT_DESC[t.id] || "" : "Non installé"),
  );
}

function defaultAgentType() {
  const pref = state.settings.defaultAgent || "claude";
  const t = state.agentTypes.find((x) => x.id === pref && x.installed) || state.agentTypes.find((x) => x.installed && x.id !== "shell");
  return t ? t.id : "shell";
}

/* ---------- panneau ---------- */
function paneRoot(ps, info) {
  let t = T.get(info.id);
  if (t) {
    updatePaneHead(info);
    return t;
  }
  const host = h("div", { class: "pane-body" });
  const title = h("span", { class: "title" });
  const when = h("span", { class: "when" });
  const lock = h("span", { class: "lock", hidden: true });
  const play = h("span", { class: "play-badge", hidden: true });
  const kind = h("span", { class: "kind" });
  const cover = h("div", { class: "pane-cover", hidden: true });
  const btnMax = h("button", { class: "iconbtn", title: "Agrandir", onclick: (e) => (e.stopPropagation(), toggleMax(ps, info.id)) }, icon("maximize", 14));
  const head = h(
    "div",
    { class: "pane-head", draggable: "true" },
    h("span", { class: "grip" }, icon("grip", 14)),
    kind,
    title,
    play,
    lock,
    when,
    h(
      "span",
      { class: "acts" },
      h("button", { class: "iconbtn", title: "Mentionner un asset ou une note", onclick: (e) => (e.stopPropagation(), mentionMenu(e.currentTarget, ps, info.id)) }, icon("at", 14)),
      btnMax,
      h("button", { class: "iconbtn", title: "Redémarrer l'agent", onclick: (e) => (e.stopPropagation(), restartPane(info.id)) }, icon("refresh", 14)),
      h("button", { class: "iconbtn", title: "Agrandir le texte", onclick: (e) => (e.stopPropagation(), zoomPane(info.id, +1)) }, icon("zoomIn", 14)),
      h("button", { class: "iconbtn", title: "Réduire le texte", onclick: (e) => (e.stopPropagation(), zoomPane(info.id, -1)) }, icon("zoomOut", 14)),
      h("button", { class: "iconbtn", title: "Fermer l'agent", onclick: (e) => (e.stopPropagation(), closePane(ps, info.id)) }, icon("close", 14)),
    ),
  );
  const root = h("div", { class: "pane", "data-id": info.id }, head, host, cover);
  root.addEventListener("mousedown", () => setFocused(ps, info.id));
  head.addEventListener("dblclick", () => toggleMax(ps, info.id));
  title.addEventListener("dblclick", async (e) => {
    e.stopPropagation();
    const name = await promptDialog("Renommer l'agent", "Titre", ps.panes.get(info.id).title, "Renommer");
    if (name !== null) safe(() => bf.term.set(info.id, { title: name }));
  });
  // Glisser-déposer pour réorganiser la grille.
  head.addEventListener("dragstart", (e) => {
    e.dataTransfer.setData("text/bf-pane", info.id);
    e.dataTransfer.effectAllowed = "move";
  });
  root.addEventListener("dragover", (e) => {
    if (![...e.dataTransfer.types].includes("text/bf-pane")) return;
    e.preventDefault();
    root.classList.add("drop-target");
  });
  root.addEventListener("dragleave", () => root.classList.remove("drop-target"));
  root.addEventListener("drop", (e) => {
    root.classList.remove("drop-target");
    const from = e.dataTransfer.getData("text/bf-pane");
    if (!from || from === info.id) return;
    e.preventDefault();
    const order = ps.order.slice();
    const a = order.indexOf(from);
    const b = order.indexOf(info.id);
    if (a < 0 || b < 0) return;
    [order[a], order[b]] = [order[b], order[a]];
    ps.order = order;
    bf.term.reorder(ps.path, order);
    render();
  });
  t = { root, host, title, when, lock, play, kind, cover, btnMax, term: null, fit: null, waiting: false, opened: false, lastSize: "" };
  T.set(info.id, t);
  updatePaneHead(info);
  return t;
}

function openTerm(info) {
  const t = T.get(info.id);
  if (!t || t.opened || !t.root.isConnected) {
    if (t && t.opened) fitPane(info.id);
    return;
  }
  t.opened = true;
  const term = new Terminal({
    fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
    fontSize: info.fontSize || state.settings.fontSize || 13,
    lineHeight: 1.15,
    cursorBlink: true,
    scrollback: 8000,
    allowProposedApi: true,
    macOptionIsMeta: true,
    theme: XTERM_THEME,
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(t.host);
  t.term = term;
  t.fit = fit;
  term.onData((d) => bf.term.write(info.id, d));
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown") return true;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && !e.shiftKey && k === "c" && term.hasSelection()) {
      bf.clipboard.write(term.getSelection());
      term.clearSelection();
      return false;
    }
    if (e.ctrlKey && k === "v") return false; // le collage passe par l'événement « paste »
    if (e.ctrlKey && k === "k") return false; // palette
    if (isAgentShortcut(e)) return false; // raccourcis « ajouter un agent »
    if (e.shiftKey && e.key === "Enter") {
      bf.term.write(info.id, "\x1b\r"); // nouvelle ligne dans Claude Code / Codex
      return false;
    }
    return true;
  });
  t.host.addEventListener("contextmenu", async (e) => {
    e.preventDefault();
    if (term.hasSelection()) {
      await bf.clipboard.write(term.getSelection());
      term.clearSelection();
      toast("Copié.", "success", 1500);
    } else {
      const text = await bf.clipboard.read();
      if (text) term.paste(text);
    }
  });
  new ResizeObserver(() => fitPane(info.id)).observe(t.host);
  fitPane(info.id);
  // Réaffiche l'historique déjà produit, puis le direct.
  t.waiting = true;
  bf.term
    .buffer(info.id)
    .then((buf) => {
      if (buf) term.write(buf);
    })
    .catch(() => {})
    .finally(() => {
      t.waiting = false;
    });
  const ps = state.P.get(info.project);
  if (ps && ps.focused === info.id) term.focus();
}

function fitPane(id) {
  const t = T.get(id);
  if (!t || !t.term || !t.root.isConnected || t.host.clientWidth < 20 || t.host.clientHeight < 20) return;
  try {
    t.fit.fit();
  } catch {
    return;
  }
  const size = `${t.term.cols}x${t.term.rows}`;
  if (size !== t.lastSize) {
    t.lastSize = size;
    bf.term.resize(id, t.term.cols, t.term.rows);
  }
}

function updatePaneHead(info) {
  const t = T.get(info.id);
  if (!t) return;
  t.kind.replaceChildren(h("span", { style: { color: info.color } }, icon("terminal", 13)), h("span", {}, info.label), h("span", { class: "num" }, `#${info.num}`));
  t.title.textContent = info.title || (info.status === "running" ? "Nouvelle tâche" : "");
  t.title.title = info.title || "";
  let status;
  if (info.attention) status = [h("span", { class: "dot warn" }), "attend ta réponse"];
  else if (info.busy) status = [h("span", { class: "dot busy" }), "travaille…"];
  else if (info.status === "paused") status = [h("span", { class: "dot" }), "en pause"];
  else if (info.status === "exited") status = [h("span", { class: "dot err" }), "arrêté"];
  else if (info.lastDoneAt) status = [h("span", { class: "dot ok" }), h("span", { "data-ago": info.lastDoneAt }, timeAgo(info.lastDoneAt))];
  else status = [h("span", { "data-ago": info.createdAt }, timeAgo(info.createdAt))];
  t.when.replaceChildren(...status);
  // Fichiers réservés par cet agent (personne d'autre ne peut les modifier tant qu'il travaille).
  const reserved = info.reserved || [];
  t.lock.hidden = !reserved.length;
  t.lock.replaceChildren(icon("lock", 12), String(reserved.length));
  t.lock.title = reserved.length ? ["Réservé par cet agent jusqu'à la fin de sa tâche :", ...reserved].join("\n") : "";
  // Playtest Roblox Studio : contour bleu pour l'agent qui a Studio, numéro de file pour ceux qui attendent.
  t.root.classList.toggle("playtest", !!info.playtest);
  if (info.playtest) {
    t.play.hidden = false;
    t.play.className = "play-badge on";
    t.play.replaceChildren(icon("play", 10), "Playtest");
    t.play.title = "Cet agent a lancé le jeu dans Roblox Studio. Les autres attendent qu'il ait fini.";
  } else if (info.playtestQueue) {
    t.play.hidden = false;
    t.play.className = "play-badge wait";
    t.play.replaceChildren(icon("studio", 11), `Studio · n°${info.playtestQueue}`);
    t.play.title = `Attend Roblox Studio (n°${info.playtestQueue} dans la file). Il sera prévenu dès que c'est son tour.`;
  } else t.play.hidden = true;
  t.root.classList.toggle("busy", !!info.busy);
  t.root.classList.toggle("attention", !!info.attention);
  const ps = state.P.get(info.project);
  t.root.classList.toggle("focused", !!ps && ps.focused === info.id);
  t.btnMax.replaceChildren(icon(ps && ps.maximized === info.id ? "minimize" : "maximize", 14));
  // Panneau en pause / arrêté
  if (info.status === "paused" || info.status === "exited") {
    t.cover.hidden = false;
    t.cover.replaceChildren(
      h(
        "div",
        { class: "box" },
        h("b", {}, info.status === "paused" ? "En pause" : "Agent arrêté"),
        info.resumable ? h("span", { class: "faint", style: { fontSize: "12px" } }, "La conversation reprendra là où elle s'était arrêtée.") : null,
        h("button", { class: "btn primary small", onclick: () => resumePane(info.id) }, icon("play", 12), info.status === "paused" ? "Reprendre" : "Relancer"),
      ),
    );
  } else t.cover.hidden = true;
}


async function replacePane(ps, id, type) {
  const r = await safe(() => bf.term.replace(id, type));
  if (!r) return;
  ps.panes.set(r.pane.id, r.pane);
  ps.order = r.order;
  ps.focused = r.pane.id;
  render();
  setTimeout(() => focusPane(r.pane.id), 150);
}


function setFocused(ps, id) {
  if (ps.focused === id) return;
  const prev = ps.focused;
  ps.focused = id;
  for (const x of [prev, id]) {
    const t = T.get(x);
    if (t) t.root.classList.toggle("focused", x === id);
  }
}

function focusPane(id) {
  const t = T.get(id);
  if (t && t.term) t.term.focus();
  else setTimeout(() => T.get(id) && T.get(id).term && T.get(id).term.focus(), 120);
}

function toggleMax(ps, id) {
  ps.maximized = ps.maximized === id ? null : id;
  render();
  setTimeout(() => focusPane(id), 50);
}

async function zoomPane(id, delta) {
  const t = T.get(id);
  if (!t || !t.term) return;
  const size = Math.max(9, Math.min(24, t.term.options.fontSize + delta));
  t.term.options.fontSize = size;
  fitPane(id);
  bf.term.set(id, { fontSize: size });
}

async function restartPane(id) {
  const t = T.get(id);
  if (t && t.term) t.term.reset();
  await safe(() => bf.term.restart(id));
}

async function resumePane(id) {
  const t = T.get(id);
  if (t && t.term) {
    t.term.reset();
    t.lastSize = "";
    fitPane(id);
  }
  await safe(() => bf.term.resume(id));
  focusPane(id);
}

async function closePane(ps, id) {
  const p = ps.panes.get(id);
  if (p && p.busy && !(await confirmDialog("Fermer cet agent ?", "Il est en train de travailler. Sa tâche sera interrompue.", "Fermer", true))) return;
  await safe(() => bf.term.close(id));
}

function dropPane(ps, id) {
  const t = T.get(id);
  if (t) {
    if (t.term) t.term.dispose();
    t.root.remove();
    T.delete(id);
  }
  ps.panes.delete(id);
  ps.order = ps.order.filter((x) => x !== id);
  if (ps.maximized === id) ps.maximized = null;
  if (ps.focused === id) ps.focused = null;
}

function detachPanes() {
  /* Les terminaux restent vivants hors de la page ; ils sont recollés au retour sur la vue Agents. */
}

async function addAgent(ps, type, opts = {}) {
  const info = await safe(() => bf.term.create(ps.path, { type, session: ps.session, prompt: opts.prompt || "", title: opts.title || "" }));
  if (!info) return null;
  ps.panes.set(info.id, info);
  if (!ps.order.includes(info.id)) ps.order.push(info.id);
  if (opts.stay) {
    // L'agent travaille en arrière-plan : on reste sur la page actuelle.
    renderTabs();
    renderToolbar();
    return info;
  }
  ps.view = "agents";
  ps.maximized = null;
  ps.focused = info.id;
  if (state.active !== ps.path) state.active = ps.path;
  render();
  setTimeout(() => focusPane(info.id), 150);
  return info;
}

/** Lance un agent Claude (ou l'agent par défaut) avec une mission. */
function launchMission(ps, prompt, title) {
  return addAgent(ps, defaultAgentType(), { prompt, title });
}

async function pauseAll(ps) {
  const data = await safe(() => bf.term.pauseProject(ps.path));
  if (!data) return;
  for (const p of data.panes) ps.panes.set(p.id, p);
  data.panes.forEach(updatePaneHead);
  toast("Agents en pause. Reprends-les quand tu veux.", "info");
  renderTabs();
  renderToolbar();
}

async function resumeAll(ps) {
  for (const id of ps.order) {
    const t = T.get(id);
    if (t && t.term) t.term.reset();
  }
  const data = await safe(() => bf.term.resumeProject(ps.path));
  if (!data) return;
  for (const p of data.panes) ps.panes.set(p.id, p);
  render();
}

/** Écrit du texte dans l'agent actif (ou le premier agent qui tourne). */
function typeIntoAgent(ps, text) {
  let id = ps.focused && ps.panes.get(ps.focused) && ps.panes.get(ps.focused).status === "running" ? ps.focused : null;
  if (!id) {
    const p = sessionPanes(ps).find((x) => x.status === "running" && x.type !== "shell") || [...ps.panes.values()].find((x) => x.status === "running");
    id = p && p.id;
  }
  if (!id) {
    toast("Aucun agent actif : lance d'abord un agent.", "error");
    return false;
  }
  bf.term.write(id, text);
  const p = ps.panes.get(id);
  ps.session = p.session;
  ps.view = "agents";
  render();
  focusPane(id);
  return true;
}

async function mentionMenu(anchor, ps, id) {
  ps.focused = id;
  const [assets, notes] = await Promise.all([bf.assets.list(ps.path).catch(() => []), bf.notes.list(ps.path).catch(() => [])]);
  const items = [];
  if (notes.length) items.push({ label: "Notes", section: true }, ...notes.slice(0, 8).map((n) => ({ label: n.title, icon: "note", onclick: () => typeIntoAgent(ps, `@notes/${n.file} `) })));
  if (assets.length) items.push({ label: "Assets", section: true }, ...assets.slice(0, 12).map((a) => ({ label: a.name, icon: a.kind === "image" ? "image" : a.kind === "model" ? "cube" : "music", onclick: () => typeIntoAgent(ps, `@assets/${a.rel} `) })));
  if (!items.length) items.push({ label: "Aucune note ni asset pour l'instant", disabled: true });
  openMenu(anchor, items, "right");
}

/* ---------- événements des terminaux ---------- */
function onTermEvent(ev) {
  if (ev.type === "data") {
    const t = T.get(ev.id);
    if (t && t.term && !t.waiting) t.term.write(ev.data);
    return;
  }
  if (ev.type === "pane") {
    const info = ev.pane;
    const ps = state.P.get(info.project);
    if (!ps) return;
    const known = ps.panes.has(info.id);
    const prev = ps.panes.get(info.id);
    ps.panes.set(info.id, info);
    if (!known) {
      ps.order.push(info.id);
      if (state.active === ps.path && ps.view === "agents") render();
    } else updatePaneHead(info);
    if (!prev || prev.busy !== info.busy || prev.status !== info.status || prev.attention !== info.attention || prev.playtest !== info.playtest || prev.playtestQueue !== info.playtestQueue) {
      renderTabs();
      if (state.active === ps.path) renderToolbar();
    }
    // Un agent du créateur de sons ou d'effets a fini : on met à jour la page Assets.
    const makerJob = ((ps.soundJobs || []).some((j) => j.pane === info.id) ? "sound" : null) || ((ps.fxJobs || []).some((j) => j.pane === info.id) ? "fx" : null);
    if (makerJob && state.active === ps.path && ps.view === "assets") {
      if (prev && prev.busy && !info.busy && ps.reloadAssets) ps.reloadAssets();
      if (ps.refreshSoundJobs) ps.refreshSoundJobs();
      if (ps.refreshFxJobs) ps.refreshFxJobs();
    }
    return;
  }
  if (ev.type === "user-play") {
    const was = state.userPlay && state.userPlay.playing;
    state.userPlay = { playing: ev.playing, place: ev.place };
    if (ev.playing && !was) {
      const working = [...state.P.values()].some((ps) => [...ps.panes.values()].some((p) => p.busy));
      if (working) toast("Tu testes le jeu : les agents continuent à coder, sans toucher à ta partie. Relance le test pour voir leurs changements.", "info", 6000);
    }
    renderToolbar();
    return;
  }
  if (ev.type === "playtest-turn") {
    toast(`Roblox Studio est libre : c'est au tour de ${ev.pane.label} #${ev.pane.num} de lancer le jeu.`, "info", 5000);
    return;
  }
  if (ev.type === "conflict") {
    // Un agent a voulu toucher ce qu'un autre agent utilise : il a été arrêté à temps.
    const p = ev.pane;
    const t = T.get(p.id);
    if (t) {
      t.root.classList.add("conflict");
      setTimeout(() => t.root.classList.remove("conflict"), 2500);
    }
    if (/L'utilisateur est en train de tester le jeu/.test(ev.reason)) {
      toast(`${p.label} #${p.num} voulait utiliser Studio pendant ton test : il continue à coder et le fera après.`, "info", 5000);
      return;
    }
    if (/désactivé le lancement du jeu/.test(ev.reason)) {
      toast(`${p.label} #${p.num} voulait lancer le jeu : c'est désactivé dans les Réglages. Il vérifie son travail autrement.`, "info", 6000);
      return;
    }
    const by = (ev.reason.match(/(?:par|pour|tour de) ((?:Claude Code|Freebuff|Antigravity|Codex|OpenCode|Grok CLI|Qwen Code|Terminal) #\d+)/) || [])[1];
    const pos = (ev.reason.match(/n°(\d+) dans la file/) || [])[1];
    let detail;
    if (/c'est au tour de/.test(ev.reason)) detail = `Studio est réservé à ${by || "l'agent suivant"}, qui attendait avant lui`;
    else if (/playtest/.test(ev.reason)) detail = `Roblox Studio est en playtest${by ? ` pour ${by}` : ""}`;
    else {
      const file = (ev.reason.match(/^Le fichier (\S+)/) || [])[1] || "un fichier";
      detail = `${file} est en cours de modification${by ? ` par ${by}` : ""}`;
    }
    toast(`${p.label} #${p.num} attend son tour${pos ? ` (n°${pos} pour Studio)` : ""} : ${detail}. Il avance sur autre chose en attendant.`, "info", 6000);
    return;
  }
  if (ev.type === "closed") {
    for (const ps of state.P.values()) {
      if (ps.panes.has(ev.id)) {
        dropPane(ps, ev.id);
        if (state.active === ps.path) render();
        else renderTabs();
      }
    }
  }
}
