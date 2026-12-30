#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadTools, scanText } from "./scan.mjs";

const HELP = `Find \`codex\` and \`claude\` calls that the CLI no longer accepts.

Usage: deadflag [options] [path ...]

  --codex <version>    check against this Codex version (default: newest known)
  --claude <version>   check against this Claude Code version (default: newest known)
  --json               print the findings as JSON
  -h, --help           show this help

Exit codes: 0 nothing found, 1 something found, 2 wrong usage.
A line with, or right after, a \`deadflag-ignore\` comment is skipped.`;

// Release notes describe old flags on purpose. The rest is not written by hand.
const SKIP = /(?:^|[/])(?:node_modules|vendor|third_party|[.]git)[/]|(?:^|[/])(?:changelog|history|releases?|release[-_]notes)[^/.]*(?:[.](?:md|mdx|markdown|txt|rst|adoc))?$|[.](?:lock|map|min[.]js|svg)$|-lock[.](?:json|yaml)$/i;
const MAX_BYTES = 2_000_000;

function listFiles(target) {
  if (statSync(target).isFile()) return [target];
  let names;
  try {
    const out = execFileSync("git", ["ls-files", "-z", "-co", "--exclude-standard"], { cwd: target, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 });
    names = out.toString().split("\0").filter(Boolean);
  } catch {
    names = walk(target, "");
  }
  return names.map((name) => name.replaceAll(path.sep, "/")).filter((name) => !SKIP.test(name)).map((name) => path.join(target, name));
}

/** Used outside a git repository. Does not follow links, which can form loops. */
function walk(root, folder) {
  return readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const name = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isFile()) return [name];
    return entry.isDirectory() && !SKIP.test(`${name}/`) ? walk(root, name) : [];
  });
}

function readText(file) {
  try {
    const { size } = statSync(file);
    if (size > MAX_BYTES) return null;
    const text = readFileSync(file, "utf8");
    return text.includes("\0") ? null : text;
  } catch {
    return null; // a folder, a broken link, or a file deleted since it was listed
  }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const escapeData = (s) => s.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const escapeProperty = (s) => escapeData(s).replaceAll(":", "%3A").replaceAll(",", "%2C");

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { codex: { type: "string" }, claude: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) return console.log(HELP);
  const tools = loadTools(values);
  for (const { note } of tools) if (note) console.error(`deadflag: ${note}`);
  const files = [...new Set((positionals.length ? positionals : ["."]).flatMap(listFiles))];
  let checked = 0;
  const findings = files.flatMap((file) => {
    const text = readText(file);
    if (text === null) return [];
    checked++;
    return scanText(text, path.relative("", file).replaceAll(path.sep, "/"), tools);
  });

  const targets = Object.fromEntries(tools.map((t) => [t.name, t.target]));
  if (values.json) console.log(JSON.stringify({ targets, files: checked, findings }, null, 2));
  else {
    for (const f of findings) {
      console.log(`${f.file}:${f.line}:${f.column}\n  ${f.message}\n`);
      if (process.env.GITHUB_ACTIONS) console.log(`::error file=${escapeProperty(f.file)},line=${f.line},col=${f.column},title=deadflag::${escapeData(f.message)}`);
    }
    const count = new Set(findings.map((f) => f.file)).size;
    const against = Object.entries(targets).map(([name, version]) => `${name} ${version}`).join(" and ");
    console.log(`${findings.length ? `${plural(findings.length, "problem")} in ${plural(count, "file")}` : "No dead flags"}. Checked ${plural(checked, "file")} against ${against}.`);
  }
  process.exitCode = findings.length ? 1 : 0;
}

try {
  main();
} catch (error) {
  console.error(`deadflag: ${error.message}`);
  process.exitCode = 2;
}
