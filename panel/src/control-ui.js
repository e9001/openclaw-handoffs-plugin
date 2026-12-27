// Hand-offs side panel (Control UI): things only a human can do, handed off by sessions. Each item has the exact
// command or steps, where and why; the operator marks it Done (optional note) or Sends it back with a comment ("Try it
// yourself."). Either wakes the asking session. The list lives outside any session, so a snoozed or archived session's
// hand-off still shows here and in the session-header chip.
import BUILD from "./build-info.js";
import { SEND_BACK_PRESETS, STATE_LABEL, ago, pendingFor, chipText, chipTitle, chipLabel, deliveryText, linkTarget, nextPending, sessionHref, commandsOf, captionOf, stepBlocks, inlineParts, chainFor, ENTRY_LABEL, markerOf } from "./view.js";

const PLUGIN_ID = "openclaw-handoffs-panel";
const M = (n) => `${PLUGIN_ID}.${n}`;
const REFRESH_MS = 15000;
const CHIP_POLL_MS = 30000;
const REQ_MS = 20000;
const BUILD_LABEL = [BUILD.version && `v${BUILD.version}`, BUILD.commit].filter(Boolean).join(" · ");

const CSS = `
.oho{display:flex;flex-direction:column;height:100%;min-height:0;width:100%;overflow:hidden;font-family:var(--font-body,inherit);color:var(--text,inherit);font-size:13px;line-height:1.45}
.oho *{box-sizing:border-box;min-width:0}
.oho-head{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--border,rgba(127,127,127,.25));flex:none}
.oho-title{font-weight:600;color:var(--text-strong,var(--text));flex:1}
.oho-tabs{display:flex;gap:2px;padding:0 8px;border-bottom:1px solid var(--border,rgba(127,127,127,.25));flex:none}
.oho-tab{font:inherit;background:none;border:0;border-bottom:2px solid transparent;color:var(--muted,#888);padding:4px 8px;cursor:pointer}.oho-tab.on{color:var(--text-strong,inherit);border-color:var(--accent,#3c3)}
.oho-body{flex:1;min-height:0;overflow:auto;padding:8px 10px 14px;overscroll-behavior:contain}
.oho-empty{color:var(--muted,#888);text-align:center;padding:28px 8px}
.oho-row{display:block;width:100%;text-align:left;font:inherit;color:inherit;background:var(--card,transparent);border:1px solid var(--border,rgba(127,127,127,.25));border-radius:var(--radius-md,8px);padding:6px 10px;margin:0 0 6px;cursor:pointer}
.oho-row:hover{border-color:var(--accent,#3c3)}.oho-row.closed{opacity:.65}
.oho-row .id{font-family:var(--mono,monospace);font-weight:600;margin-right:6px}
.oho-rank{font-family:var(--mono,monospace);font-size:11.5px;color:var(--muted,#888);margin-right:6px}
.oho-row .t{float:right;color:var(--muted,#888);font-size:11.5px}
.oho-row .m{color:var(--muted,#888);font-size:11.5px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.oho-tag{display:inline-block;font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;padding:0 6px;border-radius:9px;border:1px solid var(--border,rgba(127,127,127,.4));color:var(--muted,#888);margin-right:6px}
.oho-tag.cmd{border-color:var(--accent,#3c3);color:var(--accent,#3c3)}.oho-tag.block{border-color:var(--warn,#d29922);color:var(--warn,#d29922)}
.oho-back{font:inherit;font-size:12px;background:none;border:0;color:var(--accent,inherit);cursor:pointer;padding:0 0 6px}
.oho-h{font-size:15px;font-weight:600;line-height:1.35;margin:2px 0 6px;overflow-wrap:anywhere;color:var(--text-strong,inherit)}
.oho-hid{font-family:var(--mono,monospace);font-size:12px;font-weight:500;color:var(--muted,#888);margin-right:6px}
.oho-tags{margin:0 0 10px}
.oho-kv{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;margin:0 0 4px;padding:8px 10px;border-radius:var(--radius-md,8px);background:var(--bg-muted,rgba(127,127,127,.07))}
.oho-kv .k{font-size:11.5px;color:var(--muted,#888);padding-top:1px;white-space:nowrap}
.oho-kv .v{overflow-wrap:anywhere;white-space:pre-wrap}
.oho-cbox{border:1px solid var(--border,rgba(127,127,127,.3));border-radius:var(--radius-md,8px);margin:0 0 8px;overflow:hidden}
.oho-cbar{display:flex;align-items:center;gap:8px;padding:4px 6px 4px 10px;border-bottom:1px solid var(--border,rgba(127,127,127,.2));background:var(--bg-muted,rgba(127,127,127,.07))}
.oho-cnum{font-family:var(--mono,monospace);font-size:11.5px;font-weight:600;color:var(--muted,#888)}
.oho-ccap{flex:1;font-size:12px;color:var(--muted,#888);overflow-wrap:anywhere}
.oho-cbox .oho-cmd{border-radius:0;background:transparent}
.oho-copy.ok{border-color:var(--ok,#3c3);color:var(--ok,#3c3)}
.oho-hint{font-size:11.5px;color:var(--muted,#888);margin:-2px 0 6px}
.oho-steps{margin:0;padding-left:22px}.oho-steps li{margin:0 0 6px;padding-left:2px;white-space:pre-wrap;overflow-wrap:anywhere}
.oho-steps li::marker{color:var(--muted,#888);font-variant-numeric:tabular-nums}
.oho-p{margin:0 0 6px;white-space:pre-wrap;overflow-wrap:anywhere}
.oho code{font-family:var(--mono,monospace);font-size:12px;padding:0 4px;border-radius:4px;background:var(--bg-muted,rgba(127,127,127,.14));overflow-wrap:anywhere}
.oho-sec{font-size:11.5px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted,#888);margin:12px 0 4px}
.oho-cmd{position:relative;margin:0;padding:8px 10px;border-radius:var(--radius-md,8px);background:var(--bg-muted,rgba(127,127,127,.12));font-family:var(--mono,monospace);font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.oho-txt{white-space:pre-wrap;overflow-wrap:anywhere}
.oho-meta{font-size:11.5px;color:var(--muted,#888);overflow-wrap:anywhere}
.oho button.b{font:inherit;padding:5px 12px;border-radius:var(--radius-md,8px);border:1px solid var(--border,rgba(127,127,127,.35));background:var(--card,transparent);color:var(--text,inherit);cursor:pointer}
.oho button.b:hover:not(:disabled){background:var(--bg-hover,rgba(127,127,127,.12))}
.oho button.b.primary{background:var(--accent,#3c3);border-color:var(--accent,#3c3);color:var(--accent-foreground,#fff);font-weight:600}
.oho button.b.small{padding:2px 8px;font-size:12px}
.oho button.b:disabled{opacity:.5;cursor:default}
.oho textarea{width:100%;min-height:52px;font:inherit;background:var(--card,transparent);color:var(--text,inherit);border:1px solid var(--border,rgba(127,127,127,.35));border-radius:var(--radius-md,8px);padding:6px 8px;margin-top:4px}
.oho-btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;align-items:center}
.oho-presets{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px}
.oho-box{border:1px solid var(--border,rgba(127,127,127,.3));border-radius:var(--radius-md,8px);padding:8px 10px;margin:10px 0}
.oho-msg{margin-top:8px}.oho-bad{color:var(--danger,#c33)}.oho-ok{color:var(--ok,#3c3)}
.oho a{color:var(--link,var(--accent,inherit))}
.oho-foot{flex:none;display:flex;justify-content:flex-end;padding:0 8px;border-top:1px solid var(--border,rgba(127,127,127,.25))}
.oho-ver{font-family:var(--mono,monospace);font-size:11px;line-height:16px;color:var(--muted,#888)}
.oho-chip{display:inline-flex;align-items:center;vertical-align:middle;box-sizing:border-box;margin:0;gap:6px;height:22px;padding:0 9px;font:inherit;font-size:12px;font-weight:500;line-height:1;color:var(--text,inherit);background:var(--bg-muted,rgba(127,127,127,.08));border:1px solid transparent;border-radius:999px;cursor:pointer;white-space:nowrap;font-variant-numeric:tabular-nums;transition:background .12s,border-color .12s}
.oho-chip:hover{background:var(--bg-hover,rgba(127,127,127,.16));border-color:var(--border,rgba(127,127,127,.3))}
.oho-chip:focus-visible{outline:2px solid var(--accent,#539bf5);outline-offset:1px}
.oho-chip[hidden]{display:none}
.oho-chip .ic{width:13px;height:13px;flex:none;opacity:.7}
.oho-chip .v{font-weight:600;color:var(--c,var(--text-strong,var(--text,inherit)))}
`;

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}
function linkify(text) {
  const out = []; let last = 0, m;
  const re = /https:\/\/[^\s<>)\]]+/g;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h("a", { href: m[0], target: "_blank", rel: "noopener noreferrer" }, m[0].replace(/^https:\/\//, "")));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
const timed = (p, ms) => { let t; return Promise.race([Promise.resolve(p), new Promise((_, no) => { t = setTimeout(() => no(new Error("no answer")), ms); })]).finally(() => clearTimeout(t)); };
const changed = () => { try { window.dispatchEvent(new CustomEvent("openclaw-handoffs:changed")); } catch {} };

function mountPanel(container, ctx) {
  const host = ctx.host;
  let props = ctx.props || {};
  const sessionKey = () => (typeof props.sessionKey === "string" ? props.sessionKey : "");
  const deep = ctx.page ? linkTarget(location.search) : null;
  // Side panel in a session: only that session's hand-offs. Full page (or a panel with no session): all sessions,
  // pending ones ranked (plugin/src/rank.js).
  const scoped = () => !ctx.page && !!sessionKey();
  let scope = "pending"; // pending | closed
  let items = [], counts = null, error = null, selected = deep, busy = false, flash = null, disposed = false, seq = 0;
  let note = "", comment = "", talk = "", reassessNote = "";
  const labels = new Map();

  const body = h("div", { class: "oho-body" });
  const tabs = h("div", { class: "oho-tabs" });
  container.replaceChildren(h("div", { class: "oho" }, h("style", null, CSS),
    h("div", { class: "oho-head" }, h("span", { class: "oho-title" }, "Hand-offs"), h("button", { class: "b small", type: "button", title: "Refresh", onclick: () => load() }, "↻")),
    tabs, body, BUILD_LABEL ? h("div", { class: "oho-foot" }, h("span", { class: "oho-ver" }, BUILD_LABEL)) : null));

  const typing = () => { const a = container.getRootNode?.()?.activeElement || document.activeElement; return a && a.tagName === "TEXTAREA" && container.contains(a); };
  function labelFor(key) {
    if (!key) return "no session (script)";
    const r = host.sessions?.rows?.find?.((x) => x.key === key);
    if (r?.label || r?.displayName) return r.label || r.displayName;
    const c = labels.get(key);
    if (c?.label) return c.label;
    if (!c) {
      labels.set(key, { loading: true });
      timed(host.request("sessions.describe", { key }), REQ_MS).then((x) => {
        const s = x?.session || x || {};
        labels.set(key, { label: s.label || s.displayName || "" });
        if (!disposed && !typing()) render();
      }).catch(() => labels.set(key, { label: "" }));
    }
    return key.split(":").pop().slice(0, 8);
  }

  async function load() {
    const my = ++seq;
    try {
      const params = { state: scope, limit: 200, ...(scoped() ? { sessionKey: sessionKey() } : scope === "pending" ? { rank: true } : {}) };
      const r = await timed(host.request(M("list"), params), REQ_MS);
      if (my !== seq || disposed) return;
      items = r?.handoffs || []; error = null;
      // Tab count: this session's pending count in the side panel, all pending on the page.
      counts = scoped() ? (scope === "pending" ? { pending: items.length } : counts) : r?.counts || null;
      if (scoped() && scope === "closed") timed(host.request(M("list"), { state: "pending", sessionKey: sessionKey(), limit: 200 }), REQ_MS).then((x) => { counts = { pending: (x?.handoffs || []).length }; if (!typing()) renderTabs(); }).catch(() => {});
      if (selected && !items.some((x) => x.id === selected)) {
        const g = await timed(host.request(M("get"), { id: selected }), REQ_MS).catch(() => null);
        if (g?.handoff) items = [g.handoff, ...items]; else selected = null;
      }
    } catch (e) { if (my === seq) error = e?.message || String(e); }
    if (!disposed && !typing()) render();
  }

  async function act(method, params, okText) {
    if (busy) return;
    busy = true; flash = null; render();
    try {
      const r = await timed(host.request(M(method), params), REQ_MS);
      if (r?.ok === false) throw new Error(r.message || "refused");
      const id = params.id;
      flash = { ok: true, text: okText(r) };
      note = ""; comment = ""; talk = ""; reassessNote = "";
      changed();
      await load();
      const next = nextPending(items, id);
      if (next && scope !== "closed") { selected = next; flash = { ok: true, text: `${okText(r)} Next: ${next}.` }; }
    } catch (e) { flash = { ok: false, text: e?.message || String(e) }; }
    busy = false; render();
  }

  function renderTabs() {
    const tab = (id, label) => h("button", { class: `oho-tab${scope === id ? " on" : ""}`, type: "button", onclick: () => { scope = id; selected = null; items = []; render(); load(); } }, label);
    tabs.replaceChildren(
      tab("pending", `${scoped() ? "This session" : "Waiting on you"}${counts ? ` (${counts.pending})` : ""}`),
      tab("closed", "Closed"));
  }

  function row(x) {
    return h("button", { class: `oho-row${x.state === "pending" ? "" : " closed"}`, type: "button", onclick: () => { selected = x.id; flash = null; render(); } },
      h("span", { class: "t" }, ago(x.state === "pending" ? x.createdAt : x.respondedAt || x.updatedAt)),
      x.rank ? h("span", { class: "oho-rank", title: x.rankWhy ? `Rank ${x.rank}: ${x.rankWhy}` : `Rank ${x.rank}` }, `#${x.rank}`) : null,
      h("span", { class: "id" }, x.id),
      x.priority ? h("span", { class: `oho-tag${x.priority === "P1" ? " block" : ""}` }, x.priority) : null,
      x.kind === "command" ? h("span", { class: "oho-tag cmd" }, "command") : h("span", { class: "oho-tag" }, "task"),
      x.state === "pending" && x.blocking ? h("span", { class: "oho-tag block", title: "Work in the asking session waits on this" }, "blocking") : null,
      x.state !== "pending" ? h("span", { class: "oho-tag" }, STATE_LABEL[x.state] || x.state) : null,
      markerOf(x) ? h("span", { class: "oho-tag", title: markerOf(x) === "reassessing" ? "The asking session is re-checking this" : "The asking session rewrote this after a reassess" }, markerOf(x)) : null,
      h("div", null, x.title),
      scoped() ? null : h("div", { class: "m" }, labelFor(x.sessionKey), x.rankWhy ? ` · ${x.rankWhy}` : ""));
  }

  // One box per command, each with its own Copy button: pasting several lines at once over SSH doesn't run them
  // reliably one after another. Leading "# ..." lines are the caption and are not copied.
  function copyBtn(textToCopy, label) {
    return h("button", { class: "b small oho-copy", type: "button", title: label, "aria-label": label, onclick: (e) => {
      const b = e.currentTarget;
      const reset = () => { b.textContent = "Copy"; b.classList.remove("ok"); };
      Promise.resolve(navigator.clipboard?.writeText(textToCopy)).then(() => { b.textContent = "Copied"; b.classList.add("ok"); setTimeout(reset, 1500); }, () => { b.textContent = "Copy failed"; setTimeout(reset, 2500); });
    } }, "Copy");
  }
  const rich = (text) => inlineParts(text).map((p) => (p.code != null ? h("code", null, p.code) : p.bold != null ? h("b", null, linkify(p.bold)) : linkify(p.text)));
  function steps(text) {
    return stepBlocks(text).map((b) => (b.t === "p" ? h("div", { class: "oho-p" }, rich(b.text))
      : h(b.t, { class: "oho-steps", start: b.t === "ol" && b.start !== 1 ? b.start : null }, b.items.map((it) => h("li", null, rich(it))))));
  }

  function detail(x) {
    const out = [h("button", { class: "oho-back", type: "button", onclick: () => { selected = null; flash = null; render(); } }, "← All"),
      h("div", { class: "oho-h" }, h("span", { class: "oho-hid" }, x.id), x.title),
      h("div", { class: "oho-tags" },
        x.kind === "command" ? h("span", { class: "oho-tag cmd" }, "command") : h("span", { class: "oho-tag" }, "task"),
        x.priority ? h("span", { class: `oho-tag${x.priority === "P1" ? " block" : ""}` }, x.priority) : null,
        x.state === "pending" && x.blocking ? h("span", { class: "oho-tag block", title: "Work in the asking session waits on this" }, "blocking") : null,
        x.state !== "pending" ? h("span", { class: "oho-tag" }, STATE_LABEL[x.state] || x.state) : null,
        markerOf(x) ? h("span", { class: "oho-tag" }, markerOf(x)) : null)];
    // Where and why first: you need to know where to run it before reading the command.
    const kv = [];
    if (x.location) kv.push(h("div", { class: "k" }, "Where"), h("div", { class: "v" }, rich(x.location)));
    if (x.why) kv.push(h("div", { class: "k" }, "Why you"), h("div", { class: "v" }, rich(x.why)));
    if (kv.length) out.push(h("div", { class: "oho-kv" }, kv));
    const cmds = commandsOf(x);
    if (cmds.length) {
      out.push(h("div", { class: "oho-sec" }, cmds.length > 1 ? `Commands (${cmds.length})` : "Command"));
      if (cmds.length > 1) out.push(h("div", { class: "oho-hint" }, "Run one at a time, in order. Wait for each to finish before pasting the next."));
      cmds.forEach((c, i) => {
        const { caption, body: code } = captionOf(c);
        out.push(h("div", { class: "oho-cbox" },
          h("div", { class: "oho-cbar" }, cmds.length > 1 ? h("span", { class: "oho-cnum" }, `${i + 1}`) : null,
            h("span", { class: "oho-ccap" }, caption), copyBtn(code, cmds.length > 1 ? `Copy command ${i + 1}` : "Copy command")),
          h("pre", { class: "oho-cmd" }, code)));
      });
    }
    if (x.steps) out.push(h("div", { class: "oho-sec" }, "Steps"), ...steps(x.steps));
    const iu = x.issueLink || (String(x.issue || "").startsWith("https://") ? x.issue : null);
    const href = sessionHref(x.sessionKey, location.pathname);
    out.push(h("div", { class: "oho-sec" }, "From"), h("div", { class: "oho-meta" },
      href ? h("a", { href, onclick: (e) => { try { if (host.ui?.openSession) { e.preventDefault(); host.ui.openSession(x.sessionKey); } } catch {} } }, labelFor(x.sessionKey)) : labelFor(x.sessionKey),
      ` · ${ago(x.createdAt)}`, iu ? [" · ", h("a", { href: iu, target: "_blank", rel: "noopener noreferrer" }, x.issue.startsWith("http") ? "issue" : `#${String(x.issue).replace("#", "")}`)] : null));
    for (const l of x.links || []) out.push(h("div", { class: "oho-meta" }, linkify(l)));

    // Activity chain, oldest first.
    const chain = chainFor(x);
    out.push(h("div", { class: "oho-sec" }, `Activity (${chain.length})`));
    for (const e of chain) out.push(h("div", { class: "oho-entry" },
      h("div", { class: "oho-meta" }, h("b", null, ENTRY_LABEL[e.kind] || e.kind), ` · ${e.by || "?"} · ${ago(e.at)}`),
      e.text ? h("div", { class: "oho-txt" }, e.text) : null));
    if (x.state === "pending") {
      const talkBox = h("textarea", { placeholder: "Comment (the hand-off stays pending)", value: talk, oninput: (e) => { talk = e.target.value; talkBtn.disabled = busy || !talk.trim(); } });
      const talkBtn = h("button", { class: "b", type: "button", disabled: busy || !talk.trim(), onclick: () => act("comment", { id: x.id, text: talk.trim() }, (r) => `Comment added to ${x.id}.${r?.delivering ? " Waking the session." : ""}`) }, "Comment");
      out.push(h("div", { class: "oho-box" }, h("div", null, h("b", null, "Comment")), talkBox, h("div", { class: "oho-btns" }, talkBtn)));
      if (x.reassessing) {
        out.push(h("div", { class: "oho-box" }, h("div", null, h("b", null, "Reassessing")), h("div", { class: "oho-meta" }, "The asking session is re-checking this against the current state. Done and Send back wait for its answer; it returns to pending on its own if it does not respond."),
          h("div", { class: "oho-btns" }, h("button", { class: "b small", type: "button", disabled: busy, onclick: () => act("withdraw", { id: x.id, reason: "withdrawn in the panel" }, () => `${x.id} withdrawn.`) }, "Withdraw"))));
        if (flash) out.push(h("div", { class: `oho-msg ${flash.ok ? "oho-ok" : "oho-bad"}` }, flash.text));
        return out;
      }
      const reBox = h("textarea", { placeholder: "Comment for the agent (optional), e.g. Is this still needed?", value: reassessNote, oninput: (e) => { reassessNote = e.target.value; } });
      // Without an asking session there is nobody to re-check it.
      if (x.sessionKey) out.push(h("div", { class: "oho-box" }, h("div", null, h("b", null, "Reassess")), reBox,
        h("div", { class: "oho-btns" }, h("button", { class: "b", type: "button", disabled: busy, title: "Ask the asking session to re-check this: withdraw, update or confirm", onclick: () => act("reassess", { id: x.id, comment: reassessNote.trim() }, (r) => `${x.id} is being reassessed.${r?.delivering ? " Waking the session." : ""}`) }, "Reassess"))));
      const noteBox = h("textarea", { placeholder: "Note or output (optional)", value: note, oninput: (e) => { note = e.target.value; } });
      const commentBox = h("textarea", { placeholder: "Comment for the agent (required), e.g. Try it yourself.", value: comment, oninput: (e) => { comment = e.target.value; sendBtn.disabled = busy || !comment.trim(); } });
      const sendBtn = h("button", { class: "b", type: "button", disabled: busy || !comment.trim(), onclick: () => act("sendBack", { id: x.id, comment: comment.trim() }, (r) => `${x.id} sent back.${r?.delivering ? " Waking the session." : ""}`) }, "Send back");
      out.push(
        h("div", { class: "oho-box" }, h("div", null, h("b", null, "Done")), noteBox,
          h("div", { class: "oho-btns" }, h("button", { class: "b primary", type: "button", disabled: busy, onclick: () => act("done", { id: x.id, note: note.trim() }, (r) => `${x.id} done.${r?.delivering ? " Waking the session to verify." : ""}`) }, busy ? "Saving…" : "Mark done"))),
        h("div", { class: "oho-box" }, h("div", null, h("b", null, "Send back to the agent")),
          h("div", { class: "oho-presets" }, SEND_BACK_PRESETS.map((t) => h("button", { class: "b small", type: "button", onclick: () => { comment = t; render(); } }, t))),
          commentBox, h("div", { class: "oho-btns" }, sendBtn,
            h("button", { class: "b small", type: "button", disabled: busy, title: "Close without waking the session", onclick: () => act("withdraw", { id: x.id, reason: comment.trim() || "withdrawn in the panel" }, () => `${x.id} withdrawn.`) }, "Withdraw"))));
    } else {
      out.push(h("div", { class: "oho-meta" }, `by ${x.respondedBy || "?"} · ${ago(x.respondedAt)}${deliveryText(x) ? ` · ${deliveryText(x)}` : ""}`));
    }
    if (flash) out.push(h("div", { class: `oho-msg ${flash.ok ? "oho-ok" : "oho-bad"}` }, flash.text));
    return out;
  }

  function render() {
    renderTabs();
    const x = selected && items.find((i) => i.id === selected);
    if (x) { body.replaceChildren(...detail(x)); return; }
    const kids = [];
    if (flash) kids.push(h("div", { class: `oho-msg ${flash.ok ? "oho-ok" : "oho-bad"}` }, flash.text));
    if (error) kids.push(h("div", { class: "oho-msg oho-bad" }, `Couldn't load: ${error}`));
    if (!items.length && !error) kids.push(h("div", { class: "oho-empty" }, scope === "closed" ? "Nothing closed yet." : scoped() ? "Nothing waiting on you from this session." : "Nothing waiting on you."));
    if (!scoped() && scope === "pending" && items.length > 1) kids.unshift(h("div", { class: "oho-meta", style: "margin:0 0 6px" }, "Ranked across all sessions: blocking, issue priority, more asks from the same session, time waiting."));
    kids.push(...items.map(row));
    body.replaceChildren(...kids);
  }

  const onChange = () => { if (!disposed) load(); };
  window.addEventListener("openclaw-handoffs:changed", onChange);
  const timer = setInterval(() => { if (!disposed && !document.hidden && !typing()) load(); }, REFRESH_MS);
  render(); load();
  return {
    update(next) {
      const prev = sessionKey();
      props = next.props || {};
      if (sessionKey() !== prev) { selected = null; items = []; counts = null; load(); }
    },
    dispose() { disposed = true; clearInterval(timer); window.removeEventListener("openclaw-handoffs:changed", onChange); container.replaceChildren(); },
  };
}

// Session-header chip: "2 hand-offs" when this session has pending ones; hidden otherwise.
// 13 px two-arrows icon (hand over / hand back), same size and stroke as the Decisions and Drafts chip icons.
function chipIcon() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ class: "ic", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  for (const d of ["M4 8h13", "M14 5l3 3-3 3", "M20 16H7", "M10 13l-3 3 3 3"]) { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); svg.append(p); }
  return svg;
}

function injectChipCss() {
  if (document.getElementById("oho-chip-css")) return;
  const s = document.createElement("style");
  s.id = "oho-chip-css";
  s.textContent = CSS;
  document.head.append(s);
}

function mountChip(container, ctx) {
  injectChipCss();
  const host = ctx.host;
  const keyOf = () => (typeof ctx.props?.sessionKey === "string" ? ctx.props.sessionKey : "");
  const btn = h("button", { class: "oho-chip", type: "button", hidden: true, onclick: () => { try { host.ui.openPanel("handoffs", keyOf() ? { sessionKey: keyOf(), agentId: ctx.props?.agentId } : undefined); } catch { try { host.ui.openPanel("handoffs"); } catch {} } } });
  container.replaceChildren(btn);
  let rows = [], busy = false, loaded = false;
  const render = () => {
    btn.hidden = !keyOf() || !loaded; // no flash of "0" before the first reading
    const t = chipText(rows);
    btn.title = t ? chipTitle(rows) : "No hand-offs waiting";
    btn.setAttribute("aria-label", chipLabel(rows));
    // Nothing pending: a calm zero chip, so the header layout stays put (same as the other chips).
    btn.replaceChildren(chipIcon(), h("span", { class: "v", style: t ? "--c:var(--warn,#d29922)" : null }, t || "0 hand-offs"));
  };
  const fetch = async () => {
    if (busy || !keyOf() || document.hidden) return;
    busy = true;
    try { const r = await timed(host.request(M("list"), { state: "pending", sessionKey: keyOf(), limit: 50 }), REQ_MS); rows = pendingFor(r?.handoffs, keyOf()); loaded = true; } catch {}
    busy = false; render();
  };
  const onChange = () => fetch();
  window.addEventListener("openclaw-handoffs:changed", onChange);
  const onVisible = () => { if (!document.hidden) fetch(); };
  document.addEventListener("visibilitychange", onVisible);
  const timer = setInterval(fetch, CHIP_POLL_MS);
  render(); fetch();
  return {
    update(next) { const same = keyOf() === (typeof next.props?.sessionKey === "string" ? next.props.sessionKey : ""); ctx = next; if (!same) { rows = []; loaded = false; } render(); fetch(); },
    dispose() { clearInterval(timer); window.removeEventListener("openclaw-handoffs:changed", onChange); document.removeEventListener("visibilitychange", onVisible); container.replaceChildren(); },
  };
}

export default {
  id: PLUGIN_ID,
  activate(host) {
    const mountPage = (el, c) => mountPanel(el, { ...c, page: true });
    const offs = [
      host.ui.registerPanel({ id: "handoffs", label: "Hand-offs", icon: "terminal", mount: mountPanel }),
      host.ui.registerPage?.({ id: "handoffs", label: "Hand-offs", mount: mountPage }),
      host.ui.registerNavigation?.({ id: "handoffs", label: "Hand-offs", page: { id: "handoffs" }, icon: "🤝", order: 22 }),
      host.ui.registerAccessory?.({ id: "chip", placement: "session-header", mount: mountChip }),
    ];
    return () => offs.forEach((f) => { try { typeof f === "function" && f(); } catch {} });
  },
};
