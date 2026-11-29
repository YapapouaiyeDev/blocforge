#!/usr/bin/env node
/**
 * Hooks d'Antigravity CLI (.agents/hooks.json) dans un panneau BloxForge.
 * Traduit les événements d'Antigravity vers ceux de Claude Code, les envoie à l'app
 * (même serveur local que hook-client.js) et renvoie la réponse au format Antigravity :
 *   PreToolUse    → { decision: "deny", reason }  (refus : playtest, fichiers réservés, ton test…)
 *   PreInvocation → { injectSteps: [systemMessage] } (ce que font les autres agents, consignes)
 * Hors de BloxForge (variables absentes) ou si l'app ne répond pas : ne bloque rien.
 */
const http = require("http");

const port = Number(process.env.BLOCFORGE_HOOK_PORT || 0);
const pane = process.env.BLOCFORGE_PANE || "";
const token = process.env.BLOCFORGE_HOOK_TOKEN || "";
const EDIT_TOOLS = /^(write_to_file|replace_file_content|multi_replace_file_content|edit_file|create_file)$/;

let input = "";
let done = false;
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", run);
setTimeout(run, 2000);

// Rien sur la sortie = « pas d’objection ». Attention : « {} » est pris comme un REFUS par Antigravity
// pour les outils MCP. On n’écrit donc que pour refuser, ajouter une consigne, ou après un outil (PostToolUse).
function finish(out) {
  if (done) return;
  done = true;
  if (out) process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

function post(event, payload, cb) {
  if (!port || !pane || !token) return cb(null);
  const req = http.request(
    { host: "127.0.0.1", port, path: "/hook", method: "POST", headers: { "content-type": "application/json", "x-blocforge-token": token }, timeout: 4000 },
    (res) => {
      let out = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (out += c));
      res.on("end", () => {
        try {
          cb(JSON.parse(out || "{}"));
        } catch {
          cb(null);
        }
      });
    },
  );
  req.on("error", () => cb(null));
  req.on("timeout", () => (req.destroy(), cb(null)));
  req.end(JSON.stringify({ pane, event, payload }));
}

/** Outil Antigravity → nom et entrée façon Claude Code (ce que comprend la coordination). */
function mapTool(call) {
  const name = (call && call.name) || "";
  let args = (call && call.args) || {};
  if (name === "call_mcp_tool") {
    let a = args.Arguments;
    if (typeof a === "string") {
      try {
        a = JSON.parse(a);
      } catch {
        a = {};
      }
    }
    return { tool_name: `mcp__${args.ServerName || "mcp"}__${args.ToolName || ""}`, tool_input: { is_start: a && a.is_start } };
  }
  if (EDIT_TOOLS.test(name)) {
    const file = args.TargetFile || args.AbsolutePath || args.FilePath || args.Path || args.File || args.path;
    return { tool_name: "Edit", tool_input: { file_path: typeof file === "string" ? file : undefined } };
  }
  return null;
}

function run() {
  if (done) return;
  let p = {};
  try {
    p = JSON.parse(input || "{}");
  } catch {}
  const ev = p.hookEventName;
  if (ev === "PreInvocation") {
    return post("Invoke", { prompt: p.lastUserInput, cwd: p.cwd }, (r) =>
      finish(r && r.context ? { injectSteps: [{ systemMessage: { systemMessage: r.context } }] } : null),
    );
  }
  if (ev === "PreToolUse" || ev === "PostToolUse") {
    const t = mapTool(p.toolCall);
    if (!t) return finish(ev === "PostToolUse" ? {} : null);
    return post(ev, { ...t, cwd: p.cwd, noInject: true }, (r) => {
      const h = r && r.hookSpecificOutput;
      if (ev === "PreToolUse" && h && h.permissionDecision === "deny") return finish({ decision: "deny", reason: h.permissionDecisionReason || "Refusé par BloxForge." });
      finish(ev === "PostToolUse" ? {} : null);
    });
  }
  if (ev === "Stop") return post("Stop", { cwd: p.cwd }, () => finish(null));
  finish(null);
}
