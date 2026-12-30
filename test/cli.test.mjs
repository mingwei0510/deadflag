import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const run = (args, env = {}) => {
  const clean = { ...process.env, ...env };
  if (!env.GITHUB_ACTIONS) delete clean.GITHUB_ACTIONS;
  return spawnSync(process.execPath, ["cli.mjs", ...args], { cwd: ROOT, env: clean, encoding: "utf8" });
};

test("reports a dead flag and exits with 1", () => {
  const { status, stdout } = run(["test/fixtures"]);
  assert.equal(status, 1);
  assert.match(stdout, /^test\/fixtures\/dead\.sh:2:12\n {2}`codex exec` stopped accepting `--full-auto` in 0\.147\.0 \(\d{4}-\d\d-\d\d\)\./);
  assert.match(stdout, /1 problem in 1 file\. Checked 1 file against codex \d+\.\d+\.\d+ and claude \d+\.\d+\.\d+\.\n$/);
  assert.doesNotMatch(stdout, /::error/);
});

test("prints annotations on GitHub Actions", () => {
  const { stdout } = run(["test/fixtures/dead.sh"], { GITHUB_ACTIONS: "true" });
  assert.match(stdout, /^::error file=test\/fixtures\/dead\.sh,line=2,col=12,title=deadflag::`codex exec` stopped/m);
});

test("prints JSON", () => {
  const { status, stdout } = run(["--json", "test/fixtures/dead.sh"]);
  const { files, findings, targets } = JSON.parse(stdout);
  assert.deepEqual([status, files, findings.length, Object.keys(targets)], [1, 1, 1, ["codex", "claude"]]);
  const { file, line, column, tool, command, flag, kind } = findings[0];
  assert.deepEqual([file, line, column, tool, command, flag, kind], ["test/fixtures/dead.sh", 2, 12, "codex", "codex exec", "--full-auto", "gone"]);
});

test("a version that still had the flag passes", () => {
  const { status, stdout } = run(["--codex", "0.146.0", "test/fixtures"]);
  assert.equal(status, 0);
  assert.match(stdout, /^No dead flags\. Checked 1 file against codex 0\.146\.0/);
});

test("wrong usage exits with 2 and says why", () => {
  for (const [args, message] of [
    [["--codex", "latest"], /--codex needs a version such as/],
    [["--claude", "1.0.0"], /--claude 1\.0\.0 is older than 2\.0\.0/],
    [["--nope"], /Unknown option '--nope'/],
    [["does-not-exist"], /no such file or directory/],
  ]) {
    const { status, stderr } = run(args);
    assert.equal(status, 2, args.join(" "));
    assert.match(stderr, message);
  }
});

test("outside git: reads release.yml, skips release notes and links", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "deadflag 測試 "));
  try {
    mkdirSync(path.join(dir, "sub"));
    for (const name of ["release.yml", "release.sh", "RELEASES.md", "CHANGELOG", "history.md"]) writeFileSync(path.join(dir, "sub", name), "codex exec --full-auto x\n");
    symlinkSync(dir, path.join(dir, "sub", "loop"), "junction");
    const { findings, files } = JSON.parse(run(["--json", dir]).stdout);
    assert.deepEqual([files, findings.map((f) => path.posix.basename(f.file)).sort()], [2, ["release.sh", "release.yml"]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a version newer than the data is not claimed as checked", () => {
  const { stderr, stdout } = run(["--codex", "999.0.0", "test/fixtures"]);
  assert.match(stderr, /codex 999\.0\.0 is newer than this copy of deadflag knows\. Checking against \d/);
  assert.doesNotMatch(stdout, /999/);
});
