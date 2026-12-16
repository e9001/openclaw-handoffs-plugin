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

export const STATES = ["pending", "done", "sent_back", "withdrawn"];
export const KINDS = ["command", "task"];
const clip = (s, n) => String(s ?? "").trim().slice(0, n);
const now = () => new Date().toISOString();
export const parseId = (id) => { const m = /^H-(\d+)$/i.exec(String(id ?? "").trim()); return m ? Number(m[1]) : null; };
export const kindOf = (k, command) => (KINDS.includes(String(k)) ? String(k) : command ? "command" : "task");
// Every field create() understands. Anything else is refused, so a misnamed field can't be dropped
// silently and leave a hand-off with only its title.
export const CREATE_FIELDS = ["title", "kind", "command", "commands", "steps", "location", "why", "blocking", "issue", "priority", "links", "sessionKey"];
export const MAX_COMMANDS = 20;
export function validateCreate(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("A hand-off needs an object of fields.");
  const unknown = Object.keys(p).filter((k) => !CREATE_FIELDS.includes(k) && p[k] !== undefined);
  if (unknown.length) throw new Error(`Unknown field${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}. Nothing was saved. ` +
    "Put shell commands in `command` (or `commands` for several) and UI or other instructions in `steps`.");
  if (p.commands != null && (!Array.isArray(p.commands) || p.commands.some((c) => typeof c !== "string"))) throw new Error("`commands` must be a list of strings. Nothing was saved.");
  if (p.command != null && typeof p.command !== "string") throw new Error("`command` must be a string. Nothing was saved.");
  if (String(p.command ?? "").trim() && (p.commands || []).some((c) => c.trim())) throw new Error("Give `command` or `commands`, not both. Nothing was saved.");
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

function row(r) {
  if (!r) return null;
  return {
    id: `H-${r.id}`, kind: r.kind, title: r.title, command: r.command,
    // Rows from older databases have no list: split their command text the same way create() does.
    commands: parseList(r.commands).length ? parseList(r.commands) : splitCommands(r.command), steps: r.steps, why: r.why, location: r.location,
    blocking: !!r.blocking, issue: r.issue, priority: r.priority || "", links: JSON.parse(r.links || "[]"), sessionKey: r.session_key, state: r.status,
    response: r.response, respondedBy: r.responded_by, respondedAt: r.responded_at,
    createdAt: r.created_at, updatedAt: r.updated_at, deliveredAt: r.delivered_at, deliveryError: r.delivery_error,
  };
}
// Rows for list views: no steps body (can be long).
// Lists carry full command/steps: the panel detail view renders from list rows, so clipping here cut steps to 160 chars.
const summary = (r) => row(r);

export function openStore(file) {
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
  db.exec("CREATE INDEX IF NOT EXISTS handoffs_status ON handoffs(status, id)");
  db.exec("CREATE INDEX IF NOT EXISTS handoffs_session ON handoffs(session_key, id)");
  const get1 = db.prepare("SELECT * FROM handoffs WHERE id = ?");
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
      if (r.status === state && (r.response || "") === response) return { ...row(r), repeat: true };
      throw new Error(`${`H-${r.id}`} is already ${r.status.replace("_", " ")}${r.responded_by ? ` (by ${r.responded_by})` : ""}.`);
    }
    if (state === "sent_back" && !response) throw new Error("Sending back needs a comment.");
    const t = now();
    db.prepare("UPDATE handoffs SET status = ?, response = ?, responded_by = ?, responded_at = ?, updated_at = ? WHERE id = ?")
      .run(state, response, clip(by, 120) || "unknown", t, t, r.id);
    return row(get1.get(r.id));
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
      // Same session asking the same thing again while it is pending: reuse it.
      const dup = db.prepare("SELECT * FROM handoffs WHERE status = 'pending' AND session_key = ? AND title = ? AND command = ? ORDER BY id DESC LIMIT 1").get(sessionKey, title, command);
      if (dup) return { ...row(dup), duplicate: true };
      const t = now();
      const r = db.prepare(`INSERT INTO handoffs (kind, title, command, commands, steps, why, location, blocking, issue, priority, links, session_key, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        kindOf(p.kind, command), title, command, JSON.stringify(commands), steps, clip(p.why, 1000), clip(p.location, 300),
        p.blocking === false ? 0 : 1, clip(p.issue, 200), normPriority(p.priority), JSON.stringify(httpsOnly(p.links)), sessionKey, t, t);
      return row(get1.get(Number(r.lastInsertRowid)));
    },
    get: (id) => { const n = parseId(id); return n ? row(get1.get(n)) : null; },
    list({ state = "pending", sessionKey = "", limit = 100 } = {}) {
      const lim = Math.min(Math.max(Number(limit) || 100, 1), 500);
      const where = [], args = [];
      if (state && state !== "all") {
        if (state === "closed") where.push("status != 'pending'");
        else { where.push("status = ?"); args.push(state); }
      }
      if (sessionKey) { where.push("session_key = ?"); args.push(sessionKey); }
      const order = state === "pending" ? "blocking DESC, id ASC" : "COALESCE(responded_at, updated_at) DESC, id DESC";
      return db.prepare(`SELECT * FROM handoffs ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order} LIMIT ${lim}`).all(...args).map(summary);
    },
    // Set or clear the issue priority of a pending or closed item (backfill, or the issue's priority changed).
    setPriority(id, priority) {
      const r = must(id);
      db.prepare("UPDATE handoffs SET priority = ?, updated_at = updated_at WHERE id = ?").run(normPriority(priority), r.id);
      return row(get1.get(r.id));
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
