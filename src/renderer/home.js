/* BloxForge — Accueil : jeux, nouveau projet, préparation, réglages, documentation. */
"use strict";

function renderHome() {
  const views = { projects: renderProjects, new: renderNewProject, setup: renderSetup, settings: renderSettings, docs: renderDocs };
  return h("div", { class: "scroll" }, (views[state.home] || renderProjects)());
}

function readiness() {
  const d = state.doctor;
  if (!d) return null;
  const t = d.tools;
  const agent = t.claude.ok || t.freebuff.ok || t.codex.ok || t.opencode.ok || t.antigravity.ok;
  // Le MCP officiel n'est indispensable que s'il est choisi dans les paramètres : sinon celui de BloxForge suffit.
  const officialMcp = state.settings && state.settings.studioMcp === "official";
  const items = [t.node.ok, t.git.ok, d.studio.installed, officialMcp ? !!d.studio.mcp : true, t.rojo.ok, agent];
  return { ok: items.filter(Boolean).length, total: items.length, agent };
}

function renderProjects() {
  const r = readiness();
  const page = h("div", { class: "page" });
  page.append(
    h(
      "div",
      { class: "home-hero" },
      h("div", {}, h("h1", {}, "Tes jeux"), h("p", { class: "lead", style: { margin: 0 } }, "Crée un jeu Roblox en discutant avec tes agents IA. Ils codent sur ton PC, Studio se met à jour en direct.")),
      h("span", { class: "spacer" }),
      h("button", { class: "btn primary big", onclick: () => goHome("new") }, icon("plus", 15), "Nouveau projet"),
    ),
  );
  if (r && r.ok < r.total) {
    page.append(
      h(
        "div",
        { class: "msg warn row", style: { marginBottom: "18px", whiteSpace: "normal" } },
        icon("alert", 18),
        h("div", { style: { flex: 1 } }, h("b", {}, `Préparation : ${r.ok}/${r.total} prêts. `), r.agent ? "Il manque un outil pour que tout fonctionne (Rojo, Studio…)." : "Installe au moins un agent IA (Claude Code recommandé)."),
        h("button", { class: "btn small", onclick: () => goHome("setup") }, "Voir ce qui manque"),
      ),
    );
  }
  page.append(
    h(
      "div",
      { class: "grid c3" },
      ...state.projects.map((p) =>
        h(
          "button",
          { class: "game-card", onclick: () => openProject(p.path) },
          h("div", { class: "top" }, gameIcon(p, true, p.sync && p.sync.running), h("div", { style: { minWidth: 0 } }, h("div", { class: "n" }, p.name), h("div", { class: "p" }, p.slug))),
          h(
            "div",
            { class: "foot" },
            h("span", {}, `Ouvert ${timeAgo(p.openedAt)}`),
            p.agents && p.agents.total ? h("span", { class: `badge ${p.agents.busy ? "accent" : ""}` }, icon("terminal", 11), `${p.agents.total} agent${p.agents.total > 1 ? "s" : ""}`) : null,
            p.sync && p.sync.running ? h("span", { class: "badge ok" }, "Sync active") : null,
            !p.depsInstalled ? h("span", { class: "badge" }, "dépendances à installer") : null,
          ),
        ),
      ),
      h("button", { class: "game-card new", onclick: () => goHome("new") }, icon("plus", 26), h("b", {}, "Nouveau projet")),
    ),
  );
  page.append(
    h("div", { class: "section-title" }, h("h3", {}, "Comment ça marche")),
    h(
      "div",
      { class: "grid c4" },
      ...[
        ["plus", "1. Crée un jeu", "Un projet prêt à l'emploi : sauvegardes, achats Robux, console admin F2, interface."],
        ["grid", "2. Lance des agents", "Claude Code, Freebuff, Antigravity, Codex… autant que tu veux, chacun sur une tâche, dans la même fenêtre."],
        ["studio", "3. Connecte Studio", "Le code compilé arrive en direct ; les agents pilotent Studio pour construire et tester."],
        ["rocket", "4. Publie", "Versions automatiques, releases, carte du jeu, wiki, miniatures, analytics."],
      ].map(([ic, t, d]) => h("div", { class: "card" }, h("div", { style: { color: "var(--accent2)", marginBottom: "8px" } }, icon(ic, 20)), h("b", {}, t), h("div", { class: "muted", style: { fontSize: "12.5px", marginTop: "4px" } }, d))),
    ),
  );
  return page;
}

function renderNewProject() {
  const input = h("input", { class: "input", placeholder: "Mon super jeu", maxlength: 60 });
  const slugInput = h("input", { class: "input mono", hidden: true });
  const slugText = h("b", { class: "mono" }, "mon-jeu");
  const where = h("div", { class: "faint", style: { fontSize: "12px" } });
  let customSlug = false;
  const refresh = async () => {
    const slug = customSlug ? slugInput.value : await bf.projects.slug(input.value || "mon-jeu");
    slugText.textContent = slug.toLowerCase();
    if (!customSlug) slugInput.value = slug;
    where.textContent = `${state.settings.workspaceDir}\\${slug}`;
  };
  input.addEventListener("input", refresh);
  slugInput.addEventListener("input", refresh);
  const create = async () => {
    if (!input.value.trim()) return input.focus();
    btn.disabled = true;
    btn.textContent = "Création…";
    const proj = await safe(() => bf.projects.create(input.value, customSlug ? slugInput.value : undefined));
    btn.disabled = false;
    btn.textContent = "Créer le projet →";
    if (!proj) return;
    await refreshProjects();
    state.home = "projects";
    await openProject(proj.path);
    toast("Jeu créé ! Installation des dépendances…", "success");
    const ps = state.P.get(proj.path);
    installDeps(ps);
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && create());
  const btn = h("button", { class: "btn primary", onclick: create }, "Créer le projet →");
  setTimeout(() => (input.focus(), refresh()), 30);
  return h(
    "div",
    { class: "newproj" },
    h("button", { class: "back", onclick: () => goHome("projects") }, icon("chevron", 14), "Retour aux projets"),
    h("h1", {}, "Nouveau projet"),
    h("p", { class: "lead" }, "Il démarre vide : tu le relies à une place Roblox Studio juste après."),
    h(
      "div",
      { class: "card", style: { padding: "20px" } },
      h("label", { class: "field" }, h("span", {}, "Nom du jeu"), input),
      h(
        "div",
        { class: "field" },
        h("span", {}, "Dossier du projet"),
        h("div", { class: "row" }, slugText, h("button", { class: "btn small ghost", onclick: () => ((customSlug = true), (slugInput.hidden = false), (slugText.hidden = true), slugInput.focus()) }, "Modifier")),
        slugInput,
        where,
      ),
      h(
        "div",
        { class: "msg", style: { fontSize: "12.5px", whiteSpace: "normal", marginBottom: "16px" } },
        "Inclus : sauvegarde des joueurs (DataStore + verrou de session), achats Robux sûrs, Game Passes, notifications, console admin ",
        h("span", { class: "kbd" }, "F2"),
        ", kit d'interface, 8 guides Roblox pour les agents.",
      ),
      btn,
    ),
  );
}

/* ---------- Préparation ---------- */
function renderSetup() {
  const d = state.doctor;
  const page = h("div", { class: "page narrow" });
  const refresh = async () => {
    state.doctor = null;
    render();
    state.doctor = await bf.doctor.check().catch(() => null);
    state.agentTypes = (await safe(() => bf.term.available())) || state.agentTypes;
    render();
  };
  page.append(h("div", { class: "row" }, h("h1", {}, "Préparation"), h("span", { class: "spacer" }), h("button", { class: "btn", onclick: refresh }, icon("refresh", 14), "Revérifier")));
  if (!d) {
    page.append(h("p", { class: "muted" }, "Vérification de ton ordinateur…"));
    return page;
  }
  const t = d.tools;
  const link = (label, url) => h("button", { class: "btn small", onclick: () => bf.tools.openUrl(url) }, label);
  const row = (ok, title, desc, actions = [], optional = false) =>
    h("div", { class: "card check-row" }, h("div", { class: `state ${ok ? "ok" : optional ? "opt" : "no"}` }, ok ? "✓" : optional ? "–" : "!"), h("div", {}, h("div", { class: "t" }, title), h("div", { class: "d" }, desc)), h("div", { class: "actions" }, ...(ok ? [] : actions)));
  const ver = (x) => (x.ok ? x.version : "non trouvé");
  const freebuffText = t.freebuff.ok ? (t.freebuff.version ? `${t.freebuff.version} — gratuit, sans abonnement.` : "Installé — gratuit, sans abonnement.") : "Gratuit, sans abonnement : npm i -g freebuff";
  page.append(
    h("p", { class: "lead" }, "BloxForge s'appuie sur des outils gratuits et sur tes propres abonnements IA (ou Freebuff, gratuit). Installe ce qui manque, puis clique sur « Revérifier »."),
    h("h3", {}, "Indispensable"),
    row(t.node.ok, "Node.js", ver(t.node), [link("Télécharger", "https://nodejs.org/")]),
    row(t.git.ok, "Git", `${ver(t.git)} — sert aux versions.`, [link("Télécharger", "https://git-scm.com/downloads")]),
    row(d.studio.installed, "Roblox Studio", d.studio.installed ? "Installé" : "Non trouvé", [link("Télécharger", "https://create.roblox.com/")]),
    state.settings && state.settings.studioMcp === "official"
      ? row(!!d.studio.mcp, "Roblox Studio MCP", d.studio.mcp ? "Les agents pilotent Studio avec le MCP officiel." : "Fourni avec les versions récentes de Studio : mets Studio à jour.", [link("Documentation", "https://create.roblox.com/docs/studio/mcp")])
      : row(true, "MCP BloxForge", "Inclus : les agents pilotent Studio par le plugin BloxForge, sans réglage dans Studio."),
    row(t.rojo.ok, "Rojo", ver(t.rojo), rojoActions()),
    h("h3", { style: { marginTop: "20px" } }, "Agents IA (au moins un)"),
    row(t.claude.ok, "Claude Code", t.claude.ok ? `${t.claude.version} — recommandé.` : "Recommandé : abonnement Claude Pro (dès 20 €/mois) ou Max.", [link("Installer", "https://docs.claude.com/en/docs/claude-code/setup")], !t.claude.ok && (t.freebuff.ok || t.codex.ok || t.opencode.ok || t.antigravity.ok)),
    row(t.freebuff.ok, "Freebuff CLI", freebuffText, [link("Installer", "https://freebuff.com/cli")], true),
    row(t.codex.ok, "Codex CLI", t.codex.ok ? t.codex.version : "Avec un abonnement ChatGPT : npm i -g @openai/codex", [link("Installer", "https://github.com/openai/codex")], true),
    row(t.antigravity.ok, "Antigravity CLI", t.antigravity.ok ? `${t.antigravity.version} — avec ton compte Google.` : "Avec ton compte Google.", [link("Installer", "https://antigravity.google")], true),
    row(t.opencode.ok, "OpenCode", t.opencode.ok ? t.opencode.version : "N'importe quel fournisseur en API (y compris des modèles locaux).", [link("Installer", "https://opencode.ai/")], true),
    h("h3", { style: { marginTop: "20px" } }, "Optionnel"),
    row(t.cargo.ok, "Rust (cargo)", t.cargo.ok ? t.cargo.version : "Permet d'installer Rojo en un clic.", [link("Installer", "https://rustup.rs/")], true),
    row(d.studio.rojoPlugin, "Plugin Rojo", d.studio.rojoPlugin ? "Installé dans Studio" : "S'installe depuis un jeu (pastille Studio dans la barre d'outils).", [], true),
  );
  return page;
}

/* ---------- Réglages ---------- */
function renderSettings() {
  const s = state.settings;
  const perm = h(
    "select",
    { class: "input" },
    h("option", { value: "acceptEdits" }, "Standard — modifie les fichiers, demande avant les commandes sensibles"),
    h("option", { value: "bypassPermissions" }, "Autonomie totale — aucune confirmation (rapide, à tes risques)"),
    h("option", { value: "default" }, "Prudent — demande pour chaque modification"),
  );
  perm.value = s.permissionMode;
  const agent = h("select", { class: "input" }, ...state.agentTypes.filter((t) => t.id !== "shell").map((t) => h("option", { value: t.id }, `${t.label}${t.installed ? "" : " (non installé)"}`)));
  agent.value = s.defaultAgent || "claude";
  const model = h("input", { class: "input", placeholder: "Par défaut (celui de ton abonnement)", value: s.model || "" });
  const font = h("input", { class: "input", type: "number", min: 9, max: 24, value: s.fontSize || 13 });
  const notif = h("input", { type: "checkbox" });
  notif.checked = s.notifications !== false;
  const usage = h("input", { type: "checkbox" });
  usage.checked = s.usageStats !== false;
  const play = h("input", { type: "checkbox" });
  play.checked = s.allowPlaytest === true;
  const auto = h("input", { type: "checkbox" });
  auto.checked = s.autoConnectStudio !== false;
  const aiAuto = h("input", { type: "checkbox" });
  aiAuto.checked = s.autoSyncAiContext !== false;
  const mcp = h(
    "select",
    { class: "input" },
    h("option", { value: "bloxforge" }, "BloxForge — plugin maison (recommandé)"),
    h("option", { value: "official" }, "MCP officiel de Roblox Studio"),
  );
  mcp.value = s.studioMcp === "official" ? "official" : "bloxforge";
  const save = async () => {
    const next = await safe(
      () => bf.settings.set({ permissionMode: perm.value, defaultAgent: agent.value, model: model.value.trim(), fontSize: Number(font.value) || 13, notifications: notif.checked, allowPlaytest: play.checked, autoConnectStudio: auto.checked, usageStats: usage.checked, autoSyncAiContext: aiAuto.checked, studioMcp: mcp.value }),
      "Réglages enregistrés. Ils s'appliquent aux prochains agents lancés.",
    );
    if (next) state.settings = next;
  };
  return h(
    "div",
    { class: "page narrow" },
    h("h1", {}, "Réglages"),
    h("p", { class: "lead" }, "BloxForge est gratuit et open source. Tes conversations et ton code restent sur ton ordinateur."),
    h(
      "label",
      { class: "field" },
      h("span", {}, "Dossier des jeux"),
      h(
        "div",
        { class: "row" },
        h("input", { class: "input mono", value: s.workspaceDir, readonly: true }),
        h(
          "button",
          {
            class: "btn",
            onclick: async () => {
              const next = await safe(() => bf.settings.pickWorkspace());
              if (next) {
                state.settings = next;
                await refreshProjects();
                render();
              }
            },
          },
          "Changer",
        ),
      ),
      h("small", {}, "La Bibliothèque partagée est dans le sous-dossier _Bibliotheque."),
    ),
    h("label", { class: "field" }, h("span", {}, "Agent par défaut"), agent, h("small", {}, "Utilisé par les boutons « Lancer » et les missions (wiki, miniatures, analytics…).")),
    h("label", { class: "field" }, h("span", {}, "Autonomie de Claude Code"), perm, h("small", {}, "En autonomie totale, l'agent peut exécuter n'importe quelle commande sur ton ordinateur sans te demander.")),
    h("label", { class: "field" }, h("span", {}, "Modèle Claude"), model, h("small", {}, "Optionnel : alias (sonnet, opus…) ou identifiant complet.")),
    h("label", { class: "field" }, h("span", {}, "Taille du texte des terminaux"), font),
    h(
      "div",
      { class: "field" },
      h("span", {}, "MCP Studio"),
      mcp,
      h("small", {}, "Un seul serveur Studio à la fois : les agents ne peuvent pas se tromper. BloxForge (recommandé) donne accès à tout Studio, y compris aux plugins installés. Le MCP officiel vient avec Studio : mets-le à jour. Le changement réécrit les configs des jeux ouverts."),
    ),
    h(
      "div",
      { class: "field" },
      h("span", {}, "Roblox Studio"),
      h("label", { class: "toggle" }, auto, h("span", {}, "Connecter Studio automatiquement quand j'ouvre un jeu")),
      h("small", {}, "Installe les dépendances si besoin et démarre la sync. Studio se reconnecte ensuite tout seul (après une première connexion par jeu)."),
      h("div", { class: "row", style: { marginTop: "8px" } }, h("button", { class: "btn small", onclick: () => openPluginsDialog() }, icon("box", 13), "Plugins que les agents peuvent utiliser"), h("span", { class: "faint" }, `${((s.studioPlugins) || []).length} choisi(s)`)),
    ),
    h(
      "div",
      { class: "field" },
      h("span", {}, "Lancement du jeu"),
      h("label", { class: "toggle" }, play, h("span", {}, "Autoriser les agents à lancer le jeu (playtest) dans Roblox Studio pour tester leur travail")),
      h("small", {}, "Désactivé : les agents ne lancent jamais le jeu, ils vérifient leur travail autrement et te disent quoi tester. Claude Code est bloqué automatiquement ; les autres agents reçoivent la consigne."),
    ),
    h(
      "div",
      { class: "field" },
      h("span", {}, "Contexte IA"),
      h("label", { class: "toggle" }, aiAuto, h("span", {}, "Auto-sync CLAUDE.md on save : mettre à jour la carte du projet quand un script change")),
      h("small", {}, "Réécrit seulement la section entre <!-- BLOXFORGE:START --> et <!-- BLOXFORGE:END --> de CLAUDE.md / AGENTS.md, plus .blocforge/project-map.md. Tes notes autour ne sont jamais touchées. Bouton manuel : « Sync AI Context » dans la Carte du jeu ou Ctrl K."),
    ),
    h("label", { class: "toggle" }, notif, h("span", {}, "Notifications Windows quand un agent a fini ou a besoin de toi (si BloxForge n'est pas au premier plan)")),
    h(
      "div",
      { class: "field" },
      h("label", { class: "toggle" }, usage, h("span", {}, "Envoyer des statistiques d'usage anonymes")),
      h("small", {}, "Un simple compteur (une fois par jour, et quand tu lances un service de « Mon jeu ») pour savoir combien de personnes utilisent BloxForge. Aucun identifiant, aucun nom de jeu, aucun code."),
    ),
    h("button", { class: "btn primary", onclick: save }, "Enregistrer"),
    renderUpdateField(),
  );
}

/* ---------- Documentation ---------- */
function renderDocs() {
  return h("div", { class: "page narrow" }, h("div", { class: "md", html: md(window.BF_DOCS || "") }));
}

boot();
