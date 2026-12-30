import assert from "node:assert/strict";
import { test } from "node:test";
import { scanText } from "../scan.mjs";

const flag = (extra = {}) => ({ from: "1.0.0", ...extra });
const sandbox = flag({ short: "-s", value: "required" });
const codex = {
  name: "codex", target: "2.0.0", oldest: "1.0.0", dates: { "1.5.0": "2026-01-02", "1.8.0": "2026-02-03" },
  anywhere: ["--full-auto"], bare: ["exec"], trailing: ["mcp"], fix: { "exec --full-auto": "Use `--sandbox workspace-write`." },
  commands: {
    "": {
      from: "1.0.0", probed: true, aliases: { e: "exec" },
      flags: { "--ask-for-approval": flag({ short: "-a", value: "required" }), "--sandbox": sandbox, "--full-auto": flag({ gone: "1.2.0" }), "--quiet": flag({ short: "-q", gone: "1.2.0" }) },
    },
    exec: {
      from: "1.0.0", probed: true,
      flags: { "--json": flag(), "--model": flag({ short: "-m", value: "required" }), "--sandbox": sandbox, "--full-auto": flag({ gone: "1.5.0" }), "--new": flag({ from: "1.9.0" }) },
    },
    "exec resume": { from: "1.0.0", probed: true, flags: { "--json": flag(), "--last": flag() } },
    mcp: { from: "1.0.0", probed: true, flags: {} },
    "mcp-server": { from: "1.0.0", gone: "1.8.0", flags: { "--full-auto": flag() } },
  },
};
const claude = {
  name: "claude", target: "2.0.0", oldest: "1.0.0", dates: {}, anywhere: [], bare: [], trailing: [], fix: {},
  commands: { "": { from: "1.0.0", probed: true, flags: { "--print": flag({ short: "-p" }), "--old": flag({ gone: "1.1.0" }) } } },
};

const scan = (text, file = "run.sh", tools = [codex, claude]) =>
  scanText(text, file, tools).map((f) => [`${f.line}:${f.column}`, f.command, f.flag].filter(Boolean).join(" "));

const reported = {
  "shell command": ['codex exec --full-auto "fix it"', "run.sh", ["1:12 codex exec --full-auto"]],
  "flag with a value": ["codex exec --full-auto=false -", "run.sh", ["1:12 codex exec --full-auto"]],
  "after a value and a line break": ["codex exec -m gpt \\\n  --full-auto -", "run.sh", ["2:3 codex exec --full-auto"]],
  "after a quoted prompt": ['codex exec "add --json output" --full-auto', "run.sh", ["1:32 codex exec --full-auto"]],
  "top-level flag before the command": ["codex --full-auto exec hi", "run.sh", ["1:7 codex --full-auto"]],
  "npx package name": ["npx -y @openai/codex@latest exec --full-auto hi", "run.sh", ["1:34 codex exec --full-auto"]],
  "path to the binary": ["./node_modules/.bin/codex exec --full-auto hi", "run.sh", ["1:32 codex exec --full-auto"]],
  "command inside a string": ["run('cd x && codex exec --full-auto hi')", "a.js", ["1:25 codex exec --full-auto"]],
  "escaped quotes inside a string": ['"x": "codex exec \\"a --json b\\" --full-auto"', "a.json", ["1:33 codex exec --full-auto"]],
  "Markdown code": ["Run `codex exec --full-auto x`.\n```sh\ncodex mcp-server\n```", "a.md", ["1:17 codex exec --full-auto", "3:7 codex mcp-server"]],
  "prompt that talks about removing": ['codex exec --full-auto "remove the legacy code"', "run.sh", ["1:12 codex exec --full-auto"]],
  "quoted command name": ["codex '-s' 'read-only' 'exec' '--full-auto' hi", "run.sh", ["1:32 codex exec --full-auto"]],
  "after a prompt of several lines in a workflow": ["run: |\n  codex exec \"a\n  b\" --full-auto", "ci.yml", ["3:6 codex exec --full-auto"]],
  "flag glued to a template": ["`codex exec --full-auto${model ? x : y} -`", "a.js", ["1:13 codex exec --full-auto"]],
  "single-quoted command that ends in the flag": ["execSync('codex exec --full-auto')", "a.js", ["1:22 codex exec --full-auto"]],
  "single-quoted command in a script": ["alias cx='codex mcp-server'", "run.sh", ["1:17 codex mcp-server"]],
  "folder called legacy": ["cd legacy && codex exec --full-auto - < remove-dead-code.md", "run.sh", ["1:25 codex exec --full-auto"]],
  "prompt of several lines that says remove": ['codex exec --full-auto "remove the\nold code"', "run.sh", ["1:12 codex exec --full-auto"]],
  "after a runner": ["FOO=1 sudo timeout 60 npx -y codex exec --full-auto x", "run.sh", ["1:41 codex exec --full-auto"]],
  "after two dashes": ["claude mcp add codex -- codex mcp-server", "run.sh", ["1:31 codex mcp-server"]],
  "unusual spaces": ["codex exec\u3000hi\u00a0--full-auto", "run.sh", ["1:15 codex exec --full-auto"]],
  "CRLF and tabs": ["x\r\n\tcodex exec --full-auto\r\n", "run.sh", ["2:13 codex exec --full-auto"]],
  "line after an ignored one": ["codex exec --full-auto a # deadflag-ignore\ncodex exec --full-auto b", "run.sh", ["2:12 codex exec --full-auto"]],
  "alias": ["codex e --full-auto hi", "run.sh", ["1:9 codex exec --full-auto"]],
  "JSON list (secondop-panel)": ['{"cmd": ["codex", "exec", "--json", "--full-auto=false", "-"]}', "p.json", ["1:38 codex exec --full-auto"]],
  "JSON server config": ['{"command": "codex",\n "args": ["mcp-server"]}', ".mcp.json", ["2:12 codex mcp-server"]],
  "TOML server config": ['command = "codex"\nargs = ["mcp-server"]', "a.toml", ["2:10 codex mcp-server"]],
  "Python list": ['subprocess.run(["codex", "exec",\n  "--full-auto", prompt])', "a.py", ["2:4 codex exec --full-auto"]],
  "spawn with a list": ['spawn("codex", ["exec", "--json", "--full-auto", prompt], { cwd })', "a.ts", ["1:36 codex exec --full-auto"]],
  "Rust builder (gru)": ['Command::new(bin); // codex\ncmd.arg("exec")\n  .arg("resume")\n  .arg("--full-auto")', "a.rs", ["4:9 codex exec resume --full-auto"]],
  "Go list": ['exec.Command("codex", []string{"exec", "--full-auto"}...)', "a.go", ["1:41 codex exec --full-auto"]],
  "Python f-string": ["run(f'codex exec --full-auto {prompt}')", "a.py", ["1:18 codex exec --full-auto"]],
  "after Markdown code that opens and closes on one line": ["```codex```\n\n1. ```sh\n   codex exec --full-auto x\n   ```", "a.md", ["4:15 codex exec --full-auto"]],
  "constant (multicli)": ['const CODEX = { FULL_AUTO: "--full-auto", X: 1 }; // codex', "a.ts", ["1:29 codex exec --full-auto"]],
  "shell variable (humanize)": ['CODEX_AUTO_FLAG="--full-auto"\ncodex exec "$CODEX_AUTO_FLAG"', "run.sh", ["1:18 codex exec --full-auto"]],
  "shell list": ["# codex\nargs=(--full-auto hi)", "run.sh", ["2:7 codex exec --full-auto"]],
  "wrapper (x-cmd)": ['x-cmd codex -- "$@" --json --full-auto \\\n  "$content"', "_index", ["1:28 codex exec --full-auto"]],
  "flag that belongs to a parent command": ["codex exec resume --last --sandbox read-only", "run.sh", ["1:26 codex exec resume --sandbox"]],
  "short flag that belongs to a parent command": ["codex exec -a never hi", "run.sh", ["1:12 codex exec -a"]],
  "short name of a dead flag": ["codex -q hi", "run.sh", ["1:7 codex -q"]],
  "claude": ["claude -p --old hi", "run.sh", ["1:11 claude --old"]],
};
for (const [name, [text, file, expected]] of Object.entries(reported)) {
  test(`reports: ${name}`, () => assert.deepEqual(scan(text, file), expected));
}

const quiet = {
  "working command": ['codex -a never -s read-only exec --json -m gpt-5 "do it" && ls --full-autos'],
  "flag of the next command": ["codex exec hi | other --old; claude -p x"],
  "words after --": ["codex exec -- --full-auto2"],
  "flag inside a prompt": ['codex exec "explain --sandbox and --old"'],
  "value that looks like a command": ["codex -s mcp-server exec hi"],
  "Markdown prose": ["Codex removed codex exec --full-auto long ago.", "a.md"],
  "prose in a text file": ["codex is a tool, see --old", "a.txt"],
  "same flag name of another tool": ['run(["claude", "-p", "--sandbox"])', "a.py"],
  "next statement": ['BIN = "codex"\nOTHER = "mcp-server"', "a.py"],
  "other object key": ['{"command": "codex", "name": "mcp-server"}', "a.json"],
  "unknown flag": ["codex exec --never-seen hi"],
  "line that says the flag was removed": ["# codex exec --full-auto was removed in 1.5.0"],
  "error message that says so": ['throw new Error("codex exec --full-auto was removed");', "a.js"],
  "command of another tool on the next line": ["if a: f'codex exec \"{p}\"'\nif b: f'other -o json --quiet x'", "a.py"],
  "table keyed by tool name": ['{"codex": dict(label="Codex", bin="codex", text=["codex", "exec", "--json"]), "x": ["--quiet"]}', "a.py"],
  "word that is also a command": ['git(["mcp-server", "--full-autos"]); // codex', "a.js"],
  "list in a function body": ['const a = { bin: "codex", argv() { return ["--quiet"]; } };', "a.js"],
  "comment that says it fails": ["// `codex exec resume --sandbox x` is refused\nx(); // codex exec rejects --full-auto", "a.ts"],
  "set of flag names": ["const CODEX = new Set(['--json', '--full-auto']);", "a.js"],
  "exec of another program": ["run(['exec', '--prompt-file', p, '--quiet']); // codex", "a.js"],
  "option of a wrapper script": ["# codex wrapper\ncase $1 in\n  --full-auto) auto=1 ;;\nesac\necho '\n  --full-auto  approve all'"],
  "test that the flag is not used": ['codex(); self.assertNotIn("--full-auto", argv)', "a.py"],
  "comparison": ['codex(); if (seen.has("--full-auto") || a === "--full-auto") b();', "a.ts"],
  "sentence that contains a command name": ["- name: Ensure codex mcp-server and plugin are present", "ci.yml"],
  "name as an argument": ["npm install -g @openai/codex --quiet\ndocker run --name codex -s x\ndocker run --name=codex -q\nkubectl logs codex -q"],
  "command that runs another command": ["codex mcp tool -q --full-auto"],
  "ignore comment above a command of several lines": ["# deadflag-ignore\ncodex exec \\\n  --full-auto x"],
  "sentence about the flag": ["codexFlag('x', 'turns off --full-auto'); // --full-auto: codex approves", "a.ts"],
  "comment that quotes the flag": ["/* codex: `--full-auto` turns approvals off */", "a.ts"],
  "shell comment about the flag": ["codex exec hi\n# note: --full-auto means sandboxed"],
  "Markdown stored as data": ['{"codex": "we ran `codex exec --full-auto x` today"}', "a.json"],
  "ignore comment": ["codex exec --full-auto hi # deadflag-ignore\n# deadflag-ignore: old CLI\ncodex exec --full-auto hi"],
};
for (const [name, [text, file]] of Object.entries(quiet)) {
  test(`stays quiet: ${name}`, () => assert.deepEqual(scan(text, file), []));
}

test("an older target accepts old flags and rejects new ones", () => {
  const old = [{ ...codex, target: "1.4.0" }];
  assert.deepEqual(scan("codex exec --full-auto --new hi", "run.sh", old), ["1:24 codex exec --new"]);
});

test("messages name the version, the date and the replacement", () => {
  const [gone] = scanText("codex exec --full-auto x", "a.sh", [codex]);
  assert.equal(gone.message, "`codex exec` stopped accepting `--full-auto` in 1.5.0 (2026-01-02). Use `--sandbox workspace-write`.");
  const [moved] = scanText("codex exec resume --sandbox x", "a.sh", [codex]);
  assert.equal(moved.message, "`codex exec resume` does not accept `--sandbox`. Put it before `resume`.");
});

test("long and hostile files finish quickly", () => {
  const started = Date.now();
  scan('x("codex exec hi");'.repeat(60_000), "a.js");
  scan("codex exec --full-auto hi\n".repeat(20_000), "a.sh");
  scan(`["codex",${'"--full-auto",\n'.repeat(60_000)}]`, "a.json");
  scan(Array.from({ length: 1500 }, (_, i) => "`".repeat(i % 900)).join(" codex\n"), "a.md");
  assert.ok(Date.now() - started < 15_000, `${Date.now() - started} ms`);
});
