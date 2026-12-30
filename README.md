# rc2ts — Rust Compiler to TypeScript

A TypeScript port of the Rust compiler, powered by Bun.

> ⚠️ **本專案仍在非常早期的實驗階段。** Git 版已能將 Hello World、**四則運算與簡單控制流程**編譯成可執行檔，支援函式呼叫、遞迴、條件分支和迴圈，也能執行[借用樹與切片](#樹切片與釋放順序)、[泛型與動態分派](#泛型與動態分派)等單檔範例。尚無法編譯一般 Rust 專案或 rustc 本身。請保留原有的 Rust 工具鏈。

[算術範例](examples/arithmetic.rs) 會印出 `30`（`10 + 20`）。[控制流程範例](examples/control_flow.rs) 預設用迴圈算出 `fib(20) = 6765`，再用 `while` 迴圈算出 `gcd(1071, 462) = 21`。可直接按照[快速開始](#算術運算)試跑這兩個範例。

`rc2ts` 用純 Bun 將 Rust 編譯器的原始碼翻譯成 TypeScript。npm 套件名稱是 `@drxiaozhi/rustc`，指令是 `rustc`。

| 目錄 | 用途 | Git | npm |
|---|---|---|---|
| `compiler/` | 從 [Rust 上游](https://github.com/rust-lang/rust/tree/2c3183f9cef74f42992e26affac98c07c2e24ac2/compiler) 原樣引入的原始碼（vendored），更新時整包替換 | ✅ | ❌ |
| `output/` | 翻譯結果，沿用上游目錄結構，包含完整模組、局部翻譯和執行所需的資料 | ✅ | ✅ |
| `src/` | 手寫的翻譯器、編譯流程與相容程式碼 | ✅ | ✅ |

例如 `compiler/rustc_codegen_llvm/src/llvm/conversions.rs` 翻譯後是 [`output/rustc_codegen_llvm/src/llvm/conversions.ts`](output/rustc_codegen_llvm/src/llvm/conversions.ts)。npm 套件已包含翻譯結果，無需下載上游原始碼。

## 快速開始

### 用 bunx 執行 Hello World

安裝 Bun 後，可用 `bunx @drxiaozhi/rustc` 直接執行，無需將套件加入專案依賴。先建立 `hello.rs`。

```rust
// hello.rs
fn main() {
    println!("Hello, world!");
}
```

> `v0.1.2` 已支援上例的註解，使用 `0.1.1` 時請省略第一行。

在同一個目錄執行以下指令，分別產生 LLVM IR 和 TypeScript，再用 Bun 執行 `hello.ts`。

```sh
bunx @drxiaozhi/rustc hello.rs --emit=llvm-ir -o hello.ll
bunx @drxiaozhi/rustc hello.rs --emit=ts -o hello.ts
bun hello.ts
```

若已安裝 Clang 和系統連結工具，省略 `--emit` 即可產生執行檔。

```sh
bunx @drxiaozhi/rustc hello.rs
./hello
```

預期輸出為 `Hello, world!`。這是以 Bun 執行的非官方 TypeScript 版 Rust 編譯器。只有 `--emit=ts` 使用 rc2ts 翻譯器，其他編譯輸出由已翻譯的 rustc 處理。

### 取得範例原始碼

使用支援 `--demo` 的 npm 版本時，在任意目錄用 `bunx` 就能列出、查看或儲存套件內的 Rust 範例，無需下載 Git 專案。`--demo-list` 自動列出 `examples/*.rs`。範例有提供說明時，會一併顯示用途、參數與預期輸出。中括號表示預設值，角括號表示必填參數，多行輸出以 ` / ` 分隔。

```sh
bunx @drxiaozhi/rustc --demo-list
bunx @drxiaozhi/rustc --demo-hello
bunx @drxiaozhi/rustc --demo-arithmetic > sum.rs
bunx @drxiaozhi/rustc --demo-control_flow > control_flow.rs
```

也可以把範例直接交給編譯器產生 LLVM IR。

```sh
bunx @drxiaozhi/rustc --demo-control_flow | bunx @drxiaozhi/rustc - --emit=llvm-ir -o control_flow.ll
```

若使用 Git 原始碼，在專案根目錄將 `bunx @drxiaozhi/rustc` 換成 `bun ./rustc.ts`。若使用獨立 AOT 版，則換成 `./rustc`。

`--demo-<檔名>` 將 `examples/` 下對應的 `.rs` 原文寫到標準輸出，保留底線、註解與換行。檔名省略 `.rs`。`--demo` 是 `--demo-hello` 的簡寫。只有用 shell 重新導向或交給下一個指令時才會寫檔或編譯。

### 用管線直接執行範例

管線中，編譯器的輸入檔名 `-` 代表從標準輸入讀取 Rust 原始碼。`--emit=llvm-ir=-` 沿用[官方 rustc 的輸出語法](https://doc.rust-lang.org/rustc/command-line-arguments.html#--emit-specifies-the-types-of-output-files-to-generate)，最後的 `=-` 指定寫到標準輸出。rc2ts 擴充的 `--emit=ts=-` 也遵循這個規則。

**用 Bun 執行 TypeScript**

最後的 `bun -` 會從標準輸入讀取 TypeScript 並執行。整條管線無需 Clang，也不會在工作目錄留下原始碼或執行檔。

```sh
bunx @drxiaozhi/rustc --demo-control_flow | bunx @drxiaozhi/rustc - --emit=ts=- | bun -
```

使用 Git 原始碼或已建置的獨立 AOT 編譯器時，分別使用下列指令。最後一步都需要 Bun。

```sh
bun ./rustc.ts --demo-control_flow | bun ./rustc.ts - --emit=ts=- | bun -
./rustc --demo-control_flow | ./rustc - --emit=ts=- | bun -
```

**用 LLVM 的 `lli` 直接執行 IR**

安裝 LLVM 後，可以省略中間的 `.ll` 檔案。若系統使用帶版本的指令名稱，請將 `lli` 換成例如 `lli-19`。

```sh
bunx @drxiaozhi/rustc --demo-control_flow | bunx @drxiaozhi/rustc - --emit=llvm-ir=- | lli -
```

**用 Clang 將 IR 編譯成執行檔**

```sh
bunx @drxiaozhi/rustc --demo-control_flow | bunx @drxiaozhi/rustc - --emit=llvm-ir=- | clang -x ir - -o demo
./demo
```

兩條 LLVM 管線都可以把前兩個 `bunx @drxiaozhi/rustc` 換成 `bun ./rustc.ts` 或 `./rustc`。使用獨立 AOT 編譯器時，這兩條管線都不需要 Bun。

三種方式都會印出 `fib(20) = 6765` 和 `gcd(1071, 462) = 21`。使用 `bunx` 時，套件版本須包含 `--demo-control_flow`，可先用 `--demo-list` 確認。

### 算術運算

產生執行檔需要 Clang 和系統連結工具。

編譯[加法範例](examples/arithmetic.rs) 時，可同時取得 [TypeScript](examples/arithmetic.ts)、MIR、LLVM IR 和執行檔。

```rust
fn main() {
    let a = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(10);
    let b = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(20);
    println!("{}", a + b);
}
```

```sh
bun ./rustc.ts examples/arithmetic.rs --emit=ts,mir,llvm-ir,link --out-dir build
bun build/arithmetic.ts
./build/arithmetic
```

兩個程式都會印出 `30`。如果只有 Bun，將輸出選項改為 `--emit=ts,mir,llvm-ir`，執行到第二行即可。`--emit=ts` 會把區域宣告與運算式翻成 TS。MIR、LLVM IR 和連結由 TS 版 rustc 處理，兩條路徑的[支援範圍](DEVELOPMENT.md#區域變數與基本運算)仍有差異。

### 用迴圈計算 Fibonacci 與最大公因數

在專案根目錄用同一份[控制流程範例](examples/control_flow.rs) 產生 TypeScript、MIR、LLVM IR 和執行檔。

```sh
bun ./rustc.ts examples/control_flow.rs --emit=ts,mir,llvm-ir,link --out-dir build
bun build/control_flow.ts
./build/control_flow
```

兩個程式都會印出

```text
fib(20) = 6765
gcd(1071, 462) = 21
```

若只安裝了 Bun，改用 `--emit=ts,mir,llvm-ir`，再執行 `bun build/control_flow.ts`。

### 執行時傳入參數

Git 版的範例都接受位置參數。把參數放在產物名稱後面，同一份產物可以重複執行。接續上面的指令，以下兩行都會印出 `fib(10) = 55` 和 `gcd(48, 18) = 6`。

```sh
bun build/control_flow.ts 10 48 18
./build/control_flow 10 48 18
```

只傳 `10` 就能查第 10 項，GCD 仍使用預設值。Fibonacci 從第 0 項開始，接受 0 到 47，超出此範圍的有效 `u32` 會印出範圍提示。缺少參數、整數格式錯誤或超出輸入型別範圍時，該位置使用預設值。其餘數值範例使用 `i32`，請讓中間運算與結果也落在型別範圍內。

| 範例 | 參數與預設值 | 用途 |
|---|---|---|
| `hello` | `world` | 問候指定名字，支援中文與 emoji |
| `arithmetic` | `10 20` | 兩數相加 |
| `control_flow` | `20 1071 462` | Fibonacci 索引及求 GCD 的兩數 |
| `tree` | `5 12 20` | 第一個葉值加倍後求樹的總和 |
| `slices` | `4 13 21` | 第一個值加倍後求切片總和 |
| `pointers` | `5 4 2` | 起始值加上增量後乘以倍率 |
| `drops` | `8 13 5` | 複製座標後修改原本的 x，對照新舊值 |
| `generics` | `20 2` | 第一個值加倍再加第二個值，顯示批次長度 |
| `iterator` | `1 7` | 從起點累加至終點之前，顯示總和與停止位置 |
| `closures` | `2 40 14` | 指定偏移量及兩個輸入，分別加上原偏移量和乘上更新後的偏移量 |
| `dispatch` | `21 8` | 透過兩種實作將第一個值加倍、第二個值加二 |
| `bat` | `<file>` | 為每行文字加上行號 |
| `grep` | `<pattern> <file>` | 列出含指定文字的行與行號 |
| `tokei` | `<file>` | 統計程式碼、單行註解與空白行數 |
| `wc` | `<file>` | 統計行數、單字數、檔案位元組數與最長行的位元組數 |

可在 Git 工作樹一次翻譯整個範例目錄，再選擇執行其中一份。

```sh
bun ./rustc.ts examples --emit=ts --out-dir build/examples
bun build/examples/tree.ts 6 4 2
```

執行 `tree.ts` 會先印出 `🌳 18`，接著印出兩行型別布局。打開 `build/examples/tree.ts` 可看到 `Tree.Branch(left, middle)`、`root.sum()` 和遞迴方法本身。

### 搜尋與統計文字檔

四個單檔工具都讀取執行時指定的 UTF-8 檔案。以下兩個產物都會印出 `1:甲🦀` 和 `3:🦀`。

```sh
printf '甲🦀\r\nbeta\r\n🦀' > input.txt
bun ./rustc.ts examples/grep.rs --emit=ts,llvm-ir --out-dir build
bun build/grep.ts '🦀' input.txt
clang build/grep.ll -o build/grep
./build/grep '🦀' input.txt
```

也可用已包含這些範例的 npm 版本，直接在管線裡執行。

```sh
bunx @drxiaozhi/rustc --demo-wc | bunx @drxiaozhi/rustc - --emit=ts=- | bun - input.txt
```

`grep` 以字面子字串比對，`bat` 為每行加上行號。`wc` 依序印出行數、以 Unicode 空白分隔的單字數、檔案位元組數及最長行位元組數。`tokei` 將去掉開頭空白後以 `//` 起始的行算作註解。四者沿用 Rust `str::lines` 的行尾規則，支援 CRLF 和末行沒有換行的檔案。

### Rust Book 的 minigrep

Git 工作樹內保留了 [Rust Book 第 12 章的原始套件](tests/fixtures/minigrep/)。直接指定 `src/main.rs`，兩條路徑都會讀取同套件的 `src/lib.rs`。原始檔無須修改，也不用安裝 Cargo 或 rustc。

```sh
p=tests/fixtures/minigrep
bun ./rustc.ts "$p/src/main.rs" --emit=ts,llvm-ir --out-dir build/minigrep
bun build/minigrep/main.ts nobody "$p/poem.txt"
clang build/minigrep/main.ll -o build/minigrep/search
./build/minigrep/search nobody "$p/poem.txt"
IGNORE_CASE=1 ./build/minigrep/search NOBODY "$p/poem.txt"
```

三次搜尋都會印出以下兩行。程式以環境變數是否存在決定要不要忽略大小寫，所以 `IGNORE_CASE=0` 和空字串也會啟用。缺少參數或讀檔失敗時，錯誤訊息寫到 stderr，結束碼為 1。

```text
I'm nobody! Who are you?
Are you nobody, too?
```

上面的 `main.ts` 可單獨移動。要保留兩個來源檔的對應關係和具名匯入，可改以目錄為輸入。

```sh
bun ./rustc.ts "$p" --emit=ts --out-dir build/book
bun build/book/src/main.ts nobody "$p/poem.txt"
```

除[同套件的公開函式](DEVELOPMENT.md#文字工具與同套件函式庫)外，現在也能處理部分以 `mod` 宣告的子模組。仍無法建置任意 Cargo 專案。要從管線取得單檔搜尋工具，請用 `--demo-grep`。

### 樹、切片與釋放順序

Git 版可從專案根目錄試跑下列範例。第一行走 TS，第二行用 Clang 連結 LLVM IR。

```sh
bun ./rustc.ts --demo-tree | bun ./rustc.ts - --emit=ts=- | bun -
bun ./rustc.ts --demo-slices | bun ./rustc.ts - --emit=llvm-ir=- | clang -x ir - -o slices
./slices
```

| 範例 | 驗證內容 | 預期輸出 |
|---|---|---|
| [tree](examples/tree.rs) | 借用左右子樹、遞迴方法、enum 解構與欄位布局 | `🌳 42`、`12 4 4`、`24 8` |
| [slices](examples/slices.rs) | 切片走訪、UTF-8 位元組邊界 | `3 42 🌱`、`10 true false` |
| [pointers](examples/pointers.rs) | 透過可變參照和原始指標更新同一個區域變數 | `18` |
| [drops](examples/drops.rs) | 搬移、複製、tuple 解構、正常離開區塊與明確釋放 | 析構順序為 `drop 2`、`drop 3`、`drop 1` |

若 `bunx @drxiaozhi/rustc --demo-list` 已列出這些範例，可把指令中的 `bun ./rustc.ts` 換成 `bunx @drxiaozhi/rustc`。已建立獨立編譯器時也可換成 `./rustc`。

### 泛型與動態分派

在 Git 工作樹試跑。第一條管線執行翻譯出的 TS，第二條把 LLVM IR 交給 Clang。

```sh
bun ./rustc.ts --demo-generics | bun ./rustc.ts - --emit=ts=- | bun -
bun ./rustc.ts --demo-dispatch | bun ./rustc.ts - --emit=llvm-ir=- | clang -x ir - -o dispatch
./dispatch
```

| 範例 | 驗證內容 | 預期輸出 |
|---|---|---|
| [generics](examples/generics.rs) | 自訂 `Option<T>`、`Result<T, E>`、固定長度容器、trait 約束與 `id<T>` 的兩種型別引數 | `🦀 42 2` |
| [iterator](examples/iterator.rs) | 自訂 Iterator、`Self::Item`、`while let` 走訪與狀態更新 | `🌱 21 7` |
| [closures](examples/closures.rs) | 純量環境的 `move` 快照與唯讀借用 | `✨ 42 42` |
| [dispatch](examples/dispatch.rs) | 同一個 `&dyn Score` 函式呼叫兩個實作，TS 保留方法呼叫，LLVM 使用 vtable | `🎯 42 10` |

這些型別和 trait 由範例自行宣告。尚未載入標準庫 prelude，也沒有完整的泛型與借用檢查。可用 `./rustc` 取代 `bun ./rustc.ts` 測試獨立 AOT 版。當 `bunx @drxiaozhi/rustc --demo-list` 已列出上述範例時，也可換成 `bunx @drxiaozhi/rustc`。

## CLI 使用方式

用 `bunx @drxiaozhi/rustc` 加上以下選項。執行 `bunx @drxiaozhi/rustc --help` 可查看完整清單。

`--readme`、`--docs` 和所有 `--docs-xxx` 都固定輸出 ANSI 顏色，透過管線或重新導向也會保留。閱讀長文件可用 `bunx @drxiaozhi/rustc --docs-trans | less -R`。

| 選項 | 目前行為 |
|---|---|
| `--demo-list` | 列出範例選項、來源檔名、用途、預設參數和預期輸出 |
| `--demo-check` | 從 Bun 入口建置暫用的 Native AOT 編譯器並執行[四象限驗收](#發佈前的四象限驗收) |
| `--demo`、`--demo-<檔名>` | 將[範例原始碼](#取得範例原始碼)寫到標準輸出，預設為 Hello World |
| `--build-aot` | 以 Bun Native AOT 在目前工作目錄建立單一 rustc 執行檔 |
| `--help`、`-h` | 列出已支援的選項。無參數也顯示說明 |
| `--readme`、`--docs` | 用 Bun 渲染套件內的 README 和連結 |
| `--docs-dev` | 開發指南（DEVELOPMENT.md） |
| `--docs-trans` | 翻譯紀錄（TRANSPILE.md） |
| `--docs-roadmap` | 開發路線與驗收標準（ROADMAP.md） |
| `--docs-license` | 專案授權和 LICENSE-RUST 內的上游授權全文 |
| `--docs-notice` | 第三方來源與授權聲明（NOTICE.md） |
| `--version`、`-V`、`-vV` | 顯示版本、Bun、平台、JIT 或 Native AOT、內建輸出和 Clang 路徑。`-vV` 另列 host。只檢查工具路徑，不試做連結 |
| `--explain E0004` | 讀取上游錯誤碼說明 |
| `--print` | 支援 `host-tuple`、`target-list`、`cfg`、`crate-name` 和 `file-names` |
| `--emit=ts` | 沿用翻譯器的單檔與整樹規則，預設寫到來源旁或 compiler 對應的 output 路徑 |
| `--keep-going` | 搭配 `--emit=ts` 和來源目錄，跳過未達相似度門檻的檔案並繼續翻譯。只要有失敗仍回傳 1。[整樹翻譯](DEVELOPMENT.md#更新與重新翻譯-rustc) |
| `--emit=llvm-ir`、`mir`、`dep-info`、`metadata` | 從 TS 版 rustc 的單一輸入產生 IR、MIR 文字、依賴或 bin crate 的空 metadata 檔 |
| `--emit=link`、`asm`、`obj`、`llvm-bc` | TS 版 rustc 產生 IR，再用 Clang 連結或產生對應檔案 |

支援重複 `--emit`、逗號清單和 `--emit=種類=路徑`。以 `-` 讀標準輸入，以 `-o -` 或 `--emit=llvm-ir=-` 寫標準輸出。預設執行檔位於目前工作目錄，不會自動執行。使用 `-o` 指定檔名，或用 `--out-dir` 指定目錄。

這個 CLI 支援 rustc 的部分參數。限 `--crate-type=bin`，支援 `--crate-name`、`-O`、`-C opt-level`、`-C extra-filename`、`-C overflow-checks` 和 `-C debug-assertions`。`--edition` 檢查年份，尚未切換完整語言版本語意。MIR 文字與 cfg 資訊反映此實作支援的子集。指定 `--target` 或最佳化 LLVM IR 時也需要 Clang。跨目標連結需有目標平台的系統函式庫與連結器。未實作的選項會報錯，不呼叫系統 rustc。`bun run rc2ts` 保留原翻譯器用法。

### 從原始碼執行

頂層 [rustc.ts](rustc.ts) 是唯一的 CLI 入口。在專案根目錄使用 `bun ./rustc.ts` 或 `bun run rustc`。

```sh
bun ./rustc.ts --help
bun ./rustc.ts --version
bun ./rustc.ts --readme
bun ./rustc.ts examples/hello.rs
./hello
bun ./rustc.ts examples/hello.rs --emit=llvm-ir -o hello.ll
bun ./rustc.ts examples/hello.rs --emit=mir,asm,obj --out-dir build
bun ./rustc.ts examples/hello.rs --emit=ts -o build/hello.ts
```

需要更新上游時，請見[更新與重新翻譯 rustc](#更新與重新翻譯-rustc)。

## Native AOT 建立獨立的 rustc

`--build-aot` 使用 Bun 的 [Native AOT](https://bun.com/docs/compiler/aot)（`bun compile --aot`），目前仍是實驗功能。下表列出已驗證過的 Bun 版本。Linux ARM64 的 Bun 1.5.0 Canary 也通過了[控制流程驗收](DEVELOPMENT.md#控制流程與函式)，JIT 與獨立 AOT 編譯器產生的 MIR 和 LLVM IR 逐位元組相同。可用 `bun --revision` 查看完整版本。

| 建置環境 | 已驗證版本 | 早期驗證 |
|---|---|---|
| Linux ARM64（PRoot） | `1.5.0-canary.1+086e1593d` | `1.4.6-canary.1+25c4fca9e` |
| Android ARM64（Termux） | `1.5.0-canary.1+086e1593d` | `1.4.6-canary.1+eaeb8564c` |

建置前會以 `bun compile --help` 檢查 `--aot` 和 `--asset`。若缺少這些功能，請換用支援兩者的版本，例如上表的 Bun 1.5.0 Canary。較早的 Canary 只要提供所需功能也能嘗試建置。

在希望存放執行檔的目錄執行以下指令。若已有同名 `rustc`，CLI 會先在標準錯誤印出將被替換的完整路徑，然後繼續建置，不會等待確認。若想保留舊檔，請先換到其他目錄。建置失敗時會保留舊檔。

```sh
bunx @drxiaozhi/rustc --build-aot
./rustc hello.rs --emit=llvm-ir -o hello.ll
./rustc hello.rs --emit=ts -o hello.ts
./rustc hello.rs
./hello
```

若已安裝本套件並確認 `rustc` 指向這個 CLI，也可單獨執行 `rustc --build-aot`。從原始碼操作時可用以下方式。

```sh
bun ./rustc.ts --build-aot
./rustc examples/hello.rs --emit=llvm-ir -o hello.ll
clang hello.ll -o hello
./hello
```

建置使用目前的 `output/`，不會重新翻譯上游。成功後會替換工作目錄的同名 `rustc` 檔案。執行檔適用於建置主機的平台及架構，內含 TS 版 rustc、`--emit=ts` 翻譯器、Rust 範例、所有 `--docs` 文件、授權與錯誤碼說明。移走後可獨立產生 LLVM IR，無需另外安裝 Bun。產生機器碼及連結仍需 Clang。重新建置請從原始碼或已安裝的 Bun 套件執行。Termux 的獨立執行測試見[在 Android 容器驗證](DEVELOPMENT.md#在-android-容器驗證)。

## 目前進度與限制

### 發佈前的四象限驗收

在專案根目錄執行 `bun ./rustc.ts --demo-check`，或用已包含這個選項的 npm 版本執行 `bunx @drxiaozhi/rustc --demo-check`。需要支援 Native AOT 的 Bun、Clang 和系統連結工具。

這個指令會在暫存目錄建置一份獨立編譯器，掃描 `examples/*.rs`，逐位元組比對 JIT 與 AOT 產生的 TS、LLVM IR。每份產物都會執行範例尾端的 [`@case` 測資](DEVELOPMENT.md#新增可執行範例)，包括位置參數、輸入檔與預期 stdout。沒有測資的新檔案則以無參數執行，交叉比對四份輸出。最後顯示通過數及總數。任何一項失敗或缺少必要工具而跳過，結束碼都非零。獨立執行檔缺少 JIT 原始碼入口，請由 Bun 啟動這項檢查。

**公開宣稱支援的功能必須在四個象限全部通過。** JIT 和 AOT 指執行編譯器的方式。每個象限都使用同一份 Rust 原始碼，並執行產物核對結果。

| 編譯器入口 | `--emit=ts` | `--emit=llvm-ir` |
|---|---|---|
| Bun JIT | ① 產生 TS，用 Bun 執行 | ② 產生 IR，用 Clang 連結並執行 |
| 獨立 Native AOT | ③ 產生 TS，用 Bun 執行 | ④ 產生 IR，用 Clang 連結並執行 |

[Hello World](examples/hello.rs)、[加法](examples/arithmetic.rs)、[Fibonacci 與 GCD](examples/control_flow.rs)、[資料結構](#樹切片與釋放順序)、[泛型範例](#泛型與動態分派)和[文字檔工具](#搜尋與統計文字檔)都是固定驗收範例。發佈前使用打包後的 npm 套件在 [bunproot 隔離環境](DEVELOPMENT.md#在-android-容器驗證)重跑，另驗證兩個來源檔的 [minigrep](#rust-book-的-minigrep)。完整判準見 [ROADMAP](ROADMAP.md#品質門檻)。

每份範例還須符合 [TS 結構與整檔門檻](ROADMAP.md#ts-翻譯必須保留原始結構)。目前範例整檔相似度為 60.04% 至 78.28%，TS 產物均為 AOT 0 causes。[查看逐檔結果與限制](TRANSPILE.md#範例直接翻譯驗收)。

### 共同支援範圍

- 同一檔案內的 `fn main()`、純量函式、互相呼叫與遞迴，使用尾端運算式或 `return` 回傳。
- `let`、`let mut`、基本型別註記、遮蔽、重新賦值、四則運算、餘數、比較與布林短路。整數範圍受 TS 的安全整數限制。
- `if`、`else if`、`else`、`while`、`loop`、無標籤的 `break` 和 `continue`。函式尾端的純量 `match` 可使用整數與布林常值、`|` 和末尾的 `_`。詳見[驗收步驟與限制](DEVELOPMENT.md#控制流程與函式)。
- `print!`、`println!`、`eprint!`、`eprintln!` 的基本字串格式，包含 `{}`、`{0}` 和 `{name}`。
- 局部 struct、tuple、固定陣列、可靜態判定的 enum 變體、常值切片和正常離開作用域的 Drop。TS 保留物件與方法，LLVM 對區域物件採純量替換。尚無完整借用檢查或通用記憶體模型。詳見[實作範圍](DEVELOPMENT.md#資料結構與記憶體)。
- 單檔泛型函式、局部泛型資料、`const N: usize`、受限的 trait 與關聯型別、非逃逸 closure、單一 i32 欄位的動態分派。缺少必要實作時回報 `E0277`。詳見[泛型的實作範圍](DEVELOPMENT.md#泛型與單態化)。
- 命令列工具可用 `env::args()`、`nth`、參數向量的索引與切片、`process::exit`，以及回傳 `Result<(), Box<dyn Error>>` 的入口和部分 `?` 傳遞。支援同套件的函式庫與 `mod` 子模組。
- `fs::read_to_string` 和 `fs::read` 讀取整份檔案。`File::open` 搭配 `BufReader` 可逐行或逐位元組讀取。文字讀取嚴格檢查 UTF-8，字串長度以位元組計算。另有 `Path`、`fs::metadata`、`Vec` 和 `VecDeque` 的常用操作。
- 文字處理包含 `lines`、`enumerate`、`contains`、`to_lowercase`、`trim`、`trim_start`、`starts_with`、`split_whitespace().count()` 和 `chars().map(f).collect()`。數值工具可用受限的 `f64` 解析與小數格式、單一 `Ord` 整數泛型及可變切片的 `swap`。詳見[命令列工具的驗收範圍](DEVELOPMENT.md#命令列工具的驗收範圍)。

**部分支援**　目前只有 TS 路徑可使用 `.pow()`、`.powi()`、`.powf()`。位元運算、寬整數和完整格式指令仍有兩路差異，尚未全面通過四象限驗收。詳見[兩條路徑的差異](DEVELOPMENT.md#單檔與整樹共用的函式規則)。

在上述語法範圍內，編譯器支援一般註解 `//`、`/* … */`、外層文件註解 `///`、`/** … */`，以及內層文件註解 `//!`、`/*! … */`。區塊可巢狀，字串中的註解符號會原樣保留。文件註解會成為 AST 屬性，尚未提供 rustdoc 或完整 lint。`--emit=ts` 翻譯 Hello World 時會略過註解。詳見[註解與 UTF-8 測試](DEVELOPMENT.md#註解與-utf-8)。

最近一次 ARM64 和 x64 目標設定的整樹翻譯各處理 2,277 個 Rust 檔案。**1,139 個整檔通過**，1,138 個原始分達標，1 個經人工核准使用對照分。通過檔案中有 5 個只含文件註解，1 個只列出私有子模組。未翻譯的 1,138 個檔案中，4 個由 `cfg` 停用，8 個未達相似度門檻，1,126 個仍有語法或依賴問題。另有 **106 份 `.partial.ts` 局部翻譯**，涵蓋從入口、解析、型別檢查到 MIR 和 LLVM 產碼的部分上游邏輯。詳見[整樹翻譯進度](TRANSPILE.md#整樹翻譯進度)。

上述完整稽核已通過 **50.02%** 的檔案。後續加入 `fatal_error.rs`，兩個目標都已生成 1,140 份（50.07%），這批檔案占 Rust 原始碼實體行數的 14.87%，含空行與註解。最新一輪整樹稽核尚待完成，詳見[階段驗證](DEVELOPMENT.md#1140-份整檔產物的階段驗證)。目前仍無法編譯 rustc 自己。

其中 [`rustc_target/src/spec/targets`](output/rustc_target/src/spec/targets) 的 **346 份目標設定已全部翻譯**，可以在 Bun 中建立、讀取及比較設定。實際產生各平台機器碼還需要相對應的後端、工具鏈和執行環境。驗證範圍見[目標設定測試](DEVELOPMENT.md#合併執行目標設定)。

## 編譯流程

```text
hello.rs → rustc.ts
           ├── --emit=ts       → rc2ts 翻譯器 → hello.ts
           └── 編譯 Rust       → rustc_driver → HIR → THIR → MIR → LLVM IR
                                                                   ├── --emit=llvm-ir → hello.ll
                                                                   └── 預設使用 Clang → hello
```

[頂層 CLI](rustc.ts) 將一般編譯交給翻譯後的 [rustc 入口](output/rustc/src/main.partial.ts)。[driver](output/rustc_driver_impl/src/lib.partial.ts) 負責建立編譯設定、控制各階段與回傳退出碼。[相容層](src/driver-interface.ts) 串接現有的 [Query 與編譯核心](src/rustc.ts)。各階段的檢查方式見[開發指南](DEVELOPMENT.md#用翻譯後的-rustc-編譯-hello-world)。

## Roadmap

最終目標是讓 TypeScript 版 rustc 編譯官方 Rust 編譯器，再由產生的原生 rustc 完成自舉。

[Phase 1 至 5](ROADMAP.md#里程碑) 已完成最小路徑，涵蓋 Hello World、基本運算、函式、控制流程、[區域資料結構](ROADMAP.md#phase-4)與[泛型、trait 及單態化](ROADMAP.md#phase-5)。接下來的 [Phase 6](ROADMAP.md#phase-6) 聚焦跨檔案與跨 crate 編譯。

## 專案目標

- **TS 翻譯保留 Rust 原始結構**。禁止把編譯器降階結果當成 TS 原始碼翻譯。所有範例逐檔檢查 ≥ 60% 相似度及 AOT 0 causes。原生標準庫實作可排除，呼叫端仍須計入。

- **支援範圍必須對稱**。新功能須通過[四象限驗收](#發佈前的四象限驗收)才能宣稱支援。已宣稱支援的功能有任何一格退步，就暫停發佈。
- **跨 CPU 架構支援**。ARM64 和 x64 都要能使用翻譯器。預設依 Bun 執行環境選擇 Rust 的目標架構，並讓兩種架構的匯入與條件編譯各自接受測試。
- **必須用純 Bun 實作從 `.rs` 到 `.ts` 的完整翻譯流程**，從解析 Rust 原始碼到產生 TypeScript 都不得依賴 Cargo、rustc 或其他外部工具。
- **UTF-8 與 emoji 支援列為最高優先**。翻譯器和翻譯後的 rustc 都必須保留中文、emoji（含膚色修飾符與零寬連接符組成的序列）等 Unicode 內容。遵循 Rust 語意，以 UTF-8 位元組計算位置與長度，按 Unicode 純量值迭代 `char`。位元組搜尋須支援所有 `u8` 值，字串切片須檢查 UTF-8 字元邊界。不得為了 AOT 效能或相似度而將支援範圍縮限為 ASCII。
- **忠實翻譯 rustc 核心演算法**。保留 Rust 名稱、型別、控制流程與呼叫形式，缺少的型別優先以 TypeScript 的 `type` 補足。完整翻譯與局部翻譯分別以整檔及對應片段檢查相似度，門檻為 60%。原始分無法達標時，只有[逐案人工核准](ROADMAP.md#低分時逐案人工審核)的產物能以字典對照分驗收，原始分仍保留。
- **主機端優先使用 Bun 內建 API**。集合、檔案、記憶體管理和工具調度可由[相容層](src/compat.ts)或原生 API 實作，依語意與效能驗收，無需比對原始碼相似度。目標程式使用的標準庫則規劃直接編譯官方 Rust 來源。詳見[實作策略](ROADMAP.md#實作策略)。
- **以 Bun Native AOT 最佳化編譯路徑**。用 `bun compile --no-script --explain=json` 檢查翻譯產物與編譯核心，要求 `causes = 0`。翻譯器、完整 CLI 和主機端實作分開評估，詳見[品質門檻](ROADMAP.md#品質門檻)。

## 更新與重新翻譯 rustc

更新時整包替換 Git 專案中的 `compiler/`。先將翻譯結果寫入暫存目錄，避免清除編譯器需要的既有產物。

```sh
bun ./rustc.ts compiler/ --emit=ts --out-dir build/preview
```

目前整樹翻譯會列出尚未支援的檔案並回傳狀態碼 1。重建前請閱讀[依賴設定與產物清理規則](DEVELOPMENT.md#更新與重新翻譯-rustc)。

- [開發指南](DEVELOPMENT.md) 收錄翻譯器測試、編譯流程、模組解析、跨架構驗證與 AOT 檢查。
- [翻譯問題紀錄](TRANSPILE.md) 收錄歷史進度、遇到的困難、候選方案和驗證結果。

## 授權

rc2ts 翻譯器與本專案原創內容採用 [MIT 授權](LICENSE)，Copyright (c) 2026 Dr. John (醫者小智)。

`compiler/` 來自 [Rust 專案](https://github.com/rust-lang/rust)，著作權屬於 The Rust Project Contributors。`output/` 中由這些原始碼翻譯而來的內容也保留上游授權。除個別檔案另有標示外，可選用 [MIT](LICENSE-RUST/LICENSE-MIT) 或 [Apache 2.0](LICENSE-RUST/LICENSE-APACHE)。詳見 [Rust 著作權聲明](LICENSE-RUST/COPYRIGHT)。

完整的逐項來源、LLVM 衍生檔案、標準函式庫巨集以及 `object` 和 `rustc-hash` 的授權請見 [NOTICE.md](NOTICE.md)。
