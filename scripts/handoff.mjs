#!/usr/bin/env bun
// Hand the operator a step from a script or service (no agent session), e.g. a timer that needs enabling.
//   bun scripts/handoff.mjs create --title "…" [--command "…"] [--steps "…"] [--location "…"] [--machine <host> | --device <paired device>] [--why "…"] [--issue 42] [--session <key>]
//   bun scripts/handoff.mjs list [--state pending|closed|all]
// Calls the Gateway method openclaw-handoffs-panel.<create|list> through the OpenClaw CLI (set OPENCLAW_BIN if `openclaw` is not on PATH).
import { execFileSync } from "node:child_process";

const BIN = process.env.OPENCLAW_BIN || "openclaw";
const [cmd, ...rest] = process.argv.slice(2);
const opt = {};
for (let i = 0; i < rest.length; i++) if (rest[i].startsWith("--")) opt[rest[i].slice(2)] = rest[i + 1]?.startsWith("--") ? true : rest[++i];

const call = (method, params) => {
  const out = execFileSync(BIN, ["gateway", "call", `openclaw-handoffs-panel.${method}`, "--params", JSON.stringify(params), "--json"], { encoding: "utf8", timeout: 60000 });
  return JSON.parse(out.slice(out.indexOf("{")));
};

if (cmd === "create") {
  if (!opt.title) { console.error("--title is required"); process.exit(2); }
  const r = call("create", { title: opt.title, command: opt.command, steps: opt.steps, location: opt.location, machine: opt.machine, device: opt.device, why: opt.why, issue: opt.issue, sessionKey: opt.session, blocking: opt["not-blocking"] ? false : undefined });
  if (r.ok === false) { console.error(r.message); process.exit(1); }
  console.log(`${r.handoff.id}${r.handoff.duplicate ? " (already pending)" : ""}: ${r.handoff.title}`);
} else if (cmd === "list") {
  const r = call("list", { state: opt.state || "pending" });
  for (const h of r.handoffs) console.log(`${h.id} [${h.state}] ${h.title}`);
  if (!r.handoffs.length) console.log("No hand-offs.");
} else {
  console.error("usage: handoff.mjs create --title … | list [--state …]");
  process.exit(2);
}
