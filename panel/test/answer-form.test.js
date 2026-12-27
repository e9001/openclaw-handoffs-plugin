import { test, expect } from "bun:test";
import { homedir } from "node:os";
import { answerForm, recordingPath } from "../src/view.js";
import { deviceLogDir } from "../src/open-terminal.js";

test("Mark done is open unless another allowed form is picked", () => {
  const x = { sessionKey: "agent:a:main" };
  expect(answerForm("", x)).toBe("done");
  expect(answerForm("sendBack", x)).toBe("sendBack");
  expect(answerForm("reassess", x)).toBe("reassess");
  expect(answerForm("reassess", {})).toBe("done"); // nobody to re-check it
});

test("only Comment and Withdraw while reassessing", () => {
  const x = { sessionKey: "agent:a:main", reassessing: true };
  expect(["", "done", "sendBack", "reassess"].map((f) => answerForm(f, x))).toEqual(["", "", "", ""]);
  expect(answerForm("comment", x)).toBe("comment");
  expect(answerForm("withdraw", x)).toBe("withdraw");
});

test("the shown recording path is the one the device writes", () => {
  expect(recordingPath({ canOpen: true, session: "H-1" }).replace("~", homedir())).toBe(deviceLogDir() + "/H-1.log");
  expect(recordingPath({ canOpen: false, session: "H-1" })).toBe("");
  expect(recordingPath(null)).toBe("");
});
