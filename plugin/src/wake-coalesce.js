// Wake coalescer: keeps session wake-ups instant but merges bursts.
// The first event to an idle session is delivered at once. Events for a session that arrive while its run is busy, or
// within WINDOW_MS after it ended, are collected and sent as ONE follow-up wake that lists all of them. If a turn
// starts first, the collected events ride along on it (appendContext). Nothing is dropped: pending events are kept
// on disk, a failed delivery is retried, and every merge is logged.
//
// This file is copied unchanged into each plugin that wakes sessions (openclaw-decisions, openclaw-pr-panel,
// openclaw-handoffs). All copies share one instance per Gateway process through globalThis, so a burst that mixes
// senders from different plugins is still merged. Keep the copies identical.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const WINDOW_MS = 3 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const STALE_RUN_MS = 30 * 60 * 1000; // a run whose end hook never fired must not block wakes forever
export const DEFAULT_DIR = join(homedir(), ".openclaw", "wake-coalesce");

export const mergeText = (items) =>
  items.length === 1
    ? items[0].text
    : `${items.length} events for this session were collected while it was busy; handle them together, in order:\n` +
      items.map((e, i) => `(${i + 1}/${items.length}) ${e.text}`).join("\n");

export class WakeCoalescer {
  // deliver(sessionKey, text) -> { ok, error?, settled?: Promise } ; settled resolves when the woken run has ended.
  constructor({ deliver = null, dir = DEFAULT_DIR, windowMs = WINDOW_MS, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, log = null } = {}) {
    Object.assign(this, { deliver, dir, windowMs, now, setTimer, clearTimer, logger: log });
    this.s = new Map(); // sessionKey -> { runs: Map(id -> startedAt), endedAt, pending: [{text, key, at}], timer, flushing }
    this.seq = 0;
    this.load();
  }

  log(m) { try { this.logger?.(`[wake-coalesce] ${m}`); } catch {} }
  get file() { return join(this.dir, "pending.json"); }
  get mergeLog() { return join(this.dir, "merges.jsonl"); }
  configure({ deliver, log } = {}) {
    if (deliver) this.deliver = deliver;
    if (log) this.logger = log;
    for (const [k, st] of this.s) if (st.pending.length) this.schedule(k);
  }
  st(k) { let v = this.s.get(k); if (!v) this.s.set(k, v = { runs: new Map(), endedAt: 0, pending: [], timer: null, flushing: false }); return v; }

  load() {
    try {
      if (!existsSync(this.file)) return;
      const j = JSON.parse(readFileSync(this.file, "utf8"));
      for (const [k, pending] of Object.entries(j.pending || {})) if (Array.isArray(pending) && pending.length) this.st(k).pending = pending;
      for (const k of this.s.keys()) this.log(`restored ${this.s.get(k).pending.length} pending event(s) for ${k}`);
    } catch (e) { this.log(`could not read ${this.file}: ${e?.message}`); }
  }
  save() {
    try {
      mkdirSync(this.dir, { recursive: true });
      const pending = {};
      for (const [k, v] of this.s) if (v.pending.length) pending[k] = v.pending;
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ pending }));
      renameSync(tmp, this.file);
    } catch (e) { this.log(`could not save pending events: ${e?.message}`); }
  }
  record(entry) {
    this.log(`${entry.event} ${entry.sessionKey}: ${entry.count} event(s)${entry.reason ? ` (${entry.reason})` : ""}${entry.keys?.length ? ` [${entry.keys.join(", ")}]` : ""}`);
    try { mkdirSync(this.dir, { recursive: true }); appendFileSync(this.mergeLog, JSON.stringify({ at: new Date(this.now()).toISOString(), ...entry }) + "\n"); } catch {}
  }

  busy(k) {
    const v = this.s.get(k);
    if (!v) return false;
    for (const [id, at] of v.runs) if (this.now() - at > STALE_RUN_MS) v.runs.delete(id);
    return v.runs.size > 0;
  }
  inWindow(k) { const v = this.s.get(k); return !!v && v.endedAt > 0 && this.now() - v.endedAt < this.windowMs; }

  // A turn for the session started (hook, or our own wake).
  begin(k, id = "run") {
    const v = this.st(k);
    v.runs.set(id, this.now());
    if (v.timer) { this.clearTimer(v.timer); v.timer = null; }
  }
  // Called from before_prompt_build: returns text to append to the prompt, or "".
  rideAlong(k) {
    const v = this.s.get(k);
    if (!v || !v.pending.length || v.flushing) return "";
    const items = v.pending.splice(0);
    this.save();
    this.record({ event: "ride-along", sessionKey: k, count: items.length, keys: items.map((e) => e.key).filter(Boolean), reason: "a turn started first" });
    return mergeText(items);
  }
  end(k, id = "run") {
    const v = this.st(k);
    v.runs.delete(id);
    if (v.runs.size) return;
    v.endedAt = this.now();
    if (v.pending.length) this.schedule(k);
  }

  schedule(k) {
    const v = this.st(k);
    if (v.timer) this.clearTimer(v.timer);
    v.timer = null;
    if (!v.pending.length || v.flushing) return;
    if (this.busy(k)) return; // end() reschedules
    const wait = Math.max(0, (v.endedAt ? v.endedAt + this.windowMs : this.now()) - this.now());
    v.timer = this.setTimer(() => { v.timer = null; void this.flush(k); }, wait);
    v.timer?.unref?.();
  }

  async flush(k) {
    const v = this.st(k);
    if (!v.pending.length || v.flushing) return;
    if (this.busy(k)) return;
    if (!this.deliver) { this.log(`no deliver function yet; ${v.pending.length} event(s) for ${k} stay pending`); return; }
    v.flushing = true;
    const items = v.pending.slice();
    const reason = "window closed";
    let r;
    try { r = await this.run(k, mergeText(items)); } catch (e) { r = { ok: false, error: String(e?.message || e) }; }
    v.flushing = false;
    if (r?.ok) {
      v.pending.splice(0, items.length); // events that arrived during the delivery stay queued
      this.save();
      this.record({ event: "merged-wake", sessionKey: k, count: items.length, keys: items.map((e) => e.key).filter(Boolean), reason });
      if (v.pending.length) this.schedule(k);
    } else {
      this.log(`merged wake for ${k} failed (${r?.error}); retrying in ${RETRY_MS / 1000}s, ${items.length} event(s) kept`);
      v.timer = this.setTimer(() => { v.timer = null; void this.flush(k); }, RETRY_MS);
      v.timer?.unref?.();
    }
  }

  // Deliver now; the woken run counts as busy until it settles.
  async run(k, text, deliver = this.deliver) {
    const id = `wake:${++this.seq}`;
    this.begin(k, id);
    let r;
    try { r = await deliver(k, text); } catch (e) { r = { ok: false, error: String(e?.message || e) }; }
    if (r?.ok && r.settled?.then) r.settled.then(() => this.end(k, id), () => this.end(k, id));
    else this.end(k, id);
    return r;
  }

  // Entry point for senders. Resolves { ok, via?, error?, queued? }.
  async send(k, text, { key = "", deliver = null } = {}) {
    if (deliver) this.deliver = deliver;
    const v = this.st(k);
    const busy = this.busy(k) || v.flushing;
    if (!busy && !this.inWindow(k) && !v.pending.length) return this.run(k, text, deliver || this.deliver);
    v.pending.push({ text, key, at: new Date(this.now()).toISOString() });
    this.save(); // on disk before we report success
    this.record({ event: "queued", sessionKey: k, count: v.pending.length, keys: v.pending.map((e) => e.key).filter(Boolean), reason: busy ? "session busy" : "within 3 min of last run" });
    this.schedule(k);
    return { ok: true, via: "queued (merged wake)", queued: true };
  }

  // Wire the run hooks of one plugin api. Safe to call from several plugins: begin/end are idempotent.
  attach(api) {
    if (!api?.on) return;
    api.on("before_prompt_build", (event, ctx) => {
      const k = ctx?.sessionKey;
      if (!k) return undefined;
      this.begin(k, ctx?.runId || "run");
      const text = this.rideAlong(k);
      return text ? { appendContext: text } : undefined;
    });
    api.on("agent_end", (event, ctx) => { if (ctx?.sessionKey) this.end(ctx.sessionKey, ctx?.runId || "run"); });
  }
}

export function getCoalescer(opts) {
  const sym = Symbol.for("openclaw.wakeCoalescer");
  const c = (globalThis[sym] ??= new WakeCoalescer(opts));
  if (opts) c.configure(opts);
  return c;
}
