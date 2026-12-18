import { test, expect } from "bun:test";
import entry, { _setStoreForTest } from "../index.js";
import { openStore } from "../src/store.js";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const mk = () => openStore(":memory:").create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" });

test("a comment keeps the hand-off pending and joins the chain with author and time", () => {
  const s = openStore(":memory:");
  const h = s.create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" });
  const c = s.comment(h.id, "Started, waiting on IT", "Sam");
  expect(c.state).toBe("pending");
  expect(c.chain.map((e) => e.kind)).toEqual(["created", "comment"]);
  expect(c.chain[1].by).toBe("Sam");
  expect(c.chain[1].text).toBe("Started, waiting on IT");
  expect(Date.parse(c.chain[1].at)).toBeGreaterThan(0);
  expect(s.list({ state: "pending" })[0].chain.length).toBe(2);
  expect(() => s.comment(h.id, "  ", "Sam")).toThrow(/text/);
});

test("both sides comment in order; get returns the whole chain", () => {
  const s = openStore(":memory:");
  const h = s.create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" });
  s.comment(h.id, "Which account?", "Sam");
  s.comment(h.id, "The staging one", "session agent:main:x");
  const g = s.get(h.id);
  expect(g.chain.filter((e) => e.kind === "comment").map((e) => e.text)).toEqual(["Which account?", "The staging one"]);
  expect(g.state).toBe("pending");
});

test("done and send back after comments close as before, chain in order", () => {
  const s = openStore(":memory:");
  const a = s.create({ title: "A", command: "ls" });
  s.comment(a.id, "one", "Sam");
  s.comment(a.id, "two", "Sam");
  const d = s.done(a.id, "finished", "Sam");
  expect(d.state).toBe("done");
  expect(d.chain.map((e) => e.kind)).toEqual(["created", "comment", "comment", "done"]);
  expect(d.chain[3].text).toBe("finished");
  expect(() => s.comment(a.id, "late", "Sam")).toThrow(/already done/);
  const b = s.create({ title: "B", command: "pwd" });
  s.comment(b.id, "hmm", "Sam");
  expect(s.sendBack(b.id, "try it yourself", "Sam").chain.map((e) => e.kind)).toEqual(["created", "comment", "sent_back"]);
  expect(s.done(a.id, "finished", "Sam").repeat).toBe(true);
});

test("a hand-off from before comments existed shows its single response as one chain entry", () => {
  const dir = mkdtempSync(join(tmpdir(), "ho-"));
  const file = join(dir, "h.db");
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE handoffs (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'task', title TEXT NOT NULL, command TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '',
    why TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', blocking INTEGER NOT NULL DEFAULT 1, issue TEXT NOT NULL DEFAULT '', links TEXT NOT NULL DEFAULT '[]',
    session_key TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', response TEXT, responded_by TEXT, responded_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, delivered_at TEXT, delivery_error TEXT)`);
  old.exec("INSERT INTO handoffs (title, command, status, response, responded_by, responded_at, created_at, updated_at) VALUES ('Old', 'ls', 'done', 'did it', 'Sam', '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')");
  old.close();
  const s = openStore(file);
  const h = s.get("H-1");
  expect(h.state).toBe("done");
  expect(h.response).toBe("did it");
  expect(h.chain.map((e) => e.kind)).toEqual(["created", "done"]);
  expect(h.chain[1]).toMatchObject({ by: "Sam", text: "did it", at: "2026-01-02T00:00:00.000Z" });
  s.close();
});

// The handoff_comment agent tool, built the way the host builds it.
const commentTool = (store, sessionKey = "agent:main:x") => {
  const factories = {};
  const api = { pluginConfig: {}, logger: { info() {}, warn() {} }, runtime: {}, on() {}, registerTool(f, o) { factories[o?.name] = f; } };
  entry.register(api);
  _setStoreForTest(store);
  // The host passes the tool context itself; defineToolPlugin wraps it as { toolContext }.
  return factories.handoff_comment({ sessionKey });
};

test("handoff_comment adds a comment, keeps the hand-off pending", async () => {
  const s = openStore(":memory:");
  const h = s.create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" });
  const r = await commentTool(s).execute("call1", { id: h.id, text: "Still waiting on IT" });
  expect(r.content[0].text).toContain("stays pending");
  expect(r.details.handoff.state).toBe("pending");
  expect(r.details.handoff.chain.map((e) => e.kind)).toEqual(["created", "comment"]);
  expect(r.details.handoff.chain[1].text).toBe("Still waiting on IT");
});

test("handoff_comment rejects a settled hand-off", async () => {
  const s = openStore(":memory:");
  const h = s.create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" });
  s.withdraw(h.id, "no longer needed");
  await expect(commentTool(s).execute("call1", { id: h.id, text: "late" })).rejects.toThrow(/pending/);
});

test("handoff_comment rejects an unknown hand-off", async () => {
  const s = openStore(":memory:");
  await expect(commentTool(s).execute("call1", { id: "H-999", text: "hi" })).rejects.toThrow();
});

test("handoff_comment rejects a different session", async () => {
  const s = openStore(":memory:");
  const h = s.create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" });
  await expect(commentTool(s, "agent:main:other").execute("call1", { id: h.id, text: "hi" })).rejects.toThrow(/another session/);
  expect(s.get(h.id).chain.length).toBe(1);
});

test("handoff_comment rejects a caller with no session key", async () => {
  const s = openStore(":memory:");
  const h = s.create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" });
  await expect(commentTool(s, "").execute("call1", { id: h.id, text: "hi" })).rejects.toThrow(/another session/);
  expect(s.get(h.id).chain.length).toBe(1);
});

test("handoff_comment still works for the asking session", async () => {
  const s = openStore(":memory:");
  const h = s.create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" });
  const r = await commentTool(s, "agent:main:x").execute("call1", { id: h.id, text: "hi" });
  expect(r.details.handoff.chain.length).toBe(2);
});
