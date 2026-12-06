/* BloxForge — vues du jeu : Versions, Carte, Assets, Mon jeu, Bibliothèque, Notes. */
"use strict";

/* =====================================================================
 * Versions & releases
 * ===================================================================== */
function renderVersions(ps) {
  const body = h("div", { class: "page narrow" }, h("div", { class: "muted" }, "Chargement…"));
  const load = async () => {
    const data = await safe(() => bf.versions.list(ps.path));
    if (!data) return;
    ps.travel = data.travel;
    renderToolbar();
    const releaseByHash = new Map(data.releases.map((r) => [r.hash, r]));
    body.replaceChildren(
      h(
        "div",
        { class: "row", style: { marginBottom: "6px" } },
        h("h1", {}, "Versions"),
        h("span", { class: "spacer" }),
        h("button", { class: "btn", onclick: () => snapshotNow(ps).then(load) }, icon("save", 14), "Sauvegarder maintenant"),
        h("button", { class: "btn primary", onclick: () => publishRelease(ps).then(load) }, icon("rocket", 14), "Publier une release"),
      ),
      h("p", { class: "lead" }, "Une sauvegarde est faite après chaque tâche d'agent : tu ne perds jamais rien. Marque une ", h("b", {}, "release"), " quand tu publies une mise à jour sur Roblox : en cas de bug urgent, tu pourras revenir à la version en ligne, corriger, puis revenir au présent."),
      data.travel
        ? h(
            "div",
            { class: "msg accent row", style: { marginBottom: "18px", whiteSpace: "normal" } },
            icon("branch", 18),
            h("div", { style: { flex: 1 } }, h("b", {}, "Tu es revenu dans le passé. "), "Corrige ce qu'il faut (les agents travaillent sur cette version), publie si besoin, puis reviens au présent : tes corrections restent dans l'historique et un agent pourra les reporter."),
            h(
              "button",
              {
                class: "btn primary",
                onclick: async () => {
                  const r = await safe(() => bf.versions.present(ps.path), "Retour au présent.");
                  if (r && r.fixes) offerFixPort(ps, r.fixes);
                  load();
                },
              },
              "Revenir au présent",
            ),
          )
        : null,
      data.releases.length ? h("div", { class: "section-title" }, h("h3", {}, "Releases"), h("span", { class: "badge ok" }, String(data.releases.length))) : null,
      ...data.releases.map((r) =>
        h(
          "div",
          { class: "release-card" },
          icon("tag", 18),
          h("div", { style: { flex: 1 } }, h("b", {}, r.name), h("div", { class: "faint", style: { fontSize: "12px" } }, `${r.tag.replace("release/", "")} · ${timeAgo(r.date)}`)),
          h("button", { class: "btn small", onclick: () => goBack(ps, r.hash, `la release « ${r.name} »`).then(load) }, "Revenir à cette release"),
        ),
      ),
      h("div", { class: "section-title" }, h("h3", {}, "Historique"), h("span", { class: "badge" }, String(data.list.length))),
      h(
        "div",
        { class: "card", style: { padding: 0 } },
        ...(data.list.length
          ? data.list.map((v, i) => {
              const rel = releaseByHash.get(v.hash);
              const kind = rel ? "release" : /^Restauration|^Sauvegarde automatique/.test(v.subject) ? "restore" : /#\d+ :/.test(v.subject) ? "agent" : "";
              return h(
                "div",
                { class: `ver ${kind}` },
                h("span", { class: "node" }),
                h("div", { style: { minWidth: 0 } }, h("div", { class: "s" }, v.subject, rel ? h("span", { class: "badge ok", style: { marginLeft: "8px" } }, icon("tag", 11), rel.name) : null), h("div", { class: "m" }, `${timeAgo(v.date)} · ${v.short}${v.stat ? " · " + v.stat : ""}`)),
                h(
                  "div",
                  { class: "acts" },
                  h("button", { class: "btn small ghost", onclick: () => showDiff(ps, v) }, icon("eye", 13), "Changements"),
                  i === 0 ? h("span", { class: "badge accent" }, "actuelle") : h("button", { class: "btn small", onclick: () => goBack(ps, v.hash, `« ${v.subject} »`).then(load) }, "Revenir ici"),
                ),
              );
            })
          : [h("div", { class: "empty" }, "Aucune version.")]),
      ),
    );
  };
  load();
  return h("div", { class: "scroll" }, body);
}

async function goBack(ps, hash, label) {
  if (!(await confirmDialog("Revenir à cette version ?", `Le code reviendra à ${label}. L'état actuel est sauvegardé : tu pourras revenir au présent en un clic.`, "Revenir"))) return;
  await safe(() => bf.versions.restore(ps.path, hash), "Version restaurée.");
}

function offerFixPort(ps, fixes) {
  const lines = fixes.split("\n").filter((l) => !/Restauration|Sauvegarde automatique/.test(l));
  if (!lines.length) return;
  confirmDialog("Reporter les corrections ?", `Des changements ont été faits pendant le retour en arrière :\n${lines.slice(0, 6).join("\n")}\n\nVeux-tu qu'un agent les reporte sur la version actuelle ?`, "Lancer un agent").then((ok) => {
    if (ok) launchMission(ps, `Pendant un retour à une ancienne version, ces corrections ont été faites (commits git) : ${lines.join(" ; ")}. Le code est revenu au présent. Regarde ces commits avec git show et reporte les corrections utiles sur la version actuelle, sans casser le reste. Vérifie avec npx rbxtsc.`, "Reporter les corrections");
  });
}

async function snapshotNow(ps) {
  const made = await safe(() => bf.versions.snapshot(ps.path, "Sauvegarde manuelle"));
  if (made !== undefined) toast(made ? "Version sauvegardée." : "Rien n'a changé depuis la dernière sauvegarde.", made ? "success" : "info");
}

async function publishRelease(ps) {
  const name = await promptDialog("Publier une release", "Nom de la mise à jour", `Mise à jour du ${new Date().toLocaleDateString("fr-FR")}`, "Publier", "Fais-le au moment où tu publies le jeu sur Roblox (File → Publish to Roblox).");
  if (name === null) return;
  const r = await safe(() => bf.versions.release(ps.path, name));
  if (r) toast(`Release « ${r.name} » enregistrée.`, "success");
}

async function showDiff(ps, v) {
  const text = (await safe(() => bf.versions.diff(ps.path, v.hash))) || "";
  const pre = h("div", { class: "diff" });
  for (const line of text.split("\n").slice(0, 4000)) {
    const cls = line.startsWith("+") && !line.startsWith("+++") ? "a" : line.startsWith("-") && !line.startsWith("---") ? "r" : line.startsWith("@@") || line.startsWith("diff ") ? "h" : "";
    pre.append(h("div", { class: cls }, line || " "));
  }
  dialog((close) => [h("h2", {}, v.subject), pre, h("div", { class: "dialog-actions" }, h("button", { class: "btn", onclick: close }, "Fermer"))], "wide");
}

/* =====================================================================
 * Carte du jeu (vue radiale)
 * ===================================================================== */
function renderMap(ps) {
  const wrap = h("div", { class: "mapwrap" }, h("div", { class: "empty" }, "Analyse du jeu…"));
  bf.map
    .tree(ps.path)
    .then((tree) => drawMap(wrap, ps, tree))
    .catch((e) => wrap.replaceChildren(h("div", { class: "empty" }, e.message)));
  return wrap;
}

function drawMap(wrap, ps, tree) {
  const NS = "http://www.w3.org/2000/svg";
  const s = (tag, attrs = {}, ...kids) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    kids.forEach((c) => el.append(c));
    return el;
  };
  const svg = s("svg");
  const g = s("g");
  svg.append(g);
  const cats = tree.categories.filter((c) => c.items.length || tree.custom);
  const n = Math.max(cats.length, 1);
  const R1 = 230;
  const tip = h("div", { class: "map-tip", hidden: true });
  const showTip = (e, title, detail) => {
    tip.hidden = false;
    tip.replaceChildren(h("b", {}, title), detail ? h("div", { class: "muted" }, detail) : null);
    const r = wrap.getBoundingClientRect();
    tip.style.left = `${e.clientX - r.left + 14}px`;
    tip.style.top = `${e.clientY - r.top + 14}px`;
  };
  const node = (x, y, r, color, label, opts = {}) => {
    const grp = s("g", { style: "cursor:default" });
    grp.append(s("circle", { cx: x, cy: y, r, fill: opts.fill || "#1a1512", stroke: color, "stroke-width": opts.sw || 2 }));
    if (opts.inner) grp.append(s("circle", { cx: x, cy: y, r: r * 0.45, fill: color }));
    if (label) {
      const t = s("text", { x: x + (opts.dx || 0), y: y + (opts.dy || r + 14), fill: opts.text || "#d9cfc4", "font-size": opts.fs || 11, "text-anchor": opts.anchor || "middle", "font-weight": opts.bold ? 700 : 500 });
      t.textContent = label.length > 34 ? label.slice(0, 33) + "…" : label;
      grp.append(t);
    }
    if (opts.tip) {
      grp.addEventListener("mousemove", (e) => showTip(e, label, opts.tip));
      grp.addEventListener("mouseleave", () => (tip.hidden = true));
    }
    return grp;
  };
  const lines = s("g");
  const nodes = s("g");
  g.append(lines, nodes);
  cats.forEach((c, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const cx = Math.cos(a) * R1;
    const cy = Math.sin(a) * R1;
    lines.append(s("path", { d: `M0,0 Q${cx * 0.5 + Math.cos(a + 0.5) * 30},${cy * 0.5 + Math.sin(a + 0.5) * 30} ${cx},${cy}`, stroke: c.color, "stroke-width": 2, fill: "none", opacity: 0.75 }));
    const items = c.items;
    const spread = Math.min(Math.PI * 0.9, Math.max(0.5, items.length * 0.2)) * (n > 4 ? 4 / n : 1);
    const R2 = 150 + Math.min(110, items.length * 7);
    items.forEach((it, j) => {
      const b = a + (items.length === 1 ? 0 : (j / (items.length - 1) - 0.5) * spread * 1.6);
      const rr = R2 + (j % 2) * 34;
      const x = cx + Math.cos(b) * rr;
      const y = cy + Math.sin(b) * rr;
      lines.append(s("line", { x1: cx, y1: cy, x2: x, y2: y, stroke: c.color, "stroke-width": 1.2, opacity: 0.45 }));
      const right = Math.cos(b) >= 0;
      nodes.append(node(x, y, 6.5, c.color, it.name, { fill: c.color, anchor: right ? "start" : "end", dx: right ? 11 : -11, dy: 4, tip: it.detail || "" }));
      (it.children || []).forEach((ch, k) => {
        const bb = b + (k - ((it.children.length - 1) / 2)) * 0.12;
        const x2 = x + Math.cos(bb) * 70;
        const y2 = y + Math.sin(bb) * 70;
        lines.append(s("line", { x1: x, y1: y, x2, y2, stroke: c.color, "stroke-width": 1, opacity: 0.35 }));
        nodes.append(node(x2, y2, 4, c.color, ch.name, { fill: "#1a1512", anchor: right ? "start" : "end", dx: right ? 8 : -8, dy: 4, fs: 10, text: "#a39586", tip: ch.detail || "" }));
      });
    });
    nodes.append(node(cx, cy, 15, c.color, c.name, { inner: true, bold: true, fs: 12.5, dy: 31, text: "#ede4d9", tip: `${items.length} élément(s)` }));
  });
  nodes.append(node(0, 0, 30, "#ee7a30", tree.name, { inner: false, bold: true, fs: 15, dy: 50, sw: 3, text: "#ffffff" }));
  const center = s("text", { x: 0, y: 6, "text-anchor": "middle", "font-size": 18, fill: "#ee7a30", "font-weight": 800 });
  center.textContent = (tree.name || "?").slice(0, 1).toUpperCase();
  nodes.append(center);

  // Pan & zoom
  let view = { x: 0, y: 0, k: 1 };
  const apply = () => {
    const w = wrap.clientWidth;
    const hgt = wrap.clientHeight;
    g.setAttribute("transform", `translate(${w / 2 + view.x},${hgt / 2 + view.y}) scale(${view.k})`);
  };
  const fitAll = () => {
    const bb = g.getBBox();
    const w = wrap.clientWidth;
    const hgt = wrap.clientHeight;
    if (!bb.width || !w) return;
    view.k = Math.min(1.4, Math.min(w / (bb.width + 80), hgt / (bb.height + 120)));
    view.x = -(bb.x + bb.width / 2) * view.k;
    view.y = -(bb.y + bb.height / 2) * view.k + 20;
    apply();
  };
  wrap.addEventListener("wheel", (e) => {
    e.preventDefault();
    const f = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const r = wrap.getBoundingClientRect();
    const mx = e.clientX - r.left - r.width / 2;
    const my = e.clientY - r.top - r.height / 2;
    view.x = mx - (mx - view.x) * f;
    view.y = my - (my - view.y) * f;
    view.k *= f;
    apply();
  });
  let drag = null;
  wrap.addEventListener("mousedown", (e) => {
    if (e.target.closest("button")) return;
    drag = { x: e.clientX - view.x, y: e.clientY - view.y };
    wrap.classList.add("drag");
  });
  window.addEventListener("mousemove", (e) => {
    if (!drag) return;
    view.x = e.clientX - drag.x;
    view.y = e.clientY - drag.y;
    apply();
  });
  window.addEventListener("mouseup", () => {
    drag = null;
    wrap.classList.remove("drag");
  });
  const zoom = (f) => ((view.k *= f), (view.x *= f), (view.y *= f), apply());
  const total = tree.categories.reduce((a, c) => a + c.items.length, 0);
  wrap.replaceChildren(
    svg,
    tip,
    h(
      "div",
      { class: "map-hud" },
      h("span", { class: "badge accent" }, tree.custom ? "Carte tenue par tes agents" : "Carte déduite du code"),
      h("span", { class: "badge" }, `${cats.length} branches · ${total} éléments · ${tree.stats.lines.toLocaleString("fr-FR")} lignes`),
      h("span", { class: "spacer" }),
      h(
        "button",
        {
          class: "btn small",
          onclick: () =>
            launchMission(
              ps,
              "Mets à jour la carte du jeu dans .blocforge/map.json (format décrit dans CLAUDE.md) : lis le code et la map Studio, puis décris le jeu côté gameplay (Gameplay, Économie, Progression, Boutique, Récompenses, Monde, Social, Contenu, Interface), avec pour chaque élément un détail court (chiffres clés, cooldowns, prix). Ne modifie rien d'autre.",
              "Carte du jeu",
            ),
        },
        icon("sparkles", 13),
        tree.custom ? "Mettre à jour avec un agent" : "Faire la carte gameplay avec un agent",
      ),
      h(
        "button",
        { class: "btn small", title: "Régénère .blocforge/project-map.md et la section BloxForge de CLAUDE.md / AGENTS.md (code + Explorer Studio). Tes notes ne sont pas touchées.", onclick: () => syncAiContext(ps) },
        icon("sparkles", 13),
        "Sync AI Context",
      ),
      h("button", { class: "btn small", onclick: () => setView("map") }, icon("refresh", 13), "Actualiser"),
    ),
    h("div", { class: "map-zoom" }, h("button", { class: "iconbtn", onclick: () => zoom(1.2), title: "Zoomer" }, icon("plus", 15)), h("button", { class: "iconbtn", onclick: () => zoom(1 / 1.2), title: "Dézoomer" }, icon("zoomOut", 15)), h("button", { class: "iconbtn", onclick: fitAll, title: "Tout voir" }, icon("maximize", 14))),
  );
  requestAnimationFrame(fitAll);
}

/* =====================================================================
 * Assets du projet
 * ===================================================================== */
const ASSET_FILTERS = [
  ["all", "Tout", "grid"],
  ["image", "Images", "image"],
  ["model", "Modèles 3D", "cube"],
  ["sound", "Sons", "volume"],
  ["music", "Musique", "music"],
  ["animation", "Animations", "film"],
];
const KIND_ICON = { image: "image", model: "cube", sound: "volume", music: "music", animation: "film" };

function assetUrl(scope, rel, project) {
  const path = rel.split("/").map(encodeURIComponent).join("/");
  return scope === "lib" ? `bf-asset://lib/${path}` : `bf-asset://p/${path}?project=${encodeURIComponent(project)}`;
}

function assetThumb(a, scope, project) {
  if (a.kind === "image" || (a.kind === "animation" && /\.(png|jpe?g|webp|gif)$/i.test(a.name))) return h("img", { src: assetUrl(scope, a.rel, project), loading: "lazy", alt: "" });
  return icon(KIND_ICON[a.kind] || "box", 30);
}

function renderAssets(ps) {
  const gridBox = h("div", { class: "scroll" }, h("div", { class: "empty" }, "Chargement…"));
  const side = h("aside", { class: "side-panel", hidden: true });
  const filters = h("div", { class: "filters" });
  const maker = h("div", { class: "sound-maker-slot" });
  let all = [];
  const drawMaker = () => maker.replaceChildren(ps.soundOpen ? renderSoundMaker(ps) : ps.fxOpen ? renderFxMaker(ps) : "");
  ps.redrawAssets = () => (drawMaker(), draw(), renderToolbar());
  const draw = () => {
    filters.replaceChildren(
      ...ASSET_FILTERS.map(([id, label, ic]) => {
        const count = id === "all" ? all.length : all.filter((a) => a.kind === id).length;
        return h("button", { class: `tool ${ps.assetFilter === id ? "active" : ""}`, onclick: () => ((ps.assetFilter = id), draw()) }, icon(ic, 14), label, h("span", { class: "faint" }, String(count)));
      }),
      h("span", { class: "spacer" }),
      !ps.soundOpen ? h("button", { class: "btn small primary", onclick: () => openSoundMaker(ps) }, icon("volume", 13), "Créer un son") : null,
      !ps.fxOpen ? h("button", { class: "btn small primary", onclick: () => openFxMaker(ps) }, icon("sparkles", 13), "Créer un effet") : null,
      h("button", { class: "btn small", onclick: async () => ((await safe(() => bf.assets.import(ps.path))) ? reload() : null) }, icon("upload", 13), "Importer"),
      h("button", { class: "btn small ghost", onclick: () => bf.projects.reveal(ps.path, "assets") }, icon("folder", 13), "Dossier"),
    );
    const list = ps.assetFilter === "all" ? all : all.filter((a) => a.kind === ps.assetFilter);
    if (!list.length && ps.soundOpen && (ps.assetFilter === "sound" || ps.assetFilter === "music")) {
      gridBox.replaceChildren(h("div", { class: "empty" }, ps.assetFilter === "music" ? "Aucune musique pour l'instant : décris-en une ci-dessus." : "Aucun son pour l'instant : décris-en un ci-dessus, il apparaîtra ici."));
      return;
    }
    if (!list.length) {
      gridBox.replaceChildren(
        h(
          "div",
          { class: "page narrow", style: { textAlign: "center" } },
          h("div", { style: { margin: "40px 0 10px", color: "var(--faint)" } }, icon("image", 40)),
          h("h2", {}, "Aucun asset pour l'instant"),
          h("p", { class: "muted" }, "Les agents rangent ici les images, sons, modèles 3D et animations qu'ils créent (dossier assets/ du jeu). Tu peux aussi importer tes fichiers."),
          h(
            "div",
            { class: "chips", style: { justifyContent: "center" } },
            ...[
              "Génère 6 icônes de graines style cartoon (PNG fond transparent, contour noir) dans assets/images",
              "Trouve des sons de clic, d'achat et de victoire libres de droits et range-les dans assets/sounds",
              "Crée un effet d'étincelles quand le joueur ramasse une pièce, avec un son assorti (VFX + SFX)",
              "Crée un modèle 3D simple de coffre au trésor avec Blender en mode headless (si installé) dans assets/models",
            ].map((p) => h("button", { class: "chip", onclick: () => launchMission(ps, p, "Assets") }, icon("sparkles", 13), p.split(" (")[0].split(" dans ")[0])),
          ),
        ),
      );
      return;
    }
    gridBox.replaceChildren(
      h(
        "div",
        { class: "asset-grid" },
        ...list.map((a) =>
          h(
            "button",
            { class: `asset ${ps.assetSel === a.rel ? "sel" : ""}`, onclick: () => ((ps.assetSel = a.rel), draw()) },
            h("div", { class: "thumb" }, assetThumb(a, "p", ps.path)),
            h("div", { class: "meta" }, h("div", { class: "n", title: a.rel }, a.name), h("div", { class: "s" }, a.roblox ? h("span", { class: "badge ok" }, "Sur Roblox") : h("span", {}, "Local"), h("span", {}, fmtSize(a.size)))),
          ),
        ),
      ),
    );
    const sel = all.find((a) => a.rel === ps.assetSel);
    side.hidden = !sel;
    if (sel) {
      side.replaceChildren(
        h("div", { class: "row", style: { marginBottom: "10px" } }, h("b", { style: { flex: 1, wordBreak: "break-all" } }, sel.name), h("button", { class: "iconbtn", onclick: () => ((ps.assetSel = null), draw()) }, icon("close", 14))),
        h("div", { class: "preview-big" }, sel.kind === "image" ? h("img", { src: assetUrl("p", sel.rel, ps.path) }) : icon(KIND_ICON[sel.kind] || "box", 48)),
        sel.kind === "sound" || sel.kind === "music" ? h("audio", { src: assetUrl("p", sel.rel, ps.path), controls: true, style: { width: "100%", marginBottom: "8px" } }) : null,
        h(
          "dl",
          { class: "kv" },
          h("dt", {}, "Fichier"),
          h("dd", { class: "mono" }, `assets/${sel.rel}`),
          h("dt", {}, "Taille"),
          h("dd", {}, fmtSize(sel.size)),
          h("dt", {}, "Modifié"),
          h("dd", {}, timeAgo(sel.updatedAt)),
          h("dt", {}, "Roblox"),
          h("dd", {}, sel.roblox ? sel.roblox.assetId || JSON.stringify(sel.roblox) : "Pas encore envoyé"),
        ),
        h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: "6px" } },
          h("button", { class: "btn", onclick: () => typeIntoAgent(ps, `@assets/${sel.rel} `) }, icon("at", 14), "Mentionner dans l'agent actif"),
          !sel.roblox
            ? h("button", { class: "btn", onclick: () => launchMission(ps, `Envoie l'asset assets/${sel.rel} sur Roblox (outils MCP Studio ou Open Cloud si disponibles), puis note son ID dans assets/manifest.json. Si ce n'est pas possible automatiquement, explique-moi comment faire en 3 étapes.`, "Upload Roblox") }, icon("upload", 14), "Envoyer sur Roblox avec un agent")
            : null,
          h("button", { class: "btn", onclick: () => safe(() => bf.assets.toLibrary(ps.path, sel.rel), "Ajouté à la Bibliothèque.") }, icon("box", 14), "Ajouter à la Bibliothèque"),
          h("button", { class: "btn ghost", onclick: () => bf.projects.openFile(ps.path, `assets/${sel.rel}`) }, icon("eye", 14), "Ouvrir"),
        ),
      );
    }
  };
  const reload = async () => {
    all = (await safe(() => bf.assets.list(ps.path))) || [];
    draw();
  };
  ps.reloadAssets = reload;
  // Les agents sans hooks (OpenCode, Codex…) ne signalent pas leur fin : tant qu'un son
  // est en cours, on regarde régulièrement si de nouveaux fichiers sont arrivés.
  const poll = setInterval(async () => {
    if (!gridBox.isConnected) return clearInterval(poll);
    const jobs = [...(ps.soundJobs || []), ...(ps.fxJobs || [])].filter((j) => {
      const p = ps.panes.get(j.pane);
      return p && p.status === "running";
    });
    if (!jobs.length) return;
    const next = (await bf.assets.list(ps.path).catch(() => null)) || null;
    const sig = (l) => l.map((a) => `${a.rel}:${a.size}`).join("|");
    if (next && sig(next) !== sig(all)) {
      all = next;
      draw();
    }
  }, 4000);
  drawMaker();
  reload();
  return h("div", { style: { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 } }, filters, maker, h("div", { class: "split" }, gridBox, side));
}

/** Ouvre le créateur de sons en haut de la page Assets. */
function openSoundMaker(ps) {
  ps.soundOpen = true;
  ps.fxOpen = false;
  if (ps.assetFilter !== "sound" && ps.assetFilter !== "music") ps.assetFilter = "sound";
  if (ps.view === "assets" && ps.redrawAssets) ps.redrawAssets();
  else setView("assets");
}

/* =====================================================================
 * Bibliothèque partagée (tiroir de gauche)
 * ===================================================================== */
function renderLibrary(el, ps) {
  const body = h("div", { class: "drawer-body" }, h("div", { class: "muted" }, "Chargement…"));
  el.replaceChildren(
    h(
      "div",
      { class: "drawer-head" },
      h("h2", {}, "Bibliothèque"),
      h("button", { class: "btn small ghost", onclick: async () => ((await safe(() => bf.library.import(ps.libCat || null))) ? draw() : null) }, icon("upload", 13), "Importer"),
      h("button", { class: "iconbtn", title: "Ouvrir le dossier", onclick: () => bf.library.reveal() }, icon("folder", 15)),
      h("button", { class: "iconbtn", title: "Fermer", onclick: toggleLibrary }, icon("close", 15)),
    ),
    body,
  );
  const search = h("input", { class: "input", placeholder: "Rechercher des assets (noms en anglais)…", value: ps.libQuery || "" });
  let data = null;
  const list = h("div");
  const drawList = () => {
    const q = (search.value || "").toLowerCase().trim();
    ps.libQuery = search.value;
    if (!data) return;
    if (!q && !ps.libCat) {
      list.replaceChildren(
        h("div", { class: "faint", style: { fontSize: "11.5px", textTransform: "uppercase", letterSpacing: ".06em", margin: "12px 0 8px" } }, "Catégories"),
        h(
          "div",
          { class: "lib-cats" },
          ...data.categories.map((c) => {
            const latest = data.items.find((i) => i.category === c.id && i.kind === "image");
            return h(
              "button",
              { class: "lib-cat", onclick: () => ((ps.libCat = c.id), drawList()) },
              h("div", { class: "thumb" }, latest ? h("img", { src: assetUrl("lib", latest.rel) }) : icon(KIND_ICON[c.kind] || "box", 28)),
              h("div", { class: "meta" }, h("div", {}, h("b", {}, c.label), h("small", {}, `${c.count} asset${c.count > 1 ? "s" : ""}`))),
            );
          }),
        ),
        h("p", { class: "faint", style: { fontSize: "12px", marginTop: "14px" } }, "Partagée entre tous tes jeux. Tes agents peuvent y chercher avant de générer quelque chose de nouveau."),
      );
      return;
    }
    const items = data.items.filter((i) => (!ps.libCat || i.category === ps.libCat) && (!q || i.rel.toLowerCase().includes(q)));
    const cat = data.categories.find((c) => c.id === ps.libCat);
    list.replaceChildren(
      h("button", { class: "back", style: { margin: "12px 0 10px" }, onclick: () => ((ps.libCat = null), (search.value = ""), drawList()) }, icon("chevron", 14), cat ? cat.label : "Toutes les catégories"),
      items.length
        ? h(
            "div",
            { class: "asset-grid small" },
            ...items.map((a) =>
              h(
                "button",
                { class: "asset", title: `${a.rel}\nCliquer pour l'ajouter à ce jeu` },
                h("div", { class: "thumb" }, assetThumb(a, "lib")),
                h("div", { class: "meta" }, h("div", { class: "n" }, a.name)),
              ),
            ),
          )
        : h("div", { class: "empty" }, "Rien ici pour l'instant. Utilise « Importer »."),
    );
    list.querySelectorAll(".asset").forEach((btn, i) =>
      btn.addEventListener("click", async () => {
        const a = items[i];
        if (await safe(() => bf.library.toProject(ps.path, a.rel), `« ${a.name} » ajouté aux assets du jeu.`)) if (ps.view === "assets") render();
      }),
    );
  };
  const draw = async () => {
    data = await safe(() => bf.library.list());
    drawList();
  };
  search.addEventListener("input", drawList);
  body.replaceChildren(search, list);
  draw();
}

/* =====================================================================
 * Notes (tiroir de droite)
 * ===================================================================== */
function renderNotes(el, ps) {
  const body = h("div", { class: "drawer-body" }, h("div", { class: "muted" }, "Chargement…"));
  el.replaceChildren(
    h(
      "div",
      { class: "drawer-head" },
      h("h2", {}, "Notes"),
      h(
        "button",
        {
          class: "btn small",
          onclick: async () => {
            const title = await promptDialog("Nouvelle note", "Titre", "", "Créer");
            if (!title) return;
            const f = await safe(() => bf.notes.create(ps.path, title));
            if (f) {
              ps.note = f;
              ps.notePreview = false;
              renderDrawers();
            }
          },
        },
        icon("plus", 13),
        "Nouvelle note",
      ),
      h("button", { class: "iconbtn", title: "Fermer", onclick: toggleNotes }, icon("close", 15)),
    ),
    body,
  );
  (async () => {
    const list = (await safe(() => bf.notes.list(ps.path))) || [];
    if (ps.note && !list.some((n) => n.file === ps.note)) ps.note = null;
    if (!ps.note) {
      body.replaceChildren(
        ...(list.length
          ? list.map((n) => h("button", { class: "note-item", onclick: () => ((ps.note = n.file), renderDrawers()) }, h("b", {}, n.title), h("small", {}, `${timeAgo(n.updatedAt)} · ${n.preview || "vide"}`)))
          : [h("div", { class: "empty" }, "Aucune note. Les notes servent à t'organiser et à donner des consignes à tes agents (dossier notes/).")]),
      );
      return;
    }
    const text = (await safe(() => bf.notes.read(ps.path, ps.note))) || "";
    const editor = h("textarea", { class: "note-editor", spellcheck: "false" });
    editor.value = text;
    let timer = null;
    const status = h("span", { class: "faint", style: { fontSize: "12px" } }, "Enregistré");
    editor.addEventListener("input", () => {
      status.textContent = "…";
      clearTimeout(timer);
      timer = setTimeout(async () => {
        await safe(() => bf.notes.write(ps.path, ps.note, editor.value));
        status.textContent = "Enregistré";
      }, 500);
    });
    const view = h("div", { class: "note-view md", html: md(text) });
    body.replaceChildren(
      h(
        "div",
        { class: "row", style: { margin: "0 0 10px" } },
        h("button", { class: "back", style: { margin: 0 }, onclick: () => ((ps.note = null), renderDrawers()) }, icon("chevron", 14), "Toutes les notes"),
        h("span", { class: "spacer" }),
        status,
        h(
          "button",
          {
            class: `iconbtn ${ps.notePreview ? "on" : ""}`,
            title: ps.notePreview ? "Modifier" : "Aperçu",
            onclick: async () => {
              if (!ps.notePreview) await safe(() => bf.notes.write(ps.path, ps.note, editor.value));
              ps.notePreview = !ps.notePreview;
              renderDrawers();
            },
          },
          icon(ps.notePreview ? "edit" : "eye", 15),
        ),
        h("button", { class: "iconbtn", title: "Mentionner dans l'agent actif", onclick: () => typeIntoAgent(ps, `@notes/${ps.note} `) }, icon("at", 15)),
        h(
          "button",
          {
            class: "iconbtn",
            title: "Supprimer",
            onclick: async () => {
              if (!(await confirmDialog("Supprimer cette note ?", "Elle reste récupérable dans les Versions.", "Supprimer", true))) return;
              await safe(() => bf.notes.remove(ps.path, ps.note));
              ps.note = null;
              renderDrawers();
            },
          },
          icon("trash", 15),
        ),
      ),
      ps.notePreview ? view : editor,
    );
    if (!ps.notePreview) editor.focus();
  })();
}

/* =====================================================================
 * Mon jeu
 * ===================================================================== */
const MYGAME_TABS = [
  ["overview", "Aperçu", "gamepad"],
  ["analytics", "Analytics", "chart"],
  ["thumbnails", "Miniatures", "photo"],
  ["wiki", "Wiki", "globe"],
  ["launch", "Publication", "rocket"],
];

const SERVICES = {
  analytics: {
    icon: "chart",
    title: "Comprendre tes joueurs",
    lead: "Un agent ajoute des événements d'analytics (AnalyticsService) dans ton jeu : étapes du tutoriel, achats, progression. Les courbes apparaissent dans le Creator Hub (Analytics → Funnels / Economy / Custom).",
    points: ["Entonnoir d'arrivée : chargement → tutoriel → premier objectif", "Économie : gains et dépenses de monnaie, achats Robux", "Événements de progression (niveaux, vagues, rebirths)", "Une note « Analytics » qui explique où lire les chiffres"],
    prompt:
      "Instrumente le jeu avec AnalyticsService (funnels d'onboarding, économie, progression, événements custom) en suivant les bonnes pratiques Roblox actuelles. Ajoute un AnalyticsService côté serveur réutilisable, branche-le sur les systèmes existants, vérifie la compilation, puis écris une note notes/Analytics.md qui explique quels événements existent et où les lire dans le Creator Hub.",
    action: "Mettre en place les analytics",
  },
  thumbnails: {
    icon: "photo",
    title: "Attirer des joueurs",
    lead: "Un agent analyse ton jeu et sa niche, puis prépare des miniatures et une icône qui donnent envie de cliquer.",
    points: ["Analyse du genre et des jeux concurrents qui marchent", "3 concepts de miniature (composition, texte, couleurs)", "Mise en scène dans Studio + captures, ou génération d'images si un outil est disponible", "Fichiers rangés dans assets/thumbnails"],
    prompt:
      "Prépare les miniatures du jeu : 1) lis le code, la carte et les notes pour comprendre le jeu, 2) décris sa niche Roblox et ce qui marche chez les concurrents (WebSearch si utile), 3) propose 3 concepts de miniature 16:9 et 1 icône 512x512 (composition, texte, couleurs), 4) réalise-les : mise en scène dans Studio et captures via les outils MCP, ou génération d'images si un outil d'image est disponible, 5) range les fichiers dans assets/thumbnails et résume dans notes/Miniatures.md.",
    action: "Créer les miniatures",
  },
  wiki: {
    icon: "globe",
    title: "Wiki du jeu",
    lead: "Un agent écrit le wiki des JOUEURS : comment jouer à ton jeu (objectif, contrôles, progression, objets, boutique, astuces). Rien sur le code ni sur le fonctionnement interne. Les pages sont au format GitBook, dans le dossier wiki/.",
    points: ["Comment démarrer, objectif du jeu, contrôles (PC, mobile, manette)", "Progression, monnaies, objets, zones, boss, récompenses : les vrais chiffres du jeu", "Boutique et Game Passes : ce que chaque achat donne au joueur", "Astuces pour bien débuter et FAQ de joueurs", "Aucun détail technique : ni code, ni scripts, ni commandes admin", "Publication sur GitBook via GitHub (Git Sync), ou import des fichiers"],
    prompt:
      "Crée (ou mets à jour) le wiki des JOUEURS du jeu, pour GitBook, dans le dossier wiki/. Ce wiki explique COMMENT JOUER au jeu, du point de vue d'un joueur qui découvre le jeu. Il ne doit JAMAIS parler du fonctionnement interne : pas de code, de scripts, de services, de RemoteEvents, de DataStore, de TypeScript, de Rojo, de Studio, de noms de fichiers ni de commandes admin (console F2 comprise). Si une information n'existe que pour les développeurs, ne la mets pas. " +
      "Pages attendues (adapte-les à ce que le jeu contient vraiment, ne décris rien d'inventé) : Bienvenue (de quoi parle le jeu, en 3 phrases) ; Bien démarrer (premières minutes, premier objectif) ; Contrôles (PC, mobile, manette, touches réelles du jeu) ; Comment gagner / objectif ; Progression (niveaux, vagues, rebirths, zones débloquées, avec les chiffres exacts) ; Monnaies et récompenses (comment en gagner, à quoi elles servent) ; Objets (tableau : nom, effet, prix, comment l'obtenir) ; Boutique et Game Passes (ce que chaque achat apporte au joueur, prix en Robux) ; Astuces et stratégies ; FAQ (questions qu'un joueur se poserait). " +
      "Pour trouver les informations, lis le code et la config, mais REFORMULE tout en langage de joueur, avec les valeurs exactes (prix, durées d'attente, quantités, probabilités de drop, récompenses). Style : phrases courtes, ton amical, pas de jargon. " +
      "Format GitBook : uniquement des fichiers Markdown, PAS de site HTML. wiki/README.md (page d'accueil), wiki/SUMMARY.md (le sommaire : liste de liens Markdown, sections `##`, pages imbriquées par indentation) et une page .md par sujet. Chaque page commence par un titre `# …`, apparaît dans SUMMARY.md, et les liens entre pages sont relatifs. Tu peux utiliser les blocs GitBook comme `{% hint style=\"info\" %}…{% endhint %}` pour les astuces, avec parcimonie. Les images vont dans wiki/.gitbook/assets/ (tu peux y mettre des captures du jeu prises dans Studio si c'est utile). Ajoute aussi à la RACINE du projet un fichier .gitbook.yaml contenant `root: ./wiki/` (s'il existe déjà, garde ses autres réglages). " +
      "Termine en m'expliquant en quelques lignes comment le publier sur GitBook : 1) mettre le projet sur GitHub, 2) dans GitBook, créer un espace puis Configure → GitHub Sync, choisir le dépôt et la branche, 3) vérifier que le dossier lu est wiki/ ; ou sinon importer les fichiers .md à la main. Ne tente pas de publier toi-même.",
    action: "Générer le wiki des joueurs",
    open: "wiki",
    openLabel: "Ouvrir le dossier wiki",
    link: { url: "https://app.gitbook.com", label: "Ouvrir GitBook" },
  },
  launch: {
    icon: "rocket",
    title: "Préparer la publication",
    lead: "Un agent passe en revue le jeu avant la mise en ligne : erreurs, sécurité, sauvegardes, monétisation, réglages Roblox.",
    points: ["Playtest complet et lecture de la console", "Vérification des RemoteEvents (le serveur valide tout)", "DataStore, produits et Game Passes configurés", "Checklist Creator Hub : description, icône, genre, âge"],
    prompt:
      "Prépare la publication du jeu en suivant le skill release : lance un playtest complet dans Studio, lis la console, vérifie la sécurité des RemoteEvents, les sauvegardes DataStore, les produits et Game Passes de config.ts, puis écris notes/Publication.md avec une checklist PASS/FAIL et ce qu'il me reste à faire dans le Creator Hub.",
    action: "Lancer la revue de publication",
  },
};

function renderMyGame(ps) {
  const content = h("div", { class: "scroll" });
  const tabs = h(
    "div",
    { class: "subtabs" },
    ...MYGAME_TABS.map(([id, label, ic]) => h("button", { class: `tool ${ps.mygame === id ? "active" : ""}`, onclick: () => ((ps.mygame = id), render()) }, icon(ic, 14), label)),
  );
  if (ps.mygame === "overview") content.append(renderOverview(ps));
  else content.append(renderService(ps, SERVICES[ps.mygame]));
  return h("div", { style: { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 } }, tabs, content);
}

function renderOverview(ps) {
  const page = h("div", { class: "page" });
  const meta = ps.meta || {};
  const place = h("input", { class: "input", value: meta.placeId || "", placeholder: "ex. 1234567890" });
  const universe = h("input", { class: "input", value: meta.universeId || "", placeholder: "ex. 9876543210" });
  const group = h("input", { class: "input", value: meta.groupId || "", placeholder: "optionnel" });
  const stats = h("div", { class: "grid c4" });
  page.append(
    h(
      "div",
      { class: "row", style: { marginBottom: "22px", gap: "16px" } },
      gameIcon(meta, true),
      h("div", { style: { minWidth: 0 } }, h("h1", { style: { margin: 0 } }, meta.name || "Mon jeu"), h("div", { class: "faint mono", style: { fontSize: "12px" } }, ps.path)),
      h("span", { class: "spacer" }),
      h("button", { class: "btn", onclick: () => bf.projects.openInEditor(ps.path) }, icon("code", 14), "Éditeur de code"),
      h("button", { class: "btn", onclick: () => bf.projects.reveal(ps.path) }, icon("folder", 14), "Dossier"),
    ),
    stats,
    h("div", { class: "section-title" }, h("h3", {}, "Services de ", meta.name || "ton jeu")),
    h(
      "div",
      { class: "grid c2" },
      ...Object.entries(SERVICES).map(([id, s]) =>
        h(
          "div",
          { class: "card service" },
          h("div", { class: "head" }, h("div", { class: "ico" }, icon(s.icon, 20)), h("div", {}, h("b", {}, s.title), h("div", { class: "faint", style: { fontSize: "12px" } }, "Gratuit · fait par tes agents"))),
          h("div", { class: "muted", style: { fontSize: "13px" } }, s.lead),
          h("div", { class: "row" }, h("button", { class: "btn small primary", onclick: () => launchService(ps, id, s) }, icon("sparkles", 13), s.action), h("button", { class: "btn small ghost", onclick: () => ((ps.mygame = id), render()) }, "Détails")),
        ),
      ),
    ),
    h("div", { class: "section-title" }, h("h3", {}, "Identifiants Roblox")),
    h(
      "div",
      { class: "card" },
      h("p", { class: "muted", style: { marginTop: 0 } }, "Optionnel : aide les agents à publier, envoyer des assets et gérer la monétisation (Creator Hub → ton expérience → l'ID est dans l'URL)."),
      h("div", { class: "grid c3" }, h("label", { class: "field" }, h("span", {}, "Place ID"), place), h("label", { class: "field" }, h("span", {}, "Universe ID"), universe), h("label", { class: "field" }, h("span", {}, "Groupe (ID)"), group)),
      h(
        "button",
        {
          class: "btn",
          onclick: async () => {
            const m = await safe(() => bf.projects.update(ps.path, { placeId: place.value, universeId: universe.value, groupId: group.value }), "Enregistré.");
            if (m) ps.meta = m;
          },
        },
        icon("save", 14),
        "Enregistrer",
      ),
    ),
  );
  Promise.all([bf.map.analyze(ps.path).catch(() => null), bf.versions.list(ps.path).catch(() => null), bf.assets.list(ps.path).catch(() => []), bf.notes.list(ps.path).catch(() => [])]).then(([m, v, a, n]) => {
    const stat = (value, label) => h("div", { class: "card" }, h("div", { class: "stat" }, value), h("div", { class: "stat-label" }, label));
    stats.replaceChildren(
      stat(m ? m.totalLines.toLocaleString("fr-FR") : "–", `lignes de code · ${m ? m.fileCount : 0} fichiers`),
      stat(m ? m.systems.filter((s) => s.kind === "service" || s.kind === "controller").length : "–", "systèmes"),
      stat(v ? v.list.length : "–", `versions · ${v ? v.releases.length : 0} release(s)`),
      stat(a.length, `assets · ${n.length} note(s)`),
    );
  });
  return page;
}

/** Lance un service de « Mon jeu » et le compte (statistiques anonymes, une fois par jour). */
function launchService(ps, id, s) {
  bf.stats.track(`mission-${id}`).catch(() => {});
  return launchMission(ps, s.prompt, s.title);
}

function renderService(ps, s) {
  const page = h("div", { class: "page narrow" });
  page.append(
    h("div", { class: "row", style: { gap: "14px", marginBottom: "16px" } }, h("div", { class: "service" }, h("div", { class: "ico" }, icon(s.icon, 22))), h("div", {}, h("h1", { style: { margin: 0 } }, s.title), h("div", { class: "faint" }, "Fait par tes agents — rien à payer en plus."))),
    h("p", { class: "lead" }, s.lead),
    h("div", { class: "card service" }, h("b", {}, "Ce que l'agent va faire"), h("ul", {}, ...s.points.map((p) => h("li", {}, p)))),
    h(
      "div",
      { class: "row", style: { marginTop: "16px" } },
      h("button", { class: "btn primary big", onclick: () => launchService(ps, ps.mygame, s) }, icon("sparkles", 15), s.action),
      s.open
        ? h(
            "button",
            {
              class: "btn big",
              onclick: () =>
                safe(async () => {
                  // openPath renvoie un message d'erreur (sans lever d'exception) si le dossier n'existe pas encore.
                  const err = await bf.projects.reveal(ps.path, s.open);
                  if (err) toast("Le dossier wiki/ n'existe pas encore : génère d'abord le wiki.", "info", 5000);
                }),
            },
            icon("folder", 15),
            s.openLabel || "Ouvrir le dossier",
          )
        : null,
      s.link ? h("button", { class: "btn big", onclick: () => safe(() => bf.tools.openUrl(s.link.url)) }, icon("globe", 15), s.link.label) : null,
    ),
    h("details", { style: { marginTop: "18px" } }, h("summary", { class: "faint", style: { cursor: "pointer" } }, "Voir la consigne envoyée à l'agent"), h("div", { class: "msg", style: { marginTop: "8px", fontSize: "12.5px" } }, s.prompt)),
  );
  return page;
}
