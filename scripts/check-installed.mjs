// Checks one installed plugin from `openclaw plugins inspect <id> --runtime --json` (used by install-test.sh).
// Usage: node scripts/check-installed.mjs <plugin|panel> <inspect.json>
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, file] = process.argv.slice(2);
const pkg = JSON.parse(readFileSync(new URL(`../${dir}/package.json`, import.meta.url), "utf8"));
const got = JSON.parse(readFileSync(file, "utf8"));
const p = got.plugin ?? {};
const problems = [];
const need = (ok, what) => { if (!ok) problems.push(what); };

need(p.status === "loaded", `status is ${p.status}${p.error ? `: ${p.error}` : ""}`);
need(p.version === pkg.version, `installed version is ${p.version}, expected ${pkg.version}`);
for (const d of got.diagnostics ?? []) need(d.level !== "error" && d.severity !== "error", `diagnostic: ${d.message}`);

if (dir === "plugin") {
  for (const t of ["handoff_create", "handoff_list", "handoff_withdraw"]) need(p.toolNames?.includes(t), `tool ${t} is missing`);
} else {
  for (const m of ["list", "get", "done", "sendBack"]) need(got.gatewayMethods?.includes(`${p.id}.${m}`), `Gateway method ${m} is missing`);
  const ui = p.controlUi?.entry && join(p.rootDir, p.controlUi.entry);
  need(ui && existsSync(ui), "the panel's browser file is missing");
  // The version tag in the panel comes from the stamped build info.
  if (ui && existsSync(ui)) need(readFileSync(ui, "utf8").includes(pkg.version), `the panel does not show version ${pkg.version}`);
}

for (const what of problems) console.error(`${p.id ?? dir}: ${what}`);
if (problems.length) process.exit(1);
console.log(`${p.id} ${p.version}: installed and loaded`);
