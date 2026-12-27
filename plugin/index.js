// OpenClaw plugin: hand-offs, the things only a human can do (commands to run, GitHub admin steps, sign-ins, UI actions).
// - Agent tools: handoff_create / handoff_list / handoff_withdraw (SQLite on the gateway host).
// - Finalize nudge: a final answer that asks the operator to act without an H-<n> gets one pass to record it.
// - The side panel, page, session-header chip and the methods behind Done / Send back live in panel/
//   (openclaw-handoffs-panel): no tools or hooks there, so it hot-swaps while turns run.
import { homedir } from "node:os";
import { join } from "node:path";
import { defineToolPlugin, ToolArgumentValidationError } from "openclaw/plugin-sdk/tool-plugin";
import { Type } from "typebox";
import { openStore, checkCreateArgs } from "./src/store.js";
import { fmt } from "./src/format.js";
import { finalizeHandoff } from "./src/nudge.js";
import { setupWakeCoalescing } from "./src/wake.js";
import { createDescription, commentDescription, updateDescription, confirmDescription, withdrawDescription, listDescription, humanName, DEFAULT_HUMAN } from "./src/messages.js";

const ID = "openclaw-handoffs";
export const DB_FILE = process.env.HANDOFFS_DB || join(homedir(), ".openclaw", "handoffs", "handoffs.db");
let store = null;
let who = DEFAULT_HUMAN; // display name for tool labels and descriptions; set from config in register()
const db = () => (store ??= openStore(DB_FILE));
export const _setStoreForTest = (s) => { store = s; };
const text = (t, details) => ({ content: [{ type: "text", text: t }], details });

export { fmt };

const CREATE_PARAMS = () => Type.Object({
  title: Type.String({ description: "What needs doing, imperative, one line, max 300 chars (\"Enable the improvement-check timer\")." }),
  kind: Type.Optional(Type.String({ description: "'command' (a shell command to run) or 'task' (steps in a UI, GitHub settings, a sign-in). Default: command when `command` is given, else task." })),
  command: Type.Optional(Type.String({ description: "One exact command, ready to paste, no placeholders to fill in. Say in `location` where to run it. Several lines are split into separate copy boxes (continued lines and heredocs stay together); prefer `commands` for several." })),
  commands: Type.Optional(Type.Array(Type.String(), { maxItems: 20, description: "Several commands to run in order, one per entry; each gets its own copy box. A leading `# ...` line in an entry is shown as its caption. Use instead of `command`." })),
  steps: Type.Optional(Type.String({ description: "Numbered steps for a task (markdown ok), with exact names, URLs and values. Every hand-off needs `command`/`commands` or `steps`." })),
  location: Type.Optional(Type.String({ description: "Where: host (e.g. openclaw-gateway over SSH), URL, or page (Control UI → Automations)." })),
  machine: Type.Optional(Type.String({ description: "Only when a command must run on another machine: its SSH name, as host or user@host. Adds an ssh form of the terminal command. Leave out for the operator's own computer or if you don't know the name." })),
  device: Type.Optional(Type.String({ description: "When a command must run on a paired OpenClaw device: its name or node id as OpenClaw lists it. The panel can then open a terminal there. Use instead of `machine`; leave out if you aren't sure which device." })),
  why: Type.Optional(Type.String({ description: "One line: why it needs a human (e.g. exec review denied: persistence) and what waits on it." })),
  blocking: Type.Optional(Type.Boolean({ description: "Does work in this session wait on it? Default true." })),
  issue: Type.Optional(Type.String({ description: "Related issue, e.g. 42 or its URL." })),
  priority: Type.Optional(Type.String({ description: "The issue's priority label: P1, P2 or P3. Ranks this item on the full Hand-offs page." })),
  links: Type.Optional(Type.Array(Type.String(), { description: "Full https:// URLs (settings page, PR, docs); other links are dropped." })),
}, { additionalProperties: false });
// Some providers strip additionalProperties, so check again before execution. The store checks a third time.
const prepareCreate = (args) => {
  try { return checkCreateArgs(args); } catch (e) { throw new ToolArgumentValidationError(e.message); }
};
const WITHDRAW_PARAMS = () => Type.Object({ id: Type.String({ description: "Hand-off ID, e.g. \"H-12\"." }), reason: Type.String({ description: "One line: why it is no longer needed (done another way, overtaken)." }) });
const COMMENT_PARAMS = () => Type.Object({ id: Type.String({ description: "Hand-off ID, e.g. \"H-12\"." }), text: Type.String({ description: "The comment, plain text." }) });
const UPDATE_PARAMS = () => Type.Object({
  id: Type.String({ description: "Hand-off ID, e.g. \"H-12\"." }),
  note: Type.Optional(Type.String({ description: "One line: what changed and why." })),
  title: Type.Optional(Type.String({ description: "New title." })),
  command: Type.Optional(Type.String({ description: "New single command (replaces all commands)." })),
  commands: Type.Optional(Type.Array(Type.String(), { maxItems: 20, description: "New list of commands (replaces all commands)." })),
  steps: Type.Optional(Type.String({ description: "New steps (markdown ok)." })),
  location: Type.Optional(Type.String({ description: "New location." })),
  machine: Type.Optional(Type.String({ description: "New machine (host or user@host); empty clears it." })),
  device: Type.Optional(Type.String({ description: "New paired device (name or node id); empty clears it." })),
  why: Type.Optional(Type.String({ description: "New reason." })),
}, { additionalProperties: false });
const CONFIRM_PARAMS = () => Type.Object({ id: Type.String({ description: "Hand-off ID, e.g. \"H-12\"." }), reason: Type.String({ description: "Short reason it is still needed as written." }) });
const ownOnly = (cur, tc, what) => { if (cur?.sessionKey && tc?.sessionKey !== cur.sessionKey) throw new Error(`${cur.id} was asked by another session; only that session can ${what}.`); };
export const withdrawnBy = (tc) => (tc?.sessionKey ? `session ${tc.sessionKey}` : "session (unknown)");

const entry = defineToolPlugin({
  id: ID, name: "Hand-offs", description: "Things only a human can do, handed off by a session: create, list, withdraw.",
  configSchema: { type: "object", additionalProperties: false, properties: {
    nudge: { type: "boolean", description: "Ask for a revision when a final answer asks the operator to act without recording a hand-off (default true)." },
    humanName: { type: "string", description: "How tool labels and descriptions name the person who answers hand-offs (default \"the operator\")." },
  } },
  tools: (tool) => [
    tool({
      name: "handoff_create", label: "Hand off to the operator", workspaceAccess: false, description: createDescription(), parameters: CREATE_PARAMS(),
      factory: ({ toolContext }) => ({
        name: "handoff_create", label: `Hand off to ${who}`, description: createDescription(who), parameters: CREATE_PARAMS(), prepareArguments: prepareCreate,
        async execute(_id, p) {
          const h = db().create({ ...p, sessionKey: toolContext?.sessionKey || "" });
          return text(h.duplicate ? `${h.id} already pending; reused.` : `${h.id} recorded; it shows in the Hand-offs panel. Refer to it as ${h.id}.`, { handoff: h });
        },
      }),
    }),
    tool({
      name: "handoff_withdraw", label: "Withdraw hand-off", workspaceAccess: false,
      description: withdrawDescription(),
      parameters: WITHDRAW_PARAMS(),
      factory: ({ toolContext }) => ({
        name: "handoff_withdraw", label: "Withdraw hand-off",
        description: withdrawDescription(who),
        parameters: WITHDRAW_PARAMS(),
        async execute(_id, p) { const h = db().withdraw(p.id, p.reason, withdrawnBy(toolContext)); return text(`${h.id} withdrawn.`, { handoff: h }); },
      }),
    }),
    tool({
      name: "handoff_comment", label: "Comment on hand-off", workspaceAccess: false, description: commentDescription(), parameters: COMMENT_PARAMS(),
      factory: ({ toolContext }) => ({
        name: "handoff_comment", label: "Comment on hand-off", description: commentDescription(who), parameters: COMMENT_PARAMS(),
        async execute(_id, p) {
          const cur = db().get(p.id);
          if (cur?.sessionKey && toolContext?.sessionKey !== cur.sessionKey) throw new Error(`${cur.id} was asked by another session; only that session can comment.`);
          const h = db().comment(p.id, p.text, withdrawnBy(toolContext));
          return text(`Comment added to ${h.id}; it stays pending.`, { handoff: h });
        },
      }),
    }),
    tool({
      name: "handoff_update", label: "Update hand-off", workspaceAccess: false, description: updateDescription(), parameters: UPDATE_PARAMS(),
      factory: ({ toolContext }) => ({
        name: "handoff_update", label: "Update hand-off", description: updateDescription(who), parameters: UPDATE_PARAMS(),
        async execute(_id, p) {
          ownOnly(db().get(p.id), toolContext, "update it");
          const { id, ...fields } = p;
          const h = db().update(id, fields, withdrawnBy(toolContext));
          return text(`${h.id} updated; it returns to ${who} marked updated.`, { handoff: h });
        },
      }),
    }),
    tool({
      name: "handoff_confirm", label: "Confirm hand-off", workspaceAccess: false, description: confirmDescription(), parameters: CONFIRM_PARAMS(),
      factory: ({ toolContext }) => ({
        name: "handoff_confirm", label: "Confirm hand-off", description: confirmDescription(who), parameters: CONFIRM_PARAMS(),
        async execute(_id, p) {
          ownOnly(db().get(p.id), toolContext, "confirm it");
          const h = db().confirm(p.id, p.reason, withdrawnBy(toolContext));
          return text(`${h.id} confirmed as still needed; it stays pending.`, { handoff: h });
        },
      }),
    }),
    tool({
      name: "handoff_list", label: "List hand-offs", workspaceAccess: false,
      description: listDescription(),
      parameters: Type.Object({
        state: Type.Optional(Type.String({ description: "pending (default), done, sent_back, withdrawn, closed (anything not pending), or all." })),
        sessionKey: Type.Optional(Type.String({ description: "Only hand-offs created from this session key." })),
        limit: Type.Optional(Type.Number({ description: "Max rows, default 100, max 500." })),
      }),
      execute: (p) => { const items = db().list(p); return items.length ? items.map(fmt).join("\n") : "No hand-offs."; },
    }),
  ],
});

const baseRegister = entry.register;
entry.register = function register(api) {
  baseRegister?.call(this, api);
  const cfg = api.pluginConfig || {};
  who = humanName(cfg.humanName);
  setupWakeCoalescing(api, { system: api.runtime?.system || null, log: (m) => api.logger?.info?.(`[${ID}] ${m}`) });
  if (cfg.nudge !== false) {
    // Needs contracts.conversationAccess ["read"] (granted at install review), like openclaw-decisions' N1 nudge.
    api.on?.("before_agent_finalize", (event, ctx) => {
      try {
        const r = finalizeHandoff(event, ctx, { who });
        if (r) api.logger?.info?.(`[${ID}] asking for handoff_create revision (${r.reason}) in ${event.sessionKey || ctx?.sessionKey}`);
        return r ?? undefined;
      } catch (e) { api.logger?.warn?.(`[${ID}] finalize nudge failed: ${e?.message}`); return undefined; }
    });
  }
  api.logger?.info?.(`[${ID}] registered (db ${DB_FILE})`);
};
export default entry;
