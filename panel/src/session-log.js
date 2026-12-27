// Brings the output of a hand-off's terminal session from a paired device to the Gateway, for the asking session.
// Open terminal records the session on the device (open-terminal.js). The device reads back only that folder's
// <session>.log, chosen by a checked session name: no path is ever accepted.
import { chmodSync, closeSync, constants, fstatSync, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOG_COMMAND, callDevice, deviceLogDir, validSession } from "./open-terminal.js";

export const MAX_LOG = 256 * 1024;

// Plain text from raw terminal output: no escape codes, backspaces applied.
export function cleanLog(raw) {
  const s = String(raw)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b[PX^_][^\x1b]*\x1b\\/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[ -/]*[0-~]/g, "")
    .replace(/\r+\n/g, "\n");
  const out = [];
  for (const c of s) {
    if (c === "\b") { if (out.length && out[out.length - 1] !== "\n") out.pop(); }
    else if (c === "\r") out.push("\n");
    else if (c === "\n" || c === "\t" || (c >= " " && c !== "\x7f")) out.push(c);
  }
  return out.join("");
}

export function readLogCommand({ dir = deviceLogDir(), platform = process.platform } = {}) {
  return {
    command: LOG_COMMAND,
    isAvailable: () => platform === "darwin",
    hasActiveWork: () => false,
    handle: async (paramsJSON) => {
      const no = (error) => JSON.stringify({ ok: false, error });
      let p = null;
      try { p = JSON.parse(paramsJSON || "{}"); } catch {}
      if (!p || Object.keys(p).some((k) => k !== "session") || !validSession(p.session)) return no("Refused: only a plain session name is accepted.");
      let fd;
      try {
        fd = openSync(join(dir, p.session + ".log"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const st = fstatSync(fd);
        if (!st.isFile()) return no("The log isn't a regular file.");
        const buf = Buffer.alloc(Math.min(st.size, MAX_LOG));
        const n = readSync(fd, buf, 0, buf.length, st.size - buf.length);
        return JSON.stringify({ ok: true, data: buf.subarray(0, n).toString("base64"), truncated: st.size > MAX_LOG });
      } catch (e) {
        return no(e?.code === "ENOENT" ? "No log for this session." : "Couldn't read the log: " + (e?.code || "error"));
      } finally { if (fd !== undefined) closeSync(fd); }
    },
  };
}

// Saves the cleaned log on the Gateway, readable only by its user. Returns the file's path; throws when there is none.
export async function fetchLog(nodes, device, session, dir) {
  const r = await callDevice(nodes, device, session, LOG_COMMAND);
  if (typeof r.data !== "string") throw new Error(device + " sent no log.");
  const body = cleanLog(Buffer.from(r.data, "base64").subarray(0, MAX_LOG).toString("utf8"));
  if (!body.trim()) throw new Error("The log is empty.");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, session + ".log");
  writeFileSync(file, (r.truncated ? "[Only the end of the log]\n" : "") + body, { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
}
