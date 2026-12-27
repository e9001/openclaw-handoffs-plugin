// Gateway method table for the Hand-offs panel (pure: store, wake and loggers are injected; tested in test/methods.test.js).
import { doneMessage, sendBackMessage, commentMessage, reassessMessage } from "../../plugin/src/messages.js";
import { rankPending } from "../../plugin/src/rank.js";
import { approverOf } from "../../plugin/src/approvers.js";
import { terminalOf } from "../../plugin/src/terminal.js";
import { issueUrl } from "./view.js";
import { openOnDevice } from "./open-terminal.js";
import { fetchLog } from "./session-log.js";

export function methods({ db, wake, system = null, log = () => {}, info = () => {}, approvers = {}, humanName = "the operator", issueUrlTemplate = "", terminal = {}, nodes = () => null, logDir = "", logWaitMs = 6000 }) {
  // Who is answering: a configured approver profile, or any authenticated operator when none are configured.
  const whoOf = (_p, o) => approverOf(o, approvers, humanName);
  const withLink = (h) => (h ? { ...h, ...(h.issue ? { issueLink: issueUrl(h.issue, issueUrlTemplate) } : {}), terminal: terminalOf(h, terminal) } : h);
  // Where the session's output is: fetched from the paired device when there is one, else the configured location.
  const outputOf = async (h) => {
    const term = terminalOf(h, terminal);
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("the device took too long")), logWaitMs); });
    try { return { ...term, log: await Promise.race([fetchLog(nodes(), term.device, term.session, logDir), late]), device: "", machine: "" }; }
    catch (e) { info(`${h.id} no session log: ${e?.message}`); return term; }
    finally { clearTimeout(timer); }
  };
  // OpenClaw refuses device calls once the request has been answered, so the log is fetched before replying.
  // The answer is already saved by then. Without a paired device it replies at once.
  const withOutput = (h, send) => {
    const term = terminalOf(h, terminal), reply = { ok: true, handoff: h, delivering: true };
    if (!term?.canOpen || !logDir) { send(term); return reply; }
    return outputOf(h).then((t) => { send(t); return reply; });
  };
  const deliver = (h, message, key) => {
    const t0 = Date.now();
    return Promise.resolve()
      .then(() => wake(h.sessionKey, message, { system, log, key }))
      .then((w) => { db().markDelivery(h.id, w.ok ? "" : w.error); info(`${key} ${w.ok ? `delivered via ${w.via}` : `not delivered: ${w.error}`} (${Date.now() - t0} ms)`); return w; })
      .catch((e) => { try { db().markDelivery(h.id, e?.message || String(e)); } catch {} return { ok: false, error: e?.message }; });
  };
  const answer = (kind) => (p, o) => {
    const by = whoOf(p, o);
    if (!by) return { ok: false, httpStatus: 403, message: "Your account can't answer hand-offs." };
    try {
      const h = kind === "done" ? db().done(p.id, p.note || "", by) : db().sendBack(p.id, p.comment || "", by);
      if (h.repeat) return { ok: true, handoff: h, repeat: true };
      if (!h.sessionKey) return { ok: true, handoff: h, delivering: false };
      // Wake in the background (the panel re-reads delivery on its next refresh).
      return withOutput(h, (term) => { deliver(h, kind === "done" ? doneMessage(h, by, term) : sendBackMessage(h, by, term), `${h.id} ${kind}`); });
    } catch (e) { return { ok: false, httpStatus: 409, message: e.message }; }
  };
  return {
    // rank: true (pending only) sorts across all sessions and adds rank / score / rankWhy (plugin/src/rank.js).
    list: (p) => {
      const state = p.state ?? "pending";
      const ranked = p.rank && state === "pending";
      // Ranking needs every pending row (session load counts them), so the limit applies after ranking.
      let rows = db().list({ state, sessionKey: p.sessionKey || "", limit: ranked ? 500 : p.limit /* store max */ });
      if (ranked) rows = rankPending(rows).slice(0, Math.max(1, Number(p.limit) || 200));
      return { handoffs: rows.map(withLink), counts: db().counts(), fetchedAt: Date.now() };
    },
    get: (p) => ({ handoff: withLink(db().get(p.id)) }),
    // Opens a terminal app on the hand-off's paired device, in its session. Runs nothing from the hand-off.
    openTerminal: async (p, o) => {
      if (!whoOf(p, o)) return { ok: false, httpStatus: 403, message: "Your account can't open a terminal from hand-offs." };
      const h = db().get(p.id);
      const term = h?.state === "pending" ? terminalOf(h, terminal) : null;
      if (!term?.canOpen) return { ok: false, httpStatus: 409, message: "This hand-off has no paired device to open a terminal on." };
      try {
        await openOnDevice(nodes(), term.device, term.session);
        info(`${h.id} terminal opened`);
        return { ok: true, session: term.session, device: term.device };
      } catch (e) { log(`${h.id} terminal not opened: ${e?.message}`); return { ok: false, httpStatus: 409, message: e?.message || String(e) }; }
    },
    done: answer("done"),
    sendBack: answer("sendBack"),
    withdraw: (p, o) => {
      const by = whoOf(p, o);
      if (!by) return { ok: false, httpStatus: 403, message: "Your account can't withdraw hand-offs." };
      try { return { ok: true, handoff: db().withdraw(p.id, p.reason || "", by) }; } catch (e) { return { ok: false, httpStatus: 409, message: e.message }; }
    },
    // A note on a pending hand-off: stays pending, wakes the asking session ("comment, not an answer").
    comment: (p, o) => {
      const by = whoOf(p, o);
      if (!by) return { ok: false, httpStatus: 403, message: "Your account can't comment on hand-offs." };
      try {
        const h = db().comment(p.id, p.text || "", by);
        if (!h.sessionKey) return { ok: true, handoff: h, delivering: false };
        return withOutput(h, (term) => { deliver(h, commentMessage(h, by, String(p.text).trim().slice(0, 4000), term), `${h.id} comment ${h.chain.length}`); });
      } catch (e) { return { ok: false, httpStatus: 409, message: e.message }; }
    },
    // Ask the asking session to re-check a pending hand-off; it shows "reassessing" until the session answers or the timeout.
    reassess: (p, o) => {
      const by = whoOf(p, o);
      if (!by) return { ok: false, httpStatus: 403, message: "Your account can't reassess hand-offs." };
      try {
        const h = db().reassess(p.id, p.comment || "", by);
        deliver(h, reassessMessage(h, by, String(p.comment || "").trim().slice(0, 4000)), `${h.id} reassess ${h.chain.length}`);
        return { ok: true, handoff: h, delivering: true };
      } catch (e) { return { ok: false, httpStatus: 409, message: e.message }; }
    },
    // Scripts/services (CLI, operator scope). sessionKey optional: without one, Done/Send back only record the answer.
    setPriority: (p) => { try { return { ok: true, handoff: db().setPriority(p.id, p.priority) }; } catch (e) { return { ok: false, httpStatus: 400, message: e.message }; } },
    create: (p) => { try { return { ok: true, handoff: db().create(p) }; } catch (e) { return { ok: false, httpStatus: 400, message: e.message }; } },
  };
}
