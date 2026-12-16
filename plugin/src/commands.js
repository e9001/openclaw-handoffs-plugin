// Split pasted shell text into separate commands, one copy box each (several lines pasted at once over SSH
// don't reliably run one after another). Pure; shared by the store (create + legacy rows) and tests.
//
// A line continues the previous command when that ended inside a quote, with a trailing backslash, or with a pipe /
// && / ||. Text with a heredoc stays one command (its body lines aren't commands). Blank lines separate nothing on
// their own; leading "# ..." comment lines stay attached to the command below them (the panel shows them as a caption).
export function splitCommands(text) {
  const src = String(text ?? "").replace(/\r\n?/g, "\n").trim();
  if (!src) return [];
  if (/<<-?\s*['"]?[A-Za-z_]\w*['"]?/.test(src)) return [src];
  const out = [];
  let cur = [], comments = [], quote = "";
  const flush = () => { if (cur.length) out.push([...comments, ...cur].join("\n")); cur = []; comments = []; };
  for (const line of src.split("\n")) {
    if (!quote && !cur.length) {
      if (!line.trim()) continue;
      if (/^\s*#/.test(line)) { comments.push(line.trimEnd()); continue; }
    }
    cur.push(line.trimEnd());
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) { if (c === quote) quote = ""; else if (c === "\\" && quote === '"') i++; }
      else if (c === "\\") i++;
      else if (c === "'" || c === '"') quote = c;
      else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) break; // trailing comment
    }
    if (quote) continue;
    if (/(\\|\||&&)\s*$/.test(line)) continue;
    flush();
  }
  if (cur.length) flush();
  if (comments.length) out.push(comments.join("\n")); // only comments left: keep them rather than lose text
  return out;
}

// Leading "# ..." lines of one command: caption text and the part to copy.
export function captionOf(cmd) {
  const lines = String(cmd ?? "").split("\n");
  const cap = [];
  while (lines.length > 1 && /^\s*#/.test(lines[0])) cap.push(lines.shift().replace(/^\s*#+\s?/, ""));
  return { caption: cap.join(" ").trim(), body: lines.join("\n") };
}
