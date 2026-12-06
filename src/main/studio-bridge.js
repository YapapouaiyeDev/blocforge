const fs = require("fs");
const path = require("path");
const { pluginDirs } = require("../mcp/studio/paths");
const bridge = require("../mcp/studio/bridge");

/**
 * MCP BloxForge Studio : le plugin qui se branche dans Roblox Studio et le pont local.
 *
 * Au démarrage, BloxForge :
 *   - installe (ou met à jour) le plugin `BloxForgeBridge.lua` dans le dossier des plugins
 *     locaux de Studio, pour que Studio se connecte tout seul au pont ;
 *   - lance le pont local (démon node détaché, un seul par ordinateur), partagé par tous
 *     les serveurs MCP des agents.
 *
 * Studio ne charge les plugins qu'à son démarrage : après la première installation, il faut
 * rouvrir Studio (BloxForge le rappelle dans la pastille Studio).
 */
// Studio ne charge QUE les `.lua` (un `.luau` dans le dossier Plugins est ignoré sans message).
const PLUGIN_NAME = "BloxForgeBridge.lua";
const LEGACY_NAMES = ["BloxForgeBridge.luau"];

function sourceFile() {
  return path.join(__dirname, "..", "mcp", "studio", "plugin", PLUGIN_NAME);
}

/** Copie le plugin dans les dossiers de plugins locaux ; renvoie les fichiers écrits. */
function installPlugin() {
  let source;
  try {
    source = fs.readFileSync(sourceFile(), "utf8");
  } catch {
    return [];
  }
  const written = [];
  for (const dir of pluginDirs()) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      // Ancienne version en .luau : Studio l'ignorait, on la retire.
      for (const legacy of LEGACY_NAMES) {
        fs.rmSync(path.join(dir, legacy), { force: true });
      }
      const file = path.join(dir, PLUGIN_NAME);
      const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      if (current !== source) {
        fs.writeFileSync(file, source, "utf8");
        written.push(file);
      }
    } catch {
      // Dossier protégé : on n'empêche pas BloxForge de démarrer.
    }
  }
  return written;
}

function installed() {
  return pluginDirs().some((dir) => fs.existsSync(path.join(dir, PLUGIN_NAME)));
}

/** Installe le plugin et s'assure que le pont tourne. */
async function ensure() {
  const written = installPlugin();
  const info = await bridge.ensureBridge().catch(() => null);
  return {
    plugin: { installed: installed(), updated: written },
    bridge: info ? { up: true, port: info.port } : { up: false },
  };
}

module.exports = { ensure, installPlugin, installed, PLUGIN_NAME };
