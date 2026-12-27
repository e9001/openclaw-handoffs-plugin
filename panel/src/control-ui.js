// Hand-offs side panel (Control UI): things only a human can do, handed off by sessions. Each item has the exact
// command or steps, where and why; the operator marks it Done (optional note) or Sends it back with a comment ("Try it
// yourself."). Either wakes the asking session. The list lives outside any session, so a snoozed or archived session's
// hand-off still shows here and in the session-header chip.
import BUILD from "./build-info.js";
import { SEND_BACK_PRESETS, STATE_LABEL, ago, pendingFor, chipText, chipTitle, chipLabel, deliveryText, linkTarget, nextPending, sessionHref, commandsOf, captionOf, stepBlocks, inlineParts, chainFor, ENTRY_LABEL, ACTION, NONE_WAITING, markerOf, wakeError, headOf, answerForm, recordingPath } from "./view.js";

const PLUGIN_ID = "openclaw-handoffs-panel";
const M = (n) => `${PLUGIN_ID}.${n}`;
const REFRESH_MS = 15000;
const CHIP_POLL_MS = 30000;
const REQ_MS = 20000;
const BUILD_LABEL = [BUILD.version && `v${BUILD.version}`, BUILD.commit].filter(Boolean).join(" · ");

// Theme colours, with readable fallbacks for both schemes when the host sets none.
const COLORS = `--oho-muted:var(--muted,light-dark(#5f6368,#a5a9b0));--oho-accent:var(--accent,light-dark(#1a7f37,#3fb950));--oho-warn:var(--warn,light-dark(#8a5a00,#d29922));--oho-bad:var(--danger,light-dark(#b3261e,#ff7b72));--oho-ok:var(--ok,light-dark(#1a7f37,#3fb950));`;
const CSS = `
.oho,.oho-chip{${COLORS}}
.oho{display:flex;flex-direction:column;height:100%;min-height:0;width:100%;overflow:hidden;font-family:var(--font-body,inherit);color:var(--text,inherit);font-size:13px;line-height:1.45}
.oho *{box-sizing:border-box;min-width:0}
.oho-head{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--border,rgba(127,127,127,.25));flex:none}
.oho-title{font-weight:600;color:var(--text-strong,var(--text));flex:1}
.oho-tabs{display:flex;gap:2px;padding:0 8px;border-bottom:1px solid var(--border,rgba(127,127,127,.25));flex:none}
.oho-tab{font:inherit;background:none;border:0;border-bottom:2px solid transparent;color:var(--oho-muted);padding:4px 8px;cursor:pointer}.oho-tab.on{color:var(--text-strong,inherit);border-color:var(--oho-accent)}
.oho-body{flex:1;min-height:0;overflow:auto;padding:8px 10px 14px;overscroll-behavior:contain}
.oho-empty{color:var(--oho-muted);text-align:center;padding:28px 8px}
.oho-row{display:block;width:100%;text-align:left;font:inherit;color:inherit;background:var(--card,transparent);border:1px solid var(--border,rgba(127,127,127,.25));border-radius:var(--radius-md,8px);padding:6px 10px;margin:0 0 6px;cursor:pointer}
.oho-row:hover{border-color:var(--oho-accent)}.oho-row.closed .oho-rt{color:var(--oho-muted)}
.oho-row .id{font-family:var(--mono,monospace);font-weight:600;margin-right:6px}
.oho-rank{font-family:var(--mono,monospace);font-size:12px;color:var(--oho-muted);margin-right:6px}
.oho-top{display:flex;align-items:flex-start;gap:8px}.oho-tl{flex:1;display:flex;flex-wrap:wrap;align-items:center;row-gap:3px}.oho-rt{overflow-wrap:anywhere}
.oho-row .t{flex:none;white-space:nowrap;color:var(--oho-muted);font-size:12px}
.oho-row .m{color:var(--oho-muted);font-size:12px;margin-top:2px;overflow-wrap:anywhere}
.oho-tag{display:inline-block;font-size:12px;text-transform:uppercase;letter-spacing:.04em;padding:0 6px;border-radius:9px;border:1px solid var(--border,rgba(127,127,127,.4));color:var(--oho-muted);margin-right:6px}
.oho-tag.cmd{border-color:var(--oho-accent);color:var(--oho-accent)}.oho-tag.block{border-color:var(--oho-warn);color:var(--oho-warn)}
.oho-back{font:inherit;font-size:12px;background:none;border:0;color:var(--accent,inherit);cursor:pointer;padding:0 0 6px}
.oho-h{font-size:15px;font-weight:600;line-height:1.35;margin:2px 0 6px;overflow-wrap:anywhere;color:var(--text-strong,inherit)}
.oho-hid{font-family:var(--mono,monospace);font-size:12px;font-weight:500;color:var(--oho-muted);margin-right:6px}
.oho-tags{margin:0 0 10px}
.oho-kv{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;margin:0 0 4px;padding:8px 10px;border-radius:var(--radius-md,8px);background:var(--bg-muted,rgba(127,127,127,.07))}
.oho-kv .k{font-size:12px;color:var(--oho-muted);padding-top:1px;white-space:nowrap}
.oho-kv .v{overflow-wrap:anywhere;white-space:pre-wrap}
.oho-cbox{border:1px solid var(--border,rgba(127,127,127,.3));border-radius:var(--radius-md,8px);margin:0 0 8px;overflow:hidden}
.oho-cbar{display:flex;align-items:center;gap:8px;padding:4px 6px 4px 10px;border-bottom:1px solid var(--border,rgba(127,127,127,.2));background:var(--bg-muted,rgba(127,127,127,.07))}
.oho-cnum{font-family:var(--mono,monospace);font-size:12px;font-weight:600;color:var(--oho-muted)}
.oho-trow{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px 8px;padding:4px 6px 4px 10px}
.oho-tbtns{display:flex;gap:8px;flex:0 1 auto}
.oho-tcmd{flex:1 1 140px;font-family:var(--mono,monospace);font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.oho-ccap{flex:1;font-size:12px;color:var(--oho-muted);overflow-wrap:anywhere}
.oho-cbox .oho-cmd{border-radius:0;background:transparent}
.oho-copy.ok{border-color:var(--oho-ok);color:var(--oho-ok)}
.oho-hint{font-size:12px;color:var(--oho-muted);margin:-2px 0 6px}
.oho-steps{margin:0;padding-left:22px}.oho-steps li{margin:0 0 6px;padding-left:2px;white-space:pre-wrap;overflow-wrap:anywhere}
.oho-steps li::marker{color:var(--oho-muted);font-variant-numeric:tabular-nums}
.oho-p{margin:0 0 6px;white-space:pre-wrap;overflow-wrap:anywhere}
.oho code{font-family:var(--mono,monospace);font-size:12px;padding:0 4px;border-radius:4px;background:var(--bg-muted,rgba(127,127,127,.14));overflow-wrap:anywhere}
.oho-sec{font-weight:400;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--oho-muted);margin:12px 0 4px}
.oho-cmd{position:relative;margin:0;padding:8px 10px;border-radius:var(--radius-md,8px);background:var(--bg-muted,rgba(127,127,127,.12));font-family:var(--mono,monospace);font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.oho-txt{white-space:pre-wrap;overflow-wrap:anywhere}
.oho-meta{font-size:12px;color:var(--oho-muted);overflow-wrap:anywhere}
.oho button.b{font:inherit;padding:5px 12px;border-radius:var(--radius-md,8px);border:1px solid var(--border,rgba(127,127,127,.35));background:var(--card,transparent);color:var(--text,inherit);cursor:pointer}
.oho button.b:hover:not(:disabled){background:var(--bg-hover,rgba(127,127,127,.12))}
.oho button.b.primary{background:var(--oho-accent);border-color:var(--oho-accent);color:var(--accent-foreground,light-dark(#fff,#0d1117));font-weight:600}
.oho button.b.primary:hover:not(:disabled){background:var(--oho-accent);filter:brightness(1.08)}
.oho button.b.small{padding:2px 8px;font-size:12px}
.oho button.b:disabled{opacity:.5;cursor:default}
.oho textarea{width:100%;min-height:52px;font:inherit;background:var(--card,transparent);color:var(--text,inherit);border:1px solid var(--border,rgba(127,127,127,.35));border-radius:var(--radius-md,8px);padding:6px 8px;margin-top:4px}
.oho-btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;align-items:center}
.oho-presets{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px}
.oho-box{border:1px solid var(--border,rgba(127,127,127,.3));border-radius:var(--radius-md,8px);padding:8px 10px;margin:10px 0}
.oho-lab{display:block;font-weight:600}.oho-cap{font-size:12px;color:var(--oho-muted);margin-top:4px}
.oho button.b.on{border-color:var(--oho-accent);background:var(--bg-hover,rgba(127,127,127,.16))}
.oho button.quiet{font:inherit;background:none;border:0;padding:4px 0;color:var(--oho-bad);text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.oho button.quiet:disabled{opacity:.5;cursor:default}
.oho button.b.danger{border-color:var(--oho-bad);color:var(--oho-bad);font-weight:600}
.oho-other{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:-2px 0 16px}.oho-other .quiet{margin-left:auto;font-size:12px}
.oho-alert{border:1px solid var(--oho-bad);border-radius:var(--radius-md,8px);padding:8px 10px;margin:0 0 10px}
.oho-alert summary{cursor:pointer;font-size:12px;color:var(--oho-muted)}
.oho-tag.bad{border-color:var(--oho-bad);color:var(--oho-bad)}
.oho-bar{flex:none;padding:0 12px}.oho-bar>div:not(:empty){padding:8px 0}
.oho textarea::placeholder{color:var(--oho-muted);opacity:1}
.oho :is(button,a,textarea,summary):focus-visible{outline:2px solid var(--oho-accent);outline-offset:2px}
.oho-h:focus{outline:none}
@media (max-width:640px),(pointer:coarse){.oho button:not(.oho-row),.oho summary{min-height:40px}.oho button.b.small{padding:4px 12px;min-width:40px}.oho-tab{padding:4px 12px}.oho-back{padding:0 12px 0 0}.oho summary{display:list-item;line-height:40px}.oho-presets,.oho-btns{gap:8px}}
.oho-msg{margin-top:8px}.oho-bad{color:var(--oho-bad)}.oho-ok{color:var(--oho-ok)}
.oho a{color:var(--link,var(--accent,inherit))}
.oho-foot{flex:none;display:flex;justify-content:flex-end;padding:0 8px;border-top:1px solid var(--border,rgba(127,127,127,.25))}
.oho-ver{font-family:var(--mono,monospace);font-size:12px;line-height:16px;color:var(--oho-muted)}
.oho-chip{display:inline-flex;align-items:center;vertical-align:middle;box-sizing:border-box;margin:0;gap:6px;height:22px;padding:0 9px;font:inherit;font-size:12px;font-weight:500;line-height:1;color:var(--text,inherit);background:var(--bg-muted,rgba(127,127,127,.08));border:1px solid transparent;border-radius:999px;cursor:pointer;white-space:nowrap;font-variant-numeric:tabular-nums;transition:background .12s,border-color .12s}
.oho-chip:hover{background:var(--bg-hover,rgba(127,127,127,.16));border-color:var(--border,rgba(127,127,127,.3))}
.oho-chip:focus-visible{outline:2px solid var(--accent,#539bf5);outline-offset:1px}
.oho-chip[hidden]{display:none}
@media (max-width:640px),(pointer:coarse){.oho-chip{position:relative;z-index:1}.oho-chip::after{content:"";position:absolute;inset:-5px 0 -15px}}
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
  let loaded = false, acting = "", want = null, listTop = 0;
  const expanded = new Set(); // long steps and commands the operator opened
  let note = "", comment = "", talk = "", reassessNote = "";
  let form = "", draftFor = deep; // open answer form ("" is Mark done), and the hand-off the typed text belongs to
  let confirmOpen = ""; // hand-off whose Open terminal is waiting for the confirm click
  const labels = new Map();

  const body = h("div", { class: "oho-body" });
  const goTab = (id) => { scope = id; selected = null; flash = null; items = []; loaded = false; render(); load(); };
  const tabBtns = { pending: h("button", { type: "button", onclick: () => goTab("pending") }), closed: h("button", { type: "button", onclick: () => goTab("closed") }, "Closed") };
  const tabs = h("div", { class: "oho-tabs" }, tabBtns.pending, tabBtns.closed);
  // Always in view and never rebuilt, so screen readers announce changes and the outcome shows at any scroll position.
  const okMsg = h("div", { class: "oho-ok", role: "status" }), badMsg = h("div", { class: "oho-bad", role: "alert" });
  container.replaceChildren(h("div", { class: "oho" }, h("style", null, CSS),
    h("div", { class: "oho-head" }, h("span", { class: "oho-title" }, "Hand-offs"), h("button", { class: "b small", type: "button", title: "Refresh", "aria-label": "Refresh", onclick: () => load() }, "↻")),
    tabs, h("div", { class: "oho-bar" }, okMsg, badMsg), body, BUILD_LABEL ? h("div", { class: "oho-foot" }, h("span", { class: "oho-ver" }, BUILD_LABEL)) : null));

  const focused = () => { const a = container.getRootNode?.()?.activeElement || document.activeElement; return a && container.contains(a) ? a : null; };
  const typing = () => focused()?.tagName === "TEXTAREA";
  const clearDrafts = (id) => { note = ""; comment = ""; talk = ""; reassessNote = ""; form = ""; draftFor = id; };
  const openItem = (id) => { listTop = body.scrollTop; if (draftFor !== id) clearDrafts(id); selected = id; flash = null; confirmOpen = ""; want = "title"; render(); body.scrollTop = 0; };
  const closeItem = () => { want = `row-${selected}`; selected = null; flash = null; render(); body.scrollTop = listTop; };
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
      items = r?.handoffs || []; error = null; loaded = true;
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

  // The wake runs in the background after the reply. Look again a few times and say so if it failed.
  function watchWake(id) {
    for (const ms of [3000, 8000, 20000]) setTimeout(async () => {
      if (disposed) return;
      const g = await timed(host.request(M("get"), { id }), REQ_MS).catch(() => null);
      if (disposed || !g?.handoff?.deliveryError) return;
      const text = `${id}: couldn't wake the asking session.`;
      if (flash?.text === text) return;
      flash = { ok: false, text }; renderMsg(); load();
    }, ms);
  }

  // Keeps the item open and any typed notes: opening a terminal isn't an answer.
  async function openTerminal(x) {
    if (busy) return;
    busy = true; acting = "openTerminal"; flash = null; render();
    try {
      const r = await timed(host.request(M("openTerminal"), { id: x.id }), REQ_MS);
      if (r?.ok === false) throw new Error(r.message || "refused");
      flash = { ok: true, text: `Opened ${r.session} on ${r.device}. Paste the command there, then mark it done here.` };
    } catch (e) { flash = { ok: false, text: e?.message || String(e) }; }
    busy = false; acting = ""; confirmOpen = ""; want = "open-terminal";
    render();
  }
  function openBtns(x, term) {
    const set = (id, key) => { confirmOpen = id; want = key; render(); };
    const copy = copyBtn(term.command, "Copy terminal command");
    if (!term.canOpen) return [copy];
    if (confirmOpen !== x.id) return [h("button", { class: "b small", type: "button", "data-k": "open-terminal", disabled: busy, onclick: () => set(x.id, "open-confirm") }, "Open terminal"), copy];
    return [h("button", { class: "b small primary", type: "button", "data-k": "open-confirm", disabled: busy, onclick: () => openTerminal(x) }, acting === "openTerminal" ? "Opening…" : `Open on ${term.device}`),
      h("button", { class: "b small", type: "button", "data-k": "open-cancel", disabled: busy, onclick: () => set("", "open-terminal") }, "Cancel")];
  }

  async function act(method, params, okText) {
    if (busy) return;
    const id = params.id, from = focused()?.getAttribute("data-k") || null;
    const failedBefore = !!items.find((i) => i.id === id)?.deliveryError;
    busy = true; acting = method; flash = null; render();
    let moved = false;
    try {
      const r = await timed(host.request(M(method), params), REQ_MS);
      if (r?.ok === false) throw new Error(r.message || "refused");
      flash = { ok: true, text: okText(r) };
      clearDrafts(id);
      if (r?.delivering && !failedBefore) watchWake(id);
      changed();
      await load();
      // A comment or a reassess leaves the item open, so stay on it; an answer moves on to the next one.
      const next = method === "comment" || method === "reassess" ? null : nextPending(items, id);
      if (next && scope !== "closed") { selected = next; draftFor = next; flash = { ok: true, text: `${okText(r)} Next: ${next}.` }; }
      moved = true;
    } catch (e) { flash = { ok: false, text: e?.message || String(e) }; }
    busy = false; acting = "";
    if (from) want = moved ? "title" : from;
    render();
    if (moved) body.scrollTop = 0;
  }

  function renderTabs() {
    tabBtns.pending.textContent = `${scoped() ? "This session" : "Waiting on you"}${counts ? ` (${counts.pending})` : ""}`;
    for (const [id, b] of Object.entries(tabBtns)) { b.className = `oho-tab${scope === id ? " on" : ""}`; b.setAttribute("aria-pressed", String(scope === id)); }
  }

  function renderMsg() {
    const ok = flash?.ok ? flash.text : "", bad = flash && !flash.ok ? flash.text : "";
    if (okMsg.textContent !== ok) okMsg.textContent = ok;
    if (badMsg.textContent !== bad) badMsg.textContent = bad;
  }

  function row(x) {
    return h("button", { class: `oho-row${x.state === "pending" ? "" : " closed"}`, type: "button", "data-k": `row-${x.id}`, onclick: () => openItem(x.id) },
      h("div", { class: "oho-top" }, h("div", { class: "oho-tl" },
        x.rank ? h("span", { class: "oho-rank", title: x.rankWhy ? `Rank ${x.rank}: ${x.rankWhy}` : `Rank ${x.rank}` }, `#${x.rank}`) : null,
        h("span", { class: "id" }, x.id),
        x.priority ? h("span", { class: `oho-tag${x.priority === "P1" ? " block" : ""}` }, x.priority) : null,
        x.kind === "command" ? h("span", { class: "oho-tag cmd" }, "command") : h("span", { class: "oho-tag" }, "task"),
        x.state === "pending" && x.blocking ? h("span", { class: "oho-tag block", title: "Work in the asking session waits on this" }, "blocking") : null,
        x.state !== "pending" ? h("span", { class: "oho-tag" }, STATE_LABEL[x.state] || x.state) : null,
        markerOf(x) ? h("span", { class: "oho-tag", title: markerOf(x) === "reassessing" ? "The asking session is re-checking this" : "The asking session rewrote this after a reassess" }, markerOf(x)) : null,
        wakeError(x) ? h("span", { class: "oho-tag bad", title: "Couldn't wake the asking session" }, "not woken") : null),
      h("span", { class: "t" }, ago(x.state === "pending" ? x.createdAt : x.respondedAt || x.updatedAt))),
      h("div", { class: "oho-rt" }, x.title),
      scoped() ? null : h("div", { class: "m" }, labelFor(x.sessionKey), x.rankWhy ? ` · ${x.rankWhy}` : ""));
  }

  // One box per command, each with its own Copy button: pasting several lines at once over SSH doesn't run them
  // reliably one after another. Leading "# ..." lines are the caption and are not copied.
  function copyBtn(textToCopy, label, face = "Copy") {
    return h("button", { class: "b small oho-copy", type: "button", "data-k": label.replace(/\s+/g, "-"), title: label, "aria-label": label, onclick: (e) => {
      const b = e.currentTarget;
      const reset = () => { b.textContent = face; b.classList.remove("ok"); };
      Promise.resolve(navigator.clipboard?.writeText(textToCopy)).then(() => { b.textContent = "Copied"; b.classList.add("ok"); setTimeout(reset, 1500); }, () => { b.textContent = "Copy failed"; setTimeout(reset, 2500); });
    } }, face);
  }
  const rich = (text) => inlineParts(text).map((p) => (p.code != null ? h("code", null, p.code) : p.bold != null ? h("b", null, linkify(p.bold)) : linkify(p.text)));
  const moreBtn = (key, label) => h("button", { class: "b small", type: "button", "data-k": key, "aria-expanded": String(expanded.has(key)), onclick: () => { if (!expanded.delete(key)) expanded.add(key); want = key; render(); } }, expanded.has(key) ? "Show fewer" : label);
  function steps(text, id) {
    return stepBlocks(text).map((b, n) => {
      if (b.t === "p") return h("div", { class: "oho-p" }, rich(b.text));
      const key = `steps-${id}-${n}`, cut = expanded.has(key) ? { shown: b.items, more: 0 } : headOf(b.items);
      return [h(b.t, { class: "oho-steps", start: b.t === "ol" && b.start !== 1 ? b.start : null }, cut.shown.map((it) => h("li", null, rich(it)))),
        headOf(b.items).more ? moreBtn(key, `Show all ${b.items.length} steps`) : null];
    }).flat().filter(Boolean);
  }
  const field = (id, label, area) => { area.id = `oho-${id}`; area.setAttribute("data-k", id); return [h("label", { class: "oho-lab", for: area.id }, label), area]; };

  // One answer form at a time. Mark done is open by default; the others open from the row under it.
  function answers(x) {
    const out = [], cur = answerForm(form, x);
    const waking = (r, text) => (r?.delivering ? ` ${text}` : "");
    const pick = (f, key) => { form = f; want = key; render(); };
    const send = (kind, key, cls, params, okText, attrs) => h("button", { class: `b ${cls}`, type: "button", "data-k": key, disabled: busy, onclick: () => act(kind, params(), okText), ...attrs }, busy && acting === kind ? "Saving…" : ACTION[kind]);
    const cancel = () => h("button", { class: "b", type: "button", "data-k": "answer-cancel", disabled: busy, onclick: () => pick("", `pick-${cur}`) }, "Cancel");
    const box = (...kids) => out.push(h("div", { class: "oho-box" }, kids));
    if (x.reassessing) box(h("b", null, "Reassessing"), h("div", { class: "oho-meta" }, wakeError(x)
      ? "Couldn't wake the session. This returns to pending on its own."
      : "Waiting for the session. If it doesn't answer, this returns to pending."));
    if (cur === "done") {
      const noteBox = h("textarea", { placeholder: recordingPath(x.terminal) ? "Note (optional)" : "Note or output (optional)", value: note, oninput: (e) => { note = e.target.value; } });
      box(field("note", ACTION.done, noteBox),
        h("div", { class: "oho-btns" }, send("done", "done", "primary", () => ({ id: x.id, note: note.trim() }), (r) => `${x.id} done.${waking(r, "Waking the session to verify.")}`)));
    } else if (cur === "sendBack") {
      const presets = SEND_BACK_PRESETS.map((t) => h("button", { class: "b small", type: "button", onclick: () => { comment = t; commentBox.value = t; sync(); commentBox.focus(); commentBox.setSelectionRange(t.length, t.length); } }, t));
      const commentBox = h("textarea", { placeholder: "What should change? (required)", value: comment, oninput: (e) => { comment = e.target.value; sync(); } });
      const sendBtn = send("sendBack", "send", "primary", () => ({ id: x.id, comment: comment.trim() }), (r) => `${x.id} sent back.${waking(r, "Waking the session.")}`);
      const sync = () => { sendBtn.disabled = busy || !comment.trim(); presets.forEach((b, i) => { const on = comment === SEND_BACK_PRESETS[i]; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }); };
      sync();
      box(field("comment", ACTION.sendBack, commentBox),
        h("div", { class: "oho-cap", id: "oho-quick" }, "Quick comments"), h("div", { class: "oho-presets", role: "group", "aria-labelledby": "oho-quick" }, presets),
        h("div", { class: "oho-btns" }, sendBtn, cancel()));
    } else if (cur === "reassess") {
      const reBox = h("textarea", { placeholder: "What should it check? (optional)", value: reassessNote, oninput: (e) => { reassessNote = e.target.value; } });
      box(field("reassess-note", ACTION.reassess, reBox), h("div", { class: "oho-meta" }, "The asking session re-checks this, then updates, confirms or withdraws it."),
        h("div", { class: "oho-btns" }, send("reassess", "reassess", "primary", () => ({ id: x.id, comment: reassessNote.trim() }), (r) => `${x.id} is being reassessed.${waking(r, "Waking the session.")}`), cancel()));
    } else if (cur === "comment") {
      const talkBox = h("textarea", { placeholder: "Stays pending", value: talk, oninput: (e) => { talk = e.target.value; talkBtn.disabled = busy || !talk.trim(); } });
      const talkBtn = send("comment", "talk-send", "primary", () => ({ id: x.id, text: talk.trim() }), (r) => `Comment added to ${x.id}.${waking(r, "Waking the session.")}`);
      talkBtn.disabled = busy || !talk.trim();
      box(field("talk", ACTION.comment, talkBox), h("div", { class: "oho-btns" }, talkBtn, cancel()));
    } else if (cur === "withdraw") {
      box(h("b", null, ACTION.withdraw), h("div", { class: "oho-meta", id: "oho-wd" }, "Closes this without waking the session."),
        h("div", { class: "oho-btns" }, send("withdraw", "withdraw", "danger", () => ({ id: x.id, reason: "withdrawn in the panel" }), () => `${x.id} withdrawn.`, { "aria-describedby": "oho-wd" }), cancel()));
    }
    // Hidden while another form is open, so each button name appears once.
    if (!cur || cur === "done") {
      const other = (f, key, cls = "b small") => h("button", { class: cls, type: "button", "data-k": `pick-${f}`, disabled: busy, onclick: () => pick(f, key) }, ACTION[f]);
      out.push(h("div", { class: "oho-other" }, x.reassessing ? null : other("sendBack", "comment"),
        x.reassessing || !x.sessionKey ? null : other("reassess", "reassess-note"), other("comment", "talk"), other("withdraw", "answer-cancel", "quiet")));
    }
    return out;
  }

  function detail(x) {
    const out = [h("button", { class: "oho-back", type: "button", "data-k": "back", onclick: closeItem }, "← All"),
      h("h2", { class: "oho-h", tabindex: "-1", "data-k": "title" }, h("span", { class: "oho-hid" }, x.id), x.title),
      h("div", { class: "oho-tags" },
        x.kind === "command" ? h("span", { class: "oho-tag cmd" }, "command") : h("span", { class: "oho-tag" }, "task"),
        x.priority ? h("span", { class: `oho-tag${x.priority === "P1" ? " block" : ""}` }, x.priority) : null,
        x.state === "pending" && x.blocking ? h("span", { class: "oho-tag block", title: "Work in the asking session waits on this" }, "blocking") : null,
        x.state !== "pending" ? h("span", { class: "oho-tag" }, STATE_LABEL[x.state] || x.state) : null,
        markerOf(x) ? h("span", { class: "oho-tag" }, markerOf(x)) : null)];
    if (wakeError(x)) out.push(h("div", { class: "oho-alert" }, h("b", { class: "oho-bad" }, "Couldn't wake the asking session"),
      h("div", null, "Your answer is saved. Open the session under From to tell it."),
      h("details", null, h("summary", { "data-k": "wake-more" }, "Error details"), h("div", { class: "oho-meta" }, wakeError(x)))));
    // Where and why first: you need to know where to run it before reading the command.
    const kv = [];
    if (x.location) kv.push(h("div", { class: "k" }, "Where"), h("div", { class: "v" }, rich(x.location)));
    if (x.machine) kv.push(h("div", { class: "k" }, "Machine"), h("div", { class: "v" }, h("code", null, x.machine)));
    if (x.device) kv.push(h("div", { class: "k" }, "Device"), h("div", { class: "v" }, x.device));
    if (x.why) kv.push(h("div", { class: "k" }, "Why you"), h("div", { class: "v" }, rich(x.why)));
    if (kv.length) out.push(h("div", { class: "oho-kv" }, kv));
    const cmds = commandsOf(x);
    const term = x.state === "pending" ? x.terminal : null;
    if (term) {
      out.push(h("h3", { class: "oho-sec" }, "Terminal (optional)"),
        h("div", { class: "oho-cbox oho-trow" }, h("span", { class: "oho-tcmd" }, term.command), h("div", { class: "oho-tbtns" }, openBtns(x, term))));
      const rec = recordingPath(term);
      if (rec) out.push(h("div", { class: "oho-hint" }, "Open terminal records the screen to ", h("code", null, rec), ` on ${term.device}.`, x.sessionKey ? " The asking session gets it when you answer." : ""));
      if (term.log) out.push(h("div", { class: "oho-hint" }, "Log: ", h("code", null, term.log)));
    }
    if (cmds.length) {
      out.push(h("h3", { class: "oho-sec" }, cmds.length > 1 ? `Commands (${cmds.length})` : "Command"));
      if (cmds.length > 1) out.push(h("div", { class: "oho-hint" }, "Run in order, one at a time."));
      cmds.forEach((c, i) => {
        const { caption, body: code } = captionOf(c);
        const key = `cmd-${x.id}-${i}`, lines = code.split("\n"), cut = expanded.has(key) ? { shown: lines, more: 0 } : headOf(lines);
        if (cmds.length === 1 && !caption && lines.length === 1) {
          out.push(h("div", { class: "oho-cbox oho-trow" }, h("span", { class: "oho-tcmd" }, code), copyBtn(code, "Copy command")));
          return;
        }
        out.push(h("div", { class: "oho-cbox" },
          h("div", { class: "oho-cbar" }, cmds.length > 1 ? h("span", { class: "oho-cnum" }, `${i + 1}`) : null,
            h("span", { class: "oho-ccap" }, caption), copyBtn(code, cmds.length > 1 ? `Copy command ${i + 1}` : "Copy command")),
          h("pre", { class: "oho-cmd" }, cut.shown.join("\n")),
          headOf(lines).more ? h("div", { class: "oho-cbar" }, moreBtn(key, `Show all ${lines.length} lines`), h("span", { class: "oho-ccap" }, "Copy includes every line.")) : null));
      });
    }
    if (x.steps) out.push(h("h3", { class: "oho-sec" }, "Steps"), ...steps(x.steps, x.id));
    if (x.state === "pending") out.push(...answers(x));
    else out.push(h("div", { class: "oho-meta" }, `by ${x.respondedBy || "?"} · ${ago(x.respondedAt)}${deliveryText(x) ? ` · ${deliveryText(x)}` : ""}`));

    const iu = x.issueLink || (String(x.issue || "").startsWith("https://") ? x.issue : null);
    const href = sessionHref(x.sessionKey, location.pathname);
    out.push(h("h3", { class: "oho-sec" }, "From"), h("div", { class: "oho-meta" },
      href ? h("a", { href, "data-k": "from", onclick: (e) => { try { if (host.ui?.openSession) { e.preventDefault(); host.ui.openSession(x.sessionKey); } } catch {} } }, labelFor(x.sessionKey)) : labelFor(x.sessionKey),
      ` · ${ago(x.createdAt)}`, iu ? [" · ", h("a", { href: iu, target: "_blank", rel: "noopener noreferrer" }, x.issue.startsWith("http") ? "issue" : `#${String(x.issue).replace("#", "")}`)] : null));
    for (const l of x.links || []) out.push(h("div", { class: "oho-meta" }, linkify(l)));

    // Activity chain, oldest first.
    const chain = chainFor(x);
    out.push(h("h3", { class: "oho-sec" }, `Activity (${chain.length})`));
    for (const e of chain) out.push(h("div", { class: "oho-entry" },
      h("div", { class: "oho-meta" }, h("b", null, ENTRY_LABEL[e.kind] || e.kind), ` · ${e.by || "?"} · ${ago(e.at)}`),
      e.text ? h("div", { class: "oho-txt" }, e.text) : null));
    return out;
  }

  function list() {
    const kids = [];
    if (error) kids.push(h("div", { class: "oho-alert", role: "alert" }, h("div", { class: "oho-bad" }, `Couldn't load hand-offs: ${error}`),
      h("div", { class: "oho-btns" }, h("button", { class: "b", type: "button", "data-k": "retry", onclick: () => { error = null; render(); load(); } }, "Retry"))));
    else if (!loaded) kids.push(h("div", { class: "oho-empty" }, "Loading hand-offs…"));
    else if (!items.length) kids.push(h("div", { class: "oho-empty" }, scope === "closed" ? (scoped() ? "No closed hand-offs from this session." : "No closed hand-offs.") : scoped() ? `${NONE_WAITING} from this session.` : `${NONE_WAITING}.`));
    if (!scoped() && scope === "pending" && items.length > 1) kids.push(h("div", { class: "oho-meta", style: "margin:0 0 6px" }, "Most urgent first"));
    kids.push(...items.map(row));
    return kids;
  }

  // Rebuilds the body, then puts keyboard focus (and the text cursor) back on the same control, or on `want`.
  function render() {
    const a = focused(), key = want || a?.getAttribute("data-k"), asked = !!want;
    const caret = a?.tagName === "TEXTAREA" ? [a.selectionStart, a.selectionEnd] : null;
    const openMore = !!body.querySelector(".oho-alert details[open]");
    want = null;
    renderTabs(); renderMsg();
    const x = selected && items.find((i) => i.id === selected);
    body.setAttribute("aria-busy", String(busy || (!loaded && !error)));
    body.replaceChildren(...(x ? detail(x) : list()));
    if (openMore) body.querySelector(".oho-alert details")?.setAttribute("open", "");
    if (!key) return;
    const find = (k) => body.querySelector(`[data-k="${k}"]`);
    let el = find(key);
    if (asked && (!el || el.disabled)) el = find("title");
    if (!el || el.disabled) return;
    el.focus({ preventScroll: true });
    if (caret && el.tagName === "TEXTAREA") el.setSelectionRange(...caret);
  }

  const onChange = () => { if (!disposed) load(); };
  window.addEventListener("openclaw-handoffs:changed", onChange);
  const timer = setInterval(() => { if (!disposed && !document.hidden && !typing()) load(); }, REFRESH_MS);
  render(); load();
  return {
    update(next) {
      const prev = sessionKey();
      props = next.props || {};
      if (sessionKey() !== prev) { selected = null; items = []; counts = null; loaded = false; load(); }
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
    btn.title = t ? chipTitle(rows) : NONE_WAITING;
    btn.setAttribute("aria-label", chipLabel(rows));
    // Nothing pending: a calm zero chip, so the header layout stays put (same as the other chips).
    btn.replaceChildren(chipIcon(), h("span", { class: "v", style: t ? "--c:var(--oho-warn)" : null }, t || "0 hand-offs"));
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
