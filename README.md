# rc2ts

rc2ts 是用 TypeScript 寫的 Rust → TypeScript 原始碼翻譯器。

## 專案目標

- **必須用純 Bun 實作從 `.rs` 到 `.ts` 的完整翻譯流程**，從解析 Rust 原始碼到產生 TypeScript 都不得依賴 Cargo、rustc 或其他外部工具。
- **完整保留 UTF-8 與 emoji 支援，優先級極高**。翻譯器和翻譯後的 rustc 都必須保留中文、emoji（含膚色修飾符與零寬連接符組成的序列）等 Unicode 內容。遵循 Rust 語意，以 UTF-8 位元組計算位置與長度，按 Unicode 純量值迭代 `char`。位元組搜尋須支援所有 `u8` 值，字串切片須檢查 UTF-8 字元邊界。不得為了 AOT 效能或相似度而將支援範圍縮限為 ASCII。
- 最終能將 Rust 編譯器 `rustc` 本身翻譯成 TypeScript。
- **以 Bun Native AOT 最佳化翻譯產物**。用 `bun compile --no-script --explain=json` 建置原生執行檔，對照相同輸入的執行結果與報告，優先減少熱路徑上的動態查名、未知呼叫和需要執行期檢查的存取。記錄 `causes` 及其來源，避免把測試程式的成本算進翻譯結果。
- **每個 rustc 檔案的相似度至少 60%**。比對前排除雙方的註解與空白，以及 Rust 的外部屬性 `#[...]`、內部屬性 `#![...]`。以 Levenshtein 編輯距離除以較長一方的字元數，再從 1 扣掉此比例。低於門檻時停止，不寫入該檔。屬性仍須在翻譯時處理。
- 盡量保留 Rust 的命名、型別與程式結構。優先用 TypeScript 的 `type` 宣告補足型別，保留原有呼叫形式，在 [共用相容層](src/compat.ts) 優先使用 Bun 內建功能補足缺少的行為。只有在語法無法直接保留時，才改用 TypeScript 原生寫法。

## 翻譯遇到阻礙時

暫停並主動列出可行方案，附上原始碼與代表性寫法、相似度、Bun Native AOT 的 `--explain` 差異、語意限制和推薦理由。用同一段來源及等價測資比較，區分片段和整檔結果，未實測的項目明確標出。將停點和選項記在 [TRANSPILE.md](TRANSPILE.md)，等選定方案後再繼續。

## 第一個 rustc 模組示範

執行 `bun run rc2ts compiler/rustc_ast/src/entry.rs` 會產生 [entry.ts](output/rustc_ast/src/entry.ts)。這個模組可以判斷函式是否為入口候選。翻譯限制、處理狀態和驗證指令見 [TRANSPILE.md](TRANSPILE.md)。

第一階段的編譯目標是讓翻譯後的 rustc 以 `hello.rs` 為輸入，產生 LLVM IR，再用現成工具產生機器碼。下方單檔測試的 `hello.ts` 僅用於驗證翻譯器。

## 更新與重新翻譯 rustc

頂層的 `compiler/` 原樣保留上游 Rust 的整個 `compiler/` 目錄。上游更新時，整包替換這個目錄，再從專案根目錄執行：

```sh
bun run rc2ts
```

`output/` 直接對應 `compiler/` 下的相對路徑。每個翻譯成功的 `.rs` 會產生一個同名 `.ts`。例如：

```text
compiler/rustc_lexer/src/lib.rs  →  output/rustc_lexer/src/lib.ts
compiler/rustc/src/main.rs       →  output/rustc/src/main.ts
```

這些路徑示範命名規則。目前第一版還無法翻譯這兩個檔案。批次模式會建立對應目錄，逐檔列出未支援的語法，繼續處理其他檔案，最後只要有失敗就回傳狀態碼 1。來源消失或無法再翻譯時，會清除帶有 rc2ts 產生標記的舊輸出。請將手寫的相容程式碼放在 `src/`，讓 `compiler/` 和 `output/` 都可整包替換。

## 單檔翻譯器的基本測試

只需安裝 Bun，無須安裝 Rust 工具鏈或第三方套件。在專案根目錄執行第一行翻譯，再用第二行執行結果。

```sh
bun run rc2ts examples/hello.rs
bun examples/hello.ts
```

單檔模式下，`compiler/` 內的來源預設輸出到 `output/` 的對應位置，其餘來源預設在原檔旁產生同名的 `.ts`。也可以用第二個參數指定路徑。成功翻譯會覆寫既有的輸出檔。

```sh
bun run rc2ts examples/hello.rs output.ts
```

### 輸入 `examples/hello.rs`

```rust
fn main() {
    println!("Hello, world!");
}
```

### 輸出 `examples/hello.ts`

```ts
function main() {
    console.log("Hello, world!");
}

main();
```

Rust 會自動執行入口函式，TypeScript 需要在檔案末尾呼叫 `main()`。兩者執行後都會印出 `Hello, world!`。

## 目前進度

第一版用 TypeScript 解析單一 `fn main()`，函式內可使用多個接受雙引號字串常值的 `println!`。這個範例尚不支援格式化參數或區域變數。遇到不支援的敘述會報錯並停止寫入。

執行 `bun test` 可檢查翻譯結果。

## 授權

rc2ts 翻譯器與本專案原創內容採用 [MIT 授權](LICENSE)，Copyright (c) 2026 Dr. John (醫者小智)。

`compiler/` 來自 [Rust 專案](https://github.com/rust-lang/rust)，著作權屬於 The Rust Project Contributors。`output/` 中由這些原始碼翻譯而來的內容也保留上游授權。除個別檔案另有標示外，可選用 [MIT](LICENSE-RUST/LICENSE-MIT) 或 [Apache 2.0](LICENSE-RUST/LICENSE-APACHE)。詳見 [Rust 著作權聲明](LICENSE-RUST/COPYRIGHT)。

下列檔案含有源自 LLVM 的程式碼，另見 [LLVM 授權例外](LICENSE-RUST/LLVM-exception.txt) 及各檔案開頭的聲明。

- `compiler/rustc_llvm/llvm-wrapper/SymbolWrapper.cpp`
- `compiler/rustc_middle/src/ptrauth/llvm_siphash/tests.rs`
