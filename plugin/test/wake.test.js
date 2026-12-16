import { test, expect, beforeEach } from "bun:test";
import { wake as wakeWith, _resetWakeKeys } from "../src/wake.js";

// These tests cover the direct send path. coalescer: null keeps them off the shared burst merger (a globalThis singleton
// that remembers earlier wakes to the same session and writes under ~/.openclaw); wake-coalesce.test.js covers merging.
const wake = (k, m, o = {}) => wakeWith(k, m, { coalescer: null, ...o });

beforeEach(() => _resetWakeKeys());

test("invalid session key is refused without calling anything", async () => {
  let called = false;
  const r = await wake("", "x", { run: () => { called = true; } });
  expect(r.ok).toBe(false);
  expect(called).toBe(false);
});

test("runtime path used when available; same key wakes once", async () => {
  let n = 0;
  const system = { enqueueSessionEvent: () => { n++; return { accepted: Promise.resolve({ ok: true }) }; } };
  const a = await wake("agent:main:dashboard:abc", "m", { system, key: "H-1 done" });
  const b = await wake("agent:main:dashboard:abc", "m", { system, key: "H-1 done" });
  expect(a).toEqual({ ok: true, via: "runtime" });
  expect(b.duplicate).toBe(true);
  expect(n).toBe(1);
});

test("refused runtime falls back to the CLI", async () => {
  const calls = [];
  const system = { enqueueSessionEvent: () => ({ accepted: Promise.resolve({ ok: false, error: "no" }) }) };
  const run = (cmd, args, opts, cb) => { calls.push(args); cb(null); };
  const r = await wake("agent:main:dashboard:abc", "hello", { system, run });
  expect(r).toEqual({ ok: true, via: "cli" });
  expect(calls[0]).toContain("--session-key");
  expect(calls[0]).toContain("hello");
});
