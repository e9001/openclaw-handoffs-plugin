// Hand-offs store: things only a human can do (run a command, a GitHub admin step, a sign-in), asked by a session.
// SQLite on the gateway host (node:sqlite; also runs under `bun test`). Shared by plugin/ (agent tools) and
// panel/ (side panel + methods) through the same file in WAL mode.
//
// States: pending -> done (the operator did it) | sent_back (the operator wants the agent to try, with a comment) | withdrawn (agent or operator
// closed it: overtaken, done another way). The first answer stands; a second one is refused (repeat of the same
// answer is a no-op), like a decision card.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { normPriority } from "./rank.js";
import { splitCommands } from "./commands.js";
import { normDevice, normMachine, oneTarget } from "./terminal.js";

export const STATES = ["pending", "done", "sent_back", "withdrawn"];
export const KINDS = ["command", "task"];
const clip = (s, n) => String(s ?? "").trim().slice(0, n);
const now = () => new Date().toISOString();
export const parseId = (id) => { const m = /^H-(\d+)$/i.exec(String(id ?? "").trim()); return m ? Number(m[1]) : null; };
export const kindOf = (k, command) => (KINDS.includes(String(k)) ? String(k) : command ? "command" : "task");
// Every field create() understands. Anything else is refused, so a misnamed field can't be dropped
// silently and leave a hand-off with only its title.
export const CREATE_FIELDS = ["title", "kind", "command", "commands", "steps", "location", "machine", "device", "why", "blocking", "issue", "priority", "links", "sessionKey"];
export const MAX_COMMANDS = 20;
export function validateCreate(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("A hand-off needs an object of fields.");
  const unknown = Object.keys(p).filter((k) => !CREATE_FIELDS.includes(k) && p[k] !== undefined);
  if (unknown.length) throw new Error(`Unknown field${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}. Nothing was saved. ` +
    "Put shell commands in `command` (or `commands` for several) and UI or other instructions in `steps`.");
  if (p.commands != null && (!Array.isArray(p.commands) || p.commands.some((c) => typeof c !== "string"))) throw new Error("`commands` must be a list of strings. Nothing was saved.");
  if (p.command != null && typeof p.command !== "string") throw new Error("`command` must be a string. Nothing was saved.");
  if (String(p.command ?? "").trim() && (p.commands || []).some((c) => c.trim())) throw new Error("Give `command` or `commands`, not both. Nothing was saved.");
  oneTarget(normMachine(p.machine), normDevice(p.device));
}
// Full pre-execution check for the tool (index.js wraps it in ToolArgumentValidationError): fields, title, content.
export function checkCreateArgs(p) {
  validateCreate(p);
  if (!String(p.title ?? "").trim()) throw new Error("A hand-off needs a title. Nothing was saved.");
  const cmds = Array.isArray(p.commands) ? p.commands.some((c) => c.trim()) : String(p.command ?? "").trim();
  if (!cmds && !String(p.steps ?? "").trim()) throw new Error("A hand-off needs a command (`command` or `commands`) or `steps`, so the operator can see what to do. Nothing was saved.");
  return p;
}
// One entry per copy box: an explicit list as given, else the single text split into separate commands.
export const commandList = (p) => {
  const list = Array.isArray(p.commands) ? p.commands.map((c) => clip(c, 8000)).filter(Boolean) : splitCommands(clip(p.command, 8000));
  if (list.length > MAX_COMMANDS) throw new Error(`At most ${MAX_COMMANDS} commands per hand-off. Nothing was saved.`);
  return list;
};
const parseList = (s) => { try { const v = JSON.parse(s || "[]"); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
const httpsOnly = (links) => (Array.isArray(links) ? links : []).map((l) => String(l).trim()).filter((l) => /^https:\/\/\S+$/.test(l)).slice(0, 10);

// Activity chain, oldest first: created, comments / priority changes (stored events), then the final answer.
// Rows from before comments existed have no events: their single response is the only entry after "created".
export const chainOf = (r, events = []) => {
  const chain = [{ kind: "created", by: r.session_key ? `session ${r.session_key}` : "script", at: r.created_at, text: "" }];
  for (const e of events) chain.push({ kind: e.kind, by: e.author, at: e.at, text: e.body });
  if (r.status !== "pending") chain.push({ kind: r.status, by: r.responded_by || "unknown", at: r.responded_at || r.updated_at, text: r.response || "" });
  return chain;
};

function row(r, events = []) {
  if (!r) return null;
  return {
    chain: chainOf(r, events),
    id: `H-${r.id}`, kind: r.kind, title: r.title, command: r.command,
    // Rows from older databases have no list: split their command text the same way create() does.
    commands: parseList(r.commands).length ? parseList(r.commands) : splitCommands(r.command), steps: r.steps, why: r.why, location: r.location, machine: r.machine || "", device: r.device || "",
    blocking: !!r.blocking, issue: r.issue, priority: r.priority || "", links: JSON.parse(r.links || "[]"), sessionKey: r.session_key, state: r.status,
    response: r.response, respondedBy: r.responded_by, respondedAt: r.responded_at,
    // Reassess: asking session is re-checking it (pending, but not to be answered yet); updated = the agent rewrote it in place.
    reassessing: r.status === "pending" && !!r.reassessing_at, reassessingSince: r.status === "pending" ? r.reassessing_at || null : null,
    updated: r.status === "pending" && events.some((e) => e.kind === "update"),
    createdAt: r.created_at, updatedAt: r.updated_at, deliveredAt: r.delivered_at, deliveryError: r.delivery_error,
  };
}
// Rows for list views: no steps body (can be long).
// Lists carry full command/steps: the panel detail view renders from list rows, so clipping here cut steps to 160 chars.
const summary = (r, events) => row(r, events);

export const REASSESS_TIMEOUT_MS = 10 * 60 * 1000;
export const UPDATE_FIELDS = ["title", "command", "commands", "steps", "location", "machine", "device", "why"];

export function openStore(file, { reassessTimeoutMs = REASSESS_TIMEOUT_MS } = {}) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ":memory:") { db.exec("PRAGMA journal_mode=WAL"); db.exec("PRAGMA busy_timeout=3000"); }
  db.exec(`CREATE TABLE IF NOT EXISTS handoffs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL DEFAULT 'task', title TEXT NOT NULL, command TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '',
    why TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', blocking INTEGER NOT NULL DEFAULT 1,
    issue TEXT NOT NULL DEFAULT '', links TEXT NOT NULL DEFAULT '[]', session_key TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending', response TEXT, responded_by TEXT, responded_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, delivered_at TEXT, delivery_error TEXT)`);
  // Issue priority (P1-P3) for ranking; added in place on older databases.
  const cols = db.prepare("PRAGMA table_info(handoffs)").all().map((c) => c.name);
  if (!cols.includes("priority")) db.exec("ALTER TABLE handoffs ADD COLUMN priority TEXT NOT NULL DEFAULT ''");
  // One entry per command (JSON list), shown as separate copy boxes.
  if (!cols.includes("commands")) db.exec("ALTER TABLE handoffs ADD COLUMN commands TEXT NOT NULL DEFAULT '[]'");
  // Set while the asking session re-checks a pending hand-off (Reassess); cleared by its answer or the timeout.
  if (!cols.includes("reassessing_at")) db.exec("ALTER TABLE handoffs ADD COLUMN reassessing_at TEXT");
  // Where the command runs, as a checked host name (the free-text location is never used to build a command).
  if (!cols.includes("machine")) db.exec("ALTER TABLE handoffs ADD COLUMN machine TEXT NOT NULL DEFAULT ''");
  // A paired OpenClaw device (name or id), for Open terminal.
  if (!cols.includes("device")) db.exec("ALTER TABLE handoffs ADD COLUMN device TEXT NOT NULL DEFAULT ''");
  // Comments and priority changes; the original response stays on the handoffs row. Added in place, nothing to migrate.
  db.exec(`CREATE TABLE IF NOT EXISTS handoff_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, handoff_id INTEGER NOT NULL, kind TEXT NOT NULL, author TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '', at TEXT NOT NULL)`);
  db.exec("CREATE INDEX IF NOT EXISTS handoff_events_h ON handoff_events(handoff_id, id)");
  db.exec("CREATE INDEX IF NOT EXISTS handoffs_status ON handoffs(status, id)");
  db.exec("CREATE INDEX IF NOT EXISTS handoffs_session ON handoffs(session_key, id)");
  const get1 = db.prepare("SELECT * FROM handoffs WHERE id = ?");
  const eventsOf = db.prepare("SELECT * FROM handoff_events WHERE handoff_id = ? ORDER BY id ASC");
  // Reassess that nobody answered in time: back to a plain pending hand-off, with a note in the chain.
  const sweep = () => {
    const cut = new Date(Date.now() - reassessTimeoutMs).toISOString();
    for (const r of db.prepare("SELECT id FROM handoffs WHERE status = 'pending' AND reassessing_at IS NOT NULL AND reassessing_at <= ?").all(cut)) {
      db.prepare("UPDATE handoffs SET reassessing_at = NULL WHERE id = ?").run(r.id);
      addEvent(r.id, "timeout", "system", "The asking session did not respond to the reassess request in time. Back to pending, unchanged.");
    }
  };
  const full = (r) => (r ? row(r, eventsOf.all(r.id)) : null);
  const addEvent = (hid, kind, author, body) => db.prepare("INSERT INTO handoff_events (handoff_id, kind, author, body, at) VALUES (?, ?, ?, ?, ?)").run(hid, kind, clip(author, 120) || "unknown", clip(body, 4000), now());
  const must = (id) => {
    const n = parseId(id);
    const r = n ? get1.get(n) : null;
    if (!r) throw new Error(`No hand-off ${id}.`);
    return r;
  };

  // Answer from the operator (done / sent_back) or a close (withdrawn). Same answer twice = repeat no-op.
  function settle(id, state, text, by) {
    const r = must(id);
    const response = clip(text, 4000);
    if (r.status !== "pending") {
      if (r.status === state && (r.response || "") === response) return { ...full(r), repeat: true };
      throw new Error(`${`H-${r.id}`} is already ${r.status.replace("_", " ")}${r.responded_by ? ` (by ${r.responded_by})` : ""}.`);
    }
    if (state !== "withdrawn" && r.reassessing_at) throw new Error(`${`H-${r.id}`} is being reassessed by its session; wait for the outcome or withdraw it.`);
    if (state === "sent_back" && !response) throw new Error("Sending back needs a comment.");
    const t = now();
    db.prepare("UPDATE handoffs SET status = ?, response = ?, responded_by = ?, responded_at = ?, updated_at = ? , reassessing_at = NULL WHERE id = ?")
      .run(state, response, clip(by, 120) || "unknown", t, t, r.id);
    return full(get1.get(r.id));
  }

  return {
    create(p = {}) {
      validateCreate(p);
      const title = clip(p.title, 300);
      if (!title) throw new Error("A hand-off needs a title. Nothing was saved.");
      const commands = commandList(p);
      const steps = clip(p.steps, 8000);
      if (!commands.length && !steps) throw new Error("A hand-off needs a command (`command` or `commands`) or `steps`, so the operator can see what to do. Nothing was saved.");
      const command = commands.join("\n");
      const sessionKey = clip(p.sessionKey, 300);
      const machine = normMachine(p.machine), device = normDevice(p.device);
      // Same session asking the same thing again while it is pending: reuse it.
      const dup = db.prepare("SELECT * FROM handoffs WHERE status = 'pending' AND session_key = ? AND title = ? AND command = ? AND machine = ? AND device = ? ORDER BY id DESC LIMIT 1").get(sessionKey, title, command, machine, device);
      if (dup) return { ...full(dup), duplicate: true };
      const t = now();
      const r = db.prepare(`INSERT INTO handoffs (kind, title, command, commands, steps, why, location, machine, device, blocking, issue, priority, links, session_key, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        kindOf(p.kind, command), title, command, JSON.stringify(commands), steps, clip(p.why, 1000), clip(p.location, 300), machine, device,
        p.blocking === false ? 0 : 1, clip(p.issue, 200), normPriority(p.priority), JSON.stringify(httpsOnly(p.links)), sessionKey, t, t);
      return full(get1.get(Number(r.lastInsertRowid)));
    },
    get: (id) => { sweep(); const n = parseId(id); return n ? full(get1.get(n)) : null; },
    // Operator asks the session to re-check a pending hand-off. It shows "reassessing" until the session answers or the timeout.
    reassess(id, comment, by) {
      const r = must(id);
      if (r.status !== "pending") throw new Error(`${`H-${r.id}`} is already ${r.status.replace("_", " ")}; only pending hand-offs can be reassessed.`);
      // Nobody would answer: it would only block Done and Send back until the timeout.
      if (!r.session_key) throw new Error(`${`H-${r.id}`} has no asking session, so nobody can reassess it. Use Done, Send back or Withdraw.`);
      sweep();
      if (get1.get(r.id).reassessing_at) throw new Error(`${`H-${r.id}`} is already being reassessed.`);
      db.prepare("UPDATE handoffs SET reassessing_at = ? WHERE id = ?").run(now(), r.id);
      addEvent(r.id, "reassess", by, clip(comment, 4000) || "Reassess requested.");
      return full(get1.get(r.id));
    },
    // Outcome: still needed as written. Stays pending, unchanged.
    confirm(id, reason, by) {
      const r = must(id);
      if (r.status !== "pending") throw new Error(`${`H-${r.id}`} is already ${r.status.replace("_", " ")}.`);
      const body = clip(reason, 4000);
      if (!body) throw new Error("Confirming needs a short reason.");
      db.prepare("UPDATE handoffs SET reassessing_at = NULL WHERE id = ?").run(r.id);
      addEvent(r.id, "confirm", by, body);
      return full(get1.get(r.id));
    },
    // Outcome: rewritten in place (new steps or wording). Stays pending, marked updated.
    update(id, p = {}, by) {
      const r = must(id);
      if (r.status !== "pending") throw new Error(`${`H-${r.id}`} is already ${r.status.replace("_", " ")}; only pending hand-offs can be updated.`);
      const bad = Object.keys(p).filter((k) => ![...UPDATE_FIELDS, "note"].includes(k) && p[k] !== undefined);
      if (bad.length) throw new Error(`Unknown field${bad.length > 1 ? "s" : ""}: ${bad.join(", ")}. Nothing was changed.`);
      if (p.command != null && String(p.command).trim() && (p.commands || []).length) throw new Error("Give `command` or `commands`, not both. Nothing was changed.");
      const next = { title: r.title, steps: r.steps, location: r.location, why: r.why, machine: p.machine != null ? normMachine(p.machine) : r.machine, device: p.device != null ? normDevice(p.device) : r.device };
      oneTarget(next.machine, next.device);
      for (const k of ["title", "steps", "location", "why"]) if (p[k] != null) next[k] = clip(p[k], { title: 300, steps: 8000, location: 300, why: 1000 }[k]);
      let commands = parseList(r.commands).length ? parseList(r.commands) : splitCommands(r.command);
      if (p.commands != null || p.command != null) commands = commandList(p);
      if (!next.title) throw new Error("A hand-off needs a title. Nothing was changed.");
      if (!commands.length && !next.steps) throw new Error("A hand-off needs a command or steps. Nothing was changed.");
      const note = clip(p.note, 4000) || "Updated after reassessing.";
      db.prepare("UPDATE handoffs SET title = ?, steps = ?, location = ?, why = ?, machine = ?, device = ?, command = ?, commands = ?, reassessing_at = NULL WHERE id = ?")
        .run(next.title, next.steps, next.location, next.why, next.machine, next.device, commands.join("\n"), JSON.stringify(commands), r.id);
      addEvent(r.id, "update", by, note);
      return full(get1.get(r.id));
    },
    list({ state = "pending", sessionKey = "", limit = 100 } = {}) {
      sweep();
      const lim = Math.min(Math.max(Number(limit) || 100, 1), 500);
      const where = [], args = [];
      if (state && state !== "all") {
        if (state === "closed") where.push("status != 'pending'");
        else { where.push("status = ?"); args.push(state); }
      }
      if (sessionKey) { where.push("session_key = ?"); args.push(sessionKey); }
      const order = state === "pending" ? "blocking DESC, id ASC" : "COALESCE(responded_at, updated_at) DESC, id DESC";
      return db.prepare(`SELECT * FROM handoffs ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order} LIMIT ${lim}`).all(...args).map((r) => summary(r, eventsOf.all(r.id)));
    },
    // Set or clear the issue priority of a pending or closed item (backfill, or the issue's priority changed).
    setPriority(id, priority) {
      const r = must(id);
      const p = normPriority(priority);
      db.prepare("UPDATE handoffs SET priority = ?, updated_at = updated_at WHERE id = ?").run(p, r.id);
      if (p !== (r.priority || "")) addEvent(r.id, "priority", "system", p ? `Priority set to ${p}` : "Priority cleared");
      return full(get1.get(r.id));
    },
    // A note on a pending hand-off; it stays pending. `by` is the operator or the asking session.
    comment(id, text, by) {
      const r = must(id);
      const body = clip(text, 4000);
      if (!body) throw new Error("A comment needs text.");
      if (r.status !== "pending") throw new Error(`${`H-${r.id}`} is already ${r.status.replace("_", " ")}; comments are for pending hand-offs.`);
      addEvent(r.id, "comment", by, body);
      return full(get1.get(r.id));
    },
    counts() {
      const c = { pending: 0, done: 0, sent_back: 0, withdrawn: 0 };
      for (const r of db.prepare("SELECT status, COUNT(*) AS n FROM handoffs GROUP BY status").all()) c[r.status] = Number(r.n);
      return c;
    },
    done: (id, note, by) => settle(id, "done", note, by),
    sendBack: (id, comment, by) => settle(id, "sent_back", comment, by),
    withdraw: (id, reason, by) => settle(id, "withdrawn", reason, by),
    markDelivery(id, error) {
      const n = parseId(id);
      if (!n) return;
      if (error) db.prepare("UPDATE handoffs SET delivery_error = ?, delivered_at = NULL WHERE id = ?").run(clip(error, 300), n);
      else db.prepare("UPDATE handoffs SET delivered_at = ?, delivery_error = NULL WHERE id = ?").run(now(), n);
    },
    close: () => db.close(),
  };
}
