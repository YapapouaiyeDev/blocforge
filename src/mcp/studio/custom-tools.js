"use strict";
/**
 * Outils MCP personnalisés de l'utilisateur.
 *
 * Deux fichiers sont lus (le projet d'abord, puis le fichier global) :
 *   <jeu>/.blocforge/mcp-tools.json
 *   %APPDATA%/BlocForge/studio-tools.json
 *
 * Format :
 * {
 *   "tools": [
 *     {
 *       "name": "build_shop",
 *       "description": "Construit la boutique dans Workspace.Shop",
 *       "inputSchema": { "type": "object", "properties": { "color": { "type": "string" } } },
 *       "timeout": 30000,
 *       "luau": "local color = ARGS.color or \"#ff8800\"\nreturn { ok = true }"
 *     }
 *   ]
 * }
 *
 * Le code Luau reçoit ses arguments dans la variable globale ARGS et peut utiliser
 * les mêmes aides que les outils intégrés (BF.resolve, BF.ser, BF.setProps…).
 */
const path = require("path");
const { readJson } = require("./bridge");
const { globalToolsFile } = require("./paths");

const NAME = /^[a-z][a-z0-9_]{1,47}$/;

function entries(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw.tools)) return raw.tools;
  return [];
}

/** Charge les outils personnalisés visibles depuis ce dossier de jeu. */
function loadCustomTools(cwd, reserved = new Set()) {
  const files = [path.join(cwd || process.cwd(), ".blocforge", "mcp-tools.json"), globalToolsFile()];
  const used = new Set(reserved);
  const out = [];
  const warnings = [];
  for (const file of files) {
    for (const raw of entries(readJson(file, null))) {
      if (!raw || typeof raw !== "object") continue;
      const name = String(raw.name || "").trim();
      if (!NAME.test(name)) {
        warnings.push(`${path.basename(file)} : nom d'outil invalide « ${name} » (minuscules, chiffres, _)`);
        continue;
      }
      if (used.has(name)) {
        warnings.push(`${path.basename(file)} : « ${name} » ignoré (nom déjà utilisé)`);
        continue;
      }
      if (typeof raw.luau !== "string" || !raw.luau.trim()) {
        warnings.push(`${path.basename(file)} : « ${name} » sans code luau`);
        continue;
      }
      used.add(name);
      out.push({
        name,
        custom: true,
        description: String(raw.description || `Outil personnalisé « ${name} » (${path.basename(file)})`).slice(0, 1000),
        inputSchema: raw.inputSchema && typeof raw.inputSchema === "object" ? raw.inputSchema : { type: "object", properties: {} },
        code: raw.luau,
        timeout: Math.max(2000, Math.min(Number(raw.timeout) || 30000, 120000)),
        file,
      });
    }
  }
  return { tools: out, warnings };
}

module.exports = { loadCustomTools };
