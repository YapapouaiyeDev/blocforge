"use strict";
/* =====================================================================
 * Créateur d'effets visuels (VFX) : même système que les sons.
 * Un VFX n'existe jamais seul : il reprend un son du catalogue
 * (.blocforge/fx.md), la palette de l'identité et le même rôle, pour que
 * l'image et le son tombent exactement ensemble.
 * ===================================================================== */

const FX_PRESET_FALLBACK = [
  { id: "sparkle", label: "Étincelles", hint: "récompense, objet rare, magie" },
  { id: "burst", label: "Explosion", hint: "impact, dégâts, destruction" },
  { id: "shockwave", label: "Onde de choc", hint: "explosion, attaque lourde, saut" },
  { id: "smoke", label: "Fumée", hint: "dégâts, disparition, ambiance" },
  { id: "aura", label: "Aura", hint: "objet rare, buff, personnage puissant" },
  { id: "heal", label: "Soin", hint: "soin, régénération, checkpoint" },
];
const FX_INTENSITIES = [
  { id: "light", label: "Léger", value: 0.3, hint: "discret, ne cache pas le jeu" },
  { id: "medium", label: "Moyen", value: 0.55, hint: "lisible sans envahir l'écran" },
  { id: "strong", label: "Fort", value: 0.85, hint: "moment fort, explosion, boss" },
];
const FX_ROLE_FALLBACK = [
  { id: "feedback", label: "Action", hint: "pas, saut, ramassage", volume: [0.35, 0.55] },
  { id: "reward", label: "Récompense", hint: "argent, objet rare", volume: [0.45, 0.65] },
  { id: "impact", label: "Impact", hint: "explosion, dégât", volume: [0.55, 0.8] },
  { id: "danger", label: "Danger", hint: "alerte, vie basse", volume: [0.5, 0.7] },
  { id: "ui", label: "Interface", hint: "clic, achat", volume: [0.25, 0.4] },
  { id: "ambient", label: "Ambiance", hint: "ambiance de zone", volume: [0.15, 0.3] },
];
const FX_EXAMPLES = [
  { what: "Des étincelles quand on ramasse une pièce", context: "Le joueur touche une pièce, avec le son coin_pickup", role: "reward", preset: "sparkle", intensity: "light" },
  { what: "L'explosion d'un tonneau", context: "Le tonneau est détruit par le joueur, avec un son d'impact", role: "impact", preset: "burst", intensity: "strong" },
  { what: "Une téléportation", context: "Le joueur entre dans un portail, son de whoosh", role: "feedback", preset: "shockwave", intensity: "medium" },
  { what: "L'aura d'un objet rare", context: "Objet légendaire posé au sol, boucle Discrète", role: "reward", preset: "aura", intensity: "medium" },
  { what: "Un soin sur le joueur", context: "Le joueur utilise une potion, avec le son heal", role: "reward", preset: "heal", intensity: "medium" },
];

function fxDraft(ps) {
  if (!ps.fxDraft) ps.fxDraft = { what: "", context: "", role: "reward", preset: "sparkle", intensity: "medium", sound: "", colors: "", agent: null, custom: null };
  return ps.fxDraft;
}

const fxSlug = (value) =>
  String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "effect";

/** Prompt : construit le VFX autour d'un son existant, pas l'inverse. */
function buildFxPrompt(d, catalog, name) {
  const roles = (catalog && catalog.roles) || FX_ROLE_FALLBACK;
  const presets = (catalog && catalog.presets) || FX_PRESET_FALLBACK;
  const role = roles.find((r) => r.id === d.role) || roles[1] || roles[0];
  const preset = presets.find((p) => p.id === d.preset) || presets[0];
  const intensity = FX_INTENSITIES.find((i) => i.id === d.intensity) || FX_INTENSITIES[1];
  const identity = (catalog && catalog.identity) || null;
  const effects = ((catalog && catalog.effects) || []).slice(0, 14);
  const sounds = (catalog && catalog.sounds) || [];
  const linked = d.sound ? sounds.find((s) => s.file === d.sound) : null;
  const alerts = ((catalog && catalog.warnings) || []).filter((w) => w.level !== "info").slice(0, 6);
  const colors = d.colors.trim() || (identity && identity.colors && identity.colors.join(", ")) || "";
  const id = fxSlug(d.what);
  const lines = [
    "Tu es Lucette, la directrice sonore et visuelle du jeu. Ton but : produire le VFX qui accompagne parfaitement les sons déjà en place — même intention, même intensité, même timing. La cohérence passe avant l'effet spectaculaire.",
    "",
    `Crée un effet visuel pour le jeu : ${d.what.trim() || "(à décrire)"}.`,
    "",
    "## Brief",
    d.context.trim() ? `- Moment exact dans le jeu : ${d.context.trim()}` : null,
    `- Rôle : ${role.label} (${role.hint}) — le son qui l'accompagne doit rester dans le volume ${role.volume[0]}–${role.volume[1]}.`,
    `- Preset : ${preset.id} (${preset.label} — ${preset.hint}).`,
    `- Intensité : ${intensity.label} (${intensity.value}) — ${intensity.hint}.`,
    linked ? `- Son lié : ${linked.file}${linked.assetId ? ` (ID Roblox ${linked.assetId})` : " (pas encore d'ID Roblox)"} — utilise exactement ce son, au même instant et au même endroit. Ne le remplace pas.` : "- Aucun son sélectionné : avant de construire le VFX, choisis un son du catalogue (ou crée-le) pour que l'image et le son racontent la même chose.",
    colors ? `- Couleurs : ${colors}` : null,
    "",
    "## Le jeu et ses effets (source de vérité : .blocforge/fx.md, outil MCP fx_catalog)",
    identity && identity.world ? `- Univers : ${identity.world}` : "- Univers : pas encore défini — déduis-le du jeu et propose l'identité (univers, palette) dans ta réponse.",
    identity && identity.soundStyle && identity.soundStyle.length ? `- Style sonore : ${identity.soundStyle.join(", ")}` : null,
    effects.length
      ? `- Effets existants (ne les duplique pas ; reprends leur vocabulaire visuel) :\n${effects.map((e) => `  - ${e.id} — ${e.role} — ${e.when || "contexte à préciser"} — VFX ${e.vfx ? `${e.vfx.preset} ${e.vfx.colors.join(" ") || ""}` : "aucun"}${e.sound ? ` — son ${e.sound.file}` : ""}`).join("\n")}`
      : "- Aucun effet enregistré : ce VFX sera la référence. Reste simple et lisible.",
    alerts.length ? `- Alertes de cohérence à ne pas aggraver : ${alerts.map((a) => a.message).join(" ")}` : null,
    "",
    "## Comment faire",
    `1. Lis \`.blocforge/fx.md\` et appelle \`fx_catalog\`. Si un effet existant fait déjà le travail, réutilise-le (ou adapte ses couleurs) au lieu d'en créer un doublon.`,
    `2. Construis le VFX dans Roblox Studio avec une directive écrite dans un script du projet, puis exécute-la avec \`run_directives\` :`,
    `   // @vfx ${preset.id} at=Workspace.<Objet> intensity=${intensity.value} lifetime=0.6 colors=${colors.split(",")[0] || "#ffd25e"}${linked && linked.assetId ? ` sound_id=${linked.assetId}` : ""}`,
    "   (écris-la en commentaire dans un script, par exemple `src/shared/effects.ts` ; BloxForge l'exécute dans Studio. Place `<Objet>` sur la vraie instance concernée.)",
    `3. Si l'effet doit se rejouer en jeu, garde le même preset dans un module client réutilisable (par exemple \`src/client/effects/${id}.ts\`) : le serveur décide QUAND, le client affiche le VFX et joue le son. Un seul endroit pour les deux.`,
    "4. Vérifie dans Studio : lance le jeu (si `studio.playtestAllowed` le permet), lis la console, regarde le rendu (capture). Un VFX qui masque le joueur, clignote trop ou dure plus d'une seconde pour un effet ponctuel est à corriger.",
    `5. Enregistre l'effet avec \`fx_register\` : { id: "${id}", when, role: "${role.id}", sound: { file: "${linked ? linked.file : "à lier"}", volume: ${role.volume[0] + 0.05} }, vfx: { preset: "${preset.id}", colors: [${colors ? `"${colors.split(",")[0].trim()}"` : ""}], intensity: ${intensity.value}, lifetime: 0.6 } }. Le son et le VFX gardent le même id.`,
    "6. Ne crée pas de son en double : si le son lié existe déjà, réutilise-le tel quel. S'il manque un ID Roblox, envoie le fichier puis note l'ID dans `assets/manifest.json`.",
    "",
    "Touche uniquement les fichiers du VFX (module client, script de config) et le catalogue fx. Ne modifie pas le code du son lié. À la fin, décris en deux phrases ce que le joueur voit et comment cela complète ce qu'il entend.",
  ];
  return lines.filter((l) => l !== null).join("\n");
}

/** Panneau « Créer un effet (VFX + SFX) » au-dessus de la page Assets. */
function renderFxMaker(ps) {
  const d = fxDraft(ps);
  let catalog = ps.fxData || null;
  let promptOpen = !!d.custom;
  const box = h("section", { class: "sound-maker fx-maker" });

  const what = h("input", { class: "input", placeholder: "Ex. : des étincelles sur une pièce, l'explosion d'un tonneau…", value: d.what });
  const context = h("input", { class: "input", placeholder: "Ex. : quand le joueur ramasse la pièce (avec le son coin_pickup)", value: d.context });
  const colorsInput = h("input", { class: "input", placeholder: "Couleurs (ex. #ffcc33, #ffffff) — vide = palette du jeu", value: d.colors });
  const soundSel = h("select", { class: "input small-select width-full" });
  const promptArea = h("textarea", { class: "input mono sound-prompt", rows: 14, spellcheck: "false" });
  const promptWrap = h("div", { class: "sound-prompt-wrap", hidden: !promptOpen });
  const roleRow = h("div", { class: "chips" });
  const presetRow = h("div", { class: "chips" });
  const intensityRow = h("div", { class: "chips" });
  const reuseRow = h("div", { class: "chips" });
  const summary = h("div", { class: "fx-summary faint" });
  const optRow = h("div", { class: "sound-opts" });
  const jobs = h("div", { class: "sound-jobs" });
  const sendBtn = h("button", { class: "btn primary", onclick: () => launch() }, icon("sparkles", 14), "Créer l'effet");
  const promptToggle = h("button", { class: "btn small ghost", onclick: () => togglePrompt() });

  const currentPrompt = () => (d.custom !== null && d.custom !== undefined ? d.custom : buildFxPrompt(d, catalog, (ps.meta && ps.meta.name) || ""));
  const refreshPrompt = () => {
    if (d.custom === null || d.custom === undefined) promptArea.value = buildFxPrompt(d, catalog, (ps.meta && ps.meta.name) || "");
    sendBtn.disabled = !d.what.trim();
    promptToggle.replaceChildren(icon("eye", 13), promptOpen ? "Masquer le prompt" : "Voir le prompt");
  };
  const togglePrompt = () => {
    promptOpen = !promptOpen;
    promptWrap.hidden = !promptOpen;
    refreshPrompt();
  };
  const chip = (on, label, onclick, title) => h("button", { class: `chip ${on ? "on" : ""}`, title, onclick }, label);

  const drawSummary = () => {
    if (!catalog) {
      summary.textContent = "Catalogue des effets en cours de chargement…";
      return;
    }
    const alerts = catalog.warnings.filter((w) => w.level !== "info");
    summary.replaceChildren(
      icon("sparkles", 12),
      h("span", {}, `${catalog.effects.length} effet${catalog.effects.length > 1 ? "s" : ""} enregistré${catalog.effects.length > 1 ? "s" : ""}${alerts.length ? ` · ${alerts.length} alerte${alerts.length > 1 ? "s" : ""} de cohérence` : " · cohérent"}`),
      alerts.length ? h("span", { class: "fx-warn", title: alerts.slice(0, 4).map((a) => a.message).join("\n") }, icon("alert", 12)) : null,
      h(
        "button",
        {
          class: "btn small ghost",
          onclick: async () => {
            const data = await safe(() => bf.fx.sync(ps.path));
            if (!data) return;
            ps.fxData = data;
            catalog = data;
            draw();
            const count = data.warnings.filter((w) => w.level !== "info").length;
            toast(count ? `${count} alerte(s) de cohérence à corriger (voir fx.md).` : "Effets cohérents : aucun conflit détecté.", count ? "info" : "success", 4500);
          },
        },
        icon("refresh", 12),
        "Vérifier",
      ),
    );
  };

  const drawSounds = () => {
    const sounds = (catalog && catalog.sounds) || [];
    const used = new Map();
    for (const effect of (catalog && catalog.effects) || []) if (effect.sound) used.set(effect.sound.file, effect.id);
    soundSel.replaceChildren(
      h("option", { value: "" }, "Aucun (à lier plus tard)"),
      ...sounds.map((s) => h("option", { value: s.file, selected: d.sound === s.file ? true : null }, `${s.file}${s.assetId ? " · ID " + s.assetId : " · pas d'ID"}${used.has(s.file) ? ` · ${used.get(s.file)}` : ""}`)),
    );
  };

  const drawJobs = () => {
    const list = (ps.fxJobs || []).filter((j) => ps.panes.has(j.pane)).slice(-6);
    jobs.hidden = !list.length;
    jobs.replaceChildren(
      ...list.map((j) => {
        const p = ps.panes.get(j.pane);
        const st = p.status !== "running" ? "Arrêté" : p.attention ? "Attend ta réponse" : p.busy ? "En cours…" : p.lastDoneAt ? "Terminé" : "Lancé (clique pour voir)";
        return h(
          "button",
          { class: `sound-job ${p.busy ? "busy" : ""}`, title: "Voir l'agent", onclick: () => ((ps.focused = p.id), (ps.session = p.session), setView("agents"), setTimeout(() => focusPane(p.id), 120)) },
          icon(p.busy ? "refresh" : "sparkles", 13),
          h("span", { class: "n" }, j.label),
          h("span", { class: "faint" }, `${p.label} #${p.num} · ${st}`),
        );
      }),
    );
  };

  const draw = () => {
    const roles = (catalog && catalog.roles) || FX_ROLE_FALLBACK;
    const presets = (catalog && catalog.presets) || FX_PRESET_FALLBACK;
    roleRow.replaceChildren(...roles.map((r) => chip(d.role === r.id, r.label, () => set({ role: r.id }), `${r.hint} — volume ${r.volume[0]}–${r.volume[1]}`)));
    presetRow.replaceChildren(...presets.map((p) => chip(d.preset === p.id, p.label, () => set({ preset: p.id }), p.hint)));
    intensityRow.replaceChildren(...FX_INTENSITIES.map((i) => chip(d.intensity === i.id, i.label, () => set({ intensity: i.id }), i.hint)));
    const effects = ((catalog && catalog.effects) || []).slice(0, 8);
    reuseRow.parentElement.hidden = !effects.length;
    reuseRow.replaceChildren(
      ...effects.map((e) =>
        h(
          "button",
          {
            class: "chip ghost",
            title: `${e.when || ""} — reprendre ce son et ce style`,
            onclick: () => {
              Object.assign(d, { what: e.when || e.id, context: e.when || "", role: e.role, preset: e.vfx ? e.vfx.preset : d.preset, sound: e.sound ? e.sound.file : "", colors: e.vfx && e.vfx.colors.length ? e.vfx.colors.join(", ") : "", custom: null });
              what.value = d.what;
              context.value = d.context;
              colorsInput.value = d.colors;
              draw();
            },
          },
          icon("refresh", 12),
          e.id,
        ),
      ),
    );
    const agents = soundAgentChoices();
    if (!d.agent || !agents.some((a) => a.id === d.agent)) d.agent = agents.some((a) => a.id === defaultAgentType()) ? defaultAgentType() : agents[0] && agents[0].id;
    const agentSel = h("select", { class: "input small-select", onchange: (e) => (d.agent = e.target.value) }, ...agents.map((a) => h("option", { value: a.id, selected: a.id === d.agent ? true : null }, a.label)));
    optRow.replaceChildren(
      h("label", { class: "sound-opt" }, h("span", {}, "Agent"), agents.length ? agentSel : h("span", { class: "faint" }, "Aucun agent installé")),
      h("span", { class: "faint" }, "Le VFX est exécuté dans Studio par la directive @vfx, avec le son du catalogue."),
    );
    drawSummary();
    drawSounds();
    drawJobs();
    refreshPrompt();
  };
  const set = (patch) => {
    Object.assign(d, patch);
    d.custom = null;
    draw();
  };

  what.addEventListener("input", () => ((d.what = what.value), refreshPrompt()));
  context.addEventListener("input", () => ((d.context = context.value), refreshPrompt()));
  colorsInput.addEventListener("input", () => ((d.colors = colorsInput.value), refreshPrompt()));
  soundSel.addEventListener("change", () => ((d.sound = soundSel.value), refreshPrompt()));
  promptArea.addEventListener("input", () => (d.custom = promptArea.value));

  async function launch() {
    if (!d.what.trim()) {
      what.focus();
      toast("Décris d'abord l'effet visuel que tu veux.", "error");
      return;
    }
    if (!d.agent) {
      toast("Installe d'abord un agent (Claude Code, Freebuff, Codex…) depuis l'accueil.", "error");
      return;
    }
    const label = d.what.trim().slice(0, 40);
    sendBtn.disabled = true;
    const info = await addAgent(ps, d.agent, { prompt: currentPrompt(), title: `Effet : ${label}`, stay: true });
    sendBtn.disabled = false;
    if (!info) return;
    ps.fxJobs = [...(ps.fxJobs || []), { pane: info.id, label }];
    drawJobs();
    toast(`${info.label} #${info.num} crée l'effet « ${label} » (VFX + son). Le catalogue se mettra à jour.`, "success", 5000);
    Object.assign(d, { what: "", context: "", custom: null });
    what.value = "";
    context.value = "";
    draw();
    what.focus();
  }

  box.replaceChildren(
    h(
      "div",
      { class: "sound-head" },
      h("div", { class: "sound-title" }, icon("sparkles", 16), h("b", {}, "Créer un effet (VFX + SFX)"), h("span", { class: "faint" }, "L'image et le son du même moment, avec la même intensité.")),
      h("button", { class: "iconbtn", title: "Fermer", onclick: () => ((ps.fxOpen = false), ps.redrawAssets && ps.redrawAssets()) }, icon("close", 14)),
    ),
    summary,
    h(
      "div",
      { class: "sound-grid" },
      h("label", { class: "field" }, h("span", {}, "Quel effet ?"), what),
      h("label", { class: "field" }, h("span", {}, "Dans quel contexte ?"), context),
    ),
    h("div", { class: "sound-row" }, h("span", { class: "sound-lbl" }, "Son lié"), h("div", { style: { flex: 1 } }, soundSel)),
    h("div", { class: "sound-row" }, h("span", { class: "sound-lbl" }, "Couleurs"), h("div", { style: { flex: 1 } }, colorsInput)),
    h("div", { class: "sound-row" }, h("span", { class: "sound-lbl" }, "Rôle"), roleRow),
    h("div", { class: "sound-row" }, h("span", { class: "sound-lbl" }, "Forme"), presetRow),
    h("div", { class: "sound-row" }, h("span", { class: "sound-lbl" }, "Intensité"), intensityRow),
    h("div", { class: "sound-row" }, h("span", { class: "sound-lbl" }, "Réutiliser"), reuseRow),
    h(
      "div",
      { class: "sound-row" },
      h("span", { class: "sound-lbl" }, "Exemples"),
      h("div", { class: "chips" }, ...FX_EXAMPLES.map((ex) =>
        h(
          "button",
          {
            class: "chip ghost",
            onclick: () => {
              Object.assign(d, { what: ex.what, context: ex.context, role: ex.role, preset: ex.preset, intensity: ex.intensity, custom: null });
              what.value = ex.what;
              context.value = ex.context;
              draw();
            },
          },
          icon("sparkles", 12),
          ex.what,
        ),
      )),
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
  ps.refreshFxJobs = drawJobs;
  // Recharge le catalogue : les sons et effets créés entre-temps doivent orienter le prochain prompt.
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

/** Ouvre le créateur d'effets en haut de la page Assets (et ferme le créateur de sons). */
function openFxMaker(ps) {
  ps.fxOpen = true;
  ps.soundOpen = false;
  if (ps.assetFilter !== "sound" && ps.assetFilter !== "music") ps.assetFilter = "sound";
  if (ps.view === "assets" && ps.redrawAssets) ps.redrawAssets();
  else setView("assets");
}
