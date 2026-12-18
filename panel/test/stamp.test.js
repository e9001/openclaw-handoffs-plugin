import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

test("release workflow stamps build info before building the package", () => {
  const wf = read("../../.github/workflows/release.yml");
  const stamp = wf.indexOf("node stamp.mjs");
  const build = wf.indexOf("plugins build");
  expect(stamp).toBeGreaterThan(-1);
  expect(stamp).toBeLessThan(build);
});

test("checks workflow stamps build info before bundling the panel", () => {
  const wf = read("../../.github/workflows/checks.yml");
  const stamp = wf.indexOf("node stamp.mjs");
  const bundle = wf.indexOf("esbuild src/control-ui.js");
  expect(stamp).toBeGreaterThan(-1);
  expect(stamp).toBeLessThan(bundle);
});
