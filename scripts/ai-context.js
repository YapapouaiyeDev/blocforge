#!/usr/bin/env node
/**
 * Sync AI Context en ligne de commande (même moteur que le bouton de BloxForge).
 *
 *   node scripts/ai-context.js <dossier-du-jeu> [--watch] [--no-studio]
 *   npm run ai-context -- <dossier-du-jeu> --watch
 *
 * Écrit .blocforge/project-map.{json,md} et la section <!-- BLOXFORGE:START --> … <!-- BLOXFORGE:END -->
 * de CLAUDE.md (et AGENTS.md / GEMINI.md s'ils existent). Le reste de ces fichiers n'est pas touché.
 * Fonctionne aussi pour un projet Rojo en Luau pur (sans roblox-ts).
 */
const path = require("path");
const fs = require("fs");
const aisync = require("../src/main/aisync");
const playwatch = require("../src/main/playwatch");

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const dir = path.resolve(args.find((a) => !a.startsWith("--")) || ".");
const studio = !flags.has("--no-studio");

if (flags.has("--help") || flags.has("-h")) {
  console.log("Usage : node scripts/ai-context.js <dossier-du-jeu> [--watch] [--no-studio]");
  process.exit(0);
}
if (!fs.existsSync(path.join(dir, "default.project.json"))) {
  console.error(`default.project.json introuvable dans ${dir} : ce n'est pas un projet Rojo.`);
  process.exit(1);
}

function report(r) {
  const s = r.stats;
  console.log(`[ai-context] ${r.written.length ? `écrit : ${r.written.join(", ")}` : "rien n'a changé"} — ${s.remotes} remote(s), ${s.modules} ModuleScript(s), ${s.scripts} script(s), ${s.tags} tag(s)`);
  if (r.studioFresh) console.log(`[ai-context] Explorer Studio capturé (${s.studio.place}).`);
  else if (r.studioReason) console.log(`[ai-context] Studio non capturé : ${r.studioReason}${s.studio ? ` (capture du ${s.studio.capturedAt} réutilisée)` : ""}`);
  for (const e of r.errors) console.error(`[ai-context] ERREUR ${e}`);
}

(async () => {
  const r = await aisync.sync(dir, { studio });
  report(r);
  if (!flags.has("--watch")) {
    playwatch.stopClient();
    process.exit(r.errors.length ? 2 : 0);
  }
  console.log(`[ai-context] surveillance de ${dir} (Ctrl+C pour arrêter)…`);
  aisync.watch(dir, (ev) => (ev.type === "error" ? console.error(`[ai-context] ${ev.error}`) : report(ev)));
  process.on("SIGINT", () => {
    aisync.unwatchAll();
    playwatch.stopClient();
    process.exit(0);
  });
})().catch((err) => {
  console.error(`[ai-context] ${err.message}`);
  playwatch.stopClient();
  process.exit(1);
});
