// Finds `codex` and `claude` calls in a file and checks them against the recorded history of each CLI.
import { readFileSync } from "node:fs";
import { compareVersions } from "./versions.mjs";

const read = (file) => JSON.parse(readFileSync(new URL(`./data/${file}.json`, import.meta.url), "utf8"));
const PACKAGES = { codex: "@openai/codex", claude: "@anthropic-ai/claude-code" };

/** Loads both histories. `targets` maps a tool name to the version to check against (default: newest known). */
export function loadTools(targets = {}) {
  const notes = read("notes");
  return Object.keys(PACKAGES).map((name) => {
    const data = read(name);
    const versions = Object.keys(data.versions);
    const target = targets[name] ?? versions.at(-1);
    if (!/^\d+\.\d+\.\d+$/.test(target)) throw new Error(`--${name} needs a version such as ${versions.at(-1)}`);
    if (compareVersions(target, versions[0]) < 0) throw new Error(`--${name} ${target} is older than ${versions[0]}, the first version on record`);
    return { name, target, oldest: versions[0], dates: data.versions, commands: data.commands, ...notes[name] };
  });
}

/** Undefined when the entry works on the target version. */
function problem(tool, entry) {
  if (entry.gone && compareVersions(tool.target, entry.gone) >= 0) return { kind: "gone", version: entry.gone };
  if (entry.from !== tool.oldest && compareVersions(tool.target, entry.from) < 0) return { kind: "later", version: entry.from };
}

const child = (command, word) => (command ? `${command} ${word}` : word);

/** Walks the words after `codex` or `claude` the way its own parser would. */
function check(tool, words) {
  const found = [];
  const report = (word, command, what, issue) => {
    const full = `${tool.name}${command && ` ${command}`}`;
    const when = issue.version && `${issue.version}${tool.dates[issue.version] ? ` (${tool.dates[issue.version]})` : ""}`;
    const text = {
      gone: what ? `\`${full}\` stopped accepting \`${what}\` in ${when}.` : `\`${full}\` was removed in ${when}.`,
      later: what ? `\`${full}\` accepts \`${what}\` from ${when}, not in ${tool.target}.` : `\`${full}\` exists from ${when}, not in ${tool.target}.`,
      misplaced: `\`${full}\` does not accept \`${what}\`.${issue.hint ?? ""}`,
    }[issue.kind];
    const fix = issue.kind === "gone" ? tool.fix[[command, what].filter(Boolean).join(" ")] : undefined;
    found.push({ start: word.start, tool: tool.name, command: full, flag: what || null, kind: issue.kind, message: fix ? `${text} ${fix}` : text });
  };

  let command = "";
  let prompt = false;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const { flags, aliases = {}, probed } = tool.commands[command];
    if (word.text === "--") break;
    if (/^--\w|^-\w$/.test(word.text)) {
      const typed = word.text.split("=", 1)[0];
      const named = (set) => (typed in set ? typed : Object.keys(set).find((f) => set[f].short === typed && !problem(tool, set[f])));
      const flag = named(flags);
      if (flag) {
        const issue = problem(tool, flags[flag]);
        if (issue) report(word, command, typed, issue);
        if (flags[flag].value === "required" && !word.text.includes("=")) i++;
      } else if (probed) {
        // Rejected here. Say so only when the flag is real on a parent command, where it has to go first.
        const parent = command.split(" ").slice(0, -1).join(" ");
        const up = command && named(tool.commands[parent].flags);
        if (up) {
          report(word, command, typed, { kind: "misplaced", hint: ` Put it before \`${command.split(" ").at(-1)}\`.` });
          if (tool.commands[parent].flags[up].value === "required" && !word.text.includes("=")) i++;
        }
      }
      continue;
    }
    if (prompt) continue;
    const next = child(command, aliases[word.text] ?? word.text);
    if (word.quoted || !(next in tool.commands)) {
      if (i === 0 && !word.quoted && !/^[$<{[]/.test(word.text)) return []; // prose, or a file called codex
      prompt = true;
      continue;
    }
    const issue = problem(tool, tool.commands[next]);
    if (issue) {
      report(word, next, "", issue);
      break;
    }
    command = next;
  }
  return found;
}

/** Splits a shell command starting at `i` into words. Stops at the end of the command or of the string holding it. */
function shellWords(text, i, outer) {
  const words = [];
  for (;;) {
    const skip = /^(?:[ \t]|[\\`^][ \t]*\r?\n)+/.exec(text.slice(i, i + 400));
    if (skip) i += skip[0].length;
    const c = text[i];
    if (c === undefined || c === outer || /[\r\n|;&)#>`]/.test(c)) return words;
    const word = { text: "", start: i, quoted: /["'\\]/.test(c) };
    while (i < text.length && text[i] !== outer && !/[\s|;&)`]/.test(text[i])) {
      const escaped = text[i] === "\\" && /["'\\]/.test(text[i + 1] ?? "");
      const quote = escaped ? text.slice(i, i + 2) : text[i];
      if (/["']$/.test(quote)) {
        const end = text.indexOf(quote, i + quote.length);
        if (end < 0) return words;
        word.text += text.slice(i + quote.length, end);
        i = end + quote.length;
      } else if (/^(?:\$\(|\$\{|\{|<)/.test(text.slice(i, i + 2))) {
        const close = { "(": ")", "{": "}", "<": ">" }[text[i] === "$" ? text[i + 1] : text[i]];
        const end = text.indexOf(close, i);
        if (end < 0 || text.slice(i, end).includes("\n")) return words;
        word.text += text.slice(i, end + 1);
        i = end + 1;
      } else word.text += text[i++];
    }
    words.push(word);
  }
}

/** The quote character that is open at `at` on its line, if any. */
function openQuote(text, at) {
  let quote = null;
  for (let i = text.lastIndexOf("\n", at - 1) + 1; i < at; i++) {
    if (text[i] === "\\") i++;
    else if (quote) quote = text[i] === quote ? null : quote;
    else if (/["`]/.test(text[i]) || (text[i] === "'" && !/\w/.test(text[i - 1] ?? ""))) quote = text[i];
  }
  return quote;
}

function* commandLines(text, tool) {
  const start = new RegExp(String.raw`(?:(?<![\w@./\\-])(?:[\w.~$:{}-]*[/\\])*${tool.name}(?:\.exe|\.cmd)?|${PACKAGES[tool.name]}(?:@[\w.-]+)?)["']?(?=[ \t]+\S)`, "g");
  for (const match of text.matchAll(start)) {
    const end = match.index + match[0].length;
    yield shellWords(text, end, openQuote(text, end));
  }
}

/** Words of calls written as string lists: ["codex", "exec"], spawn("codex", ["exec"]), Command::new("codex").arg("exec"). */
function* argumentLists(text, tool) {
  const strings = [...text.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)];
  const name = new RegExp(String.raw`^(?:(?:.*[/\\])?${tool.name}(?:\.exe|\.cmd)?|${PACKAGES[tool.name]}(?:@[\w.-]+)?)$`);
  for (let i = 0; i < strings.length; i++) {
    const bare = strings[i][2] in tool.commands && strings[i][2] && /[[(]\s*$/.test(text.slice(Math.max(0, strings[i].index - 40), strings[i].index));
    if (!name.test(strings[i][2]) && !bare) continue;
    const words = bare ? [{ text: strings[i][2], start: strings[i].index + 1 }] : [];
    for (let n = i + 1; n < strings.length; n++) {
      const previous = strings[n - 1].index + strings[n - 1][0].length;
      const gap = text.slice(previous, strings[n].index);
      if (!sameCall(gap)) break;
      const isKey = /^\s*:/.test(text.slice(previous + gap.length + strings[n][0].length)) && !gap.includes("?");
      if (isKey && strings[n][2] !== "args") break;
      if (!isKey) words.push({ text: strings[n][2], start: strings[n].index + 1, quoted: /\s/.test(strings[n][2]) });
    }
    if (words.length && (!bare || words[1]?.text.startsWith("--") || child(bare && words[0].text, words[1]?.text) in tool.commands)) yield words;
  }
}

/** True when the text between two strings keeps them in one argument list. */
function sameCall(gap) {
  if (gap.length > 300 || gap.includes(";") || /\n\s*\n/.test(gap)) return false;
  gap = gap.replace(/(?:\/\/|#).*$/gm, "").replace(/\)\s*\.args?\(/g, ",");
  if (/^\s*\n/.test(gap) && !/^\s*args\b/.test(gap)) return false; // the statement ended with the string
  let depth = 0;
  for (const c of gap) {
    if ("([{".includes(c)) depth++;
    if (")]}".includes(c) && --depth < 0) return false;
  }
  return true;
}

/** A dead flag with a name no other tool uses, stored away from the call: AUTO_FLAG="--full-auto". */
function* looseFlags(text, tool) {
  if (!new RegExp(String.raw`\b${tool.name}\b`, "i").test(text)) return;
  for (const flag of tool.anywhere) {
    const uses = Object.entries(tool.commands).filter(([, c]) => flag in c.flags);
    const issues = uses.map(([command, c]) => [command, problem(tool, c.flags[flag])]);
    if (!issues.length || issues.some(([, issue]) => issue?.kind !== "gone")) continue;
    const [command] = issues.sort(([, a], [, b]) => compareVersions(b.version, a.version))[0];
    for (const match of text.matchAll(new RegExp(String.raw`(?<![\w-])${flag}(?![\w-])`, "g"))) {
      yield check(tool, [...command.split(" ").filter(Boolean).map((text) => ({ text })), { text: flag, start: match.index }]);
    }
  }
}

/** Blanks Markdown prose and keeps code, so offsets stay the same. */
function onlyCode(markdown) {
  let fence = null;
  return markdown.replace(/[^\n]*\n?/g, (line) => {
    const mark = /^\s*(?:>\s*)?(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) {
      fence = fence ? null : mark;
      return line.replace(/[^\n]/g, " ");
    }
    if (fence) return line;
    let out = "";
    let at = 0;
    for (const span of line.matchAll(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g)) {
      out += " ".repeat(span.index - at) + span[0];
      at = span.index + span[0].length;
    }
    return out + line.slice(at).replace(/[^\n]/g, " ");
  });
}

/** Every problem in one file, in reading order. */
export function scanText(text, file, tools) {
  const markdown = /\.(?:md|mdx|markdown)$/i.test(file);
  const code = markdown ? onlyCode(text) : text;
  const found = new Map();
  for (const tool of tools) {
    if (!code.includes(tool.name)) continue;
    const add = (list) => list.forEach((f) => found.has(f.start) || found.set(f.start, f));
    for (const words of commandLines(code, tool)) add(check(tool, words));
    if (markdown) continue;
    for (const words of argumentLists(code, tool)) add(check(tool, words));
    for (const list of looseFlags(code, tool)) add(list);
  }
  const lines = text.split("\n");
  return [...found.values()].sort((a, b) => a.start - b.start).flatMap(({ start, ...rest }) => {
    const before = text.slice(0, start);
    const line = before.split("\n").length;
    if (/deadflag-ignore/.test(`${lines[line - 2] ?? ""}${lines[line - 1]}`)) return [];
    return [{ file, line, column: start - before.lastIndexOf("\n"), ...rest }];
  });
}
