#!/usr/bin/env node
// Builds data/<tool>.json by running the published CLIs and asking which flags they accept.
// No call reaches a model: each one ends in --help, an argument error, or a missing prompt.
//
//   node scripts/probe.mjs crawl <tool> <shard>/<shards> <rawDir>   read --help of every new version
//   node scripts/probe.mjs build <tool> <rawDir>                    merge, probe hidden flags, write data/
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "../versions.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const WORK = path.join(tmpdir(), "deadflag-probe");
const NOTES = JSON.parse(await readFile(path.join(ROOT, "data", "notes.json"), "utf8"));

export const TOOLS = {
  codex: { pkg: "@openai/codex", from: "0.1.2505172116" },
  claude: { pkg: "@anthropic-ai/claude-code", from: "2.0.0" },
};

/** Reads clap (Codex) and Commander (Claude Code) help text. */
export function parseHelp(text) {
  const flags = {};
  const subs = {};
  let section = "";
  for (const line of text.split(/\r?\n/)) {
    const head = /^([A-Z][A-Za-z ]+):\s*$/.exec(line);
    if (head) section = head[1];
    // Wrapped descriptions are indented much further than the option names.
    const option = /^ {2,10}(-\w, )?(--[\w-]+(?:, --[\w-]+)*)(.*)$/.exec(line);
    if (option) {
      const value = /^(?:\.\.\.)?[ =]?(?:\[=)?([<[])/.exec(option[3]);
      for (const name of option[2].split(", ")) {
        flags[name] = {};
        if (option[1]) flags[name].short = option[1].slice(0, 2);
        if (value) flags[name].value = value[1] === "<" ? "required" : "optional";
      }
    }
    const sub = /^ {2}([a-z][\w-]*(?:\|[\w-]+)*)(?: |$)/.exec(line);
    if (sub && /commands$/i.test(section)) {
      const [name, ...aliases] = sub[1].split("|");
      const more = /\[alias(?:es)?: ([^\]]+)\]/.exec(line);
      if (more) aliases.push(...more[1].split(", "));
      if (name !== "help") subs[name] = aliases;
    }
  }
  const usage = /Usage:\s+(?:codex|claude)[\w.-]*((?: [a-z][\w-]*)*)/.exec(text);
  return { flags, subs, usage: usage ? usage[1].trim() : null };
}

const installs = new Map();

/** Installs one version into its own folder and returns a runner. Keeps twelve versions on disk. */
async function open(tool, version) {
  const key = `${tool}@${version}`;
  if (!installs.has(key)) {
    const dir = path.join(WORK, key);
    installs.set(key, install(tool, version, dir));
    for (const old of [...installs.keys()].slice(0, -12)) {
      installs.delete(old);
      await rm(path.join(WORK, old), { recursive: true, force: true });
    }
  }
  return installs.get(key);
}

async function install(tool, version, dir) {
  await mkdir(path.join(dir, "home"), { recursive: true });
  await writeFile(path.join(dir, "package.json"), "{}");
  const npm = ["install", "--no-save", "--no-audit", "--no-fund", "--silent", `${TOOLS[tool].pkg}@${version}`];
  // Only what npm needs. The job's own variables stay out of reach of install scripts.
  const npmEnv = { PATH: process.env.PATH, HOME: path.join(dir, "home") };
  const done = await run("npm", npm, { cwd: dir, env: npmEnv, timeout: 300_000 });
  if (done.code !== 0) throw new Error(`npm install failed for ${tool} ${version}: ${done.out.slice(0, 300)}`);
  const home = path.join(dir, "home");
  const env = {
    PATH: process.env.PATH, HOME: home, CODEX_HOME: home, CLAUDE_CONFIG_DIR: home,
    NO_COLOR: "1", DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
  const bin = path.join(dir, "node_modules", ".bin", tool);
  const once = (args) => run(bin, args, { cwd: home, env, timeout: 30_000 });
  const cli = (args) => once(args).catch(() => once(args)); // one retry for a slow machine
  const check = await cli(["--version"]);
  if (!check.out.includes(version)) throw new Error(`${tool} ${version} does not start: ${check.out.slice(0, 300)}`);
  return cli;
}

/** Rejects when the program did not answer. A timeout must never be read as "the flag is gone". */
function run(file, args, options) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { ...options, maxBuffer: 1 << 24 }, (error, stdout, stderr) => {
      const out = stdout + stderr;
      const answered = !error || (typeof error.code === "number" && !error.killed && out.trim());
      if (answered) resolve({ code: error ? error.code : 0, out });
      else reject(new Error(`no answer from ${path.basename(file)} ${args.join(" ")}: ${error.signal ?? error.code}`));
    });
    child.stdin.end();
  });
}

/** Every command the version lists, with its flags. */
async function crawl(tool, version) {
  const cli = await open(tool, version);
  const commands = {};
  const visit = async (command) => {
    const args = command ? command.split(" ") : [];
    const help = parseHelp((await cli([...args, "--help"])).out);
    // An unknown word is treated as a prompt, and the root help is printed instead.
    if (help.usage !== null && help.usage !== command) return;
    commands[command] = { flags: help.flags, subs: help.subs };
    if (args.length < 3) await Promise.all(Object.keys(help.subs).map((s) => visit(command ? `${command} ${s}` : s)));
  };
  await visit("");
  if (!Object.keys(commands[""]?.flags ?? {}).length) throw new Error(`no flags read from ${tool} ${version} --help`);
  return commands;
}

/** True when the version accepts the flag on that command, listed in --help or not. */
async function accepts(tool, version, command, flag) {
  const cli = await open(tool, version);
  const args = command ? command.split(" ") : [];
  const { out } = tool === "codex"
    ? await cli([...args, flag, "--help"])
    : await cli(command ? [...args, flag] : ["-p", flag]);
  return !new RegExp(`(unexpected argument|unknown option) '${flag}'`).test(out);
}

async function hasCommand(tool, version, command) {
  const cli = await open(tool, version);
  const { out } = await cli([...command.split(" "), "--help"]);
  const { usage } = parseHelp(out);
  // After `codex sandbox`, a word that is no subcommand is run as a program, and that program answers.
  const runsAnything = NOTES[tool].trailing.includes(command.split(" ").slice(0, -1).join(" "));
  if (usage === null && !runsAnything && !/unrecognized subcommand|unknown command|unexpected argument/.test(out)) throw new Error(`unclear answer about ${tool} ${command} ${version}`);
  return usage === command;
}

async function publishedVersions(tool) {
  const registry = await (await fetch(`https://registry.npmjs.org/${TOOLS[tool].pkg}`)).json();
  return Object.keys(registry.versions)
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && compareVersions(v, TOOLS[tool].from) >= 0)
    .sort(compareVersions)
    .map((v) => [v, registry.time[v].slice(0, 10)]);
}

const dataFile = (tool) => path.join(ROOT, "data", `${tool}.json`);
const readData = (tool) => readFile(dataFile(tool), "utf8").then(JSON.parse, () => null);

async function crawlShard(tool, shard, rawDir) {
  const [index, count] = shard.split("/").map(Number);
  const known = (await readData(tool))?.versions ?? {};
  const todo = (await publishedVersions(tool)).filter(([v]) => !(v in known));
  await mkdir(rawDir, { recursive: true });
  for (const [version, date] of todo.filter((_, i) => i % count === index - 1)) {
    try {
      const commands = await crawl(tool, version);
      await writeFile(path.join(rawDir, `${tool}-${version}.json`), JSON.stringify({ version, date, commands }));
      console.log(tool, version, Object.keys(commands).length, "commands");
    } catch (error) {
      console.log(`skipped: ${error.message}`); // a few published versions never started; they stay out of the data
    }
  }
}

/** First version in `versions` where `test` turns false, given it is true at `lo` and false at `hi`. */
async function firstRejecting(versions, lo, hi, test) {
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (await test(versions[mid])) lo = mid;
    else hi = mid;
  }
  return versions[hi];
}

const older = (a, b) => (a && compareVersions(a, b) < 0 ? a : b);

async function build(tool, rawDir) {
  const data = (await readData(tool)) ?? { package: TOOLS[tool].pkg, versions: {}, commands: {} };
  const raw = await Promise.all((await readdir(rawDir)).filter((f) => f.startsWith(`${tool}-`))
    .map(async (f) => JSON.parse(await readFile(path.join(rawDir, f), "utf8"))));
  raw.sort((a, b) => compareVersions(a.version, b.version));
  if (!raw.length) return console.log(`${tool}: nothing new`);
  for (const { version, date } of raw) data.versions[version] = date;
  const versions = Object.keys(data.versions).sort(compareVersions);
  data.versions = Object.fromEntries(versions.map((v) => [v, data.versions[v]]));
  const newest = versions.at(-1);

  // 1. What each --help lists. `last` is the newest version that listed the entry.
  const last = new Map();
  for (const { version, commands } of raw) {
    for (const [command, { flags, subs }] of Object.entries(commands)) {
      const entry = (data.commands[command] ??= { from: version, flags: {} });
      entry.from = older(entry.from, version);
      if (entry.gone && compareVersions(version, entry.gone) > 0) delete entry.gone; // it came back
      last.set(command, version);
      const aliases = Object.entries(subs).flatMap(([name, list]) => list.map((a) => [a, name]));
      if (aliases.length) entry.aliases = { ...entry.aliases, ...Object.fromEntries(aliases) };
      for (const [flag, info] of Object.entries(flags)) {
        const old = entry.flags[flag];
        entry.flags[flag] = { from: older(old?.from, version), ...info };
        last.set(`${command} ${flag}`, version);
      }
    }
  }

  // 2. Entries that left --help may still be accepted. Ask the binary, then find the exact version.
  const settle = async (entry, key, test) => {
    if (entry.gone || last.get(key) === newest) return;
    if (await test(newest)) return;
    const seen = last.get(key) ?? versions[versions.indexOf(raw[0].version) - 1];
    entry.gone = await firstRejecting(versions, versions.indexOf(seen), versions.length - 1, test);
  };
  for (const [command, entry] of Object.entries(data.commands)) {
    if (command) await settle(entry, command, (v) => hasCommand(tool, v, command));
    if (entry.gone) continue;
    for (const [flag, info] of Object.entries(entry.flags)) {
      await settle(info, `${command} ${flag}`, (v) => accepts(tool, v, command, flag));
    }
  }

  // 3. Flags accepted but never listed there: try every flag seen anywhere, plus known hidden ones.
  // Claude Code subcommands would run for real, so only its top level is tried.
  const everywhere = new Set([...NOTES[tool].hidden, ...Object.values(data.commands).flatMap((c) => Object.keys(c.flags))]);
  for (const [command, entry] of Object.entries(data.commands)) {
    if (entry.gone || (tool === "claude" && command)) continue;
    entry.probed = true; // every flag was tried here, so a missing one is a rejected one
    const missing = [...everywhere].filter((flag) => !(flag in entry.flags));
    for (let i = 0; i < missing.length; i += 16) {
      await Promise.all(missing.slice(i, i + 16).map(async (flag) => {
        if (await accepts(tool, newest, command, flag)) entry.flags[flag] = { hidden: true };
      }));
    }
    // Nothing lists these, so ask older versions when they began.
    for (const [flag, info] of Object.entries(entry.flags).filter(([, info]) => !info.from)) {
      const rejects = async (v) => !(await accepts(tool, v, command, flag));
      const first = versions.indexOf(entry.from);
      const last = versions.length - 1;
      info.from = (await rejects(versions[first])) ? await firstRejecting(versions, first, last, rejects) : entry.from;
    }
  }

  data.commands = Object.fromEntries(Object.entries(data.commands).sort(([a], [b]) => (a < b ? -1 : 1)));
  await writeFile(dataFile(tool), `${JSON.stringify(data, null, 1)}\n`);
  console.log(`${tool}: ${versions.length} versions, newest ${newest}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, tool, ...rest] = process.argv.slice(2);
  if (mode === "crawl" && tool in TOOLS) await crawlShard(tool, ...rest);
  else if (mode === "build" && tool in TOOLS) await build(tool, ...rest);
  else {
    console.error("usage: probe.mjs crawl <codex|claude> <n>/<of> <rawDir> | build <codex|claude> <rawDir>");
    process.exitCode = 2;
  }
}
