"use strict";
/* =====================================================================
 * Plugins Roblox Studio que les agents peuvent utiliser.
 * L'utilisateur coche les plugins et explique à quoi ils servent ; les agents
 * reçoivent la liste et la façon de s'en servir avec chaque demande.
 * ===================================================================== */

function openPluginsDialog() {
  const saved = new Map(((state.settings && state.settings.studioPlugins) || []).map((p) => [p.name, { ...p, on: true }]));
  const rows = new Map(saved); // nom -> { name, note, on, windows }
  const listBox = h("div", { class: "plugin-list" });
  const status = h("div", { class: "faint", style: { margin: "6px 0 10px", minHeight: "18px" } });
  const manual = h("input", { class: "input", placeholder: "Nom d'un plugin à ajouter à la main…" });

  const draw = () => {
    const all = [...rows.values()].sort((a, b) => (b.on - a.on) || a.name.localeCompare(b.name));
    if (!all.length) {
      listBox.replaceChildren(h("div", { class: "empty", style: { padding: "18px" } }, "Aucun plugin pour l'instant. Ouvre Roblox Studio puis clique sur « Détecter ».", ));
      return;
    }
    listBox.replaceChildren(
      ...all.map((r) => {
        const box = h("input", { type: "checkbox", checked: r.on ? true : null, onchange: (e) => ((r.on = e.target.checked), draw()) });
        const note = h("textarea", {
          class: "input",
          rows: 2,
          placeholder: `À quoi sert ${r.name} et comment l'utiliser (ex. « pour les animations : crée l'animation avec, puis exporte-la »)`,
          oninput: (e) => (r.note = e.target.value),
        });
        note.value = r.note || "";
        return h(
          "div",
          { class: `plugin-row ${r.on ? "on" : ""}` },
          h(
            "label",
            { class: "plugin-head" },
            box,
            h("b", {}, r.name),
            r.windows && r.windows.length > 1 ? h("span", { class: "faint" }, `${r.windows.length} fenêtres`) : null,
            !r.windows ? h("span", { class: "faint" }, "non détecté") : null,
          ),
          r.on ? note : null,
        );
      }),
    );
  };

  const detect = async () => {
    status.textContent = "Lecture des plugins dans Roblox Studio…";
    try {
      const found = await bf.sync.plugins();
      for (const f of found) {
        const r = rows.get(f.name);
        if (r) r.windows = f.windows;
        else rows.set(f.name, { name: f.name, note: "", on: false, windows: f.windows });
      }
      status.textContent = `${found.length} plugin(s) trouvé(s) dans Studio.`;
    } catch (err) {
      status.textContent = String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
    }
    draw();
  };

  const addManual = () => {
    const name = manual.value.trim();
    if (!name) return;
    const r = rows.get(name) || { name, note: "", windows: null };
    r.on = true;
    rows.set(name, r);
    manual.value = "";
    draw();
  };
  manual.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), addManual()));

  dialog(
    (close) => [
      h("h2", {}, "Plugins Studio pour les agents"),
      h(
        "p",
        { class: "muted", style: { marginTop: 0 } },
        "Coche les plugins que les agents peuvent utiliser et explique à quoi ils servent. Ils peuvent ouvrir leurs fenêtres, lire ce qu'elles affichent et travailler sur ce qu'ils créent. Ils ne peuvent pas cliquer dans un plugin : dans ce cas, ils te diront sur quoi cliquer.",
      ),
      h("div", { class: "row" }, h("button", { class: "btn small", onclick: detect }, icon("refresh", 13), "Détecter dans Studio"), h("span", { class: "spacer" })),
      status,
      listBox,
      h("div", { class: "row", style: { marginTop: "10px" } }, manual, h("button", { class: "btn", onclick: addManual }, icon("plus", 13), "Ajouter")),
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { class: "btn", onclick: close }, "Annuler"),
        h(
          "button",
          {
            class: "btn primary",
            onclick: async () => {
              const studioPlugins = [...rows.values()].filter((r) => r.on).map((r) => ({ name: r.name, note: (r.note || "").trim() }));
              const next = await safe(() => bf.settings.set({ studioPlugins }), studioPlugins.length ? `${studioPlugins.length} plugin(s) disponible(s) pour les agents.` : "Les agents n'utiliseront aucun plugin.");
              if (next) {
                state.settings = next;
                close();
              }
            },
          },
          "Enregistrer",
        ),
      ),
    ],
    "plugins-dialog",
  );
  draw();
  detect();
}
