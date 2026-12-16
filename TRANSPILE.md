# rustc 翻譯問題紀錄

每次翻譯上游檔案時，在這裡記錄來源、問題、處理方式、狀態與驗證結果。後續修正請更新原項目。狀態「已解決」只涵蓋該列明列的範圍。

## 2026-12-16 · rustc_ast 入口函式分類

- 來源 [compiler/rustc_ast/src/entry.rs](compiler/rustc_ast/src/entry.rs)
- 產物 [output/rustc_ast/src/entry.ts](output/rustc_ast/src/entry.ts)
- 翻譯實作 [src/items.ts](src/items.ts)
- 驗證 [tests/entry.test.ts](tests/entry.test.ts)

| 狀態 | 遇到的問題 | 處理方式與限制 |
|---|---|---|
| 已解決 | 原先只接受單一 `fn main()` | 可在同一檔案翻譯公開的無資料列舉和含尾端條件運算式的公開函式，保留名稱與註解。 |
| 已解決 | `if` 分支以運算式回傳值 | 遞迴翻譯巢狀分支，在尾端值前補 `return`。 |
| 已解決 | `bool` 沒有同名 TS 型別 | 使用時補上 `type bool = boolean`。 |
| 部分解決 | `if let Some(name) = name && …` 同時解構與判斷 | 以 `Option<T> = T \| null` 和非空判斷處理同名綁定。不同名綁定、嵌套 Option 仍待處理。 |
| 暫時替代 | `rustc_span::{Symbol, sym}` 尚未翻譯 | 以字串代表 Symbol，只提供 `sym.main`。尚未實作 rustc 的符號表和跨模組匯入。 |
| 部分解決 | `#[derive(Debug)]` 需要巨集展開 | 以字串列舉保留變體名稱供檢視。辨識並略過少數 derive，未產生對應 trait 實作。 |
| 未解決 | 此函式需要呼叫端提供函式名、所在層級及屬性 | 測試直接傳參數。尚需接上翻譯後的 rustc 解析器，從輸入程式取得資訊。 |

### 重現與驗證

在專案根目錄執行以下指令。

```sh
bun run rc2ts compiler/rustc_ast/src/entry.rs
bun -e 'import { entry_point_type } from "./output/rustc_ast/src/entry.ts"; console.log(entry_point_type(false, true, "main"))'
bun test
```

實測印出 `MainNamed`。自動測試涵蓋頂層 main、非頂層 main、rustc_main 屬性、其他名稱與無名稱共五種輸入。這個模組只分類入口候選，無法獨立編譯程式。

## 尚未跑通的整體流程

目標是由翻譯後的 rustc TypeScript 模組讀取 `hello.rs`，經解析、巨集處理、中間表示及程式碼生成輸出 LLVM IR，再交給現成工具產生並執行機器碼。尚未整合這條路徑。首階段暫緩完整型別與借用檢查。
