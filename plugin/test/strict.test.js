// Unknown fields and empty hand-offs are refused; several commands become separate copy boxes.
import { test, expect } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, checkCreateArgs as prepareCreate } from "../src/store.js";
import { splitCommands, captionOf } from "../src/commands.js";
import { fmt } from "../src/format.js";

const fresh = () => openStore(":memory:");

test("unknown field is refused and nothing is saved", () => {
  const s = fresh();
  expect(() => s.create({ title: "Run the fix", instructions: "ssh in and run x" })).toThrow(/Unknown field: instructions\. Nothing was saved/);
  expect(() => s.create({ title: "Run", command: "ls", foo: 1, bar: 2 })).toThrow(/Unknown fields: foo, bar/);
  expect(s.counts().pending).toBe(0);
});

test("neither command nor steps is refused", () => {
  const s = fresh();
  expect(() => s.create({ title: "Do the thing" })).toThrow(/needs a command .* or `steps`/);
  expect(() => s.create({ title: "Do the thing", command: "   ", steps: "" })).toThrow(/needs a command/);
  expect(() => s.create({ title: "Do the thing", commands: ["", " "] })).toThrow(/needs a command/);
  expect(s.counts().pending).toBe(0);
});

test("bad types and both command forms are refused", () => {
  const s = fresh();
  expect(() => s.create({ title: "x", commands: "ls" })).toThrow(/list of strings/);
  expect(() => s.create({ title: "x", command: ["ls"] })).toThrow(/must be a string/);
  expect(() => s.create({ title: "x", command: "ls", commands: ["pwd"] })).toThrow(/not both/);
  expect(() => s.create({ title: "x", commands: Array.from({ length: 21 }, (_, i) => `echo ${i}`) })).toThrow(/At most 20/);
  expect(s.counts().pending).toBe(0);
});

test("tool argument check refuses the same things before execution", () => {
  expect(() => prepareCreate({ title: "x", instructions: "y" })).toThrow(/Unknown field/);
  expect(() => prepareCreate({ title: "x" })).toThrow(/needs a command/);
  expect(() => prepareCreate({ title: " ", steps: "1. a" })).toThrow(/title/);
  const ok = { title: "x", commands: ["a", "b"] };
  expect(prepareCreate(ok)).toBe(ok);
});

test("commands list: one entry per box, kind command, joined text kept for messages", () => {
  const s = fresh();
  const h = s.create({ title: "Three", commands: ["sudo systemctl stop x", "# then start it\nsudo systemctl start x", "systemctl status x"] });
  expect(h.commands.length).toBe(3);
  expect(h.kind).toBe("command");
  expect(h.command).toContain("sudo systemctl stop x\n# then start it");
  expect(s.get(h.id).commands).toEqual(h.commands);
  expect(fmt(h)).toContain("commands (3, one copy box each)");
});

test("one multi-line command is split into separate commands", () => {
  const s = fresh();
  const h = s.create({ title: "Two", command: "cd /tmp\nls -la\n" });
  expect(h.commands).toEqual(["cd /tmp", "ls -la"]);
});

test("splitCommands keeps continuations, quotes, pipes and heredocs together", () => {
  expect(splitCommands("a \\\n  --flag\nb")).toEqual(["a \\\n  --flag", "b"]);
  expect(splitCommands("echo 'one\ntwo'\nnext")).toEqual(["echo 'one\ntwo'", "next"]);
  expect(splitCommands("cat x |\n  grep y\nz")).toEqual(["cat x |\n  grep y", "z"]);
  expect(splitCommands("make &&\nmake install")).toEqual(["make &&\nmake install"]);
  expect(splitCommands("cat > f <<'EOF'\nline\nEOF\nls")).toEqual(["cat > f <<'EOF'\nline\nEOF\nls"]);
  expect(splitCommands("# stop it\nsudo stop x\n\n# start\nsudo start x")).toEqual(["# stop it\nsudo stop x", "# start\nsudo start x"]);
  expect(splitCommands("echo \"a # b\"\nls # list")).toEqual(["echo \"a # b\"", "ls # list"]);
  expect(splitCommands("")).toEqual([]);
  expect(captionOf("# stop it\nsudo stop x")).toEqual({ caption: "stop it", body: "sudo stop x" });
  expect(captionOf("# only a comment")).toEqual({ caption: "", body: "# only a comment" });
});

test("rows from an older file (no commands column) still open and split", () => {
  const dir = mkdtempSync(join(tmpdir(), "handoffs-"));
  const file = join(dir, "old.db");
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE handoffs (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'task', title TEXT NOT NULL,
    command TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
    blocking INTEGER NOT NULL DEFAULT 1, issue TEXT NOT NULL DEFAULT '', links TEXT NOT NULL DEFAULT '[]', session_key TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending', response TEXT, responded_by TEXT, responded_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    delivered_at TEXT, delivery_error TEXT, priority TEXT NOT NULL DEFAULT '')`);
  old.prepare("INSERT INTO handoffs (kind, title, command, created_at, updated_at) VALUES ('command', 'Old', ?, 'x', 'x')").run("ls\npwd");
  old.close();
  const s = openStore(file);
  expect(s.get("H-1").commands).toEqual(["ls", "pwd"]);
  s.close();
});
