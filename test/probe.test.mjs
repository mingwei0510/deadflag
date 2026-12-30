import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHelp } from "../scripts/probe.mjs";

test("reads clap help", () => {
  const help = parseHelp(`Run Codex non-interactively

Usage: codex exec [OPTIONS] [PROMPT]
       codex exec [OPTIONS] <COMMAND> [ARGS]

Commands:
  resume  Resume a previous session
  review  Run a code review [aliases: r]
  help    Print this message

Options:
  -m, --model <MODEL>
          Model the agent should use, see --oss

  -i, --image <FILE>...
          Images

      --json
          Print events
`);
  assert.equal(help.usage, "exec");
  assert.deepEqual(help.subs, { resume: [], review: ["r"] });
  assert.deepEqual(help.flags, { "--model": { short: "-m", value: "required" }, "--image": { short: "-i", value: "required" }, "--json": {} });
});

test("reads Commander help", () => {
  const help = parseHelp(`Usage: claude [options] [command] [prompt]

Options:
  --allowedTools, --allowed-tools <tools...>  Tools to allow
  -d, --debug [filter]                        Debug mode, for example
                                              --debug=hooks
  -p, --print                                 Print and exit

Commands:
  mcp                                         Manage servers
  update|upgrade                              Check for updates
`);
  assert.equal(help.usage, "");
  assert.deepEqual(help.subs, { mcp: [], update: ["upgrade"] });
  assert.deepEqual(help.flags, {
    "--allowedTools": { value: "required" }, "--allowed-tools": { value: "required" },
    "--debug": { short: "-d", value: "optional" }, "--print": { short: "-p" },
  });
});
