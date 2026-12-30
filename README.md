# deadflag

[繁體中文](README.zh-TW.md)

Dead link checkers find links that stopped working. deadflag finds `codex` and `claude` commands that stopped working.

Codex and Claude Code each ship several releases a week, and some of them drop flags or whole commands. The scripts, CI jobs, MCP configs and wrappers that still use them fail at run time. deadflag reads your repository and lists the calls the current CLI no longer accepts, with the version that dropped them.

```console
$ npx github:mingwei0510/deadflag
.mcp.json:5:16
  `codex mcp-server` was removed in 0.154.0 (2026-09-09). Codex now takes the word as a prompt and fails with `stdin is not a terminal`.

scripts/review.sh:12:12
  `codex exec` stopped accepting `--full-auto` in 0.147.0 (2026-08-07). Use `--sandbox workspace-write`.

2 problems in 2 files. Checked 214 files against codex 0.180.0 and claude 2.1.358.
```

It needs Node.js 20 or newer and nothing else. You do not need Codex or Claude Code installed. It makes no network requests and never runs your code.

## In CI

```yaml
- uses: actions/checkout@v7
- uses: mingwei0510/deadflag@v0
```

`v0` moves every day, after new releases are added. A fixed tag such as `v0.1.0` only knows the releases of its own date.

Findings appear as annotations on the pull request, and the job fails when there are any.

## Options

```text
deadflag [options] [path ...]

  --codex <version>    check against this Codex version (default: newest known)
  --claude <version>   check against this Claude Code version (default: newest known)
  --json               print the findings as JSON
```

Use `--codex` or `--claude` when you pin a version. deadflag then also reports flags that your version does not have yet.

Exit code 0 means nothing was found, 1 means something was, 2 means wrong usage. To keep a call, put a `deadflag-ignore` comment at the end of its line or on a line of its own above the command. Changelogs, release notes, lock files and lines longer than 20,000 characters are skipped, and so are comments that already say the flag was removed or is rejected.

## What it understands

| Written as | Example |
| --- | --- |
| Shell command, also inside a string | `codex exec --full-auto "fix it"` |
| Code in Markdown | `` Run `codex exec --full-auto` `` |
| List of arguments | `spawn("codex", ["exec", "--full-auto"])` |
| Builder | `Command::new("codex").arg("exec").arg("--full-auto")` |
| MCP server config | `{"command": "codex", "args": ["mcp-server"]}` |
| Flag kept in a variable | `AUTO_FLAG="--full-auto"` |
| Flag in the wrong place | `codex exec resume --sandbox read-only` |

A flag that stands alone, as in `AUTO_FLAG`, is only reported in a file that also mentions `codex`.

## What it misses

- Commands glued together from strings in different statements.
- Flags it has never seen in any release, such as typos. They are not reported.
- Keys and values passed with `-c key=value`.
- Codex before May 2025 and Claude Code before 2.0.0.

## Where the data comes from

`data/codex.json` and `data/claude.json` record from which release to which release each flag works, for every command. [`scripts/probe.mjs`](scripts/probe.mjs) builds them on GitHub Actions. It installs each published release on a clean machine, reads every `--help` page, and asks the program itself about flags that are missing there, because some work without being listed. A scheduled job adds new releases every day.

You can check a Codex flag yourself. This makes no model request:

```console
$ codex exec --full-auto --help
error: unexpected argument '--full-auto' found
```

Claude Code ignores unknown flags when `--help` is present, so that check says nothing there.

## Tested on projects that broke

`node scripts/realworld.mjs` downloads these projects as they were before their fix and checks that the broken lines are found.

| Report | Found |
| --- | --- |
| [osanoai/multicli#167](https://github.com/osanoai/multicli/issues/167) | yes |
| [PolyArch/humanize#237](https://github.com/PolyArch/humanize/issues/237) | yes |
| [x-cmd/x-cmd#476](https://github.com/x-cmd/x-cmd/issues/476) | yes |
| [leprachuan/Wee-Orchestrator#513](https://github.com/leprachuan/Wee-Orchestrator/issues/513) | yes |
| [tonydzi/secondop-panel#10](https://github.com/tonydzi/secondop-panel/issues/10) | yes |
| [fotoetienne/gru#939](https://github.com/fotoetienne/gru/issues/939) | yes |
| [motioneso/moss#2698](https://github.com/motioneso/moss/issues/2698) | no, the command is built across several statements |

It was also run on 1,279 files found through GitHub code search on 2026-12-30, and reported 245 problems in 162 of them. Of 60 findings picked at random, 44 were calls, defaults or documentation that no longer work. The other 16 only mention a dead flag, mostly in tests and in lists of flag names. Mark those with `deadflag-ignore`.

## Related tools

- [skillrot](https://github.com/mishanefedov/skillrot) checks the commands in agent skills (`SKILL.md` and `.sh`) against any CLI you have installed. deadflag covers two CLIs, reads code and config as well, and needs neither installed.
- [clidrift](https://github.com/jovial-liu/clidrift) helps CLI authors spot breaking changes in their own releases.

## Contributing

A wrong or missing finding is the most useful report. Please [open an issue](https://github.com/mingwei0510/deadflag/issues/new/choose) with the line and the version you use. To work on the code, run `node --test`. There is nothing to install.

deadflag is not affiliated with OpenAI or Anthropic. MIT license.
