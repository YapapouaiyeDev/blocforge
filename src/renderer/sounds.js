"use strict";
/* =====================================================================
 * Créateur de sons : l'utilisateur décrit le son (quoi, contexte, style),
 * BloxForge en fait un prompt précis et l'envoie à un nouvel agent.
 * Le prompt s'appuie sur le catalogue des effets (.blocforge/fx.md) :
 * identité du jeu, sons déjà là, rôles et volumes — pour une cohérence totale.
 * ===================================================================== */

const SOUND_KINDS = [
  { id: "sfx", label: "Effet sonore", icon: "volume", dir: "sounds" },
  { id: "ui", label: "Interface", icon: "grid", dir: "sounds" },
  { id: "ambience", label: "Ambiance", icon: "globe", dir: "sounds" },
  { id: "music", label: "Musique", icon: "music", dir: "music" },
];
const SOUND_STYLES = ["Cartoon", "Réaliste", "Rétro 8-bit", "Épique", "Doux", "Effrayant", "Futuriste", "Magique"];
const SOUND_LENGTHS = [
  { id: "short", label: "Très court", hint: "moins de 0,5 s" },
  { id: "medium", label: "Court", hint: "0,5 à 2 s" },
  { id: "long", label: "Long", hint: "3 à 8 s" },
  { id: "loop", label: "En boucle", hint: "boucle de 10 à 30 s sans coupure audible" },
];
const SOUND_ROLES = [
  { id: "feedback", label: "Action", hint: "pas, saut, ramassage, coup porté", volume: [0.35, 0.55], band: "300–2 000 Hz" },
  { id: "reward", label: "Récompense", hint: "argent, objet rare, niveau réussi", volume: [0.45, 0.65], band: "1 000–6 000 Hz" },
  { id: "impact", label: "Impact", hint: "explosion, dégât, collision", volume: [0.55, 0.8], band: "60–400 Hz + bruit" },
  { id: "danger", label: "Danger", hint: "alerte, vie basse, ennemi proche", volume: [0.5, 0.7], band: "200–900 Hz" },
  { id: "ui", label: "Interface", hint: "clic, menu, achat", volume: [0.25, 0.4], band: "800–3 000 Hz" },
  { id: "ambient", label: "Ambiance", hint: "fond sonore d'une zone", volume: [0.15, 0.3], band: "large, sans transitoires" },
];
const SOUND_EXAMPLES = [
  { what: "Une pièce qu'on ramasse", context: "Quand le joueur touche une pièce au sol, joué très souvent", kind: "sfx", length: "short", styles: ["Cartoon"], role: "reward" },
  { what: "Un clic de bouton", context: "Quand on clique sur un bouton du menu", kind: "ui", length: "short", styles: ["Doux"], role: "ui" },
  { what: "Fanfare de victoire", context: "Quand le joueur termine un niveau", kind: "sfx", length: "long", styles: ["Épique"], role: "reward" },
  { what: "Achat réussi", context: "Quand un achat dans la boutique est validé", kind: "ui", length: "medium", styles: ["Cartoon"], role: "ui" },
  { what: "Vent dans une forêt la nuit", context: "Fond sonore de la zone forêt", kind: "ambience", length: "loop", styles: ["Effrayant"], role: "ambient" },
  { what: "Musique de menu joyeuse", context: "Écran d'accueil du jeu", kind: "music", length: "loop", styles: ["Cartoon"], role: null },
];

function soundDraft(ps) {
  if (!ps.soundDraft) ps.soundDraft = { what: "", context: "", kind: "sfx", length: "short", styles: [], role: "", variants: 1, hookUp: false, agent: null, custom: null };
  return ps.soundDraft;
}

const roleForSound = (d, roles) => {
  if (d.kind === "music") return null;
  if (d.kind === "ui") return "ui";
  if (d.kind === "ambience") return "ambient";
  return d.role || "feedback";
};

/** Prompt envoyé à l'agent : tout ce qu'il faut pour produire LE bon son, cohérent avec le jeu. */
function buildSoundPrompt(d, catalog) {
  const kind = SOUND_KINDS.find((k) => k.id === d.kind) || SOUND_KINDS[0];
  const len = SOUND_LENGTHS.find((l) => l.id === d.length) || SOUND_LENGTHS[0];
  const dir = `assets/${kind.dir}`;
  const n = Math.max(1, Math.min(3, d.variants || 1));
  const roles = (catalog && catalog.roles) || SOUND_ROLES;
  const roleId = roleForSound(d, roles);
  const role = roles.find((r) => r.id === roleId) || null;
  const identity = (catalog && catalog.identity) || null;
  const effects = ((catalog && catalog.effects) || []).slice(0, 14);
  const sounds = ((catalog && catalog.sounds) || []).slice(0, 20);
  const alerts = ((catalog && catalog.warnings) || []).filter((w) => w.level !== "info").slice(0, 6);
  const lines = [
    "Tu es Lucette, la directrice sonore et visuelle du jeu. Un son réussi n'est pas un beau son isolé : c'est un son qui tombe au bon moment, qui ne masque pas les autres et qui ressemble à ceux déjà en place.",
    "",
    `Crée un son pour le jeu : ${d.what.trim() || "(à décrire)"}.`,
    "",
    "## Brief",
    `- Type : ${kind.label.toLowerCase()}${d.kind === "ui" ? " (interface : net et discret)" : ""}`,
    d.context.trim() ? `- Moment exact dans le jeu : ${d.context.trim()}` : null,
    role ? `- Rôle : ${role.label} (${role.hint}) — volume cible ${role.volume ? `${role.volume[0]}–${role.volume[1]}` : "0.35–0.6"}, fréquences ${role.band}` : null,
    d.styles.length ? `- Style : ${d.styles.join(", ").toLowerCase()}` : null,
    `- Durée : ${len.label.toLowerCase()} (${len.hint})`,
    n > 1 ? `- Fais ${n} variantes différentes pour éviter la répétition (suffixes _1, _2, _3), même intention, même volume perçu.` : null,
    "",
    "## Le jeu et ses sons (source de vérité : .blocforge/fx.md, outil MCP fx_catalog)",
    identity && identity.world ? `- Univers : ${identity.world}` : "- Univers : pas encore défini — déduis-le du jeu et propose une identité en une phrase dans ta réponse.",
    identity && identity.soundStyle && identity.soundStyle.length ? `- Style sonore déjà choisi : ${identity.soundStyle.join(", ")}` : null,
    identity && identity.colors && identity.colors.length ? `- Palette visuelle (pour que le son et le VFX aillent ensemble) : ${identity.colors.join(" ")}` : null,
    effects.length
      ? `- Effets déjà en place (ne les duplique pas ; un son proche doit leur ressembler) :\n${effects.map((e) => `  - ${e.id} — ${e.role} — ${e.when || "contexte à préciser"}${e.sound ? ` — son ${e.sound.file} (volume ${e.sound.volume})` : ""}`).join("\n")}`
      : "- Aucun effet enregistré : ce son sera la référence. Choisis une intention claire et tiens-la.",
    sounds.length ? `- Fichiers audio présents : ${sounds.map((s) => s.file).join(", ")}` : null,
    alerts.length ? `- Alertes de cohérence à ne pas aggraver : ${alerts.map((a) => a.message).join(" ")}` : null,
    "",
    "## Comment faire",
    "1. Cherche d'abord un son existant qui convient : `.blocforge/fx.md`, `_Bibliotheque/Effets-sonores`, `_Bibliotheque/Musique`, `assets/sounds`. Si oui, copie-le et dis-le : réutiliser un son déjà entendu dans le jeu rend le monde plus cohérent.",
    "2. Sinon, génère-le. Si tu as un outil ou un serveur MCP de génération audio, utilise-le. Sinon, synthèse procédurale : un script Node.js sans dépendance (oscillateurs, bruit, enveloppes ADSR, filtres, glissements de hauteur, couches superposées) qui écrit un WAV 44,1 kHz 16 bits. Range le script dans `.blocforge/sounds/` pour pouvoir le retoucher.",
    "3. Soigne le rendu : fondu d'entrée et de sortie (aucun clic), crête à -1 dBFS sans saturation, pas de silence inutile au début. " + (d.length === "loop" ? "La boucle doit se raccorder sans coupure (même phase au début et à la fin)." : "Un son court doit tenir en moins de 0,2 s avant d'être reconnaissable."),
    `4. Nomme le fichier en anglais, en minuscules, snake_case (par ex. coin_pickup.ogg) ; variantes _1 à _3. Si ffmpeg est installé, convertis en .ogg (format accepté par Roblox), sinon garde le .wav. Range dans ${dir}/.`,
    "5. Vérifie le fichier (durée, niveau de crête) avec un petit script, puisque tu ne peux pas l'écouter.",
    "6. Enregistre l'effet avec l'outil MCP `fx_register` : { id, when, role, sound: { file, volume, variants } } — même sans VFX pour l'instant. C'est ce qui garantit que le prochain effet réutilisera ce son au lieu d'en inventer un autre.",
    d.hookUp
      ? "7. Branche ensuite le son dans le jeu au bon moment (moment ci-dessus) : envoie-le sur Roblox si possible pour obtenir son ID (note-le dans assets/manifest.json), joue-le côté client avec le volume du rôle, et indique-moi le fichier de code modifié. Si l'effet a aussi un VFX, c'est le même `id` : décris-le dans fx_register."
      : "7. Ne modifie pas le code du jeu : crée seulement le son (et enregistre-le dans fx_register).",
    "",
    `Touche uniquement ${dir}/, .blocforge/sounds/ et le catalogue fx${d.hookUp ? " (et le code nécessaire pour jouer le son)" : ""}. À la fin, dis-moi en une ou deux phrases le nom du fichier, son rôle et à quoi il ressemble à l'écoute.`,
  ];
  return lines.filter((l) => l !== null).join("\n");
}

function soundAgentChoices() {
  return state.agentTypes.filter((t) => t.installed && t.id !== "shell");
}

/** Panneau « Créer un son » affiché en haut de la page Assets. */
function renderSoundMaker(ps, onLaunched) {
  const d = soundDraft(ps);
  const box = h("section", { class: "sound-maker" });
  let promptOpen = !!d.custom;
  let catalog = ps.fxData || null;

  const what = h("input", { class: "input", placeholder: "Ex. : une pièce qu'on ramasse, un clic de bouton, une explosion…", value: d.what });
  const context = h("input", { class: "input", placeholder: "Ex. : quand le joueur ramasse une pièce, joué très souvent", value: d.context });
  const promptArea = h("textarea", { class: "input mono sound-prompt", rows: 12, spellcheck: "false" });
  const promptWrap = h("div", { class: "sound-prompt-wrap", hidden: !promptOpen });
  const kindRow = h("div", { class: "chips" });
  const roleRow = h("div", { class: "chips" });
  const styleRow = h("div", { class: "chips" });
  const lenRow = h("div", { class: "chips" });
  const optRow = h("div", { class: "sound-opts" });
  const jobs = h("div", { class: "sound-jobs" });
  const sendBtn = h("button", { class: "btn primary", onclick: () => launch() }, icon("sparkles", 14), "Générer le son");
  const promptToggle = h("button", { class: "btn small ghost", onclick: () => togglePrompt() });

  const currentPrompt = () => (d.custom !== null && d.custom !== undefined ? d.custom : buildSoundPrompt(d, catalog));
  const refreshPrompt = () => {
    if (d.custom === null || d.custom === undefined) promptArea.value = buildSoundPrompt(d, catalog);
    sendBtn.disabled = !d.what.trim();
    promptToggle.replaceChildren(icon("eye", 13), promptOpen ? "Masquer le prompt" : "Voir le prompt");
  };
  const togglePrompt = () => {
    promptOpen = !promptOpen;
    promptWrap.hidden = !promptOpen;
    refreshPrompt();
  };
  const chip = (on, label, ic, onclick, title) => h("button", { class: `chip ${on ? "on" : ""}`, title, onclick }, ic ? icon(ic, 13) : null, label);

  const draw = () => {
    const roles = (catalog && catalog.roles) || SOUND_ROLES;
    kindRow.replaceChildren(...SOUND_KINDS.map((k) => chip(d.kind === k.id, k.label, k.icon, () => set({ kind: k.id, length: k.id === "music" || k.id === "ambience" ? "loop" : d.length === "loop" ? "short" : d.length }))));
    lenRow.replaceChildren(...SOUND_LENGTHS.map((l) => chip(d.length === l.id, l.label, null, () => set({ length: l.id }), l.hint)));
    styleRow.replaceChildren(...SOUND_STYLES.map((s) => chip(d.styles.includes(s), s, null, () => set({ styles: d.styles.includes(s) ? d.styles.filter((x) => x !== s) : [...d.styles, s] }))));
    const roleId = roleForSound(d, roles);
    roleRow.replaceChildren(
      ...roles.map((r) => {
        const active = d.role ? d.role === r.id : roleId === r.id;
        return chip(active, r.label, null, () => set({ role: r.id }), `${r.hint}${r.volume ? ` — volume ${r.volume[0]}–${r.volume[1]}, ${r.band}` : ""}`);
      }),
    );
    roleRow.parentElement.hidden = d.kind === "music";
    const agents = soundAgentChoices();
    if (!d.agent || !agents.some((a) => a.id === d.agent)) d.agent = agents.some((a) => a.id === defaultAgentType()) ? defaultAgentType() : agents[0] && agents[0].id;
    const agentSel = h("select", { class: "input small-select", onchange: (e) => (d.agent = e.target.value) }, ...agents.map((a) => h("option", { value: a.id, selected: a.id === d.agent ? true : null }, a.label)));
    const variantSel = h("select", { class: "input small-select", onchange: (e) => set({ variants: Number(e.target.value) }) }, ...[1, 2, 3].map((n) => h("option", { value: String(n), selected: d.variants === n ? true : null }, n === 1 ? "1 version" : `${n} variantes`)));
    optRow.replaceChildren(
      h("label", { class: "sound-opt" }, h("span", {}, "Agent"), agents.length ? agentSel : h("span", { class: "faint" }, "Aucun agent installé")),
      h("label", { class: "sound-opt" }, h("span", {}, "Versions"), variantSel),
      h("label", { class: "sound-opt check" }, h("input", { type: "checkbox", checked: d.hookUp ? true : null, onchange: (e) => set({ hookUp: e.target.checked }) }), h("span", {}, "Le brancher dans le jeu")),
    );
    drawJobs();
    refreshPrompt();
  };
  const set = (patch) => {
    Object.assign(d, patch);
    if (d.custom !== null && d.custom !== undefined) {
      d.custom = null; // un nouveau choix recalcule le prompt
      toast("Prompt recalculé avec tes nouveaux choix.", "info", 2500);
    }
    draw();
  };
  const drawJobs = () => {
    const list = (ps.soundJobs || []).filter((j) => ps.panes.has(j.pane)).slice(-6);
    jobs.hidden = !list.length;
    jobs.replaceChildren(
      ...list.map((j) => {
        const p = ps.panes.get(j.pane);
        const st = p.status !== "running" ? "Arrêté" : p.attention ? "Attend ta réponse" : p.busy ? "En cours…" : p.lastDoneAt ? "Terminé" : "Lancé (clique pour voir)";
        return h(
          "button",
          { class: `sound-job ${p.busy ? "busy" : ""}`, title: "Voir l'agent", onclick: () => ((ps.focused = p.id), (ps.session = p.session), setView("agents"), setTimeout(() => focusPane(p.id), 120)) },
          icon(p.busy ? "refresh" : "volume", 13),
          h("span", { class: "n" }, j.label),
          h("span", { class: "faint" }, `${p.label} #${p.num} · ${st}`),
        );
      }),
    );
  };

  what.addEventListener("input", () => ((d.what = what.value), refreshPrompt()));
  context.addEventListener("input", () => ((d.context = context.value), refreshPrompt()));
  promptArea.addEventListener("input", () => (d.custom = promptArea.value));
  const enter = (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey || e.target !== promptArea)) {
      e.preventDefault();
      launch();
    }
  };
  what.addEventListener("keydown", enter);
  context.addEventListener("keydown", enter);
  promptArea.addEventListener("keydown", (e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && (e.preventDefault(), launch()));

  async function launch() {
    if (!d.what.trim()) {
      what.focus();
      toast("Décris d'abord le son que tu veux.", "error");
      return;
    }
    if (!d.agent) {
      toast("Installe d'abord un agent (Claude Code, Freebuff, Codex…) depuis l'accueil.", "error");
      return;
    }
    const label = d.what.trim().slice(0, 40);
    sendBtn.disabled = true;
    const info = await addAgent(ps, d.agent, { prompt: currentPrompt(), title: `Son : ${label}`, stay: true });
    sendBtn.disabled = false;
    if (!info) return;
    ps.soundJobs = [...(ps.soundJobs || []), { pane: info.id, label }];
    toast(`${info.label} #${info.num} crée le son « ${label} ». Il apparaîtra ici dès qu'il est prêt.`, "success", 5000);
    // On vide le formulaire pour enchaîner un autre son, en gardant les réglages.
    Object.assign(d, { what: "", context: "", custom: null });
    what.value = "";
    context.value = "";
    draw();
    what.focus();
    if (onLaunched) onLaunched(info);
  }

  box.replaceChildren(
    h(
      "div",
      { class: "sound-head" },
      h("div", { class: "sound-title" }, icon("volume", 16), h("b", {}, "Créer un son"), h("span", { class: "faint" }, "Décris-le, un agent le génère et le range dans tes assets, au bon volume et au bon rôle.")),
      h("button", { class: "iconbtn", title: "Fermer", onclick: () => ((ps.soundOpen = false), ps.redrawAssets && ps.redrawAssets()) }, icon("close", 14)),
    ),
    h(
      "div",
      { class: "sound-grid" },
      h("label", { class: "field" }, h("span", {}, "Quel son ?"), what),
      h("label", { class: "field" }, h("span", {}, "Dans quel contexte ?"), context),
    ),
    h("div", { class: "sound-row" }, h("span", { class: "sound-lbl" }, "Type"), kindRow),
    h("div", { class: "sound-row" }, h("span", { class: "sound-lbl" }, "Rôle"), roleRow),
    h("div", { class: "sound-row" }, h("span", { class: "sound-lbl" }, "Durée"), lenRow),
    h("div", { class: "sound-row" }, h("span", { class: "sound-lbl" }, "Style"), styleRow),
    h(
      "div",
      { class: "sound-row" },
      h("span", { class: "sound-lbl" }, "Exemples"),
      h(
        "div",
        { class: "chips" },
        ...SOUND_EXAMPLES.map((ex) =>
          h(
            "button",
            {
              class: "chip ghost",
              onclick: () => {
                Object.assign(d, { what: ex.what, context: ex.context, kind: ex.kind, length: ex.length, styles: [...ex.styles], role: ex.role || "", custom: null });
                what.value = ex.what;
                context.value = ex.context;
                draw();
              },
            },
            icon("sparkles", 12),
            ex.what,
          ),
        ),
      ),
    ),
    promptWrap,
    h("div", { class: "sound-actions" }, optRow, h("span", { class: "spacer" }), promptToggle, sendBtn),
    jobs,
  );
  promptWrap.replaceChildren(
    h(
      "div",
      { class: "row", style: { marginBottom: "6px" } },
      h("span", { class: "faint", style: { flex: 1 } }, "Prompt envoyé à l'agent (tu peux le retoucher)"),
      h("button", { class: "btn small ghost", onclick: () => ((d.custom = null), refreshPrompt()) }, icon("refresh", 13), "Recalculer"),
    ),
    promptArea,
  );
  if (d.custom) promptArea.value = d.custom;
  draw();
  ps.refreshSoundJobs = drawJobs;
  // Catalogue des effets : le prompt s'appuie dessus (identité, sons, rôles). On le recharge
  // à chaque ouverture, car un agent a pu créer des sons depuis la dernière fois.
  safe(() => bf.fx.catalog(ps.path))
    .then((data) => {
      if (!data) return;
      ps.fxData = data;
      catalog = data;
      if (box.isConnected) draw();
    })
    .catch(() => {});
  setTimeout(() => what.focus(), 30);
  return box;
}
