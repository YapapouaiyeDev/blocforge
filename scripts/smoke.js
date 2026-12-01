/**
 * Test de fumée : lance la vraie app, crée un jeu, ouvre des agents (vrais terminaux),
 * parcourt toutes les vues et prend des captures.
 *   BLOCFORGE_SMOKE_DIR=<dossier> BLOCFORGE_SMOKE_STEPS=all|deps,sync,agent,shell,views npx electron scripts/smoke.js
 */
const path = require("path");
const fs = require("fs");
const { app, BrowserWindow } = require("electron");

const outDir = process.env.BLOCFORGE_SMOKE_DIR;
if (!outDir) throw new Error("BLOCFORGE_SMOKE_DIR manquant");
fs.mkdirSync(outDir, { recursive: true });
const userData = path.join(outDir, "userData");

require("../src/main/main.js");
// Après main.js : il force le dossier de données de l'app (« BlocForge »). Sans ça, le test
// écrirait dans les vrais réglages de l'utilisateur (dossier des jeux, modèle…).
app.setPath("userData", userData);
if (app.getPath("userData") !== userData) throw new Error("Le test n'utilise pas son propre dossier de données : arrêt.");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log("[smoke]", ...a);
const errors = [];

app.whenReady().then(async () => {
  await wait(2000);
  const win = BrowserWindow.getAllWindows()[0];
  win.webContents.on("console-message", (e) => {
    const lvl = e.level;
    if (lvl === "error" || lvl === 3) errors.push(e.message);
    log("console", lvl, e.message.slice(0, 300));
  });
  win.webContents.on("preload-error", (_e, p, err) => log("preload-error", err.message));
  win.show();
  win.focus();
  const js = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => {
    try {
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(outDir, `${name}.png`), img.toPNG());
      log("capture", name);
    } catch (err) {
      log("capture impossible", name, err.message);
    }
  };
  const text = async (sel = "#main") => js(`(document.querySelector(${JSON.stringify(sel)})?.innerText || "").replace(/\\s+/g, " ").slice(0, 400)`);
  const steps = (process.env.BLOCFORGE_SMOKE_STEPS || "all").split(",");
  const want = (s) => steps.includes("all") || steps.includes(s);
  try {
    await wait(2500);
    await shot("01-accueil");
    log("accueil", await text());
    // Le dossier doit exister : sinon settings.get() revient au vrai dossier des jeux de l'utilisateur.
    fs.mkdirSync(path.join(outDir, "workspace"), { recursive: true });
    const ws = path.join(outDir, "workspace").replace(/\\/g, "\\\\");
    await js(`bf.settings.set({ workspaceDir: "${ws}", model: "haiku" }).then(s => { state.settings = s; })`);
    await js(`goHome("new")`);
    await wait(500);
    await js(`document.querySelector(".newproj input").value = "Obby des Nuages"; document.querySelector(".newproj input").dispatchEvent(new Event("input"))`);
    await wait(400);
    await shot("02-nouveau-projet");
    const proj = await js(`bf.projects.create("Obby des Nuages")`);
    log("projet", proj.path);
    const P = JSON.stringify(proj.path);
    await js(`refreshProjects().then(() => openProject(${P}))`);
    await wait(800);
    await shot("03-agents-vide");
    log("lanceur", await text());
    log("toolbar", await text("#toolbar"));
    log("tabs", await text("#tabs"));

    if (want("deps")) {
      const r = await js(`bf.projects.installDeps(${P})`);
      log("deps", r.ok, r.code);
    }
    if (want("sync")) {
      await js(`startSync(state.P.get(${P}))`);
      for (let i = 0; i < 60; i++) {
        const st = await js(`bf.sync.status(${P})`);
        if (st.compile === "ok" && st.rojo === "listening") {
          log("sync", JSON.stringify(st));
          break;
        }
        await wait(1000);
      }
      log("toolbar sync", await text("#toolbar"));
    }
    if (want("shell")) {
      const info = await js(`addAgent(state.P.get(${P}), "shell").then(i => i && i.id)`);
      await wait(2500);
      await js(`bf.term.write(${JSON.stringify(info)}, "echo BF_SHELL_OK\\r")`);
      await wait(2000);
      const buf = await js(`bf.term.buffer(${JSON.stringify(info)})`);
      log("shell", /BF_SHELL_OK[\s\S]*BF_SHELL_OK/.test(buf) ? "OK (écho reçu)" : "ECHEC", JSON.stringify(buf.slice(-200)));
      const screen = await js(`(() => { const t = T.get(${JSON.stringify(info)}); if (!t || !t.term) return "pas de terminal"; const b = t.term.buffer.active; let s = ""; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + "\\n"; return s.trim().slice(-300); })()`);
      log("shell écran xterm", JSON.stringify(screen));
    }
    if (want("agent")) {
      const id = await js(`addAgent(state.P.get(${P}), "claude", { prompt: "Lis src/shared/config.ts et dis-moi en une phrase le nom de la monnaie du jeu. Ne modifie rien." }).then(i => i && i.id)`);
      const ID = JSON.stringify(id);
      log("agent claude", id);
      let info = null;
      for (let i = 0; i < 40; i++) {
        await wait(3000);
        info = await js(`state.P.get(${P}).panes.get(${ID})`);
        if (i % 3 === 0) log("agent état", JSON.stringify({ status: info.status, busy: info.busy, title: info.title, lastDoneAt: info.lastDoneAt, attention: info.attention }));
        if (info.lastDoneAt) break;
      }
      await shot("04-agent-claude");
      const screen = await js(`(() => { const t = T.get(${ID}); if (!t || !t.term) return "pas de terminal"; const b = t.term.buffer.active; let s = ""; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + "\\n"; return s.replace(/\\n{3,}/g, "\\n\\n").trim().slice(-900); })()`);
      log("agent écran", screen);
      log("agent final", JSON.stringify(info));
      const versions = await js(`bf.versions.list(${P}).then(v => v.list.map(x => x.subject))`);
      log("versions", JSON.stringify(versions));
      // pause / reprise
      await js(`pauseAll(state.P.get(${P}))`);
      await wait(1500);
      log("après pause", JSON.stringify(await js(`[...state.P.get(${P}).panes.values()].map(p => p.status)`)), await text("#toolbar"));
      await shot("05-pause");
      await js(`resumeAll(state.P.get(${P}))`);
      await wait(8000);
      const after = await js(`(() => { const t = T.get(${ID}); const b = t.term.buffer.active; let s = ""; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + "\\n"; return s.replace(/\\n{3,}/g, "\\n\\n").trim().slice(-500); })()`);
      log("après reprise", JSON.stringify(await js(`[...state.P.get(${P}).panes.values()].map(p => p.status)`)), JSON.stringify(after));
      await shot("06-reprise");
    }
    if (want("grid")) {
      for (let i = 0; i < 4; i++) await js(`addAgent(state.P.get(${P}), "shell")`);
      await wait(3500);
      await js(`setView("agents")`);
      await wait(1500);
      await shot("07-grille");
      log("grille", await js(`getComputedStyle(document.querySelector(".agents")).gridTemplateColumns + " | " + document.querySelectorAll(".pane").length + " panneaux"`));
      log("onglet", await text("#tabs"));
    }
    if (want("views")) {
      for (const v of ["versions", "map", "assets", "mygame"]) {
        await js(`setView(${JSON.stringify(v)})`);
        await wait(1800);
        await shot(`10-${v}`);
        log(`vue ${v}`, await text());
      }
      await js(`state.P.get(${P}).mygame = "wiki"; render()`);
      await wait(500);
      log("mon jeu wiki", await text());
      await js(`setView("agents"); toggleNotes()`);
      await wait(1200);
      await shot("11-notes");
      log("notes", await text("#drawer-right"));
      await js(`state.P.get(${P}).note = "Bienvenue.md"; renderDrawers()`);
      await wait(800);
      log("note ouverte", await text("#drawer-right"));
      await js(`toggleNotes(); toggleLibrary()`);
      await wait(1200);
      await shot("12-bibliotheque");
      log("bibliothèque", await text("#drawer-left"));
      await js(`toggleLibrary(); openPalette(); document.getElementById("palette-input").value = "vers"; buildPalette("vers")`);
      await wait(400);
      await shot("13-palette");
      log("palette", await text("#palette-list"));
      await js(`closePalette(); openAddAgentMenu(document.querySelector("#toolbar .tool:nth-last-child(2)"), state.P.get(${P}))`);
      await wait(300);
      await shot("14-menu-agents");
      log("menu agents", await text("#menu"));
      await js(`closeMenu(); goHome("setup")`);
      await wait(3500);
      await shot("15-preparation");
      await js(`goHome("settings")`);
      await wait(400);
      await shot("16-reglages");
      await js(`goHome("docs")`);
      await wait(400);
      await shot("17-docs");
      await js(`goHome("projects")`);
      await wait(600);
      await shot("18-accueil-jeux");
      log("accueil jeux", await text());
    }
  } catch (err) {
    log("ERREUR", err && err.stack ? err.stack : err);
  }
  log("erreurs console", errors.length ? errors.join(" | ") : "aucune");
  app.quit();
});
