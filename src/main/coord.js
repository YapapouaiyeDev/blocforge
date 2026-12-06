const fs = require("fs");
const path = require("path");
const { writeJson } = require("./util");

/**
 * Coordination entre agents qui travaillent en même temps sur un même jeu.
 *
 * - Verrous : un fichier modifié par un agent lui est réservé jusqu'à la fin de sa tâche.
 *   Un autre agent qui veut le modifier est refusé (hook PreToolUse) avec une explication.
 *   Même chose pour le playtest Roblox Studio (un seul à la fois).
 * - Contexte : à chaque message, l'agent reçoit la liste des autres agents actifs,
 *   leur tâche et leurs fichiers (hook UserPromptSubmit).
 * - Suivi : les fichiers modifiés par chaque agent pendant sa tâche, pour que la
 *   sauvegarde automatique ne contienne que ses changements.
 *
 * L'état est aussi écrit dans .blocforge/agents.json pour les agents sans hooks
 * (Freebuff, Antigravity, Codex, OpenCode), qui le lisent grâce aux consignes d'AGENTS.md.
 */

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const PLAYTEST = "studio:playtest";

let paneInfo = () => null; // id -> infos du panneau (label, num, title, project, busy, status)
let onChange = () => {}; // (project) : l'état du playtest a changé (mise à jour de l'interface)
let onFreed = () => {}; // (project, paneId) : Studio est libre et c'est au tour de cet agent
const queues = new Map(); // project -> [paneId] : file d'attente du playtest
const turnFor = new Map(); // project -> { pane, until } : priorité du premier de la file quand Studio se libère
const notices = new Map(); // paneId -> message à transmettre à l'agent au prochain hook
const PRIORITY_MS = 90_000;
const claims = new Map(); // project -> Map(clé ressource -> { pane, rel, since })
const touched = new Map(); // pane -> Set(chemins relatifs modifiés pendant la tâche)

function init(opts) {
  paneInfo = opts.paneInfo;
  if (opts.onChange) onChange = opts.onChange;
  if (opts.onFreed) onFreed = opts.onFreed;
}

/* ---------- playtest Roblox Studio : un agent à la fois, file d'attente ---------- */
function queueOf(project) {
  if (!queues.has(project)) queues.set(project, []);
  return queues.get(project);
}

function playtestHolder(project) {
  const c = (claims.get(project) || new Map()).get(PLAYTEST);
  return c ? c.pane : null;
}

/** Place dans la file (1 = le prochain), ou 0 si l'agent n'attend pas. */
function queuePosition(paneId, project) {
  return queueOf(project).indexOf(paneId) + 1;
}

/** Studio vient d'être libéré : on donne la main au premier de la file. */
function playtestFreed(project) {
  const q = queueOf(project);
  // Les agents fermés ou en pause quittent la file.
  for (let i = q.length - 1; i >= 0; i--) {
    const o = paneInfo(q[i]);
    if (!o || o.status !== "running") q.splice(i, 1);
  }
  const next = q[0];
  if (next) {
    turnFor.set(project, { pane: next, until: Date.now() + PRIORITY_MS });
    onFreed(project, next);
  } else turnFor.delete(project);
  writeState(project);
  onChange(project);
}

/** Message en attente pour cet agent (« c'est ton tour »…), retiré une fois lu. */
function takeNotice(paneId) {
  const n = notices.get(paneId);
  notices.delete(paneId);
  return n || null;
}

function notify(paneId, text) {
  notices.set(paneId, text);
}

/** L'agent quitte la file (fermé, en pause). */
function forget(paneId, project) {
  for (const [pr, q] of queues) {
    if (project && pr !== project) continue;
    const i = q.indexOf(paneId);
    if (i >= 0) {
      q.splice(i, 1);
      writeState(pr);
      onChange(pr);
    }
  }
  notices.delete(paneId);
}

function key(project, file) {
  const abs = path.resolve(project, file);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

function rel(project, file) {
  return path.relative(project, path.resolve(project, file)).replace(/\\/g, "/");
}

function projectClaims(project) {
  if (!claims.has(project)) claims.set(project, new Map());
  return claims.get(project);
}

function who(paneId) {
  const p = paneInfo(paneId);
  if (!p) return "un autre agent";
  return `${p.label} #${p.num}${p.title ? ` (tâche : « ${p.title} »)` : ""}`;
}

/** Ressource visée par un appel d'outil : un fichier du projet, le playtest Studio, ou rien. */
function resourceOf(project, tool, input) {
  input = input || {};
  if (EDIT_TOOLS.has(tool)) {
    const file = input.file_path || input.notebook_path;
    if (typeof file !== "string" || !file) return null;
    const r = rel(project, file);
    if (r.startsWith("..")) return null; // hors du projet : pas de verrou
    if (/^(\.blocforge|node_modules|out|include)\//.test(r)) return null;
    return { key: key(project, file), rel: r, label: r, kind: "file" };
  }
  if (/start_stop_play$/.test(tool || "") && input.is_start === true) return { key: PLAYTEST, rel: null, label: "le playtest Roblox Studio", kind: "playtest" };
  return null;
}

/* ---------- l'utilisateur teste lui-même le jeu dans Studio ---------- */
let userPlay = { playing: false, place: null };
// Outils Studio qui ne font que lire : permis pendant le test de l'utilisateur.
const STUDIO_READONLY = /__(search_game_tree|inspect_instance|script_read|script_grep|script_search|get_console_output|get_studio_state|list_roblox_studios|list_roblox_skills|get_roblox_skill|list_plugin_actions|search_asset|http_get|wait_job_finished|store_image|screen_capture|submit_feedback|studio_status|get_tree|find_instances|get_properties|get_selection|list_scripts|read_script|grep_scripts|get_camera|list_studio_plugins|plugin_windows|reload_custom_tools)$/;
// Les deux serveurs MCP Roblox : le MCP officiel de Studio et celui de BloxForge (plugin + pont local).
const STUDIO_MCP = /^mcp__.*(roblox|bloxforge-studio)__/i;

function setUserPlay(s) {
  userPlay = { playing: !!(s && s.playing), place: (s && s.place) || null };
}

/** Studio est en test et ce n'est pas un agent qui l'a lancé : c'est l'utilisateur qui joue. */
function userPlaying() {
  if (!userPlay.playing) return false;
  for (const m of claims.values()) if (m.has(PLAYTEST)) return false;
  return true;
}

const USER_PLAY_LINE = () =>
  `L'utilisateur est en train de tester le jeu dans Roblox Studio${userPlay.place ? ` (${userPlay.place})` : ""}. Continue à coder dans les fichiers du projet (tes changements arriveront dans Studio et il les verra à son prochain test), mais pendant son test : n'utilise que les outils Studio qui lisent (console, arborescence, lecture de scripts), ne modifie pas la scène ni les scripts dans Studio, n'envoie pas d'entrées clavier/souris et ne lance/n'arrête pas le jeu.`;

function userPlayBlock(tool) {
  if (!userPlaying() || !STUDIO_MCP.test(tool || "") || STUDIO_READONLY.test(tool)) return null;
  if (/start_stop_play$/.test(tool))
    return `L'utilisateur est en train de tester le jeu dans Studio : ne lance pas et n'arrête pas le jeu, c'est sa partie. Continue à coder dans les fichiers ; BloxForge te préviendra quand il aura fini.`;
  return `L'utilisateur est en train de tester le jeu dans Studio : cette action modifierait sa partie en cours (et serait perdue à la fin du test). Ne touche pas à Studio pour l'instant : continue à coder dans les fichiers du projet, et refais cette action quand BloxForge te dira que son test est fini.`;
}

/** Appel Studio d'un agent qu'on ne peut pas identifier (filtre lancé hors d'un panneau) : règles générales. */
function gateExternal(tool, input) {
  const block = userPlayBlock(tool);
  if (block) return block;
  if (/start_stop_play$/.test(tool || "") && input && input.is_start === true && !playtestAllowed()) return PLAYTEST_OFF;
  return null;
}

/** Réglage « Les agents peuvent lancer le jeu » (désactivé par défaut). */
function playtestAllowed() {
  try {
    return require("./settings").get().allowPlaytest === true;
  } catch {
    return false;
  }
}
const PLAYTEST_OFF =
  "L'utilisateur a désactivé le lancement du jeu par les agents dans BloxForge : ne lance pas de playtest et ne réessaie pas. Vérifie ton travail autrement (compilation, relecture du code, console et captures de Studio en mode édition), puis dis à l'utilisateur en une ou deux phrases ce qu'il doit tester lui-même dans le jeu.";
const PLAYTEST_OFF_SHORT = "Ne lance pas le jeu (pas de playtest dans Studio) : l'utilisateur l'a désactivé dans BloxForge. Vérifie autrement (compilation, code, console et captures en mode édition) et dis-lui ce qu'il doit tester lui-même.";

/** Hook PreToolUse : null = autorisé, sinon raison du refus (envoyée à l'agent). */
function beforeTool(paneId, project, tool, input) {
  const block = userPlayBlock(tool);
  if (block) return block;
  const res = resourceOf(project, tool, input);
  if (!res) return null;
  const map = projectClaims(project);
  const owner = map.get(res.key);
  if (res.kind === "playtest") {
    if (!playtestAllowed()) return PLAYTEST_OFF;
    return beforePlaytest(paneId, project, res, map, owner);
  }
  if (owner && owner.pane !== paneId) {
    const o = paneInfo(owner.pane);
    // Verrou d'un agent fermé, en pause ou qui a fini : on le libère.
    if (!o || o.status !== "running" || !o.busy) map.delete(res.key);
    else
      return `Le fichier ${res.label} est en train d'être modifié par ${who(owner.pane)}. Pour ne pas mélanger vos changements, ne le modifie pas maintenant : avance sur une autre partie de ta tâche, puis réessaie plus tard (relis le fichier avant de le modifier, il aura changé). Si ta tâche dépend vraiment de ce fichier, explique-le à l'utilisateur.`;
  }
  map.set(res.key, { pane: paneId, rel: res.rel, label: res.label, kind: res.kind, since: Date.now() });
  writeState(project);
  return null;
}

function beforePlaytest(paneId, project, res, map, owner) {
  const q = queueOf(project);
  if (owner && owner.pane !== paneId) {
    const o = paneInfo(owner.pane);
    if (o && o.status === "running") return waitInQueue(paneId, project, `Roblox Studio est en playtest pour ${who(owner.pane)}.`);
    map.delete(PLAYTEST); // ancien détenteur fermé ou en pause
  }
  // Studio est libre, mais il est peut-être réservé au premier de la file.
  const turn = turnFor.get(project);
  const turnAgent = turn && paneInfo(turn.pane);
  if (turn && turn.pane !== paneId && turn.until > Date.now() && turnAgent && turnAgent.status === "running")
    return waitInQueue(paneId, project, `Studio vient de se libérer et c'est au tour de ${who(turn.pane)}, qui attendait avant toi.`);
  // C'est bon : l'agent prend Studio et quitte la file.
  turnFor.delete(project);
  const i = q.indexOf(paneId);
  if (i >= 0) q.splice(i, 1);
  notices.delete(paneId);
  map.set(PLAYTEST, { pane: paneId, rel: null, label: res.label, kind: "playtest", since: Date.now() });
  writeState(project);
  onChange(project);
  return null;
}

function waitInQueue(paneId, project, why) {
  const q = queueOf(project);
  if (!q.includes(paneId)) q.push(paneId);
  writeState(project);
  onChange(project);
  const pos = q.indexOf(paneId) + 1;
  return `${why} Un seul playtest à la fois. Tu es n°${pos} dans la file d'attente : BloxForge te préviendra dès que Studio sera libre pour toi, inutile de réessayer en boucle. En attendant, avance sur le reste de ta tâche (code, vérification avec npx rbxtsc…) ; si tu n'as plus rien d'autre à faire, termine ton message en disant que tu attends Studio.`;
}

/** Hook PostToolUse : mémorise les fichiers modifiés, libère le playtest quand il s'arrête. */
function afterTool(paneId, project, tool, input) {
  input = input || {};
  if (EDIT_TOOLS.has(tool)) {
    const file = input.file_path || input.notebook_path;
    if (typeof file === "string" && file) {
      const r = rel(project, file);
      if (!r.startsWith("..")) {
        if (!touched.has(paneId)) touched.set(paneId, new Set());
        touched.get(paneId).add(r);
      }
    }
  } else if (/start_stop_play$/.test(tool || "") && input.is_start === false) {
    const map = projectClaims(project);
    const c = map.get(PLAYTEST);
    if (c && c.pane === paneId) {
      map.delete(PLAYTEST);
      playtestFreed(project);
    }
  }
}

/** Fichiers modifiés par l'agent pendant sa tâche (puis remise à zéro). */
function takeTouched(paneId) {
  const s = touched.get(paneId);
  touched.delete(paneId);
  return s ? [...s] : [];
}

/** Libère tout ce que l'agent avait réservé (fin de tâche, pause, fermeture). */
function release(paneId, project) {
  const projectsToScan = project ? [project] : [...claims.keys()];
  for (const pr of projectsToScan) {
    const map = claims.get(pr);
    if (!map) continue;
    let changed = false;
    const hadPlaytest = !!map.get(PLAYTEST) && map.get(PLAYTEST).pane === paneId;
    for (const [k, c] of map) if (c.pane === paneId) (map.delete(k), (changed = true));
    if (hadPlaytest) playtestFreed(pr);
    else if (changed) writeState(pr);
  }
}

function claimsOf(paneId, project) {
  const map = claims.get(project);
  if (!map) return [];
  return [...map.values()].filter((c) => c.pane === paneId).map((c) => c.label);
}

/** Texte ajouté au message de l'utilisateur : ce que font les autres agents en ce moment. */
function contextFor(paneId, project, others) {
  const lines = others
    .filter((o) => o.id !== paneId && o.status === "running" && (o.busy || claimsOf(o.id, project).length))
    .map((o) => {
      const files = claimsOf(o.id, project).filter((f) => !/playtest/.test(f));
      return `- ${o.label} #${o.num}${o.title ? ` — « ${o.title} »` : ""}${files.length ? ` — fichiers réservés : ${files.slice(0, 12).join(", ")}${files.length > 12 ? "…" : ""}` : ""}`;
    });
  const holder = playtestHolder(project);
  const pos = queuePosition(paneId, project);
  let studio = "";
  if (!playtestAllowed()) studio = PLAYTEST_OFF_SHORT;
  else if (holder && holder !== paneId)
    studio = `Roblox Studio est en ce moment en playtest pour ${who(holder)} : ne lance pas de playtest tant qu'il n'a pas fini${pos ? ` (tu es n°${pos} dans la file, BloxForge te préviendra)` : ""}.`;
  else if (holder === paneId)
    studio = "C'est toi qui as Roblox Studio en playtest : arrête-le (start_stop_play avec is_start: false) dès que tu as fini de tester, les autres agents attendent.";
  if (userPlaying()) studio = studio ? `${USER_PLAY_LINE()} ${studio}` : USER_PLAY_LINE();
  const plugins = pluginsText();
  if (!lines.length) return studio || plugins ? [studio ? `[BloxForge] ${studio}` : "[BloxForge]", plugins].filter(Boolean).join("\n") : "";
  return [
    "[BloxForge] D'autres agents travaillent en ce moment sur ce même jeu :",
    ...lines,
    ...(studio ? [studio] : []),
    "Ne modifie pas leurs fichiers réservés (BloxForge refusera la modification). Si ta tâche les touche, fais d'abord le reste et réessaie à la fin. Évite aussi de refaire ce qu'ils sont en train de faire. Si la compilation échoue dans un fichier qui n'est pas le tien, ce n'est pas à toi de le corriger : signale-le simplement.",
    ...(plugins ? [plugins] : []),
  ].join("\n");
}

/* ---------- plugins Studio choisis par l'utilisateur ---------- */
function chosenPlugins() {
  try {
    const list = require("./settings").get().studioPlugins;
    return Array.isArray(list) ? list.filter((x) => x && x.name) : [];
  } catch {
    return [];
  }
}

/** Plugins que l'utilisateur autorise, avec ses notes et la façon de s'en servir. */
function pluginsText() {
  const list = chosenPlugins();
  if (!list.length) return "";
  return [
    "Plugins Roblox Studio que l'utilisateur te permet d'utiliser pour finir ta tâche (n'utilise pas les autres) :",
    ...list.map((x) => `- ${x.name}${x.note ? ` : ${x.note}` : ""}`),
    'Comment t\'en servir : le plus simple est une directive dans un script du projet — \`-- @plugin "Nom du plugin" open\` (ou close, toggle, list) pour ouvrir/fermer sa fenêtre, \`-- @plugin "Nom du plugin" set Chemin/Du/Controle=64\` pour remplir ses champs — puis exécute-la avec l\'outil MCP run_directives. Sinon, outil execute_luau : ouvre sa fenêtre en mettant Enabled = true sur le widget de game:GetService("PluginGuiService") dont le Title commence par son nom ; lis ce qu\'elle affiche (GetDescendants, propriétés Text) ; travaille aussi sur ce que le plugin crée dans la scène. Tu ne peux pas cliquer dans un plugin : si un clic est nécessaire, ouvre la fenêtre et demande à l\'utilisateur exactement sur quoi cliquer, puis vérifie le résultat. Referme les fenêtres que tu as ouvertes.',
  ].join("\n");
}

/** État lisible par les agents sans hooks (consignes dans AGENTS.md). */
function writeState(project) {
  const map = claims.get(project) || new Map();
  const byPane = new Map();
  for (const c of map.values()) {
    if (!byPane.has(c.pane)) byPane.set(c.pane, []);
    byPane.get(c.pane).push(c.label);
  }
  const name = (id) => {
    const p = paneInfo(id) || {};
    return `${p.label || "Agent"} #${p.num || "?"}`;
  };
  const agents = [...byPane.entries()].map(([id, files]) => ({ agent: name(id), task: (paneInfo(id) || {}).title || "", reserved: files }));
  const holder = playtestHolder(project);
  const studio = { playtestAllowed: playtestAllowed(), userPlaying: userPlaying(), plugins: chosenPlugins(), playtestBy: holder ? name(holder) : null, queue: queueOf(project).map(name) };
  try {
    if (fs.existsSync(path.join(project, ".blocforge"))) writeJson(path.join(project, ".blocforge", "agents.json"), { updatedAt: new Date().toISOString(), studio, agents });
  } catch {}
}

module.exports = { init, playtestHolder, queuePosition, takeNotice, notify, forget, beforeTool, afterTool, takeTouched, release, claimsOf, contextFor, playtestAllowed, PLAYTEST_OFF_SHORT, writeState, setUserPlay, userPlaying, USER_PLAY_LINE, gateExternal, pluginsText, EDIT_TOOLS };
