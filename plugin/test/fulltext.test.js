import { test, expect } from "bun:test";
import { openStore } from "../src/store.js";
import { fmt } from "../src/format.js";
import { methods } from "../../panel/src/methods.js";

const COMMAND = "ssh admin@gateway.example.com\nopenclaw gateway install --force --runtime-path /opt/tools/node/bin/node";
const STEPS = Array.from({ length: 12 }, (_, i) => `${i + 1}. Step number ${i + 1} with enough words to pass the old limit`).join("\n");

test("multi-line command and long steps survive create -> list -> tool output -> panel", () => {
  const s = openStore(":memory:");
  const h = s.create({ title: "Reinstall gateway", command: COMMAND, steps: STEPS });
  expect(h.command).toBe(COMMAND);
  expect(h.steps).toBe(STEPS);
  expect(STEPS.length).toBeGreaterThan(160);

  const [row] = s.list();
  expect(row.command).toBe(COMMAND);
  expect(row.steps).toBe(STEPS);

  const out = fmt(row);
  expect(out).toContain("openclaw gateway install --force --runtime-path /opt/tools/node/bin/node");
  expect(out).toContain("12. Step number 12");

  const m = methods({ db: () => s, wake: async () => ({ ok: true }) });
  const [p] = m.list({}).handoffs;
  expect(p.command).toBe(COMMAND);
  expect(p.steps).toBe(STEPS);
});
