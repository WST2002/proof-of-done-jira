import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyCommand } from "../src/lib/apply.js";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });

test("the restore command applies even when the copied text lost its last newline", () => {
  const dir = mkdtempSync(join(tmpdir(), "pod-apply-"));
  git(dir, "init", "-q");
  writeFileSync(join(dir, "t.test.js"), 'test("x", () => {\n  assert.ok(total());\n});\n');
  const patch = '--- a/t.test.js\n+++ b/t.test.js\n@@ -1,3 +1,3 @@\n test("x", () => {\n-  assert.ok(total());\n+  assert.equal(total(), 90);\n });\n';
  const copied = applyCommand(patch).replace(/\n+$/, "");
  execFileSync("bash", ["-c", copied], { cwd: dir });
  assert.match(readFileSync(join(dir, "t.test.js"), "utf8"), /assert\.equal\(total\(\), 90\)/);
});

test("the command keeps $ and backticks in the patch as they are", () => {
  const cmd = applyCommand("+ const s = `${a}` + $b;\n");
  assert.ok(cmd.includes("+ const s = `${a}` + $b;\nPROOF_OF_DONE_PATCH"));
  assert.ok(cmd.startsWith("git apply --ignore-whitespace <<'PROOF_OF_DONE_PATCH'\n"));
});

test("a file with Windows line endings is restored too: the copied text never carries carriage returns", () => {
  const dir = mkdtempSync(join(tmpdir(), "pod-crlf-"));
  git(dir, "init", "-q");
  git(dir, "config", "core.autocrlf", "false");
  writeFileSync(join(dir, "t.test.js"), 'test("x", () => {\r\n  assert.ok(total());\r\n});\r\n');
  const cmd = applyCommand('--- a/t.test.js\n+++ b/t.test.js\n@@ -1,3 +1,3 @@\n test("x", () => {\r\n-  assert.ok(total());\r\n+  assert.equal(total(), 90);\r\n });\r\n');
  assert.ok(!cmd.includes("\r"));
  execFileSync("bash", ["-c", cmd], { cwd: dir });
  assert.match(readFileSync(join(dir, "t.test.js"), "utf8"), /assert\.equal\(total\(\), 90\)/);
});
