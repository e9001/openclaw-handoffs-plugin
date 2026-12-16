import { test, expect } from "bun:test";
import { openStore, parseId } from "../src/store.js";

const fresh = () => openStore(":memory:");

test("create assigns H-<n>, defaults kind from command, blocking true", () => {
  const s = fresh();
  const a = s.create({ title: "Enable the timer", command: "systemctl --user enable --now x.timer", sessionKey: "agent:main:dashboard:abc" });
  expect(a.id).toBe("H-1");
  expect(a.kind).toBe("command");
  expect(a.blocking).toBe(true);
  expect(a.state).toBe("pending");
  const b = s.create({ title: "Add repo secret", steps: "1. Open settings", blocking: false });
  expect(b.id).toBe("H-2");
  expect(b.kind).toBe("task");
  expect(b.blocking).toBe(false);
});

test("title required; links keep https only", () => {
  const s = fresh();
  expect(() => s.create({})).toThrow(/title/);
  const h = s.create({ title: "x", steps: "1. Do it", links: ["https://github.com/a", "http://x", "javascript:alert(1)"] });
  expect(h.links).toEqual(["https://github.com/a"]);
});

test("same session asking the same thing while pending is reused", () => {
  const s = fresh();
  const a = s.create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" });
  const b = s.create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" });
  expect(b.id).toBe(a.id);
  expect(b.duplicate).toBe(true);
  s.done(a.id, "", "Sam");
  expect(s.create({ title: "Run it", command: "ls", sessionKey: "agent:main:x" }).id).toBe("H-2");
});

test("done / sendBack / withdraw: first answer stands, repeat is a no-op", () => {
  const s = fresh();
  const h = s.create({ title: "t", steps: "1. Do it" });
  expect(() => s.sendBack(h.id, "  ", "Sam")).toThrow(/comment/);
  const r = s.sendBack(h.id, "Try it yourself.", "Sam");
  expect(r.state).toBe("sent_back");
  expect(r.response).toBe("Try it yourself.");
  expect(r.respondedBy).toBe("Sam");
  expect(s.sendBack(h.id, "Try it yourself.", "Sam").repeat).toBe(true);
  expect(() => s.done(h.id, "", "Sam")).toThrow(/already sent back/);
  expect(() => s.withdraw("H-99", "x", "s")).toThrow(/No hand-off/);
});

test("list filters and counts", () => {
  const s = fresh();
  s.create({ title: "a", steps: "1. Do it", sessionKey: "agent:main:one", blocking: false });
  s.create({ title: "b", steps: "1. Do it", sessionKey: "agent:main:one" });
  s.create({ title: "c", steps: "1. Do it", sessionKey: "agent:main:two" });
  s.done("H-3", "ok", "Sam");
  expect(s.list().map((h) => h.id)).toEqual(["H-2", "H-1"]); // blocking first
  expect(s.list({ sessionKey: "agent:main:one" }).length).toBe(2);
  expect(s.list({ state: "closed" }).map((h) => h.id)).toEqual(["H-3"]);
  expect(s.list({ state: "all" }).length).toBe(3);
  expect(s.counts()).toEqual({ pending: 2, done: 1, sent_back: 0, withdrawn: 0 });
});

test("markDelivery and parseId", () => {
  const s = fresh();
  const h = s.create({ title: "t", steps: "1. Do it" });
  s.markDelivery(h.id, "boom");
  expect(s.get(h.id).deliveryError).toBe("boom");
  s.markDelivery(h.id, "");
  expect(s.get(h.id).deliveredAt).toBeTruthy();
  expect(s.get(h.id).deliveryError).toBeNull();
  expect(parseId("h-7")).toBe(7);
  expect(parseId("D-7")).toBeNull();
});
