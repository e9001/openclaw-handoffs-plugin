// Opens a terminal app on a paired device, in a hand-off's tmux session.
// The device accepts a checked session name and nothing else: no command text ever comes from the browser or the
// Gateway, and the hand-off's own command is not run. Node-host half: openTerminalCommand. Gateway half: openOnDevice.
import { execFile } from "node:child_process";
import { accessSync, closeSync, constants, fchmodSync, mkdirSync, mkdtempSync, openSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";

export const OPEN_COMMAND = "openclaw-handoffs-panel.openTerminal";
export const LOG_COMMAND = "openclaw-handoffs-panel.readLog";
export const deviceLogDir = () => join(homedir(), ".openclaw", "handoffs", "session-logs");
const LOG_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
const PREFIX = "openclaw-handoff-";
const STALE_MS = 60 * 60 * 1000;
export const validSession = (v) => typeof v === "string" && SESSION.test(v);
const quote = (s) => "'" + String(s).replaceAll("'", "'\\''") + "'";

// Apps started from the desktop often have a short PATH, so look in the usual install folders too.
export function findTmux(path = process.env.PATH || "") {
  const dirs = [...path.split(delimiter), "/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", join(homedir(), ".nix-profile/bin")];
  for (const d of dirs) {
    if (!d.startsWith("/")) continue;
    try { const p = join(d, "tmux"); accessSync(p, constants.X_OK); if (statSync(p).isFile()) return p; } catch {}
  }
  return "";
}
// The file removes itself, then becomes tmux. -A returns to the session if it already exists. pipe-pane records what the
// pane prints; without -o it replaces an earlier pipe, so opening twice keeps recording. tmux expands # and % in it.
export const scriptFor = (dir, tmux, session, log) => "#!/bin/sh\nrm -rf -- " + quote(dir) + "\nexec " + quote(tmux) + " new-session -A -s " + session
  + (log ? " \\; pipe-pane " + quote("exec cat >> " + quote(log).replaceAll("#", "##").replaceAll("%", "%%")) : "") + "\n";
// Creates the private log file first, because tmux's own server would create it with looser permissions.
function prepareLog(dir, session) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const n of readdirSync(dir)) {
    if (!n.endsWith(".log")) continue;
    try { if (Date.now() - statSync(join(dir, n)).mtimeMs > LOG_KEEP_MS) rmSync(join(dir, n), { force: true }); } catch {}
  }
  const file = join(dir, session + ".log");
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
  try { fchmodSync(fd, 0o600); } finally { closeSync(fd); }
  return file;
}

const openFile = (file) => new Promise((resolve, reject) => {
  execFile("/usr/bin/open", [file], { timeout: 10000 }, (e, _out, err) => (e ? reject(new Error(String(err || e.message).trim().slice(0, 300))) : resolve()));
});
// Files left behind when someone declined their terminal app's own prompt.
function sweep(root) {
  try {
    for (const n of readdirSync(root)) {
      if (!n.startsWith(PREFIX)) continue;
      const p = join(root, n);
      try { if (Date.now() - statSync(p).mtimeMs > STALE_MS) rmSync(p, { recursive: true, force: true }); } catch {}
    }
  } catch {}
}

export function openTerminalCommand({ root = tmpdir(), logDir = deviceLogDir(), tmux = findTmux, open = openFile, platform = process.platform } = {}) {
  return {
    command: OPEN_COMMAND,
    isAvailable: () => platform === "darwin",
    hasActiveWork: () => false,
    handle: async (paramsJSON) => {
      const no = (error) => JSON.stringify({ ok: false, error });
      let p = null;
      try { p = JSON.parse(paramsJSON || "{}"); } catch {}
      if (!p || Object.keys(p).some((k) => k !== "session") || !validSession(p.session)) return no("Refused: only a plain session name is accepted.");
      if (platform !== "darwin") return no("Opening a terminal is only supported on macOS.");
      const bin = tmux();
      if (!bin) return no("tmux isn't installed on this device.");
      sweep(root);
      let dir = "";
      try {
        dir = mkdtempSync(join(root, PREFIX)); // private to this user (0700)
        const file = join(dir, p.session + ".command");
        writeFileSync(file, scriptFor(dir, bin, p.session, prepareLog(logDir, p.session)), { mode: 0o700, flag: "wx" });
        await open(file);
        return JSON.stringify({ ok: true, session: p.session });
      } catch (e) {
        if (dir) try { rmSync(dir, { recursive: true, force: true }); } catch {}
        return no("Couldn't open a terminal: " + (e?.message || e));
      }
    },
  };
}

// Checked again in the Gateway for every caller. Allowed on Macs once the device's command list is approved.
export const openTerminalPolicy = () => ({
  commands: [OPEN_COMMAND, LOG_COMMAND],
  defaultPlatforms: ["macos"],
  handle: (ctx) => (validSession(ctx.params?.session)
    ? ctx.invokeNode({ params: { session: ctx.params.session } })
    : { ok: false, code: "INVALID_REQUEST", message: "Only a plain session name is accepted." }),
});

const payloadOf = (r) => {
  if (r?.payload && typeof r.payload === "object") return r.payload;
  if (typeof r?.payloadJSON === "string") try { return JSON.parse(r.payloadJSON); } catch { return null; }
  return r;
};
export const openOnDevice = (nodes, device, session) => callDevice(nodes, device, session, OPEN_COMMAND);
// Finds the connected device by id or name and runs one of the two commands there. Throws with a message for the panel.
export async function callDevice(nodes, device, session, command) {
  if (!nodes?.list || !nodes?.invoke) throw new Error("This OpenClaw version can't reach paired devices from a plugin.");
  if (!validSession(session)) throw new Error("This hand-off has no usable session name.");
  const all = (await nodes.list({ connected: true }))?.nodes || [];
  const byId = all.filter((n) => n.nodeId === device);
  const same = (n) => String(n.displayName || "").trim().toLowerCase() === device.toLowerCase();
  const found = byId.length ? byId : all.filter(same);
  if (!found.length) throw new Error(device + " isn't connected. Open OpenClaw there and try again.");
  if (found.length > 1) throw new Error("More than one connected device is named " + device + ". Rename one.");
  const n = found[0];
  if (!(n.invocableCommands || n.commands || []).includes(command)) {
    throw new Error(device + " isn't set up. Install this plugin there, restart OpenClaw, then approve the new command.");
  }
  const r = payloadOf(await nodes.invoke({ nodeId: n.nodeId, command, params: { session }, timeoutMs: 15000 }));
  if (r?.ok !== true) throw new Error(r?.error || r?.message || device + " didn't confirm that a terminal opened.");
  return r;
}
