# rc2ts 開發指南

[回到 README](README.md) · [開發路線圖](ROADMAP.md) · [翻譯問題紀錄](TRANSPILE.md)

以下指令從 Git 專案根目錄執行。npm 套件不含 `compiler/`，涉及上游原始碼的範例請使用 Git 工作副本。

| 開發工作 | 相關章節 |
|---|---|
| 更新上游 | [重新翻譯](#更新與重新翻譯-rustc)、[來源快取](#從鎖定檔建立獨立的原始碼快取)、[翻譯門檻](#翻譯遇到阻礙時) |
| 驗證翻譯器 | [單檔測試](#單檔翻譯器的基本測試)、[整樹進度](TRANSPILE.md#整樹翻譯進度) |
| 追蹤編譯流程 | [Hello World](#用翻譯後的-rustc-編譯-hello-world)、[區域變數與基本運算](#區域變數與基本運算)、[控制流程與函式](#控制流程與函式)、[資料結構與記憶體](#資料結構與記憶體)、[泛型與單態化](#泛型與單態化)、[HIR](#檢查-hir)、[THIR](#檢查-thir)、[MIR](#檢查-hello-world-的-mir)、[詞法解析](#單獨檢查詞法解析) |
| 檢查名稱解析 | [模組與匯入](#rust-模組與匯入)、[回呼](#重跑回呼路徑抽查)、[匯入稽核](#稽核匯入)、[程序巨集](#程序巨集與名稱解析) |
| 驗證平台差異 | [跨作業系統](#跨作業系統查詢)、[ARM64 與 x64](#arm64-與-x64) |

## 翻譯遇到阻礙時

先依 [ROADMAP 的實作策略](ROADMAP.md#實作策略) 判斷要保留的行為，再依[品質門檻](ROADMAP.md#品質門檻)驗收。分類的單位是程式碼的職責。例如名稱解析器可以用 `Map` 儲存候選，但可見性、優先序與歧義診斷仍需忠實翻譯。

### 忠實翻譯的整檔與片段

1. 先驗證語意與嚴格型別檢查。優先改善共用翻譯邏輯，保留原始結構、呼叫位置與跨架構行為。
2. [相似度檢查](src/similarity.ts) 排除雙方的註解、空白和 Rust 的外部屬性 `#[...]`、內部屬性 `#![...]`，保留字面值內容。分數為 1 減去 Levenshtein 編輯距離除以正規化後較長一方的長度。屬性仍須依語意處理。整檔和對應片段分開記錄，低於 60% 時停止寫入該翻譯單位。
3. 以相同來源和等價測資執行 Bun Native AOT，檢查 `--explain=json`。翻譯產物和整合編譯核心要求 `causes = 0`。記錄動態查名、未知呼叫及執行期檢查，分開計算測試程式的成本。
4. 在同時達標的候選中自動擇優。若沒有候選達標，暫停該項，在 [TRANSPILE.md](TRANSPILE.md) 列出原始碼、候選寫法、分數、AOT 差異、語意限制和推薦理由，等選定方案後再繼續。不可因分數太低就把核心規則移入相容層。

### 相似度的人工審核與重審

1. 先跑[整樹稽核](tests/translation-audit.ts)。`rawScore` 是依原本算法得到的分數，原始分達標即採用。試過可行的通用寫法仍無法達標時，提供原始碼與候選對照、各自分數、型別及執行測試、AOT 結果。
2. [對照算法](src/similarity-review.ts) 目前只辨認同名單元結構與無欄位類別組成的檔案。在宣告位置對照 `pub` 與 `export`、`struct` 與 `class`。保留可見性限制 `(crate)`、分號與大括號的差距。不能移除 import、替換字串、任意對應 enum 與 type，或藉此免驗證跨 crate 的可見性。
3. 稽核 JSON 中，候選的 `review.comparedScore` 只供比較。須經維護者明確核准，才將 `review` 中的 `file`、`rules`、`sourceHash` 和 `outputHash` 四欄記入[核准紀錄](src/similarity-reviews.json)，並在 [TRANSPILE.md](TRANSPILE.md) 記理由。路徑相對於來源樹，兩個 SHA-256 摘要分別使用解碼後的完整 Rust 文字與翻譯器輸出的完整 TS 文字，含原有註解，不含寫檔時才加上的產生器標頭。
4. 重跑稽核。只有完全相符的紀錄才會顯示 `review.approved` 為 true 並以對照分作為 `score`，門檻仍是 60%。`reviewed` 計入通過 AOT 的核准檔案。其他低分檔案繼續阻擋。更新上游或翻譯器後若摘要改變，不可自行刷新核准紀錄。原始分已達標時不再需要對照。

### 範例整檔與結構驗收

執行 `bun tests/example-audit.ts` 掃描所有 `examples/**/*.rs`。每份以完整 Rust 與 TS 計分，僅扣除標準正規化項目和可精確辨認的[原生標準庫實作](src/argument-prelude.ts)。型別宣告、使用者方法和布局查詢表都計入。整樹與單檔翻譯共用 [translate](src/translate.ts)。目錄模式會逐檔檢查分數，單檔模式只對上游來源自動執行相似度門檻。

[稽核工具](tests/example-audit.ts) 讀取 Bun 建置的模組依賴清單。若 TS 入口可到達 `aggregate.ts`、`generics.ts`、`interface.ts` 或 `rustc.ts`，或任一檔案低於 60%，整批檢查回傳非零狀態。[隔離測試](tests/release-android.sh) 核對兩個容器實際產生的 TS，分別用檔案和 stdin 執行，再對相同的 TS 逐檔測試 AOT。

此檢查能攔下已知的降階路徑。新規則仍須逐項確認型別、方法、呼叫關係及控制流程保留，並另驗 AOT 0 causes 和四象限。禁止以展開後的中間程式當作 Rust 比對基準。詳見 [ROADMAP](ROADMAP.md#ts-翻譯必須保留原始結構)。

### 主機端 API 與直接編譯的來源

- 手寫相容層與主機端工具不套用相似度檢查。先定義同步或非同步行為、錯誤、資源生命週期與 Unicode 邊界，再以等價測資比較 Bun 原生 API 和替代實作。相容層以 0 causes 為最佳化目標，工具優先測量熱路徑。
- 翻譯器與包含翻譯器的完整 CLI 分開記錄 AOT 結果，不要求零 causes。這不會放寬翻譯產物和編譯核心的驗收條件。
- 交由 TS rustc 直接編譯的標準庫和第三方 Rust 來源，以目標 ABI、連結和執行測試驗收。若另有從這些來源忠實翻譯的 TS 片段，仍按片段驗收。

以上是開發時的選擇與驗收流程。目前翻譯器不會自動將低分檔案改用 Bun 實作。未實測的項目需明確標示，每個小階段驗證後提交。

### 批次驗證通用規則

先將一批原始碼交給同一套翻譯器，依失敗原因分組。修正語法、名稱解析或輸出規則後，使用相同來源與選項重跑。比較逐檔結果，確認既有通過項目沒有退步。檔名只負責模組解析、輸出位置與報告識別。避免針對個別檔名、範例內容或特定常數選用翻譯規則。

以下第一行只需要專案內的 `compiler/`。第二組需先準備[來源快取](#從鎖定檔建立獨立的原始碼快取)，把 `cache` 設為快取路徑。

```sh
bun tests/translation-audit.ts compiler/
bun tests/translation-audit.ts compiler/ --target-os=linux --arch=arm64 --json \
  --compiler-targets --test-entry=rustc_pattern_analysis/tests/intersection.rs \
  --library=../rust/library --registry="$cache" --lockfile=../rust/Cargo.lock \
  --lockfile=compiler/rustc_codegen_gcc/Cargo.lock \
  --lockfile=compiler/rustc_codegen_gcc/build_system/asm-tester/Cargo.lock \
  --lockfile=compiler/rustc_codegen_cranelift/Cargo.lock \
  --macro-env=CFG_RELEASE="$(cat ../rust/src/version)" \
  --macro-env=CFG_RELEASE_CHANNEL="$(cat ../rust/src/ci/channel)" > report.json
```

只看每份檔案的第一個錯誤會低估重疊的問題。可以執行 `bun tests/translation-gaps.ts compiler/ --arch=arm64`，也可以將上面第二行的 `translation-audit.ts` 換成 `translation-gaps.ts`，保留同一批來源和選項，另存為 `gaps.json`。

[共同缺口檢查](tests/translation-gaps.ts) 在暫存目錄完成整樹翻譯，再逐一探測未支援檔案的宣告與方法。探測會保留相關匯入群組、萬用匯入及簽名用到的本地型別。同一檔案可能有多種原因，無法拆分或讀取的檔案記入 `scanErrors`。

| 欄位 | 如何解讀 |
| --- | --- |
| `counts.emitted` | 通過翻譯和相似度的整檔數，尚未驗 AOT |
| `items`、`members` | 分別統計頂層宣告與 impl、trait 裡的成員，兩組可能重疊 |
| `multiple` | 在這組探測中出現至少兩類錯誤的檔案數 |
| `ranked` 裡的 `files`、`only`、`probes` | 遇到這類錯誤的檔案數、只觀察到這類錯誤的檔案數、出現次數 |
| `imports.compared`、`unblocked`、`regressed` | 改以用到的具名匯入重測的次數、因此成功的次數、因此失敗的次數 |

主要統計使用完整匯入群組。若一個群組同時匯入了其他宣告用到的名稱，工具會另做一次對照，把結果放在這項的 `focused` 中。這只針對私有具名匯入，保留別名、萬用匯入、`as _`、原始識別字和 `self` 匯入。`focused` 成功只表示有機會縮小相依範圍，還要到原本的整檔查明該名稱的用途。

拆開後的作用域、相依宣告與整檔可能不同，一個方法也可能先卡在外層的 impl 宣告。因此 `only` 不能預測能新增幾份整檔。這些探測沒有寫入 `output/`，也不計入翻譯進度。最終以整樹稽核及實際行為測試為準。

[批次檢查](tests/translation-audit.ts) 在獨立暫存目錄呼叫 `translateTree`。低分單位會被攔下，其餘檔案繼續檢查。對每份整檔產物，使用本次產生的路徑設定與 Bun Native AOT 的 `--explain=json` 建置探針。`--arch` 選擇 Rust 的 cfg，AOT 使用執行 Bun 的主機。檢查過程不執行產物，不覆寫 `output/`。

JSON 的 `files` 逐檔列出 `unsupported`（語法或依賴）、`inactive`（[cfg 關閉全部程式內容](TRANSPILE.md#通用翻譯器--目標平台的-cfg-關閉整段程式)，列為未翻譯）、`similarity`（低於 60%）、`build`（建置或報告錯誤）、`causes`（非零）或 `passed`（兩項均通過）。`groups` 歸納各檔最先遇到的語法或依賴錯誤。同一檔可能還有其他未到達的問題。空樹或任何一檔未通過都會回傳 1。行為回歸、嚴格型別檢查和局部翻譯仍需分別驗證。

要同時核對整檔數與原始碼行數，在專案根目錄用上面的 `report.json` 統計。只有 `passed` 的 Rust 檔案計入分子，分母涵蓋本次掃描的全部 `.rs`。行數包含空行和註解，最後一行沒有換行符號也計為一行。這能看出小檔案對進度的影響，局部翻譯和輔助宣告不會重複計入。

```sh
bun -e '
const {files} = await Bun.file("report.json").json()
let done = 0, lines = 0, total = 0
for (const {file, status} of files) {
  const s = await Bun.file("compiler/" + file).text()
  const n = s.split("\n").length - Number(!s || s.endsWith("\n"))
  total += n
  if (status === "passed") {
    done++
    lines += n
  }
}
const share = (a, b) => `${a}/${b} (${(100 * a / b).toFixed(2)}%)`
console.log(share(done, files.length), "files,", share(lines, total), "lines")
'
```

## 更新與重新翻譯 rustc

頂層的 `compiler/` 原樣保留上游 Rust 的整個 `compiler/` 目錄。上游更新時，整包替換這個目錄。先用另一個目錄檢查翻譯結果，避免清除現有產物。

```sh
bun ./rustc.ts compiler/ --emit=ts --keep-going --out-dir build/preview
```

預設遇到低於 60% 的檔案或相依投影即停止，整批不寫入。目錄模式可加 `--keep-going`。獨立檔案分批平行讀寫，模組解析共用同一份索引並依序確認相依關係。低分檔案、無法翻譯的檔案與缺少必要相依的檔案都會列在 stderr，其他通過相似度的檔案照常輸出。有任何失敗便回傳 1。完整重建會清除失效的舊產物。此選項不略過 I/O 錯誤，也不執行 AOT 驗收。發佈前仍須跑[批次檢查](tests/translation-audit.ts)。

要寫入 `output/`，先準備[整樹翻譯的來源快取](#從鎖定檔建立獨立的原始碼快取)並設定 `cache`。下列指令與[整樹稽核](#批次驗證通用規則)使用相同的來源、測試入口和 Linux ARM64 設定。

```sh
bun run rc2ts --keep-going --target-os=linux --arch=arm64 \
  --compiler-targets --test-entry=rustc_pattern_analysis/tests/intersection.rs \
  --library=../rust/library --registry="$cache" --lockfile=../rust/Cargo.lock \
  --lockfile=compiler/rustc_codegen_gcc/Cargo.lock \
  --lockfile=compiler/rustc_codegen_gcc/build_system/asm-tester/Cargo.lock \
  --lockfile=compiler/rustc_codegen_cranelift/Cargo.lock \
  --macro-env=CFG_RELEASE="$(cat ../rust/src/version)" \
  --macro-env=CFG_RELEASE_CHANNEL="$(cat ../rust/src/ci/channel)"
```

完整掃描會把 `compiler/rustc_error_codes/src/error_codes/E*.md` 原樣同步到 `output/` 對應位置，供 `--explain` 和 `--build-aot` 使用。這些文件不計入翻譯成功數。局部翻譯的 `.partial.ts` 和標準庫巨集資料由各自的產生器重建。

`output/` 直接對應 `compiler/` 下的相對路徑。每個翻譯成功的 `.rs` 會產生一個同名 `.ts`。例如：

```text
compiler/rustc_lexer/src/lib.rs  →  output/rustc_lexer/src/lib.ts
compiler/rustc/src/main.rs       →  output/rustc/src/main.ts
```

這些路徑示範命名規則。目前通用批次模式尚未完整翻譯這兩個檔案。Hello World 使用的入口片段可用下方的專用指令重建。批次模式會建立對應目錄，逐檔列出未支援的語法，繼續處理其他檔案，最後只要有失敗就回傳狀態碼 1。來源消失或無法再翻譯時，會清除帶有 rc2ts 產生標記的舊輸出。請將手寫的相容程式碼放在 `src/`，讓 `compiler/` 和 `output/` 都可整包替換。

## 單檔翻譯器的基本測試

只需安裝 Bun，無須安裝 Rust 工具鏈或第三方套件。在專案根目錄執行第一行翻譯，再用第二行執行結果。

```sh
bun run rc2ts tests/fixtures/hello.rs
bun tests/fixtures/hello.ts
```

單檔模式下，`compiler/` 內的來源預設輸出到 `output/` 的對應位置，其餘來源預設在原檔旁產生同名的 `.ts`。也可以用第二個參數指定路徑。成功翻譯會覆寫既有的輸出檔。

```sh
bun run rc2ts tests/fixtures/hello.rs output.ts
```

### 輸入 `tests/fixtures/hello.rs`

```rust
fn main() {
    println!("Hello, world!");
}
```

### 輸出 `tests/fixtures/hello.ts`

```ts
function main() {
    console.log("Hello, world!");
}

main();
```

Rust 會自動執行入口函式，TypeScript 需要在檔案末尾呼叫 `main()`。兩者執行後都會印出 `Hello, world!`。對有 crate 資訊的來源，翻譯器只在執行檔入口補上呼叫，函式庫和巢狀模組可以有自己的 `main` 而不自動執行。

### 執行時參數

[範例參數表](README.md#執行時傳入參數)列出位置與預設值。目前支援 `std::env::args().nth(index)` 後接以下兩種呼叫鏈。

- `.and_then(|s| s.parse::<i32>().ok()).unwrap_or(default)`，也可明列 `u32`。整數只接受十進位數字及合法的前置正負號。
- `.as_deref().unwrap_or("world")`，在輸出時使用 UTF-8 字串。空字串與缺少參數有不同語意。

[相容層](src/std-args.ts)從 `Bun.argv` 取得 TS 程式的參數。[LLVM 路徑](src/program-args.ts)從目標程式的 `main(argc, argv)` 取得參數，產物不依賴 Bun。兩條路徑都在執行時讀取參數。目前僅支援上述組合，尚未提供通用的 `Args` 迭代器、`FromStr` 或完整的目標標準庫。

[回歸測試](tests/arguments.test.ts)按 [ROADMAP](ROADMAP.md#標準庫有兩種用途) 額外比對每個範例的 `main`。這項參數測試不能代替整檔驗收。另以 [Phase 3 固定輸入](tests/fixtures/control_flow.rs) 保留遞迴 Fibonacci 驗證。

### 單檔與整樹共用的函式規則

[項目翻譯器](src/items.ts) 先收集模組中的函式簽名，再翻譯各函式。`fn`、`pub fn` 與 `main` 共用[純量運算式與區塊規則](src/scalar-block.ts)。函式可呼叫同一模組中稍後宣告的純量函式。支援 `let`、`let mut`、型別註記、變數遮蔽、重新賦值、整數與浮點四則、餘數、次方方法、比較、布林短路、括號和尾端回傳式。缺少的基本型別會在需要時補上 `type i32 = number;` 等宣告。

`println!` 等輸出巨集支援 `{}`、`{0}`、`{name}`、具名引數及 `{{`、`}}`。重複或調換欄位時，明列的引數依原始順序各求值一次。輸出保留 UTF-8、emoji、Rust 原始字串與跳脫。範例可用以下指令直接執行。

```sh
bun ./rustc.ts examples/arithmetic.rs --emit=ts -o build/arithmetic.ts
bun build/arithmetic.ts
```

上面這條路徑只需要 Bun。它將整數表示為安全範圍內的 JS `number`，尚未實作完整型別推導、各種整數寬度的執行期溢位檢查、帶標籤的迴圈或完整的格式化規格。下方 [Phase 2 的功能表](#區域變數與基本運算) 描述 TS 版 rustc 的編譯路徑。

| Rust 算式 | `--emit=ts` | TS 版 rustc 產生 LLVM IR 或執行檔 |
|---|---|---|
| 整數 `+ - * / %` | 支援安全整數子集，整數除法向零截斷 | 支援，含整數寬度與溢位檢查 |
| 浮點 `+ - * / %` | 支援 `f32` 和 `f64`，`f32` 的中間結果按單精度捨入 | 支援 `f32` 和 `f64` |
| 整數 `2_i32.pow(3)` | 支援，指數為 `u32`，檢查次方結果的整數範圍 | 尚未支援 |
| 浮點 `2.0_f64.powi(3)`、`2.0_f64.powf(3.0)` | 支援 `f32` 和 `f64`。`powi` 的指數為 `i32`，`powf` 的指數與底數同型別 | 尚未支援 |
| 整數 `2 ^ 3` | 尚未支援 | 位元互斥或（XOR），結果為 `1` |

Rust 的數字可以直接呼叫方法。若 `x` 的型別是 `i32`，`x.pow(3)` 與 `i32::pow(x, 3)` 等價。`2_i32` 明確指定常值的型別，省略後若無法推斷型別，`2.pow(3)` 會得到 `E0689`。表中的三個次方算式由官方 rustc 編譯後都得到 `8`。在目前兩條路徑都支援的整數運算中，`-17 / 3` 得到 `-5`，`-17 % 3` 得到 `-2`。

`--emit=ts` 目前辨識點號呼叫。可用型別註記、數值後綴或已知函式回傳型別指定底數型別。`-2_i32.pow(2)` 是 `-4`，`(-2_i32).pow(2)` 是 `4`。支援的整數型別有 `i8`、`i16`、`i32`、`u8`、`u16`、`u32`、`isize` 和 `usize`，仍受 JS 安全整數範圍限制。浮點運算使用 Bun 的數學函式，末位精度可能與官方 rustc 有差異。

兩個獨立程式各自宣告 `main`。若要一次對兩個示範執行 `bun check`，可明確指定每檔為獨立模組，並使用內建的 `console` 型別。

```sh
bun check --strict --moduleDetection=force --lib esnext,dom examples/hello.ts examples/arithmetic.ts
```

執行 `bun test` 可檢查翻譯結果。

### 相容層的數值方法

載入 [compat.ts](src/compat.ts) 會在當前 JS 執行環境的 `Number.prototype` 加上 `pow`、`powi` 和 `powf`。這會影響該環境中的所有數字。若原型不可擴充或已有同名屬性，就略過對應的新增操作。方法不可列舉。只匯入型別時，Bun 會移除匯入，因而不會安裝方法。

```ts
import "./src/compat";

console.log((2).pow(3));      // 8
console.log((2).powi(-2));    // 0.25
console.log((9).powf(0.5));   // 3
```

`pow` 要求底數和結果都是 JS 安全整數，指數須落在 `u32` 範圍。`powi` 接受 `i32` 指數，`powf` 接受浮點指數。JS 的 `number` 沒有原始 Rust 型別的寬度資訊，這三種方法無法自行決定 `u8` 的溢位規則或按 `f32` 逐步捨入。Rust 來源的解析和翻譯支援範圍仍以[上表](#單檔與整樹共用的函式規則)為準。

直接呼叫原型方法可在目前的 Bun Native AOT 執行，但會產生動態查找。整樹翻譯有 `@rc2ts/compat` 對應時，可用 `i32(x).pow(3)`、`f32(x).powi(-2)` 或 `f64(x).powf(0.5)` 保留方法呼叫，讓 AOT 確認呼叫目標。這些呼叫即使在凍結原型的環境也能運作。詳見 [AOT 比較](TRANSPILE.md#數值方法與-bun-native-aot)。

獨立單檔會產生 `**`，需要在執行期檢查時才附上輔助函式。例如整數底數或指數來自參數時會檢查次方是否溢位。浮點輸出按需加入 [Display 轉換](src/display-float.ts)，處理負零、無窮大、單精度與十進位展開。透過 `--build-aot` 產生的 CLI 也能在專案之外產生這些單檔。

## 用翻譯後的 rustc 編譯 Hello World

從專案根目錄執行。倉庫已包含翻譯後的 TypeScript。第一行只需要 Bun，後續組譯和連結使用 LLVM 19 及 Clang。

```sh
bun ./rustc.ts examples/hello.rs --emit=llvm-ir -o hello.ll
llvm-as-19 hello.ll -o hello.bc
clang hello.bc -o hello
./hello
```

預期印出 `Hello, world!` 並換行。也可以直接執行 `clang hello.ll -o hello`。IR 留空目標架構，由 LLVM 工具選擇，Clang 可能提示正在覆寫目標架構。若 LLVM 指令沒有版本後綴，可將 `llvm-as-19` 換成 `llvm-as`。

[編譯核心](src/rustc.ts) 將包含 `fn main()` 及其他純量函式的 Rust 原始碼交給既有前端和 MIR 建構器。翻譯後的 [SSA 基本區塊](output/rustc_codegen_ssa/src/mir/block.partial.ts) 合併可合併的後繼區塊、處理呼叫和回傳，再由 [LLVM builder](output/rustc_codegen_llvm/src/builder.partial.ts) 透過 [LLVM 文字介面](src/llvm.ts) 產生 IR。執行 `bun src/codegen-fragment.ts` 可從 `compiler/` 重建這兩個後端片段。

此路徑限於無參數、回傳單元型別的單一 main。相容層用私有的 `{ ptr, i64 }` 表示字串與純字面值的格式化引數，提供 `Arguments::from_str`、`_print`、`_eprint` 和 C 入口。目標環境為 64 位元 POSIX，使用 `write` 依 UTF-8 位元組長度輸出。帶引數的格式化會另外傳遞樣板和運算結果。尚未實作完整 Rust ABI、標準庫或 unwind。

### 區域變數與基本運算

在專案根目錄用 [arithmetic.rs](examples/arithmetic.rs) 驗收 [Phase 2](ROADMAP.md#phase-2)。第一行只需 Bun。第二、三行用 LLVM 19 驗證，最後兩行由 Clang 連結並執行，預期 stdout 為 `30` 加換行。

```sh
bun ./rustc.ts examples/arithmetic.rs --emit=mir,llvm-ir --out-dir build
llvm-as-19 build/arithmetic.ll -o build/arithmetic.bc
opt-19 -passes=verify -disable-output build/arithmetic.bc
clang build/arithmetic.ll -o build/arithmetic
./build/arithmetic
```

`build/arithmetic.mir` 中，`debug a` 和 `debug b` 對應兩個不同的 `i32` 區域變數。`AddWithOverflow` 產生數值和溢位旗標，`assert` 成功後才把結果交給 `Arguments::new`。`build/arithmetic.ll` 應能找到 `store i32`、`load i32`、`llvm.sadd.with.overflow.i32` 和 `br i1`。數字轉成文字的程式碼在產生的執行檔內運作。只需要執行檔時可以直接用 `bun ./rustc.ts examples/arithmetic.rs --out-dir build`。

下方第一行驗證型別診斷。預期出現 `E0277`，結束狀態為 1，stdout 為空。第二行可在 MIR 中檢查已關閉溢位檢查的 `Add`，第三行則會重新出現 `AddWithOverflow`。

```sh
printf '%s\n' 'fn main(){let a=10;let b=false;println!("{}",a+b);}' | bun ./rustc.ts - --emit=llvm-ir=-
bun ./rustc.ts examples/arithmetic.rs -O --emit=mir=-
bun ./rustc.ts examples/arithmetic.rs -O -C overflow-checks=yes --emit=mir=-
```

| 階段 | 支援範圍 |
|---|---|
| 解析和名稱解析 | `let`、`let mut`、單一識別字或 `_`、型別註記、延後初始化、遮蔽、重新賦值與複合賦值。支援十進位、二進位、八進位、十六進位整數及十進位浮點字面值。 |
| [HIR 型別檢查](output/rustc_hir_typeck/src/expr.partial.ts) | 依宣告、初始化與後續使用推導型別。無其他約束的整數和浮點數分別預設為 `i32` 和 `f64`。檢查型別混用、未初始化、不可變變數重複賦值與字面值範圍。 |
| [MIR](src/mir-builder.ts) | 整數寬度為 8、16、32、64、128，`isize` 與 `usize` 目前為 64 位元。支援 `f32`、`f64`、`bool`、算術、比較、位元運算與位移。`&&` 和 `\|\|` 只執行必要的右側運算。 |
| [溢位檢查](output/rustc_mir_transform/src/known_panics_lint.partial.ts) | 可證明的算術溢位和必然 panic 會在編譯期報錯。執行期整數加減乘等檢查預設跟隨 `debug-assertions`，`-C overflow-checks` 可明確覆寫。整數除零、餘數除零及最小有號值除以 `-1` 的防護仍保留。執行期 panic 會寫入 stderr 並以 101 結束。 |
| [格式化](src/fmt.ts) | 支援位置、具名、捕捉與重複引數。整數可用十進位、二進位、八進位和十六進位，浮點數可用 Display、Debug、`e` 和 `E`。布林、字串 Display 的固定寬度與精度以 Unicode 純量值計算，實際寫入長度以 UTF-8 位元組計算。 |

浮點格式化暫用目標平台 libc 的 `snprintf`、`strtof` 和 `strtod`。浮點餘數的 IR 含 `frem`，手動連結時若需要數學函式庫，使用 `clang program.ll -lm -o program`。CLI 會自動加入 `-lm`。動態寬度、動態精度、字串 Debug、完整 trait 選擇與通用借用檢查都尚未支援。加法範例也支援 `--emit=ts`，可依[共用函式規則](#單檔與整樹共用的函式規則)產生 TS，與連結後的結果比對。

重跑主要測試可用下列指令。`tests/cli.test.ts` 同時測試獨立 AOT 入口。若要在相同上游版本下重建全部局部翻譯，請先確保工作樹中的 `output/` 變更已保留，再執行最後兩行。各產生器會檢查來源片段及相似度，產生器之間分別寫檔。重建後預期 `output/` 沒有差異。

```sh
bun test --timeout 60000 tests/phase2.test.ts tests/typeck-fragment.test.ts tests/lint-fragment.test.ts tests/const-operator.test.ts tests/known-panics.test.ts tests/session-codegen.test.ts tests/mir-local.test.ts tests/mir-pretty.test.ts tests/codegen-local.test.ts tests/cli.test.ts
(set -e; for file in src/*-fragment.ts; do bun "$file"; done)
git diff --exit-code -- output/
```

### 控制流程與函式

[Phase 3 範例](examples/control_flow.rs) 用迴圈計算 Fibonacci，並用 `while` 和餘數計算最大公因數。從專案根目錄執行下列指令。前三行需要 Bun 與 Clang，後兩行可用 LLVM 19 額外驗證 IR。

```sh
bun ./rustc.ts examples/control_flow.rs --emit=ts,mir,llvm-ir,link --out-dir build
bun build/control_flow.ts
./build/control_flow
llvm-as-19 build/control_flow.ll -o build/control_flow.bc
opt-19 -passes=verify build/control_flow.bc -disable-output
```

預期輸出為

```text
fib(20) = 6765
gcd(1071, 462) = 21
```

以下比對需要另外安裝官方 rustc，請確認 PATH 中的 `rustc` 指向官方版本。官方工具只用來核對結果。獨立 AOT 執行檔包含和 JIT 相同的 CLI。

```sh
rustc examples/control_flow.rs -o build/official
./build/official > build/official.txt
./build/control_flow > build/jit.txt
diff -u build/official.txt build/jit.txt
(cd build && bun ../rustc.ts --build-aot)
./build/rustc examples/control_flow.rs --emit=ts,mir,llvm-ir,link --out-dir build/aot
./build/aot/control_flow > build/native.txt
diff -u build/official.txt build/native.txt
bun build/control_flow.ts > build/jit-ts.txt
bun build/aot/control_flow.ts > build/native-ts.txt
diff -u build/official.txt build/jit-ts.txt
diff -u build/official.txt build/native-ts.txt
cmp build/control_flow.ts build/aot/control_flow.ts
cmp build/control_flow.mir build/aot/control_flow.mir
cmp build/control_flow.ll build/aot/control_flow.ll
bun test --timeout 60000 tests/phase3.test.ts tests/cli.test.ts
```

- 同一檔案的頂層函式可前向呼叫、遞迴與互相遞迴。參數支援純量和 `mut`，結果支援純量或 `()`，可以用尾端運算式或 `return` 回傳。每個函式各有 MIR，`_0` 是回傳位置，參數從 `_1` 開始。LLVM 使用專案內部的直接傳值 ABI，尚無法與官方 Rust 函式庫互連。
- 支援 `if`、`else if`、`else`、`while`、`loop`、無標籤的 `break` 與 `continue`。可用 `break value` 指定 `loop` 結果。`match` 支援整數和布林常值、`|` 及末尾的 `_`。整數需要預設分支，布林可列出兩種值。尚未支援模式綁定、範圍、守衛或完整窮盡性分析。
- `--emit=ts` 共用[純量區塊規則](src/scalar-block.ts)。`loop` 可用於函式尾端或 `let` 初始化，純量 `match` 的共同範圍限函式尾端。單一路徑的能力列在[支援表](#單檔與整樹共用的函式規則)。

### 資料結構與記憶體

Phase 4 先處理大小已知、留在函式內的資料。兩條路徑共用 [Rust 詞法分組與布局查詢](src/source-groups.ts)。

- `--emit=ts` 從[原始宣告](src/source-items.ts)直接[產生 TS](src/source-program.ts)。借用樹使用類別和靜態建構方法，`sum()` 在執行時遞迴。簡單區域指標與可變參照共用同一份儲存。範例的唯讀陣列切片使用 JS `slice`，字串切片由 [UTF-8 相容層](src/std-str.ts)處理。記憶體布局的數值由編譯時查詢取得，輸出中保留 [std.mem 呼叫](src/std-mem.ts)和型別對應表。
- LLVM 編譯路徑在 [aggregate.ts](src/aggregate.ts) 使用純量替換，把區域物件拆成欄位變數，保留建構時求值順序。已知變體的 `match` 和借用樹的方法在編譯時展開。切片的 `for` 會產生有界迴圈，原始碼的 byte span 也可能改變。

| 類別 | 實作與驗證 |
|---|---|
| A · 忠實翻譯 | [lexer](output/rustc_lexer/src/lib.ts) 辨認生命週期與字元。[rustc_ty_utils](output/rustc_ty_utils/src/layout.partial.ts) 查詢型別布局，[rustc_middle](output/rustc_middle/src/ty/layout.partial.ts) 選擇 enum 標籤，[rustc_abi](output/rustc_abi/src/layout.partial.ts) 計算欄位、對齊與步長。[MIR scope](output/rustc_mir_build/src/builder/scope.partial.ts) 排除已搬移值，按反序安排析構。按上游選取範圍計算相似度。 |
| B · 相容層 | [layout.ts](src/layout.ts) 提供 Size、LayoutData、查詢介面及目前直接標籤所需的布局組合。後端與指標布局共用 [pointer_width](src/scalar.ts)。用行為測試與 AOT 檢查，不列為整檔翻譯。 |
| C · 主機端 | Map 儲存布局快取與區域物件身分，陣列與 Map 對上游決定的排序鍵做穩定分桶。Buffer.byteLength 計算 UTF-8 長度，字串切片另外檢查碼點邊界。主機索引與目標位元組偏移分開處理。 |

在含 vendor 原始碼的工作樹重建並驗證。可用 `bun test --timeout 60000` 重跑所有測試。

```sh
bun src/parse-fragment.ts
bun src/layout-fragment.ts
bun src/mir-scope-fragment.ts
bun test tests/phase4.test.ts tests/layout.test.ts tests/fragment.test.ts
bun tests/native-audit.ts
```

下列指令用獨立目錄重跑四象限，另需原版 rustc 作為比對基準。可將 `rustc` 改成官方工具鏈的絕對路徑，避免選到同名 CLI。

```sh
mkdir -p build/jit build/aot
(cd build && bun ../rustc.ts --build-aot)
for n in tree slices pointers drops generics iterator closures dispatch; do
  rustc "examples/$n.rs" -o build/reference
  ./build/reference > build/expected
  bun ./rustc.ts "examples/$n.rs" --emit=ts,mir,llvm-ir --out-dir build/jit
  ./build/rustc "examples/$n.rs" --emit=ts,mir,llvm-ir --out-dir build/aot
  for ext in ts mir ll; do cmp "build/jit/$n.$ext" "build/aot/$n.$ext" || exit 1; done
  for mode in jit aot; do
    bun "build/$mode/$n.ts" > build/js.txt
    clang "build/$mode/$n.ll" -o build/program
    ./build/program > build/native.txt
    cmp build/expected build/js.txt || exit 1
    cmp build/expected build/native.txt || exit 1
  done
done
```

**限制**　目前只驗證 64 位元的固定大小值、明確表示法的布局、常值切片範圍、已知變體與無額外參數的 `&self` 方法。原始指標限區域別名的解參照。LLVM 仍限靜態已知變體。兩條路徑尚未完整支援任意動態索引、堆積配置、指標算術、niche 最佳化、完整借用檢查、提前離開或恐慌展開時的析構。這條過渡路徑沒有完整的聚合型別 MIR 或跨函式 ABI，不能用來驗證 unsafe 程式的安全性。

### 泛型與單態化

TS 以型別聯集表示帶資料的泛型 enum，保留 `Batch<T, N>`、`id<T>` 和原呼叫位置。方法由物件提供，唯讀閉包保留為箭頭函式，`move` 捕獲會建立純量快照。JS 數字上的單一 trait 實作使用具名方法物件，無須修改 `Number.prototype`。Bun 的 stdin 解析器接受 JSX，單一無約束泛型箭頭使用 `<T,>`，避免誤讀為標籤。

LLVM 使用 [generics.ts](src/generics.ts)。先從 lexer 的群組建立單檔宣告與引數，再由 `main` 出發收集實例。同一函式與相同型別、常數引數共用實例。另一個具體型別會得到不同的函式。例如 [generics.rs](examples/generics.rs) 中的 `id(x)` 和 `id(batch.count())` 分別產生 i32 與 usize 實例。

| 類別 | 範圍 |
|---|---|
| A · 上游片段 | [片段產生器](src/generic-fragment.ts) 選取型別變數、型別關係、泛型引數計數、推導與義務登記、候選組裝和選擇、實例收集、closure 捕獲、vtable 方法與配置。每段從 vendor 取出原文量測，計入片段覆蓋。 |
| B · API 相容層 | [型別與儲存介面](src/generic-types.ts)、[關係](src/relation.ts)、[候選與證明介面](src/solver.ts)、[實例](src/mono.ts)、[捕獲](src/captures.ts)和[符號配置](src/vtable.ts)銜接上游呼叫。 |
| C · Bun 原生儲存 | Map 維護型別代換、等價類與實例查詢，Set 去重，陣列按宣告順序保存槽位。CLI 與測試仍由 Bun 執行檔案和工具操作。 |

**尚未完整翻譯的部分**　單檔宣告與運算式擷取、型別代換、接收者展開、迭代器的產生與消費合併、closure 的環境參數、私有動態呼叫慣例仍有手寫過渡邏輯。這些部分不計為上游片段，也不能由相似度推論它們具備完整 Rust 語意。

- **泛型與 trait**　以已知型別的不變關係比對，支援局部建構式與靜態已知變體。只處理可具體化的整數、布林及固定長度陣列等子集。尚無完整投影正規化、特化、型別區域或一般化的聚合值跨函式傳遞。
- **Iterator**　限 `while let` 取用可展開的雙分支方法。一支更新狀態並產生帶一個值的變體，另一支回傳單位變體。條件與更新在目標程式執行。沒有任意狀態機與標準庫 Iterator 轉接器。
- **Closure**　支援直接呼叫、不逃逸的唯讀純量運算式。move 在定義點建立快照。借用只做保守檢查，不支援 FnMut 或完整的生命週期推導。
- **動態分派**　限單一 `&dyn Trait` 參數和單一 i32 資料，方法為 `fn(&self) -> i32`。編譯器以資料與表列索引作為私有參數。MIR 列出有限目標，LLVM IR 從表中載入函式指標再間接呼叫。TS 透過介面保留原本的方法呼叫。LLVM 的私有呼叫慣例無法直接和外部 Rust trait object 交換。

重建需要 Git 工作樹內的 `compiler/`。執行前一節的四象限指令可同時核對 Phase 4 和 Phase 5。

```sh
bun src/generic-fragment.ts
bun test tests/generic.test.ts tests/phase5.test.ts
bun tests/native-audit.ts tests/generic-aot.ts src/rustc.ts
bun tests/native-audit.ts
```

### 驗證上游入口

在含 `compiler/` 的工作樹執行以下指令。前兩行重建這個階段的片段，並檢查上游操作順序與相似度。其他編譯階段沿用已提交的翻譯結果。

```sh
bun src/session-fragment.ts
bun src/driver-fragment.ts
bun test tests/driver-entry.test.ts tests/driver-interface.test.ts tests/session-fragment.test.ts tests/query.test.ts tests/cli.test.ts
RC2TS_TRACE=1 bun ./rustc.ts examples/hello.rs --emit=llvm-ir -o hello.ll
RC2TS_TRACE=1 bun ./rustc.ts examples/hello.rs --emit=bogus
```

最後一行預期回傳 1，並在解析來源前顯示未知輸出類型。追蹤資料只寫到 stderr，包含取得引數時的呼叫堆疊、已執行階段與 driver 退出碼。成功時可看到 `run_compiler → parse → resolver_for_lowering → full_analysis → codegen → link → finish_diagnostics`，退出碼為 0。若後續檔案寫入或 Clang 失敗，CLI 仍會回傳 1。

[main](output/rustc/src/main.partial.ts) 經 [rustc_driver](output/rustc_driver/src/lib.partial.ts) 重新匯出，進入 [driver 實作](output/rustc_driver_impl/src/lib.partial.ts)。[run_compiler](output/rustc_interface/src/interface.partial.ts) 建立 session 並結束診斷。解析、展開與最小分析之後的 callback 都可停止後續工作。僅要求 dep-info 時提早返回。只用 `--emit=ts` 時，CLI 直接呼叫翻譯器。混合輸出時，編譯和翻譯共用同一份來源。

[主機端接合程式](src/driver-interface.ts) 將已切分的參數交給無參數的上游 main。raw_args 必須在第一次 await 前取走本次請求。後續狀態保存在各自的 Invocation、session 和 CompilerQueries 中。循環診斷會列出查詢依賴鏈。現階段的 full_analysis 取得 MIR，link 將 IR 交回 CLI，機器碼仍交給 Clang 產生。

`bun test tests/codegen-fragment.test.ts` 檢查重新生成、SSA 資料流和實際執行結果。缺少 Clang 或 LLVM 組譯器時，機器碼測試會標記為跳過。支援原生 AOT 的 Bun 版本還可以執行以下指令。

```sh
bun compile --no-script --explain=json --tsconfig-override=output/tsconfig.json tests/driver-aot.ts --outfile ./rc2ts-rustc
./rc2ts-rustc examples/hello.rs > native.ll
cmp hello.ll native.ll
```

[driver-aot.ts](tests/driver-aot.ts) 只接收一個輸入路徑，透過同一個翻譯入口輸出 LLVM IR。這項測量涵蓋 driver 和編譯核心。若要完整 CLI，使用 `bun ./rustc.ts --build-aot`。

### 逐檔檢查 Native AOT

在專案根目錄使用支援 Native AOT 的 Bun。第一行掃描 `output/` 中的非宣告 TS 檔，另檢查 `src/rustc.ts` 和各階段的執行測試。第二行只重跑指定的入口。

```sh
bun tests/native-audit.ts
bun tests/native-audit.ts output/rustc_codegen_llvm/src/builder.partial.ts tests/driver-aot.ts
```

[檢查程式](tests/native-audit.ts) 逐一建立暫存執行檔，讀取 `--explain=json`，列出各檔的 causes。建置失敗、缺少報告或任何 causes 非零都會回傳非零狀態。`tests/token-aot.ts` 負責產生四種測速程式，因此和翻譯器、完整 CLI 一樣分開評估。若要檢查它本身，可明確傳入路徑。

### 合併執行目標設定

[目錄匯入測試](tests/records-directory.test.ts)用獨立的氣象站模組驗證具名匯入、同名區域變數、路徑衝突和不完整的相依模組。執行 `bun test tests/records-directory.test.ts`。當 Rust 的 `mod.rs` 定義一組有預設值的結構和可驗證的子模組時，翻譯器可以把這組宣告投影到同目錄的 `index.ts`。對應的路徑別名仍由 `output/tsconfig.json` 管理。這份投影不計入整檔數。如需檢查循環匯入，應分別以父模組、被呼叫的子模組及呼叫端為 AOT 入口，另測所有建構函式一起執行的情形。

完成整樹翻譯後，執行 `bun test tests/target-factories.test.ts tests/records-dispatch.test.ts`。[目標測試](tests/target-factories.test.ts)先檢查 `compiler/rustc_target/src/spec/targets/` 的每份 Rust 來源都有對應的整檔 TS，再產生一份靜態匯入全部建構函式的暫存程式。它會在同一個入口逐一呼叫 `target()`，確認 Native AOT 為 0 causes，並逐位元組比對 JIT 和 AOT 輸出的設定摘要。

[同層模組測試](tests/records-dispatch.test.ts)在另一個工作目錄執行 JIT 和 Native AOT，檢查 i586 覆寫父目標的欄位時沒有修改 i686 的設定，並直接比對 QTEE 連結腳本的每個位元組。另用獨立的巨集和含 emoji 的字串鍵驗證重新命名、重複鍵、調包的函式路徑和缺失的分支。詳見[巨集的模組名稱表](TRANSPILE.md#從宣告巨集還原同層模組名稱表)。

針對 Rust 原文只有一次明確賦值的欄位，另比對直接寫出的 LLVM 目標、架構、指標寬度及資料配置。組合測試可找出不同呼叫端傳入多種列舉變體時才出現的問題。這裡只執行目標設定的建構函式，尚未在各平台上編譯或連結程式。覆蓋率仍以[批次驗證](#批次驗證通用規則)為準。

### 核對暫存器和類別

重建整樹後，執行 `bun test tests/records-repetitions.test.ts tests/records-catalog.test.ts`。前者驗證兩組巨集的輸入、展開與實際宣告一致。後者逐列比對完整輸出的主要類別、附加類別、別名、錯誤字串與反向索引，包含重複填入同一張表、呼叫失敗的寫入端，以及沒有實體暫存器的架構。

每列的 `% 函式名` 代表分配條件。翻譯器會核對函式來源、參數、符號和兩個回傳分支。測試時在同一組暫存器上切換特徵集合，再比較 `validate` 和 `fill_reg_map`。前者接受呼叫端的 `is_clobber`，後者分配暫存器時固定傳入 `false`，所以兩者可能有不同結果。加入新條件時，也要測試未啟用的特徵和實際的錯誤文字。

條件若讀取目標欄位，會先查核 `Deref` 的原始實作、欄位可見性及列舉型別。ARM 同時可能發生 Thumb-1 和 RWPI 限制，測試會確認前一個 `?` 已經回傳錯誤時，後面的檢查不會蓋掉它。PowerPC 另測試 `None`、數字標籤為零的 `Some` 和 SPE ABI，並用實際的目標建構函式交叉驗證。

相容層的 `fixed` 和 `matchTable` 只提供固定回傳值和以 `Map` 查詢切片的操作。架構、特徵、條件順序及錯誤訊息取自上游，保留在翻譯結果中。加入其他用法時請測試數字零、`false`、空切片、沒有預設分支的錯誤，並確認不同架構一起載入時仍能通過 AOT 驗證。

加入新的重疊規則時，先展開來源中的每個區域巨集，把每個分支的回呼引數依序記下。再透過具體值和外層列舉各跑一次翻譯結果，逐一比對清單。不能把清單轉成集合，因為重複次數和順序都影響呼叫者。若 `write!` 的前綴寫入失敗，測試也要確認後面的名稱沒有寫出。

執行 `bun test tests/records-modifiers.test.ts` 可核對 AArch64 缺號後的索引、x86 各種寬度的拼字、別名和修飾字建議。巢狀 `match` 的 `Some` 綁定必須與原始分支一致。把元組轉成結構前，要先核對 `From` 的來源、型別、欄位和順序。`None` 不應與零長度或數字標籤零混淆。另以 `tests/records-catalog-aot.ts` 檢查所有已翻譯的架構同時載入與執行時的輸出。

檢查修飾字時要分開比較 `name()`、可解析的別名及 `emit` 實際寫出的字串。例如 AVR 的 `X` 和 `r27r26` 指向同一對暫存器，`name()` 是 `r27r26`，但輸出可能是 `X`、`XH` 或 `XL`。未指定修飾字、無關的 Unicode 純量和名稱回退也要覆蓋。型別大小用 `bigint` 測試，包含零、超過 JS 安全整數範圍、最大 `u64`、乘積溢位和沒有固定大小的向量。

[組合測試](tests/records-catalog-aot.ts)會在同一個程式中載入多個架構，依次透過具體值和外層列舉呼叫方法。單獨測試一個架構時，Bun 有時能確認方法的來源，載入另一個架構以後就無法判定。修改共用方法、回傳型別或鍵值表時，請同時比較組合測試的 JIT、Native AOT 輸出和 `--explain=json`。

這組測試使用上游的資料表與轉送方法。[父模組輸出](output/rustc_target/src/asm/index.ts)僅包含已驗證的相依項目，另計片段相似度。整檔覆蓋率只計入通過的子模組。這裡的架構名稱代表資料來源，不能據此推斷指定架構的機器碼已可由 TS 版 rustc 產生。實驗過程見[成對列舉巨集](TRANSPILE.md#父模組的成對列舉巨集)。

### 核對具名變體的實例方法

執行 `bun test tests/records-enum.test.ts`。 [NativeLibKind](output/rustc_structures/src/native_lib_kind.ts) 保留上游宣告順序的標籤，`NativeLibKindValue` 則攜帶標籤、該變體的欄位和方法。測試會把 `None`、`Some(false)` 與 `Some(true)` 分開，逐筆檢查 [39 種組合](tests/records-enum-aot.ts)的 JIT 與 Native AOT 結果，以及組合呼叫端的 causes。

新增 `match self` 分支時，檢查 `|` 的每個選項是否綁定相同名稱、來源欄位及型別。測試也涵蓋欄位改名、`..`、萬用分支、未窮舉和巨集引數。跨模組呼叫時，單純使用接收者型別可以將 `NameValue` 直接以原本的 Rust 區域名稱匯入。實作名稱、可見性與參數個數仍要從原始模組查證。

### 核對巨集產生的資料表

執行 `bun test tests/records-arrays.test.ts`。這組測試直接讀取 [accepted.rs](compiler/rustc_feature/src/accepted.rs) 和 [removed.rs](compiler/rustc_feature/src/removed.rs) 的呼叫引數，逐筆比對生成表格的名稱、版本、議題、原因和選填的 PR 編號。測試也會重算兩個整檔及 [Feature 和 to_nonzero 片段](output/rustc_feature/src/lib.Feature.to_nonzero.ts) 的相似度，比較同一個呼叫端在 JIT 和 Native AOT 下的輸出，並檢查 0 causes。另有改名、調換欄位與負例測試，見 [records.test.ts](tests/records.test.ts)。

### 核對符號查詢與方法指標

執行 `bun test tests/records-symbols.test.ts`。測試從 Rust 原始切片取得所有鍵與函式指標，逐一檢查查詢結果、共用方法的身分，以及每個方法傳給接收端的符號。另以改名的匯入和不同的符號文字測試 Unicode。測試會實際編譯並執行 [合併呼叫端](tests/records-symbols-aot.ts)，因為只看各模組的 AOT 報告無法發現間接呼叫的 `many-functions`。

### 核對關聯常數與列舉建構式

執行 `bun test tests/records-traits.test.ts tests/records-attributes.test.ts`。第一組測試以單元結構檢查 trait 常數、預設值和型別錯誤。第二組直接從 Rust 的列舉宣告與原始規則清單讀取預期結果，逐筆核對變體標籤、布林值及順序。每個局部定義都連同必要的匯入計算相似度，測試也會實際編譯[呼叫端](tests/records-attributes-aot.ts)並比對 JIT 和 Native AOT 輸出。

### 核對上游建置腳本與 C 入口的程式行為

執行 `bun test tests/records-runtime.test.ts tests/records-c.test.ts tests/records-borrows.test.ts`。腳本測試在程式啟動時分別設定空值、一般值或移除環境變數，核對成功及失敗時的輸出。C 入口測試讀取上游測試註解的 `stdout`，比對 JIT 與 Native AOT 的結果，另外測試入口參數、整數截斷和外部函式的來源。借用測試涵蓋一般 Rust 函式的參考傳遞、同名欄位、型別錯誤與重複可變借用。這些程式只用來衡量整樹 RS → TS 翻譯，不列入 LLVM 後端或快速開始的範例清單。

固定長度陣列的常數索引在翻譯時檢查，動態索引在讀取時檢查。全域變數與參考的測試還會在取得參考後改寫原值，驗證所有參考讀到同一筆更新。整數位址只允許在安全整數範圍內往返轉型，沒有對應的原生記憶體存取。詳見[全域變數與陣列索引的驗證紀錄](TRANSPILE.md#全域變數參考陣列索引和內建函式)。

新產生的 C 入口使用 `@rc2ts/c`，路徑由翻譯器寫入 `output/tsconfig.json`。同名閉包、數字模式、字串格式和增量移除對照都由 `tests/records-c.test.ts` 驗證。測試同時用 AOT 執行檔及 Bun 的 TS 入口遍歷每個數字分支。新增相容層函式時，也要重測整體 TS rustc 入口，詳見[閉包和數字模式](TRANSPILE.md#閉包重新綁定與數字模式)。

### 檢查 HIR

直接讀取單一 Rust 檔案並檢查 HIR，可執行以下指令。

```sh
bun tests/expr-aot.ts examples/hello.rs
```

[前端入口](src/driver.ts) 用翻譯後的 rustc 解析函式、展開標準庫輸出巨集並登記函式本體。測試從 HIR 印出 `std::io::stdio::_print`、路徑各段、`format_arguments from_str` 和字串。這個測試只顯示 HIR，完整的編譯指令見上方。

上游標準庫更新時，用 `bun src/sysroot-macros.ts ../rust/library` 重建[標準庫巨集資料](output/@deps/sysroot-std/macros.data.ts)。資料包含原始 Rust 巨集和解析後的符號路徑，平時執行不需要另外讀取標準庫。目前支援無參數普通函式內以分號結尾的 `print!`、`println!`、`eprint!`、`eprintln!`。格式須為字串常值，可帶格式化引數，另支援兩個換行巨集的空參數形式。

### 檢查 THIR

`bun tests/thir-aot.ts examples/hello.rs` 將上述 HIR 交給翻譯後的 `rustc_mir_build::thir::cx::thir_body`。第一行依序列出函式名稱、根運算式編號、區塊數和陳述式數。其後列出字面值和呼叫的型別。這條路徑用符號名稱表示已解析的函式，並支援前述區域變數和基本運算。泛型與完整型別推導尚待實作。

### 檢查 Hello World 的 MIR

```sh
bun src/mir-fragment.ts
bun src/mir-expr-fragment.ts
bun tests/mir-aot.ts examples/hello.rs
```

前兩行從 rustc 重新產生 MIR 定義、控制流程圖及運算式翻譯片段。第三行從 Rust 原始碼一路建立 MIR，列出函式名稱、基本區塊數和區域變數數量。每個呼叫依序顯示函式路徑、結果寫入的區域變數編號、成功後前往的區塊編號，再列出引數。

| 區塊 | 終止指令 | 成功後 |
|---|---|---|
| bb0 | `_3 = core::fmt::Arguments::from_str("Hello, world!\n")` | bb1 |
| bb1 | `_2 = std::io::stdio::_print(move _3)` | bb2 |
| bb2 | `Return` | 結束 |

呼叫與引數由翻譯後的 `expr_into_dest`、`as_operand` 等方法建立。[相容層](src/mir-builder.ts) 提供單元型別區塊的走訪、暫存值、字串和函式常數以及最終 Return。這個測試停在 MIR，顯示的字串是 MIR 常數。

### 單獨檢查 MIR 基本區塊

`bun src/mir-fragment.ts` 重新產生 MIR 型別、區塊資料和控制流程圖的三個片段。`bun tests/cfg-aot.ts` 單獨建立一般區塊與清理區塊，列出各區塊的終止指令和清理旗標。這個測試使用自行建立的區塊，尚未讀取 Hello World。

### 單獨檢查詞法解析

執行第一行會從 `compiler/` 的上游原始碼重新產生完整的 `rustc_lexer/src/lib.ts` 及兩個詞元與解析器片段。第二行透過翻譯後的 rustc_lexer 和 rustc_parse 讀取標準輸入，印出識別字、字串內容、其他 token 的數字編號、UTF-8 位元組範圍和前置空白標記。測試將來源起點設為 8，以核對非零位移。

```sh
bun src/parse-fragment.ts
bun tests/parse-aot.ts < examples/hello.rs
bun compile --no-script --explain=json --tsconfig-override=output/tsconfig.json tests/parse-aot.ts --outfile /tmp/rc2ts-parse
/tmp/rc2ts-parse < examples/hello.rs
```

這個階段能讀取範例的 12 個非空白 token 和 EOF。一般註解具有分隔效果，文件註解則保留本文、種類與樣式。字串保留原始跳脫文字。這個探針停在分詞階段。

再從上游產生 TokenStream 和遞迴讀取分隔符的 Lexer 方法，將相鄰標點合併並建立巢狀 token tree。

```sh
bun src/stream-fragment.ts
bun src/tree-fragment.ts
bun tests/tree-aot.ts < examples/hello.rs
bun compile --no-script --explain=json --tsconfig-override=output/tsconfig.json tests/tree-aot.ts --outfile /tmp/rc2ts-tree
/tmp/rc2ts-tree < examples/hello.rs
```

測試從位移 0 開始，依範例的樹結構讀取函式本體和巨集參數，輸出 `2 4 4 Hello, world! 40`。前三個數字依序是起始間距的列舉值、最外層節點數、函式本體的節點數。最後一個數字是字串結束後的 UTF-8 位元組位置。分隔符錯誤會立即停止。

使用翻譯後的 TokenCursor 走訪整棵樹。每行印出 token 的編號或內容、起點、終點、間距編號和取出後的巢狀深度。游標依上游使用 DUMMY_SP 作為 EOF 的位置。

```sh
bun tests/cursor-aot.ts < examples/hello.rs
bun compile --no-script --explain=json --tsconfig-override=output/tsconfig.json tests/cursor-aot.ts --outfile /tmp/rc2ts-cursor
/tmp/rc2ts-cursor < examples/hello.rs
```

用上述結果測試 Parser 的初始化、關鍵字和標點比對、錯誤預期集合與逐步推進。

```sh
bun src/token-type-fragment.ts
bun src/parser-fragment.ts
bun tests/parser-aot.ts < examples/hello.rs
bun compile --no-script --explain=json --tsconfig-override=output/tsconfig.json tests/parser-aot.ts --outfile /tmp/rc2ts-parser
/tmp/rc2ts-parser < examples/hello.rs
```

測試程式用翻譯後的 Parser 建立 crate 和函式 AST，列出巨集呼叫，並確認游標到達 EOF。範例的第一行 `main println Hello, world! 16 41` 依序列出函式、巨集、字串本文與呼叫的 UTF-8 位元組範圍。第二行 `1 12 43 44` 列出陳述式數、游標估計位置及 EOF 的起訖位置。這個探針尚未展開巨集。

### 註解與 UTF-8

一般行註解 `//` 到換行或檔案結尾結束。區塊註解 `/* … */` 可以巢狀。兩者都能分隔 token，字串內的斜線不受影響。`////`、`/**/` 和 `/*** … */` 也是一般註解。

| 文件註解 | 目前可附加的位置 |
|---|---|
| `//!`、`/*! … */` | 檔案開頭的 crate、函式本體開頭的所屬函式 |
| `///`、`/** … */` | 後面的函式或巨集陳述式 |

[rustc_lexer](output/rustc_lexer/src/lib.ts) 先辨識種類和巢狀深度。[Lexer](output/rustc_parse/src/lexer/mod.partial.ts) 依 UTF-8 位元組範圍取出本文。[屬性解析器](output/rustc_parse/src/parser/attr.partial.ts) 再呼叫 [mk_doc_comment](output/rustc_ast/src/attr/mod.partial.ts)，把文件註解連同位置和工作階段內的唯一 ID 放入 AST。文字保留原始 Unicode 序列，包括組合字元、膚色修飾符和零寬連接符。原始碼載入時沿用 Rust 的 BOM 和 CRLF 處理。

未結束的區塊註解會回報 `E0758`。錯置的內層文件註解與沒有對應陳述式的外層文件註解會在相應位置回報 `E0753` 或 `E0585`。一般 `#[...]` 屬性、完整診斷建議、未使用文件註解的 lint 及 rustdoc 尚未實作。

`--emit=ts` 會辨識註解並避免將內容當成程式碼，尚未逐字保留所有註解及其位置。單檔 Hello World 和純量運算式內的註解會略過。模組層級的行註解和公開宣告前的文件通常會保留，夾在宣告中的行註解可能移到宣告前。一般區塊註解會略過。保留區塊文件註解時，因 JS 不支援巢狀區塊註解，翻譯器會逐行加上 `//`。此路徑不做文件屬性的位置檢查。字串裡的註解符號始終視為字串內容。

可在工作樹重建相關片段並執行回歸測試。

```sh
bun src/symbol-fragment.ts
bun src/ast-fragment.ts
bun src/parse-fragment.ts
bun src/stream-fragment.ts
bun src/attr-fragment.ts
bun src/stmt-fragment.ts
bun src/item-fragment.ts
bun test --timeout 60000 tests/comments.test.ts tests/attr-fragment.test.ts tests/parse-fragment.test.ts tests/translate.test.ts tests/driver-entry.test.ts tests/cli.test.ts
```

測試涵蓋 5,000 層巢狀區塊、4,096 個連續文件註解、每個 token 間隙、非法 UTF-8 與原生 AOT。字串內直接輸入 `👩🏽‍💻` 或使用 `\u{1F469}\u{1f3fd}\u{200d}\u{1f4bb}` 應得到相同的輸出。註解內的反斜線維持原文。

### 新增可執行範例

把可單獨執行的 Rust 檔案放進 `examples/` 第一層。`--demo-list`、`--demo-檔名`、`--demo-check`、`--build-aot` 的資產和 [Android 驗收](tests/release-android.sh) 會自動納入新的 `.rs`。已建好的獨立編譯器會使用建置當時的檔案，更新後須重新建置。檔名請使用有效的 crate 名稱，避開 `list` 和 `check`。

未提供測資時，`--demo-check` 以無參數執行四份產物，標記 `NOTE` 並比對實際輸出。正式範例應在檔尾提供連續的 Rust 行註解，以 [`grep.rs`](examples/grep.rs) 為例。

```rust
// @demo {"description":"列出含指定文字的行與行號","usage":"<pattern> <file>"}
// @case {"args":["🦀","$file"],"input":"甲🦀\r\nbeta\r\n🦀","stdout":"1:甲🦀\n3:🦀\n"}
// @case {"args":["z","$file"],"input":"alpha\nbeta\n","stdout":""}
```

`@demo` 的 `description` 必填，有預設參數用 `defaults`，必填參數用 `usage`。每個 `@case` 都會傳入 `args`，比對 `stdout` 的每個位元組，包括尾端的換行。`$file` 由驗收程式代換成獨立測試檔的路徑，內容為 `input`。來源輸出會保留這些註解。範例列表與兩種驗收共用 [同一個解析器](src/demos.ts)。

### 文字工具與同套件函式庫

[四個單檔工具](tests/file-tools.test.ts) 放在 `examples/`，由 `--demo-check` 自動收錄。[minigrep](tests/fixtures/minigrep/) 要保留兩份原始碼與套件資訊，因此由[獨立測試](tests/minigrep.test.ts)和 Android 發佈驗收執行。這幾項測試直接使用專案內的輸入，不需要 `../rust`、Cargo 或官方 rustc。重新翻譯上游 `compiler/` 所需的額外來源另見整樹翻譯指令。

```sh
bun test tests/minigrep.test.ts tests/file-tools.test.ts tests/integer-division.test.ts
```

使用支援 Native AOT 的 Bun。請安裝 Clang 以實際執行 LLVM 產物。有 `llvm-as` 和 `opt` 時，測試會另外組譯與驗證 IR。目錄翻譯保留具名匯入，單檔 TS 則內嵌函式庫。JIT 及獨立編譯器各自產生的 TS、MIR、LLVM IR 應逐位元組相同。

[CLI 的套件讀取器](src/package-library.ts) 以輸入檔上兩層為套件根目錄，用 `Bun.TOML.parse` 讀取 `Cargo.toml`。入口為預設的 `src/main.rs` 或在該層明列的 `[[bin]].path`，函式庫預設為 `src/lib.rs`。支援 `[lib].path`、`[lib].name` 及套件名稱中的連字號轉底線。只解析明列的同套件公開函式，拒絕越過套件邊界的函式庫路徑。編譯時不執行 Cargo 或建置腳本。`--emit=dep-info` 會列出實際讀取的資訊檔與函式庫來源。

嵌入 [TS rustc](src/rustc.ts) 時，可將 `packageLibrary` 作為 `compileRust(path, packageLibrary)` 或 `buildMir(path, packageLibrary)` 的第二個引數。省略時不會自動尋找其他 crate。[AOT 測試入口](tests/file-library-aot.ts) 示範如何改由呼叫端提供 `crate=library.rs`。兩種載入方式使用相同的編譯邏輯。

### 命令列工具的驗收範圍

2026-12-31 的補漏從 `b761396a`（0.3.0）開始。下表按提交列出主要實作及驗收，行數是各提交的 `src/` 和 `tests/` 增刪量。查詢任一批的逐檔行數可用 `git show --numstat 5a0bf1f4 -- src tests`，將提交編號換成該列編號即可。全部合計淨差異為 61 個檔案，新增 5,747 行，刪除 394 行。

| 項目 | 主要實作和驗收 | 提交 | 新增／刪除 |
|---|---|---|---|
| P0 1–3 | [參數](src/program-args.ts)、[同步輸出](src/std-write.ts)、[切片](src/file-slices-llvm.ts)。[測試](tests/cli-tools.test.ts)涵蓋三種 echo、保留檔案結尾的 cat、有限次數的 yes、結束碼 0 和 1 | `5a0bf1f4` | 427／35 |
| P1 5–6 | [Result](src/std-result.ts)、[緩衝讀取](src/std-reader.ts)、[LLVM](src/file-reader-llvm.ts)。[rat](https://github.com/Voctl/rat/tree/7bf6d79d05efca6ba3bb242080462389312b076a) 原始分 64.18% | `f6d02080` | 598／30 |
| P1 7 | [VecDeque](src/std-deque.ts)、[LLVM](src/file-queue-llvm.ts)、[測試](tests/stream-tools.test.ts)。[pintail](https://github.com/Luquor/pintail/tree/abd22db68becba533f4d51c2505d00ba403076b6) 74.71% | `24cdc909` | 726／49 |
| P1 8 | [向量及型別判斷](src/file-items.ts)、[運算式](src/text-expressions.ts)、[函式](src/file-program.ts)。支援純量元素及無回傳值的函式 | `0b5431dc` | 248／65 |
| P1 4 | [套件模組](src/tool-modules.ts)、[TS](src/text-program.ts)、[LLVM](src/file-path-llvm.ts)、[測試](tests/tool-modules.test.ts)。[wc-clone-rust](https://github.com/b14nk-dev/wc-clone-rust/tree/5bfa480ecc6dcea374f624c1b9626af853ab27e8) 五檔 61.19% 至 79.92%，合併 64.07% | `35d01441` | 1,402／112 |
| P2 9–12 | [匯入](src/file-imports.ts)、[alloc](src/std-alloc.ts)、[位元組](src/file-bytes-llvm.ts)、[測試](tests/byte-tools.test.ts)。[rune-hexdump](https://github.com/alexile/runes/tree/2f4dd839b1784697bd26ec04df729ca1989c5daf/crates/common/rune-hexdump) 原函式庫 66.78%，兩個獨立入口 64.52% 和 64.78% | `79ba289a` | 811／68 |
| P3 13、15 | [測試項目](src/text-items.ts)、[參數](src/std-file.ts)。[Rust Rosetta](https://github.com/rust-rosetta/rust-rosetta/tree/34542ed573c4e8d02fa8ca06732b75fbec1a9cb8/tasks) 的 command-line-arguments 60.00%、leap-year 83.87%、towers-of-hanoi 75.00% | `d9916c1b` | 96／21 |
| P3 13 | [內層函式](src/item-syntax.ts)、[字元](src/file-chars-llvm.ts)、[測試](tests/char-tools.test.ts)。rot-13 66.50% | `92f07fea` | 319／32 |
| P3 17 | [列舉](src/source-groups.ts)、[模式](src/source-program.ts)、[測試](tests/enum-tools.test.ts)。[octet](https://github.com/oddurs/octet/blob/04ef02b09247de6382554565b8b36979cd18f161/src/main.rs#L819-L830) 的 InputKind 宣告 82.00%，加上測試入口 64.56% | `8de56290` | 231／34 |
| P3 16 | [Path](src/std-path.ts)、[LLVM](src/file-path-llvm.ts)、[測試](tests/path-tools.test.ts)。check-that-file-exists 73.00% | `4a2f85ec` | 272／59 |
| P1 5 | [浮點解析](src/std-parse-float.ts)、[LLVM](src/file-float-llvm.ts)、[測試](tests/float-tools.test.ts)。temperature-conversion 69.59% | `4fef7265` | 342／106 |
| P3 14 | [整數 Ord](src/ordered-slices.ts)、[切片](src/text-slices.ts)、[測試](tests/sort-tools.test.ts)。[bubble_sort](https://github.com/TheAlgorithms/Rust/blob/976f1cdcdab3fab85301c38b28c28e6c5c503e9a/src/sorting/bubble_sort.rs) 原函式庫 66.02%，測試入口 75.69% | `cdaac09c` | 565／73 |

以下測試使用專案內自寫案例及現有的 minigrep。無需下載表中的上游專案。

```sh
bun test --timeout 240000 tests/{cli,stream,byte,char,enum,path,float,sort,file}-tools.test.ts \
  tests/tool-modules.test.ts tests/minigrep.test.ts tests/integer-division.test.ts
bun rustc.ts --demo-check
```

實測 12 檔 25 項通過、1,946 次斷言。額外驗收直接讀取上述固定版本的上游來源，函式庫另加入口，octet 僅取原始列舉。JIT、Native AOT 編譯器產生的 TS、MIR 和 LLVM IR 逐位元組一致。LLVM 經 `opt` 驗證，以 Clang `-O0` 及 `-O2` 執行。TS 另建置 Native AOT，所有驗收入口均為 0 causes。13 組程式與官方 rustc 比對 887 次，stdout、stderr、結束碼一致。驗證第一個命令列參數時，參照程式採用相同的程式路徑。另在兩個 Android 容器各執行這 13 組的 TS 與 LLVM 產物，分別使用離線套件及獨立編譯器。

`BufReader` 在 Bun 使用同步檔案描述符及 8 KiB 初始緩衝區，長行按需擴充。`fs::read` 和 `read_to_string` 重用 `Bun.file`。`use std::process;` 產生 `void std.process;`，呼叫沿用全域 `process`。若有 `as` 則建立對應的別名。測試函式不會隨一般入口執行。`Ord` 限單一參數及 `i32`、`u32`、`u8`、`usize`，TS 整數需在安全範圍內。

`alloc` 和 `core` 的支援只涵蓋測過的字串、向量、格式化等 API，執行環境仍需 Bun 或主機 C 函式庫。沒有建置裸機 sysroot、clap、getopts、structopt 或完整的 octet、ripgrep、uutils。這些工具案例不計入 `compiler/` 的整檔統計。補漏前後 ARM64、x64 均產生 1,140／2,277 份完整翻譯。

### 在 Android 容器驗證

在原生 Termux 安裝 Bun、npm、Clang 和 LLD，從專案根目錄執行[發佈驗收腳本](tests/release-android.sh)。預設使用 `$HOME/bunproot/proot`，可用 `BUNPROOT` 指定其他位置。腳本只在本機打包及離線安裝，不會發佈。

```sh
bash tests/release-android.sh
```

1. 腳本印出暫存目錄，建立 npm tarball 並離線安裝。第一個 bunproot Android 容器使用內建 Bun 和套件的 `node_modules/.bin/rustc`，確認沒有 `compiler/`，再以 JIT 產生 TS、MIR、LLVM IR 和獨立 AOT 編譯器。
2. 第二個容器只放入獨立編譯器和額外測資，遮蔽 Bun、Node，將 PATH 指向不存在的目錄。兩個容器都從 `--demo-<檔名>` 取得內建範例，與 Git 中的 Rust 原文逐位元組比對，並比對 JIT 和 AOT 的同類產物。
3. 完成編譯器隔離測試後，兩個容器各自使用 Bun 執行 TS，再掛入 Clang、LLD 和函式庫，直接連結先前輸出的 LLVM IR 並執行。容器內的 Clang 加上 `-no-canonical-prefixes`，避免尋找自身路徑時誤用 Bun 啟動 `-cc1`。腳本也會另測預設連結和標準輸入管線。
4. 測試也涵蓋泛型、Iterator、closure 與動態分派。兩個入口都要在兩種輸出模式下拒絕缺少 trait 實作的反例，檢查非零結束碼、空 stdout 和 stderr 中的 E0277。
5. [四象限驗收](ROADMAP.md#發佈前的四象限驗收)逐項核對結束碼、空的 stderr 及預期 stdout，涵蓋 Hello World、加法、Fib、GCD、巢狀註解、中文、emoji、常值 `match`、`loop`、`continue`、借用樹、布局、切片、區域指標與釋放順序。另測的混合格式化案例只驗證 LLVM 路徑，預期為 `🚀 30 2.25 true`。
6. 兩個容器另外編譯原始 minigrep，核對 `main.d` 記錄的套件依賴，並在 TS 和機器碼測試大小寫、Unicode、缺少參數和檔案錯誤。預期失敗的案例會比對 stderr 及非零結束碼。

成功時會看到 `PASS app`、`PASS solo` 和 tarball 的 SHA-256。暫存目錄保留兩個容器、測試產物及 `app/build.log`，可用 LLVM 19 的 `llvm-as-19` 和 `opt-19 -passes=verify` 再檢查每份 IR。

## Rust 模組與匯入

批次翻譯使用 Bun 讀取來源樹內的 `Cargo.toml`，取得 crate 入口、edition 和本機路徑依賴，不執行 Cargo。從入口沿 `mod` 宣告建立模組關係，可處理 `foo.rs`、`foo/mod.rs` 和明列的 `#[path = "..."]`。僅有同名檔案不足以讓 `use` 找到模組。

整份檔案只有私有的外部 `mod` 宣告時，翻譯器依宣告順序載入啟用的子模組。假如 `mod example_data;` 對應 `example_data/mod.rs`，就輸出 `import "./example_data/mod";`，並保留宣告前的行註解。這種寫法不會匯出私有名稱。批次模式需要每個子模組在本輪成功翻譯，否則父模組也會列為未翻譯。

[匯入解析器](src/use.ts) 保留群組、別名和可見性。[模組索引](src/modules.ts) 解析名稱後才根據目的地產生 TS 匯入。跨 crate 匯入使用完整的 Rust 路徑。翻譯器自動產生 [output/tsconfig.json](output/tsconfig.json)，讓 Bun 透過 `compilerOptions.paths` 將 `::` 路徑解析到實際的 TS 檔案。

```rust
use rustc_ast::util::case::Case;
```

```ts
import { Case } from "rustc_ast::util::case::Case";
```

這個名稱對應 `./rustc_ast/src/util/case.ts`。最後的 `Case` 是匯出項目，檔名由原本的 `mod` 宣告決定。遇到 `mod.rs`、行內模組、`#[path]` 或 `pub use` 時，翻譯器會沿著模組關係找出提供該項目的檔案。不同套件對依賴的別名會統一使用目標 crate 的名稱。

同一個提供模組的多個具名項目可以共用路徑。例如 `use api::{ParserToken as Token, TokenKind, Span};` 可以輸出為以下一行。

```ts
import { ParserToken as Token, TokenKind, type Span } from "api";
```

這裡的 Token 有可執行的建構函式，Span 只有資料欄位。即使經過 `pub use` 改名也會保留這項差異。若只有轉送且不需要本地綁定，翻譯器可產生 `export { ... } from "..."`。不同提供模組會分開匯入，透過公開模組別名取得的項目仍沿用各自的完整路徑。

Rust 的原始識別字可以用關鍵字命名，例如 [rustc_transmute 的測試](compiler/rustc_transmute/src/maybe_transmutable/tests.rs) 使用 `mod r#ref`。解析器保留原始 token 與位置，建立索引和比對名稱時才取出 `ref`。因此 `use r#mod::r#type as r#match;` 可用 `r#match()` 查到來源，`r#use` 仍會被辨認為名稱。查詢原始碼時請傳入 `r#` 開頭的 UTF-16 位置。

空群組 `use api::Item::{};` 仍會檢查 `Item` 的來源和可見性。解析器依 rustc 規則將它視為私有的 `use api::Item::{self as _};`，不建立具名綁定。單獨的 `use {};` 和 `use ::{};` 沒有要檢查的項目。

依目前上游的規則，`use api::inner::self;` 和 `use api::inner::{self};` 都從型別命名空間匯入 `inner`。可用 `use self as here;` 指向目前模組。只有 Rust 2015 可用 `use ::self as root;` 指向 crate 根，較新 edition 可寫 `use crate as root;`。

群組裡的 `self` 可在函式參數、回傳型別和運算式中使用。以下節錄自 rustc_parse 的 diagnostics.rs。

```rust
use rustc_ast::token::{self, Lit, LitKind, Token, TokenKind};
```

```ts
import { Lit, LitKind, Token, TokenKind } from "rustc_ast::token";
import * as token from "rustc_ast::token";
```

例如 `Option<token::Symbol>` 轉成 `Option<token.Symbol>`，`token::Token::new(...)` 轉成 `token.Token.new(...)`。支援的結構建構函式會產生 `static new`，並保留原有欄位及回傳普通物件的行為。完整依賴路徑沒有明寫 use 時，翻譯器會補上必要的模組匯入。以 crate 或 super 起頭的路徑會先檢查可見性，再選擇提供項目的模組。這套規則目前支援可翻譯的模組、struct、enum 和型別路徑，尚未涵蓋泛型參數的關聯型別。

在 `impl Trait for Type` 和 `impl<'tcx> crate::Trait<'tcx> for Type` 中，trait 和接收者都能直接寫模組路徑。翻譯器會驗證路徑、可見性和參數數量，並在 TS 的型別位置使用 `import("…").Name`。公開模組若直接轉送 trait，會從原始定義讀取方法名稱和參數數量。這條翻譯路徑目前只輸出單一方法表，支援有 `&self` 或 `&mut self`、沒有回傳值且方法本體為空的實作。含關聯型別或一般方法本體的實作仍會報錯。

[rustc_middle 的 util 模組](output/rustc_middle/src/util/mod.ts) 示範了同名型別與實際子模組的匯入。結構欄位中的 `crate::queries::Providers` 會保留為 `crate.queries.Providers`，由同目錄的 [@mod.d.ts](output/rustc_middle/src/util/@mod.d.ts) 提供命名空間。[bug.ts](output/rustc_middle/src/util/bug.ts) 的 `provide` 可註冊查詢函式，註冊前會在翻譯期間核對 Rust 巨集展開的函式指標及型別。查詢上下文與診斷接收者仍需呼叫端提供。

整個 crate 也能透過 `pub use rustc_type_ir as ir;` 改名後公開。若下一層再寫 `pub use canonical::ir as types;`，消費端可直接使用 `import { Direction } from "bridge::types::Direction";`。路徑表把別名和子項目對應到實際的 TS 檔案。若有這種匯出，生成的設定會在 `rc2ts.moduleAliases` 記下宣告別名的檔案與目的地，供單檔更新移除舊路徑。改名後仍需重新翻譯使用舊名稱的消費端。

若 crate 入口只公開轉送另一個 crate 的全部項目，並且翻譯器能核對兩側的公開名稱，就可以將 `pub use rustc_driver_impl::*;` 翻成 `export * from "rustc_driver_impl::";`。結尾的 `::` 是指向整個模組的精確路徑，星號留在 export 子句。詳細驗證和範例依賴的範圍見 [TRANSPILE.md](TRANSPILE.md)。

批次翻譯會依成功輸出的檔案重建對照表。單檔翻譯到標準鏡像位置時，會更新該檔案的對照並保留其他檔案的設定。指定其他輸出位置、同一個 crate 內的匯入或目的地已有手寫 tsconfig 時使用相對路徑。手寫設定不會被覆蓋。

同一模組的私有 enum 萬用匯入可在使用處直接補上 enum 名稱。例如 `use LiteralKind::*;` 使 `RawStr` 指向 `LiteralKind.RawStr`。同名變體在實際使用時才檢查衝突，明列的匯入優先。公開重新匯出或混有其他來源的萬用匯入仍走一般名稱解析。

同一模組內，若 `macro_rules!` 的直接呼叫只展開成 `use`，翻譯器會在原位置套用展開結果，再按一般規則處理別名、群組、萬用匯入與重新匯出。例如以下寫法能讓 `Parsing` 指向 `CompilationPhase.Parsing`。

```rust
macro_rules! variants { ($ty:ident) => { use $ty::*; }; }
variants!(CompilationPhase);
pub enum CompilationPhase {
    Parsing, Expansion, NameResolution, TypeChecking, BorrowChecking,
    Monomorphization, CodeGeneration, Linking, Finished,
}
pub fn initial_phase() -> CompilationPhase { Parsing }
pub fn final_phase() -> CompilationPhase { Finished }
```

這個例子翻譯後保留兩個函式宣告。直接標註回傳型別會讓相似度低於 60%，因此用回傳的 enum 成員推斷型別，並檢查 Bun 轉出的 JS 完全相同。尚未支援把這種巨集跨檔匯出，或把同時產生函式及匯入的巨集只翻譯一部分。

頂層私有的 `use rustc_middle::mir::*;` 可以依簽名找出 `Body<'_>` 和 `Local` 等型別。當來源模組尚未翻譯，且能確認這些名稱只用於型別時，翻譯器會產生 `import type`，讓 tsconfig 指向原始定義所在的宣告檔。透過別名轉出的型別仍共用同一份宣告。呼叫建構函式或方法仍需對應的執行期實作。

同一個萬用匯入也能提供 `matches!` 需要的列舉值。例如參數 `op: BinOp` 搭配 `matches!(op, BinOp::Shr | BinOp::Shl)` 會產生 `import { BinOp } from "rustc_middle/mir";` 和 `matches(op, BinOp.Shr, BinOp.Shl)`。兩個萬用匯入提供不同的同名列舉時，使用該名稱會報錯。目前這種模式需要保留變體前面的列舉名。

型別別名可透過 `use rustc_type_ir as ir;` 引用另一個 crate 的泛型。例如 `pub type Goal<'tcx, P> = ir::solve::Goal<TyCtxt<'tcx>, P>;` 會翻成 `export type Goal<$tcx, P> = ir.solve.Goal<TyCtxt<$tcx>, P>;`。翻譯器會把 `'tcx` 保留為 TS 型別參數，並檢查匯入的預設型別，例如 `S = MayBeErased`。這些型別參數沒有執行期成本，也不會執行 Rust 的借用檢查。

同檔別名可以互相引用，包含寫在使用位置之後的定義。例如 `Binder<'tcx, FnSig<'tcx>>` 會保留成 `Binder<$tcx, FnSig<$tcx>>`。跨檔使用 `ty::Binder` 時，若提供端已匯出相符的泛型別名，產生的 tsconfig 會把型別路徑連到該檔。分批翻譯時，先產生的使用端可以暫用宣告檔，之後會自動更新對照。

函式內的 `use Shade::*;` 可以從同一區塊或外層的 `use crate::palette::*;` 找到列舉，即使同一區塊的宣告順序相反也能解析。解析器會檢查可見性和名稱衝突。路徑接著 `::*` 時會優先尋找同名模組，例如 `syn::parse::*` 指向 parse 模組。群組內的 `self` 只匯入型別命名空間中的名稱，例如 `std::panic::{self, AssertUnwindSafe}` 會引入 panic 模組。

當區塊只從已知的無資料列舉匯入變體時，可把 `use BinOp::*;` 和 `use IntCC::*;` 分別翻譯成 `const B = BinOp;` 和 `const I = IntCC;`，使用時寫成 `case B.Eq: return I.Equal;`。翻譯器會避開既有名稱。單一變體的巢狀 match 可以使用最後一個萬用分支，也可以列舉所有變體。

`std::str::Chars`、`unicode_ident`、`unicode_properties::UnicodeEmoji` 等已支援的外部名稱，在 Rust 解析完成後接到 [Bun 相容層](src/compat.ts)。目前只對應已實作的功能，沒有完整移植這些外部套件。Unicode 分類依 Bun 內建資料，可能與上游版本有差異。

鏡像輸出使用自動產生的 `tsconfig.json` 將 `@rc2ts/compat` 對應到 `src/compat.ts`，避免工作目錄長度影響相似度。最後一個使用者移除匯入時會清掉這筆設定。既有自訂設定、單檔另存及未使用路徑映射的翻譯仍使用相對路徑。

當 enum 的每個變體都帶有具名欄位，跨檔使用時會分別帶入數字標籤和欄位型別。以 `pub use literal::LiteralKind;` 為例，TS 同時轉送 `LiteralKind` 和 `type LiteralKindValue`。Rust 來源只能使用原本的名稱。改名時會一起調整所需的型別名。同模組數字 enum 的別名緊接在 enum 初始化後宣告，保留原始的引用名稱。

執行 `bun test tests/lexer.test.ts` 可驗證原始 rustc_lexer 的五條 use、兩組 enum 變體及 Hello World 的分詞結果。這是從原始檔擷取多段合併的測試，完整 lexer 仍有缺口。

### 查詢關聯函式

可用模組索引查詢關聯函式。例如在專案根目錄執行以下 TypeScript，兩條路徑都會指向 [registry.rs](compiler/rustc_thread_pool/src/registry.rs) 裡的 `current_num_threads`。

```ts
import { moduleIndex } from "./src/modules";

const index = moduleIndex("compiler", "output");
const file = "compiler/rustc_thread_pool/src/lib.rs";
console.log(index.resolvePath(file, ["crate", "registry", "Registry", "current_num_threads"]));
console.log(index.resolvePath(file, ["crate", "Registry", "current_num_threads"]));
```

目前支援 `impl Type`、參數逐一對應的 `impl<T> Type<T>` 和附帶 `where` 子句的實作。生命週期可只用在方法簽名，例如 [VirtualIndex](compiler/rustc_codegen_ssa/src/meth.rs) 的實作。巨集展開產生的型別別名與方法也會加入索引。索引可辨認 [RangeSet](compiler/rustc_data_structures/src/range_set.rs) 的 `new` 及 [WorkerLocal](compiler/rustc_data_structures/src/sync/worker_local.rs) 的 `new<F>`。只針對特定型別的 `impl Type<u8>` 仍需額外解析。

在 `compiler/` 裡，同一個型別的實作可以分散在同一 crate 的不同模組。索引依每個 `impl` 所在模組的匯入、別名和可見性查找型別。例如從 `compiler/rustc_ast/src/ast.rs` 查詢 `rustc_span::Span::new` 會找到 [span_encoding.rs](compiler/rustc_span/src/span_encoding.rs)，查詢 `rustc_span::Span::with_root_ctxt` 則會找到 [lib.rs](compiler/rustc_span/src/lib.rs)。查詢結果指向函式實作的位置。

`resolvePath` 也能查詢接收 `self` 的方法。例如 [rustc_ast](compiler/rustc_ast/src/ast.rs) 的 `reduce(Span::to)` 會找到 [rustc_span/src/lib.rs](compiler/rustc_span/src/lib.rs) 中的 `pub fn to(self, end: Span)`。這裡將方法當作函式傳入，接收者是第一個引數。查到定義後，仍需翻譯方法本體和使用它的運算式。

同一個檔案可能有多個 `impl`。要定位 `Self::from_tree`，使用 `index.resolvePathAt(file, source.indexOf("Self::from_tree"))`。第二個引數是路徑第一個字元在 JS 字串中的 UTF-16 索引，和 `String.indexOf` 一致。查詢會依所在的行內模組、`impl` 或 trait 決定 `Self`，並排除未啟用的 cfg 分支、字串、註解與巨集樣板。沒有接收型別的情況會回傳 `undefined`。

要查匯入宣告本身，使用 `index.resolveImportAt(file, offset)`。傳入末段名稱、別名、群組內的 `self` 或 `*` 的 UTF-16 起始位置。例如 [layout.rs](compiler/rustc_ty_utils/src/layout.rs) 的 `use rustc_index::{Idx as _, IndexVec};`，選取 `Idx` 或 `_` 都會指向 [idx.rs](compiler/rustc_index/src/idx.rs)，並保留 `path`、`local`、`glob`。同組的 `IndexVec` 則指向 [vec.rs](compiler/rustc_index/src/vec.rs)。未啟用的條件分支及尚未展開的巨集不會回傳單一來源。

要逐檔檢查可使用 `index.resolveFileImports(file)`。同一棵匯入樹只套用一次條件設定。`bindings` 按原始碼順序列出每個匯入的 `offset`、`aliasOffset`、`directive` 和解析結果 `item`，語法或可見性錯誤會記在 `error`。`skipped` 保留無法從原文確認單一來源的巨集樣板或輸入，位置指向 `use` 或 `extern`。

[LLVM builder](compiler/rustc_codegen_llvm/src/builder.rs) 在 `with_no_trimmed_paths!` 的參數裡兩次匯入 `std::fmt::Write`。兩種查詢都會依實際引數重播選到的規則，追到 `core::fmt::Write`。當巨集丟棄引數，或同一個引數在不同區塊解析到不同宣告，查詢不會指定單一來源。

查詢共用前綴時用 `resolvePathAt`。例如 [retag.rs](compiler/rustc_codegen_ssa/src/mir/retag.rs) 的 `use rustc_middle::mir::{Rvalue, WithRetag};`，選取 `rustc_middle` 會找到 crate 入口，選取 `mir` 會找到 [mir/mod.rs](compiler/rustc_middle/src/mir/mod.rs)。兩個列舉的末段則用 `resolveImportAt` 查到 [syntax.rs](compiler/rustc_middle/src/mir/syntax.rs)。`pub use` 的前綴可以是私有模組，只有實際重新匯出的項目需要符合公開範圍。

一條具名匯入可以同時引入函式、模組和巨集。例如 `use lib::parse as p` 同時匯入函式和模組時，`resolveImportAt` 以函式為主要宣告，另用 `typeBinding` 保留模組，整樹稽核會為模組增加一筆帶有 `namespace: "type"` 的紀錄。`p()` 會找到函式，`p::Kind` 則從模組查找。

若具名型別與另一條萬用匯入提供的值同名，`resolveImportAt` 會在主要型別旁附上 `valueBinding`。例如 [verify.rs](compiler/rustc_infer/src/infer/outlives/verify.rs) 的 `OutlivesClause` 同時指向 rustc_middle 的型別別名與 rustc_type_ir 的元組結構建構式。整樹稽核會為值增加一筆 `namespace: "value"` 紀錄。群組中的 `self` 只匯入型別。

在呼叫或元組樣式的位置，`resolvePathAt` 會選擇值。例如 [walk.rs](compiler/rustc_type_ir/src/walk.rs) 的 `ty::Alias(_, alias)` 指向 `TyKind::Alias` 變體。[stable/ty.rs](compiler/rustc_public/src/unstable/convert/stable/ty.rs) 的 `ty::OutlivesClause::<_, _>(a, b)` 指向 rustc_type_ir 的建構式，同檔的 `crate::ty::OutlivesClause(...)` 則指向 rustc_public 的建構式。

同一個模組也可以宣告同名型別和值。例如 [rustc_public](compiler/rustc_public/src/lib.rs) 的 `ThreadLocalIndex` 同時是具名欄位結構和常數。[DefId](compiler/rustc_public/src/crate_def.rs) 的欄位會選到結構，[CrateNum 的建構式引數](compiler/rustc_public/src/compiler_interface.rs) 會選到常數。`resolveImportAt` 以常數為主要宣告，並以 `typeBinding` 保留結構。用 `::{self}` 匯入時只取得型別。

在 [diagnostics/utils.rs](compiler/rustc_macros/src/diagnostics/utils.rs) 中，`input.peek(LitStr)` 使用 syn 的同名函式，`input.parse::<LitStr>()` 使用結構。`resolvePathAt` 會辨認 `::<...>` 內的型別和 `as` 後的轉型目標，保留 `use ... as ...` 的改名語意。大括號包住的常數運算式和陣列長度仍按值解析。

當 `::<N>` 的引數是單一名稱，解析器優先找型別，再查區塊常數與值匯入。底線可用於名稱開頭，單獨的 `_` 仍是佔位符。以 [Cranelift 的 std_example.rs](compiler/rustc_codegen_cranelift/example/std_example.rs) 為例，x64 的 `_mm_cmpestri::<_SIDD_CMP_EQUAL_ORDERED>` 透過 `use std::arch::x86_64::*;` 找到函式與常數，ARM64 會依 cfg 排除這段程式。

查詢使用位置時，`resolvePathAt` 會辨識函式簽名、欄位、區域變數及簡單型別別名中的型別標註。例如 [print_attribute.rs](compiler/rustc_macros/src/print_attribute.rs) 的 `name: &Ident`、[query.rs](compiler/rustc_macros/src/query.rs) 的 `Option<Ident>` 和 [型別 IR 巨集](compiler/rustc_type_ir_macros/src/lib.rs) 的 `&[syn::Ident]` 都會找到 proc-macro2 的結構。這一步依據明確的語法位置選擇來源，尚未做完整型別推導。

多條萬用匯入也能分別提供同名函式和模組。若兩個模組都叫 `parse`，只有查詢 `parse::Kind` 時才會報模組衝突，唯一的函式 `parse()` 仍可定位。巨集別名也沿用模組前綴規則，例如 `use parser::make as build` 會先找到 `parser` 模組，再從巨集命名空間找出 `build!()` 對應的 `make`。

查詢 `::std::process::abort()` 時，`resolvePathAt` 可接受開頭的 `::` 或 `std` 的起始位置。Rust 2018 以後從外部 crate 查找，避開同名的區域別名。Rust 2015 則從目前的 crate 根查找。路徑中段的 `::` 不會被當成新起點。

查詢單一名稱時，`resolvePathAt` 會考慮函式參數、一般 `let` 和條件式綁定。例如 [precise_liveness.rs](compiler/rustc_mir_dataflow/src/impls/precise_liveness.rs) 的 `let borrowed_locals = borrowed_locals(body);`，右側會找到匯入的函式，後續引用區域變數則回傳 `undefined`。在 [rustc_driver_impl](compiler/rustc_driver_impl/src/lib.rs) 的 `if let Some(ice_path) = ice_path() && …` 中，第一個條件的函式呼叫仍可定位，後續條件的 `open(ice_path)` 則使用剛綁定的值。這項查詢不提供區域變數的宣告位置。

閉包參數和 `match` 樣式也能遮蔽同名匯入。例如 [constant.rs](compiler/rustc_mir_build/src/thir/constant.rs) 的 `|ty| ty.kind()` 使用閉包參數，[place.rs](compiler/rustc_mir_build/src/thir/cx/place.rs) 的 `Some(ty) => …` 則只在該分支及其守衛條件中綁定 `ty`。兩者都保留 `ty::` 作為模組前綴的解析能力。

若可見的巨集和主要宣告同名，`resolveImportAt` 會另附 `macro` 欄位，整樹稽核也會新增一筆帶有 `namespace: "macro"` 的紀錄。例如 [vec.rs](compiler/rustc_index/src/vec.rs) 的 `use std::{fmt, slice, vec};` 會同時引入 vec 模組與 `vec!`。查詢群組內的 `self` 時只會看到型別命名空間的來源。

查詢呼叫位置時，`resolvePathAt` 依 `!` 選擇巨集命名空間。例如 [select/mod.rs](compiler/rustc_trait_selection/src/traits/select/mod.rs) 的 `with_no_trimmed_paths!(…)` 指向 [pretty.rs](compiler/rustc_middle/src/ty/print/pretty.rs) 產生的巨集，同名的 `with_no_trimmed_paths()` 則指向函式。查詢會檢查區塊內的別名、萬用匯入和呼叫之前生效的 `macro_rules!`。

查詢函式本體時，`resolvePathAt` 會讀取所在區塊及外層區塊的 `use`。匯入可以寫在呼叫之後，內層改名只影響該區塊。支援群組、萬用匯入和以 `as _` 引入的 trait。例如 [LLVM 診斷](compiler/rustc_codegen_llvm/src/llvm/diagnostic.rs) 在方法內使用 `use super::DiagnosticKind as Dk;`，因此 `Dk::InlineAsm` 會定位到 [ffi.rs](compiler/rustc_codegen_llvm/src/llvm/ffi.rs)。

函式內宣告的 enum 也遵守區塊作用域，例如 [print_inline_asm](compiler/rustc_ast_pretty/src/pprust/state.rs) 裡的 `AsmArg::Operand`。區塊之外無法直接找到該型別。泛型 enum 會先套用變體上的 `cfg`，再進行路徑與萬用匯入查詢。

區塊裡的 struct、enum 和 union 在宣告前也能查詢。若同一區塊有直接以型別名稱撰寫的固有 impl，查詢會依所在區塊選擇方法。巢狀區塊的同名宣告不會改變外層綁定。像 [std_example.rs](compiler/rustc_codegen_cranelift/example/std_example.rs) 的 `Foo::<dyn Send>::new` 就在同一區塊宣告並實作。這項支援尚未涵蓋區塊內只適用於特定泛型引數的 impl。

結構上使用內建 derive 時，解析器會查詢巨集命名空間，核對該巨集與 core 中同名的 trait，再回報方法宣告。若自訂巨集覆蓋了內建巨集，便不會套用這項規則。

匿名 trait 也能經由 `use super::*` 和跨 crate 的 `pub use …::*` 進入作用域。查詢器會逐層檢查匯入可見性。即使多條路徑繞回同一個模組，同一個 trait 仍只算一次。`as _` 只讓方法可用，不會引入原本的名稱或名為 `_` 的項目。

當路徑以泛型參數開頭，`resolvePathAt` 會查詢函式、`impl` 和 trait 標頭直接宣告的約束，也會讀取 `where`。例如 [IndexVec](compiler/rustc_index/src/vec.rs) 的 `I::new` 指向 [Idx 的方法宣告](compiler/rustc_index/src/idx.rs)。若兩個不同的約束都提供同名方法，查詢會回報歧義。

若方法經過 `type` 別名，查詢會逐層回到別名定義處解析右側的型別路徑。例如 [sty.rs](compiler/rustc_middle/src/ty/sty.rs) 的 `Unnormalized<'tcx, T>` 指向 `ir::Unnormalized<TyCtxt<'tcx>, T>`。`resolvePath` 查詢 `Unnormalized` 時保留別名，查詢 `Unnormalized::skip_norm_wip` 時則回傳 [rustc_type_ir 中的方法](compiler/rustc_type_ir/src/unnormalized.rs)。這一步只用於定位定義，尚未檢查泛型引數是否滿足約束。

查詢標準庫原始碼時，`#[prelude_import]` 指定的模組提供整個 crate 的預設名稱。它可與其他 attribute 並列。這讓 `core` 即使宣告 `#![no_core]`，仍能從自己指定的 prelude 找到 `Default`。區域明確匯入和同名宣告優先，`#![no_implicit_prelude]` 會停用這層查詢。

透過 trait 名稱查詢時，`Provenance::get_alloc_id` 會指向 [pointer.rs 的 trait 宣告](compiler/rustc_middle/src/mir/interpret/pointer.rs)。提供 `../rust/library` 後，一般路徑還能查到各 edition 的前置匯入，例如 `Into::into` 和 `Option::is_some`。本地宣告和明確匯入優先，`#![no_std]` 改查 core，`#![no_implicit_prelude]` 停用前置匯入。對 `Cow::from`、`Vec::into` 及 `Region::to_string` 這類由泛型實作提供的方法，查詢結果的 `traitDeclaration` 會標明 trait 名稱。這能定位宣告，選擇實際方法本體仍需要呼叫端的型別。這些方法仍不能直接用 `use` 匯入。

查詢 `FlatSet::<Scalar>::BOTTOM` 時，會先查型別自身的關聯常數，再查作用域內的 trait。這裡的 `kind` 是 `const`，`traitDeclaration` 是 [HasBottom](compiler/rustc_mir_dataflow/src/framework/lattice.rs)。`const fn` 仍回報 `fn`。這項查詢不會把關聯常數加入模組的 `use` 清單。

對 `impl Trait for Type` 中明確實作的方法，查詢 `Type::method` 會先找型別自身的方法，再核對呼叫端可見的 trait。比對時依據定義位置，支援改名、`as _` 和經過轉匯出的萬用匯入。例如 [simplify.rs](compiler/rustc_mir_transform/src/simplify.rs) 匯入 `Idx` 後，`BasicBlock::new` 可找到 [mir/mod.rs](compiler/rustc_middle/src/mir/mod.rs) 裡由 `newtype_index!` 產生的實作。當實作包含泛型參數或條件時，查詢結果中的 `traitDeclaration` 標明提供該方法的 trait，`file` 指向宣告。例如 `PathBuf::from` 會找到 `core::convert::From` 的 `from`。要選出接受 `String`、`OsString` 或借用值的實作，還需要呼叫端的型別資訊。

型別、trait、呼叫端可以分屬三個 crate。查詢會依匯入追到 trait 定義所在的 crate，再檢查對應實作。例如 [scope.rs](compiler/rustc_mir_build/src/builder/scope.rs) 的 `BasicBlock::unit` 會找到 [BlockAndExtension 的實作](compiler/rustc_mir_build/src/builder/mod.rs)。

可見性依定義所在模組檢查。Rust 可以匯入 `Registry` 再呼叫 `Registry::current_num_threads()`，不能直接用 `use` 匯入這個關聯函式。目前執行緒池的 `registry.rs` 尚未翻譯完成。

跨模組呼叫例如 `Type::from_ty(offset, other)` 會翻成 `Type.from_ty(offset, other)`。翻譯器會核對 Rust 宣告、產生的靜態方法和呼叫端的引數數量，並確認轉匯出保留了執行期的值。泛型路徑可查詢的範圍大於目前能翻譯的函式本體，仍未實作完整的 trait 約束檢查。

### 結構和建構函式分檔

若 `ops.rs` 只匯入一個公開結構，並以一個或多個 `impl` 定義其公開建構函式，翻譯器會將函式留在 `ops.ts`。結構所在檔案保留 `interface`，另產生 `export * as ArgAttributeFlags from "./ops";`。呼叫端可用同一個匯入名稱標記型別和呼叫 `ArgAttributeFlags.new(...)`。詳見 [跨 crate 測試](tests/modules.test.ts) 中的 `separate Rust factory impls`。

同一結構的建構函式也能分散在多個實作檔。翻譯器按檔案路徑排序，讓第一個模組以具名轉匯出提供其他檔案的函式。例如 `api.ts` 可以保留自己的 `new`，再產生 `export { from_flags } from "./ops";`。同名的重複定義會中止翻譯。

目前支援非泛型結構，所有欄位都須公開且為支援的整數或布林型別。函式必須直接回傳完整的結構字面值，欄位值可取自同型別參數或布林常值。翻譯器會比對實作檔與原始碼，避免增量翻譯時使用過期的建構函式。

### 選擇測試入口和 feature

單檔和整樹翻譯都可以傳入下列選項。這個例子啟用測試、選定一個共用測試模組的父入口，並開啟 Cranelift 的 JIT 模組。

```sh
bun run rc2ts --arch=x64 --tests \
  --test-entry=rustc_pattern_analysis/tests/intersection.rs \
  --feature=rustc_codegen_cranelift:jit
```

`--tests` 讓測試專用模組使用 `cfg(test)` 和所在套件的開發依賴。一般模組仍使用原本的設定。整合測試各自擁有 crate 根。若同一來源由多個測試入口載入，翻譯器會列出候選入口，避免在同一份 TS 中混用不同的 `super`。用相對於 `compiler/` 的 `--test-entry` 指定優先入口，這個選項會自動啟用 `--tests`。指定套件的 lib.rs 可優先使用該套件的單元測試設定。

對已翻譯的測試模組，可直接用 Bun 執行檔案。例如 `bun output/rustc_data_structures/src/thousands/tests.ts` 會依序執行上游的四個測試，成功時沒有輸出。用 `import` 載入時可以個別呼叫匯出的測試函式，不會自動跑整組測試。

啟用 `cfg(test)` 的結構化函式翻譯可在普通輔助函式旁宣告無參數、無泛型且回傳 `()` 的 `#[test]`。入口跳過 `#[ignore]` 和 `#[ignore = "原因"]`，仍翻譯其內容。遇到 `#[should_panic]` 只接受相容層標記的 Rust panic，`expected = "片段"` 另核對訊息子字串。一般 JS 例外、錯誤訊息不合及預期 panic 卻正常返回都會失敗。目前沒有完整 libtest 的篩選、並行和統計，也不接受尚未翻譯的相依、測試宣告或行為。

可重複使用 `--feature=crate:name`。獨立範例也能使用稽核工具的 `--root`、`--edition`、`--extern`，或用 `--without-cfg=crate:flag` 測試條件分支。這些選項決定模組歸屬和名稱解析。整樹翻譯仍逐一嘗試所有 Rust 檔案，未支援的語法會列入錯誤。

獨立入口可用 `--root=tools/demo.rs --feature=tools/demo.rs:master`。路徑相對於來源根目錄，必須符合已指定的入口。這會為該入口及其子模組設定 `cfg(feature = "master")`，同目錄的其他入口維持原設定。可重複指定多個 feature。`--compiler-targets` 依照上游 GCC 測試腳本，為 `alloc_system.rs` 和 `std_example.rs` 啟用 `master`。後者的 `std::arch::x86_64::*` 仍只在 x64 啟用。

`--compiler-targets` 讓翻譯與稽核共用 [compiler 入口設定](src/compiler-targets.ts)，涵蓋測試、JIT、獨立腳本、範例、舊版 edition、外部 crate 對應和多檔片段。切換架構只需將下例的 `x64` 改成 `arm64`。

```sh
bun run rc2ts --arch=x64 --compiler-targets --library=../rust/library \
  --test-entry=rustc_pattern_analysis/tests/intersection.rs
```

`--fragments=head.rs,tail.rs` 指定上游按順序拼接的來源，所有片段都從第一份檔案的 crate 根解析名稱。輸出仍維持一份來源對應一份 TS。翻譯器能為後段引用的外部型別補上前段的匯入，目前尚未串接跨片段的執行期狀態。

### 指定單一 crate 的 cfg

`--cfg=rustc_data_structures:miri` 會在選擇 Cargo.toml 的條件依賴和解析 Rust 來源時啟用該 crate 的 `miri` 分支，其他 crate 沿用原設定。這只模擬條件編譯，不會執行 Miri。帶值的條件可寫成 `--cfg=demo:mode=read`。用 `--without-cfg=rustc_data_structures:target_has_atomic=64` 移除條件。同一條件不能同時加入與移除。要啟用 Cargo 功能與其依賴，使用 `--feature=crate:name`。

### 跨作業系統查詢

翻譯、`src/import-audit.ts` 及 `tests/callback-audit.ts` 都接受 `--target-os=macos`、`--target-os=windows` 或 `--target-os=linux`，可搭配 `--arch=arm64` 或 `--arch=x64`。省略時沿用執行 Bun 的系統。macOS 使用 Apple Darwin 目標與空的 target_env，Windows 使用 MSVC 設定，Linux 沿用本機 Linux 的 libc，從其他系統指定 Linux 時選用 GNU。此選項用來選擇 Rust 的 cfg 分支、目標 ABI 及依賴。執行 macOS 或 Windows 系統呼叫仍需要對應的執行環境。

在 `src/import-audit.ts` 的稽核指令中，搭配 `--target-os=windows --arch=x64` 或 `--target-os=windows --arch=arm64`，並透過 `--registry` 提供鎖檔對應的 Windows 套件。只查編譯器入口時使用 `--crate-root=rustc_driver`。改用 `--compiler-targets` 會額外檢查 GCC 工具與測試，目前這些目標直接引用 Unix 專用 API，Windows 下會回報 3 筆未解析匯入。

明確指定 `--target-os` 時，如果有 `unresolved` 匯入，`src/import-audit.ts` 會用同一個 CPU 架構在另一個作業系統設定下重新查詢涉及的 crate 入口。JSON 的 `otherTarget` 記錄另一個設定的 `targetOS`、`arch` 和 `provider`。只有入口、目標種類、檔案、模組、匯入路徑、別名與可見性相符，且有單一明確來源時才附上。結果只證明另一個設定下能定位同名匯入，無法單靠這個欄位判斷原因或替代 API。若比較時發生語法例外，報告會保留主要診斷並另列 `comparisonError`。原目標仍計入失敗，翻譯器也不會引入其他平台的符號。

### 重跑回呼路徑抽查

[回呼抽查](tests/callback-audit.ts) 掃描 `compiler/` 裡傳給 `map`、`filter`、`and_then`、`reduce`、`is_some_and`、`flat_map`、`filter_map`、`any`、`all` 的雙段大寫開頭路徑，例如 `map(Local::new)`。每個呼叫位置分開計算。執行 `bun tests/callback-audit.ts` 可看摘要和未定位的位置，不會寫入 `output/`。

當 `map` 緊接著把結果交給 `map`、`flat_map`、`filter_map` 或 `and_then` 的回呼時，查詢會檢查前一個閉包直接回傳的 enum 建構式或 `match` 分支。例如 [候選項篩選](compiler/rustc_trait_selection/src/traits/select/mod.rs) 的 `Ok(Some(...))` 與 `Ok(None)` 都指出成功值是 `Option`，因此能定位 `Result<Option<T>, E>` 上的 `transpose`。這項推斷假設上述方法採用標準的回呼語意，僅檢查單層泛型 enum 與名稱來源，尚未驗證完整型別或自訂同名方法的行為。

加上 `--anonymous --expansions` 可查 `use … as _` 和 `extern crate … as _`。需要沿用標準庫與鎖檔設定，並加上 `--feature=rustc_main:jemalloc` 才能檢查 [配置器巨集](compiler/rustc_driver_impl/src/allocator.rs) 的非空分支。這個選項只影響 Rust 來源的條件編譯。

用 `bun tests/callback-audit.ts --absolute --expansions --json` 搭配上述來源選項，檢查 `use` 以外的絕對路徑。直接引用看 `records`，巨集樣板看 `expansions.records`，以檔名和位置對照。同一樣板可能展開多次，或因條件編譯而沒有展開。

在 `resolveMacroPathsAt` 和 `resolveQuotePathsAt` 中，可傳入開頭的 `::` 或 crate 名稱位置。例如 [cvs!](compiler/rustc_target/src/spec/mod.rs) 的 `::std::borrow::Cow::Borrowed` 會依 [wasm.rs](compiler/rustc_target/src/spec/base/wasm.rs) 的呼叫參數選擇分支並展開重複項目。匯出巨集中的絕對路徑依呼叫端的依賴解析，`$crate` 仍指向定義端。

查詢巨集內的匯入時，將末段名稱、別名、`self`、`*` 或代入名稱的 `$` 位置傳給 `resolveMacroPathsAt`。例如 [declare_passes!](compiler/rustc_mir_transform/src/lib.rs) 的 `use $mod_name::$pass_name as _;`，選取 `_` 或 `$pass_name` 都能看到各次展開的來源。選取 `$mod_name` 可查詢對應模組，回傳的 `item.prefix` 為 `true`。前綴不會建立新的區域名稱，因此 `local` 為空字串。JSON 的 `bindingName` 會顯示實際名稱，例如 `AbortUnwindingCalls`。

反查區塊內的巨集時，輔助巨集依呼叫位置可見的定義選擇。例如 [pat!](compiler/rustc_pattern_analysis/tests/common/mod.rs) 使用稍後才宣告的 `pats!`。若實際呼叫在兩個宣告之後，查詢 `pats!` 裡的 `Constructor` 可追到 [complexity.rs](compiler/rustc_pattern_analysis/tests/complexity.rs) 的七次呼叫。跨 crate 的查詢也會檢查入口的 `extern crate`，例如 GCC 後端透過它使用 `rustc_attr_ir::find_attr!`。

使用 `bun tests/callback-audit.ts --bindings --expansions` 可查關聯型別約束。整樹抽查沿用上述來源和鎖檔設定，並加上 `--library=../rust/library --compiler-targets --test-entry=rustc_pattern_analysis/tests/intersection.rs` 來指定標準庫與共用測試模組的入口。對 `Interned<Self, Value = RegionKind<Self>>`，傳入 `Value` 的位置即可查到 `Interned` 的 `type Value;` 宣告。也可查詢 `IntoSliceIdx<I, [T], Output: RangeBounds<usize>>` 的 `Output`。查詢會沿 trait 別名與父 trait 找出唯一來源，不驗證等號右側的型別或冒號後的條件。

`resolvePathAt` 也沿泛型約束和父 trait 查詢方法與關聯常數。例如 [收集 token](compiler/rustc_parse/src/parser/attr_wrapper.rs) 的 `R: HasTokens` 讓 `R::SUPPORTS_CUSTOM_INNER_ATTRS` 可追到 [HasAttrs](compiler/rustc_ast/src/ast_traits.rs)。多條路徑指向同一個宣告時只計一次，指向不同宣告時報歧義。巢狀函式採用簽名所在區塊可見的匯入，函式內部的同名匯入不會改變原有約束。

查詢 [metadata 解碼](compiler/rustc_metadata/src/rmeta/decoder.rs) 的 `T::Value::decode` 時，解析器也會讀取方法與 impl 的 `where` 子句。此處 `T::Value<'tcx>: Decodable<M::Context>` 指向 [Decodable](compiler/rustc_serialize/src/serialize.rs)。省略引數時，僅採用無引數或 lifetime 寫法唯一的約束。

使用 `bun tests/callback-audit.ts --generic-members --expansions --json` 搭配上述來源參數，按位置抽查泛型成員。先從每個檔案收集型別參數名稱，再找同名開頭的方法、常數和關聯型別路徑，因此也可能列出不同作用域的同名項目。結果分開列出直接定位、巨集展開及 `attributeInputs`。後者可透過 `resolveAttributeInputAt(file, offset)` 查詢屬性巨集及函式簽名中的候選宣告，不能證明巨集會保留該輸入，仍算在 missing 內。

JSON 的 `genericCoverage` 依原始碼位置計數。直接找到來源列為 `direct`。加上 `--expansions` 後，至少展開一次且每次都有來源的樣板列為 `expanded`。屬性重播至少產生一個位置、所有位置都重新定位到輸入候選的 trait 宣告，且匯入與輔助呼叫均能定位時，列為 `attributeReplayed`。其餘屬性輸入列為 `attributeCandidates`。其餘列為 `unresolved`，包含只成功展開一部分的樣板。最外層 `missing` 仍代表未直接定位的數量。

若屬性由 syn 解析具名欄位、以 ToTokens 轉交欄位值，再由 quote 呼叫另一個巨集，`attributeInputs[].forwarding` 可記錄欄位、剖析來源、函式路徑、輸出樣板和接收巨集。查詢會另外檢查支援的控制流程及識別字重寫。這些位置仍保留候選分類。

當欄位名稱使用識別字串列，格式符號由列舉的 `ToTokens` 輸出時，`forwarding.assignment` 會列出該欄位的賦值 token。格式取自實際輸出分支。遇到動態插值則不填此欄。這項查詢尚未判定後續控制流程是否採用該欄位。

若 `quote!` 以 `Option<Expr>` 的迭代器決定是否插入具名參數，`forwarding.shape` 會記錄參數順序、選項是否出現及尾端欄位。假設每個表達式插值各產生一個 Rust 表達式，`candidateRule` 表示符合該形狀的規則編號。遇到可能優先命中的未知規則或多次寫入同一選項時，不推測規則。

若具名函式參數全數列在排除清單、只剩一個自訂欄位，且其他插值可由函式名稱、字串列舉及預設值推導，`forwarding.replayArgs` 會保留重建的呼叫參數。對支援的同步函式，`forwarding.replay` 會記錄依這些參數選出的規則與匯入。`replay.emitted` 追蹤原始欄位表達式直接出現在哪條規則的輸出中。傳給另一個巨集的 token 要等接收方實際輸出才計入。每條記錄的 `tokens` 是該規則經 cfg 選擇後的輸出。`positions[].tokenIndex` 是以零起算的 token 索引，`provider` 和 `traitDeclaration` 是用原函式簽名及輸出位置重新查到的來源。若轉交途中進入巢狀函式，或出現遮蔽泛型的同名型別，會保留位置而不填入來源。

`attributeReplayed` 表示純 Bun 靜態重播通過。它與 `expanded` 分開統計，未執行原生程序巨集，也不保證支援任意 Rust 控制流程。

`forwarding.visitors` 列出已檢查的 `VisitMut` 實作。空陣列表示沿途未偵測到需要檢查的訪客。對無參數的路徑呼叫，只有確認識別字對照表保留原名、改名分支不會執行，且訪客只依該表替換識別字，才會繼續重播。若發現欄位被移除、對照表改名或無法判定的欄位寫入，就保留候選紀錄並省略重播。

`forwarding.returnPaths` 分別記錄正常回傳與 `unwrap_or_else` 備援路徑。每條路徑包含函式名稱 `chain` 與追蹤到的輸出方式 `output`。例如 `surround` 表示將結果寫進回傳的 token stream，`match:4` 表示四個分支都插入同一份內容。只有兩路都能追到相同的巨集與參數時，才會重播含備援的呼叫。每條路徑的 `checks` 列出已核對的提前回傳條件。遇到未能排除的 `return` 或 `?` 時，查詢會保留路徑並停止重播。寫在 `quote!` 中的回傳語句屬於產物。若備援路徑使用自訂的 `syn::parse_macro_input!` 解析器，`token-body-parser` 表示已確認它讀取原始 item、依序解析函式標頭，並以 token stream 保留大括號內的內容。另外會讀完整個函式簽名，核對具名參數與排除清單，並把名稱依順序記在 `forwarding.parameters`。支援生命週期、泛型限制、路徑、借用、切片、元組及簡單的 where 條件。遇到解構參數、接收者或無法解析的剩餘語法，保留候選並停止重播。

`forwarding.optionWrites` 依輸入順序列出選項實際寫入的欄位。以 `#[instrument(level = "debug", skip(x), fields(...))]` 為例，`skip` 會寫入 `skips`。查詢會核對關鍵字分支、逗號解析、預設值檢查、欄位賦值及回傳的物件。未知的條件或可能搶先匹配的分支會阻止重播。這些紀錄來自對受支援 Rust 程式碼的靜態分析，未執行原生程序巨集。

| 檢查 | 意義 |
| --- | --- |
| `parse-fallback` | 原始函式輸入交給 `syn::parse::<ItemFn>`，錯誤由外層備援分支接收。 |
| `non-const` | 輸入沒有 `const` 修飾詞。 |
| `path-argument` | 函式尾端呼叫的引數是路徑，無法符合已檢查的非同步或巢狀呼叫條件。 |
| `declared-parameters` | 排除清單與具名參數一致，且已檢查識別字的擷取與映射。 |
| `synchronous` | 從 `Signature.asyncness` 取得的旗標為假。 |

這項分析以屬性與函式能成功解析為前提，僅涵蓋支援的 Rust 語法形狀。它沒有執行 syn 或程序巨集，也未檢查所有隱含的錯誤路徑。

`resolveMacroRuleImports(file, path)` 可按規則查詢巨集內固定的 `use $crate::…`，也會跟進固定的 `$crate::helper!()` 和 `$crate::api::helper!()`，包含跨套件重新匯出的巨集。路徑含有待代入的名稱時，需要具體引數才能查詢。JSON 的 `attributeInputs[].forwarding.ruleImports` 列出巨集、從 1 開始的規則編號、別名和來源。不同規則可能互斥，因此不會將這些名稱加入呼叫端作用域。

群組匯入會逐項辨認來源，例如 `use { $crate::Item, crate::Local, ::external::Other };`。第一項跟著巨集定義端，第二項跟著呼叫端，第三項從外部套件查找。

有具體參數時，使用 `resolveMacroInvocationImports(file, path, rustTokens(args))`。傳入巨集外層括號內的 Rust 原始碼。結果列出選中的規則 `selected`、展開後的匯入 `imports` 和無法繼續解析的輔助巨集 `unresolved`。同一巨集的相同參數在匯入作用域相同時只追蹤一次。除了直接的 `$crate::name!` 呼叫，也會沿著一般匯入、別名和萬用匯入追蹤輔助巨集。尚未涵蓋任意程序巨集或所有 Rust 表達式。

輔助巨集可以帶模組路徑。以 `via::fetch!()` 為例，`via` 會依呼叫端的區塊別名解析。`::renamed::api::fetch!()` 從外部 crate 名稱開始查找，`$crate::api::fetch!()` 則從巨集定義所在的 crate 查找。這些呼叫作為引數傳進另一個巨集時，只有被選中的規則把引數放回展開結果，才會追蹤其中的匯入。區塊別名也支援原始識別字，例如 `r#type::read!()`。若規則把整個引數交給 `stringify!`，裡面的呼叫不會帶入名稱。

位置查詢也會追蹤文字作用域內巨集直接寫出的同名遞迴呼叫，以及呼叫端可見的其他 macro_rules 輔助巨集。每層重新比對參數，停用的分支與交給其他巨集的輸入不計入直接遞迴。若同一組引數形成循環，`unresolved` 會列出該巨集。

`recursiveCalls` 記錄遞迴呼叫所在的規則及原始碼位置。只有完整規則能唯一對應到定義檔時才填入 offset。巨集稽核的 `via` 會指向已檢查的外層呼叫，沒有具體呼叫的樣板仍列為待查。

`resolveMacroInvocationImportsAt(file, offset)` 可直接傳入巨集路徑起點的 JavaScript 字串索引。它會從 Rust 原始碼擷取參數，依區塊內的 use 別名、macro_rules 宣告順序、子模組宣告時可見的巨集和 cfg 選擇定義。 `#[macro_use]` 模組帶出的名稱只從該模組宣告後開始可見，後續的同名 macro_rules 可以再覆蓋它。

對已建立索引的模組層級程序巨集，`resolveMacroInvocationImportsAt` 會核對巨集定義和完整輸入。例如在 [queries.rs](compiler/rustc_middle/src/queries.rs) 的 `rustc_queries!` 查詢會列出 `_analyzer_hints` 的 `use super::*`。從 [query.rs](compiler/rustc_macros/src/query.rs) 的星號位置用 `resolveQuotePathsAt` 也能反查同一個來源。程序巨集沒有編號的宣告式規則，匯入列以 `rule: 0` 表示。只追蹤可確認的固定匯入，未展開的插值內容仍不列入。

要在原呼叫位置試另一組引數，可傳入第三個參數，例如 `resolveMacroInvocationImportsAt(file, offset, {args: rustTokens("struct_ty; Struct { .0: true }")})`。這會沿用現有的 crate 和作用域，不會寫入來源。這類測試與上游實際呼叫分開統計。

若巨集展開為區塊，區塊內宣告的模組使用獨立作用域。`self` 從該模組查找，`super` 回到外層模組。同名區塊模組不會覆蓋呼叫端既有的子模組。輔助巨集會沿用實際呼叫位置的模組與區塊匯入，回傳的匯入記錄以 `modules` 標示所在的子模組。不同模組即使傳入相同參數，也會分開解析。

展開後的區塊會保留各自的匯入。即使 `use` 寫在呼叫之後，區塊內較早的輔助巨集和其他匯入也能使用它。兄弟區塊各自解析，同一個模式引數若在兩處對應到不同列舉，位置查詢就不推定單一來源。

當呼叫形式為 `producer! { callback! }` 且能從程序巨集取得回呼參數，位置查詢會在呼叫端查找回呼並套用該組參數。`producer` 記錄產生參數的巨集，`selected` 列出回呼選到的規則。`imports[].modules` 記錄展開後的相對子模組路徑，讓 `super::*` 及一般匯入使用正確的模組作用域。例如 [query_vtables.rs](compiler/rustc_query_impl/src/query_vtables.rs) 的 `execute_query_incr` 從對應查詢的模組取得 `Key` 和 `Value`。

自動盤點可執行下列指令。將 `$REGISTRY` 指向已解開的套件原始碼快取。將 `arm64` 改為 `x64` 可重跑另一個架構。

```sh
bun tests/macro-import-audit.ts --import-macros --arch=arm64 --json \
  --macro-env=CFG_RELEASE="$(cat ../rust/src/version)" \
  --macro-env=CFG_RELEASE_CHANNEL="$(cat ../rust/src/ci/channel)" \
  --compiler-targets --test-entry=rustc_pattern_analysis/tests/complexity.rs \
  --library=../rust/library --registry="$REGISTRY" --lockfile=../rust/Cargo.lock \
  --lockfile=compiler/rustc_codegen_gcc/Cargo.lock \
  --lockfile=compiler/rustc_codegen_cranelift/Cargo.lock
```

`--import-macros` 從含有 `use` 的 `macro_rules!` 和具名 `macro` 開始，依原始碼拼寫反查直接呼叫、轉送及 `producer! { callback! }`。同一呼叫由外層及內層樣板重複回報時，只計一次。`unobservedTemplates` 是 `missing` 中沒有找到具體呼叫的樣板數。這個數量無法單獨區分未使用的分支與目前無法展開的分支。提供相依套件原始碼時，盤點也會檢查直接呼叫的外部巨集，沿著 `$crate` 輔助呼叫尋找可能產生匯入的規則。JSON 的 `externalNames` 列出候選拼寫。例如 `tracing::error!` 與 `use tracing::error` 帶入的 `error!` 都能追蹤。同名本地巨集會依作用域分開判斷。樣板中的外部呼叫由外層展開統計。

自動盤點會解析固定的 use 別名，包含巢狀群組和跨檔案重新匯出。別名只用來找候選拼寫，來源仍依呼叫位置判定。尚未涵蓋動態產生的名稱及任意程序巨集。

報告的 `proceduralNames` 列出可辨識、可能產生匯入的程序巨集及別名。以 `symbols!` 和 `rustc_queries!` 為例，盤點會檢查呼叫端三個生成模組的匯入。若沒有提供 `CFG_RELEASE`，`symbols!` 的結果會列為未定位。程序巨集的匯入列採用 `rule: 0`，不會計入宣告式巨集的規則選擇。

已支援的 syn 解析器若在 `quote!` 內產生 `use crate::source::#name as Chosen;`，可將 `#name` 的井號或名稱位置傳給 `resolveQuotePathsAt`。查詢會依呼叫端的引數和 cfg 回報每次展開的實際來源。若插值出現在重複展開的項目內，`occurrence` 從零開始編號。

巨集樣板內的呼叫可用 `resolveMacroPathsAt(file, offset, undefined, true)` 查詢。每個呼叫位置的 `invocationImports` 會保留該次具體參數所選的規則。執行 `bun tests/macro-import-audit.ts --macro=find_attr --arch=x64 --json` 並附上來源參數，可按呼叫名稱抽查整棵 compiler。這項抽查按原始碼拼寫搜尋，不追蹤改名後的其他拼寫。`$crate` 輔助呼叫由外層追蹤。未定位的呼叫或匯入都會計入 `missing`，無匯入的有效規則會獨立計入呼叫數。

若樣板內的識別字是另一個巨集的模式引數，`resolveMacroPathsAt` 會追到接收方展開後的作用域。相同的樣板在兩處呼叫，可能因各自的區塊別名而對應到不同列舉。單次呼叫若將同一引數展開為多個互相衝突的變體，查詢會保留未決結果。

若巨集先接收 `ident` 再組成模式路徑，`resolvePathAt` 會追到展開後的最後一段。例如 [stability.rs](compiler/rustc_passes/src/stability.rs) 的 `find_attr_span!(Stability)` 經過 `find_attr!` 後指向 `AttributeKind::Stability`。若識別字只用來組成路徑前綴，查詢仍保留該前綴的來源。

若選中的規則含 `use $crate::…`，`patterns` 會列出可辨識的 `pat` 和 `pat_param` 最外層路徑，分開查詢 `|` 串接的模式。只讀取該次替換所在區塊的匯入和外層作用域。報告的 `patternPaths` 為辨識出的路徑數，`variants` 為已確認的列舉變體次數。變數綁定、巢狀欄位與其他模式不保證涵蓋，這兩個計數與匯入來源的 `missing` 分開。

`resolvePathAt(file, offset)` 也會依實際的巨集呼叫追蹤模式路徑。查詢 [GPU kernel lint](compiler/rustc_lint/src/gpukernel_abi.rs) 裡 `NoMangle(..) | ExportName { .. }` 的兩個識別字，都能定位到 `rustc_attr_ir` 的 `AttributeKind`。同一個參數若在多處展開，僅在模式解析結果一致時回傳宣告。

對於 `synstructure` 的 `bound_impl` 與 `gen_impl`，`resolveQuotePathsAt` 會依產生的方法或 impl 所宣告的泛型約束，在每個使用 derive 的模組查找關聯型別。約束需要插入動態 token 時會保留未確認狀態。

若外層項目巨集把程式區塊傳入另一個本地 `macro_rules!`，位置查詢會依呼叫時可見的定義展開接收 `block` 的內層巨集，並比對標記前後的 token。內層捨棄的輸入不會被計為已定位。

泛型成員查詢也會讀取 trait、impl、struct、enum 和 union 標頭的參數約束。例如 `trait HttpService<F: Framing>: Service<S = F::F>` 的 `F::F` 會指向 `Framing` 所宣告的關聯型別。解構參數和陣列長度不會截斷簽名。約束若以 `::` 開頭，會保留絕對路徑。

若關聯型別的方法來自通用實作，例如 [查詢快取](compiler/rustc_query_impl/src/execution.rs) 的 `C::Key::try_recover_key`，解析器會核對呼叫端可見的 trait 和實作要求的每個約束。此例經由 `QueryKeyBounds` 同時取得 `StableHash` 和 `Debug`，因此可定位到 `DepNodeKey` 的方法宣告。需提供 `--library=../rust/library` 以解析標準庫。

若關聯型別名稱來自巨集參數，可傳入 `$` 的位置給 `resolveMacroPathsAt`。例如 [declare_lift_into!](compiler/rustc_type_ir/src/interner.rs) 的 `Interner<$($assoc: crate::lift::Lift<J, Lifted = J::$assoc>,)*>` 會依照呼叫端的順序，先查 `BoundVarKinds`、`DefId` 等宣告。`--bindings --expansions --json` 會在每筆成功定位的展開紀錄中以 `bindingName` 標示代入的名稱。巨集匹配規則中用來接收參數的 `Table<$T:ty>` 不列入統計。

加上 `--qualified --expansions` 可改查 `<型別 as Trait>::成員`。例如 [SSA 後端](compiler/rustc_codegen_ssa/src/back/write.rs) 使用的 `<B as WriteBackendMethods>::TargetMachine` 會指向 [WriteBackendMethods 的宣告](compiler/rustc_codegen_ssa/src/traits/write.rs)。使用 `resolvePathAt` 時傳入開頭 `<` 的位置。查詢會依匯入、別名、可見性與 prelude 尋找明寫的 trait，回傳關聯型別、常數或方法的宣告。它不檢查接收型別是否符合全部約束，也不選擇實作。樣板裡的 `$crate` 會在展開時指向定義巨集的 crate，呼叫端匯入的同名 trait 不會取代它。

`resolveQuotePathsAt` 可追蹤 synstructure 的 `bound_impl` 與 `gen_impl` 尾端直接產生的限定路徑。例如 [type_foldable.rs](compiler/rustc_macros/src/type_foldable.rs) 的 `quote!(::rustc_middle::ty::TypeFoldable<::rustc_middle::ty::TyCtxt<'tcx>>)`，可從兩個開頭的 `::` 分別查詢 trait 和泛型引數的來源。對 trait 路徑和產生的方法，每個套用 derive 的型別計一次，包含無欄位的 struct。對逐欄位產生的呼叫，仍依實際欄位數計算。

在 [serialize.rs](compiler/rustc_macros/src/serialize.rs) 中，`add_impl_generic(parse_quote! { #decoder_ty: ::rustc_span::BlobDecoder })` 的約束只屬於 `BlobDecodable`。即使不同 derive 都把結構傳給同一個實作函式，`resolveQuotePathsAt` 仍按加入約束的函式分開查詢。列舉標籤則依啟用的變體數選擇方法，2 至 254 個使用 `read_u8` 和 `emit_u8`，255 個以上使用 `read_usize` 和 `emit_usize`。

解碼方法依欄位最外層的語法選擇。`&T` 與 `&mut T` 會追到 `RefDecodable::decode`，`Option<&T>` 和元組中的參考仍使用 `Decodable::decode`。查詢只計算條件編譯後保留的欄位。

[TypeFoldable](compiler/rustc_macros/src/type_foldable.rs) 遇到 `#[type_foldable(identity)]` 會保留欄位原值，不產生該欄位的折疊呼叫。[TypeVisitable](compiler/rustc_macros/src/type_visitable.rs) 則跳過 `#[type_visitable(ignore)]`。兩種規則獨立計算。例如 [CanonicalUserTypeAnnotation](compiler/rustc_middle/src/ty/typeck_results.rs) 的 `user_ty` 同時帶有兩個屬性，只有 `span` 和 `inferred_ty` 會產生這些呼叫。

[GenericTypeVisitable](compiler/rustc_type_ir_macros/src/lib.rs) 使用 `unsafe_bound_impl`。查詢可分別定位實作的 trait 和每個欄位的預設約束。`#[generic_type_visitable(bounds())]` 或自訂約束會取消該欄位的預設約束，走訪方法仍會處理該欄位。

[泛型約束](compiler/rustc_type_ir_macros/src/lib.rs) 的 `parameter` 會顯示欄位型別實際引用的普通型別參數。例如兩個欄位都引用 `T` 時，`TypeFoldable_Generic` 用同一個集合去重，產生一筆 `T` 的約束。`Lift_Generic` 逐欄位收集，產生兩筆。兩者分別跳過帶有 `type_foldable(identity)` 和 `lift(identity)` 的欄位。型別參數參照以語法辨識，不展開型別別名。

對 [Lift_Generic](compiler/rustc_type_ir_macros/src/lib.rs) 使用的 `parse_quote! { <#param as ::rustc_type_ir::lift::Lift<J>>::Lifted }`，查詢器會追蹤產生的關聯型別，並在展開紀錄中提供 `receiver` 和 `parameter`。例如 [Binder<I, T>](compiler/rustc_type_ir/src/binder.rs) 會記錄 `Binder` 和 `T`。`I` 由訪問器的另一個分支處理。宣告帶預設值的型別參數仍會保留，生命週期與 const 參數則不列入。這項支援限於可追蹤到 `split_for_impl`、型別參數訪問器和最終 `bound_impl` 的樣板。

加上 `--projections --expansions` 可改查 `Self::關聯型別::成員`。例如 [HIR 訪問器](compiler/rustc_hir/src/intravisit.rs) 的 `Self::NestedFilter::INTER` 由 `type NestedFilter: NestedFilter<'v>` 找到 trait 常數宣告。預設型別可以被覆寫，因此這裡不會直接選用 `IgnoreNested` 的值。若在實作中明確寫出 `type TokenStream = TokenStream;`，則沿實作所在作用域的匯入尋找具體型別。查詢標準庫的 `FromIterator` 時需提供 `--library=../rust/library`。

在同一指令加上 `--turbofish` 可改查大寫名稱後跟 `::<…>::項目` 的路徑，例如 `rustc_serialize::Encodable::<E>::encode`。這組樣本會保留前面的模組名稱，與一般回呼分開計算。定位成功只代表找到來源，尚未檢查泛型實參是否滿足約束。

加上 `--expansions`，工具會再檢查直接查詢未定位的路徑。JSON 的 `expansions.templates` 計算實際產生路徑的樣板位置，`expansions.total` 與 `expansions.located` 分別計算展開後的路徑數與定位成功數。這些數字獨立於原始位置統計，可和 `--turbofish` 一起使用。

用 `index.resolveMacroPathsAt(file, offset, caller?)` 查詢 `macro_rules!` 或具名 `macro` 樣板裡的路徑。傳入樣板檔名與路徑開頭的 UTF-16 索引，回傳該次展開中從零開始的序號 `occurrence`、查詢結果 `item` 和可能的名稱衝突 `error`。同檔直接呼叫有 `callOffset`。例如 [check!](compiler/rustc_codegen_gcc/tests/run/transmuted_unsigned_shift.rs) 只寫了一次 `NonZero::<$ty>::new`，但會得到六個呼叫位置。

同一模組中的具名 `macro` 可以在宣告之前使用，也可和同名函式並存。以 [signal_handler.rs](compiler/rustc_driver_impl/src/signal_handler.rs) 為例，Linux GNU 目標下的 `raw_errln!` 可直接沿模組找到宣告，再追蹤巨集內的 `::core::fmt::Write::write_fmt`。

宣告式巨集的 `derive() (...)` 規則與一般 `name!(...)` 呼叫分開匹配。例如 [TryFromU32](compiler/rustc_codegen_llvm/src/macros.rs) 的 `::core::convert::TryFrom` 會對每個套用 derive 的列舉產生一筆紀錄，`receiver` 顯示列舉名稱。[AllVariantsDerive](compiler/rustc_session/src/macros.rs) 經 `pub(crate) use` 改名後仍可從 `$crate` 查到原本的 trait。

對跨檔案的查詢回呼、產生限定路徑的巢狀項目巨集，以及使用 `$crate` 限定 trait 的區塊巨集，查詢器會依已解析的呼叫參數重播，核對展開 token 後再套用呼叫端 cfg。預設檢查定義所在 crate。查詢具名 `macro`，或從 `#[macro_export]` 樣板追蹤匯入及 `$crate` 限定的巨集呼叫時，也會查直接與間接依賴它的本地 crate。可傳入 `caller` 指定另一個呼叫檔案。這類紀錄會給出 `caller` 與 `invocation`，由巨集產生的回呼另有 `producer`。例如 [define_query_api](compiler/rustc_middle/src/query/query_api.rs) 的 `ArenaCached::Allocated` 只在 [查詢清單](compiler/rustc_middle/src/queries.rs) 啟用 `arena_cache` 的欄位出現。沒有回傳紀錄時，無法據此推斷巨集從未執行。

例如 [with_no_queries!](compiler/rustc_middle/src/ty/print/pretty.rs) 內有四個 `$crate::ty::print::…!` 呼叫。將其中一個 `$` 的位置傳給 `resolveMacroPathsAt`，可以分別查到 [查詢清單](compiler/rustc_middle/src/queries.rs) 與 [介面層](compiler/rustc_interface/src/interface.rs) 展開的呼叫。即使外層巨集經過重新命名，`$crate` 仍指向定義巨集的 crate。

當外層巨集呼叫另一個項目巨集時，索引會記錄當下選用的內層規則。例如 [visit.rs](compiler/rustc_ast/src/visit.rs) 和 [mut_visit.rs](compiler/rustc_ast/src/mut_visit.rs) 共用外層的 `common_visitor_and_walkers!`，但各自定義了 `impl_visitable_list!`。查詢兩個樣板的 `Extra` 時，會分別找到 `Visitable` 和 `MutVisitable` 的宣告。

`--expansions` 也會呼叫 `index.resolveQuotePathsAt(file, offset)`，追蹤已支援的 syn 解析器和 `quote! { … }` 樣板。一般宣告巨集的查詢會重播已建立索引的呼叫，核對展開 token，套用呼叫端 cfg 後再解析路徑。可傳入第三個參數指定呼叫端檔案的外層模組。報告中的 `caller`、`inline`、`receiver` 指出呼叫檔、行內模組和接收型別，`invocation` 是作用域內從零開始的呼叫序號。一般與單元測試目標可能使用同一入口檔，請一併查看 `targetKind`。目前只涵蓋解析器能展開的宣告式輸出，無法執行任意程序巨集。

對已完整展開的 `symbols!`，提供 `--macro-env=CFG_RELEASE=…` 後，可在 [symbols.rs](compiler/rustc_macros/src/symbols.rs) 兩處 `use super::Symbol` 的 `Symbol` 位置查詢呼叫端宣告。缺少環境值時不會把推測的名稱當成已確認的展開。

加上 `--turbofish --expansions` 可檢查由 synstructure 產生的欄位呼叫。請透過 `--registry` 提供鎖檔對應的 synstructure 原始碼。以 [序列化樣板](compiler/rustc_macros/src/serialize.rs) 為例，查詢 `::rustc_serialize::Encodable::<#encoder_ty>::encode` 時，把 `rustc_serialize` 開頭的 UTF-16 索引傳給 `resolveQuotePathsAt`。解析器沿著 `#[derive]` 的匯入、已展開的 `#[proc_macro_derive]` 登記函式及其處理函式找到樣板，依呼叫端啟用的 variant 和欄位計算次數，再從該 crate 解析絕對路徑。每個欄位各算一次，`receiver` 指套用 derive 的型別，`occurrence` 指該型別內的欄位序號。

這項靜態分析支援 `each` 及依單一或多個 variant 分支的 `bindings().iter().map(...)`。只有泛型參數內的插值可略過。模組或 trait 名稱來自插值、實作自行篩選欄位等情況仍需額外處理。定位結果指向 trait 宣告，尚未驗證各欄位是否實作該 trait。

函式裡的宣告巨集會保留區塊作用域。例如 [資料流分析](compiler/rustc_mir_dataflow/src/framework/mod.rs) 在函式內用 `newtype_index!` 建立 `BasicBlockRank`。查詢 `BasicBlockRank::ZERO` 會找到該型別的常數，查詢 `BasicBlockRank::new` 則需要當地可見的 `Idx` trait。這兩個名稱都不會因此出現在模組頂層。

若已準備好下方說明的套件快取，可指定標準庫、鎖檔和測試入口重跑兩個架構。以下的 `$cache` 指向含有各套件版本子目錄的快取。

```sh
for arch in arm64 x64; do
  bun tests/callback-audit.ts --arch="$arch" --json --compiler-targets \
    --test-entry=rustc_codegen_gcc/build_system/src/main.rs \
    --library=../rust/library --registry="$cache" --lockfile=../rust/Cargo.lock \
    --lockfile=compiler/rustc_codegen_gcc/Cargo.lock \
    --lockfile=compiler/rustc_codegen_cranelift/Cargo.lock > "$cache/callbacks-$arch.json"
done
```

`located` 計算找到來源檔的次數，其中 `traitDeclarations` 是定位到 trait 宣告的次數。未啟用的條件分支及巨集樣板仍計入樣本總數。`records` 可逐一檢查檔名、行號、字串索引、路徑與定義位置。這項抽查衡量名稱解析，無法推算整個編譯器的翻譯完成率。

### 稽核匯入

可解析行內模組、區塊內的 `use`、`extern crate`、部分 `cfg`、`cfg_attr`、`cfg_select!`、字串路徑的 `include!` 和部分 `macro_rules!` 產生的名稱。能定位宣告的項目仍須有對應的 TS 實作才能執行。程序巨集、外部套件、trait 方法查找和 Rust 命名空間仍有缺口。

```sh
bun test tests/modules.test.ts
bun src/import-audit.ts
bun src/import-audit.ts --json > imports.json
```

[稽核工具](src/import-audit.ts) 先掃描整個 `compiler/`，再從 crate 和建置腳本入口依目前主機條件解析匯入，不寫入 `output/`。JSON 的 `records` 列出每條路徑的來源和狀態，`outside` 列出本次條件未讀入的檔案，`included` 另列 `include!` 讀入的來源。狀態 `expanded` 表示已用 Bun 展開匯入所需的 Rust token 並重新解析宣告。`inferred` 表示只有程序巨集或建置腳本的模板證據。兩種狀態都不能單獨授權產生 TS 匯入。仍有未解析路徑、推斷項目、外部依賴或錯誤時回傳狀態碼 1。可選用 `--macro-source=synstructure:proc-macro=/path/to/synstructure/src/macros.rs` 指定外部巨集宣告和 feature。同一套件的巨集分散於多個檔案時，可重複傳入 `--macro-source`。工具只讀取指定的外部原始碼，不執行第三方巨集程式。實測數字與限制見 [TRANSPILE.md](TRANSPILE.md)。

若要檢查指向 Rust 標準庫的入口，可用 `--library=../rust/library` 指定唯讀來源。稽核會把從該目錄找到的宣告列為 `dependency`。解析器沿著標準庫清單內的 path 依賴查詢再匯出，內部套件不會自動加入使用端的名稱空間。例如 `std::arch::is_x86_feature_detected` 由 `std_detect` 的巨集產生。指定外部巨集來源時，可用 `crate::模組路徑` 指定 `pub macro` 所在的位置。`#[macro_export]` 宣告仍從 crate 根目錄查找。以下範例也提供了 `thread_local!` 的實作和它呼叫的輔助巨集。

```sh
bun src/import-audit.ts --json --library=../rust/library \
  --macro-source=std::thread::local_impl=../rust/library/std/src/thread/local.rs \
  --macro-source=synstructure:proc-macro="$SYNSTRUCTURE_SRC/macros.rs" \
  --macro-source=bitflags="$BITFLAGS_SRC/lib.rs" \
  --macro-source=bitflags="$BITFLAGS_SRC/public.rs" > imports.json
```

`SYNSTRUCTURE_SRC` 和 `BITFLAGS_SRC` 分別指向兩個套件的 `src/`。這些參數只供稽核使用。預設翻譯不需要這些外部目錄，也不執行 Cargo。

### 自動查找標準庫和第三方依賴

提供完整的 Rust `library/` 後，稽核可以沿著 `std`、`alloc` 和 `core` 的重新匯出找到宣告，也會依 edition 的 prelude 查找巨集。`#![no_std]` 改用 `core` 的 prelude。`#![no_core]` 關閉標準庫的自動匯入。 此時查詢未引入的 `::std` 會回傳未找到，明確寫出的 `extern crate std as runtime` 仍可用 `::runtime` 查詢。

解析巨集產生的宣告時，crate 根的 `#[macro_use(bitflags)] extern crate bitflags;` 可以放在 `bitflags!` 呼叫之後。Rust 2018 起，`#![no_implicit_prelude]` 會在該模組及子模組停用這種巨集匯入。Rust 2015 仍會查找。翻譯器按 Rust 模組解析這些名稱，避免用全域 TypeScript 宣告讓其他 crate 也看見它們。

若本機已有套件原始碼，可搭配上游鎖定檔使用。將 `REGISTRY_SRC` 設為直接包含 `tracing-0.1.44/` 等套件目錄的路徑。

```sh
bun src/import-audit.ts --json \
  --library=../rust/library \
  --lockfile=../rust/Cargo.lock \
  --registry="$REGISTRY_SRC" > imports.json
```

稽核以 Bun 讀取 TOML，核對套件名稱和版本，再沿著 manifest 的依賴與別名查找。不下載套件、不執行建置腳本，也不需要逐一列出巨集檔案。若只想指定部分套件，可改用可重複的 `--crate-source=/path/to/package`，該目錄應包含 Cargo.toml。手動指定套件時不核對鎖定檔。

版本篩選使用 Bun.semver，單一普通版本按 Rust 的預設相容範圍處理。若套用鎖定檔的依賴關係後仍有多份符合條件的版本，工具會保留為外部待核對項目。這部分尚未完整模擬 Cargo 的依賴選版、feature 和工作區規則。稽核找到宣告仍不代表有對應的 TS 執行期實作。

### 外部套件的無資料列舉

提供外部來源後，若 `use` 指向套件中直接宣告的公開無資料列舉，翻譯器可以從 Rust 定義產生可執行的 TS 數字 enum。這項功能需要由 rc2ts 管理輸出目錄與 tsconfig。以 Cranelift 為例，使用下列選項即可讓後端按自己的鎖定檔選取套件。

```sh
bun run rc2ts --registry="$cache" --lockfile=compiler/rustc_codegen_cranelift/Cargo.lock
```

例如 `use cranelift_codegen::ir::condcodes::IntCC;` 對應到下列匯入。

```ts
import { IntCC } from "dep:cranelift-codegen-0.138.0::ir::condcodes::IntCC";
```

tsconfig 將路徑對應到 `output/@deps/cranelift-codegen-0.138.0/ir/condcodes/IntCC.ts`。成功翻譯的檔案用到列舉時才會寫入輔助模組。列舉支援依目標篩選變體、隱含序號及安全整數範圍內的整數常數。含資料的變體、複雜判別值運算、關聯函式和 trait 方法仍需另外實作。這些輔助模組不計入 compiler 整檔翻譯數。

直接寫在函式中的 `gccjit::Visibility::Protected` 可以保留為 `gccjit.Visibility.Protected`。翻譯器會產生 `import * as gccjit from "enum:gccjit-8.0.0";`，由 tsconfig 指向只轉出已使用列舉的模組。同一個套件命名空間若也提供型別，例如 `synstructure::Structure<'_>`，產生的模組會一併轉出所需型別。

### 從鎖定檔建立獨立的原始碼快取

GCC 和 Cranelift 後端有自己的鎖定檔。GCC 的 `asm-tester` 另有獨立工作區，需讀取它的鎖定檔才能核對 `compiletest_rs`。`--lockfile` 與 `--registry` 均可重複指定。以下範例會先做一次離線稽核，再用獨立的 [快取工具](src/cache-sources.ts) 從 crates.io 下載報告中的外部套件。`--include` 補上這版 compiler 間接使用或改名的套件。上游更新後，清單可能需要調整。

```sh
cache=$(mktemp -d)
bun src/import-audit.ts --json > "$cache/base.json"
bun src/cache-sources.ts "$cache" "$cache/base.json" \
  ../rust/Cargo.lock compiler/rustc_codegen_gcc/Cargo.lock \
  compiler/rustc_codegen_gcc/build_system/asm-tester/Cargo.lock \
  compiler/rustc_codegen_cranelift/Cargo.lock \
  --include=compiletest_rs,rustc-demangle,cranelift-jit,wasmtime-internal-jit-debug,expect-test,lang_tester,rand_xorshift \
  --include=cranelift-control,cranelift-srcgen,cranelift-codegen-shared,cranelift-entity,cranelift-codegen-meta \
  --include=unic-langid-macros-impl,unic-langid-macros,unic-langid-impl,colorchoice,tracing-attributes \
  --include=serde_core,rand_core,md-5,jobserver,lock_api,digest,serde_derive,schemars,odht,gccjit_sys
bun src/import-audit.ts --json --library=../rust/library --registry="$cache" \
  --macro-env=CFG_RELEASE="$(cat ../rust/src/version)" \
  --macro-env=CFG_RELEASE_CHANNEL="$(cat ../rust/src/ci/channel)" \
  --lockfile=../rust/Cargo.lock --lockfile=compiler/rustc_codegen_gcc/Cargo.lock \
  --lockfile=compiler/rustc_codegen_gcc/build_system/asm-tester/Cargo.lock \
  --lockfile=compiler/rustc_codegen_cranelift/Cargo.lock > "$cache/imports.json"
```

兩次稽核都會在仍有推斷項目時回傳 1，JSON 仍會寫出。只有快取工具連網，使用 Bun 下載套件封存檔、比對鎖定檔 SHA-256、核對名稱與版本，並只寫入 Rust 原始碼和 Cargo.toml。已存在的版本目錄會跳過，建議使用獨立的空目錄。這些檔案可供稽核和翻譯器解析名稱，保留各自的上游授權。

同時提供多份 `--lockfile` 時，解析器會依匯入端的套件名稱與版本找出所屬工作區，再沿該工作區的鎖檔追蹤間接依賴。多個工作區可以共用同一份套件原始碼，各自保留依賴版本與 feature。例如 [print_attribute.rs](compiler/rustc_macros/src/print_attribute.rs) 匯入的 `syn::Ident` 同時包含 syn 的函式與 proc-macro2 的型別。缺少鎖定版本的原始碼時，稽核會把缺少的來源列為 `external`。

若已有建置產物，單檔翻譯、整樹翻譯、匯入與回呼稽核都可加入 `--out-dir=cranelift-codegen-0.138.0=/path/to/out`。解析器會讀取 `include!(concat!(env!("OUT_DIR"), "/檔名.rs"))` 指向的檔案。明確提供的生成結構可用於純型別匯入。外部套件以套件名稱和版本指定目錄，compiler 內部用 crate 名稱。這些工具不會執行 build.rs。沒有提供目錄時，能從建置腳本與產生器追蹤到的宣告只列為推斷。

### 翻譯時提供巨集來源

翻譯器和稽核共用 [來源選項](src/source-options.ts)。單檔或整樹均可使用 `--macro-source`、`--crate-source`、`--registry` 和 `--lockfile`。沿用上方快取時，執行下列任一指令即可提供 synstructure 的巨集規則。

```sh
bun run rc2ts --registry="$cache" --lockfile=../rust/Cargo.lock
bun run rc2ts --macro-source=synstructure:proc-macro="$cache/synstructure-0.14.0/src/macros.rs"
```

### 整樹翻譯進度

各階段的來源設定、完整檔案數和 SSA 後端支援範圍見[翻譯問題紀錄](TRANSPILE.md#整樹翻譯進度)。

其餘檔案仍有未支援的語法或依賴，整樹命令會回傳 1。沒有外部來源時重建會移除需要這些來源的舊產物。

### 外部套件的泛型型別

單檔和整樹翻譯都能加上 `--library=../rust/library`，直接從指定的 Rust 標準庫來源解析型別。例如 `std::fmt::Error` 經由 alloc 轉出，會和 `core::fmt::Error` 共用同一份宣告。這個選項只讀取來源，產生的宣告放在 `output/@deps/`。目前未提供標準庫的完整執行期實作。

提供標準庫時，翻譯器會依 crate 的 edition 查找自動匯入的型別。例如 Rust 2024 的 `Vec`、`Box`、`Result` 和 `String` 可共用一條 `import type`，路徑為 `sysroot-std/prelude/rust_2024`。本地宣告與明確匯入優先。`#![no_std]` 改查 core，`#![no_implicit_prelude]` 和 `#![no_core]` 關閉這項查找。`Vec<T>` 和 `Box<T>` 會保留標準庫宣告的預設配置器型別。這些宣告只用於型別檢查。

外部 crate 的自動名稱與一般型別前導分開解析。現代 edition 預設可以用 `std` 和 `core`，crate 根的 `#![no_std]` 取消自動提供 `std`，`#![no_core]` 則兩者都取消。明確的依賴和 `extern crate` 仍可使用。只提供 `--library` 不會自動引入 `alloc` 或 `test`。`[lib]` 設有 `proc-macro = true` 時，該函式庫可以使用 `proc_macro`，同套件的建置腳本和整合測試各自解析依賴。

提供鎖定檔和套件來源後，翻譯器可沿著公開轉送找到結構和型別別名，依實際定義產生 `@deps/` 下的宣告及 tsconfig 映射。以 [rustc_type_ir 的資料結構模組](compiler/rustc_type_ir/src/data_structures/mod.rs) 中的四行為例，載入三份鎖定檔時，會得到以下片段。

```ts
import type { FxBuildHasher } from "rustc_hash";
export type { FxHashMap as HashMap, FxHashSet as HashSet } from "rustc_hash";
import type * as indexmap from "indexmap-2.14.2";

export type IndexMap<K, V> = indexmap.IndexMap<K, V, FxBuildHasher>;
export type IndexSet<V> = indexmap.IndexSet<V, FxBuildHasher>;
```

當多個版本同時被 compiler 中的 crate 引用時，路徑包含套件版本。只綁定一個版本且無本地同名 crate 時可以沿用 crate 名稱。型別宣告保留來源、泛型參數順序與數量。使用具有預設型別參數的外部結構時，目前需要顯式給齊參數。這些宣告不提供建構子、方法或集合的執行期實作。

透過私有 `use`、模組別名或 `prelude::*` 引入的套件模組也能用在型別路徑中。例如 Cranelift 的 `types::Type` 和 `Type` 對應 `types.Type` 和 `Type`，兩者共用原始定義。對有具名欄位、僅宣告一個生命週期的外部結構，翻譯器會檢查該參數的形式，再將 `synstructure::Structure<'_>` 轉成 `synstructure.Structure`。目前沒有檢查生命週期之間的關係。

### 外部模組的整數常數

[avr.rs](compiler/rustc_target/src/spec/base/avr.rs) 使用 `use object::elf;` 查詢 CPU 對應的 ELF 旗標。翻譯器透過 `import * as elf` 載入用到的 18 個常數，保留 `elf.EF_AVR_ARCH_AVR1` 這類成員存取。以下指令會印出 `1 106 0`。

```sh
bun -e 'import {ef_avr_arch} from "./output/rustc_target/src/spec/base/avr"; console.log(ef_avr_arch("avr1"), ef_avr_arch("avrxmega6"), ef_avr_arch("unknown"))'
```

目前支援直接宣告的公開 `u8`、`u16`、`u32`、`usize` 和 `u64` 常數，可使用十進位、十六進位、八進位、二進位、底線分隔和與宣告一致的整數後綴。`u64` 使用 `bigint` 保留全部 64 位元，其他數值須在型別及 JS 安全整數範圍內。可使用模組別名、明列名稱和群組匯入。常數輔助檔放在 `output/@deps`，由套件版本、模組路徑及內容雜湊區分，讓單檔重建保留其他檔案仍使用的常數集合。

### 原子計數器

在 ARM64、x64 目標上，`std::sync::atomic::AtomicU64` 和 `core::sync::atomic::AtomicU64` 可透過別名或巢狀重新匯出連到 [Bun 相容層](src/atomics.ts)。支援 `new`、`from`、`load`、`store`、`fetch_add`、`fetch_min`、`fetch_max`。讀取與更新回傳的舊值使用 `bigint`。JS Atomics 採循序一致性，Rust 較弱的記憶體順序也會使用這個較強的保證。跨 Worker 時傳遞 `sharedBuffer()` 並以 `AtomicU64.fromShared(buffer)` 連回同一塊記憶體。尚未提供無原生 64 位元原子操作目標的 `portable_atomic` 實作。

完整路徑 `object::elf::GNU_PROPERTY_X86_FEATURE_1_AND` 可以直接指向外部子模組。翻譯器會產生 `object__elf.GNU_PROPERTY_X86_FEATURE_1_AND`，並為這組常數建立 `object/elf@…` 路徑。尾碼是含版本、模組路徑和常數內容的 64 位元摘要，以 Base64URL 表示，供不同匯入集合並存。

匯入 `pub type Alias = dyn Trait + ...` 時，翻譯器可以在定義端解析同模組的簡單 trait 簽名和 auto trait，再提供消費端使用的型別宣告。例如 `MetadataLoaderDyn` 保留兩個讀取方法，以及 `Send`、`Sync`、`sync::DynSend`、`sync::DynSync` 四個約束。這些約束以不同的 TS 型別識別，尚未實作 Rust 的自動推導。`Box<dyn Any>` 在簽名裡寫成 `Box<Any>`，其中 `Any` 為 `unknown`。`Box<T>` 保留 JS 原值，不模擬記憶體分配和釋放。宣告可以檢查方法引數及回傳型別，實際讀取 metadata 仍需要載入器實作。

在只需要型別的模組中，若私有 `use` 指向已確認的公開型別，而提供端尚未翻譯完成，翻譯器可產生 `import type`、對應的 `.d.ts` 和 tsconfig 路徑。例如 `type:rustc_hir::def_id::CrateNum` 經由公開轉送指向 rustc_span 的定義。這些宣告保留型別身分和泛型參數順序，尚未展開底層型別別名或實作泛型限制、方法和建構子。

[rustc_infer 的診斷結構](output/rustc_infer/src/diagnostics.ts) 保留了 `rustc_macros::Diagnostic` 和 `rustc_span::Span` 兩條匯入路徑。翻譯器確認 `derive` 宣告了對應的輔助屬性，將診斷文字和欄位標記保留在 TS 註解中。只有在 Bun 確認兩種寫法產生相同 JS 時，才會為了相似度省略匯入的 `type`。目前可在同一 crate 內引用結構的三個 `Span` 欄位，尚未產生發送診斷訊息的方法。

同一組 `use` 中直接定義於同一模組的型別可共用一行匯入。例如 `use rustc_span::def_id::{DefId, DefIdMap};` 會產生 `import type { DefId, DefIdMap } from "type:rustc_span::def_id";`。分開寫的單項匯入保留各自的路徑。兩者由 tsconfig 指向同一份 `.types.d.ts`，由定義模組決定可宣告的公開型別。Rust 可見性仍由翻譯器在產生匯入前檢查。

當整份 Rust 檔案只用一組 `pub use` 轉送同一來源的具名欄位結構，原模組還無法翻譯時，翻譯器會建立只匯出所選型別的宣告檔。以 [method_autoderef.ts](output/rustc_trait_selection/src/traits/query/method_autoderef.ts) 為例，tsconfig 將 `type:rustc_middle::traits::query::{CandidateStep,MethodAutoderefBadTy,MethodAutoderefStepsResult}` 對應到這份宣告檔。TS 的 `export type *` 只轉送這三個型別，與直接匯入共用型別身分，Bun 執行時會消去整條型別依賴。

下游一次匯入這類公開模組的多個型別時，翻譯器會產生一行 `import type`，並在 tsconfig 將斜線路徑和原本的 Rust 路徑指向同一個 TS 檔。以 [probe.rs](compiler/rustc_hir_typeck/src/method/probe.rs) 的型別群組為例，匯入結果如下。

```ts
import type { CandidateStep, MethodAutoderefBadTy, MethodAutoderefStepsResult } from "rustc_trait_selection/traits/query/method_autoderef";
```

`pub use module::*` 與 `pub(crate) use module::*` 引入的型別和 trait 可直接用於本模組的型別簽名與 `impl`。產生 TS 時仍保留再匯出。不同萬用匯入帶入同名型別時，明確的具名匯入優先，若使用時仍有歧義則回報衝突。

本地宣告的簡單 trait 可搭配從其他模組匯入的實作型別，trait 可以宣告在 `impl` 前後。這條路徑支援沒有回傳值且方法本體為空的實作。只有型別用途的接收者使用 `import type`，不會再匯入本地 trait。

只包含匯入的內嵌模組可用 `export type` 轉送套件的具名欄位結構，以及有私有或受限欄位的元組結構。這會保留泛型與別名，建構函式和靜態方法仍需要執行期實作。

`impl` 的接收者若為 `()`、借用字串或元組，翻譯器會解析組成型別，保留其中的匯入別名。空元組使用 `undefined`，具名生命週期的借用字串使用 `str<$a>`。

`impl Trait for Type` 的 trait 短名也會依 Rust edition 查詢 prelude，支援 `#[prelude_import]` 自訂來源及 `#![no_implicit_prelude]` 停用設定。一般 `use` 路徑仍需按原本的匯入規則解析。

使用既有的轉送檔時，翻譯器會比對來源模組、原始名稱和轉送名稱。若其中一項與目前 Rust 定義不符，翻譯器會停止這次匯入，避免引用舊名稱。

目前支援的欄位包括部分公開純量、靜態字串及同一模組內共用單一生命週期的結構借用。例如 `&'tcx [CandidateStep<'tcx>]` 對應 `readonly CandidateStep[]`，可選借用對應 `T | null`。未支援的欄位會省略，尚未檢查 Rust 的借用規則。

確認為 `proc_macro_derive` 且只在 derive 屬性使用的私有匯入，會生成 `import type` 和對應的 `.derive.d.ts`，由自動生成的 tsconfig 對應。宣告只記錄編譯期巨集的完整名稱。derive 屬性保留於註解，目前沒有實作 Hash、StableHash 或序列化方法。

解析器會從 `#[proc_macro_derive(..., attributes(...))]` 讀取輔助屬性名稱。具名結構的欄位可保留目前結構所使用之 derive 登記的屬性，例如 `#[stable_hash(ignore)]`。支援單一識別字參數及無參數形式，會保留欄位及屬性註解。這不會產生雜湊方法或預設建構子。

若私有子模組已完成翻譯，但公開轉送它的上層模組仍無法翻譯，解析器會逐層檢查 `pub use` 和 `pub use …::*`，核對同名的 Rust 定義和實際 TS 匯出。例如 [spec/mod.rs](compiler/rustc_target/src/spec/mod.rs) 透過 `pub use base::avr::ef_avr_arch;` 公開一個函式。自動產生的 tsconfig 將 `rustc_target::spec::ef_avr_arch` 對應到 [avr.ts](output/rustc_target/src/spec/base/avr.ts)，私有的 `base` 仍不對外開放。這項處理不會推測改名後的匯出或補上整個套件的執行期實作。

若公開 enum 由宣告式巨集展開，所在模組尚未完整翻譯，翻譯器可依匯入需求產生獨立的 `.enum.ts` 與 tsconfig 路徑。目前支援隱含序號的無資料變體，以及最後一個變體帶有可追溯至 `Cow<'static, str>` 的單一欄位。例子是 `Os::Hermit` 轉成 `Os.Hermit`，`Os::Other("外部🧑‍💻")` 轉成 `Os.Other("外部🧑‍💻")`。相似度以展開後的 Rust enum 宣告單獨檢查。方法、trait 和單欄位變體解構仍待支援。

透過公開轉送匯入無資料列舉時，若使用變體且提供端還未完整翻譯，可按需產生數字列舉。例如 `use rustc_structures::CrateType;` 在使用 `CrateType::Rlib` 時會對應至 `enum:rustc_structures::CrateType`。自動產生的 tsconfig 指向定義端的 `.enum.ts`。多個變體以 `|` 共用 match 分支時會產生連續的 switch case。這條路徑支援隱含序號與安全整數範圍內的明確判別值，也支援同 crate 透過 pub(crate) 轉送的列舉。數值不連續時保留缺口，重複或超出安全整數範圍則停止。尚未提供列舉方法或 trait 實作。

數字列舉若有以 `match self` 完整列出變體、回傳布林或字串常值的公開方法，翻譯器可將方法與列舉一起產生。例如參數型別為 `rustc_lint_defs::Level` 時，`level.is_error()` 會轉為 `rustc_lint_defs.Level$is_error(level)`。數字沒有 Rust 的實例方法，產生的名稱包含列舉名，避免與模組函式衝突。具名匯入、私有萬用匯入、重新匯出與模組別名都會核對原始定義。`tsconfig.json` 記錄各使用端需要的轉送，增量更新時移除已無人使用的方法轉送。

同一 Rust 群組內來自相同模組的列舉可共用一條 TS 匯入。私有的模組匯入也能按需使用這個機制。例如 `use crate::llvm;` 使用到的列舉來自 ffi 時，翻譯器可建立 `import * as llvm from "rustc_codegen_llvm/llvm/ffi";`，而 `llvm::debuginfo` 另用 `llvm__debuginfo`。仍須通過 Rust 可見性檢查，無法用部分列舉代替未翻譯的函式。

當同一模組轉送不同來源的無資料列舉，或透過 `pub use ... as ...` 改名時，產生的 `.enums.ts` 會保留使用端看見的名稱。例如 `use rustc_middle::mir;` 可同時使用 `mir::CallSource` 和 `mir::Mutability`。兩者共用 `rustc_middle/mir` 路徑。增量更新依仍存在的使用端重建轉送清單。

列舉經過轉送時，完整路徑與群組匯入也能使用相同的機制。以 rustc_public 的運算子轉換為例，`use crate::mir::{BinOp, UnOp};` 可共用 `rustc_public/mir`，同一檔案中的 `rustc_middle::mir::BinOp::Sub` 則透過 `rustc_middle/mir` 存取。兩邊各自保留 Rust 宣告的判別值。

在函式簽名或 match 分支直接寫完整列舉路徑時，若原模組尚未翻譯，翻譯器可按需產生 `.enums.ts`。例如 `rustc_target::spec::OnBrokenPipe::Kill` 會使用 `rustc_target__spec.OnBrokenPipe.Kill`。自動產生的 tsconfig 以 `rustc_target/spec` 指向這個列舉集合，只包含經過可見性和宣告檢查的項目。若 Rust 函式與私有匯入的模組同名，例如 `sigpipe` 和 `sigpipe::DEFAULT`，TS 會保留函式名稱並使用 `$sigpipe.DEFAULT`。

### ARM64 與 x64

`bun run rc2ts` 預設依處理器選擇架構。也能使用 `bun run rc2ts --arch=x64` 或 `bun run rc2ts --arch=arm64` 指定目標。兩者共用 `output/`，切換目標時請整樹重建。單檔翻譯及 `src/import-audit.ts` 也接受此選項。Rust 名稱 `x86_64` 和 `aarch64` 與各自的 Bun 名稱等效。架構選項控制來源選擇，作業系統與環境仍取自主機。

目前依目標架構提供 x64 的 `fxsr`、`sse`、`sse2` 或 ARM64 的 `neon` 基本條件。Linux 會辨識 GNU 和 musl，並依 `cfg(...)` 或完整目標名稱（例如 `x86_64-unknown-linux-musl`）選取一般、測試和建置依賴。這些預設值不偵測主機額外的 SIMD 指令集。

在兩種處理器上都可以執行以下測試。每次會分別指定兩個架構，再用主機預設值翻譯及執行同一個範例，核對自動產生的 `tsconfig.json` 和實際匯入的 enum。

```sh
bun test tests/modules.test.ts -t 'CPU-specific|optional imports|architecture|target triples'
```

[依賴啟用規則](src/features.ts) 支援 `dep:name`、隱含的可選依賴 feature、`name/feature` 和 `name?/feature`。最後一種只在依賴已啟用時轉送，宣告順序不影響結果。外部快取只啟用實際需要的套件，並遵守 `default-features = false`。本地各 crate 和指定的標準庫預設各自作為稽核入口。翻譯或稽核時可重複指定 `--no-default-features=crate` 取消本地入口對 default 的請求，例如 `--no-default-features=rustc_codegen_gcc`。其他依賴仍能要求該 crate 的預設功能，也可以用 `--feature=crate:name` 個別啟用。同一套件的建置、測試和一般依賴請求會合併，尚未完整模擬 Cargo 的 resolver 隔離規則。翻譯器僅用 Bun 讀取清單，不執行 Cargo。

要單獨檢查某個 crate 和它啟用的依賴，可重複指定 `--crate-root=crate`。只有選中的本地入口會主動要求預設功能。依賴則依各自的清單設定啟用，另行指定的標準庫仍會載入。例如只選取求解器，就能避免 rustc_trait_selection 重新啟用它的 nightly 功能。

```sh
bun src/import-audit.ts --arch=x64 --crate-root=rustc_next_trait_solver \
  --no-default-features=rustc_next_trait_solver --library=../rust/library \
  --registry="$cache" --lockfile=../rust/Cargo.lock
```

同樣的參數也適用於翻譯。指定 `--crate-root` 時批次翻譯只更新選取範圍內成功的輸出及其路徑對照，會保留舊檔。上游刪除檔案後，可執行不帶 `--crate-root` 的整樹翻譯清理過期輸出。獨立的 .rs 入口仍由 `--root` 指定。

沿用[從鎖定檔建立的快取](#從鎖定檔建立獨立的原始碼快取)，可以同時檢查兩個架構及獨立的備援分支。

```sh
bun src/cache-sources.ts "$cache" "$cache/imports.json" \
  ../rust/Cargo.lock compiler/rustc_codegen_gcc/Cargo.lock \
  compiler/rustc_codegen_gcc/build_system/asm-tester/Cargo.lock \
  compiler/rustc_codegen_cranelift/Cargo.lock \
  --include=compiletest_rs,cranelift-jit,wasmtime-internal-jit-debug,expect-test,lang_tester,rand_xorshift,portable-atomic
bun src/compiler-audit.ts --library=../rust/library --registry="$cache" \
  --macro-env=CFG_RELEASE="$(cat ../rust/src/version)" \
  --macro-env=CFG_RELEASE_CHANNEL="$(cat ../rust/src/ci/channel)" \
  --lockfile=../rust/Cargo.lock --lockfile=compiler/rustc_codegen_gcc/Cargo.lock \
  --lockfile=compiler/rustc_codegen_gcc/build_system/asm-tester/Cargo.lock \
  --lockfile=compiler/rustc_codegen_cranelift/Cargo.lock > "$cache/architectures.json"
```

[雙架構稽核](src/compiler-audit.ts) 依序啟動獨立的 Bun 程序。兩個架構都包含單元測試、整合測試、JIT、範例與獨立測試入口。第三次移除 rustc_data_structures 的 unix 條件，並關閉 rustc_codegen_gcc 入口的預設功能，檢查備援實作和非 master 分支。接著分別在 ARM64 和 x64 單獨檢查未啟用 nightly 的 rustc_next_trait_solver。另在兩架構各自移除 rustc_data_structures 的 `target_has_atomic="64"`，驗證 portable-atomic 的巨集宣告與再匯出。這只切換該 crate 的條件，依賴仍沿用各架構設定。最後兩組以 miri 條件檢查 memmap.rs 內的區域匯入。`covered` 計算至少讀入一次的 .rs 數量。`profiles` 保留各次結果與推斷項目，有推斷或缺漏仍回傳 1。上游測試目錄、舊版 edition、外部 crate 對應和產生器片段的設定集中在 [compiler 入口設定](src/compiler-targets.ts)，通用解析器不依檔名猜測匯入。

### 核對已發布的生成宣告

若無本機 OUT_DIR，可用 [published.ts](src/published.ts) 下載特定版本的 rustdoc JSON 及其指向的生成原始碼。沿用上面的快取，將這一步和離線稽核分開執行。

```sh
bun src/published.ts cranelift-codegen 0.138.0 opcodes.rs inst_builder.rs \
  > "$cache/cranelift-docs.json"
bun src/compiler-audit.ts --library=../rust/library --registry="$cache" \
  --macro-env=CFG_RELEASE="$(cat ../rust/src/version)" \
  --macro-env=CFG_RELEASE_CHANNEL="$(cat ../rust/src/ci/channel)" \
  --lockfile=../rust/Cargo.lock --lockfile=compiler/rustc_codegen_gcc/Cargo.lock \
  --lockfile=compiler/rustc_codegen_gcc/build_system/asm-tester/Cargo.lock \
  --lockfile=compiler/rustc_codegen_cranelift/Cargo.lock \
  --published="$cache/cranelift-docs.json" \
  --shared-output=cranelift-codegen-0.138.0/opcodes.rs \
  --shared-output=cranelift-codegen-0.138.0/inst_builder.rs > "$cache/verified.json"
```

也可以沿用相同快取，核對每個啟用檔案的匯入位置。每個實體檔案只選一個入口。共用測試模組由 `--test-entry` 指定入口，多個目標的名稱解析仍由整樹稽核分別檢查。

```sh
bun tests/import-position-audit.ts --arch=arm64 --compiler-targets --expansions --json \
  --test-entry=rustc_pattern_analysis/tests/complexity.rs \
  --library=../rust/library --registry="$cache" \
  --macro-env=CFG_RELEASE="$(cat ../rust/src/version)" \
  --macro-env=CFG_RELEASE_CHANNEL="$(cat ../rust/src/ci/channel)" \
  --lockfile=../rust/Cargo.lock --lockfile=compiler/rustc_codegen_gcc/Cargo.lock \
  --lockfile=compiler/rustc_codegen_gcc/build_system/asm-tester/Cargo.lock \
  --lockfile=compiler/rustc_codegen_cranelift/Cargo.lock \
  --published="$cache/cranelift-docs.json" \
  --shared-output=cranelift-codegen-0.138.0/opcodes.rs \
  --shared-output=cranelift-codegen-0.138.0/inst_builder.rs
```

`located` 計算已確認來源的匯入，別名和原名共用一筆。`deferred` 另列未直接解析的原文位置，其中 `template` 表示宣告式巨集樣板。用前面的巨集盤點核對實際呼叫。`failures` 和 `graphErrors` 分別列出位置及模組圖的問題。將架構改成 `x64` 可核對另一個目標。

加上 `--expansions` 會逐一反查樣板內各匯入名稱，包含群組、萬用匯入與代入的名稱。`expansions.calls` 計算各名稱的展開次數，因此同一個呼叫若帶入三個名稱會計三次。`incomplete` 記錄有展開卻未全部定位的項目，並使指令回傳非零狀態。`unobserved` 另計在本次選定的入口未觀察到展開的位置。這些位置不計入成功數。

只有本地產生器可追蹤到的名稱，且版本、檔名、完整 Rust 路徑、公開宣告種類、行號與啟用條件均符合，才採用這份證據。稽核會重算來源 SHA-256 檢查快取內容，這個雜湊由下載工具計算，沒有來自鎖定檔的獨立簽章。請只使用可信來源建立的快取。

`published` 表示與發布文件的 CPU、作業系統和環境相符。`shared-published` 則表示明確指定共用來源。此版本的兩份檔案由 Cranelift 的共享指令定義產生，詳見 [TRANSPILE.md](TRANSPILE.md)。預設禁止跨目標採用，更新版本時請重新核對。提供 `--out-dir` 時優先使用本地生成檔。這些證據均不會授權直接產生 TS 匯入。

查詢生成項目時，`file` 保留呼叫 `include!` 的 Rust 模組位置，`generatedSource` 另列檔名、來源種類及位置。來源可以是本機 `out-dir` 檔案、`published` 或 `shared-published` 的發布文件連結。透過別名查詢 trait 方法或關聯型別時也會帶入這份資訊。文件行號可能涵蓋整個 trait。僅推斷出名稱時不提供來源。回呼稽核也接受 `--published` 與 `--shared-output`。

### 程序巨集與名稱解析

用 `resolvePathAt` 查詢 `#[instrument(...)]` 時傳入 `instrument` 的起點。查詢 `#[derive(...)]` 或 `#[derive_const(...)]` 時傳入清單內個別路徑的起點。解析器先套用 cfg，再依巨集種類、匯入和作用域尋找宣告。一般屬性內部的參數由巨集自行解讀，不直接視為 Rust 路徑。

內建 derive 與屬性巨集需要提供 `--library=../rust/library`。解析器依匯入與目前 edition 的 prelude 找到 core 中的宣告，再讀取 `rustc_builtin_macros` 入口的 `register_derive!` 和 `register_attr!`，區分兩種巨集。明確的同名匯入會遮蔽 prelude，停用隱式 prelude 時也不自動補入。

翻譯與稽核共用 `--macro-env=NAME=value`，只把明列的值提供給巨集解析器。上面的指令使用上游版本號當作稽核範例。若有實際建置使用的 CFG_RELEASE，請改用該值。未提供時，依賴環境變數的符號表仍列為推斷。工具不會自行讀取同名的主機環境變數。

解析器支援部分 syn 輸入語法、quote 插值和查詢回呼。透過 `moduleIndex(...).resolvePath(...)` 查詢展開產生的名稱時，`expansion.origin` 記錄來源，`expansion.tokens` 保留這次展開用於匯入解析的 Rust token。以查詢為例，工具會先將簽名和修飾詞交給上游的 macro_rules 規則，再解析規則產生的模組和 use。報告的路徑總數因此可能增加。這些 token 用於定位名稱，尚未完整處理原始碼位置、文件註解、巨集衛生和型別檢查。

### 檢查泛型方法與呼叫端

執行 `bun test tests/records-receivers.test.ts`。這組測試會從 Rust 模組索引解析 trait 及參數，核對每個 TS 檔與型別片段的來源和相似度，並在 JIT 和 Native AOT 下記錄真正發生的方法呼叫。另一個獨立模組改用氣象站的泛型型別、中文類別和不同方法名，驗證同一組規則。

`@/` 開頭的路徑指向翻譯器根據模組原始路徑產生的接收者型別和方法，對應表在 `output/tsconfig.json`。`export declare abstract class` 和 `interface` 描述呼叫者提供的物件，本身沒有執行期實作。靜態建構函式由翻譯器核對簽名後直接寫進各實作類別。測試用的記錄器只觀察呼叫和副作用，不能據此宣稱整個參數布局、ABI 或後端已翻譯。

新增借用和方法規則時，要檢查泛型實參、接收者的可變性、`Copy` 限制和實際定義的可見性。透過 `Deref` 取得的欄位也必須核對方法本體。另一個模組若要寫到同一個投影檔，需要有一致的內容。測試必須涵蓋單獨編譯看不到的合併呼叫，包括短路、提前回傳、分支邊界和未選到的路徑。

執行 `bun test tests/records-size.test.ts` 可同時驗證兩組可失敗的建構函式。呼叫端以 `bigint` 傳入 `u64`，傳給 `impl TryInto<u64>` 的 JS 數字必須是安全整數。相容層負責整數邊界和標準庫操作。保留 Rust 方法內的轉換順序、位元運算、提前回傳與目標設定查詢。整合時同時執行 `tests/records-results-aot.ts` 和 `tests/records-size-aot.ts`，逐一比較 JIT、Native AOT 和 `--explain=json`。

執行 `bun test tests/records-conversions.test.ts` 可檢查巨集產生的建構函式。先由 `use` 找到宣告，再以原始匹配器與展開式檢查建構式的名字、列舉值和大小。解析 `Into<T>` 時，確認 `From<S> for T` 的實參與回傳型別，呼叫端仍直接傳入 `S`。比較 `tests/records-conversions-aot.ts` 在 JIT 與 Native AOT 的呼叫順序、結果與 `--explain=json`。檢查名稱的 JS 反射只在 JIT 測試使用。包含建構式的片段和整檔呼叫端必須分開計分與記錄。

### 測試巨集回呼

執行 `bun test tests/records-callback.test.ts`。傳給巨集的字面值需要保留原始詞法、順序、重複項與尾逗號，直到下一個匹配器使用它們。型別片段需要能還原相同 token，例如 `&'tcx T` 的生命週期與型別名稱之間不可刪除空白。除了逐項檢查，還要使用呼叫端的實際匹配器還原宣告或方法，並比較 JIT 與 Native AOT 的結果。

執行 `bun test tests/records-deref.test.ts` 可核對多層自動解參照。以實作模組的可見性核對 `deref` 取用的欄位，讀取外部欄位則使用呼叫端的可見性。匿名生命週期 `'_` 只佔用實參位置。巨集產生的結構可供型別查詢，比對相似度時仍須使用原始宣告。

### 列舉的資料型別和忽略內容的模式

執行 `bun test tests/records-variants.test.ts`。從實際列舉沿欄位型別收集同一模組內的宣告。保留單元、元組和具名欄位的區別，驗證型別參數和每條 `use` 的定義身分。`T::Case(..)` 只忽略資料內容，仍須檢查變體和種類。別名和具名引入必須保留，原始碼透過模組名稱限定的型別才使用命名空間。只投影被引用的型別，不計入同檔案內的其他型別或方法。

### 共享儲存與可變迭代

執行 `bun test tests/records-storage.test.ts`。透明包裝轉為主機陣列前，須驗證索引參數、儲存欄位、`IntoIterator`、`DerefMut` 和切片實作。上游如果改成自訂迭代順序就要重新處理。`@rc2ts/collections` 提供單一 JS 執行環境內的儲存介面。替換 `Arc` 時將舊擁有者交給 `Arc.new` 釋放，測試中持有的複本也要明確釋放。上游的重設條件和分支保留在產物並納入相似度。

對 `use super::*` 等萬用匯入，先查詢名稱，再確認每條可見的轉匯出路徑。`bun test tests/records-prelude.test.ts` 檢查同名遮蔽、列舉變體、私有路徑、匯入循環及找不到的來源。無法解析的萬用匯入不能作為名稱不存在的證據。

執行 `bun test tests/records-retain.test.ts` 會從已索引的原始結構建出四個相互引用的投影，各自檢查相似度，再一起執行。`retain_mut` 必須維持陣列與保留項目的身分，失敗時僅移除先前已判定應刪除的項目。另檢查跳過項目的除錯資訊是否依序轉移、最後一筆是否交給區塊，以及配置好的空向量和 `None` 的區別。若上游 `outline` 增加其他操作，先停止套用直接轉交閉包的實作。

執行 `bun test tests/records-static-strings.test.ts` 可驗證靜態字串與執行緒區域快取。只在上下文能證明位元組迴圈邊界和借用生命週期時使用這組規則。`@rc2ts/flow` 透過自動產生的 `tsconfig.json` 解析，沿用每次翻譯開始時的路徑快照，最後一個引用消失時清除對應路徑。主機負責編解碼、索引與儲存，原始掃描迴圈、大小寫條件和映射表命中分支必須由 Rust 翻譯產生。

執行 `bun test tests/records-unit-methods.test.ts` 可核對無資料列舉的固有方法。共享借用只讀取變體時，允許以穩定的單一實例表示每個變體。每個方法都要檢查覆蓋、順序和回傳型別。可直接建立資料表的回傳值只限純常數，具副作用的呼叫須保留惰性求值。

執行 `bun test tests/records-{deref,generated-queries}.test.ts` 可檢查跨模組的方法與欄位追蹤。對巨集產生的查詢，接收者依照定義身分辨識，參數和結果則從產生該方法的模組解析。鍵型別相同仍須檢查轉換本體。實作若在轉換時增加其他行為，禁止直接傳回參數。

- 追蹤使用 `trace(pattern)?.(value)` 或 `trace(fields,pattern)?.(value)` 延遲取值，透過 `onTrace` 訂閱及解除。新增列舉比對時先驗證各臂、型別與覆蓋範圍，有副作用的分支用固定參數的惰性回呼，測試見 `tests/records-flow.test.ts`。

### MIR 訪問方法和排程條件

執行 `bun test tests/records-passes.test.ts --timeout 120000` 核對整檔翻譯、投影門檻、匯入身分和翻譯順序。`tests/records-passes-aot.ts` 同時使用兩份產物並記錄查詢次數。正式翻譯由鎖定的 tracing 原始碼驗證巨集展開，測試也會傳入錯誤層級的同名巨集，確保不能套用。

`output/rustc_mir_transform/src/index.ts` 提供 `PassCtx.for_body(tcx, def_id)`。先以 `const should_run_pass = specialize(RemovePlaceMention)` 建立泛型函式，再把不同 pass 及上下文傳給 `should_run_pass(pass, ctx)`。型別名稱、追蹤訊息和刪除條件來自 Rust。完整的查詢引擎、Session 和通用排程仍待接入。擴充 pass 時要同時檢查單獨編譯、共用呼叫、實際刪除結果、除錯資訊的轉移及快取身分。

### 跨模組方法的輸入型別

執行 `bun test tests/records-inputs.test.ts --timeout 120000` 驗證關聯型別預設值、方法解析和追蹤。另以 `tests/records-inputs-aot.ts` 同時測試接收者和引數的身分。翻譯前先從 Rust 宣告核對方法和可見性，保留原始呼叫。呼叫端提供介面中的具體方法。`.input.d.ts` 無執行邏輯，不能當成方法實作。新增輸入型別時也要跑 `tests/modules.test.ts`，確認純欄位存取和既有的轉匯出不受影響。

執行 `bun test tests/records-{inputs,coverage}.test.ts --timeout 120000` 核對跨模組呼叫。使用 `tests/records-coverage-aot.ts` 比較有無內聯資料時的回呼順序與執行次數。若放寬 `Option` 的表示方式，需要同時測試零、`false`、沒有值和有副作用的備用分支。若放寬共用切片的轉型，要分別確認 `Deref` 與 `DerefMut` 的來源。父模組私下匯入的名稱在子模組仍可見。萬用匯入與具名匯入一律以原始模組的名稱解析為準。

### 位置欄位的回歸測試

執行 `bun test tests/records-positional.test.ts tests/tree.test.ts`。檢查 `pub (T, U)`、`pub(crate) T`、借用字串、錯誤的解構、建構子和連續欄位。測試整樹的失敗路徑時使用實際缺少的型別。合法的 `struct X<T>(T);` 已能翻譯，但單獨檔案夠短，仍可用來檢查相似度阻擋。

檢查 derive 輔助屬性時可執行 `bun test tests/payload-attributes.test.ts`。測例使用兩個提供者，分別提供 derive 和常數，並涵蓋未知屬性、無法解析的常數、重複選項與清單中的函式呼叫。

### 標準庫的程序和字串測試

執行 `bun test tests/host-std.test.ts`。測試會建一個使用當前 Bun 的臨時命令，將測試中的 `PATH` 限制在該目錄，不需要外部編譯器。Android 的巢狀子程序若缺少 Termux 的執行支援，會在啟動暫存腳本時得到 `EACCES`。測試只在 Android 傳遞原本的 `LD_PRELOAD` 供啟動環境使用，保持命令搜尋路徑隔離。使用者自己執行譯出的建置輔助函式時，仍會依上游邏輯查詢外部工具。

帶資料的列舉可執行 `bun test tests/payload-enum.test.ts tests/records-positional.test.ts`。同時覆蓋無資料、位置欄位、具名欄位及跨模組別名。修改欄位解析時要分別測 `Variant(A, B)` 與 `Variant((A, B))`，兩者在 Rust 的引數數量不同。

### 泛型記憶體操作

用 `bun test tests/associated-impl.test.ts` 檢查泛型實例化及簽名。`bun tests/associated-impl-aot.ts` 會對照兩個配置器執行實際呼叫。`mem<T>` 的建構參數來自已知的型別資訊，不可將未知型別預設為不需要析構。

### 驗證 Unix 命令列引數

執行 `bun test tests/host-exec.test.ts`。測試翻譯時將工具名稱指定為暫存目錄內的 `capture`，子行程的 `PATH` 限定在該目錄。核對空字串、中文與 emoji、字面上的 `$HOME`、已有與未指定 `--sysroot`、環境及離開狀態 23。驗證這類啟動程式時，請先確認目標命令是測試替身，避免意外啟動建置。

### 驗證純量 trait 方法

執行 `bun test tests/associated-impl-scalar.test.ts`。額外的 `tests/associated-impl-scalar-aot.ts` 直接匯入產出檔並比較多個實例、`bigint` 精度及集合的原生鍵行為。測試同時涵蓋除錯斷言開關與錯誤來源的同名 trait。

### 核對短路呼叫

執行 `bun test tests/records-controls.test.ts`。修正跨模組條件式時，除檢查輸出真假值，也要核對條件中兩個方法各自的呼叫次數。特別保留 `Some(false)` 的測例，避免用 JS 的真假值判斷代替 `Option` 分支。

### 驗證 `include!` 的作用域

執行 `bun test tests/host-include.test.ts`。在相對路徑不變時，替換提供端實際譯出的函式、增加同名巨集或改成私有宣告，都應讓不再等價的具名匯入失效。驗證命令轉送時使用暫存的 `capture`，腳本的 `PATH`、`HOME` 及工作目錄皆在測試目錄裡。

### 診斷模組的純型別出口

`bun test tests/associated-impl-derive.test.ts` 會檢查具名型別、完整的 `use` 群組、單元類別與欄位屬性。`@diagnostics.d.ts` 由翻譯器隨相依圖產生，只包含可追溯來源的 `export type`，不計入通過的 Rust 整檔數。`Bun.Transpiler` 必須確認調整前後的執行程式碼相同。

### 驗證大型列舉的分支

執行 `bun test tests/payload-matches.test.ts`，並以 `tests/payload-matches-aot.ts` 驗證新舊建構器的值可交由同一套方法判斷。檢查常值分支時由原始 Rust 的宣告順序推導序號，動態分支另外檢查實際方法呼叫次數。修改資料形狀後也要跑 `tests/records-attributes.test.ts` 和 `tests/records-inputs.test.ts`。

### 路徑欄位的執行測試

執行 `bun test tests/host-records.test.ts`。用上游靜態工廠建立不同的路徑基底，再呼叫同一個實例方法。驗證字串時檢查路徑物件的 `text`，並確認原目錄沒有被 `join` 修改。保留單檔與含呼叫端兩種 Native AOT 探針。

### 驗證裝箱型別與名稱遮蔽

執行 `bun test tests/associated-impl-derive.test.ts tests/records-inputs.test.ts`。將標準庫的 `Error` 改名後仍需追到相同的 trait。改成同名本地項目或加入未支援的 trait 約束，應拒絕輸出。檢查 `std` 的型別出口能沿著原路徑指到具體宣告。

### 驗證非零除法與元組走訪

執行 `bun test tests/records-iterations.test.ts`。測試包含改名匯入、不同欄位寬度、`u64::MAX`、零值觸發 `unwrap` 失敗、Unicode 字串及獨立的 TypeScript 產物。變更 `NonZero` 時也要驗證 `rustc_abi` 的 `Align.from_bytes`，兩者共用建構器和寬度檢查。

### 檢查額外的 trait 約束

執行 `bun test tests/records-bounds.test.ts`。測試變換條件順序、縮小輔助函式的需求，再分別拿掉必要條件。同名型別需要解析到提供端的 trait，並檢查 `HasTargetSpec` 型別出口的方法。

### 驗證完整模組接替局部的列舉

執行 `bun test tests/{host-format,records-attributes,symbol-fragment,parser-fragment,function-fragment}.test.ts`。整樹重建供應端後再執行 `bun src/symbol-fragment.ts` 和 `bun src/function-fragment.ts`。測試包含新舊消費端、字串解析和格式化失敗，以及調換成員、變更判別值、註解內假宣告和巢狀同名列舉。比較兩次整樹時要核對成功的檔名集合，避免檔數相同卻丟失原本的呼叫端。

### 屬性 parser 與 glob 匯入

執行 `bun test tests/records-attributes.test.ts`。重建後核對 `tests/records-attributes-aot.ts` 中四個 parser 的路徑、適用目標順序、穩定性與帶資料的建構器。單獨驗證共享的 trait 與列舉投影，避免其中一份使用不同的變體序號。

### 檢查區間和轉換建構器

執行 `bun test tests/payload-receivers.test.ts tests/records-receivers.test.ts tests/records-conversions.test.ts`。對照 Rust 的範圍端點，保留小於與小於等於的差異。除了單獨檢查模組，也要跑 `tests/payload-receivers-aot.ts`，檢查函式回傳值、`FnAbi` 欄位、陣列容量和實際位寬。

### 驗證有狀態的呼叫慣例

執行 `bun test tests/records-state.test.ts`。`tests/records-state-aot.ts` 透過提供端的呼叫紀錄觀察是否改走堆疊。保留連續呼叫、重新建立物件、零除數的倍數判定及最大無號值。共用 `MutU32` 的變更還要比較開啟和關閉溢位檢查時的結果。

### 驗證向量與診斷工廠

執行 `bun test tests/vector-records.test.ts tests/records-inputs.test.ts`。`tests/vector-records-aot.ts` 以零、一、二及四個輸入檢查輸出順序、缺值預設、超過顯示上限的剩餘數量與回呼次數。保留中文、emoji 和結合字元，避免無意間改成依 UTF-16 單位切割。

### 跨模組方法的可變綁定

執行 `bun test tests/records-input-bindings.test.ts tests/records-controls.test.ts`。測例同時使用具名型別及純量作泛型預設值，透過 `&'a self` 呼叫傳入物件的方法，再重新綁定函式參數及區域純量。刪除 `mut`、使用未宣告的生命週期及錯誤的型別都應被拒絕。

### 有界陣列前後的寬度

`tests/payload-receivers-aot.ts` 同時檢查 `ArrayVec` 插入前後的元素身分與位寬。執行 `bun test tests/payload-receivers.test.ts` 可比較 JIT 和 Native AOT 結果，並確認共用檢查函式裡的 `Size.bits()` 呼叫沒有回退。

### 驗證巨集產生的靜態記錄

執行 `bun test tests/host-statics.test.ts`。從原始碼的列表和靜態宣告各自取得順序與數量，檢查重複呼叫是否建立不同的向量，並比較預設層級、版本、未來不相容原因、旗標及自訂文字。巨集別名必須回到同一個定義，缺少欄位或來源時保留錯誤。

### 標準庫共用路徑的回歸

`bun test tests/modules.test.ts tests/target-factories.test.ts tests/records-iterations.test.ts` 同時涵蓋具名與內嵌的型別匯入、所有目標工廠、混合型別斷言和獨立的元組程式。只測各目標的單檔 Native AOT 容易漏掉共享函式的型別合流。

### 多種呼叫慣例共用列舉

`bun test tests/payload-pattern.test.ts tests/records-bounds.test.ts` 會同時檢查帶資料的分支、元組條件、固有方法與 trait 的方法，以及具名匯出。更新共用表示法時一併檢查 `tests/payload-combined-aot.ts`。測試刻意讓不同列舉出現相同的數字，並驗證對應的 `Target` 型別及其方法簽名都出現在具名匯入指向的模組中。

### 泛型方法轉送的聯合檢查

`bun test tests/associated-impl-bound.test.ts` 包含實際的 `Upcast`、更換名稱和參數順序的雙方法 trait，以及缺少限制、錯用型別和多餘副作用的反例。`tests/associated-impl-bound-aot.ts` 需要在同一個行程呼叫三種提供者才能重現閉包捕捉時的回退。透過回傳物件呼叫方法，讓 `this` 保有對應的提供者。

### 同一份輸入多種 ABI 實作

`bun test tests/payload-modes.test.ts tests/payload-pattern.test.ts` 同時編譯帶資料的傳參模式與不同的呼叫慣例。`tests/payload-combined-aot.ts` 在同一入口帶入多種資料配置，避免單獨驗證時漏掉跨模組的 Native AOT 回退。更動 `Cases` 時需同時核對混合元組、單欄元組及具名欄位的執行期表示。

### lint 符號與靜態資料

`bun test tests/enum-symbols.test.ts tests/host-statics.test.ts tests/payload-matches.test.ts` 檢查同名巨集及 trait、原始符號表、帶資料變體如何取得已完成的記錄型別，以及不可變靜態值和可變向量。改動 `Object.freeze` 的時機時，對每個物件完成更新後再凍結，並保留原來的型別與物件身分。

### 本地記錄與外部方法

`bun test tests/input-data.test.ts tests/records-coverage.test.ts tests/records-input-bindings.test.ts tests/modules.test.ts` 會檢查實際查詢、改名的接收者、反向比較與錯誤的泛型限制。`tests/derivation.ts` 為獨立測試提供 `decl_derive!` 的註冊形式，整樹檢查使用實際相依來源。新增純型別列舉時確認原有使用者仍能沿著 Rust 轉匯出取得同一個型別，避免產生 `typeof` 指向已被 TypeScript 擦除的值。

### 共用原子儲存

`bun test tests/atomics.test.ts` 覆蓋單執行緒及共享記憶體的行為。`tests/host-atomics-aot.ts` 在同一可執行檔中建立緩衝區、呼叫不同原子操作，再讀取結果。修改此路徑也要執行 `tests/modules.test.ts` 中的 `AtomicU64` 跨模組 Worker 測試。

### 可變借用和整數運算

`bun test tests/payload-arithmetic.test.ts tests/payload-modes.test.ts tests/payload-pattern.test.ts` 檢查 64 位元邊界、許多次連續呼叫後的暫存器數量和實際寫回欄位。合併測試必須在同一個 Native AOT 模組中讀寫不同的列舉配置，並核對 JIT 和 Native AOT 的最終狀態。

### 固定字寬巨集與原生整數

`bun test tests/host-words.test.ts tests/atomics.test.ts` 檢查不同字寬的巨集呼叫、別名、負例、邊界值、共享記憶體與真正會失敗的斷言。`src/host-word-program.ts` 核對入口和巨集參數，`src/host-word-expr.ts` 做型別驗證，`src/host-words.ts` 提供 Bun 原生運算。擴充時要同時驗證來源的重新命名與錯誤文字常值，確認程式仍逐次執行巨集運算。

### C 入口的區塊標籤

`bun test tests/records-c.test.ts tests/host-words.test.ts` 檢查函式指標、引數、巢狀 unsafe 及 64 位元整數的邊界。`unsafe:` 只標示 Rust 區塊的範圍，在 JavaScript 中仍是普通區塊。勿用此標籤改變對非法存取的判定。

### 泛型資料定義

`bun test tests/derived-data.test.ts` 驗證條件 derive、具名欄位、元組、巢狀變體和別名中的關聯型別。`tests/derived-data-aot.ts` 將三份實際模組放入同一入口，包含 UTF-8 字串、emoji 與多個 `Copy` 提供者。新增限定路徑時應核對原 trait 中是否宣告該關聯型別。

### 巢狀欄位的呼叫慣例

`tests/payload-traversal.test.ts` 以 256 組輸入比較 JIT 和 Native AOT，涵蓋一至四層結構、固定及可變長向量、不合法的純量寬度、位址空間和超出安全整數的位元組數。`tests/payload-combined-aot.ts` 再把多個呼叫慣例接到同一入口，檢查共享表示是否仍為 0 causes。平行修改時，整樹驗收應從固定版本讀取翻譯器、既有 lexer 與相容層，避免各個 AOT 程序讀到不同批次的檔案。

### 寬整數與內建函式

`bun test tests/host-counts.test.ts tests/host-words.test.ts tests/records-c.test.ts` 比對多種位元寬度的邊界值、第一次和最後一次失敗、非區域回傳 0 與 128 位高低半部不同的分支。未使用 libc 的 C 入口可以直接具名引入 `start`，仍須驗證與其他匯入或區域名稱不衝突。

### 內嵌旗標

`bun test tests/payload-bitflags.test.ts` 由相依套件的巨集與別名重建遮罩，測試模組內遮蔽、錯誤位寬、非法常數和無法確認的寫入。`tests/payload-flag-rules.ts` 提供可在無本機套件快取時使用的測試來源。

### 浮點轉型與巨集求值

`tests/host-words.test.ts` 直接驗證浮點轉型的已知答案，並在 JIT 及 Native AOT 執行原始與故意觸發斷言的巨集。比對 NaN、正負無限、窄整數截斷及 64、128 位的上下限時，勿只用同一個轉型函式產生預期值和實際值。

### 屬性解析方法的輸入契約

`bun test tests/records-attributes.test.ts tests/trait-conversions.test.ts` 會比對真實變體的序號與欄位、巨集展開、兩次借用方法呼叫、缺少輸入時的提早回傳，以及兩種 trait 共用時的投影。`tests/trait-conversions-aot.ts` 提供測試用的解析環境，對空字串、UTF-8 與 emoji 比對 JIT 和 Native AOT 的輸出與呼叫順序。

### 泛型索引表

`bun test tests/indexed-records.test.ts` 執行翻譯後的上游測試，再比對同秩合併、交換、路徑壓縮及快照。另行驗證泛型欄位改名、迭代順序、無效索引及缺少來源實作的情況。`tests/indexed-records-aot.ts` 會以多次呼叫確認合併入口的 JIT 與 Native AOT 行為。

### 輸入列舉與診斷分支

`tests/trait-match.test.ts` 使用實際 trait 與接收者，另外對改名、模式遮蔽、缺漏、重複、錯誤的借用和私有欄位進行檢查。`tests/trait-match-aot.ts` 在第二欄的回呼中變更第一欄來源，確認第一欄在比對之前已讀取。分開驗證沒有參數、空字串、UTF-8、無效字串，以及清單格式應送往診斷的位置。

### 必要與可選的 MIR 政策

`bun test tests/records-passes.test.ts` 比對必要政策略過覆寫、可選政策的查詢次序和相同來源以不同順序載入的結果。變體和建構方法須為不同的名稱。共用投影與既有兩個呼叫端各自檢查 Native AOT。

### 暫存器組合、位元旗標與欄位布局

`tests/payload-tuples.test.ts` 比對 773 組 SPARC 相關輸入，包括多種暫存器、失敗的乘法、旗標和所有權移動。`tests/payload-combined-aot.ts` 以同一個資料布局提供者執行 12 種呼叫慣例，比對 352 組 JIT 與 Native AOT 輸出。測試用資料布局也需提供符合原始宣告的 `endian` 成員。

### 驗證迭代過程的短路和可變參照

`bun test tests/trait-control.test.ts tests/trait-conversions.test.ts tests/trait-match.test.ts tests/records-attributes.test.ts --timeout 120000` 會檢查方法的輸入、別名、符號、遮蔽和分支結果。[合併入口](tests/trait-control-aot.ts)用相同輸入執行 JIT 與 Native AOT。除了結果，還要比對取用串列、迭代、無效項目與重複鍵的事件順序，避免重複取值或更新到複本。儲存舊值及寫入的 `mem.replace` 屬於標準庫相容層。選擇位置、分支、呼叫及建構變體都計入原始碼相似度。

### 檢查迭代器與查詢契約

`bun test tests/host-iterator.test.ts tests/host-include.test.ts tests/records-input-bindings.test.ts --timeout 120000` 除了確認新檔能建置，也重新執行原有的命令列迭代路徑。測試覆蓋單次求值、欄位順序不同的相等鍵、空模組、重新插入和原始輸入未被修改。

驗證外部方法要分開測量翻譯出的呼叫端與注入實作的合併入口。測試用的查詢提供者若在兩種不同物件形狀間切換，或改用另一套內嵌的陣列映射，曾分別出現 1 和 2 個 causes。保留會記錄查詢次數的測試提供者，JIT 與 AOT 結果相同且為 0 causes。未來實際查詢提供者翻譯完成時仍須分別重測。

### 核對 ABI 參數之間的位移

`bun test tests/payload-cells.test.ts tests/payload-pattern.test.ts tests/records-size.test.ts --timeout 120000` 以獨立的對齊公式核對 [MIPS 的呼叫端](tests/payload-cells-aot.ts)，包含後一個參數是否需要額外填補。每次變動共用元組判別或 `Size` 時，也要用 [ABI 合併入口](tests/payload-combined-aot.ts) 檢查 Native AOT。只測單一平台容易漏掉多種資料形狀共用方法時發生的退步。

### 驗證 Rust 的來源位置

`bun test tests/host-location.test.ts tests/comments.test.ts --timeout 120000` 核對直接呼叫、連續追蹤、檔名、行號與欄位。從 1 起算，欄位依 Unicode 純量計數，分開計入組合字元，略過來源開頭的 BOM。檢查時切換來源及輸出目錄，並確認 TS 的位置常數與生成檔路徑和 JS 呼叫堆疊無關。

### 檢查產生器的延遲執行

`bun test tests/host-gen.test.ts tests/host-location.test.ts --timeout 120000` 會用不同的動態上下界、語句順序與提早返回測試原生產生器。檢查每次呼叫前後的事件，包含第一次取值前、迴圈開始前及已結束後的連續呼叫。以 `null` 對應 `None` 時，不能接受產生 `null` 或 `undefined` 的項目型別。

### 驗證 MIR 走訪與位元集合

`bun test tests/visitor-collect.test.ts --timeout 120000` 會改動方法呼叫與欄位順序，並在投影列舉加入變體，檢查原本的窮舉比對是否仍成立。用 `tests/visitor-collect-aot.ts` 驗證常數、位置、複合除錯資訊及逆序投影的走訪順序。位元集合另外核對重複插入、越界、31／32／33 和 63／64 的邊界。改用其他儲存寬度時仍要保留無號高位元的判斷和回傳值。

### 交叉檢查旗標呼叫和輸入宣告

`bun test tests/payload-flag-record.test.ts tests/input-data.test.ts --timeout 120000` 測試 256 種遮罩搭配四組型別查詢結果，並比對 JIT 和 Native AOT 的參數身分、呼叫次數和短路順序。連同共用輸入的另一個呼叫端共核對 1,030 行。用正序、反序及增量方式產生宣告，確認只有參數傳遞的模組不會清除其他模組已驗證的欄位。

### 檢查位元組和 SIMD 原生操作

`bun test tests/host-bytes.test.ts tests/host-simd.test.ts --timeout 120000` 涵蓋子切片、無號順序、邊界、無效操作、同名函式與別名。使用相同輸入從兩個方向測試 NaN、無窮大和正負零。實際萬用匯入的測試需要 `../rust/library`，未提供時會標為跳過。一般 UTF-8 字串與 Rust 位元組常值分開解碼，不能在共用字串解碼路徑把非 ASCII 文字轉成位元組截斷。

### 測試關聯型別的多種回傳值

`bun test tests/trait-options.test.ts tests/records-attributes.test.ts --timeout 120000` 會比較兩份同名方法的輸入契約，再從原始列舉位置檢查所有可用變體的標籤。`tests/trait-options-aot.ts` 用不同的屬性、項目與值的 span 記錄事件。對照 27 組輸出，可辨認早退、錯誤的借用來源或多計算一次的備用值。`str` 的解析也涵蓋只提供 `use std::str` 而未載入標準庫原始碼的情況。

### 合併測試 black_box 呼叫

`bun test tests/host-words.test.ts --timeout 120000` 會將不同整數、浮點數、切片與物件放進同一個原生入口，驗證 `black_box` 沒有改變值或身分。修改共用泛型函式時，同時檢查單檔和合併入口。個別呼叫點都通過，仍可能因另一個輸入型別加入而改變整個入口的 AOT 推斷。

### 驗證 MIR 集合更新

`bun test tests/records-passes.test.ts tests/records-retain.test.ts tests/visitor-collect.test.ts --timeout 120000` 核對選項、語句、位置和常數混用時的效果。`tests/visitor-select-aot.ts` 在同一份 body 接續執行移除儲存標記、位置提及和除錯資訊的 pass，檢查 CFG 身分、終止符以及跨越位元集合邊界的索引。改變守衛或拆分輔助函式時，產物和實際保留的元素也應隨之改變。

### 驗證可攜式 SIMD

執行 `bun test tests/host-portable.test.ts --timeout 120000`。標準庫解析測試需要 `../rust/library/portable-simd`，缺少來源時會跳過該項。測試比較 ARM64 和 x64 目標設定的譯文，並核對別名、飽和邊界、浮點轉型、超出範圍的索引、遮罩內的空指標和重複寫入的順序。修改共用相容層後，另以 `bun test tests/host*.test.ts --timeout 120000` 檢查合併入口。

### 驗證旗標集合與目標設定

依[快取步驟](#從鎖定檔建立獨立的原始碼快取)準備與鎖定檔相符的 `schemars` 等來源，再做整樹翻譯。`bun test tests/payload-flag-set.test.ts --timeout 120000` 會核對[上游旗標表](compiler/rustc_structures/src/sanitizer_set.rs)、目標設定和測試模組是否共用同一個類別。測試從 Rust 宣告讀出 14 個旗標及 31 對互斥關係，計算所有組合的預期結果，再逐行比對 JIT 和 Native AOT 的輸出。`bun output/rustc_structures/src/tests.ts` 可單獨執行 4 個翻譯後的上游測試。

### 驗證整數欄位解析與版本格式化

執行 `bun test tests/numeric-records.test.ts tests/records.test.ts --timeout 120000`。具備 `../rust/library` 時，測試會另外建立欄位順序不同的 Rust 結構，以 🦀 分隔字串，驗證 `FromStr` 推導出的欄位寬度和欄位求值順序。缺少標準庫原始碼時會跳過這項翻譯測試。

[合併入口](tests/numeric-records-aot.ts)使用完整翻譯的版本型別與 Apple 目標，逐行比對 JIT、Native AOT 和預期輸出。修改格式化或錯誤處理時，應檢查第一個失敗的寫入、捕獲值的時點、空字串、非 ASCII 數字和溢位。測試中的版本號取自目前的上游定義，替換 `compiler/` 後需核對是否變更。

### 驗證屬性解析器和 lint 回呼

執行 `bun test tests/trait-diagnostic.test.ts tests/trait-crate-imports.test.ts tests/lint-pass.test.ts --timeout 120000`。測試會從原始碼重建宣告，修改識別字、參數和借用方式，檢查解析器能否拒絕不存在的路徑及錯誤的呼叫。再用 JIT、Native AOT 比較診斷文字、來源位置、型別分支、模板預設值和實際呼叫順序。

- 檢查 `.imports.ts` 時，依來源的 `use`、列舉變體及巨集展開核對轉出內容。呼叫端的具名引入照常計入相似度。模板建構器每次呼叫都應建立獨立的陣列。
- 檢查 `declare_lint_pass!` 時，沿巨集定義所在的 crate 解析 `$crate`，核對內層規則、lint 清單和 trait 的回呼簽章。測試提供 HIR 和型別查詢輸入，確認由翻譯後的方法決定是否發出 lint。

執行 `bun test tests/lint-item.test.ts tests/lint-pass.test.ts --timeout 120000` 可同時驗證 `check_item` 和 `check_expr`。項目回呼的測試會比對六組 JIT 與 Native AOT 查詢順序，並更換變數、列舉變體和計數門檻。只在篩選結果立即由 `count()` 消耗時使用陣列篩選和長度。若迭代器會逸出、短路或中途插入其他語句，需另行保留惰性求值順序。

### 驗證宣告式巨集與早期 AST 回呼

執行 `bun test tests/macro-transcribers.test.ts tests/records-callback.test.ts tests/lint-early.test.ts tests/lint-alias.test.ts --timeout 120000`。型別重複接收已分組的非空型別片段，token tree 轉送接收完整片段。列舉由 `applyEnumDerive` 先比對原始 matcher，再把列舉名稱和依序取得的單元變體傳給轉錄器。展開後重新分詞，比對實際上游呼叫使用的宣告。這個子集只涵蓋單一規則、私有或 crate 內作用域及一層重複。

早期回呼用 AST 列舉宣告生成標籤，後期回呼從 HIR 及型別查詢介面取得資料。合併測試應同時載入多個 pass，比對短路順序、來源範圍、單次取值和個別 lint 清單。查詢輸入由測試提供，仍須在真正的上下文接入時重跑合併入口。

### 函式本體與多個 trait 實作

`src/body-syntax.ts` 讀取運算式和綁定，記錄原始位置、型別實參、模式與分支。語法樹能建立後，`src/body-methods.ts` 仍須逐項檢查運算，無法確認的節點會中止這條翻譯路徑。查詢鍵轉換以 trait、實參和接收者區分實作，每組保留同名方法。輸入介面只揭露從實際欄位、方法和轉換實作查到的型別。

執行 `bun test tests/body-methods.test.ts tests/lint-local.test.ts tests/trait-symbols.test.ts tests/host-unsize.test.ts tests/enum-trait-conversion.test.ts tests/tuple-trait-forward.test.ts --timeout 180000`。除了檢查產物也要執行合併入口。同一模組多次定義名稱相同的方法時，單檔 0 causes 仍可能在呼叫者觸發未知目標。另需測試同一欄位的多個借用是否看見相同的寫入。

### 跨 crate 的 trait、型別別名與原始測試

執行 `bun test tests/body-associated.test.ts tests/trait-direct.test.ts tests/trait-mapped.test.ts tests/character-factory.test.ts tests/record-tests.test.ts --timeout 180000`。把目標型別代回 trait 的參數後，在約束所指的實作模組解析關聯型別。型別別名須沿每一層的定義作用域解析，再與實作簽名比對。保留外部 trait 的介面、每種接收者的獨立 class、方法名、生命週期和元組。如果只有語法相似或只在呼叫端找得到同名宣告，不能通過。

測試模組應載入實際提供端，依原始 cfg 檢查相同宣告和測試可見性。對字元述詞的投影要比對整組公開簽名與個別行為。投影、再匯出與輸入型別均不增加完成檔案數。

### 整數巨集與泛型方法驗證

執行 `bun test tests/{body-methods,body-associated,body-bounds,host-arithmetic,host-words,host-portable}.test.ts --timeout 180000`。檢查整數方法時，分別覆蓋正負邊界、零除數、位移和巨集內重複求值。型別參數與生命週期必須在方法作用域中解析。別名要核對來源，模式要核對全部明列欄位及剩餘欄位是否合法。測試應從實際呼叫端執行包含 unwrap 的整條呼叫鏈。

### 跨 crate 的模式與來源掃描

執行 `bun src/source-file-fragment.ts` 重新產生來源掃描片段，再跑兩種 cfg 的整樹翻譯。執行 `bun test tests/{body-*,trait-*,utf8-scan,source-file-fragment,source-map-fragment,records-static-strings,records-flow,collection-record,indexed-records,records-variants}.test.ts --timeout 240000`。檢查 UTF-8 正規化前後的位元組位移、每個 THIR 標籤、失敗才需要的 Debug 值、重複 pattern 的 guard、數字零與缺值的區別。進一步用 `bun tests/native-audit.ts src/rustc.ts tests/body-control-aot.ts tests/body-classify-aot.ts tests/utf8-scan-aot.ts` 檢查合併呼叫。

### 集合、Unicode 命名與匯入路徑

執行 `bun test tests/{unicode-case,utf8-scan,collection-record,lint-*}.test.ts --timeout 240000`。本機有上游 Rust 標準庫時，另核對 TITLECASE_LUT 全部例外。匯入容器型別需分別驗證只有外部路徑和有實體 registry 兩種情境。索引圖要檢查空集合、重複連線、缺少的節點和獨立的迭代游標。

### 圖走訪與跨模組 Debug

執行 `bun test tests/{body-*,collection-record,traversal,indexed-records}.test.ts --timeout 300000`。圖走訪應使用真正翻譯出的測試圖及獨立訪問者，檢查重複邊、已拜訪位元與提前終止。結構化 Debug 只接受已確認的 Debug 實作和純位置或具名捕捉。以可在指定片段失敗的 writer 驗證呼叫順序與錯誤身分，避免先把所有欄位格式化才寫入。

### 圖走訪測試、C 字串與屬性模式

執行 `bun test tests/{collection-record,body-format,byte-wrapper,traversal*,module-prefix,indexed-records,trait-match,trait-control,trait-guard,unicode-case}.test.ts --timeout 300000`。檢查共用圖 provider、迭代終止、UTF-8 容量邊界、內部 NUL、預期 panic 和借用模式短路。改動 use 前綴解析時，涵蓋 crate 與匯入的巨集同名、不同命名空間，以及鎖定 registry 前後的解析。

### UTF-8 設定讀取與參數

執行 `bun test tests/{host-lines,host-factory,host-std,host-exec,host-include,host-records,host-iterator,host-statics,split-record,display-record,lint-*,traversal*}.test.ts --timeout 300000`。檔案測試要區分空檔、遺失、無效 UTF-8、BOM、CRLF 與最後一行的單獨 CR。環境變數要分辨缺少、空值及有效的 U+FFFD。Bun 交給 JS 前已轉碼的無效 OS 位元組無法還原。從暫存目錄啟動時要指定產生的 tsconfig，讓 JIT 與 Native 執行相同程式。

### const 泛型圖、索引集合與連結器參數

執行 `bun test ./tests/{collection-view,collection-record,command-args,indexed-*,traversal*,lint-*,host-factory}.test.ts --timeout 300000`。索引集合要測試值相等但物件身分不同的鍵、重複值、遺失項、空向量、平行游標及複製身分。泛型圖要覆蓋兩個方向與逐項驗證的失敗時機。連結器命令列只驗證參數建構，不執行連結器。

### 支配樹與整數運算

執行 `bun test ./tests/{radix,integer-traits,derived-*,indexed-*,traversal*,ordered-module,collection-view,records-passes,records-storage,records-retain,records-deref}.test.ts --timeout 300000`。比較圖上不可達節點、環和多條路徑。原本的型別宣告轉為實際類別時，先以完整相依關係測試舊的使用者，再用錯誤來源和泛型界限驗證拒絕行為。進位與溢位測試涵蓋 bigint 最大值、無效輸入、debug 與 release 行為。zip 呼叫端須驗證提早停止及原本的迭代順序。

### Unicode 編輯距離與符號索引

執行 `bun test ./tests/{derived-*,sequence,host-iterator,lint-block,lint-early,lint-statement,host-lines,trait-guard}.test.ts --timeout 300000`。用含 emoji 和組合字元的輸入比較完整矩陣與滾動計算，核對上限兩側和相鄰交換。符號表要驗證不同物件的值相等、重複插入和工作階段退出後的清理。

### 連結圖、註解與屬性回呼

執行 `bun test ./tests/{trait-*,records-attributes,line,sequence,linked-module,lint-closure,lint-early,lint-block}.test.ts --timeout 300000`。分別測試有同層實作者、只有父模組泛型包裝、兩種證據都缺少的情況。前兩者應產生相同投影，第三種必須拒絕。PRoot 同時進行兩組整樹稽核時，若測試超過個別計時限制，待負載下降後單獨重跑該檔。

### C 入口、環境與錯誤位元組

執行 `bun test ./tests/{environment-value,option-parser,lint-borrow,lint-literal,lint-early,lint-block,lint-closure,std-utf8,entry-abi,records-c,host-word*,host-count*,host-std}.test.ts --timeout 300000`。在 Linux 可以先用 `ulimit -c 0`，避免測試預期的中止訊號留下記憶體傾印。C 入口要比較訊號、結束碼和標準輸出，另測同名的不同函式庫及缺少宣告的情況。UTF-8 要以位元組位置核對有效前綴與非法序列長度。

### 版本巨集、字串比對與多個 lint 回呼

執行 `bun test ./tests/{string-match,similarity,component-link,indexed-link,numeric-component,trait-return,records-attributes,trait-mapping,trait-mapped,trait-vector,walk-collect,lint-declarations,lint-multi,lint-literal,lint-closure,lint-borrow,host-words}.test.ts --timeout 300000`。確認長輸入的區塊進位與尾端遮罩、跨 crate 轉送的類別同一性和版本數字溢位。將錯誤物件傳給實際呼叫端，分別在 JIT 與 Native AOT 檢查無號整數的正負溢位及錯誤種類。

### MIR 走訪與位置索引

執行 `bun test ./tests/{variant-derive,walk-collect,index-locations,indexed-records,indexed-link,indexed-const,ordered-module,macro-transcribers,trait-return,linked-module}.test.ts --timeout 300000`。走訪器要同時驗證獨立解析與指定套件版本的解析。檢查重複使用的變數、借用、位置排序和邊界，並讓同一個呼叫端使用兩種位置表。

### 借用迭代器、索引範圍與清理順序

執行 `bun test ./tests/{index-range,index-locations,indexed-records,ordered-module,guard,trait-iterator,trait-vector,trait-mapped,trait-return,trait-match,trait-guard,trait-family,trait-mapping,trait-options,records-attributes,walk-collect,linked-module}.test.ts --timeout 300000`。核對錯誤訊息與位置、迭代器耗用次數、跨過索引上限與正常返回和 panic 兩條路徑的清理順序。另跑 `bun tests/native-audit.ts src/rustc.ts tests/{trait-iterator,trait-guard,trait-vector,trait-match,trait-return,trait-mapped,trait-mapping,trait-family,trait-options,indexed-records}-aot.ts`。

### 完整 UTF-8 掃描、LEB128 與跨模組走訪

執行 `bun test ./tests/{byte-dispatch,utf8-scan,source-file-fragment,source-map-fragment,parser-fragment,unwind-module,guard,leb-cli,integer-traits,index-locations,walk-collect,index-range,ordered-module,host-words}.test.ts --timeout 300000`。Linux 可先執行 `ulimit -c 0`。再跑 `bun tests/native-audit.ts src/rustc.ts tests/{byte-dispatch,utf8-scan,parser,leb-cli,trait-iterator,indexed-records}-aot.ts`。整樹比較應檢查 analyze_source_file.features.ts 是否反映實際目標，分別對 ARM64 和 x64 執行 UTF-8 邊界測試，不能把目標選擇視為執行主機已經更換。

### 檢查保留掃描結果的呼叫端和建置工具

執行 `bun test ./tests/{byte-dispatch,utf8-scan,build-command,reduction,diagnostic-methods,payload-loop}.test.ts --timeout 300000`。位元組掃描測試會分別產生 SSE2、LSX、未開啟 SSE2 與 ARM64 設定，並以 SourceFile 保留結果，涵蓋只有接入呼叫端才會出現的 AOT 問題。重建各目標的輸出後可執行 `bun tests/native-audit.ts src/rustc.ts tests/{parser,utf8-scan,byte-dispatch,payload-loop}-aot.ts`。

Android 原生 Termux 若要重現 Linux 目標的整樹結果，請在翻譯和稽核命令中明確傳入 `--target-os=linux`。主機平台、Rust cfg 和 Bun 產生機器碼的 CPU 須分開記錄。驗證 Windows 資源需安裝可執行的 llvm-rc，測試會比較 JIT 和 Native 產生的資源以及連結指令。

### 重建串流和巨集展開介面

修改相關轉譯規則後依序執行 `bun src/stream-fragment.ts && bun src/ast-fragment.ts && bun src/expand-fragment.ts && bun src/base-fragment.ts`，再重建整樹。以 `bun test ./tests/{stream-fragment,result-fragment,expansion-match,path-vectors}.test.ts --timeout 300000` 驗證共用游標、展開結果、巨集輸入和實際路徑操作。

### 比對索引走訪、診斷與腳本

使用 `bun test ./tests/{visitor-indexed,records-passes,records-inputs,visitor-collect,script,script-commands,query-aggregate,payload-option}.test.ts --timeout 300000`。執行 `bun tests/native-audit.ts tests/{visitor-indexed,visitor-select,records-passes,payload-option}-aot.ts src/rustc.ts` 可重現複合呼叫端稽核。腳本測試需要 Git，所有操作都在暫存儲存庫內進行。

### 驗證 Unicode、資料流與呼叫慣例

可用 `bun test ./tests/{lexer-tables,analysis-visitor,visitor-indexed,records-passes,visitor-collect,payload-indexed,payload-option,payload-traversal,payload-loop,byte-dispatch,parser-fragment}.test.ts --timeout 300000` 重跑。檢查字元的起訖時請使用 UTF-8 位元組數，並保留字串中原來的 Unicode 字元。走訪測試要包含迴圈、重複邊和不可達區塊，呼叫慣例測試另以真正的呼叫端驗證 AOT。

### 重測共用作用域與資料流游標

用 `bun test ./tests/{included-match,host-include,string-match,analysis-cursor,analysis-visitor,visitor-indexed}.test.ts --timeout 300000` 重測。大型指令表的精確相似度計算會花較長時間。先確認啟用的引入檔和舊表的前置查詢，再比較兩種 cfg。游標需要同時覆蓋正向、反向、回退和重新進入區塊。

### 比對屬性解析、資料流結果與 ARM 輸入合約

執行 `bun test ./tests/{trait-try,trait-guard,trait-mapping,trait-iterator,analysis-cursor,payload-result,payload-indexed,payload-option}.test.ts --timeout 300000`。成功、提早回傳、呼叫次數和失敗時的 span 都須核對。AOT 需帶入同時含不同列舉負載的真實呼叫端，才能暴露共用欄位造成的型別問題。

### 重測雙向走訪、索引和獨立程式

執行 `bun test ./tests/{analysis-direction,analysis-cursor,analysis-visitor,intern,records-iterations,numeric-component,component-link}.test.ts --timeout 300000`。完整測試使用 `bun test ./tests/ --timeout 300000`，需保留 LICENSE-RUST 整個目錄與同層的 Rust 原始碼。路徑比對使用 Rust 函式庫實際所在位置，請留意暫存副本和符號連結的差異。

### 重測語言項目表、建置命令與檔案操作

執行 `bun test ./tests/{table-lookup,project-build,host-exec,host-lines,host-std,script,script-commands}.test.ts --timeout 300000`。建置測試在暫存目錄放置可記錄命令列的工具，驗證 UTF-8、環境變數、成功和失敗路徑，不會啟動實際的 Cargo 建置。原生 Android 和 Linux 上可建立硬連結的能力不同，依本機驗證結果分別檢查硬連結或複製分支。

這批在原生 Termux 重測 43 項，在 Linux PRoot 重測 32 項。PRoot 另用 JIT 與 Native AOT 對 11 個範例各輸出 TS、LLVM IR 並逐一比對，兩種模式的 Hello World 均驗證 TS 執行及 LLVM IR 經 clang 連結後的輸出。

### 比對診斷、預期詞元和借用切片

執行 `bun test ./tests/{diagnostic-methods,slice-iterator,expectation-table,token-type-fragment,host-iterator,trait-diagnostic}.test.ts --timeout 300000`。診斷測試使用獨立的 tracing 巨集原始碼驗證事件展開。測試會改動錯誤碼、方法、變數和迭代來源，並確認錯誤的輸入無法翻譯。預期集合涵蓋 u128 所有位元、重複的巨集規則及上游未處理的列舉值。

### 重測運算子、文件註解及巨集比對

執行 `bun test ./tests/{nested-display,display-record,stream-fragment,stream-tests,token-fragment,macro-rules-fragment,parse-fragment,parser-fragment,expr-fragment,driver-entry}.test.ts --timeout 300000`。原生 Termux 與 Linux PRoot 各通過 63 項。使用 `bun tests/native-audit.ts tests/{mbe,parser,expr,driver,cursor,rules}-aot.ts src/rustc.ts` 單獨核對 7 個入口。AOT 會隨整個呼叫圖改變推斷，只檢查單一入口容易遺漏其他路徑。

### 核對測試委派、語言項目和 MIR 區塊改寫

執行 `bun test ./tests/{test-forward,query-lookups,index-fold,call-fold,visitor-indexed,stream-tests,analysis-direction,index-locations,table-lookup}.test.ts --timeout 300000`。本批在 Termux 通過 15 項、1,345 次斷言。檢查迴圈、清理區塊、第一個合法目標、無正常後繼和快取更新。以 `bun tests/native-audit.ts src/rustc.ts tests/{parser,driver,mbe,index-fold,call-fold,query-lookups}-aot.ts` 重測七個入口，均為 0 causes。Linux PRoot 另通過 12 項測試及全部 11 個範例的 JIT、AOT 產物比對，Hello 的 LLVM 和 TS 執行輸出相同。

### 重測 ABI 名稱、區間集合與字串巨集

執行 `bun test ./tests/{literal-macro,enum-parse,pair-module,nested-display,numeric-component,call-fold,query-lookups,test-forward}.test.ts --timeout 300000`。在原生 Termux 和 Linux PRoot 各通過 18 項、319 次斷言。以組合 emoji、Unicode 大寫、巢狀註解、錯誤後綴和多行縮排確認程序巨集只消費單一常值，另測兩次呼叫不會共用診斷。Termux 的編譯器和 140 個測試入口均為 0 causes。PRoot 的 11 個範例都經 JIT 和 AOT 比對兩種輸出。

### 重測巨集 edition、語言項目、覆蓋率和外部工具

執行 `bun test ./tests/{tool-command,filtered-records,lookup-checks,edition-expansion,symbol-fragment,expansion-match,query-lookups,project-build}.test.ts --timeout 300000`。在 Termux 與 PRoot 各通過 18 項、409 次斷言。修改 edition 名稱後先執行 `bun src/symbol-fragment.ts`，再跑整樹翻譯。原生環境以 `bun tests/native-audit.ts src/rustc.ts tests/{parser,driver,mbe,edition-expansion,tool-command,lookup-checks,filtered-records}-aot.ts` 確認八個入口均為 0 causes。另核對 11 個範例的兩種輸出，以及 Hello 的 TS 與 LLVM 執行結果。

### 驗證符號與查詢註冊

執行 `bun test ./tests/{jit-builtins,jit-builtins-source,query-notes,query-chain,enum-collector,clock-records,lint-alias,lookup-checks}.test.ts --timeout 300000`。Termux 和 Linux PRoot 各通過 16 項測試、511 次斷言。JIT 透過 bun:ffi 取得程序內 libm 的 sin 位址，Native AOT 用固定測試位址驗證全部 98 個註冊，未測動態載入。執行 `bun tests/native-audit.ts src/rustc.ts tests/{parser,driver,jit-builtins,enum-collector,enum-collector-generated,clock-records,lookup-checks}-aot.ts` 確認八個入口均為 0 causes。另比對 11 個範例在 JIT 和 AOT 下的兩種輸出以及 Hello 的執行結果。

### 重測詞元流巨集與函式庫路徑

改動 AST 形狀時先執行 `bun src/ast-fragment.ts` 並重建 output。執行 `bun test ./tests/{parser-expansion,edition-expansion,query-expectations,libpath-records,ast-fragment,attr-fragment,expand-fragment,format-fragment,item-fragment,parser-fragment,passes-fragment,result-fragment,transcribe-fragment}.test.ts --timeout 300000`。Termux 與 PRoot 各通過 67 項、655 次斷言。原生編譯器與所有探針共 152 個入口為 0 causes。PRoot 再驗 11 個範例的 JIT 與 AOT 輸出。

### 驗證延後診斷、名稱查詢與原生函式庫選項

執行 `bun test ./tests/{deferred-diagnostics,libmod,libpath-records,option-parser,split-record,query-tables,query-chain,query-expectations}.test.ts --timeout 300000`。Termux 與 PRoot 都通過 24 項測試、429 次斷言。執行 `bun tests/native-audit.ts src/rustc.ts tests/{parser,driver,query-expectations,query-tables,deferred-diagnostics,libmod,libpath-records,split-record,parser-expansion}-aot.ts` 確認十個入口均為 0 causes。另測 11 個範例的 JIT 與 Native AOT 輸出，以及 Hello 的 TS 和 LLVM 執行。

### 驗證可變屬性、借用分析與符號表

執行 `bun test ./tests/{attr-expansion,filtered-records,parser-expansion,local-effects,analysis-direction,analysis-visitor,derived-maps,query-tables}.test.ts`，確認借用寫回同一個 AST 位置、錯誤分支的順序、資料流集合的增刪與符號映射。再執行 `bun tests/native-audit.ts src/rustc.ts tests/{parser,driver,attr-expansion,parser-expansion,filtered-records,local-effects,derived-maps,query-tables,visitor-indexed}-aot.ts`。

### 驗證位置投影、泛型實例與型別大小統計

執行 `bun test ./tests/{query-instances,query-tables,query-chain,derived-maps,record-sequences,stats,clock-records,local-effects}.test.ts`。檢查反向索引、父項目參數順序、重複符號的診斷、集合等值比較、排序與鎖的釋放。再執行 `bun tests/native-audit.ts src/rustc.ts tests/{parser,driver,query-instances,query-tables,record-sequences,stats,clock-records,local-effects,derived-maps}-aot.ts`。

### 驗證完整 lexer

執行 `bun src/parse-fragment.ts` 會先透過共用翻譯器重建完整 lexer，再更新詞元與解析器片段。執行 `bun test ./tests/{lexer,lexer-raw,lexer-tables,parse-fragment,parser-fragment,fragment,tree-fragment,comments}.test.ts`，檢查字串邊界、雜湊數量、錯誤恢復和 UTF‑8 位元組偏移。原生檢查須涵蓋 `tests/lexer-raw-aot.ts`、`tests/lexer-aot.ts`、`tests/parser-aot.ts` 及 `src/rustc.ts`。

### 從空的 output 建立 lexer 與驗證 ABI 共用類別

`bun src/lexer-fragment.ts` 只需要翻譯器和 compiler 下的 rustc_lexer、rustc_unicode。用 `bun test tests/lexer-bootstrap.test.ts` 在暫存目錄重建並逐位元組比較，保留工作目錄原有產物。全樹翻譯仍使用鎖定來源。接著執行 `bun test ./tests/{lexer-raw,lexer-snapshots,character-factory,product,records-conversions,records-receivers,payload-receivers,expansion-match,parser-expansion,edition-expansion}.test.ts` 以及 `bun tests/native-audit.ts src/rustc.ts tests/{parser,driver,lexer,lexer-raw,character-factory,product,payload-receivers,attr-expansion,parser-expansion,edition-expansion,stats}-aot.ts`。

### 驗證格式、診斷顏色與 MIR 後處理

重建時執行 `bun src/format-fragment.ts` 並重跑全樹翻譯。執行 `bun test ./tests/{cleanup-pass,records-passes,index-fold,call-fold,visitor-indexed,walk-collect,style-writer,format-fragment,parse-format-fragment,parser-expansion,scalar-scanner,comments,lexer-bootstrap}.test.ts`。涵蓋原始字串偏移、各模式的報錯、ANSI 位元組輸出和跳轉變更前後的快取身分。對 `tests/{scalar-scanner,parser,style,cleanup-pass}-aot.ts` 及 `src/rustc.ts` 一起執行原生檢查。

### 驗證格式字串測試、終端輸出及型別分類

執行 `bun test ./tests/{scalar-tests,scalar-scanner,terminal,pair-cast,records-variants}.test.ts`。這組測試會比對 Rust 原始測試、UTF-8 斷行與 ANSI 位元組順序、錯誤回傳、型別分類及變體欄位。執行 `bun tests/native-audit.ts output/rustc_parse_format/src/tests.ts tests/{terminal,pair-cast}-aot.ts` 可單獨檢查上游測試和兩個呼叫端。

### 可變走訪與驅動輸入回歸

以 `bun test tests/{mut-walk,argument-files,drawing,drawing-dot}.test.ts` 檢查修改兩處 CopyForDeref 後再次走訪的結果與 CFG 快取、引號、遺失的檔案、U+FFFD 和非法 UTF‑8，以及包含 emoji 的 DOT 圖。兩種配置各 723 份通過逐檔 Native AOT，171 個整合入口均為 0 causes。PRoot 嚴格檢查、30 項測試與 11 個範例 JIT／Native 的兩種輸出也通過。

### 診斷屬性與推導方法

以 `bun test tests/{directive,inherent,query-peel,trait-mapping}.test.ts` 驗證具名參數、衝突診斷、推導上下文的輸入契約與 lint 剝除規則。兩種 Rust 設定完成逐檔 AOT，10 個整合入口均無 causes。PRoot 嚴格檢查 2,416 份、25 項測試共 553 個斷言通過，11 個公開範例兩路輸出一致。

### 衍生巨集與稽核速度

`tests/syn-derive.test.ts` 以含 18 欄的 MIR Body 等實際宣告驗證選取欄位、忽略標記、生命週期與 UTF-8，對照 JIT 與 Native AOT。加入 `tests/query-peel-suggestions.test.ts` 等回歸共 25 項測試。稽核只需讀取報告時，若 Bun 支援 `--no-compile-runtime` 就省去附帶 runtime，否則保留原指令。以已知有 causes 與無 causes 的入口比對 explain 結果，執行測試與交付的可執行檔仍包含 runtime。

### 屬性列印與查詢回歸

`tests/syn-print-aot.ts` 覆蓋欄位與錯誤路徑。`tests/lookup.test.ts` 以來源名稱替換、多函式、錯誤變體與實際查詢結果檢查複製行為。`tests/symbol-record.test.ts` 驗證工具名稱與 Unicode。此批嚴格檢查通過，27 項測試共 584 個斷言，12 個原生入口皆為 0 causes。

### 編解碼、雜湊與診斷模組

`tests/syn-codec.test.ts`、`tests/syn-modes.test.ts` 驗證泛型限制、欄位位置、忽略及投影屬性、enum 判別值的位寬。搭配 alignment、width、lint-pattern、directive 等共 34 項測試、767 個斷言，16 個原生入口 0 causes。以 `tests/directive-both.ts` 驗證診斷模組單獨及合併載入的順序。

### 呼叫慣例與可變輸入

`tests/payload-chain.test.ts` 涵蓋 AArch64 的 Darwin、ARM64EC、softfloat 分支及追蹤例外。`tests/product-aot.ts` 同時載入完整工廠與共用投影，應以它檢查物件形狀改動。切片、診斷與巨集的輸入和錯誤案例分別在 slice-pattern、query-diagnostic、lint-token-walker、diagnostic-methods、attr-body。這批 58 項測試通過，189 個 Native AOT 入口均為 0 causes。

### 屬性建構與數值邊界

`tests/attr-access.test.ts`、`tests/attr-builder.test.ts` 驗證來源符號、配置方法表與診斷重試。更新文件型別要連同 doc-diagnostics、doc-target、lint-token-walker 等入口測試，以確認共用型別仍能一起編譯。enum-predicate、float-program、slot-program 和 packed-entry 涵蓋解析失敗、捨入、位元順序和非對齊欄位。這批 44 項回歸通過，20 個重點原生入口均為 0 causes。

### 自動微分、展開與變異性回歸

`trait-peekable`、`trait-vector` 覆蓋混用探看和消耗迭代器。`attr-stream`、`attr-builder` 和 `attr-fn-aot` 驗證從權杖到 AST 的真實呼叫。`query-variance` 涵蓋查詢結果與 UTF-8 診斷。原生及 PRoot 各 67 項測試、3,746 個斷言通過，原生 199 個 AOT 入口均為 0 causes。另重跑修正空白後的檔案及兩個呼叫端，結果一致。

### ABI 欄位搜尋與變異性項的回歸

`payload-search` 交叉核對 ELFv1、ELFv2、AIX、透明及非透明聯合、陣列、一般欄位以及索引上限。已知物件的可選值可直接判斷，數字及其餘表示法維持明確的 null 比對。`query-terms` 涵蓋 15 處可能失敗的輸出，`trait-tuple` 驗證 22 種屬性情形。原生 98 項測試、10,231 個斷言通過，202 個 AOT 入口均為 0 causes。PRoot 嚴格檢查 2,620 份，重跑 26 項測試及 11 份範例的 JIT 和 AOT 雙輸出。

### 變異性求解與鍵值回歸

`query-solve` 檢查非空限制、多輪解、父層常數與未用的函式泛型。`trait-keyed` 驗證主要 span、標籤和重複鍵。`lint-trait-item` 覆蓋 trait 方法診斷和建議。原生與 PRoot 各 48 項測試和 1,245 個斷言通過，原生 205 個 AOT 入口均為 0 causes。

### 組合屬性和工具 lint 回歸

`trait-paired` 檢查重複屬性、符號格式與位置。`lint-tool`、`lint-call` 檢查別名路徑、混合變體與短路順序。`records-attributes` 仍從 Rust enum 讀取原始序號。原生 29 項測試通過，11 個相關 AOT 入口為 0 causes。PRoot 通過嚴格檢查、34 項測試、1,620 個斷言與 11 份範例的雙輸出。

### 變異性、巨集屬性與匯入回歸

- `tests/query-visitor.test.ts` 在兩種架構檢查完整約束，另用 `query-visitor-aot` 與 `query-visitor-trace-aot` 執行非空的求解流程。搭配 `trait-group`、`records-attributes` 和 `inherent` 測試屬性與匯入。
- 本批 PRoot 與原生環境各跑 42 項測試、1,331 個斷言，原生 211 個入口皆 0 causes。另跑 `modules.test.ts` 592 項、20,590 個斷言，確認具名匯入回歸。11 個範例的 JIT、原生 AOT 兩種輸出逐位元組一致。

### 借用檢查和屬性驗證

- `tests/mir-borrow.test.ts` 覆蓋共享與可變借用、假借用、寫入、內建 derive、缺少 trait impl、跨 crate 未對齊查詢和診斷位置。搭配 `lint-folder`、`lint-iterator`、`trait-deferred` 與 `records-attributes` 檢查條件、遍歷和屬性變體次序。
- 兩環境各通過 54 項測試、1,324 個斷言，另跑 5 項屬性次序測試、539 個斷言。原生 215 個 AOT 入口都是 0 causes。PRoot 重建單一執行檔後核對 11 個範例的兩種輸出和 UTF-8 執行結果。

### 強制內聯和型別查詢回歸

- `mir-inline` 涵蓋拒絕順序、跳過查詢、尾端呼叫和 Unicode 診斷。`lint-adjustment` 與 `lint-pointer` 驗證借用、符號、引數位置及零大小布局。`debug-variants`、`variant-conditions` 核對格式化錯誤和變體轉換，`query-type-op`、`query-default` 檢查正規化分派與遞迴。
- 原生 Termux 與 PRoot 各跑 64 項測試、2,070 個斷言。原生 222 個入口都是 0 causes。Linux arm64、x64 兩組設定各通過 786 份完整翻譯，原有 779 份全部保留。11 個範例在 PRoot 的 JIT 與 Native AOT 各自輸出相同的 TS 及 LLVM IR，Hello 範例經 Bun 和 Clang 執行皆印出 `Hello, 測試🦀!`。

### LLVM 所有權、守衛和型別轉送回歸

- `owned-ffi` 比對 UTF-8 特徵長度、結尾 NUL、錯誤回傳、逆序釋放和重入。測試注入具型別的 LLVM 回呼以記錄實參及釋放順序，尚未連結外部 LLVM 函式庫。`lint-reference`、`lint-ownership`、`field-delegates`、`query-proof` 覆蓋非空輸入、錯誤分支與守衛還原。
- 原生 Termux 與 PRoot 各通過 50 項測試、1,840 個斷言。原生 227 個入口均為 0 causes。Linux arm64、x64 設定各通過 792 份，保留全部 786 份。11 個範例在 JIT 與 Native AOT 產生逐位元組一致的 TS 及 LLVM IR，兩條 Hello 路徑執行結果均為 `Hello, 測試🦀!`。

### 迭代、借用位置和列舉匯入回歸

- `iterator-state` 和 `place-extension` 檢查交錯迭代、停止條件、巢狀投影與 thread-local。`symbol-enums` 在完整型別供應端已載入時重測匯入順序和相依診斷，也檢查非 ASCII 字串、填補失敗與實際符號別名。`generic` 檢查深度上限。
- PRoot 和原生 Termux 各通過 49 項測試、1,731 個斷言，230 個原生入口均為 0 causes。Linux arm64、x64 設定各通過 795 份，原來 792 份無缺漏。11 個範例的 JIT 與 Native AOT 產物逐位元組一致，LLVM IR 經 Clang 執行和 Bun 執行 TS 皆印出 `Hello, 測試🦀!`。

### 目標初始化、外部位元組和空操作診斷

- `ffi-buffers` 以實際 LLVM 和 sanitizer 模組互寫，驗證跨寫入的 UTF-8、錯誤位元組、界限、借用失效與複製行為。另一組用 x86、NVPTX 設定檢查回呼順序和 ARM 排除，沒有載入外部 LLVM 函式庫。`trivial-impls` 和 `lint-noop` 驗證 trait、實際接收者、快取與診斷。
- PRoot 和原生 Termux 各通過 42 項測試、1,763 個斷言，原生 233 個入口皆為 0 causes。Linux arm64、x64 設定各通過 799 份，原有 795 份全部保留。11 個範例的 TS、LLVM IR 在 JIT 和 Native AOT 逐位元組相同，Hello 執行結果均為 `Hello, 測試🦀!`。

### 限制圖和容器迭代驗證

兩種 Linux 目標設定都通過 803 份完整來源，沒有先前通過的檔案退回。Termux 與 PRoot 的 42 項回歸、2,634 次斷言通過，237 個原生入口皆為 0 causes。11 個範例在 JIT 與 Native 的 TS、LLVM IR 逐位元組相同，兩種 Hello World 路徑都印出 `Hello, 測試🦀!`。同步產物時一併移除已由完整模組取代的 reg 與 CrateType 的三個舊產物。

### LLVM 借用與反向圖的整合檢查

兩種 Linux 目標設定都通過 808 份整檔稽核。Native 的 241 個入口都是 0 causes。主專案嚴格檢查涵蓋 2,871 份檔案。原生 Termux、PRoot 分別跑過 46 項回歸、1,823 次斷言。11 個範例在 JIT 與 Native 的 TS 及 LLVM IR 逐位元組一致，Hello World 經 Bun 和 clang 執行均保留中文和 emoji。

### 數字型別和訪客的冷啟動驗證

刪除測試副本內的舊數值片段和訪客再從 Rust 產生。兩種 Linux 架構設定分別通過 810 份，先前的 808 份全部保留。主專案嚴格檢查通過 2,879 份檔案。59 項回歸、1,771 次斷言在 Termux 和 PRoot 皆通過，243 個原生入口皆為 0 causes。11 個範例在 JIT 與 AOT 產生相同的 TypeScript 和 LLVM IR，兩條 Hello World 路徑皆保留 `測試🦀`。

### 借用存取、推論與選擇結果的整合檢查

兩種 Linux 目標設定各通過 813 份，沒有先前成功的來源退回。主專案嚴格檢查涵蓋 2,899 份檔案。原生 Termux 和 PRoot 分別通過 53 項回歸、1,789 次斷言，246 個原生入口皆為 0 causes。11 個範例的 TS 與 LLVM IR 在 JIT、Native AOT 之間皆逐位元組一致，包含中文及 emoji 的 Hello World 在兩條輸出路徑均通過。

### 指令比對與隔離匯入的驗證

兩種 Linux 架構設定的整檔稽核各通過 820 / 2,277，原有 813 份全數保留。原生 Termux 的 253 個 Native AOT 入口均為 0 causes。主專案嚴格檢查通過 2,942 份檔案，原生與 PRoot 各跑過 57 項回歸、2,084 次斷言。11 個範例分別以 JIT 與 Native 產生 TS 和 LLVM IR，逐一比對一致。含中文和 emoji 的範例在 Bun 及 clang 編譯後都印出 `Hello, 測試🦀!`。Cranelift 測試涵蓋實際指令格式及查詢行為，完整後端尚未連結。

### SSA 與集合驗證

820 份版本在原生 Termux 的隔離副本跑完 381 份測試檔，1,890 項全部通過，累計 140,163 次斷言。823 份版本的 ARM64 和 x64 目標稽核都保留先前全數結果，256 個 Native AOT 入口均為 0 causes。主專案嚴格檢查通過 2,960 份檔案，原生及 PRoot 各通過 44 項回歸、2,135 次斷言。11 個範例的 JIT 和 Native TS、LLVM IR 產物逐一一致，UTF-8 範例經 Bun 與 clang 執行結果相同。

### 約束與執行緒區域儲存的驗證

先重新產生 session-codegen 片段，確認 `verbose_internals` 保留到 Session。ARM64 和 x64 兩種 Linux 目標設定均通過 827 / 2,277，先前的 823 份全數保留。260 個 Native AOT 入口均為 0 causes。主專案嚴格檢查通過 2,985 份檔案。原生 Termux 與 PRoot 分別通過 39 項回歸、1,640 次斷言。11 個範例分別用 JIT 和 Native 產生 TS 與 LLVM IR，兩組結果逐一一致。Bun 和 clang 路線都印出 `Hello, 測試🦀!`。

### 快照、相依圖及覆蓋率的整合驗證

兩種 Linux 目標設定各通過 831 / 2,277，保留先前 827 份。830 份原始相似度達 60%，只有已核准的 `rustc_middle/src/query/modifiers.rs` 採對照分。原生 Termux 在同一台 ARM64 裝置上執行兩組設定。263 個 Native AOT 入口全為 0 causes，主專案嚴格型別檢查通過 3,002 份檔案。原生 Termux 與 PRoot 各通過 45 項測試、1,919 次斷言。11 個範例經 JIT 及 Native 產生的 TS 和 LLVM IR 逐一比對一致。Hello World 的兩份 IR 分別經 clang 編譯執行，與 Bun 執行 TS 都印出 `Hello, 測試🦀!`。

### 相依圖與索引的回歸驗證

兩種 Linux 目標設定各通過 833 / 2,277，保留既有的 831 份。原生 Termux 的 265 個 Native AOT 入口均為 0 causes。主專案嚴格型別檢查通過 3,021 份檔案。原生及 PRoot 各通過 43 項測試、1,602 次斷言。11 個範例經 JIT 及 Native 產生的 TS 與 LLVM IR 逐一相同，Bun 和 clang 路線均印出 `Hello, 測試🦀!`。

### 公開介面、搜尋快取與相依圖的回歸驗證

兩種 Linux 目標設定各通過 836 / 2,277，原有的 833 份全部保留。Termux 以 ARM64 原生執行，268 個 Native AOT 入口均為 0 causes。PRoot 嚴格檢查 3,037 份檔案及 47 項測試（1,841 次斷言）均通過。11 個範例的 JIT 和單一執行檔分別輸出 TypeScript 及 LLVM IR，相同格式逐位元組一致。Bun 與 LLVM 工具產生的程式都能印出 `Hello, 測試🦀!`。

### 查詢回呼與搜尋堆疊的回歸驗證

ARM64、x64 兩種 Linux 目標設定各通過 838 / 2,277，沒有失去原有的 836 份。原生 Termux 的 270 個 Native AOT 入口均為 0 causes。PRoot 嚴格檢查 3,049 份檔案與 40 項測試（1,566 次斷言）均通過。11 個範例的 JIT、單一執行檔分別產生相同的 TS 及 LLVM IR。Bun 與 LLVM 實際執行結果均為 `Hello, 測試🦀!`。

### 查詢、型別與同步機制的回歸驗證

兩種 Linux 目標各通過 843 / 2,277，保留既有的 838 份。Termux 原生 276 個 Native AOT 入口均為 0 causes，包含之前受共用匯出影響的 `assignment-visitor`、`find-use`、`mut-walk`。PRoot 嚴格檢查 3,085 份檔案，63 項測試與 2,156 次斷言通過。11 個範例在 JIT、單一執行檔的 TypeScript 和 LLVM IR 輸出均逐位元組一致。由 Bun 及 LLVM 工具執行的測試皆印出 `Hello, 測試🦀!`。

### 除錯資訊、查詢及求解器的回歸驗證

`foreign-builder` 用有呼叫紀錄的 LLVM 介面，測試 UTF-8、內含 NUL 的名稱、位元對齊、空指標與釋放順序。這裡沒有連結 LLVM 的除錯資訊函式庫。`verify-callbacks` 經由 QueryVTable 測試正常、環境變數快取及遞迴失敗。`free-alias` 和 `type-folder-print` 覆蓋型別、常數求值、格式化失敗與診斷字串。

兩個 Linux 目標設定各 847 個完整檔通過，無退步。280 個 AOT 入口全部 0 causes。PRoot 嚴格檢查 3,107 個 TS 檔，51 項測試共 1,750 個斷言通過。11 個範例的 JIT 和獨立 AOT 入口產生的 TS 與 LLVM IR 分別逐位元組相同。兩種入口各自的 Hello World 都經 Bun 與 Clang 實跑，印出 `Hello, 測試🦀!`。

### 路徑與型別條件的驗證

`session-tools` 和 `libmod` 檢查符號連結、路徑回退、參數與函式庫名稱。`free-alias` 測試兩類別名目標的正常與錯誤路徑。`type-folder-transmute` 交叉比對 72 個條件組合及改名、修改變體和欄位的情形。

兩個 Linux 設定各通過 850 個完整檔，前一批無退步，282 個入口的 Native AOT 都是 0 causes。PRoot 嚴格檢查 3,123 個 TS 檔，41 項測試共 1,748 個斷言通過。11 個範例分別經 JIT 和獨立 AOT 產生相同的 TS 和 LLVM IR，兩種入口產生的 Hello World 以 Bun 和 Clang 執行都印出 `Hello, 測試🦀!`。

### 作用域與流程分歧的回歸驗證

`debug-scope` 核對借用關係、外部參數、trace 巨集與上游型別。呼叫測試用同一個編譯單元驗證快取、跨 crate、含膚色及零寬連接符的名稱、MSVC 名稱、空陣列與錯誤路徑。`type-folder-diverges` 同時驗證樣式綁定及可變儲存格的更新。

ARM64 及 x64 設定各有 853 個完整檔通過，無退步，284 個入口的 Native AOT 全為 0 causes。PRoot 嚴格檢查 3,138 個 TS 檔，49 項測試共 1,881 個斷言通過。11 份範例的 TS、LLVM IR 都在 JIT 和獨立 AOT 入口間逐位元組一致。兩種入口用 Bun、Clang 實跑 Hello World，皆印出 `Hello, 測試🦀!`。

### Worker 與型別推論的驗證

`shared-slots` 以主執行緒及三個 Bun Worker 共用登記狀態，限制總數為三個。測試重複登記、超額拒絕與釋放登記鎖，確認三個初始值各只建立一次，主端依序讀回 `[10, 11, 12]`。`type-folder-expectation` 和 `outlives-bounds` 覆蓋推論、非空條件、篩選、錯誤及追蹤回傳。

在 850 個完整模組的獨立副本，Termux 原生 Bun 跑完 409 個測試檔，共通過 1,970 項、142,514 個斷言。這批兩個 Linux 設定各通過 856 個完整檔，287 個入口的 Native AOT 全為 0 causes。PRoot 嚴格檢查 3,158 個 TS 檔，39 項回歸測試共 1,689 個斷言通過。11 個範例的兩種輸出在 JIT、獨立 AOT 間逐位元組相同，兩種入口經 Bun 和 Clang 驗證 Hello World 皆印出 `Hello, 測試🦀!`。

### 區域推論與自動解參照回歸驗證

`type-folder-deref` 檢查左右長度、取值順序和失敗後的回退，`higher-ranked` 驗證 binder 的替換及 leak check。以 `type-folder-collector` 驗證循環、alias、閉包和 coroutine，再以 `region-walk` 驗證區域約束傳播及中止時保留的資料。另以 `type-folder-transmute` 確認實際呼叫端、獨立輸出和單檔產生的匯入設定。

兩個 Linux 設定各通過 860 份，291 個入口的 Native AOT 均為 0 causes。Bun 嚴格型別檢查通過 3,192 檔，16 個測試檔共 46 項、2,037 個斷言通過。11 個範例在 JIT 與 Native 產生的 TS 和 LLVM IR 逐位元組相同，兩種路徑產生的 UTF-8 範例均可執行。

### 泛型參數與投影目標回歸驗證

`parameter-walk` 檢查排序、環及自身 trait 的排除，`type-folder-required` 檢查重複鍵與來源位置，`projection-dispatch` 覆蓋九個標籤、三個已翻譯的子實作及外部接收者的失敗傳播。更動既有欄位或分派種類的負例也要拒絕。

兩個 Linux 設定各通過 863 份。294 個 Native AOT 入口均為 0 causes，嚴格型別檢查通過 3,211 檔，16 個測試檔共 49 項、2,246 個斷言。11 個範例的 JIT 與 Native TS、LLVM IR 逐位元組相同，兩條路徑的 UTF-8 測試成功。

### 模式欄位與查詢輸入回歸驗證

`pattern-check`、`inherent` 和 `query-proof` 納入混合呼叫端檢查。兩個 Linux 設定各通過 865 份，295 個 Native AOT 入口均為 0 causes。PRoot 嚴格檢查通過 3,221 檔，16 個測試檔共通過 47 項、2,243 個斷言。11 個範例的 JIT、Native AOT 入口輸出 TS 和 LLVM IR 逐位元組相同，兩種入口的 UTF-8 測試通過。

### 走訪器、明確生命週期與 undo log 回歸驗證

`type-folder-explicit` 檢查快取與重複來源，`spanned-walk` 連同三個獨立走訪器入口檢查順序與早停，`infer-snapshot` 檢查混合型別 push、回滾和二層快照。兩個 Linux 設定各通過 868 個完整檔，301 個 Native AOT 入口全部為 0 causes。PRoot 嚴格型別檢查通過 3,245 個檔案，18 個測試檔共 51 項、2,400 個斷言通過。11 個範例的兩種入口產生相同 TS 和 LLVM IR，UTF-8 測試輸出一致。

### 約束查詢與可變枚舉回歸驗證

`bound-queries` 同時呼叫七個 trait 查詢、結構匹配、子型別檢查與關係比較，覆蓋新舊求解器、失敗傳遞和參數改名。`type-folder-cell` 檢查多次寫入、相等判斷及中斷後的狀態。兩個 Linux 設定各通過 872 個完整檔，303 個 Native AOT 入口均為 0 causes。PRoot 嚴格型別檢查通過 3,262 檔，19 個測試檔共通過 52 項、2,418 個斷言。11 個範例的 TS 和 LLVM IR 在 JIT 與 Native AOT 間逐位元組相同，UTF-8 執行通過。

### 推論回滾、解碼與固定寬度運算回歸驗證

`infer-snapshot` 覆蓋 probe、rollback、commit 與變數來源。`reference-lists` 串接十組解碼呼叫。`word-block` 和 `records-fixed` 驗證 64 組公開向量、九個上游常值、非零位移與 UTF-8 長輸入。兩個 Linux 設定各通過 877 個完整檔，305 個 Native AOT 入口全數 0 causes。PRoot 嚴格檢查通過 3,282 個檔案，15 個測試檔共 48 項、2,293 個斷言。11 個範例在兩種入口產生的 TS、LLVM IR 相同，UTF-8 執行通過。

### 884 份完整翻譯的回歸驗證

Linux arm64、x64 設定各通過 884／2,277。以 derive-builders、attr-builder、word-record、opaque-table、infer-snapshot、attribute-index 等 15 份測試驗證 47 項行為、2,002 次斷言。309 個 Native AOT 入口均為 0 causes。PRoot 的 bun check 通過 3,315 份檔案。11 個範例分別經 JIT 和 Native 入口輸出 TS、LLVM IR，比較產物並執行，另驗證含中文與 emoji 的輸出。

### 887 份完整翻譯的回歸驗證

兩種 Linux 設定均新增 3 份且無倒退。檢查 3,331 份 TypeScript 檔案，17 份測試共 53 項、2,216 次斷言。311 個 Native AOT 入口全數 0 causes。11 個範例經 JIT 和 Native 產生 TS、LLVM IR，兩種入口的輸出一致，執行結果及 UTF-8 管線通過。

### 889 份完整翻譯的回歸驗證

兩種 Linux 目標設定各增加 2 份，均無倒退。PRoot 型別檢查通過 3,344 份檔案，15 份測試共 47 項與 2,141 次斷言。313 個 Native AOT 入口均為 0 causes，11 個範例通過 JIT／Native 與 TS／LLVM IR 的交叉驗證及執行比較。另在隔離目錄對 884 份版本跑完完整測試，433 個測試檔共 2,036 項、145,243 次斷言，0 失敗。

### 892 份完整翻譯的回歸驗證

兩種 Linux 目標設定各新增 3 份，891 份原始相似度達標，1 份沿用核准的對照規則。型別檢查通過 3,368 份檔案，16 份測試共 47 項與 2,335 次斷言，包含求解器快速路徑的 80 種組合及巢狀呼叫。316 個 Native AOT 入口全數 0 causes。11 個範例的 JIT 與 Native 產出逐位元組一致，TS、LLVM IR 執行與 UTF-8 管線均通過。

### 899 份完整翻譯的回歸驗證

兩種 Linux 目標設定各新增 7 份，先前 892 份的分數均未改變。PRoot 型別檢查通過 3,414 份檔案，24 份測試共 82 項、5,034 次斷言。323 個 Native AOT 入口全部 0 causes，11 個範例通過 JIT／Native 的 TS 和 LLVM IR 產出比較及執行，含 UTF-8 與 emoji 管線。

### 903 份完整翻譯的回歸驗證

兩個平台各新增 4 份，無倒退。PRoot 型別檢查通過 3,439 份檔案，18 份測試共 55 項、4,596 次斷言。327 個 Native AOT 入口均為 0 causes。11 個範例的 TS 與 LLVM IR 通過 JIT／Native 逐位元組比較和執行，含 UTF-8 管線。另在隔離目錄跑完 899 份版本的完整測試，447 個測試檔共 2,078 項、149,061 次斷言，零失敗。

### 910 份完整翻譯的回歸驗證

兩個 Linux 目標各新增 7 份，909 份原始分達標，1 份沿用已核准的對照規則。建置失敗及 AOT causes 均為 0。原生 Termux 及 PRoot 分別檢查 3,488、3,490 份 TS，兩邊各通過 24 份測試共 67 項、5,036 次斷言。334 個混合 AOT 入口全部 0 causes。11 個範例的 JIT 和 Native TS、LLVM IR 逐位元組相同，Hello 的兩種產物皆印出 `Hello, 測試🦀!`。

中繼資料診斷使用上游編譯時期的 `CFG_RELEASE_CHANNEL`。整樹指令一併從對應版本的 `../rust/src/ci/channel` 讀取，這次為 `nightly`。缺少值時拒絕依賴該展開，不推測版本。

### 915 份完整翻譯的回歸驗證

兩個 Linux 目標各新增 5 份，914 份原始分達標，1 份沿用已核准的對照規則。兩邊建置失敗和 AOT causes 均為 0。原生 Termux 和 PRoot 分別檢查 3,515 與 3,517 份 TS，各通過 16 份測試共 46 項、5,566 次斷言。337 個混合 AOT 入口全部 0 causes。11 個範例的 JIT 與 Native TS、LLVM IR 逐位元組一致。以 Bun 執行 Hello 的 TS 和以 clang 連結 LLVM IR 都印出 `Hello, 測試🦀!`。

### 918 份完整翻譯的回歸驗證

Linux arm64、x64 各新增 3 份，917 份原始分達標，1 份沿用已核准的對照規則。兩邊建置失敗與 AOT causes 都為 0，未失去原先的通過檔案。原生 Termux 與 PRoot 分別檢查 3,533、3,535 份 TS，各通過 20 份測試的 56 項、5,853 次斷言。339 個混合 AOT 入口全部 0 causes。兩種執行方式產生的 11 組 TS 與 LLVM IR 逐位元組一致，Hello 的 TS、clang 執行檔都印出 `Hello, 測試🦀!`。

### 921 份完整翻譯的回歸驗證

兩個 Linux 目標各新增 3 份，920 份原始分達標，1 份沿用既有核准。建置失敗和 AOT causes 都為 0。原生 Termux 與 PRoot 分別檢查 3,552 和 3,554 份 TS，各通過 25 份測試的 71 項、6,214 次斷言。342 個混合 AOT 入口全部 0 causes。11 個範例在 JIT 與 Native 下產生完全相同的 TS、LLVM IR。用 Bun 和 clang 分別執行兩路 Hello 都印出 `Hello, 測試🦀!`。外部原始碼快取的建立指令已納入 odht，沿用鎖定檔校驗。

### 924 份完整翻譯的回歸驗證

兩個 Linux 目標各新增 3 份，923 份達原始門檻，另 1 份沿用已核准的對照規則。沒有掉檔，建置失敗、AOT causes 均為 0。原生 Termux 和 PRoot 分別檢查 3,573 和 3,575 份 TS，各通過 12 份測試共 39 項、4,122 次斷言。345 個混合入口的 AOT causes 全部為 0。JIT、Native 各自產生 11 組 TS 和 LLVM IR，對應檔案逐位元組一致。兩路 Hello 用 Bun 和 clang 實跑都印出 `Hello, 測試🦀!`。

### 927 份完整翻譯的回歸驗證

Linux arm64 和 x64 目標各增加 3 份，926 份原始分達標、1 份沿用既有核准。未掉檔，建置失敗和 AOT causes 均為 0。原生 Termux 與 PRoot 分別檢查 3,598 和 3,600 份 TS，各通過 10 份測試共 36 項、3,591 次斷言。347 個混合 AOT 入口均為 0 causes。11 組範例的 JIT 與 Native 產生相同的 TS 和 LLVM IR，Bun 和 clang 兩路 Hello 都印出 `Hello, 測試🦀!`。

另在原生 Termux 以 918 份版本的獨立快照完成全套測試，463 份測試檔共 2,120 項、151,933 次斷言，0 失敗。

### 932 份完整翻譯的回歸驗證

Linux arm64 和 x64 目標各新增 5 份，931 份原始分達標，1 份沿用既有核准。無掉檔，建置失敗和 AOT causes 都是 0。原生 Termux 與 PRoot 分別檢查 3,631 和 3,633 份 TS，各通過 16 份測試的 59 項、5,477 次斷言。352 個混合入口全部 0 causes。11 組範例在 JIT 與 Native 下的 TS 和 LLVM IR 逐位元組相同。兩路 Hello 用 Bun 和 clang 實跑均印出 `Hello, 測試🦀!`。

為獨立核對 odht 格式，在暫存目錄用既有 rustc 1.96.0 直接編譯鎖定版 odht 與 cfg-if 做一次對照。翻譯、產物和專案測試仍使用純 Bun。

### 938 份完整翻譯的回歸驗證

Linux arm64 與 x64 目標各新增 6 份，937 份原始分達標，1 份沿用既有核准。無掉檔，建置失敗和 AOT causes 皆為 0。原生 Termux 與 PRoot 分別檢查 3,662 和 3,664 份 TS，各通過 13 份測試的 50 項、5,503 次斷言。354 個混合入口全部 0 causes。11 組範例在 JIT 和 Native 產生的 TS 與 LLVM IR 均逐位元組一致。以 Bun 和 clang 實跑兩路 Hello 都印出 `Hello, 測試🦀!`。

### 947 份完整翻譯的回歸驗證

Linux arm64 與 x64 目標各新增 9 份，946 份原始分達標，1 份沿用既有核准。無掉檔，建置失敗和 AOT causes 都是 0。原生 Termux 與 PRoot 分別檢查 3,724 和 3,726 份 TS，各通過 21 份測試的 70 項、5,062 次斷言。366 個混合入口全部 0 causes。11 組範例在 JIT 和 Native 下的 TS 與 LLVM IR 逐位元組相同。兩路 Hello 以 Bun 和 clang 實跑均印出 `Hello, 測試🦀!`。

另在原生 Termux 的獨立快照跑完 947 份版本的全套測試，486 份測試檔共 2,199 項、155,944 次斷言，0 失敗。

### 950 份完整翻譯的回歸驗證

Linux arm64 和 x64 目標各新增 3 份，949 份原始分達標，1 份沿用既有核准，無掉檔。逐檔建置失敗與 AOT causes 皆為 0。原生 Termux 與 PRoot 分別檢查 3,746 和 3,748 份 TS，各通過 16 份測試的 54 項、4,209 次斷言。現有 370 個入口均為 0 causes。尚未支援的 MIR 混合實驗另記於 TRANSPILE.md。11 組範例在 JIT 與 Native 下產生的 TS 和 LLVM IR 逐位元組一致，兩路 Hello 以 Bun 和 clang 執行均印出 `Hello, 測試🦀!`。

### 958 份完整翻譯的回歸驗證

Linux arm64 和 x64 目標各新增 8 份，957 份原始分達標，1 份沿用既有核准，無掉檔。逐檔建置失敗與 AOT causes 皆為 0。原生 Termux 與 PRoot 分別檢查 3,786 和 3,788 份 TS，各通過 26 份測試的 78 項、5,519 次斷言。378 個入口均為 0 causes。11 組範例在 JIT 與 Native 下產生的 TS 和 LLVM IR 逐位元組一致，兩路 Hello 以 Bun 和 clang 執行均印出 `Hello, 測試🦀!`。

另在原生 Termux 獨立快照完成 958 份版本的全套測試。495 份測試檔、2,225 項、156,723 次斷言，0 失敗。

### 962 份完整翻譯的回歸驗證

Linux arm64 與 x64 目標各新增 4 份，961 份原始分達標，1 份沿用既有核准，無掉檔。逐檔建置與 AOT causes 皆為 0 失敗。原生 Termux 與 PRoot 分別檢查 3,809 和 3,811 份 TS，各通過 23 份測試檔的 74 項、11,752 次斷言。383 個入口均為 0 causes。11 組範例的 TS 和 LLVM IR 在 JIT 與 Native 下逐位元組一致，兩路 Hello 以 Bun 和 clang 執行均印出 `Hello, 測試🦀!`。

### 972 份完整翻譯的回歸驗證

Linux arm64 與 x64 目標各增加 10 份，971 份原始分達標，1 份沿用既有核准。兩個目標的 972 份都通過逐檔建置與 AOT，原有 962 份均保留。原生 Termux 和 PRoot 分別嚴格檢查 3,879 和 3,881 份 TS，各通過 40 份測試檔的 132 項測試及 13,348 次斷言。395 個入口均為 0 causes。11 組範例的 TS 與 LLVM IR 在 JIT、Native 逐位元組一致，兩路 Hello 分別以 Bun 和 clang 執行，均輸出 `Hello, 測試🦀!`。兩個目標設定皆在 ARM64 裝置上驗證。

### 980 份完整翻譯的回歸驗證

Linux arm64 與 x64 設定各增加 8 份，原有 972 份全數保留。979 份原始分至少 60%，1 份沿用先前人工核准的對照分。兩種設定都完成逐檔建置，980 份均為 0 AOT causes。原生 Termux 和 PRoot 分別嚴格檢查 3,934 和 3,936 份 TS，各通過 33 個檔案的 118 項測試與 8,430 次斷言。405 個 CLI、測試與混合入口均為 0 causes。11 份範例用 JIT 及 Native 產生的 TS 和 LLVM IR 逐位元組一致，分別用 Bun 和 clang 執行 Hello，兩路均印出 `Hello, 測試🦀!`。兩組目標設定都在 ARM64 裝置上驗證。 建置仍有 Bun 的資產路徑與動態正規表示式警告。將執行檔放在沒有 `examples/` 的目錄驗證，`--demo-list` 列出 11 份，所有 `--demo-<name>` 的 stdout 與原檔逐位元組相同。

### 986 份完整翻譯的回歸驗證

Linux arm64 和 x64 設定各增加 6 份，原有 980 份都保留。兩組都從空目錄驗證 986 份整檔，逐檔建置失敗和 AOT causes 均為 0。985 份原始分達 60%，其餘 1 份沿用先前人工核准的對照分。`format.rs` 帶完整主機路徑的獨立建置為 60.96%，整樹稽核為 61.04%。413 個 CLI 和測試入口均為 0 causes。Termux 原生與 PRoot 分別嚴格檢查 3,970 和 3,972 份 TS，兩邊各通過 27 個測試檔的 112 項測試，斷言分別為 7,600 與 7,602 次。硬連結測試會依檔案系統實際權限驗證連結或回退複製。

PRoot JIT、PRoot Native 與 Termux 原生 Native 執行 11 份範例，TS 和 LLVM IR 逐位元組一致，兩個執行檔的 `--demo-*` 都能從空工作目錄輸出 11 份原始碼。Bun 與 clang 分別執行生成的 TS 與 IR，皆印出 `Hello, 測試🦀!`。Bun 建置仍有資產和動態正規表示式警告。PRoot 建出的 Linux 執行檔交給 Android 載入器時回報 `unexpected e_type: 2`，兩個環境各自在當地建置及執行。兩組架構設定都在 ARM64 硬體驗證。

### 990 份完整翻譯的回歸驗證

由 986 增至 990，Linux arm64 和 x64 目標設定各增加相同的 4 份。兩組從空輸出樹逐檔建置皆成功且 0 AOT causes，989 份原始分至少 60%，1 份沿用原先的人工核准。419 個 CLI 和測試入口皆為 0 causes。Termux 原生和 PRoot 分別嚴格檢查 4,001 和 4,003 個 TS 檔案，各通過 18 個測試檔的 64 項測試、5,143 次斷言。11 個範例在 PRoot JIT、PRoot Native 及 Termux 原生 Native 下，兩類輸出逐位元組一致。兩個本機建出的執行檔分別通過所有 `--demo-*` 內容比對，兩邊用 Bun 和 clang 執行 Hello，皆印出 `Hello, 測試🦀!`。Bun 建置警告和 x64 僅驗證目標設定的限制仍在。

### 994 份完整翻譯的回歸驗證

Linux arm64 和 x64 目標設定各由 990 增至 994，兩邊新增相同的 4 份，皆從空輸出樹逐檔建置，0 失敗、0 AOT causes。993 份原始相似度至少 60%，1 份沿用已核准對照。423 個 CLI 和測試入口全數 0 causes。Termux 原生及 PRoot 分別嚴格檢查 4,028 和 4,030 個 TS 檔案，兩邊均通過 23 個測試檔的 62 項測試、4,570 次斷言。11 個範例在 PRoot JIT、PRoot Native 和 Termux Native 產生的 TS 及 LLVM IR 逐位元組相同。兩個環境分別建置單一執行檔並核對所有 `--demo-*`，用 Bun 和 clang 執行 Hello，結果皆為 `Hello, 測試🦀!`。x64 使用目標設定驗證，實機為 ARM64。前述 Bun 建置警告仍存在。

另在 986 份快照驗證完整測試集。單一 Bun 行程完成 2,200 項，後段有 116 項因 `spawnSync` 連線重設失敗。將受影響的 107 個檔案按每批至多 26 個分批重跑，全部通過。比對每個檔案的測試數和完整清單後，共確認 524 個檔案的 2,316 項測試通過。

### 998 份完整翻譯的回歸驗證

994 份之後第一次產生 997 份，整合時發現迭代器的回歸，未採計。修正後 Linux arm64 和 x64 目標設定都從空樹通過 998 份，比 994 份增加相同的 4 份，沒有損失。997 份原始分至少 60%，1 份使用已核准對照。逐檔建置皆成功，AOT causes 為 0。CLI 和測試另驗 428 個入口，全部 0 causes。

Termux 原生及 PRoot 分別通過 4,064 和 4,066 個 TS 檔案的嚴格檢查，各通過 22 個測試檔的 63 項測試、5,872 次斷言。11 個範例的 TS 和 LLVM IR 在 PRoot JIT、PRoot Native、Termux Native 三種執行方式下逐位元組相同。兩邊的單一執行檔各通過 11 個 `--demo-*` 原始碼比對，分別用 Bun 與 clang 執行 Hello，皆印出 `Hello, 測試🦀!`。Bun 建置警告仍在，x64 使用目標設定驗證，實機為 ARM64。

### 1,003 份完整翻譯的回歸驗證

Linux arm64 與 x64 目標設定都從空樹重跑 2,277 份來源，比 998 份增加相同的 5 份，沒有退回。1,002 份原始分至少 60%，1 份使用已核准對照。逐檔建置全部通過，AOT causes 為 0。另檢查 CLI 與測試入口 433 個，全部 0 causes。

Termux 原生和 PRoot 分別通過 4,102 和 4,104 個檔案的嚴格檢查，兩邊各通過 22 個測試檔、66 項測試、5,508 次斷言。11 個範例的 TS、LLVM IR 在 PRoot JIT、PRoot Native 和 Termux Native 三種執行方式下逐位元組相同。兩個單一執行檔各通過 11 個 `--demo-*` 原始碼比對。兩邊用 Bun 執行 TS、clang 編譯 IR 再執行，各印出 `Hello, 測試🦀!`。Bun 建置仍有警告，實機為 ARM64，x64 使用目標設定驗證。

### 1,009 份完整翻譯的回歸驗證

Linux arm64 和 x64 目標各從空樹掃描 2,277 份來源，同增 6 份。1,008 份原始分達 60%，另 1 份沿用核准對照。逐檔建置與 CLI、測試入口 440 個的 AOT causes 都是 0。Termux 原生和 PRoot 的嚴格檢查分別通過 4,157 和 4,159 個檔案，兩邊各通過 27 個測試檔的 82 項測試、5,238 次斷言。

另在 1,003 份版本分批執行 541 個測試檔，發現 6 組屬性測試缺少 `std::num::NonZero` 來源。加入共同的 `core` 定義與 `std` 轉出後，重跑受影響的 52 個檔案，合計通過 2,369 項測試。

11 個範例在 PRoot JIT、PRoot Native、Termux Native 的 TS 和 LLVM IR 逐位元組相同。兩個單一執行檔的 11 個 `--demo-*` 原始碼都符合預期，兩邊以 Bun 執行 TS 和 clang 編譯並執行 IR 均印出 `Hello, 測試🦀!`。Bun 建置仍有警告。實機是 ARM64，x64 使用目標設定驗證。

### 1,013 份完整翻譯的回歸驗證

Linux arm64 和 x64 目標各從空樹重跑 2,277 份來源，比 1,009 份同增 4 份，沒有退回。原始分達 60% 的有 1,012 份，另 1 份沿用已核准對照。逐檔建置成功，AOT causes 均為 0。另有 445 個 CLI 和測試入口重跑後全部 0 causes。

Termux 和 PRoot 分別通過 4,193 和 4,195 個檔案的嚴格型別檢查，兩邊各通過 23 個檔案、79 項測試、5,182 次斷言。11 個範例在 PRoot JIT、PRoot Native 與 Termux Native 產生的 TS 和 LLVM IR 逐位元組相同。兩個單一可執行檔都通過 11 項 `--demo-*` 原始碼比對。兩邊用 Bun 執行 TS 和 clang 編譯並執行 IR，均印出 `Hello, 測試🦀!`。Bun 建置仍有警告，實機是 ARM64，x64 透過目標設定驗證。

### 1,019 份完整翻譯的回歸驗證

Linux arm64 與 x64 目標各從空樹處理 2,277 個檔案。新增 6 份完整翻譯，沒有退回。原始分達 60% 的有 1,018 份，另 1 份沿用已核准對照。1,246 份尚未支援，4 份未啟用，8 份低於相似度門檻。逐檔建置和 AOT 均通過，另有 446 個 CLI 與測試入口全部 0 causes。

Termux 和 PRoot 分別通過 4,214 和 4,216 個檔案的嚴格型別檢查，兩邊各通過 19 個檔案、59 項測試、4,868 次斷言。11 個範例在 PRoot JIT、PRoot Native 與 Termux Native 輸出的 TS 和 LLVM IR 逐位元組相同。兩個單一可執行檔的 `--demo-*` 都與 11 份原始碼相符。用 Bun 執行 TS 和 clang 編譯並執行 IR，兩邊都印出 `Hello, 測試🦀!`。建置仍有警告，實機是 ARM64，x64 以目標設定驗證。

### 1,023 份完整翻譯的回歸驗證

Linux arm64 與 x64 目標各從空樹處理 2,277 個檔案。新增 4 份完整翻譯，沒有退回。原始分達 60% 的有 1,022 份，另 1 份沿用已核准對照。1,242 份尚未支援，4 份未啟用，8 份低於相似度門檻。逐檔建置和 AOT 均通過，另有 450 個 CLI 與測試入口全部 0 causes。

Termux 和 PRoot 分別通過 4,242 和 4,244 個檔案的嚴格型別檢查，兩邊各通過 18 個檔案、52 項測試、2,598 次斷言。11 個範例在 PRoot JIT、PRoot Native 與 Termux Native 輸出的 TS 和 LLVM IR 逐位元組相同。兩個單一可執行檔的 `--demo-*` 都與 11 份原始碼相符。用 Bun 執行 TS 和 clang 編譯並執行 IR，兩邊都印出 `Hello, 測試🦀!`。建置仍有警告，實機是 ARM64，x64 以目標設定驗證。

### 1,026 份完整翻譯的回歸驗證

Linux arm64 與 x64 目標各從空樹處理 2,277 個檔案。新增 3 份完整翻譯，沒有退回。原始分達 60% 的有 1,025 份，另 1 份沿用已核准對照。1,239 份尚未支援，4 份未啟用，8 份低於相似度門檻。逐檔建置和 AOT 均通過，另有 453 個 CLI 與測試入口全部 0 causes。

Termux 和 PRoot 分別通過 4,265 和 4,267 個檔案的嚴格型別檢查，兩邊各通過 21 個檔案、68 項測試、5,356 次斷言。11 個範例在 PRoot JIT、PRoot Native 與 Termux Native 輸出的 TS 和 LLVM IR 逐位元組相同。兩個單一可執行檔的 `--demo-*` 都與 11 份原始碼相符。用 Bun 執行 TS 和 clang 編譯並執行 IR，兩邊都印出 `Hello, 測試🦀!`。建置仍有警告，實機是 ARM64，x64 以目標設定驗證。

前一個 1,019 份的版本另在 Termux 分批執行完整測試，554 個測試檔、2,406 項測試全部通過。

### 1,032 份完整翻譯的回歸驗證

Linux arm64 與 x64 設定各從空目錄處理 2,277 個檔案，較前次新增 6 份，沒有退回。1,031 份原始相似度達 60%，1 份沿用人工核准的對照。1,233 份尚未支援，4 份未啟用，8 份低於門檻。已通過的檔案逐檔建置成功，AOT 都是 0 causes。CLI 和混合測試的 459 個入口亦全為 0。

Termux 與 PRoot 的嚴格型別檢查分別通過 4,321 和 4,323 個檔案，兩邊各通過 28 個測試檔、91 項測試、6,053 次斷言。11 個範例的 TS 與 LLVM IR 在 PRoot JIT、PRoot Native、Termux Native 逐位元組一致。兩份單一可執行檔的 `--demo-*` 均與原始範例相符。用 Bun 跑 TS、clang 編譯並執行 IR，都印出 `Hello, 測試🦀!`。建置仍有警告，實機是 ARM64，x64 以目標設定驗證。

### 1,036 份完整翻譯的回歸驗證

Linux arm64 與 x64 設定各處理 2,277 份來源，兩邊增加相同的 4 份，既有分數沒有下降。1,035 份原始相似度達 60%，1 份沿用人工核准的對照。1,229 份未支援、4 份未啟用、8 份低於門檻。每份通過的檔案均可建置，逐檔及 463 個 CLI 和混合入口 AOT 都是 0 causes。

Termux 與 PRoot 的嚴格型別檢查分別通過 4,353 和 4,355 份檔案。兩邊各通過 15 個測試檔、46 項測試、2,200 次斷言。11 個範例在 PRoot JIT、PRoot Native 和 Termux Native 的 TS 與 LLVM IR 逐位元組一致。兩份單一可執行檔的 `--demo-*` 也都符合原始範例。Bun 執行 TS 與 clang 編譯執行 IR 均印出 `Hello, 測試🦀!`。建置仍有警告，實機是 ARM64，x64 以目標設定驗證。

### 1,041 份完整翻譯的回歸驗證

Linux arm64 和 x64 設定各自從空樹處理 2,277 份來源，增加相同的 5 份，沒有退回或降低既有分數。1,040 份原始相似度達 60%，1 份沿用人工核准的對照。1,224 份未支援，4 份未啟用，8 份低於門檻。已通過的檔案逐檔建置成功，AOT 均為 0 causes，CLI 和混合測試的 468 個入口亦全為 0。

Termux 和 PRoot 嚴格檢查分別通過 4,405 和 4,407 份檔案，兩邊各通過 12 個測試檔、31 項測試、1,548 次斷言。修正樣式診斷產生器的結尾空行後，確認兩個架構重產結果只差一個換行，並重跑該檔和混合入口。11 個範例在 PRoot JIT、PRoot Native、Termux Native 的 TS 與 LLVM IR 逐位元組相同，兩份獨立執行檔的 `--demo-*` 都符合原始範例。Bun 跑 TS、clang 編譯執行 IR 均印出 `Hello, 測試🦀!`。建置仍有警告，實機是 ARM64，x64 以目標設定驗證。

### 1,045 份完整翻譯的回歸驗證

Linux arm64、x64 各從空目錄處理 2,277 份來源。兩邊增加相同 4 份，沒有退回。1,044 份原始分數達 60%，1 份沿用人工核准的對照，另有 1,220 份尚未支援、4 份未啟用、8 份未過相似度。通過的檔案逐一建置成功，逐檔和 470 個 CLI 與混合入口 AOT 皆為 0 causes。

Termux 與 PRoot 嚴格檢查分別通過 4,422 和 4,424 份檔案，兩邊各通過 12 個測試檔、35 項測試、2,359 次斷言。11 個範例的 TS 和 LLVM IR 在 PRoot JIT、PRoot Native、Termux Native 逐位元組一致。兩個獨立執行檔的 `--demo-*` 均還原原始範例，Bun 與 clang 兩條路線均印出 `Hello, 測試🦀!`。建置仍有警告，實機是 ARM64，x64 使用目標設定。

另在 Termux 對 1,036 份的快照分批跑完整回歸，571 個測試檔全部執行，2,457 項測試、168,182 次斷言全過。

### 1,049 份完整翻譯的回歸驗證

Linux arm64、x64 各處理全部 2,277 份來源，兩邊新增相同 4 份，原有通過檔案都保留。1,048 份原始分數達 60%，1 份使用既有人工核准對照。其餘 1,216 份尚未支援、4 份未啟用、8 份低於門檻。通過檔案逐一建置及 474 個 CLI 與混合入口均為 0 causes。

Termux 與 PRoot 嚴格檢查分別通過 4,448 與 4,450 份檔案。兩邊各通過 13 個測試檔、34 項測試、2,577 次斷言。11 個範例的 TS、LLVM IR 在 PRoot JIT、PRoot Native、Termux Native 逐位元組一致。兩個獨立執行檔均可用 `--demo-*` 還原範例，Bun 及 clang 路線都印出 `Hello, 測試🦀!`。建置仍有警告，實機是 ARM64，x64 使用目標設定。

### 1,053 份完整翻譯的回歸驗證

Linux arm64、x64 在 2,277 份來源上新增相同 4 份，既有檔案無退回和分數變化。1,052 份原始分數達 60%，1 份沿用核准的對照。1,212 份尚未支援、4 份未啟用、8 份低於相似度。逐檔建置和 478 個 CLI 與混合入口皆為 0 causes。

Termux 嚴格檢查 4,476 份、PRoot 4,478 份，兩邊均通過 13 個測試檔、37 項測試及 2,412 次斷言。11 個範例在 PRoot JIT、PRoot Native、Termux Native 的 TS 與 LLVM IR 逐位元組一致。兩個獨立執行檔的 `--demo-*` 都能還原範例，Bun 與 clang 都能印出 `Hello, 測試🦀!`。建置仍有警告。實機是 ARM64，x64 使用目標設定。

### 1,056 份完整翻譯的回歸驗證

Linux arm64、x64 各處理 2,277 份來源，兩邊新增相同 3 份，沒有退回。1,055 份原始分數達 60%，1 份沿用人工核准對照。其餘 1,209 份尚未支援、4 份未啟用、8 份低於門檻。通過檔案的逐檔建置及 482 個 CLI 與混合入口均為 0 causes。

Termux 和 PRoot 嚴格檢查分別通過 4,499 和 4,501 份檔案，各完成 13 個測試檔、40 項測試及 2,453 次斷言。11 個範例的 TS 和 LLVM IR 在 PRoot JIT、PRoot Native、Termux Native 逐位元組一致。兩個獨立執行檔的 `--demo-*` 均還原原始檔，Bun 及 clang 均印出 `Hello, 測試🦀!`。建置仍有警告。ARM64 為實機，x64 使用目標設定。

### 1,060 份完整翻譯的回歸驗證

Linux arm64、x64 各處理 2,277 份來源，兩邊新增相同 4 份，沒有退回。1,059 份原始分數達 60%，1 份沿用人工核准對照。其餘 1,205 份尚未支援、4 份未啟用、8 份低於門檻。通過檔案逐檔檢查與 489 個 CLI 和混合入口各為 0 causes。

Termux 和 PRoot 嚴格檢查分別通過 4,527 和 4,529 份檔案，各完成 19 個測試檔、63 項測試和 2,287 次斷言。11 個範例在 PRoot JIT、PRoot Native、Termux Native 產生的 TS 和 LLVM IR 逐位元組一致。兩個獨立執行檔的 `--demo-*` 均還原原始檔，Bun 和 clang 均印出 `Hello, 測試🦀!`。建置仍有警告。ARM64 為實機，x64 使用目標設定。

### 1,062 份完整翻譯的回歸驗證

Linux arm64、x64 各處理 2,277 份來源，兩邊新增相同 2 份，沒有退回。1,061 份原始分數達 60%，1 份沿用人工核准對照。其餘 1,203 份尚未支援、4 份未啟用、8 份低於門檻。通過檔案逐檔檢查與 491 個 CLI 和混合入口各為 0 causes。

Termux 和 PRoot 嚴格檢查分別通過 4,548 和 4,550 份檔案，各完成 13 個測試檔、40 項測試和 2,089 次斷言。11 個範例在 PRoot JIT、PRoot Native、Termux Native 產生的 TS 和 LLVM IR 逐位元組一致。兩個獨立執行檔的 `--demo-*` 均還原原始檔，Bun 和 clang 均印出 `Hello, 測試🦀!`。建置仍有警告。ARM64 為實機，x64 使用目標設定。

另外在原生 Termux 對 1,056 份的獨立快照分批跑完 588 個測試檔，共 2,503 項測試、170,652 次斷言，無失敗或漏跑。這輪完整回歸的範圍不含後續新增的檔案。

### 1,064 份完整翻譯的回歸驗證

Linux arm64 與 x64 各處理 2,277 份來源，兩邊同增 2 份、無退回。1,063 份原始相似度達 60%，1 份沿用人工核准對照。剩餘 1,201 份尚未支援、4 份未啟用、8 份低於門檻。逐檔 Native AOT 和 494 個 CLI 與混合入口均為 0 causes。

Termux 與 PRoot 的嚴格檢查分別通過 4,562 與 4,564 份，各執行 14 個測試檔、45 項測試、4,128 次斷言。PRoot JIT、PRoot Native 與 Termux Native 對 11 個範例輸出的 TS 和 LLVM IR 完全一致。兩邊的 `--demo-*` 均還原 11 份原始檔，Bun 與 clang 均印出 `Hello, 測試🦀!`。建置時仍有動態正規表示式和資源路徑警告。實機為 ARM64，x64 使用目標設定。

### 1,068 份完整翻譯的回歸驗證

Linux arm64 和 x64 各檢查 2,277 份來源，同增 4 份、無退回。1,067 份原始分數達 60%，1 份沿用人工核准對照。其餘 1,197 份尚未支援、4 份未啟用、8 份低於門檻。逐檔 Native AOT 與 498 個 CLI 和混合入口均為 0 causes。

Termux 與 PRoot 的嚴格檢查分別通過 4,587 與 4,589 份，各執行 14 個測試檔、42 項測試、2,244 次斷言。11 個範例在 PRoot JIT、PRoot Native、Termux Native 輸出的 TS 及 LLVM IR 均逐位元組一致。兩邊的單檔執行檔均能從 `--demo-*` 還原原始碼，Bun 和 clang 均印出 `Hello, 測試🦀!`。建置仍有動態正規表示式與資源路徑警告。實機為 ARM64，x64 使用目標設定。

### 1,072 份完整翻譯的回歸驗證

Linux arm64 和 x64 各檢查 2,277 份來源，同增 4 份、無退回。1,071 份原始分數達 60%，1 份沿用人工核准對照。其餘 1,193 份尚未支援、4 份未啟用、8 份低於門檻。逐檔 Native AOT 與 502 個 CLI 和混合入口均為 0 causes。

Termux 與 PRoot 的嚴格檢查分別通過 4,615 與 4,617 份，各執行 16 個測試檔、49 項測試、2,505 次斷言。11 個範例在 PRoot JIT、PRoot Native、Termux Native 輸出的 TS 及 LLVM IR 均逐位元組一致。兩邊的單檔執行檔均能從 `--demo-*` 還原原始碼，Bun 和 clang 均印出 `Hello, 測試🦀!`。建置仍有動態正規表示式與資源路徑警告。實機為 ARM64，x64 使用目標設定。

### 1,076 份完整翻譯的回歸驗證

Linux arm64 和 x64 各檢查 2,277 份來源，同增 4 份、無退回。1,075 份原始分數達 60%，1 份沿用人工核准對照。其餘 1,189 份尚未支援、4 份未啟用、8 份低於門檻。逐檔 Native AOT 與 506 個 CLI 和混合入口均為 0 causes。

Termux 與 PRoot 的嚴格檢查分別通過 4,646 與 4,648 份，各執行 15 個測試檔、56 項測試、4,490 次斷言。11 個範例在 PRoot JIT、PRoot Native、Termux Native 輸出的 TS 及 LLVM IR 均逐位元組一致。兩邊的單檔執行檔均能從 `--demo-*` 還原原始碼，Bun 和 clang 均印出 `Hello, 測試🦀!`。建置仍有動態正規表示式與資源路徑警告。實機為 ARM64，x64 使用目標設定。

### 1,080 份完整翻譯的回歸驗證

Linux arm64 和 x64 各檢查 2,277 份來源，同增 4 份、無退回。1,079 份原始分數達 60%，1 份沿用人工核准對照。其餘 1,185 份尚未支援、4 份未啟用、8 份低於門檻。逐檔 Native AOT 與 510 個 CLI 和混合入口均為 0 causes。

Termux 與 PRoot 的嚴格檢查分別通過 4,668 與 4,670 份，各執行 18 個測試檔、63 項測試、2,361 次斷言。11 個範例在 PRoot JIT、PRoot Native、Termux Native 輸出的 TS 及 LLVM IR 均逐位元組一致。兩邊的單檔執行檔均能從 `--demo-*` 還原原始碼，Bun 和 clang 均印出 `Hello, 測試🦀!`。建置仍有動態正規表示式與資源路徑警告。實機為 ARM64，x64 使用目標設定。

### 1,085 份完整翻譯的回歸驗證

Linux arm64 與 x64 各掃描 2,277 份來源，均新增 5 份，沒有退回。1,084 份原始相似度至少 60%，1 份沿用人工核准對照。另有 1,180 份未支援、4 份未啟用、8 份低於門檻。整檔及 515 個混合與 CLI 入口均為 0 causes。

Termux 和 PRoot 的嚴格型別檢查分別通過 4,708 和 4,710 份。兩邊各跑 19 個測試檔、63 項測試及 2,304 次斷言。PRoot JIT、PRoot Native、Termux Native 的 11 份範例逐一比對 TS 和 LLVM IR，輸出位元組完全一致。兩個單檔執行檔都能透過 `--demo-*` 輸出原始碼，兩個環境的 Bun 和 clang 均印出 `Hello, 測試🦀!`。建置仍有正規表示式與資源路徑警告。實機為 ARM64，x64 使用目標設定。

### 1,089 份完整翻譯的回歸驗證

Linux arm64 和 x64 各掃描 2,277 份，均新增 4 份，沒有退回。1,088 份原始相似度達 60%，1 份沿用人工核准對照。另有 1,176 份未支援、4 份未啟用、8 份低於門檻。逐檔和 519 個混合及 CLI 入口均為 0 causes。

Termux 和 PRoot 嚴格檢查分別通過 4,748 和 4,750 份。兩邊各跑 20 個測試檔、71 項測試和 2,952 次斷言。11 份範例在 PRoot JIT、PRoot Native 和 Termux Native 的 TS、LLVM IR 逐位元組相同，兩邊的單檔執行檔也能完整輸出 `--demo-*` 原始碼。兩個環境用 Bun 執行 TS 或 clang 編譯 IR 都印出 `Hello, 測試🦀!`。仍有正規表示式與資源路徑建置警告。x64 是目標設定，實機為 ARM64。

### 1,095 份完整翻譯的回歸驗證

Linux arm64、x64 各 2,277 份，均新增 6 份，沒有退回。1,094 份原始相似度至少 60%，1 份沿用人工核准對照。另有 1,170 份未支援、4 份未啟用、8 份低於門檻。整檔與 524 個混合和 CLI 入口均為 0 causes。

Termux、PRoot 嚴格檢查各通過 4,792、4,794 份。兩邊各跑 25 個測試檔、81 項測試及 3,337 次斷言，涵蓋先前型別衝突的 `query-data`。11 份範例在 PRoot JIT、PRoot Native 與 Termux Native 產生的 TS 和 LLVM IR 均逐位元組相等。兩個單檔 CLI 還原的範例原始碼都相同，Bun 和 clang 在兩個環境都印出 `Hello, 測試🦀!`。建置仍有正規表示式與資源路徑警告。ARM64 為實機，x64 為目標設定。

### 1,099 份完整翻譯的回歸驗證

Linux arm64、x64 各 2,277 份，各新增 4 份，沒有退回。1,098 份原始相似度至少 60%，1 份沿用已核准的對照。另有 1,166 份未支援、4 份未啟用、8 份低於門檻。通過的整檔和 530 個混合與 CLI 入口均為 0 causes。

Termux、PRoot 嚴格檢查各通過 4,821、4,823 份。兩邊各跑 21 個測試檔、70 項測試及 2,911 次斷言。11 份範例的 TS 和 LLVM IR 在 PRoot JIT、PRoot Native 與 Termux Native 逐位元組一致，兩個單檔 CLI 也能還原原始碼。Bun 和 clang 在兩個環境都印出 `Hello, 測試🦀!`。建置時仍有正規表示式與資源路徑警告。ARM64 為實機，x64 為目標設定。

### 1,107 份完整翻譯的回歸驗證

Linux arm64、x64 各 2,277 份，各新增 8 份，原已通過的 1,099 份全數保留。1,106 份原始相似度至少 60%，1 份沿用人工核准對照。另有 1,158 份未支援、4 份未啟用、8 份低於門檻。通過的整檔及 538 個混合與 CLI 入口均為 0 causes。較早的兩輪查核在裝置耗盡 inode 時出現暫存檔建置失敗，清理後從完整來源重跑兩種目標。

Termux 和 PRoot 的嚴格檢查各通過 4,883、4,885 份。Termux 跑完 37 個測試檔、121 項測試及 5,117 次斷言。PRoot 同一組先通過 120 項，`diagnostic-methods` 在多個查核同時執行時碰到 150 秒限制。單獨重跑保留原本的限制，37.4 秒通過 87 次斷言。已逐項核對兩個環境的測試名稱。另外，在先前 1,085 份的快照上，616 個測試檔分 24 批執行。重新執行受暫存空間影響的 26 個檔案後，共 2,595 項測試和 174,527 次斷言通過。

11 份範例在 PRoot JIT、PRoot Native 和 Termux Native 產生的 TS 與 LLVM IR 逐位元組相同，兩個單檔 CLI 都能還原原始碼。兩邊由 Bun 執行 TS 和由 clang 連結 LLVM IR 後執行都印出 `Hello, 測試🦀!`。建置時仍有正規表示式與資源路徑警告。ARM64 為實機，x64 為目標設定。

### 1,112 份完整翻譯的回歸驗證

Linux arm64、x64 各處理 2,277 份，各新增 5 份，原已通過的 1,107 份全數保留。1,111 份原始相似度至少 60%，另 1 份沿用人工核准對照。還有 1,153 份未支援、4 份未啟用、8 份未達門檻。通過的整檔及 543 個混合與 CLI 入口均為 0 causes。重新統計產物時以 `*.partial.ts` 為準，106 份局部翻譯另計。

Termux 和 PRoot 嚴格檢查均通過 4,929 份，各通過 21 個測試檔、81 項測試、3,633 次斷言。11 個範例在 PRoot JIT、PRoot Native 和 Termux Native 產生的 TS 與 LLVM IR 逐位元組相同。兩個單檔 CLI 均可還原範例原始碼，Bun 執行 TS 及 clang 連結 LLVM IR 後執行皆印出 `Hello, 測試🦀!`。建置仍有正規表示式和資源路徑警告。ARM64 為實機，x64 為目標設定。

### 1,116 份完整翻譯的回歸驗證

Linux arm64、x64 各處理 2,277 份，新增相同 4 份，保留先前 1,112 份。1,115 份原始相似度至少 60%，1 份沿用人工核准對照。另有 1,149 份未支援、4 份未啟用、8 份低於門檻。所有通過整檔和 548 個混合與 CLI 入口均為 0 causes。

Termux、PRoot 嚴格檢查各通過 4,970 份，各跑完 17 個測試檔的 70 項測試與 2,424 次斷言。11 份範例的 TS 與 LLVM IR 在 PRoot JIT、PRoot Native 及 Termux Native 逐位元組相同，兩個單檔 CLI 都能還原各份範例。兩邊從 TS 與 LLVM IR 執行均印出 `Hello, 測試🦀!`。建置仍有正規表示式與資源路徑警告。ARM64 為實機，x64 為目標設定。

### 1,120 份完整翻譯的回歸驗證

Linux arm64、x64 各處理 2,277 份，新增相同 4 份，保留 1,116 份。1,119 份原始相似度至少 60%，1 份沿用人工核准對照。另有 1,145 份未支援、4 份未啟用、8 份低於門檻。所有通過整檔與 552 個混合和 CLI 入口均為 0 causes。x64 首次複驗遇到 `windows_msvc` 讀取相依輸出的 TS5083。保持輸出目錄不變後，單獨建置及完整 x64 重跑均通過。

Termux、PRoot 各通過 5,007 份嚴格檢查與 19 個測試檔的 79 項測試，分別執行 3,441、3,447 次斷言。兩個 Native 單檔 CLI 均可還原 11 份範例。PRoot JIT、PRoot Native 及 Termux Native 輸出的 TS 與 LLVM IR 逐位元組相同，兩個環境從 TS 和 LLVM IR 執行均印出 `Hello, 測試🦀!`。ARM64 為實機，x64 為目標設定。

### 1,128 份完整翻譯的回歸驗證

Linux arm64、x64 各處理 2,277 份，新增相同 8 份，保留原有 1,120 份。1,127 份原始相似度至少 60%，1 份沿用人工核准對照。另有 1,137 份未支援、4 份未啟用、8 份低於門檻。所有通過整檔與 557 個混合和 CLI 入口均為 0 causes。

Termux、PRoot 各通過 5,043 份嚴格檢查及 23 個測試檔的 89 項測試，分別執行 5,344、5,348 次斷言。另各跑 3 項模組測試共 20 次斷言，驗證泛型預設值和唯讀型別連接。兩個 Native CLI 均可還原 11 份範例。PRoot JIT、PRoot Native 及 Termux Native 輸出的 TS 與 LLVM IR 逐位元組相同，兩邊從 TS 和 LLVM IR 執行均印出 `Hello, 測試🦀!`。ARM64 為實機，x64 為目標設定。

### 1,133 份完整翻譯的回歸驗證

加入 `compiler/rustc_codegen_gcc/build_system/asm-tester/Cargo.lock` 及 `compiletest_rs` 0.11.2 的原始碼。Linux arm64、x64 各處理 2,277 份，新增相同 5 份，保留先前 1,128 份。1,132 份原始相似度至少 60%，1 份沿用人工核准對照。另有 1,132 份未支援、4 份未啟用、8 份低於門檻。所有通過整檔與 561 個混合和 CLI 入口均為 0 causes。

Termux、PRoot 各通過 5,070 份嚴格檢查與 19 個測試檔的 68 項測試，分別執行 3,387、3,391 次斷言。兩個 Native CLI 均可還原 11 份範例。PRoot JIT、PRoot Native 及 Termux Native 輸出的 TS 與 LLVM IR 逐位元組相同，兩邊從 TS 和 LLVM IR 執行均印出 `Hello, 測試🦀!`。ARM64 為實機，x64 為目標設定。

### 1,136 份完整翻譯的回歸驗證

Linux arm64、x64 各處理 2,277 份，新增相同 3 份，保留先前 1,133 份。1,135 份原始相似度至少 60%，1 份沿用人工核准對照。另有 1,129 份未支援、4 份未啟用、8 份低於門檻。所有通過整檔與 563 個混合和 CLI 入口均為 0 causes。

Termux、PRoot 各通過 5,087 份嚴格檢查與 19 個測試檔的 67 項測試，分別執行 3,633、3,637 次斷言。兩個 Native CLI 均可還原 11 份範例。PRoot JIT、PRoot Native 及 Termux Native 輸出的 TS 與 LLVM IR 逐位元組相同，兩邊從 TS 和 LLVM IR 執行均印出 `Hello, 測試🦀!`。ARM64 為實機，x64 為目標設定。

### 1,139 份完整翻譯的回歸驗證

Linux arm64、x64 各處理 2,277 份，保留原有 1,136 份並新增相同 3 份，整檔占 50.02%。1,138 份原始相似度至少 60%，1 份沿用人工核准對照。其餘 1,126 份未支援、4 份未啟用、8 份低於門檻。獨立建置後的整檔和 566 個混合與 CLI 入口均為 0 causes。重新讀取兩棵輸出樹，逐一比對來源、實際分數和通過清單，沒有遺漏或多算舊產物。

Termux 和 PRoot 各通過 5,113 份嚴格檢查、21 個測試檔的 68 項測試與 5,548 次斷言。全套分批回歸發現兩個環境差異。診斷測試分別驗證有完整宣告和只有型別宣告的匯入，模組測試則以 Rust 標準庫的實體路徑比對符號連結。兩批修正重跑後，665 個測試檔共 2,778 項通過，單獨重跑的模組測試也通過 594 項。

兩個 Native CLI 均可還原 11 份範例。PRoot JIT、PRoot Native 和 Termux Native 的 TS 與 LLVM IR 逐位元組一致，TS 和 LLVM 產出的程式均印出 `Hello, 測試🦀!`。ARM64 為實機，x64 為目標設定。

### 1,140 份整檔產物的階段驗證

最近完成的雙架構逐檔稽核為 1,139／2,277（50.02%）。加入 `fatal_error.rs` 後，Linux arm64、x64 的整樹生成均有 1,140 份（50.07%）。比對實際檔案，兩邊都有相同的新增檔且無遺失。以這批產物對應的 Rust 來源統計，實體行數為 135,028／907,845（14.87%）。暫停時這一版的雙架構逐檔 AOT 稽核、完整測試和容器內重建整樹仍未跑完，續作時應先重跑。先前 1,139 份的整樹報告保留作為基準。

Termux 和 PRoot 分別通過 5,119 份嚴格檢查、22 個測試檔的 79 項測試與 3,503 次斷言。相對 `96dd3b97` 有變動的 103 份非宣告 TS 產物及 567 個混合和 CLI 入口均為 AOT 0 causes。使用同一份鎖定來源快取，在另一份工作目錄按文件重建，與實際 `output/` 逐位元組一致。

`bunproot --android-container` 的離線 npm 套件與單一 Native AOT 執行檔通過 11 份公開範例、遞迴、Unicode 和分支測試。兩邊的 TS、LLVM IR 及 MIR 相同，11 份 TS 產物均為 0 causes。另從套件載入同步錯誤處理與格式字串解析器，JIT 和 Native AOT 輸出一致，兩個入口均為 0 causes。Termux、PRoot 和容器內的 `--demo-check` 均為 11／11。實機為 ARM64，x64 驗證限目標設定。
