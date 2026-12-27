import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../../plugin/src/store.js";
import { methods } from "../src/methods.js";
import { LOG_COMMAND, OPEN_COMMAND, scriptFor } from "../src/open-terminal.js";
import { MAX_LOG, cleanLog, fetchLog, readLogCommand } from "../src/session-log.js";

const OPERATOR = { client: { authenticatedUserProfile: { profileId: "p1" } } };
const withDir = async (fn) => { const d = mkdtempSync(join(tmpdir(), "oho-test-")); try { return await fn(d); } finally { rmSync(d, { recursive: true, force: true }); } };
const read = async (dir, params) => JSON.parse(await readLogCommand({ dir, platform: "darwin" }).handle(JSON.stringify(params)));
const nodesFor = (dir) => ({ list: async () => ({ nodes: [{ nodeId: "n1", displayName: "Laptop", commands: [OPEN_COMMAND, LOG_COMMAND] }] }), invoke: async (p) => ({ ok: true, payload: await read(dir, p.params) }) });

test("clean: drops escape codes and applies backspaces", () => {
  expect(cleanLog("\x1b]0;title\x07\x1b[31mred\x1b[0m\r\nab\bc\r\n\x1b(B\x07ok")).toBe("red\nac\nok");
});

test("device: reads only a session's own log", () => withDir(async (dir) => {
  writeFileSync(join(dir, "H-1.log"), "hello");
  expect(Buffer.from((await read(dir, { session: "H-1" })).data, "base64").toString()).toBe("hello");
  for (const session of ["../H-1", "/etc/passwd", "H-1.log", "", null]) expect((await read(dir, { session })).ok).toBe(false);
  expect((await read(dir, { session: "H-1", path: "/etc/passwd" })).ok).toBe(false);
  expect((await read(dir, { session: "H-2" })).error).toMatch(/No log/);
  symlinkSync(join(dir, "H-1.log"), join(dir, "H-3.log"));
  expect((await read(dir, { session: "H-3" })).ok).toBe(false);
}));

test("gateway: keeps the end of a long log, in a private file", () => withDir(async (dir) => {
  writeFileSync(join(dir, "H-1.log"), "start" + "x".repeat(MAX_LOG) + "end");
  const f = await fetchLog(nodesFor(dir), "Laptop", "H-1", join(dir, "gw")), t = readFileSync(f, "utf8");
  expect(t.startsWith("[Only the end")).toBe(true);
  expect(t.endsWith("end")).toBe(true);
  expect(t).not.toContain("start");
  expect(statSync(f).mode & 0o777).toBe(0o600);
}));

test("Done, Send back and comments name the log; a missing log doesn't stop them", () => withDir(async (dir) => {
  const s = openStore(":memory:"), sent = [], gw = join(dir, "gw");
  const m = methods({ db: () => s, wake: async (_k, msg) => { sent.push(msg); return { ok: true }; }, nodes: () => nodesFor(dir), logDir: gw });
  const next = async (n) => { for (let i = 0; i < 100 && sent.length < n; i++) await new Promise((r) => setTimeout(r, 5)); return sent[n - 1]; };
  const make = (title) => s.create({ title, command: "echo hi", device: "Laptop", sessionKey: "s1" });
  const a = make("One"), b = make("Two"), c = make("Three");
  for (const h of [a, b]) writeFileSync(join(dir, h.id + ".log"), "hi\n");
  m.comment({ id: a.id, text: "look" }, OPERATOR); expect(await next(1)).toContain(join(gw, a.id + ".log"));
  m.done({ id: a.id }, OPERATOR); expect(await next(2)).toContain(join(gw, a.id + ".log"));
  m.sendBack({ id: b.id, comment: "no" }, OPERATOR); expect(await next(3)).toContain(join(gw, b.id + ".log"));
  m.done({ id: c.id }, OPERATOR); expect(await next(4)).not.toContain("the output is in");
}));

test("the log is fetched before the reply, because device calls are refused after it", () => withDir(async (dir) => {
  const s = openStore(":memory:"), sent = [], gw = join(dir, "gw"), base = nodesFor(dir);
  let replied = false;
  const slow = (fn) => async (p) => { await new Promise((r) => setTimeout(r, 5)); if (replied) throw new Error("Gateway request ended."); return fn(p); };
  const m = methods({ db: () => s, wake: async (_k, msg) => { sent.push(msg); return { ok: true }; }, nodes: () => ({ list: slow(base.list), invoke: slow(base.invoke) }), logDir: gw });
  for (const [method, extra] of [["comment", { text: "look" }], ["sendBack", { comment: "no" }], ["done", {}]]) {
    const h = s.create({ title: "Item " + method, command: "echo hi", device: "Laptop", sessionKey: "s1" });
    writeFileSync(join(dir, h.id + ".log"), "hi\n");
    replied = false;
    expect((await m[method]({ id: h.id, ...extra }, OPERATOR)).ok).toBe(true);
    replied = true;
    await new Promise((r) => setTimeout(r, 30));
    expect(sent.at(-1)).toContain(join(gw, h.id + ".log"));
  }
}));

test("a device that never answers doesn't hold up Done", () => withDir(async (dir) => {
  const s = openStore(":memory:"), sent = [];
  const m = methods({ db: () => s, wake: async (_k, msg) => { sent.push(msg); return { ok: true }; }, nodes: () => ({ ...nodesFor(dir), invoke: () => new Promise(() => {}) }), logDir: join(dir, "gw"), logWaitMs: 20 });
  const h = s.create({ title: "One", command: "echo hi", device: "Laptop", sessionKey: "s1" });
  expect((await m.done({ id: h.id }, OPERATOR)).handoff.state).toBe("done");
  await new Promise((r) => setTimeout(r, 10));
  expect(sent).toHaveLength(1);
}));

test("script records the session, with the path quoted", () => {
  expect(scriptFor("/t", "/x/tmux", "H-1", "/l/H-1.log")).toContain("new-session -A -s H-1 \\; pipe-pane 'exec cat >> ");
});
