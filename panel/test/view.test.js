import { test, expect } from "bun:test";
import { commandsOf, captionOf, stepBlocks, inlineParts, headOf, wakeError, chipLabel, NONE_WAITING } from "../src/view.js";

test("headOf: short lists whole, long lists cut with a count", () => {
  const n = (k) => Array.from({ length: k }, (_, i) => i);
  expect(headOf(n(10))).toEqual({ shown: n(10), more: 0 });
  expect(headOf(n(14))).toEqual({ shown: n(8), more: 6 });
});

test("wakeError: only for a pending hand-off with an asking session", () => {
  const base = { state: "pending", sessionKey: "agent:a:main", deliveryError: "no route" };
  expect(wakeError(base)).toBe("no route");
  expect(wakeError({ ...base, deliveryError: null })).toBe("");
  expect(wakeError({ ...base, sessionKey: "" })).toBe("");
  expect(wakeError({ ...base, state: "done" })).toBe("");
});

test("chipLabel uses the same wording as the panel", () => {
  expect(chipLabel([])).toBe(`${NONE_WAITING}. Open Hand-offs.`);
  expect(chipLabel([{ id: "H-1" }])).toBe("H-1 is waiting on you. Open Hand-offs.");
});

test("commandsOf: list, legacy single command, none", () => {
  expect(commandsOf({ commands: ["a", "b", "c"], command: "a\nb\nc" })).toEqual(["a", "b", "c"]);
  expect(commandsOf({ command: "ls" })).toEqual(["ls"]);
  expect(commandsOf({ steps: "1. x" })).toEqual([]);
});

test("captionOf: leading comments are the caption and are not copied", () => {
  expect(captionOf("# Stop the service\nsudo systemctl stop x")).toEqual({ caption: "Stop the service", body: "sudo systemctl stop x" });
  expect(captionOf("ls")).toEqual({ caption: "", body: "ls" });
});

test("stepBlocks: numbered, bullets, paragraphs, indented continuation", () => {
  const b = stepBlocks("Open settings first.\n1. Go to **Repo**\n   then Secrets\n2. Add `TOKEN`\n\n- note one\n- note two");
  expect(b).toEqual([
    { t: "p", text: "Open settings first." },
    { t: "ol", items: ["Go to **Repo**\nthen Secrets", "Add `TOKEN`"], start: 1 },
    { t: "ul", items: ["note one", "note two"], start: 1 },
  ]);
  expect(stepBlocks("3) Third")[0]).toEqual({ t: "ol", items: ["Third"], start: 3 });
});

test("inlineParts: code and bold", () => {
  expect(inlineParts("Run `ls` on **host**.")).toEqual([{ text: "Run " }, { code: "ls" }, { text: " on " }, { bold: "host" }, { text: "." }]);
});
