// The recorded history has to agree with what the vendors announced in their release notes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compareVersions } from "../versions.mjs";

const read = (name) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
const [codex, claude] = [read("codex"), read("claude")];

test("matches announced removals", () => {
  // https://github.com/openai/codex/releases/tag/rust-v0.147.0 and .../rust-v0.154.0
  assert.equal(codex.commands.exec.flags["--full-auto"].gone, "0.147.0");
  assert.equal(codex.commands["mcp-server"].gone, "0.154.0");
  assert.equal(codex.commands["cloud exec"].gone, "0.175.0");
});

test("matches announced additions", () => {
  // https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md
  const added = { "--agent": "2.0.59", "--from-pr": "2.1.27", "--bare": "2.1.81", "--safe-mode": "2.1.169", "--restricted": "2.1.248", "--desktop": "2.1.285" };
  for (const [flag, version] of Object.entries(added)) assert.equal(claude.commands[""].flags[flag].from, version, flag);
});

test("every replacement note belongs to an entry that is gone", () => {
  const notes = read("notes");
  for (const [name, { commands }] of Object.entries({ codex, claude })) {
    for (const key of Object.keys(notes[name].fix)) {
      const [command, flag] = /^(.*?) ?(--.*)?$/.exec(key).slice(1);
      assert.ok((flag ? commands[command].flags[flag] : commands[command]).gone, key);
    }
  }
});

test("knows flags that work without being listed in --help", () => {
  assert.ok(codex.commands.exec.flags["--yolo"] && !codex.commands.exec.flags["--yolo"].gone);
  assert.ok(claude.commands[""].flags["--max-turns"] && !claude.commands[""].flags["--max-turns"].gone);
});

for (const [name, { versions, commands }] of Object.entries({ codex, claude })) {
  test(`${name}: every entry points at recorded versions in the right order`, () => {
    const list = Object.keys(versions);
    assert.deepEqual(list, [...list].sort(compareVersions));
    for (const [command, entry] of Object.entries(commands)) {
      for (const [label, { from, gone }] of [[command, entry], ...Object.entries(entry.flags)]) {
        assert.ok(from in versions, `${command} ${label} from ${from}`);
        if (gone) assert.ok(gone in versions && compareVersions(from, gone) < 0, `${command} ${label} gone ${gone}`);
      }
      const parent = command.split(" ").slice(0, -1).join(" ");
      assert.ok(parent in commands, `${command} has no parent`);
    }
  });
}
