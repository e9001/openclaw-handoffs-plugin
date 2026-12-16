// Ranking of pending hand-offs across all sessions (full Hand-offs page).
// Pure: takes pending rows, returns them sorted with `rank` (1 = do first), `score` and `rankWhy` (short reasons).
//
// What counts, in order of weight:
// - blocking: work in the asking session waits on it (+40)
// - issue priority: P1 +30, P2 +15, P3 0 (from the hand-off's `priority`)
// - session load: other pending hand-offs from the same session, +5 each up to +15 (clearing one session's
//   asks together unblocks it sooner)
// - age: +2 per day waiting, up to +20 (old asks don't sink forever)
// Ties: older first, then lower H-number.
export const PRIORITY_POINTS = { P1: 30, P2: 15, P3: 0 };
const DAY = 86400000;

export const normPriority = (p) => {
  const m = /^p?([123])$/i.exec(String(p ?? "").trim());
  return m ? `P${m[1]}` : "";
};

export function rankPending(rows, now = Date.now()) {
  const list = (Array.isArray(rows) ? rows : []).filter((h) => h && h.state === "pending");
  const perSession = new Map();
  for (const h of list) if (h.sessionKey) perSession.set(h.sessionKey, (perSession.get(h.sessionKey) || 0) + 1);
  const scored = list.map((h) => {
    const why = [];
    let score = 0;
    if (h.blocking) { score += 40; why.push("blocking"); }
    const pr = normPriority(h.priority);
    if (pr) { score += PRIORITY_POINTS[pr]; why.push(pr); }
    const others = h.sessionKey ? perSession.get(h.sessionKey) - 1 : 0;
    if (others > 0) { score += Math.min(others * 5, 15); why.push(`${others + 1} from this session`); }
    const t = Date.parse(h.createdAt || "");
    const days = Number.isFinite(t) ? Math.max(0, (now - t) / DAY) : 0;
    const agePts = Math.min(Math.floor(days * 2), 20);
    score += agePts;
    if (days >= 1) why.push(`${Math.floor(days)} d waiting`); // under a day: points only, no label
    return { ...h, score, rankWhy: why.join(" · "), _t: Number.isFinite(t) ? t : Infinity, _n: Number(String(h.id).replace(/\D/g, "")) || 0 };
  });
  scored.sort((a, b) => b.score - a.score || a._t - b._t || a._n - b._n);
  return scored.map(({ _t, _n, ...h }, i) => ({ ...h, rank: i + 1 }));
}
