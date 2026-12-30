# deadflag

[English](README.md)

失效連結檢查器找的是打不開的網址，deadflag 找的是已經不能用的 `codex` 和 `claude` 指令。

Codex 和 Claude Code 每週都會發布好幾個新版本，有些版本會拿掉參數，甚至整個子命令。還在用舊寫法的腳本、CI 工作、MCP 設定和包裝程式，執行時才會壞掉。deadflag 會讀你的專案，列出目前版本不再接受的寫法，並說明是哪一版拿掉的。

```console
$ npx github:mingwei0510/deadflag
.mcp.json:5:16
  `codex mcp-server` was removed in 0.154.0 (2026-09-09). Codex now takes the word as a prompt and fails with `stdin is not a terminal`.

scripts/review.sh:12:12
  `codex exec` stopped accepting `--full-auto` in 0.147.0 (2026-08-07). Use `--sandbox workspace-write`.

2 problems in 2 files. Checked 214 files against codex 0.180.0 and claude 2.1.358.
```

上面的意思是：

- `.mcp.json` 第 5 行用了 `codex mcp-server`，這個子命令已經移除。Codex 現在會把 `mcp-server` 當成一句提示詞，只留下看不出原因的 `stdin is not a terminal`。
- `scripts/review.sh` 第 12 行的 `--full-auto` 已經失效，要改用 `--sandbox workspace-write`。

只需要 Node.js 20 以上，不用安裝 Codex 或 Claude Code。它不會連網，也不會執行你的程式。

## 放進 GitHub Actions

```yaml
- uses: actions/checkout@v7
- uses: mingwei0510/deadflag@v0
```

`v0` 每天加入新版本的資料後會跟著更新。如果固定用 `v0.1.0` 這種標籤，就只認得那一天以前的版本。

找到問題時，會直接標在 PR 的那一行，並讓這個工作失敗。

## 選項

| 選項 | 作用 |
| --- | --- |
| `--codex 0.146.0` | 用指定的 Codex 版本檢查，預設是已知的最新版 |
| `--claude 2.1.300` | 用指定的 Claude Code 版本檢查，預設是已知的最新版 |
| `--json` | 輸出 JSON，方便給其他程式讀 |

如果你固定用某個舊版本，請加上版本號。這時也會提醒你哪些參數在那個版本還不存在。

結束碼 0 代表沒有問題，1 代表有找到，2 代表用法錯誤。想保留某個寫法，就在那一行的最後，或指令上方單獨一行，加上註解 `deadflag-ignore`。更新紀錄、發行說明、鎖定檔和超過兩萬字的單行會自動略過，已經註明「移除」或「會被拒絕」的註解也不會回報。

## 找得到的寫法

| 寫法 | 例子 |
| --- | --- |
| 指令，包含寫在字串裡的 | `codex exec --full-auto "fix it"` |
| Markdown 裡的程式碼 | `` 執行 `codex exec --full-auto` `` |
| 參數陣列 | `spawn("codex", ["exec", "--full-auto"])` |
| 一個一個加參數 | `Command::new("codex").arg("exec").arg("--full-auto")` |
| MCP 伺服器設定 | `{"command": "codex", "args": ["mcp-server"]}` |
| 先存在變數裡的參數 | `AUTO_FLAG="--full-auto"` |
| 放錯位置的參數 | `codex exec resume --sandbox read-only` |

像 `AUTO_FLAG` 這樣單獨出現的參數，只有在同一個檔案也提到 `codex` 時才會回報。

## 找不到的情況

- 指令拆成幾段字串，分散在不同的程式敘述裡才組合起來。
- 從來沒有任何版本收過的參數，例如打錯字。這種不會回報。
- 用 `-c 名稱=值` 傳入的設定。
- 2025 年 5 月以前的 Codex，以及 2.0.0 以前的 Claude Code。

## 資料從哪裡來

`data/codex.json` 和 `data/claude.json` 記錄每個子命令的每個參數，從哪一版到哪一版可以用。資料由 [`scripts/probe.mjs`](scripts/probe.mjs) 在 GitHub Actions 上產生：把每個公開版本裝在乾淨的機器上，讀完所有 `--help` 頁面，再直接問程式收不收沒列出來的參數，因為有些參數能用但沒寫在說明裡。排程每天會加入新版本。

Codex 的參數你可以自己核對，不會連到模型，也不花額度：

```console
$ codex exec --full-auto --help
error: unexpected argument '--full-auto' found
```

Claude Code 加上 `--help` 時會忽略不認得的參數，所以這個方法不適用。

## 用真的壞掉的專案測試

`node scripts/realworld.mjs` 會下載下面這些專案修正前的版本，確認壞掉的那幾行都找得到。7 個專案找到 6 個，漏掉的 `moss` 是把指令拆成幾段字串，在不同的程式敘述裡才組合。完整清單在[英文說明](README.md#tested-on-projects-that-broke)。

另外也在 2026-12-30 用 GitHub 程式碼搜尋找來 1,279 個檔案測試，在其中 162 個檔案回報 245 個問題。隨機抽 60 筆人工檢查，44 筆是真的失效的呼叫、預設值或說明文件；另外 16 筆只是提到失效的參數，多半在測試和參數清單裡，加上 `deadflag-ignore` 就能略過。

## 相關工具

- [skillrot](https://github.com/mishanefedov/skillrot)：檢查 AI 技能檔（`SKILL.md` 和 `.sh`）裡的指令，任何已安裝的命令列都能查。deadflag 只管 Codex 和 Claude Code，但也讀程式碼和設定檔，而且不用先安裝它們。
- [clidrift](https://github.com/jovial-liu/clidrift)：幫命令列工具的作者找出自己新版本的不相容變動。

## 回報問題

抓錯或漏抓的回報最有幫助。請[開一個 issue](https://github.com/mingwei0510/deadflag/issues/new/choose)，附上那一行和你用的版本。想改程式的話，執行 `node --test` 就能測試，不用安裝任何東西。

deadflag 與 OpenAI、Anthropic 沒有關係。採用 MIT 授權。
