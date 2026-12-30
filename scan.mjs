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
    const newest = versions.at(-1);
    let target = targets[name] ?? newest;
    if (!/^\d+\.\d+\.\d+$/.test(target)) throw new Error(`--${name} needs a version such as ${versions.at(-1)}`);
    if (compareVersions(target, versions[0]) < 0) throw new Error(`--${name} ${target} is older than ${versions[0]}, the first version on record`);
    const note = compareVersions(target, newest) > 0 ? `${name} ${target} is newer than this copy of deadflag knows. Checking against ${newest}.` : null;
    if (note) target = newest;
    return { name, note, target, oldest: versions[0], dates: data.versions, commands: data.commands, ...notes[name] };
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
  const prompts = words.filter((w) => w.quoted).map((w) => w.text);
  const report = (word, command, what, issue) => {
    const full = `${tool.name}${command && ` ${command}`}`;
    const when = issue.version && `${issue.version}${tool.dates[issue.version] ? ` (${tool.dates[issue.version]})` : ""}`;
    const text = issue.hint ? `\`${full}\` does not accept \`${what}\`.${issue.hint}` : {
      gone: what ? `\`${full}\` stopped accepting \`${what}\` in ${when}.` : `\`${full}\` was removed in ${when}.`,
      later: what ? `\`${full}\` accepts \`${what}\` from ${when}, not in ${tool.target}.` : `\`${full}\` exists from ${when}, not in ${tool.target}.`,
    }[issue.kind];
    const fix = issue.kind === "gone" ? tool.fix[[command, what].filter(Boolean).join(" ")] : undefined;
    found.push({ start: word.start, tool: tool.name, command: full, flag: what || null, kind: issue.kind, message: fix ? `${text} ${fix}` : text, prompts });
  };

  let command = "";
  let prompt = false;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const { flags, aliases = {}, probed } = tool.commands[command];
    if (word.text === "--") break;
    const typed = /^(?:--\w[\w-]*|-\w(?![\w-]))/.exec(word.text)?.[0];
    if (typed) {
      // A short name can move to another flag, so prefer the one that works.
      const named = (set) => {
        const owners = typed in set ? [typed] : Object.keys(set).filter((f) => set[f].short === typed);
        return owners.find((f) => !problem(tool, set[f])) ?? owners[0];
      };
      const flag = named(flags);
      if (flag) {
        const issue = problem(tool, flags[flag]);
        if (issue) report(word, command, typed, issue);
        if (flags[flag].value === "required" && !word.text.includes("=")) i++;
      } else if (probed) {
        // Rejected here. Say so only when the flag is known on the parent command, where it has to go first.
        const parent = command.split(" ").slice(0, -1).join(" ");
        const known = command && tool.commands[parent].flags[named(tool.commands[parent].flags)];
        if (known) {
          const issue = problem(tool, known);
          const owner = `\`${[tool.name, parent].filter(Boolean).join(" ")}\``;
          const hint = issue ? ` ${owner} ${issue.kind === "gone" ? "dropped it in" : "has it from"} ${issue.version}.` : ` Put it before \`${command.split(" ").at(-1)}\`.`;
          report(word, command, typed, { kind: issue?.kind ?? "misplaced", hint });
          if (known.value === "required" && !word.text.includes("=")) i++;
        }
      }
      continue;
    }
    if (prompt) continue;
    const next = child(command, aliases[word.text] ?? word.text);
    if (!(next in tool.commands)) { // quotes do not matter here, the shell removes them
      if (i === 0 && !word.quoted && !/^[$<{[]/.test(word.text)) return []; // prose, or a file called codex
      if (tool.trailing.includes(command)) break; // the rest is another command line
      prompt = true;
      continue;
    }
    const issue = problem(tool, tool.commands[next]);
    if (issue) {
      const after = words[i + 1];
      if (after && !after.quoted && /^[a-z]+$/.test(after.text) && !(child(next, after.text) in tool.commands)) return found; // "codex cloud and ..."
      report(word, next, "", issue);
      break;
    }
    command = next;
  }
  return found;
}

/** Splits a shell command starting at `i` into words. Stops at the end of the command or of the string holding it. */
function shellWords(text, i, outer, isShell) {
  const words = [];
  for (;;) {
    const skip = /^(?:[^\S\r\n]|[\\`^][ \t]*\r?\n)+/.exec(text.slice(i, i + 400));
    if (skip) i += skip[0].length;
    const c = text[i];
    if (c === undefined || c === outer || /[\r\n|;&)#>`]/.test(c)) return words;
    const quoted = /^\\?["']/.exec(text.slice(i, i + 2));
    const word = { text: "", start: i + (quoted?.[0].length ?? 0), quoted: Boolean(quoted) };
    while (i < text.length && text[i] !== outer && !/[\s|;&)`]/.test(text[i])) {
      const escaped = text[i] === "\\" && /["'\\]/.test(text[i + 1] ?? "");
      const quote = escaped ? text.slice(i, i + 2) : text[i];
      if (/["']$/.test(quote)) {
        const end = text.indexOf(quote, i + quote.length);
        if (end < 0 || (!isShell && text.slice(i, end).includes("\n"))) return words;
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

/** Returns a function that tells which quote is open at an offset. Offsets have to come in order. */
function quoteReader(text) {
  let i = 0;
  let quote = null;
  return (at) => {
    const line = text.lastIndexOf("\n", at - 1) + 1;
    if (line > i) [i, quote] = [line, null];
    for (; i < at; i++) {
      if (text[i] === "\\") i++;
      else if (quote) quote = text[i] === quote ? null : quote;
      else if (/["`]/.test(text[i]) || (text[i] === "'" && !/(?:[^\W_fbru]|\w\w\w)$/i.test(text.slice(Math.max(0, i - 3), i)))) quote = text[i];
    }
    return quote;
  };
}

// Words that may stand before the program in the same command: X=1, sudo, npx -y, timeout 60, list and comment marks.
const BEFORE = /^(?:\w+=\S*|npx|bunx|pnpm|yarn|dlx|x|exec|sudo|env|time|timeout|nohup|nice|command|eval|if|elif|while|until|then|do|else|return|!|\$|PS>|\$?\{?\w*\}?>|[-*+>#%]+|\/{2,}|\/?\*+|\d+[.)smhd]?|-{1,2}[\w-]+|\$\w+)$/;

/** False when the name is only an argument, as in "npm install codex" or "docker run --name codex". */
function startsCommand(text, at) {
  const line = text.slice(Math.max(text.lastIndexOf("\n", at - 1) + 1, at - 300), at);
  if (/(?:^|\s)-{1,2}[\w-]+=$/.test(line)) return false;
  const words = line.split(/[|&;(){}"'`:=,]/).at(-1).trim().split(/\s+/).filter(Boolean);
  return words.slice(words.lastIndexOf("--") + 1).every((word) => BEFORE.test(word));
}

function* commandLines(text, tool, { isData, isShell }) {
  const start = new RegExp(String.raw`(?:(?<![\w@./\\-])(?:[\w.~$:{}-]*[/\\])*${tool.name}(?:\.exe|\.cmd)?|${PACKAGES[tool.name]}(?:@[\w.-]+)?)["']?(?=[ \t]+\S)`, "g");
  const openQuote = quoteReader(text);
  for (const match of text.matchAll(start)) {
    const end = match.index + match[0].length;
    if (!startsCommand(text, match.index)) continue;
    if (isData && text[match.index - 1] === "`") continue; // prose stored in a JSON, YAML or TOML value
    yield { origin: match.index, words: shellWords(text, end, openQuote(end), isShell) };
  }
}

/** Words of calls written as string lists: ["codex", "exec"], spawn("codex", ["exec"]), Command::new("codex").arg("exec"). */
function* argumentLists(text, tool) {
  const strings = [...text.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)];
  const name = new RegExp(String.raw`^(?:(?:.*[/\\])?${tool.name}(?:\.exe|\.cmd)?|${PACKAGES[tool.name]}(?:@[\w.-]+)?)$`);
  for (let i = 0; i < strings.length; i++) {
    const isKey = (n, gap = "") => /^\s*:/.test(text.slice(strings[n].index + strings[n][0].length)) && !gap.includes("?");
    const bare = tool.bare.includes(strings[i][2]) && /[[(]\s*$/.test(text.slice(Math.max(0, strings[i].index - 40), strings[i].index));
    if (!(name.test(strings[i][2]) && !isKey(i)) && !bare) continue;
    const words = bare ? [{ text: strings[i][2], start: strings[i].index + 1 }] : [];
    for (let n = i + 1; n < strings.length; n++) {
      const previous = strings[n - 1].index + strings[n - 1][0].length;
      const gap = text.slice(previous, strings[n].index);
      if (!sameCall(gap) || name.test(strings[n][2])) break;
      const key = isKey(n, gap);
      if (key && strings[n][2] !== "args") break;
      if (!key) words.push({ text: strings[n][2], start: strings[n].index + 1, quoted: /\s/.test(strings[n][2]) });
    }
    // A list that only starts with "exec" may belong to another program. Every flag has to be one of ours.
    const ours = ({ text }) => {
      const flag = /^--\w[\w-]*/.exec(text)?.[0];
      const top = tool.commands[""].flags[flag];
      return !flag || (top && !problem(tool, top)) || Object.keys(tool.commands).some((c) => c.startsWith(strings[i][2]) && flag in tool.commands[c].flags);
    };
    if (words.length && (!bare || words.every(ours))) yield { origin: strings[i].index, words };
  }
}

/** True when the text between two strings keeps them in one argument list. */
function sameCall(gap) {
  if (gap.length > 300 || gap.includes(";") || /\n\s*\n/.test(gap)) return false;
  gap = gap.replace(/(?:\/\/|#).*$/gm, "").replace(/\)\s*\.args?\(/g, ",").replaceAll("[]string{", "[");
  if (/^\s*\n/.test(gap) && !/^\s*args\b/.test(gap)) return false; // the statement ended with the string
  let depth = 0;
  for (const c of gap) {
    if (c === "{" || c === "}") return false;
    if (c === "(" || c === "[") depth++;
    if ((c === ")" || c === "]") && --depth < 0) return false;
  }
  return true;
}

/** A dead flag with a name no other tool uses, stored away from the call: AUTO_FLAG="--full-auto". */
function* looseFlags(text, tool, isShell, lineOf) {
  if (!new RegExp(String.raw`\b${tool.name}\b`, "i").test(text)) return;
  for (const flag of tool.anywhere) {
    const uses = Object.entries(tool.commands).filter(([, c]) => flag in c.flags && !problem(tool, c));
    const issues = uses.map(([command, c]) => [command, problem(tool, c.flags[flag])]);
    if (!issues.length || issues.some(([, issue]) => issue?.kind !== "gone")) continue;
    const [command] = issues.sort(([, a], [, b]) => compareVersions(b.version, a.version))[0];
    // A whole string, or a bare word in a shell script. Anything else is a sentence about the flag.
    const quoted = String.raw`(?<!\bSet\([^\n]*|frozenset\([^\n]*)(?<=(["']))${flag}(?=(?:=[\w-]*)?\1)`;
    const bare = String.raw`(?<=^[^#\n]*[\s(=])${flag}(?=[\s)=]|$)`;
    for (const match of text.matchAll(new RegExp(isShell ? `${quoted}|${bare}` : quoted, "gm"))) {
      // A wrapper script may have an option with the same name. A bare word counts next to the tool or in a list.
      const line = lineOf(match.index);
      const own = text.slice(line.start, match.index);
      const previous = text.slice(line.start && text.lastIndexOf("\n", line.start - 2) + 1, Math.max(0, line.start - 1));
      const after = text.slice(match.index, match.index + 80);
      if (/(?:has|includes|contains|count|index|indexOf)\(&?["']$|==\s*["']$/.test(own) || /^[\w-]+["'](?:\s+(?:not )?in\b|\s*[!=]=)/.test(after)) continue; // compared, not passed
      if (!match[1] && !/\($/.test(own) && !own.includes(tool.name) && !/[\\`]\s*$/.test(previous)) continue;
      yield { origin: match.index, words: [...command.split(" ").filter(Boolean).map((text) => ({ text })), { text: flag, start: match.index }] };
    }
  }
}

/** Blanks Markdown prose and keeps code, so offsets stay the same. */
function onlyCode(markdown) {
  let fence = null;
  return markdown.replace(/[^\n]*\n?/g, (line) => {
    const [, mark, info] = /^[\s>]*(?:[-*+] |\d+[.)] )?\s*(`{3,}|~{3,})(.*)/.exec(line) ?? [];
    if (mark && (fence ? mark[0] === fence[0] && mark.length >= fence.length && !info.trim() : !info.includes("`"))) {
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

// A comment that says a call does not work is right. It needs no report.
const COMMENT_LINE = /^\s*(?:\/\/|\/?\*|#|<!--|--|rem\b|::)/i;
const COMMENT = /^\s*(?:\/\/|\/?\*|#|<!--)|\s(?:\/\/|#)\s/;
const REFUSED = /\b(?:reject|refus|error|fail|unsupported|invalid|answers|not (?:accept|support))/i;
// The author of such a line already knows: "// --full-auto was removed in 0.147".
const AWARE = /\b(?:remov|deprecat|obsolet|legacy|formerly|replac)|\b(?:no longer|used to|dropped|is gone|errors with)\b|(?:assert_?|does_?)not|not_?(?:in|contains?)\b|\bnot\.to|移除|廢棄|弃用|棄用|淘汰|不再|報錯|报错/i;

/** Finds the line of an offset without rereading the text. */
function lineIndex(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (at) => {
    let [lo, hi] = [0, starts.length];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] <= at) lo = mid;
      else hi = mid;
    }
    return { number: lo + 1, start: starts[lo] };
  };
}

/** Every problem in one file, in reading order. */
export function scanText(text, file, tools) {
  if (!tools.some((tool) => text.includes(tool.name))) return [];
  text = text.replace(/[^\n]{20001,}/g, (line) => " ".repeat(line.length)); // generated, not written by hand
  const markdown = /\.(?:md|mdx|markdown)$/i.test(file);
  const isData = /\.(?:jsonc?|ya?ml|toml)$/i.test(file);
  const isShell = /(?:^|\/)[^./]+$|\.(?:sh|bash|zsh|fish|ps1|psm1|bat|cmd|mk)$/i.test(file);
  const runsShell = isShell || markdown || /\.ya?ml$/i.test(file);
  const code = markdown ? onlyCode(text) : text;
  const lineOf = lineIndex(text);
  const lines = text.split("\n");
  const ignores = (number) => /deadflag-ignore/.test(lines[number - 1]) || (/deadflag-ignore/.test(lines[number - 2] ?? "") && COMMENT_LINE.test(lines[number - 2]));

  const found = new Map();
  for (const tool of tools) {
    if (!code.includes(tool.name)) continue;
    const calls = [...commandLines(code, tool, { isData, isShell: runsShell }), ...(markdown ? [] : argumentLists(code, tool))];
    const parsed = new Set(calls.flatMap(({ words }) => words.map((word) => word.start)));
    if (!markdown) calls.push(...[...looseFlags(code, tool, isShell, lineOf)].filter(({ origin }) => !parsed.has(origin)));
    for (const { origin, words } of calls) {
      for (const { start, prompts, ...finding } of check(tool, words)) {
        const { number, start: lineStart } = lineOf(start);
        if (found.has(start) || ignores(number) || ignores(lineOf(origin).number)) continue;
        const own = lines[number - 1];
        // In a script only a comment can say that the author knows. Elsewhere the sentence around the call can.
        const sentence = runsShell && !(markdown && own.includes("`")) ? COMMENT.exec(own) && own.slice(COMMENT.exec(own).index) : prompts.reduce((rest, prompt) => rest.replace(prompt, ""), own);
        if (sentence && (AWARE.test(sentence) || (COMMENT.test(own) && REFUSED.test(sentence)))) continue;
        found.set(start, { file, line: number, column: start - lineStart + 1, ...finding });
      }
    }
  }
  return [...found].sort(([a], [b]) => a - b).map(([, finding]) => finding);
}
