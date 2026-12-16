// Finalize guard: a final answer that asks the operator to do something themselves ("please run", "you'll need to",
// "on the Settings page", "reply go") but names no H-<n> gets one revision pass asking the agent to record it
// with handoff_create. Without it a session can wait on a reply and get snoozed, so the ask is never seen.
// Pure functions here; hook wiring in index.js.

// Phrases that hand work to the operator. Kept narrow: a false hit costs one extra model pass.
const ASKS = [
  /\b(?:please|can you|could you|you(?:'ll| will)? need to|you have to|you must|ask(?:ing)? you to|i(?:'ll| will)? need you to)\s+(?:run|delete|remove|enable|disable|approve|add|grant|click|open|sign in|log in|install|paste|create|set|rotate|invite|change|update|restart)\b/i,
  /\breply\s+["“']?(?:go|yes|ok)["”']?\b/i,
  /\bonly you can\b/i,
  /\b(?:on|from) the (?:Automations|Settings|MCP|Plugins|Approvals) page\b/i,
  /\bneeds? (?:your|an admin's|admin|org[- ]admin) (?:hands|action|access|rights|sign[- ]in)\b/i,
  /\brun (?:this|it|that) yourself\b/i,
];
const RECORDED = /\bH-\d+\b/;

/** The first phrase in `text` that hands an action to the operator, or "". */
export function handoffAsk(text) {
  const s = String(text ?? "");
  if (!s.trim() || RECORDED.test(s)) return "";
  for (const re of ASKS) { const m = re.exec(s); if (m) return m[0]; }
  return "";
}

// Sessions without the tool or with their own output format.
const SKIP_SESSION = /:(subagent|cron|hook|heartbeat):|github-publication/i;

export function finalizeHandoff(event = {}, ctx = {}, { who = "the operator" } = {}) {
  if (event.stopHookActive) return null;
  const key = String(event.sessionKey || ctx.sessionKey || "");
  if (!key || SKIP_SESSION.test(key)) return null;
  const phrase = handoffAsk(event.lastAssistantMessage);
  if (!phrase) return null;
  const instruction =
    `Your answer asks ${who} to act themselves ("${phrase}") without recording it, so it can be lost if this session is snoozed. ` +
    `If it is something only a human can do (run a command, an admin step, a sign-in, a UI action): record it with handoff_create ` +
    `(exact command or numbered steps, where, why, issue) and refer to it as H-<n>. ` +
    `Before that, check whether you can do it yourself; if you can, do it instead. ` +
    `Keep the rest of the answer. If the tool is not available, or nothing actually needs a human, keep the answer exactly as it is.`;
  return { action: "revise", reason: `asks ${who} to act ("${phrase}") without a hand-off`, retry: { instruction, idempotencyKey: "openclaw-handoffs:unrecorded-ask", maxAttempts: 1 } };
}
