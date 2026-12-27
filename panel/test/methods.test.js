import { test, expect } from "bun:test";
import { openStore } from "../../plugin/src/store.js";
import { methods } from "../src/methods.js";
import { pendingFor, chipText, chipTitle, chipLabel, deliveryText, linkTarget, nextPending, sessionHref, issueUrl, ago, chainFor, markerOf, ENTRY_LABEL } from "../src/view.js";

const SAM = { client: { authenticatedUserProfile: { profileId: "11111111-2222-4333-8444-555555555555" } } };
const STRANGER = { client: { authenticatedUserProfile: { profileId: "nope" } } };
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const s = openStore(":memory:");
  const woken = [];
  const m = methods({ db: () => s, approvers: { "11111111-2222-4333-8444-555555555555": "Sam" }, wake: async (key, msg, o) => { woken.push({ key, msg, k: o.key }); return { ok: true, via: "test" }; } });
  return { s, m, woken };
}

test("terminal command: on command hand-offs only; the log location reaches the asking session on Done", async () => {
  const s = openStore(":memory:"), woken = [];
  const m = methods({ db: () => s, terminal: { log: "~/logs/{session}.log" }, wake: async (_k, msg) => { woken.push(msg); return { ok: true, via: "test" }; } });
  const c = s.create({ title: "Run it", command: "echo hi", sessionKey: "agent:main:main" });
  const t = s.create({ title: "Click it", steps: "1. Click" });
  expect(m.get({ id: c.id }).handoff.terminal.command).toBe("tmux new -A -s H-1");
  expect(m.list({}).handoffs.find((x) => x.id === t.id).terminal).toBe(null);
  m.done({ id: c.id }, SAM);
  await tick();
  expect(woken[0]).toMatch(/~\/logs\/H-1\.log/);
});

test("send back with a comment wakes the asking session and records delivery", async () => {
  const { s, m, woken } = setup();
  const h = s.create({ title: "Enable timer", command: "systemctl --user enable --now x.timer", sessionKey: "agent:main:dashboard:abc" });
  const r = m.sendBack({ id: h.id, comment: "Try it yourself." }, SAM);
  expect(r.ok).toBe(true);
  expect(r.delivering).toBe(true);
  await tick();
  expect(woken.length).toBe(1);
  expect(woken[0].key).toBe("agent:main:dashboard:abc");
  expect(woken[0].msg).toMatch(/Try it yourself/);
  expect(woken[0].k).toBe("H-1 sendBack");
  await tick();
  expect(s.get(h.id).deliveredAt).toBeTruthy();
  expect(m.sendBack({ id: h.id, comment: "Try it yourself." }, SAM).repeat).toBe(true);
  expect(woken.length).toBe(1);
});

test("done without a session only records; strangers are refused", async () => {
  const { s, m, woken } = setup();
  const h = s.create({ title: "Script hand-off", steps: "1. Do it" });
  expect(m.done({ id: h.id }, STRANGER).httpStatus).toBe(403);
  const r = m.done({ id: h.id, note: "did it" }, SAM);
  expect(r.delivering).toBe(false);
  await tick();
  expect(woken.length).toBe(0);
  expect(m.sendBack({ id: h.id, comment: "x" }, SAM).httpStatus).toBe(409);
});

test("empty approvers map: any authenticated operator may answer; a configured map restricts it", async () => {
  const s = openStore(":memory:");
  const open = methods({ db: () => s, wake: async () => ({ ok: true, via: "test" }) });
  const h = s.create({ title: "Enable timer", steps: "1. Do it" });
  const r = open.done({ id: h.id }, {});
  expect(r.ok).toBe(true);
  expect(r.handoff.respondedBy).toBe("the operator");
  const h2 = s.create({ title: "Other", steps: "1. Do it" });
  const strict = methods({ db: () => s, approvers: { "11111111-2222-4333-8444-555555555555": "Sam" }, wake: async () => ({ ok: true, via: "test" }) });
  expect(strict.withdraw({ id: h2.id }, {}).httpStatus).toBe(403);
  expect(strict.withdraw({ id: h2.id }, SAM).ok).toBe(true);
});

test("issue links need a configured https template with {id}", () => {
  const s = openStore(":memory:");
  const h = s.create({ title: "T", steps: "1. x", issue: "42" });
  const none = methods({ db: () => s, wake: async () => ({ ok: true }) });
  expect(none.get({ id: h.id }).handoff.issueLink).toBeNull();
  const m = methods({ db: () => s, issueUrlTemplate: "https://issues.example.com/{id}", wake: async () => ({ ok: true }) });
  expect(m.get({ id: h.id }).handoff.issueLink).toBe("https://issues.example.com/42");
  expect(m.list({}).handoffs[0].issueLink).toBe("https://issues.example.com/42");
});

test("list, create, withdraw", () => {
  const { m } = setup();
  expect(m.create({ title: "", steps: "1. Do it" }).ok).toBe(false);
  const c = m.create({ title: "Add secret", steps: "1. Do it", sessionKey: "agent:main:x" });
  expect(c.handoff.id).toBe("H-1");
  expect(m.list({}).handoffs.length).toBe(1);
  expect(m.withdraw({ id: "H-1", reason: "done another way" }, SAM).handoff.state).toBe("withdrawn");
  expect(m.list({}).handoffs.length).toBe(0);
  expect(m.list({ state: "closed" }).counts.withdrawn).toBe(1);
});

test("list by session stays in that session; rank sorts all sessions", () => {
  const { m } = setup();
  m.create({ title: "a1", steps: "1. Do it", sessionKey: "agent:main:a", blocking: false });
  m.create({ title: "b1", steps: "1. Do it", sessionKey: "agent:main:b", blocking: false, priority: "P1" });
  m.create({ title: "a2", steps: "1. Do it", sessionKey: "agent:main:a", blocking: true });
  expect(m.list({ sessionKey: "agent:main:a" }).handoffs.map((h) => h.title).sort()).toEqual(["a1", "a2"]);
  const r = m.list({ rank: true }).handoffs;
  expect(r.map((h) => h.title)).toEqual(["a2", "b1", "a1"]);
  expect(r.map((h) => h.rank)).toEqual([1, 2, 3]);
  expect(m.list({}).handoffs[0].rank).toBeUndefined();
  expect(m.list({ rank: true, limit: 1 }).handoffs.map((h) => h.title)).toEqual(["a2"]); // limit after ranking
  expect(m.setPriority({ id: "H-1", priority: "P1" }).handoff.priority).toBe("P1");
});

test("view helpers", () => {
  const rows = [{ id: "H-1", state: "pending", sessionKey: "a", title: "x" }, { id: "H-2", state: "done", sessionKey: "a" }, { id: "H-3", state: "pending", sessionKey: "b", title: "y" }];
  expect(pendingFor(rows, "a").map((r) => r.id)).toEqual(["H-1"]);
  expect(chipText(pendingFor(rows, "a"))).toBe("H-1");
  expect(chipText(pendingFor(rows, ""))).toBe("2 hand-offs");
  expect(chipText([])).toBe("");
  const many = Array.from({ length: 8 }, (_, i) => ({ id: `H-${i + 1}`, blocking: i !== 0, title: "t ".repeat(60) }));
  const tip = chipTitle(many).split("\n");
  expect(tip.length).toBe(7);
  expect(tip[0]).toMatch(/^H-1 \(not blocking\): /);
  expect(tip[1].length).toBeLessThanOrEqual(86);
  expect(tip[6]).toBe("+2 more");
  expect(chipLabel([])).toMatch(/^No hand-offs/);
  expect(chipLabel(many)).toMatch(/^8 hand-offs are waiting/);
  expect(nextPending(rows, "H-1")).toBe("H-3");
  expect(linkTarget("?p.handoff=h-12")).toBe("H-12");
  expect(linkTarget("?handoff=D-1")).toBeNull();
  expect(deliveryText({ state: "done", sessionKey: "" })).toMatch(/recorded only/);
  expect(deliveryText({ state: "sent_back", sessionKey: "k", deliveredAt: "t" })).toBe("Session woken.");
  expect(sessionHref("agent:main:dashboard:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "/chat/main")).toBe("/chat/main/aaaaaaaabbbb4ccc8dddeeeeeeeeeeee");
  expect(issueUrl("42")).toBeNull();
  expect(issueUrl("#42", "https://issues.example.com/{id}")).toBe("https://issues.example.com/42");
  expect(issueUrl("42", "http://issues.example.com/{id}")).toBeNull();
  expect(issueUrl("https://example.com/i/1")).toBe("https://example.com/i/1");
  expect(ago(new Date(Date.now() - 5 * 60000).toISOString())).toBe("5 min ago");
});

test("operator comment keeps it pending and wakes the session as a comment, not an answer; the agent's reply joins the chain", async () => {
  const { s, m, woken } = setup();
  const h = s.create({ title: "Enable timer", command: "ls", sessionKey: "agent:main:dashboard:abc" });
  const r = m.comment({ id: h.id, text: "Which account?" }, SAM);
  expect(r.ok).toBe(true);
  expect(r.handoff.state).toBe("pending");
  await tick();
  expect(woken.length).toBe(1);
  expect(woken[0].msg).toMatch(/comment, not an answer/);
  expect(woken[0].msg).toMatch(/Which account\?/);
  expect(woken[0].msg).toMatch(/handoff_comment/);
  s.comment(h.id, "The staging one", "session agent:main:dashboard:abc");
  const g = m.get({ id: h.id }).handoff;
  expect(g.chain.map((e) => e.kind)).toEqual(["created", "comment", "comment"]);
  expect(m.comment({ id: h.id, text: "x" }, STRANGER).httpStatus).toBe(403);
  expect(m.comment({ id: h.id, text: "" }, SAM).ok).toBe(false);
  m.done({ id: h.id, note: "ok" }, SAM);
  expect(m.comment({ id: h.id, text: "late" }, SAM).httpStatus).toBe(409);
  expect(m.get({ id: h.id }).handoff.chain.at(-1).kind).toBe("done");
});

test("reassess wakes the session, marks it reassessing, outcome joins the chain", async () => {
  const { s, m, woken } = setup();
  const h = s.create({ title: "Enable timer", command: "ls", sessionKey: "agent:main:dashboard:abc" });
  const r = m.reassess({ id: h.id, comment: "Still needed?" }, SAM);
  expect(r.ok).toBe(true);
  expect(r.handoff.reassessing).toBe(true);
  expect(markerOf(r.handoff)).toBe("reassessing");
  await tick();
  expect(woken[0].msg).toMatch(/Still needed\?/);
  expect(woken[0].msg).toMatch(/handoff_update/);
  expect(woken[0].k).toBe("H-1 reassess 2");
  expect(m.reassess({ id: h.id }, SAM).httpStatus).toBe(409);
  expect(m.done({ id: h.id }, SAM).httpStatus).toBe(409);
  expect(m.reassess({ id: h.id }, STRANGER).httpStatus).toBe(403);
  s.update(h.id, { steps: "new" }, "session agent:main:dashboard:abc");
  const g = m.get({ id: h.id }).handoff;
  expect(markerOf(g)).toBe("updated");
  expect(g.chain.map((e) => e.kind)).toEqual(["created", "reassess", "update"]);
  expect(ENTRY_LABEL.update).toBe("Updated");
});

test("reassess without an asking session is refused and wakes nobody", async () => {
  const { s, m, woken } = setup();
  const h = s.create({ title: "From a script", command: "ls" });
  const r = m.reassess({ id: h.id }, SAM);
  expect(r.httpStatus).toBe(409);
  expect(r.message).toMatch(/no asking session/);
  await tick();
  expect(woken.length).toBe(0);
  expect(m.done({ id: h.id }, SAM).ok).toBe(true);
});

test("chainFor builds one entry from an old row's single response", () => {
  const c = chainFor({ state: "sent_back", response: "go", respondedBy: "Sam", respondedAt: "t", createdAt: "c", sessionKey: "" });
  expect(c.map((e) => e.kind)).toEqual(["created", "sent_back"]);
  expect(chainFor({ chain: [{ kind: "created" }, { kind: "comment" }] }).length).toBe(2);
});
