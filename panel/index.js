// OpenClaw plugin: the Hand-offs side panel, page, sidebar entry and session-header chip, and the Gateway methods
// behind them. No tools and no hooks (so no running turn holds it; a new version goes live within seconds).
// Shares the SQLite file with openclaw-handoffs (plugin/), which owns the agent tools.
//
// Methods (scope operator.admin), see src/methods.js:
//   list {state?, sessionKey?, limit?, rank?}   get {id}   setPriority {id, priority}
//   done {id, note?}        the operator did it      -> asking session is woken to verify and continue
//   sendBack {id, comment}  back to the agent   -> asking session is woken to follow the comment ("try it yourself")
//   withdraw {id, reason?}  no longer needed (no wake)
//   openTerminal {id}       opens a terminal app on the hand-off's paired device (src/open-terminal.js)
//   create {...}            for scripts and services that hit a step only a human can do (scripts/handoff.mjs)
// Config: approvers {profileId: name} (empty = any authenticated operator), humanName, issueUrlTemplate, terminal {session, command, remote, log}.
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { defineToolPlugin } from "openclaw/plugin-sdk/tool-plugin";
import { openStore } from "../plugin/src/store.js";
import { wake } from "../plugin/src/wake.js";
import { humanName } from "../plugin/src/messages.js";
import { paramsOf } from "../plugin/src/approvers.js";
import { methods } from "./src/methods.js";
import { openTerminalCommand, openTerminalPolicy } from "./src/open-terminal.js";
import { readLogCommand } from "./src/session-log.js";

export const PLUGIN_ID = "openclaw-handoffs-panel";
const SCOPE = "operator.admin";
const DB_FILE = process.env.HANDOFFS_DB || join(homedir(), ".openclaw", "handoffs", "handoffs.db");
let store = null;
const db = () => (store ??= openStore(DB_FILE));

const entry = defineToolPlugin({
  id: PLUGIN_ID, name: "Hand-offs panel", description: "Side panel for things only a human can do: Done or Send back with a comment.",
  configSchema: { type: "object", additionalProperties: false, properties: {
    approvers: { type: "object", additionalProperties: { type: "string" },
      description: "Profile id -> display name of who may answer hand-offs in the panel. Empty (default): any authenticated operator may answer." },
    humanName: { type: "string",
      description: "Display name for the person who answers, used in messages to the asking session (default \"the operator\")." },
    issueUrlTemplate: { type: "string",
      description: "Optional https URL template with {id} (e.g. https://github.com/OWNER/REPO/issues/{id}); turns a hand-off's issue number into a link. Default: off." },
    terminal: { type: "object", additionalProperties: false, description: "The terminal command offered on command hand-offs.", properties: {
      session: { type: "string", description: "Name of the terminal session for a command hand-off; {id} is the hand-off's ID (default \"{id}\", e.g. H-12)." },
      command: { type: "string", description: "Command behind Copy terminal command; {session} and {id} are filled in (default \"tmux new -A -s {session}\"). Empty hides the button." },
      remote: { type: "string", description: "Same, when the hand-off names a machine; {machine} and {command} are filled in (default \"ssh -t {machine} {command}\")." },
      log: { type: "string", description: "Where that session's output is logged, e.g. \"~/.tmux-logs/{session}.*.log\". Shown on the hand-off and given to the asking session on Done. Default: off." },
    } },
  } },
  tools: () => [],
});

const baseRegister = entry.register;
entry.register = function register(api) {
  try { baseRegister?.call(this, api); } catch (e) { api.logger?.warn?.(`[${PLUGIN_ID}] base register: ${e?.message}`); }
  const cfg = api.pluginConfig || {};
  const m = methods({
    db, wake, approvers: cfg.approvers, humanName: humanName(cfg.humanName), issueUrlTemplate: cfg.issueUrlTemplate, terminal: cfg.terminal, system: api.runtime?.system || null, nodes: () => api.runtime?.nodes || null, logDir: join(dirname(DB_FILE), "session-logs"),
    log: (s) => api.logger?.warn?.(`[${PLUGIN_ID}] ${s}`), info: (s) => api.logger?.info?.(`[${PLUGIN_ID}] ${s}`),
  });
  for (const [name, fn] of Object.entries(m)) api.registerGatewayMethod?.(`${PLUGIN_ID}.${name}`, async (o) => fn(paramsOf(o), o), { scope: SCOPE });
  // On a paired device this plugin only provides the two commands; in the Gateway, the policy in front of them.
  api.registerNodeHostCommand?.(openTerminalCommand());
  api.registerNodeHostCommand?.(readLogCommand());
  api.registerNodeInvokePolicy?.(openTerminalPolicy());
  api.logger?.info?.(`[${PLUGIN_ID}] registered (db ${DB_FILE})`);
};
export default entry;
