# @drxiaozhi/rustc 授權與來源

本套件是獨立的實驗專案。原創的翻譯器、CLI 和文件採用 [MIT](LICENSE)，Copyright (c) 2026 Dr. John (醫者小智)。npm 套件只收錄翻譯結果與執行所需的上游資料，完整的 compiler/ 原始碼保留在 Git。

## Rust

Copyright (c) The Rust Project Contributors. The Rust Project Developers (see https://thanks.rust-lang.org).

- `compiler/` 收錄 [Rust 編譯器原始碼](https://github.com/rust-lang/rust/tree/2c3183f9cef74f42992e26affac98c07c2e24ac2/compiler)。`output/` 的整檔或片段翻譯與 `output/@deps/compiler/` 的宣告由 rc2ts 轉成 TypeScript。
- `output/rustc_error_codes/src/error_codes/` 原樣收錄 Rust 錯誤碼說明。
- [minigrep 測試專案](tests/fixtures/minigrep/) 的兩份 Rust 原始碼、套件描述與詩文範例取自 [The Rust Programming Language 第 12 章範例 12-24](https://github.com/rust-lang/book/tree/c976903459e37407cfa6964530ea3469957b3549/listings/ch12-an-io-project/listing-12-24)。Copyright (c) 2010 The Rust Project Developers，依該專案的 [MIT 授權](tests/fixtures/minigrep/LICENSE-MIT) 散布。
- `output/@deps/sysroot-*/` 含來自 Rust 標準函式庫的型別、匯出資訊和 Rust 巨集原文。
- 除個別標示外，以上上游內容可選 [Apache-2.0](LICENSE-RUST/LICENSE-APACHE) 或 [MIT](LICENSE-RUST/LICENSE-MIT)。詳見 [COPYRIGHT](LICENSE-RUST/COPYRIGHT) 及上游 [REUSE.toml](https://github.com/rust-lang/rust/blob/2c3183f9cef74f42992e26affac98c07c2e24ac2/REUSE.toml)。

## LLVM

Copyright (c) 2003-2019 University of Illinois at Urbana-Champaign.
The Rust Project Developers (see https://thanks.rust-lang.org).

下列兩個上游檔案含 LLVM 衍生程式碼，原始碼保留於 Git。npm 套件另收錄第二個檔案的 TypeScript 翻譯 `output/rustc_middle/src/ptrauth/llvm_siphash/tests.ts`，保留上游來源與授權註記。依上游 REUSE 註記適用 `(Apache-2.0 WITH LLVM-exception) AND (Apache-2.0 OR MIT)`。請一併參閱 [Apache-2.0](LICENSE-RUST/LICENSE-APACHE)、[LLVM 例外](LICENSE-RUST/LLVM-exception.txt) 和各檔案開頭的來源說明。

- [SymbolWrapper.cpp](https://github.com/rust-lang/rust/blob/2c3183f9cef74f42992e26affac98c07c2e24ac2/compiler/rustc_llvm/llvm-wrapper/SymbolWrapper.cpp)
- [llvm_siphash/tests.rs](https://github.com/rust-lang/rust/blob/2c3183f9cef74f42992e26affac98c07c2e24ac2/compiler/rustc_middle/src/ptrauth/llvm_siphash/tests.rs)

## 其他 Rust 套件

| 上游版本 | 隨附內容 | 授權選擇 |
|---|---|---|
| [object 0.39.1](https://crates.io/crates/object/0.39.1) · Copyright (c) 2015 The Gimli Developers | `output/@deps/object-0.39.1/` 的 ELF 常數轉寫 | [Apache-2.0](LICENSE-RUST/object-0.39.1/LICENSE-APACHE) 或 [MIT](LICENSE-RUST/object-0.39.1/LICENSE-MIT) |
| [rustc-hash 2.1.4](https://crates.io/crates/rustc-hash/2.1.4) · The Rust Project Developers | `output/@deps/rustc-hash-2.1.4/` 的 FxHashMap 型別及匯出宣告 | [Apache-2.0](LICENSE-RUST/rustc-hash-2.1.4/LICENSE-APACHE) 或 [MIT](LICENSE-RUST/rustc-hash-2.1.4/LICENSE-MIT) |

npm 套件不內附 Bun、Clang 或預先建置的執行檔。這份清單涵蓋套件內的原始碼及翻譯產物。另行散布 `--build-aot` 產生的執行檔時，還需核對建置所用 Bun 版本的執行環境與第三方元件授權。
