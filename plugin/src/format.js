// Tool output for handoff_list. Keeps the full command(s) and steps: they are what the operator has to act on.
const indent = (s) => s.split("\n").map((l) => `    ${l}`).join("\n");
const cmds = (h) => {
  const list = h.commands?.length ? h.commands : h.command ? [h.command] : [];
  if (!list.length) return "";
  if (list.length === 1) return `\n  command:\n${indent(list[0])}`;
  return `\n  commands (${list.length}, one copy box each):\n${list.map((c, i) => indent(`${i + 1}. ${c}`)).join("\n")}`;
};
const chainText = (h) => {
  const c = (h.chain || []).filter((e) => e.kind === "comment");
  return c.length ? `\n  comments (${c.length}, oldest first):\n${c.map((e) => indent(`${e.at} ${e.by}: ${e.text}`)).join("\n")}` : "";
};
export const fmt = (h) => `${h.id} [${h.state}${h.kind === "command" ? ", command" : ""}${h.blocking ? "" : ", not blocking"}${h.priority ? `, ${h.priority}` : ""}] ${h.title}` +
  cmds(h) +
  `${h.machine ? `\n  machine: ${h.machine}` : ""}` +
  `${h.device ? `\n  device: ${h.device}` : ""}` +
  `${h.steps ? `\n  steps:\n${indent(h.steps)}` : ""}` +
  chainText(h) +
  `${h.response ? `\n  ${h.state === "sent_back" ? "comment" : "note"}: ${h.response} (by ${h.respondedBy})` : ""}`;
