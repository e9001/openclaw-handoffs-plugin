// Gateway method table for the Hand-offs panel (pure: store, wake and loggers are injected; tested in test/methods.test.js).
import { doneMessage, sendBackMessage } from "../../plugin/src/messages.js";
import { rankPending } from "../../plugin/src/rank.js";
import { approverOf } from "../../plugin/src/approvers.js";
import { issueUrl } from "./view.js";

export function methods({ db, wake, system = null, log = () => {}, info = () => {}, approvers = {}, humanName = "the operator", issueUrlTemplate = "" }) {
  // Who is answering: a configured approver profile, or any authenticated operator when none are configured.
  const whoOf = (_p, o) => approverOf(o, approvers, humanName);
  const withLink = (h) => (h && h.issue ? { ...h, issueLink: issueUrl(h.issue, issueUrlTemplate) } : h);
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
      // Reply at once; wake in the background (the panel re-reads delivery on its next refresh).
      deliver(h, kind === "done" ? doneMessage(h, by) : sendBackMessage(h, by), `${h.id} ${kind}`);
      return { ok: true, handoff: h, delivering: true };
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
    done: answer("done"),
    sendBack: answer("sendBack"),
    withdraw: (p, o) => {
      const by = whoOf(p, o);
      if (!by) return { ok: false, httpStatus: 403, message: "Your account can't withdraw hand-offs." };
      try { return { ok: true, handoff: db().withdraw(p.id, p.reason || "", by) }; } catch (e) { return { ok: false, httpStatus: 409, message: e.message }; }
    },
    // Scripts/services (CLI, operator scope). sessionKey optional: without one, Done/Send back only record the answer.
    setPriority: (p) => { try { return { ok: true, handoff: db().setPriority(p.id, p.priority) }; } catch (e) { return { ok: false, httpStatus: 400, message: e.message }; } },
    create: (p) => { try { return { ok: true, handoff: db().create(p) }; } catch (e) { return { ok: false, httpStatus: 400, message: e.message }; } },
  };
}
