import { test, expect } from "bun:test";
import { rankPending, normPriority } from "../src/rank.js";
import { openStore } from "../src/store.js";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("an older database without the priority column is upgraded in place", () => {
  const f = join(mkdtempSync(join(tmpdir(), "hof-")), "h.db");
  const old = new DatabaseSync(f);
  old.exec("CREATE TABLE handoffs (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'task', title TEXT NOT NULL, command TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', blocking INTEGER NOT NULL DEFAULT 1, issue TEXT NOT NULL DEFAULT '', links TEXT NOT NULL DEFAULT '[]', session_key TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', response TEXT, responded_by TEXT, responded_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, delivered_at TEXT, delivery_error TEXT)");
  old.exec("INSERT INTO handoffs (title, created_at, updated_at) VALUES ('old', 't', 't')");
  old.close();
  const s = openStore(f);
  expect(s.get("H-1").priority).toBe("");
  expect(s.create({ title: "new", steps: "1. Do it", priority: "P2" }).priority).toBe("P2");
  s.close();
});

const NOW = Date.parse("2026-12-10T12:00:00Z");
const at = (daysAgo) => new Date(NOW - daysAgo * 86400000).toISOString();
const p = (id, o = {}) => ({ id, state: "pending", blocking: false, priority: "", sessionKey: `s${id}`, createdAt: at(0), ...o });

test("blocking beats priority, priority beats age", () => {
  const r = rankPending([p("H-1", { createdAt: at(3) }), p("H-2", { priority: "P1" }), p("H-3", { blocking: true })], NOW);
  expect(r.map((x) => x.id)).toEqual(["H-3", "H-2", "H-1"]);
  expect(r[0].rank).toBe(1);
  expect(r[0].rankWhy).toBe("blocking");
});

test("several asks from one session rank above a lone one of the same kind", () => {
  const r = rankPending([p("H-1"), p("H-2", { sessionKey: "a" }), p("H-3", { sessionKey: "a" })], NOW);
  expect(r.map((x) => x.id)).toEqual(["H-2", "H-3", "H-1"]);
  expect(r[0].rankWhy).toBe("2 from this session");
});

test("ties go to the older item; closed items are dropped", () => {
  const r = rankPending([p("H-2", { createdAt: at(0.1) }), p("H-1", { createdAt: at(0.2) }), { ...p("H-9"), state: "done" }], NOW);
  expect(r.map((x) => x.id)).toEqual(["H-1", "H-2"]);
});

test("age is capped so it can't outrank blocking", () => {
  const r = rankPending([p("H-1", { createdAt: at(60) }), p("H-2", { blocking: true })], NOW);
  expect(r[0].id).toBe("H-2");
  expect(r[1].rankWhy).toBe("60 d waiting");
  expect(rankPending([p("H-3", { createdAt: at(0.6) })], NOW)[0].rankWhy).toBe(""); // under a day: no label
});

test("priority is normalised and stored", () => {
  expect(normPriority("p2")).toBe("P2");
  expect(normPriority("2")).toBe("P2");
  expect(normPriority("high")).toBe("");
  const s = openStore(":memory:");
  const h = s.create({ title: "x", steps: "1. Do it", priority: "p1" });
  expect(h.priority).toBe("P1");
  expect(s.setPriority(h.id, "P3").priority).toBe("P3");
  expect(s.list()[0].priority).toBe("P3");
});
