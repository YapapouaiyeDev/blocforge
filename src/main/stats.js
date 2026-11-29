/**
 * Statistiques d'usage anonymes, sans serveur et sans rien ralentir.
 *
 * Chaque événement = télécharger un minuscule fichier de la release « stats » du repo public
 * des installateurs. GitHub compte les téléchargements de chaque fichier : `npm run stats`
 * lit ces compteurs. Aucune donnée n'est envoyée (pas d'identifiant, pas de nom de jeu) :
 * seulement « ce fichier a été téléchargé une fois de plus ».
 *
 *   install.txt          une fois par installation (premier lancement)
 *   jour.txt             une fois par jour d'utilisation et par ordinateur
 *   mission-<id>.txt     une fois par jour quand un service « Mon jeu » est lancé
 *
 * Désactivable dans les Réglages. Rien n'est envoyé en développement (npm start).
 */
const { app, net } = require("electron");
const path = require("path");
const { readJson, writeJson } = require("./util");
const settings = require("./settings");

// En dur : dans l'app installée, electron-builder retire le bloc « build » du package.json
// (même repo que build.publish, lu par scripts/stats.js).
const BASE = "https://github.com/YapapouaiyeDev/blocforge-releases/releases/download/stats/";

/** Liste fermée : rien d'autre ne peut être compté. */
const EVENTS = new Set(["install", "jour", "mission-analytics", "mission-thumbnails", "mission-wiki", "mission-launch"]);

function file() {
  return path.join(app.getPath("userData"), "stats.json");
}

function enabled() {
  return app.isPackaged && settings.get().usageStats !== false;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function hit(name) {
  try {
    const req = net.request({ url: `${BASE}${name}.txt`, method: "GET", redirect: "follow" });
    req.on("response", (res) => {
      res.on("data", () => {});
      res.on("end", () => {});
      res.on("error", () => {});
    });
    req.on("error", () => {});
    req.end();
  } catch {}
}

/** Compte un événement au plus une fois par jour (ou une seule fois pour « install »). */
function track(name) {
  // Les statistiques ne doivent jamais gêner l'app : toute erreur est ignorée.
  try {
    return trackUnsafe(name);
  } catch {
    return false;
  }
}

function trackUnsafe(name) {
  if (!EVENTS.has(name) || !enabled()) return false;
  const st = readJson(file(), {});
  const key = name === "install" ? "install" : `${name}:${today()}`;
  if (st[key]) return false;
  // On ne garde que les clés du jour (et l'installation) : le fichier reste minuscule.
  const next = Object.fromEntries(Object.entries(st).filter(([k]) => k === "install" || k.endsWith(today())));
  next[key] = true;
  writeJson(file(), next);
  hit(name);
  return true;
}

/** Au démarrage (après quelques secondes) puis chaque heure, pour les apps laissées ouvertes plusieurs jours. */
function init() {
  const tick = () => {
    track("install");
    track("jour");
  };
  setTimeout(tick, 15 * 1000);
  setInterval(tick, 60 * 60 * 1000);
}

module.exports = { init, track };
