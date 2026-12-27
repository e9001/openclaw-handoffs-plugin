// prepack/postpack: ship plugin/src inside the panel package so it installs on its own.
// prepack copies the shared modules into vendor/ and points imports at them; postpack restores the sources.
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, renameSync } from "node:fs";
const here = (p) => new URL(p, import.meta.url);
const FILES = ["store", "wake", "wake-coalesce", "messages", "approvers", "rank", "commands", "terminal"];
const TARGETS = [["index.js", "../plugin/src/", "./vendor/"], ["src/methods.js", "../../plugin/src/", "../vendor/"]];
const mode = process.argv[2];
if (mode === "pre") {
  mkdirSync(here("./vendor/"), { recursive: true });
  for (const f of FILES) cpSync(here(`../plugin/src/${f}.js`), here(`./vendor/${f}.js`));
  for (const [t, from, to] of TARGETS) {
    const p = here(t);
    writeFileSync(here(t + ".orig"), readFileSync(p));
    writeFileSync(p, readFileSync(p, "utf8").split(from).join(to));
  }
} else if (mode === "post") {
  for (const [t] of TARGETS) if (existsSync(here(t + ".orig"))) renameSync(here(t + ".orig"), here(t));
  rmSync(here("./vendor/"), { recursive: true, force: true });
} else { console.error("usage: vendor-store.mjs pre|post"); process.exit(1); }
