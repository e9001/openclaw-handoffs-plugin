import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../../plugin/src/store.js";
import { methods } from "../src/methods.js";
import { OPEN_COMMAND, openOnDevice, openTerminalCommand, openTerminalPolicy, scriptFor } from "../src/open-terminal.js";

const OPERATOR = { client: { authenticatedUserProfile: { profileId: "p1" } } };
const BAD = ["", "-x", "a b", "a;b", "$(x)", "a'b", "a\nb", "a.b", "a:b", "x".repeat(65), 5, null];
const withRoot = async (fn) => { const root = mkdtempSync(join(tmpdir(), "oho-test-")); try { return await fn(root); } finally { rmSync(root, { recursive: true, force: true }); } };

test("device: writes a private script for the session and opens it; nothing else is accepted", () => withRoot(async (root) => {
  const opened = [];
  const c = openTerminalCommand({ root, logDir: join(root, "logs"), platform: "darwin", tmux: () => "/opt/x y/tmux", open: async (f) => { opened.push({ f, text: readFileSync(f, "utf8"), mode: statSync(f).mode & 0o777 }); } });
  expect(JSON.parse(await c.handle('{"session":"H-12"}'))).toEqual({ ok: true, session: "H-12" });
  expect(opened[0].f.endsWith("/H-12.command")).toBe(true);
  expect(opened[0].mode).toBe(0o700);
  expect(opened[0].text).toMatch(/\nexec '\/opt\/x y\/tmux' new-session -A -s H-12 \\; pipe-pane '.*H-12\.log.*'\n$/);
  expect(statSync(join(root, "logs", "H-12.log")).mode & 0o777).toBe(0o600);
  for (const session of BAD) expect(JSON.parse(await c.handle(JSON.stringify({ session }))).ok).toBe(false);
  expect(JSON.parse(await c.handle('{"session":"H-1","command":"x"}')).ok).toBe(false);
  expect(JSON.parse(await c.handle("not json")).ok).toBe(false);
  expect(opened.length).toBe(1);
}));

test("device: a failed open cleans up; no tmux and other systems are reported", () => withRoot(async (root) => {
  const c = openTerminalCommand({ root, logDir: join(root, "logs"), platform: "darwin", tmux: () => "/bin/tmux", open: async () => { throw new Error("no app"); } });
  expect(JSON.parse(await c.handle('{"session":"H-1"}')).error).toMatch(/no app/);
  expect(readdirSync(root)).toEqual(["logs"]);
  expect(JSON.parse(await openTerminalCommand({ root, platform: "darwin", tmux: () => "" }).handle('{"session":"H-1"}')).error).toMatch(/tmux isn't installed/);
  expect(openTerminalCommand({ platform: "linux" }).isAvailable()).toBe(false);
}));

test("script paths are quoted", () => { expect(scriptFor("/t/a'b", "/x/tmux", "H-1")).toContain("rm -rf -- '/t/a'\\''b'"); });

test("policy forwards only the session name", () => {
  const sent = [];
  const run = (params) => openTerminalPolicy().handle({ params, invokeNode: (i) => { sent.push(i); return { ok: true }; } });
  expect(run({ session: "H-1", command: "x" }).ok).toBe(true);
  expect(sent).toEqual([{ params: { session: "H-1" } }]);
  for (const session of BAD) expect(run({ session }).ok).toBe(false);
  expect(sent.length).toBe(1);
});

const nodesWith = (list, reply = { ok: true, payloadJSON: '{"ok":true}' }) => { const calls = []; return { calls, list: async () => ({ nodes: list }), invoke: async (p) => { calls.push(p); return reply; } }; };
const LAPTOP = { nodeId: "n1", displayName: "Laptop", commands: [OPEN_COMMAND] };

test("gateway: finds the device by name or id and explains when it can't", async () => {
  for (const d of ["laptop", "n1"]) { const n = nodesWith([LAPTOP]); await openOnDevice(n, d, "H-1"); expect(n.calls[0]).toMatchObject({ nodeId: "n1", command: OPEN_COMMAND, params: { session: "H-1" } }); }
  const fails = async (n, re) => { await expect(openOnDevice(n, "Laptop", "H-1")).rejects.toThrow(re); };
  await fails(nodesWith([]), /isn't connected/);
  await fails(nodesWith([LAPTOP, { ...LAPTOP, nodeId: "n2" }]), /More than one/);
  await fails(nodesWith([{ ...LAPTOP, commands: [] }]), /isn't set up/);
  await fails(nodesWith([{ ...LAPTOP, invocableCommands: [] }]), /isn't set up/);
  await fails(nodesWith([LAPTOP], { ok: true, payload: { ok: false, error: "tmux isn't installed on this device." } }), /tmux/);
  await fails(nodesWith([LAPTOP], null), /didn't confirm/);
});

test("method: pending command hand-offs with a device only, and it stays pending", async () => {
  const s = openStore(":memory:"), n = nodesWith([LAPTOP]);
  const m = methods({ db: () => s, wake: async () => ({ ok: true }), nodes: () => n });
  const a = s.create({ title: "Run", command: "echo hi", device: "Laptop" });
  expect(await m.openTerminal({ id: a.id, session: "other" }, OPERATOR)).toEqual({ ok: true, session: "H-1", device: "Laptop" });
  expect(n.calls[0].params).toEqual({ session: "H-1" });
  expect(s.get(a.id).state).toBe("pending");
  const b = s.create({ title: "Here", command: "echo hi" });
  expect((await m.openTerminal({ id: b.id }, OPERATOR)).ok).toBe(false);
  s.done(a.id, "", "Sam");
  expect((await m.openTerminal({ id: a.id }, OPERATOR)).ok).toBe(false);
  const strict = methods({ db: () => s, wake: async () => ({ ok: true }), nodes: () => n, approvers: { other: "Sam" } });
  expect((await strict.openTerminal({ id: b.id }, OPERATOR)).httpStatus).toBe(403);
  expect(n.calls.length).toBe(1);
});
