#!/usr/bin/env node
// Checks deadflag against projects that really broke, at the commit before their fix.
// Needs network: node scripts/realworld.mjs
import { loadTools, scanText } from "../scan.mjs";

const CASES = [
  // [issue, repository@commit, file, lines that must be reported]
  ["osanoai/multicli#167", "osanoai/multicli@62afdc5f910503b42b1222e863d4058ee2ec12b7", "src/constants.ts", [82]],
  ["PolyArch/humanize#237", "PolyArch/humanize@3c7fa7d57ff03d4866c55c79f75a6fce9b8271a7", "scripts/ask-codex.sh", [251]],
  ["PolyArch/humanize#237", "PolyArch/humanize@5990827beabcfdbee6d917ebd0177984a462dd22", "hooks/loop-codex-stop-hook.sh", [1189]],
  ["x-cmd/x-cmd#476", "x-cmd/x-cmd@390fa27a231579f1ee493bcd7961bcba4cb85034", "mod/agent/lib/request/_index", [453]],
  ["leprachuan/Wee-Orchestrator#513", "leprachuan/Wee-Orchestrator@ae7d9474115c3b55e987087f1412a41d6a930c3a", "agent_manager.py", [9735, 15242, 15402]],
  ["tonydzi/secondop-panel#10", "tonydzi/secondop-panel@41f593a3b400f85c9c23f4ecab273adf6448d832", "panel.example.json", [51]],
  ["fotoetienne/gru#939", "fotoetienne/gru@1c90e1a4f7e262027ff466189451162ea734a8e8", "src/codex_backend.rs", [131, 180, 201]],
  // Known miss: the command is glued together from strings in different statements.
  ["motioneso/moss#2698", "motioneso/moss@dcc42b6722d8a46849e8a01728b1c42e0b0973f8", "packages/chat/src/live/codex-persistent-runtime.ts", []],
];

const tools = loadTools();
let failed = 0;
for (const [issue, repository, file, expected] of CASES) {
  const [name, commit] = repository.split("@");
  const response = await fetch(`https://raw.githubusercontent.com/${name}/${commit}/${file}`);
  if (!response.ok) throw new Error(`${response.status} for ${repository} ${file}`);
  const lines = scanText(await response.text(), file, tools).map((f) => f.line);
  const ok = expected.length ? expected.every((line) => lines.includes(line)) : !lines.length;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${issue} ${file}: ${lines.length ? `lines ${lines.join(", ")}` : "nothing reported"}`);
}
process.exitCode = failed ? 1 : 0;
