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
| 部分解決 | `#[derive(Debug)]` 需要巨集展開 | 以數字列舉表示變體。辨識少數 derive 並保留為註解，未產生對應 trait 實作。 |
| 未解決 | 此函式需要呼叫端提供函式名、所在層級及屬性 | 測試直接傳參數。尚需接上翻譯後的 rustc 解析器，從輸入程式取得資訊。 |

### 重現與驗證

在專案根目錄執行以下指令。

```sh
bun run rc2ts compiler/rustc_ast/src/entry.rs
bun -e 'import { entry_point_type, EntryPointType } from "./output/rustc_ast/src/entry.ts"; console.log(entry_point_type(false, true, "main") === EntryPointType.MainNamed)'
bun test
```

實測印出 `true`。自動測試涵蓋頂層 main、非頂層 main、rustc_main 屬性、其他名稱與無名稱共五種輸入。這個模組只分類入口候選，無法獨立編譯程式。

## 尚未跑通的整體流程

目標是由翻譯後的 rustc TypeScript 模組讀取 `hello.rs`，經解析、巨集處理、中間表示及程式碼生成輸出 LLVM IR，再交給現成工具產生並執行機器碼。尚未整合這條路徑。首階段暫緩完整型別與借用檢查。

## 2026-12-16 · 初版 60% 相似度檢查（歷史紀錄）

單檔翻譯 `compiler/` 內的來源及批次翻譯都在寫入前執行 [相似度檢查](src/similarity.ts)。去除註解與空白後，以 1 減去 Levenshtein 編輯距離除以兩者較長的字元數。低於 60% 時停止，保留該檔既有輸出，批次不繼續清理。

| 來源 | 相似度 | 狀態 |
|---|---:|---|
| `compiler/rustc_ast/src/entry.rs` | 62.25% | 通過 |
| `compiler/rustc_ast/src/util/case.rs` | 34.67% | 暫停，未寫入 |

`rustc_parse/src/parser/item.rs` 使用 `Case::Sensitive`。這個列舉只有兩個成員，略過 derive 屬性、替換 pub、增加字串值的差異佔比很高。尚未變更列舉翻譯規則或放寬門檻。

此停點已在下輪解除。

## 2026-12-16 · 排除屬性與 Native AOT

- 已解決：計分時略過 Rust 的 `#[...]` 與 `#![...]`，支援巢狀括號及字串內的中括號。無資料列舉使用數字成員，保留 derive 註解。用具名成員比較，避免對值為 0 的變體做真假判斷。
- 單檔重跑結果為 [case.rs](compiler/rustc_ast/src/util/case.rs) 86.84%、[entry.rs](compiler/rustc_ast/src/entry.rs) 68.19%。批次掃描 2,277 個檔案，成功 2 個，其他 2,275 個仍有未支援語法。
- 使用 Termux Bun 1.4.6-canary.1+eaeb8564c 執行下列測試。兩個產物一起編譯後印出 `entry + case OK`。`causes=0`、`accesses.byName=0`、`calls.unknown=0`、`calls.guarded=0`、`calls.proven=1`。數據只適用於這個測試入口。

```sh
bun compile --no-script --explain=json tests/aot.ts --outfile ./aot-check
./aot-check
```

## 2026-12-16 · rustc_lexer 片段預檢暫停

[lib.rs](compiler/rustc_lexer/src/lib.rs#L330) 尚無整檔分數。以下只比較正在實作的連續函式，沒有輸出部分模組。

| 範圍 | 相似度 | 狀態 |
|---|---:|---|
| 第 330 至 371 行附近的兩個空白判斷函式 | 60.34% | [片段測試](tests/lexer.test.ts) 通過。Unicode 字元的 matches! 選項轉為嚴格比較。獨立 AOT 測試 causes=0、calls.proven=2。 |
| 再加入 is_id_start 和 is_id_continue | 55.42% | 暫停。直接把 unicode_ident 呼叫展開為 Unicode 屬性正規表示式使差異過大，此規則未啟用。 |

下一個候選方案是保留 `unicode_ident.is_xid_start(c)` 和 `unicode_ident.is_xid_continue(c)`，在共用相容層提供實作。需另核對 Bun 與上游 Unicode 18 的版本差異，並重測相似度與 AOT。

## 2026-12-16 · Unicode 呼叫已保留，is_ident 片段暫停

- 已解決：保留 `unicode_ident.is_xid_start(c)` 與 `unicode_ident.is_xid_continue(c)`，依輸出位置匯入 [src/compat.ts](src/compat.ts)。使用 Bun 內建的 Unicode 屬性正規表示式，底線仍由上游的 is_id_start 判斷。兩套 Bun 的 process.versions.unicode 都回報 18.0，與上游目標版本相符。未做全字元比對。
- 空白字元的 matches! 選項使用陣列 includes。前四個函式連同實際目的地的 import 相似度為 61.87%。Termux Bun Native AOT 片段測試的 causes、byName、unknown、guarded 均為 0，proven 為 3。[測試](tests/lexer.test.ts) 包含中文、補充平面字母、底線、數字與組合附加符號。
- 暫停：第五個函式 is_ident 的候選方案使用 Symbol.iterator、next().value 和 every，該輪也嘗試用字串 includes 判斷空白。五函式片段相似度 54.28%，未啟用這兩項改寫。後續可保留已通過的空白判斷，單獨評估 chars、next 和 all 的相容形式。
- 這些數字僅代表片段，未產生整份 rustc_lexer/src/lib.ts。

## 2026-12-16 · 保留字元迭代器呼叫，TokenKind 預檢暫停

- 已解決：[is_ident](compiler/rustc_lexer/src/lib.rs#L389) 使用 `str(string).chars()`、`chars.next()` 和 `chars.all(is_id_continue)`。前五個函式連同相容層 import 的相似度為 62.34%。[測試](tests/lexer.test.ts) 驗證多語言識別字、空字串、短路後的迭代位置與耗盡狀態。
- [相容層](src/compat.ts) 最初直接呼叫字串迭代器 next，Termux Bun 的 Native AOT 回報 builtin-property。改用 codePointAt 和 String.fromCodePoint，依 Unicode 碼點移動一或兩個 UTF-16 單位。相同五函式測試入口的 causes、accesses.byName 和 calls.unknown 各由 1 降為 0，calls.guarded 為 0，calls.proven 由 8 增至 11。
- 暫停：[TokenKind](compiler/rustc_lexer/src/lib.rs#L55) 共 43 個變體，5 個帶欄位。將全部變體預排為帶字串 tag 的物件聯合型別，僅計列舉宣告的相似度為 57.19%。未套用此規則，也未寫入部分 lexer。候選方向是讓無欄位成員保留數字列舉，只為帶欄位的變體建立資料型別，並驗證判別與取值操作。

## 2026-12-16 · Token 表示法的 Native AOT 實驗

[測試程式](tests/token-aot.ts) 以獨立程式比較四種方案，沒有修改翻譯器或寫入 output。在本機 PRoot 專案目錄可執行以下指令。

```sh
AOT_BUN=/data/data/com.termux/files/usr/bin/bun CPU=4 bun tests/token-aot.ts
```

CPU 可省略。AOT_BUN 預設為執行測試的 Bun。此輪使用 Android ARM64 Bun 1.4.6-canary.1+eaeb8564c 與 `compile --no-script --explain=json`。每組預熱 20 批，再測 100 批，每批 10,000 個 Token。八輪輪換執行順序，表中為每個 Token 耗時中位數，單位 ns。

| 表示法 | causes | tested | 建立含陣列 | 走訪陣列 | 逐個建立並消費 |
|---|---:|---:|---:|---:|---:|
| A 巢狀字串標籤 | 1 | 1 | 25.57 | 10.83 | 32.72 |
| B 巢狀數字標籤 | 1 | 1 | 24.76 | 6.24 | 25.38 |
| C 數字與資料物件混合 | 0 | 0 | 17.51 | 5.88 | 17.33 |
| D 固定欄位平鋪 | 0 | 0 | 15.61 | 5.49 | 17.07 |

四組都保留 Token.len，byName、unknown 和 guarded 都為 0，proven calls 都為 7。A、B 在讀取 Literal 的 suffix 時各出現一次 unknown-object。C、D 在此測試無慢路徑報告。四組的陣列和逐個處理結果都符合獨立計算的校驗值 64,700,000。

測資為手列的 Hello World Token 加上三個額外樣本，僅模擬 terminated 和 suffix。未量測原始碼解析、完整 43 種變體、記憶體或翻譯相似度。C 的逐個處理範圍為 16.96–18.98 ns，D 為 16.59–18.02 ns，兩者重疊。優先考慮保留 kind 與 len 的 C，完整資料欄位加入後再複測。

## 2026-12-16 · TokenKind 採用 C 方案

- 已通過片段門檻。用 [TokenKind 宣告](compiler/rustc_lexer/src/lib.rs#L55) 與生成的 TS 比對，排除註解、空白與 Rust 屬性，包含型別 import、數字標籤表和型別別名。相似度從字串物件聯合的 57.19% 提升為 **66.63%**。共用的 [compat.ts](src/compat.ts) 和其他模組宣告不計入片段。
- 38 個無欄位變體使用數字，5 個帶欄位的變體使用帶數字 tag 的物件。Tag 和 Variant 只在 TS 型別層運作。保留上游順序，未指定判別值的標籤從 0 開始。[自動測試](tests/lexer.test.ts) 驗證編號及欄位。尚不處理 tuple 變體、明確指定判別值或名為 tag 的資料欄位。
- 使用暫時的 DocStyle 和 LiteralKind 定義做 TypeScript 嚴格檢查。確認判別後能存取欄位，且缺少必要資料、錯誤標籤或超界編號都被拒絕。這不是完整 lexer 的編譯測試。
- 待改善。Termux Bun Native AOT 使用全部 43 個標籤的宣告，抽測 Ident、Plus、BlockComment、Literal。直接傳值與陣列讀取都執行成功，兩個入口均為 causes=1、byName=1、unknown calls=0、guarded calls=0。unknown-object 來源分別顯示 Plus 和 Ident，uses 指向 Literal 分支。先前簡化的數字 enum 基準與這次的標籤表和讀取方式不同，不能直接套用其零慢路徑結論。

## 2026-12-16 · 用 aot-why 1153 追查 TokenKind

已找出測試中的觸發條件。Termux Bun 1.4.6 產生的 IR 無法由這版 aot-why 讀取，改用同樣出現問題的 Bun 1.5.0-canary.1+6db105083（WebKit PR 1153）重建 IR。

```sh
AOT_BUN=../bun-threads-50409/build/release/bun AOT_WHY=../bun-aot-why-1153/aot-why bun tests/token-why.ts
```

[重現程式](tests/token-why.ts) 從上游翻譯完整 TokenKind 宣告，使用簡化的 DocStyle 和 LiteralKind。三種寫法的陣列測試均回傳 155。first-escapes 無使用者物件逃逸，changes 無記錄。why-gone 顯示 score 的輸入含基本值和兩個已知 layout，when 確認兩個物件經陣列傳入同一參數。origins 將第二個分支的 tag 與 suffix_start 讀取歸到 Ident 等來源。直接呼叫版則指向 Plus。

把輸入換成數字常值、交換分支或省略 suffix_start 讀取後，仍有一項原因。只讀一次 k.tag，改以區域變數或 switch 判別，兩版 Bun 的直接呼叫與陣列測試均從 causes=1、byName=1 降至 0。建議未來翻譯 match 時，先區分數字與物件，物件分支採 switch (k.tag)。這是局部實驗結果，尚未實作通用 match 翻譯。

## 2026-12-16 · 混合列舉 match 首版

已在翻譯器實作同檔先宣告的混合列舉參數、具名變體、欄位綁定、`..` 及最後的 `_` 分支。暫不支援守衛或任意巢狀模式。測試入口使用上游 TokenKind 和手寫的 Rust score 函式，交由翻譯器一併產生 TS。數字與物件均用 switch 時仍有一項原因。數字直接比較並提早回傳，物件只讀一次 tag 後，兩套 Bun 的 translated 測試均為 155，causes、byName、unknown 和 guarded 都是 0。TokenKind 宣告仍為 66.63%。

## 2026-12-16 · Base 指定數值通過，LiteralKind 片段暫停

提交 2540f43 後新增無資料列舉的非負十進位安全整數支援，PartialOrd、Ord 保留為 derive 註解，不產生比較實作。上游 Base 的 Binary、Octal、Decimal、Hexadecimal 分別為 2、8、10、16。宣告片段相似度為 Base 91.53%、DocStyle 84.38%、FrontmatterAllowed 86.49%。

[LiteralKind](compiler/rustc_lexer/src/lib.rs#L210) 的 10 個變體都帶欄位。沿用 C 方案並預計匯入 u8 時，宣告片段相似度為 53.56%。這是包含完整預計型別 import 的記憶體預檢，並未新增 u8 或寫入部分 lexer。下一個候選是讓全帶資料的列舉共用一份欄位映射，消除重複的 Tag 宣告，維持數字 tag 與欄位的對應關係，再重測相似度及 Native AOT。

### LiteralKind 候選方案（尚未套用）

比較同一份 LiteralKind 宣告，包含各自需要的型別 import。共用相容層實作及測試入口未計入。以 Bun 1.5.0-canary.1+6db105083 Native AOT 依序讀取 10 種樣本的欄位，全部回傳校驗值 55。TypeScript 5.9.2 嚴格檢查通過。這輪未量測速度。

| 方案 | 相似度 | causes | 取捨 |
|---|---:|---:|---|
| 現行逐項 Tag | 53.56% | 0 | 重複宣告 |
| 數字常數表加 Tagged | 56.86% | 0 | 值與型別可同名，編號佔空間 |
| A 數字 enum 加 Tagged | 60.25% | 0 | 推薦，保留 LiteralKind.Str 和數字 tag，帶欄位的型別改名 LiteralKindValue |
| B 字串標籤加 Named 映射 | 77.72% | 0 | 型別名不變，執行期使用字串 |
| C 直接字串標籤聯合 | 63.68% | 0 | 不需要額外的映射型別 |
| D 變體名作為物件鍵 | 73.46% | 0 | 使用 in 判別，多一層物件 |
| E 字串與資料組成 tuple | 69.47% | 1 | lost-track，物件與字串混合 |

各組 byName、tested、unknown calls、guarded calls 均為 0。A 的片段分數只略高於門檻，整合時須把其他引用位置的改名也納入整檔檢查。

## 2026-12-16 · 已採用 LiteralKind A 方案

全部變體帶欄位時用數字 enum 與 Tagged 欄位映射。型別位置改用 LiteralKindValue，標籤保留 LiteralKind.Str。同檔預先辨識列舉以處理前向引用，混合列舉仍用 C 方案。單獨 LiteralKind 60.25%、TokenKind 66.63%，四段上游宣告 TokenKind、DocStyle、LiteralKind、Base 一起測為 67.86%。尚未計算完整 Lexer。

兩版 Android ARM64 Bun 都通過十個變體及 TokenKind.Literal 包含 LiteralKind.Str 的測試。校驗值 55，causes、byName、unknown、guarded 均為 0。A 與 B 的前一輪逐個建立並處理隨機輸入中位數分別是 18.53 與 21.78 ns，僅代表該微基準。

## 2026-12-16 · GuardedStr 預檢暫停

[GuardedStr](compiler/rustc_lexer/src/lib.rs#L240) 有三個公開欄位。單獨翻譯成 interface 並匯入 u32、bool 得到 45.69%。尚未套用任何 struct 規則。下列候選均使用相同的 JS 物件，例如 `{ n_hashes: 2, terminated: true, token_len: 7 }`。Bun 1.5.0 Native AOT 以兩筆資料讀取三個欄位，校驗值均為 14、causes 均為 0。

| 方案 | 相似度 | 限制 |
|---|---:|---|
| A 共用同檔既有 import，保留 u32 和 bool | 67.05%（TokenKind 至 GuardedStr 連續片段，含一次 import） | 推薦。僅宣告本身 72.60%，獨立含 import 仍為 45.69% |
| B interface 直接用 number 和 boolean | 62.03% | 單段可過，兩個 Rust 型別名消失 |
| C type 搭配就地 u32 別名及 boolean | 61.18% | 保留 u32，需管理重複宣告 |
| D interface 就地宣告兩個型別別名 | 50.98% | 未通過 |

A 的連續片段比較只含 TokenKind、DocStyle、LiteralKind 和 GuardedStr。AOT 測試另提供上游 Base 定義以解決 LiteralKind 的依賴。完整檔案仍須通過 60%。

## 2026-12-16 · 已採用 GuardedStr A 方案

公開具名欄位的 struct 轉為 interface。型別由檔案共用的 import 提供，不會為每個宣告額外插入一次 import。相似度仍計入實際輸出中的 import，單檔門檻維持 60%。另支援緊接在結構後、只含同名欄位簡寫的 fn new 建構函式，保留 Token.new(kind, len) 呼叫方式。

| 上游連續宣告範圍 | 相似度 |
|---|---:|
| TokenKind 至 GuardedStr | 67.05% |
| TokenKind 至 RawStrError | 65.49% |
| TokenKind 至 Base | 66.38% |
| Token 至 Base（含 impl Token） | 66.40% |

[Lexer 測試](tests/lexer.test.ts) 驗證單一 import、GuardedStr 欄位、RawStrErrorValue 及兩種 Token 建構方式。兩版 Android ARM64 Bun 以 Token 至 Base 的產物驗證 GuardedStr、RawStrError、Token.new 及巢狀 Literal，均印出 OK 19，causes、byName、unknown、guarded 均為 0。全樹 2,277 份檔案預檢仍只有 entry.rs 與 case.rs 可完整輸出。尚未輸出部分 Lexer。

## 2026-12-16 · tokenize 及 Cursor 預檢

已提交 e135b41，包含 GuardedStr、Token 和共用 import。後續新增的 tokenize 至 FrontmatterAllowed 連續片段為 64.47%。保留 std.iter.from_fn 呼叫，FromFn.next() 回傳值或 null，另外提供 JS for-of 轉接。以替身代替 advance_token，驗證按需取值與過濾 Eof。Bun 1.5.0 Native AOT 直接 next 和 for-of 均為 causes=0。尚未從原始碼切出真實 Token。

下一步遇到 Cursor 的生命週期、可變狀態和除錯條件編譯。以下是從 tokenize 至 bump 方法結尾的同一連續片段預檢，含共用 import、方法呼叫的調整與未完成 impl 的前半段。未計入測試替身和共用相容層，並非整檔成績。各候選尚未寫入翻譯器。

| 方案 | 片段相似度 | causes | 調整 |
|---|---:|---:|---|
| A 一般 class，release | 50.10% | 0 | cursor.bump()，prev() 回傳 EOF_CHAR |
| B interface 與 class 合併，debug | 58.72% | 0 | cursor.bump()，prev 欄位須改名，與同名方法區分 |
| C interface 與函式物件，debug | 59.60% | 0 | Cursor.new(input, mode)，Cursor.bump(cursor) |
| D interface 與 namespace，debug | 60.89% | 0 | Cursor.create(input, mode)，Cursor.bump(cursor)，保留 self 與 prev 名稱 |

B、C、D 均用字元迭代器維護剩餘 UTF-8 長度，A 使用 Buffer.byteLength 重新量測。Bun 1.5.0 ARM64 驗證輸入含 ASCII、中文、補充平面和 NUL，檢查向前查看不消耗字元、位置重設、位元組長度與 EOF。未測執行速度，advance_token 僅有未呼叫的替身。推薦 D，後續需辨識接收者型別，且須另行處理 release 的 cfg 行為。

### Cursor 保留 class 的候選方案（未套用）

同一段 tokenize 到 Cursor.bump，計入目的地的相對 import。以下三個 debug 版本都使用 interface 與 class 宣告合併、private constructor、Cursor.new()、_prev 和 Chars.next_or(EOF_CHAR)，呼叫端保留 cursor.first()。預檢未包含 advance_token 替身或共用相容層。

| 候選 | 相似度 | 取捨 |
|---|---:|---|
| B1 區域 self，普通 import | 60.71% | const self = this，直接呼叫 self.chars.is_empty()，依賴 Bun 移除只作型別的 import |
| B2 this，普通 import | 60.56% | 方法明列 TS 的 this: this 參數，不需 self 別名 |
| B3 區域 self，明列 type import | 60.37% | 使用 str(self.chars.as_str()).is_empty()，可能多做字串切片與包裝 |

三組均通過 TS 5.9.2 strict 與 Bun 1.5 Native AOT，causes=0。B1 另驗證 Bun 1.4.6 Native AOT。檢查 UTF-8 位置、NUL、EOF、前瞻和 prev 狀態，未測速度。B1、B2 不適用要求顯式 type import 的 verbatimModuleSyntax 設定。以上是片段實驗，未修改翻譯規則。

### 採用 B3，已解決 Cursor 到 bump 的翻譯

Bun check 預設要求純型別明列 type，B1 和 B2 各有 5 個 TS1484。採用 B3，保留 Cursor.new、實例方法、區域 self 和 debug_assertions 的 prev 行為。實際產生的共用 import 順序與預檢略有差異。從 tokenize 到 bump，以原始片段對照含 class 閉合括號的輸出為 60.34%。只為解析補齊 impl，未加入正式的 advance_token 替身。

Bun 1.5.0 ARM64 的 check --aot 和 compile --explain=json 均為 causes=0。原生測試程式驗證 UTF-8 位置、前瞻和 EOF，未執行 tokenize。strict 檢查額外載入本機已有的 @types/bun 1.4.4，專案尚未配置這項開發依賴。尚未支援 release cfg 或一般化的生命週期與 impl。

### 9817c7a 後續預檢，尚未套用

從 tokenize 延伸到 bump_bytes、eat_while、eat_until。以 str(...).slice(n) 和三元運算翻譯時，累計相似度依序為 60.00%、59.92%、59.05%，已停在門檻前。預檢替代寫法以 str(text, byteOffset) 表示 UTF-8 起點，並保留 match(memchr.memchr(...), { Some, None })，三段依序為 60.14%、60.06%、60.18%。

暫存樣本用 Bun 1.5.0 ARM64 驗證跳過中文、搜尋分隔符和找不到時到達 EOF。Buffer.from 配合 Buffer.indexOf 的版本 causes=2。以 String.indexOf 搜尋 ASCII 分隔符配合 Buffer.byteLength 和字元迭代的版本 causes=0，限目前上游呼叫使用的換行與雙引號等 ASCII 值，未量測速度。尚未翻譯 advance_token。

### 方案 B 的 UTF-8 與 Native AOT 預檢

README 將 UTF-8 與 emoji 列為極高優先級，排除限 ASCII 的 C。Bun 1.5.0-canary.1+6db105083 的 `compile --no-script --explain=json` 在原 B 的兩處 `Buffer.from` 回報 `why=builtin-result`。一處用於切片的長度、索引與 subarray，另一處來自 as_bytes 後的 indexOf。

保留 B 的輸出和 as_bytes。以 Chars 逐一消耗 Unicode 純量值，對照剩餘 UTF-8 長度，越界或落在字元內部就拋出 RangeError。搜尋仍使用 Buffer，改為直接指定內建方法。以下是同一份暫存測試程式的原生編譯結果，含測試本身。累計片段相似度均為 60.18%。

| 搜尋與切片方式 | causes | unknown calls |
|---|---:|---:|
| 原 B，data.indexOf(byte) 與 Buffer 切片 | 2 | 5 |
| Buffer.prototype.indexOf.call(data, byte) 與 Chars 切片 | 0 | 0 |
| Uint8Array.prototype.indexOf.call(data, byte) 與 Chars 切片 | 0 | 0 |

推薦保留 Buffer 的版本。搜尋可命中 UTF-8 續接位元組，只有轉為字串切片時才檢查邊界。三者均通過 strict（另載入 @types/bun）、一般 Bun 和 ARM64 原生執行。以「中👩🏽‍💻🙂」、NUL、é 和驚嘆號組成的字串核對全部 256 種搜尋值及位移 0 到 27，含結尾與越界。逐字元走訪可能有額外成本，未測吞吐量。僅完成預檢，尚未套用至翻譯器。

### 已採用最佳化 B

翻譯器已支援上游 bump_bytes、eat_while、eat_until 所需的字串尾段、FnMut、while 和 Some/None 分支。保留 match 與 memchr.memchr，以 Buffer.prototype.indexOf.call 搜尋。從 tokenize 開始的累計片段實測為 60.14%、60.06%、60.19%。25 項 Bun 測試通過。以實際輸出加測試替身執行 ARM64 Native AOT，causes=0、unknown calls=0，通過 256 種搜尋值與複合 emoji 邊界檢查。未呼叫 advance_token。

### 3b6890b 後續預檢，advance_token 尚未套用

上游 use TokenKind::* 使單字元分支只需寫 `';' => Semi`。TS 展開 26 個限定名稱會拉低相似度。以下為暫存手寫候選，包含 advance_token 完整分支結構，未加入正式翻譯器。累計從 tokenize 到 advance_token，計入共用相容層 import 和 class 結尾。另列新增方法連同 class 結尾的比較。Token 等同檔宣告另外由上游片段翻譯，測試用的跨檔 import、尚未翻譯的方法替身和測試碼不計入相似度。

| 單字元分支方案 | 累計 | 新增部分 | AOT causes |
|---|---:|---:|---:|
| A 完整 switch，case ';' 回傳 TokenKind.Semi | 59.12% | 58.31% | 0 |
| B 逐一 if，回傳 TokenKind.Semi | 58.47% | 57.21% | 0 |
| C 區域對照表 punctuation[c] | 61.28% | 62.12% | 1 |
| D switch 前宣告 const K = TokenKind，回傳 K.Semi | 61.05% | 61.70% | 0 |

推薦 D。別名只作用於單字元分支，避免表格的動態屬性查找。Bun 1.5.0 ARM64 strict 額外載入本機 @types/bun，四個候選均通過。原生執行同一份測試，驗證 tokenize 的 26 種標點及長度、EOF 過濾與 ## 守衛優先順序。未翻譯的輔助方法會直接拋錯，尚未驗證識別字、字串、註解或 emoji 錯誤復原。AOT 數據只代表目前樣本。

### 已採用 D，翻譯 advance_token 分支

實際輸出從 tokenize 到 advance_token 為 61.02%，新增方法含 class 結尾為 61.65%。按來源順序處理守衛，將連續無守衛的字元與單元變體分支合併成 switch，透過區域 K 保留短名稱。支援此段所需的 let Some else、雙字元前瞻、閉包和帶資料的變體。仍依賴 rustc_lexer 的萬用匯入與部分模式形狀。

27 項測試通過。直接組合上游 Token 到 Base 的定義和翻譯後的游標，測試標點、斜線、兩種 GuardedStrPrefix、空白與 EOF。另改動測試輸入的 Rust 分支並加入 🙂 常值，驗證輸出跟隨來源且長度為 4 bytes。Bun 1.5.0 ARM64 對實際產物加未完成方法替身測試 26 種標點、EOF 與 ##，通過 strict（外部 @types/bun）及 Native AOT，causes=0、unknown calls=0。完整 lexer 仍依賴 frontmatter、識別字、字串、註解等方法。
