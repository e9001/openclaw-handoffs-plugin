import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WakeCoalescer, mergeText, WINDOW_MS } from "../src/wake-coalesce.js";

const S = "agent:main:dashboard:abc";
const MIN = 60_000;

// Fake clock: timers fire in order when advance() passes them.
function rig(opts = {}) {
  let t = 1_000_000;
  const timers = [];
  const sent = [];
  const logs = [];
  const dir = opts.dir || mkdtempSync(join(tmpdir(), "wakec-"));
  const deliver = opts.deliver || (async (k, text) => { sent.push({ k, text }); return { ok: true, via: "test" }; });
  const make = (extra = {}) => new WakeCoalescer({
    deliver, dir, log: (m) => logs.push(m), now: () => t,
    setTimer: (fn, ms) => { const h = { fn, at: t + ms, off: false, unref() {} }; timers.push(h); return h; },
    clearTimer: (h) => { if (h) h.off = true; }, ...extra,
  });
  const advance = async (ms) => {
    const to = t + ms;
    for (;;) {
      const next = timers.filter((h) => !h.off && h.at <= to).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      next.off = true; t = next.at; next.fn();
      await new Promise((r) => setImmediate(r));
    }
    t = to;
  };
  return { c: make(), make, advance, sent, logs, dir, now: () => t };
}

test("first event to an idle session is delivered at once", async () => {
  const { c, sent } = rig();
  const r = await c.send(S, "one", { key: "D-1 answered" });
  assert.equal(r.ok, true);
  assert.deepEqual(sent.map((s) => s.text), ["one"]);
});

test("burst: events right after the first are merged into ONE follow-up wake after the 3 min window", async () => {
  const { c, sent, advance } = rig();
  await c.send(S, "one");
  const a = await c.send(S, "two", { key: "k2" });
  await c.send(S, "three", { key: "k3" });
  assert.equal(a.queued, true);
  assert.equal(sent.length, 1);
  await advance(WINDOW_MS - 1000);
  assert.equal(sent.length, 1);
  await advance(2000);
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /2 events/);
  assert.match(sent[1].text, /\(1\/2\) two/);
  assert.match(sent[1].text, /\(2\/2\) three/);
});

test("busy: events during a run wait for its end plus 3 min", async () => {
  const { c, sent, advance } = rig();
  c.begin(S, "r1");
  await c.send(S, "a");
  await c.send(S, "b");
  await advance(20 * MIN);
  assert.equal(sent.length, 0, "nothing sent while busy");
  c.end(S, "r1");
  await advance(2 * MIN);
  assert.equal(sent.length, 0);
  await advance(1 * MIN + 1000);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /2 events/);
});

test("a single queued event is sent as is, not wrapped", async () => {
  const { c, sent, advance } = rig();
  await c.send(S, "first");
  await c.send(S, "only follow-up");
  await advance(WINDOW_MS + 1000);
  assert.equal(sent[1].text, "only follow-up");
});

test("window: after it passes with nothing pending, the next event is instant again", async () => {
  const { c, sent, advance } = rig();
  await c.send(S, "one");
  await advance(WINDOW_MS + 1000);
  await c.send(S, "two");
  assert.deepEqual(sent.map((s) => s.text), ["one", "two"]);
});

test("a settled wake ends the run, and the window counts from then", async () => {
  let done;
  const { c, sent, advance } = rig({ deliver: async (k, text) => { sent2.push(text); return { ok: true, settled: new Promise((r) => { done = r; }) }; } });
  const sent2 = [];
  await c.send(S, "one");
  await c.send(S, "two");
  await advance(10 * MIN);
  assert.equal(sent2.length, 1, "run still going");
  done();
  await advance(0);
  await advance(WINDOW_MS + 1000);
  assert.equal(sent2.length, 2);
  assert.equal(sent.length, 0);
});

test("a turn that starts first takes the pending events along; no extra wake", async () => {
  const { c, sent, advance } = rig();
  await c.send(S, "one");
  await c.send(S, "two");
  await c.send(S, "three");
  const handlers = {};
  c.attach({ on: (n, f) => { handlers[n] = f; } });
  const out = handlers.before_prompt_build({}, { sessionKey: S, runId: "r9" });
  assert.match(out.appendContext, /2 events/);
  assert.match(out.appendContext, /two/);
  await advance(30 * MIN);
  assert.equal(sent.length, 1, "no follow-up wake");
  assert.equal(handlers.before_prompt_build({}, { sessionKey: S, runId: "r9" }), undefined, "taken once");
  handlers.agent_end({}, { sessionKey: S, runId: "r9" });
  assert.equal(c.busy(S), false);
});

test("sessions are independent", async () => {
  const { c, sent } = rig();
  await c.send(S, "a");
  await c.send("agent:main:dashboard:other", "b");
  assert.equal(sent.length, 2);
});

test("no loss: a failed merged wake is retried, events kept", async () => {
  let fail = true;
  const sent = [];
  const { c, advance } = rig({ deliver: async (k, text) => { if (text.includes("two") && fail) return { ok: false, error: "nope" }; sent.push(text); return { ok: true }; } });
  await c.send(S, "one");
  await c.send(S, "two");
  await advance(WINDOW_MS + 1000);
  assert.equal(sent.length, 1);
  fail = false;
  await advance(2 * MIN);
  assert.equal(sent.length, 2);
  assert.equal(sent[1], "two");
});

test("no loss across restart: pending events are on disk and sent by the next process", async () => {
  const r = rig();
  await r.c.send(S, "one");
  await r.c.send(S, "two", { key: "k2" });
  await r.c.send(S, "three", { key: "k3" });
  const sent2 = [];
  const c2 = r.make({ deliver: null });
  c2.configure({ deliver: async (k, text) => { sent2.push(text); return { ok: true }; } });
  await r.advance(0);
  await r.advance(1000);
  assert.equal(sent2.length, 1);
  assert.match(sent2[0], /2 events/);
  const c3 = r.make({ deliver: null });
  assert.equal(c3.s.get(S)?.pending.length || 0, 0, "nothing left after a successful merged wake");
});

test("merge log: every queue and merged wake is logged in the log and the jsonl file", async () => {
  const { c, advance, logs, dir } = rig();
  await c.send(S, "one");
  await c.send(S, "two", { key: "k2" });
  await c.send(S, "three", { key: "k3" });
  await advance(WINDOW_MS + 1000);
  const lines = readFileSync(join(dir, "merges.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.event), ["queued", "queued", "merged-wake"]);
  assert.equal(lines[2].count, 2);
  assert.deepEqual(lines[2].keys, ["k2", "k3"]);
  assert.ok(logs.some((l) => /merged-wake .*2 event/.test(l)));
});

test("an end hook that never fires does not block wakes forever", async () => {
  const { c, sent, advance } = rig();
  c.begin(S, "ghost");
  await advance(31 * MIN);
  await c.send(S, "late");
  assert.equal(sent.length, 1);
});

test("mergeText keeps order", () => {
  assert.match(mergeText([{ text: "x" }, { text: "y" }]), /\(1\/2\) x\n\(2\/2\) y/);
});

test("wake(): first goes through the runtime at once, the next is queued, and a key is not repeated", async () => {
  const { wake, _resetWakeKeys } = await import("../src/wake.js");
  _resetWakeKeys();
  const { c, advance } = rig();
  const events = [];
  const system = { enqueueSessionEvent: (text) => { events.push(text); return { accepted: Promise.resolve({ ok: true }) }; } };
  const a = await wake(S, "answer one", { system, coalescer: c, key: "D-1 answered" });
  const b = await wake(S, "answer two", { system, coalescer: c, key: "D-2 answered" });
  const dup = await wake(S, "answer two", { system, coalescer: c, key: "D-2 answered" });
  assert.equal(a.via, "runtime");
  assert.equal(b.queued, true);
  assert.equal(dup.duplicate, true);
  assert.deepEqual(events, ["answer one"]);
  await advance(WINDOW_MS + 1000);
  assert.deepEqual(events, ["answer one", "answer two"]);
});
