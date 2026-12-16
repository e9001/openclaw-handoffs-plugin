// Wake the asking session with the operator's answer (system event, not a chat message from them).
// Fast path: the plugin runtime's in-process session event. Fallback: `openclaw system event` in a child process.
// Same approach as openclaw-decisions/plugin/src/wake.js.
import { execFile } from "node:child_process";
import { getCoalescer } from "./wake-coalesce.js";

// CLI fallback: `openclaw` on PATH (OPENCLAW_BIN to override), or a Node entry file via OPENCLAW_JS.
const OPENCLAW_BIN = process.env.OPENCLAW_BIN || "openclaw";
const OPENCLAW_JS = process.env.OPENCLAW_JS || "";
const KEY_RE = /^agent:([\w-]+):\S+$/;
const ADMIT_MS = 10000;

function cliWake(sessionKey, message, run) {
  const [cmd, pre] = OPENCLAW_JS ? [process.execPath, [OPENCLAW_JS]] : [OPENCLAW_BIN, []];
  return new Promise((resolve) => run(cmd, [...pre, "system", "event", "--mode", "now", "--session-key", sessionKey, "--text", message], { timeout: 45000 },
    (err) => resolve(err ? { ok: false, error: String(err.message).slice(0, 200) } : { ok: true, via: "cli" })));
}
const within = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error(`not admitted within ${ms / 1000}s`), { timeout: true })), ms); })]).finally(() => clearTimeout(t)); };

// One wake per key ("H-3 done"); shared across hot-reloaded copies of this module.
const SENT = (globalThis[Symbol.for("openclaw-handoffs.wakeKeys")] ??= new Map());
const SENT_TTL_MS = 30 * 60 * 1000;
export const _resetWakeKeys = () => SENT.clear();

// Bursts: every wake goes out immediately. Burst merging (wake-coalesce.js) is opt-in only:
// set env WAKE_COALESCE=on, or pass a `coalescer`.
const defaultCoalescer = () => (process.env.WAKE_COALESCE === "on" ? getCoalescer() : null);

// Called once from register(): follows run start/end and lets events saved before a restart go out.
export function setupWakeCoalescing(api, { system = null, log = null } = {}) {
  const c = defaultCoalescer();
  if (!c) return;
  c.attach(api);
  c.configure({ log, deliver: (k, text) => { const m = KEY_RE.exec(k || ""); return m ? send(m[1], k, text, { system, run: execFile, log, admitMs: ADMIT_MS }) : { ok: false, error: "no valid asking session" }; } });
}

export async function wake(sessionKey, message, { system = null, run = execFile, log = null, key = "", admitMs = ADMIT_MS, coalescer = defaultCoalescer() } = {}) {
  const m = KEY_RE.exec(sessionKey || "");
  if (!m) return { ok: false, error: "no valid asking session" };
  if (key) {
    const e = SENT.get(key);
    if (e && !(e.state === "done" && Date.now() - e.at > SENT_TTL_MS)) return e.state === "done" ? { ok: true, via: `${e.via} (already sent)`, duplicate: true } : e.promise;
  }
  const direct = (k, text) => send(m[1], k, text, { system, run, log, admitMs });
  if (coalescer && log) coalescer.configure({ log });
  const job = coalescer ? coalescer.send(sessionKey, message, { key, deliver: direct }) : direct(sessionKey, message);
  if (key) {
    SENT.set(key, { state: "running", promise: job, at: Date.now() });
    job.then((r) => { if (r.ok) SENT.set(key, { state: "done", via: r.via, at: Date.now() }); else SENT.delete(key); }, () => SENT.delete(key));
  }
  return job;
}

async function send(agentId, sessionKey, message, { system, run, log, admitMs }) {
  if (system?.enqueueSessionEvent) {
    let accepted = null;
    let receipt = null;
    try {
      const expectedTarget = system.captureSessionEventTarget ? await system.captureSessionEventTarget(agentId, sessionKey) : undefined;
      receipt = system.enqueueSessionEvent(message, { agentId, sessionKey, ...(expectedTarget ? { expectedTarget } : {}) });
      accepted = Promise.resolve(receipt?.accepted ?? { ok: true });
      const admission = await within(accepted, admitMs);
      if (admission?.ok !== false) return { ok: true, via: "runtime", ...(receipt?.settled?.then ? { settled: receipt.settled } : {}) };
      log?.(`runtime session event refused: ${admission?.error}; falling back to CLI`);
    } catch (e) {
      if (accepted && e?.timeout) {
        log?.(`runtime session event not admitted in time (${e?.message}); not repeating via CLI unless refused`);
        accepted.then((a) => { if (a?.ok === false) return cliWake(sessionKey, message, run); }).catch(() => {});
        return { ok: true, via: "runtime (admission pending)" };
      }
      log?.(`runtime session event failed: ${e?.message}; falling back to CLI`);
    }
  }
  return cliWake(sessionKey, message, run);
}
