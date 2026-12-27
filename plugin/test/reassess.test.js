import { test, expect } from "bun:test";
import { openStore } from "../src/store.js";
import { reassessMessage } from "../src/messages.js";

const SK = "agent:main:x";
const mk = (s = openStore(":memory:")) => ({ s, h: s.create({ title: "Run it", command: "ls", sessionKey: SK }) });

test("reassess marks it reassessing and refuses a second answer meanwhile", () => {
  const { s, h } = mk();
  const r = s.reassess(h.id, "Still needed?", "Sam");
  expect(r.state).toBe("pending");
  expect(r.reassessing).toBe(true);
  expect(r.chain.map((e) => e.kind)).toEqual(["created", "reassess"]);
  expect(() => s.reassess(h.id, "", "Sam")).toThrow(/already being reassessed/);
  expect(() => s.done(h.id, "x", "Sam")).toThrow(/reassessed/);
  expect(() => s.sendBack(h.id, "x", "Sam")).toThrow(/reassessed/);
});

test("no asking session: reassess is refused and the hand-off can still be answered", () => {
  const s = openStore(":memory:");
  const h = s.create({ title: "Run it", command: "ls" });
  expect(() => s.reassess(h.id, "", "Sam")).toThrow(/no asking session/);
  const g = s.get(h.id);
  expect(g.reassessing).toBe(false);
  expect(g.chain.map((e) => e.kind)).toEqual(["created"]);
  expect(s.done(h.id, "ok", "Sam").state).toBe("done");
});

test("no longer needed: the agent withdraws, reason shown in the chain", () => {
  const { s, h } = mk();
  s.reassess(h.id, "", "Sam");
  const w = s.withdraw(h.id, "Done another way", "session " + SK);
  expect(w.state).toBe("withdrawn");
  expect(w.reassessing).toBe(false);
  expect(w.chain.at(-1)).toMatchObject({ kind: "withdrawn", text: "Done another way" });
});

test("needs new steps: update in place returns it pending, new text, marked updated", () => {
  const { s, h } = mk();
  s.reassess(h.id, "", "Sam");
  const u = s.update(h.id, { steps: "1. Open settings", command: "pwd", note: "Steps changed" }, "session " + SK);
  expect(u.state).toBe("pending");
  expect(u.reassessing).toBe(false);
  expect(u.updated).toBe(true);
  expect(u.steps).toBe("1. Open settings");
  expect(u.commands).toEqual(["pwd"]);
  expect(u.title).toBe("Run it");
  expect(u.chain.at(-1)).toMatchObject({ kind: "update", text: "Steps changed" });
  expect(() => s.update(h.id, { bogus: 1 }, "x")).toThrow(/Unknown field/);
  expect(() => s.update(h.id, { command: "", steps: "" }, "x")).toThrow(/command or steps/);
  expect(s.done(h.id, "ok", "Sam").state).toBe("done");
});

test("still valid: confirm keeps it pending and unchanged with the reason shown", () => {
  const { s, h } = mk();
  s.reassess(h.id, "", "Sam");
  const c = s.confirm(h.id, "Still needed, nothing changed", "session " + SK);
  expect(c.state).toBe("pending");
  expect(c.reassessing).toBe(false);
  expect(c.updated).toBe(false);
  expect(c.command).toBe("ls");
  expect(c.chain.at(-1)).toMatchObject({ kind: "confirm", text: "Still needed, nothing changed" });
  expect(() => s.confirm(h.id, " ", "x")).toThrow(/reason/);
});

test("asking agent unreachable: back to pending after the timeout, with a note", async () => {
  const s = openStore(":memory:", { reassessTimeoutMs: 20 });
  const { h } = mk(s);
  s.reassess(h.id, "", "Sam");
  expect(s.get(h.id).reassessing).toBe(true);
  await new Promise((r) => setTimeout(r, 40));
  const g = s.get(h.id);
  expect(g.state).toBe("pending");
  expect(g.reassessing).toBe(false);
  expect(g.chain.at(-1).kind).toBe("timeout");
  expect(g.chain.filter((e) => e.kind === "timeout").length).toBe(1);
  expect(s.list()[0].chain.filter((e) => e.kind === "timeout").length).toBe(1);
  expect(s.done(h.id, "ok", "Sam").state).toBe("done");
});

test("reassess message names the three tools and the comment", () => {
  const { h } = mk();
  const m = reassessMessage(h, "Sam", "Still needed?");
  for (const t of ["handoff_withdraw", "handoff_update", "handoff_confirm", "Still needed?"]) expect(m).toContain(t);
});
