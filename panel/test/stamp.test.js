import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

test("pack script stamps build info before building the package", () => {
  const sh = read("../../scripts/pack.sh");
  const stamp = sh.indexOf("node stamp.mjs");
  expect(stamp).toBeGreaterThan(-1);
  expect(stamp).toBeLessThan(sh.indexOf("plugins build"));
});

for (const name of ["checks", "release"]) test(`${name} workflow packs with the script, then install-tests`, () => {
  const wf = read(`../../.github/workflows/${name}.yml`);
  const pack = wf.indexOf("scripts/pack.sh ");
  expect(pack).toBeGreaterThan(-1);
  expect(wf.indexOf("scripts/install-test.sh ")).toBeGreaterThan(pack);
});
