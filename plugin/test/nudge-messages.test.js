import { test, expect } from "bun:test";
import { handoffAsk, finalizeHandoff } from "../src/nudge.js";
import { doneMessage, sendBackMessage, createDescription, humanName } from "../src/messages.js";
import { approverOf } from "../src/approvers.js";

test("handoffAsk spots asks to act and ignores recorded ones", () => {
  expect(handoffAsk("Reply go and I'll start.")).toBe("Reply go");
  expect(handoffAsk("You'll need to run systemctl --user enable x.")).toMatch(/run/);
  expect(handoffAsk("Enable it on the Automations page.")).toMatch(/Automations page/);
  expect(handoffAsk("H-3 (panel): enable the timer. Please run it.")).toBe("");
  expect(handoffAsk("H-12 (panel): ship it? Reply go")).toBe("");
  expect(handoffAsk("Done. The tests pass.")).toBe("");
});

test("finalizeHandoff revises once, skips subagents and repeat passes", () => {
  const ev = { sessionKey: "agent:main:dashboard:abc", lastAssistantMessage: "Please run the command below." };
  const r = finalizeHandoff(ev);
  expect(r.action).toBe("revise");
  expect(r.retry.maxAttempts).toBe(1);
  expect(r.retry.instruction).toMatch(/handoff_create/);
  expect(finalizeHandoff({ ...ev, stopHookActive: true })).toBeNull();
  expect(finalizeHandoff({ ...ev, sessionKey: "agent:main:subagent:x" })).toBeNull();
});

test("wake messages carry id, comment and next step", () => {
  const h = { id: "H-4", title: "Enable timer", command: "systemctl --user enable --now x.timer", response: "Try it yourself." };
  expect(sendBackMessage(h, "Sam")).toMatch(/^Hand-off H-4 sent back by Sam with comment: "Try it yourself\."/);
  expect(sendBackMessage(h, "Sam")).toMatch(/attempt it now/);
  expect(doneMessage({ ...h, response: "" }, "Sam")).toMatch(/Verify it took effect/);
  expect(doneMessage({ ...h, response: "" }, "Sam")).not.toMatch(/with note/);
});

test("approverOf: configured map restricts, empty map allows any authenticated operator", () => {
  const map = { "11111111-2222-4333-8444-555555555555": "Sam" };
  expect(approverOf({ client: { authenticatedUserProfile: { profileId: "11111111-2222-4333-8444-555555555555" } } }, map)).toBe("Sam");
  expect(approverOf({ client: { authenticatedUserProfile: { profileId: "someone-else" } } }, map)).toBeNull();
  expect(approverOf({}, map)).toBeNull();
  expect(approverOf({}, {})).toBe("the operator");
  expect(approverOf({}, undefined, "Sam")).toBe("Sam");
});

test("nudge and descriptions use the configured name", () => {
  const ev = { sessionKey: "agent:main:dashboard:abc", lastAssistantMessage: "Please run the command below." };
  expect(finalizeHandoff(ev, {}, { who: "Sam" }).retry.instruction).toMatch(/asks Sam to act/);
  expect(finalizeHandoff(ev).retry.instruction).toMatch(/asks the operator to act/);
  expect(createDescription("Sam")).toMatch(/^Hand Sam something/);
  expect(humanName("  ")).toBe("the operator");
});
