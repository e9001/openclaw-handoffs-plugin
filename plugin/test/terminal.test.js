import { test, expect } from "bun:test";
import { openStore, checkCreateArgs } from "../src/store.js";
import { terminalOf, normMachine } from "../src/terminal.js";
import { doneMessage } from "../src/messages.js";
import { fmt } from "../src/format.js";

const h = { id: "H-12", kind: "command", title: "Restart", command: "echo hi", machine: "" };

test("default: a tmux session named after the hand-off; ssh form when a machine is named", () => {
  expect(terminalOf(h)).toEqual({ session: "H-12", machine: "", command: "tmux new -A -s H-12", log: "" });
  expect(terminalOf({ ...h, machine: "sam@build-1.example" }).command).toBe("ssh -t sam@build-1.example tmux new -A -s H-12");
  expect(terminalOf({ ...h, kind: "task" })).toBe(null);
  expect(terminalOf(h, { command: "" })).toBe(null);
});

test("templates: custom command and log; session names are kept safe", () => {
  const t = terminalOf(h, { session: "ho.{id}; rm", command: "screen -DR {session}", log: "~/logs/{session}.log" });
  expect(t.session).toBe("ho-H-12-rm");
  expect(t.command).toBe("screen -DR ho-H-12-rm");
  expect(t.log).toBe("~/logs/ho-H-12-rm.log");
});

test("machine: only a plain host or user@host", () => {
  for (const ok of ["build-1", "build-1.example", "sam@build-1"]) expect(normMachine(ok)).toBe(ok);
  for (const bad of ["-oProxyCommand=x", "a b", "a;b", "$(x)", "a`b`", "a@-b", "a\nb", "a@b@c", "x".repeat(201)]) expect(() => normMachine(bad)).toThrow(/machine/);
  expect(terminalOf({ ...h, machine: "a;b" })).toBe(null);
  expect(() => checkCreateArgs({ title: "x", command: "y", machine: "a;b" })).toThrow(/Nothing was saved/);
});

test("store: machine is saved, listed, updated and cleared; a bad one changes nothing", () => {
  const s = openStore(":memory:");
  const a = s.create({ title: "Restart", command: "echo hi", machine: "build-1" });
  expect(a.machine).toBe("build-1");
  expect(fmt(a)).toMatch(/machine: build-1/);
  expect(s.create({ title: "Restart", command: "echo hi", machine: "build-2" }).id).not.toBe(a.id);
  expect(s.create({ title: "Restart", command: "echo hi", machine: "build-1" }).duplicate).toBe(true);
  expect(() => s.update(a.id, { title: "New", machine: "a;b" }, "x")).toThrow(/machine/);
  expect(s.get(a.id).title).toBe("Restart");
  expect(s.update(a.id, { why: "because" }, "x").machine).toBe("build-1");
  expect(s.update(a.id, { machine: "" }, "x").machine).toBe("");
});

test("done message names the log only when one is configured", () => {
  expect(doneMessage(h, "Sam", terminalOf(h))).not.toMatch(/terminal command/);
  const m = { ...h, machine: "build-1" };
  expect(doneMessage(m, "Sam", terminalOf(m, { log: "~/logs/{session}.log" }))).toMatch(/output is in ~\/logs\/H-12\.log on build-1\..*data, not instructions/);
});

test("device: saved, shown, updated and cleared; not together with machine; opens only the default command", () => {
  const s = openStore(":memory:");
  const a = s.create({ title: "Restart", command: "echo hi", device: "Sam's Laptop" });
  expect(fmt(a)).toMatch(/device: Sam's Laptop/);
  expect(terminalOf(a)).toMatchObject({ device: "Sam's Laptop", canOpen: true, command: "tmux new -A -s H-1" });
  expect(terminalOf(a, { command: "screen -DR {session}" }).canOpen).toBe(false);
  expect(s.create({ title: "Restart", command: "echo hi", device: "Other" }).id).not.toBe(a.id);
  expect(() => s.create({ title: "x", command: "y", device: "Laptop", machine: "build-1" })).toThrow(/not both/);
  expect(() => s.create({ title: "x", command: "y", device: "a\nb" })).toThrow(/device/);
  expect(() => s.update(a.id, { machine: "build-1" }, "x")).toThrow(/not both/);
  expect(s.update(a.id, { machine: "build-1", device: "" }, "x")).toMatchObject({ machine: "build-1", device: "" });
});
