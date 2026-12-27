// The command that opens a terminal session named after a hand-off, and where its output is logged (pure, tested).
// Built only from the hand-off's id and its checked machine name, never from free text such as `location`.
export const DEFAULT_TERMINAL = {
  session: "{id}",
  command: "tmux new -A -s {session}", // -A reattaches, so running it twice is safe
  remote: "ssh -t {machine} {command}",
  log: "", // off: a log exists only if the operator's terminal is set up to write one
};
// host or user@host. Starts with a letter or digit, so it can't be read as an ssh option, and has no shell characters.
const MACHINE = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9._-]*$/;
export function normMachine(v) {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (s.length > 200 || !MACHINE.test(s)) throw new Error("`machine` must be a plain host name or user@host (letters, digits, dot, dash, underscore). Nothing was saved.");
  return s;
}
// A paired device's name or id, as OpenClaw lists it. Only compared and shown, never put in a command.
export function normDevice(v) {
  const s = String(v ?? "").trim();
  if (s.length > 200 || /[\p{Cc}\p{Cf}]/u.test(s)) throw new Error("`device` must be a paired device's name or id, on one line. Nothing was saved.");
  return s;
}
export function oneTarget(machine, device) {
  if (machine && device) throw new Error("Give `device` (a paired OpenClaw device) or `machine` (an SSH name), not both. Nothing was saved.");
}
const fill = (t, vars) => String(t).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
const setting = (cfg, k) => (typeof cfg?.[k] === "string" ? cfg[k].trim() : DEFAULT_TERMINAL[k]);
// null when the hand-off isn't a command, or the command template is set to empty (button off).
export function terminalOf(h, cfg = {}) {
  if (h?.kind !== "command" || !setting(cfg, "command")) return null;
  let machine = "";
  try { machine = normMachine(h.machine); } catch { return null; }
  // tmux doesn't allow dots or colons in session names; anything else unusual is dropped too.
  const session = fill(setting(cfg, "session") || DEFAULT_TERMINAL.session, { id: h.id }).replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+/, "").slice(0, 64) || h.id;
  const local = fill(setting(cfg, "command"), { id: h.id, session });
  const command = machine ? fill(setting(cfg, "remote") || DEFAULT_TERMINAL.remote, { id: h.id, session, machine, command: local }) : local;
  const device = h.device || "";
  // The device always opens tmux, so offer that only when the copied command is the same one.
  const canOpen = !!device && setting(cfg, "command") === DEFAULT_TERMINAL.command;
  return { session, machine, ...(device ? { device, canOpen } : {}), command, log: fill(setting(cfg, "log"), { id: h.id, session, machine }) };
}
