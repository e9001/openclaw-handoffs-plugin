// Pure helpers for the Hand-offs panel (tested in panel/test/view.test.js).

// Comment presets for Send back; the first is the common one.
export const SEND_BACK_PRESETS = [
  "Try it yourself.",
  "Need more detail: exact command, where to run it, and what it changes.",
  "Not needed; find another way.",
];

// Button and box names, the same everywhere in the panel and page.
export const ACTION = { done: "Mark done", sendBack: "Send back", reassess: "Reassess", comment: "Comment", withdraw: "Withdraw" };
// Which answer form is open: "done" unless the operator picked another that this item allows; "" while reassessing.
export const answerForm = (picked, x) => {
  const ok = x?.reassessing ? ["comment", "withdraw"] : ["done", "sendBack", "comment", "withdraw", ...(x?.sessionKey ? ["reassess"] : [])];
  return ok.includes(picked) ? picked : x?.reassessing ? "" : "done";
};
// Where Open terminal records on the device (deviceLogDir in open-terminal.js), or "" when it isn't offered.
export const recordingPath = (term) => (term?.canOpen && term.session ? `~/.openclaw/handoffs/session-logs/${term.session}.log` : "");
export const NONE_WAITING = "No hand-offs waiting on you";

export const STATE_LABEL = { pending: "waiting on you", done: "done", sent_back: "sent back", withdrawn: "withdrawn" };

export const ago = (iso, now = Date.now()) => {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

// Pending hand-offs of one session, for the header chip.
export const pendingFor = (rows, key) => (Array.isArray(rows) ? rows : []).filter((h) => h && h.state === "pending" && (!key || h.sessionKey === key));
// Same wording rules as the Decisions chip: "H-12" for one, "2 hand-offs" for several, "" for none.
export const chipText = (rows) => (!rows?.length ? "" : rows.length === 1 ? String(rows[0].id) : `${rows.length} hand-offs`);
const clip = (s, n) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
// Tooltip: one line per item (id + title, 80 chars), at most 6 lines.
export const chipTitle = (rows, max = 6) => {
  const lines = (rows || []).slice(0, max).map((h) => `${h.id}${h.blocking ? "" : " (not blocking)"}: ${clip(h.title, 80)}`);
  if ((rows || []).length > max) lines.push(`+${rows.length - max} more`);
  return lines.join("\n");
};
export const chipLabel = (rows) => (!rows?.length ? `${NONE_WAITING}. Open Hand-offs.` : rows.length === 1 ? `${rows[0].id} is waiting on you. Open Hand-offs.` : `${rows.length} hand-offs are waiting on you. Open Hand-offs.`);

// Chain entry label: "Created", "Comment", "Done", "Sent back", "Withdrawn", "Priority".
export const ENTRY_LABEL = { created: "Created", comment: "Comment", priority: "Priority", reassess: "Reassess requested", update: "Updated", confirm: "Confirmed", timeout: "No response", done: "Done", sent_back: "Sent back", withdrawn: "Withdrawn" };
// Oldest first, as stored. Items without a chain (rows from an older server) get one built from the single response.
export function chainFor(x) {
  if (Array.isArray(x?.chain) && x.chain.length) return x.chain;
  const out = [{ kind: "created", by: x?.sessionKey ? `session ${x.sessionKey}` : "script", at: x?.createdAt, text: "" }];
  if (x && x.state && x.state !== "pending") out.push({ kind: x.state, by: x.respondedBy || "unknown", at: x.respondedAt || x.updatedAt, text: x.response || "" });
  return out;
}

// Marker for a pending item: "reassessing" while the session re-checks, "updated" after an in-place rewrite.
export const markerOf = (h) => (h?.state !== "pending" ? "" : h.reassessing ? "reassessing" : h.updated ? "updated" : "");

// Why the last wake for a still-pending item failed, or "".
export const wakeError = (h) => (h?.state === "pending" && h.sessionKey && h.deliveryError ? String(h.deliveryError) : "");

// Long lists: over `max` entries, show the first `keep` and count the rest.
export const headOf = (list, max = 10, keep = 8) => (list.length > max ? { shown: list.slice(0, keep), more: list.length - keep } : { shown: list, more: 0 });

// Delivery line for an answered item.
export function deliveryText(h) {
  if (!h || h.state === "pending" || h.state === "withdrawn") return "";
  if (!h.sessionKey) return "No asking session: answer recorded only.";
  if (h.deliveredAt) return "Session woken.";
  if (h.deliveryError) return `Session not woken: ${h.deliveryError}`;
  return "Waking the session…";
}

// ?p.handoff=H-3 (plugin page parameter) or ?handoff=H-3.
export function linkTarget(search) {
  try {
    const q = new URLSearchParams(search || "");
    const v = q.get("p.handoff") || q.get("handoff");
    return v && /^H-\d+$/i.test(v) ? v.toUpperCase() : null;
  } catch { return null; }
}

// Next pending item after answering `id` (same order as the list), or null.
export function nextPending(rows, id) {
  const list = (rows || []).filter((h) => h.state === "pending" && h.id !== id);
  return list[0]?.id || null;
}

// Control UI chat link for a session key (same rules as the Decisions panel's session-info.js).
export function sessionHref(key, pathname = "") {
  const m = /^agent:([^:]+):(.+)$/.exec(String(key || ""));
  if (!m) return null;
  const [, agent, rest] = m;
  const base = (/^(.*?)\/(?:chat|dashboard|plugins|settings|approve|sessions)(?:\/|$)/.exec(pathname || "")?.[1] || "").replace(/\/$/, "");
  const a = encodeURIComponent(agent);
  if (rest === "main") return `${base}/chat/${a}`;
  const u = /([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})$/i.exec(rest);
  if (u && !/(^|:)incognito-/.test(rest)) return `${base}/chat/${a}/${u.slice(1).join("").toLowerCase()}`;
  const segs = rest.split(":").map(encodeURIComponent);
  return `${base}/chat/${a}/${segs.length === 1 ? "~key/" : ""}${segs.join("/")}`;
}

// Copy boxes: one per command. Rows without `commands` are split by the store.
export const commandsOf = (x) => (Array.isArray(x?.commands) && x.commands.length ? x.commands : x?.command ? [x.command] : []);
// Leading "# ..." lines are the box caption; only the rest is copied. Same rule as plugin/src/commands.js.
export function captionOf(cmd) {
  const lines = String(cmd ?? "").split("\n");
  const cap = [];
  while (lines.length > 1 && /^\s*#/.test(lines[0])) cap.push(lines.shift().replace(/^\s*#+\s?/, ""));
  return { caption: cap.join(" ").trim(), body: lines.join("\n") };
}

// Steps text -> blocks: numbered list, bullet list, or paragraph. Indented lines under a list item belong to it.
export function stepBlocks(text) {
  const blocks = [];
  let para = null;
  const last = () => blocks[blocks.length - 1];
  for (const raw of String(text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const ol = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    const ul = !ol && /^\s*[-*•]\s+(.*)$/.exec(line);
    if (!line.trim()) { para = null; continue; }
    if (ol || ul) {
      const t = ol ? "ol" : "ul";
      if (last()?.t !== t || para) blocks.push({ t, items: [], start: ol ? Number(ol[1]) : 1 });
      last().items.push(ol ? ol[2] : ul[1]);
      para = null;
    } else if (/^\s+/.test(raw) && (last()?.t === "ol" || last()?.t === "ul") && !para) {
      const it = last().items;
      it[it.length - 1] += `\n${line.trim()}`;
    } else if (para) para.text += `\n${line}`;
    else { para = { t: "p", text: line }; blocks.push(para); }
  }
  return blocks;
}

// Inline markup in steps / why / where: `code` and **bold**; the rest is plain text (links are made by the caller).
export function inlineParts(text) {
  const out = [];
  const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
  let last = 0, m;
  const s = String(text ?? "");
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push(m[1] != null ? { code: m[1] } : { bold: m[2] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

// A full https URL is kept as is; a bare number (42 or #42) becomes a link only when a template with {id} is configured.
export const issueUrl = (i, template = "") => {
  const s = String(i || "").trim();
  if (/^https:\/\//.test(s)) return s;
  const n = /^#?(\d+)$/.exec(s)?.[1];
  const t = String(template || "");
  return n && /^https:\/\/[^{}\s]*\{id\}/.test(t) ? t.split("{id}").join(n) : null;
};
