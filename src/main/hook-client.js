#!/usr/bin/env node
/**
 * Appelé par Claude Code (hooks) dans un panneau BlocForge.
 * Lit l'événement sur stdin, le transmet à l'app via HTTP local, et écrit la
 * réponse de l'app sur stdout (Claude Code la lit : refus, contexte…).
 * Hors de BlocForge (variables absentes) ou si l'app ne répond pas : ne bloque rien.
 */
const http = require("http");

const event = process.argv[2] || "";
const port = Number(process.env.BLOCFORGE_HOOK_PORT || 0);
const pane = process.env.BLOCFORGE_PANE || "";
const token = process.env.BLOCFORGE_HOOK_TOKEN || "";

if (!port || !pane || !token) process.exit(0);

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", send);
setTimeout(send, 2000);

let sent = false;
function send() {
  if (sent) return;
  sent = true;
  let payload = {};
  try {
    payload = JSON.parse(input || "{}");
  } catch {}
  const ti = payload.tool_input || {};
  const body = JSON.stringify({
    pane,
    event,
    payload: {
      prompt: payload.prompt,
      message: payload.message,
      session_id: payload.session_id,
      cwd: payload.cwd,
      tool_name: payload.tool_name,
      tool_input: { file_path: ti.file_path, notebook_path: ti.notebook_path, is_start: ti.is_start },
    },
  });
  const req = http.request(
    { host: "127.0.0.1", port, path: "/hook", method: "POST", headers: { "content-type": "application/json", "x-blocforge-token": token }, timeout: 4000 },
    (res) => {
      let out = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (out += c));
      res.on("end", () => {
        try {
          const data = JSON.parse(out || "{}");
          if (data && data.hookSpecificOutput) process.stdout.write(JSON.stringify(data));
        } catch {}
        process.exit(0);
      });
    },
  );
  req.on("error", () => process.exit(0));
  req.on("timeout", () => process.exit(0));
  req.end(body);
}
