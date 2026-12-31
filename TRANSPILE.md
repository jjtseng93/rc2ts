# rustc 翻譯問題紀錄

各節的相似度、AOT 數字和停點反映當次實驗。現行規則依[實作策略與品質門檻](ROADMAP.md#品質門檻)區分忠實翻譯、手寫相容層、主機端工具與直接編譯的 Rust 來源。候選比較方式見[開發指南](DEVELOPMENT.md#翻譯遇到阻礙時)。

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

## 初期尚未跑通的整體流程（歷史紀錄）

此項已於 [Phase 0](ROADMAP.md#phase-0) 完成。以下保留當時的狀態。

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

### cc8473f 後續，hello.rs 詞法分析已跑通

由 rustc_lexer/src/lib.rs 讀取 Token 到 Base、tokenize 到 advance_token，再接上 whitespace、ident_or_unknown_prefix、invalid_ident、double_quoted_string、eat_literal_suffix、eat_identifier、is_emoji。後七項與前段游標合併的非連續片段相似度約 61.47%，未計入另譯的 Token 到 Base。這次優先驗證 Hello World 實際使用的分支，尚未翻譯 frontmatter、註解、數字等其他路徑。is_emoji 使用 Bun 的 Unicode Emoji 屬性並排除 ASCII，Unicode 資料版本可能和上游不同。

執行 `bun test tests/lexer.test.ts`。測試從上游原始碼產生 TS，直接執行翻譯後的 tokenize，未使用手寫 lexer 或預先切好的 token 作輸入。核對 examples/hello.rs 的 17 個 token、每個原始文字片段、UTF-8 長度與 EOF，總長 45 bytes。另驗證中文、複合 emoji、跳脫引號、未閉合字串及無效識別字。全專案 28 項測試通過。ARM64 Native AOT 暫存測試使用未完成方法的拋錯替身，執行相同範例核對數量和總長，causes=0、unknown calls=0。尚未產生完整 lib.ts、AST 或 LLVM IR。

### rustc_parse 跨模組匯入預檢，待選擇

目標為 rustc_parse/src/lexer/mod.rs 的 Lexer 到 mk_sp，連同原始檔內相關的六組 use（rustc_ast::token、rustc_errors、rustc_lexer、rustc_session::parse、rustc_span、crate::lexer::diagnostics）。各組保留整組名稱。預檢以 interface、class、private constructor 和 self 別名翻譯，另計入相容層匯入。比較的是選取的片段，未計入依賴檔或設定檔。

| 匯入方式 | 相似度 | Native AOT causes |
|---|---:|---:|
| A 相對路徑 ../../../rustc_lexer/src/lib | 56.28% | 0 |
| B tsconfig.json 的 paths 對應 rustc_lexer | 60.17% | 0 |
| C 同層 ./deps 集中匯出 | 58.97% | 0 |

推薦 B，保留 output 對稱目錄。三組以暫存的模組替身通過 Bun 1.5.0 strict、原生編譯與 mk_sp 呼叫，僅證明路徑解析和測試程式可執行。實際模組尚未翻譯，匯出方式與型別仍可能改變相似度。未修改正式設定或套用匯入規則。

### Rust 匯入與目的地路徑

參照上游 rustc_parse 的 parse_use_tree、rustc_expand 的 default_submod_path、rustc_resolve 的 build_reduced_graph_for_use_tree 與 resolve_imports。由 src/use.ts 解析群組與路徑，src/modules.ts 從 crate 入口依照 mod 建立檔案模組關係。單檔與批次模式都可注入來源和輸出根目錄。路徑別名由實際依賴產生。原本的 rustc_span::Symbol、sym 相容宣告仍在，使用範圍限於真實依賴尚未可用時。

| 原缺口 | 已驗證 | 限制 |
|---|---|---|
| use foo::* | 模組與無資料列舉、顯式名稱優先 | 帶資料變體建構子、巨集和 trait 仍不完整 |
| pub use | 私有檔案模組重匯出公開項目、as 改名、type 匯入 | 不涵蓋每種命名空間和可見性組合 |
| use ::foo::Bar | 現代 edition 的本機路徑依賴、套件改名 | 未實作完整 extern prelude 或 Cargo workspace 解析 |
| use foo::Bar as _ | 驗證路徑，不產生名為 _ 的變數 | 未接上匿名 trait 的方法查找 |
| #[path] mod | 以宣告位置選擇檔案，依模組父子關係處理 super | 行內 mod、cfg_attr 和部分巨集已補上，見下節 |
| 循環、可見性、衝突 | 函式互相匯入、拒絕循環 mod、跨 crate 私有項目、重複綁定和被使用的歧義名稱 | 尚未實作 rustc 完整的反覆名稱解析，亦未處理所有初始化次序 |

執行 bun test tests/modules.test.ts。重匯出測試首次僅 54.55%，查明因為 use 中的模組前綴造成多餘的命名空間匯入。改用項目內的實際引用後，同一測試通過原來 60% 門檻。兩個獨立的原生測試專案分別執行跨 crate 重匯出與循環函式匯入，Bun 1.5.0 ARM64 strict 及 compile --no-script --explain=json 通過，兩者 causes=0。完整 compiler 樹仍僅有兩份成功的整檔輸出，測試中的合成模組不計入該數字。

### compiler 全樹匯入稽核

`bun src/import-audit.ts --json` 在 Linux ARM64、預設 feature 下掃描 2,277 個 Rust 檔。辨識出 18,249 條 use、84 條 extern crate 和 1,777 條 mod（含 128 個行內模組）。這些指令的語法掃描沒有報錯。21 處巨集模板只做結構檢查，另有 63 處形似 mod 的巨集參數。語法掃描包含未啟用分支。入口涵蓋函式庫、僅有執行檔的套件及建置腳本。建置腳本只讀取宣告，使用獨立的 build-dependencies。

| 名稱解析的輸入 | 找到樹內宣告 | 外部路徑 | 找不到宣告 |
|---|---:|---:|---:|
| 只讀 compiler | 33,903 | 5,035 | 1,923 |
| 另指定 synstructure 0.14.0 的 src/macros.rs 和 proc-macro feature | 34,555 | 5,035 | 1,271 |

模組圖有 2,060 個獨立來源檔及 2,135 個模組作用域。另 217 個檔案涵蓋測試、範例、條件分支、include! 的內容等。40,861 條路徑包含群組拆分、區塊內匯入、部分巨集展開及 extern crate。萬用匯入只計一條來源路徑。外部路徑可辨識套件，尚未逐一驗證外部符號。這些數字不能換算成 TS 翻譯率。

- 已用上游測試驗證 rustc_ast 的 util::case::Case、visit::Visitor、rustc_lint 的 LateLintPass、rustc_middle 的 ty::TypeFoldable，以及同名模組與函式、泛型列舉變體、auto trait。
- 已支援部分 macro_use、macro_export、巨集回呼與重複參數。外部巨集宣告可用參數注入，不會下載或執行第三方程式。仍缺完整 Cargo feature 合併、所有目標的 cfg、巨集衛生與程序巨集執行。
- 另提供 synstructure 後仍找不到 rustc_abi::FieldIdx（83 次）、VariantIdx（65 次）、rustc_middle::query::Providers（61 次）和 rustc_infer::infer::TyCtxtInferExt（53 次）等。這些名稱來自 newtype_index!、查詢巨集及 extension 屬性。未將巨集輸入中看似宣告的文字當成已驗證的匯出。
- 部分區塊 use 已能產生 TS。初版稽核能沿外層區塊追蹤別名。TS 對非連續 use 的支援見下方更新。完整區塊作用域與 trait 方法查找仍待實作。

### 停點：行內模組的相似度

取 compiler/rustc_ast/src/lib.rs 第 18 至 25 行的六個子模組作比較。原始開頭為 `pub mod util { pub mod case; pub mod classify; … }`。下表只節錄第一個子模組的寫法。TS 用 $case 避免 JS 保留字衝突。

| 方案 | 寫法節錄 | 片段相似度 | Native AOT causes |
|---|---|---:|---:|
| A 命名空間 | `import * as $use0 from "./util/case"; export namespace util { export import $case = $use0; }` | 19.53% | 0 |
| B 物件 | `import * as $case from "./util/case"; export const util = { $case } as const;` | 22.34% | 0 |
| C 另外產生索引檔 | `export * as util from "./util/index";` 搭配 `export * as $case from "./case";` | 主檔 15.96%，合併索引 30.32% | 0 |

三組測試用實際 case.ts 和另外五個模組的簡化替身，以同一份測試讀取全部六個匯出。Bun Native AOT --no-script --explain=json 都能編譯及執行，未知呼叫皆為零。B 的物件無法直接作為型別命名空間。C 增加非對稱檔案。優先保留 A 作為片段實驗，等整檔可翻譯時依原門檻重新評估。三組均未寫進 output。另一次含兩個區塊別名和 enum 的合成測試有兩個只執行一次的 computed-name，位置是兩個 enum 成員。

### 自動產生 Rust 路徑對照

已將完整項目路徑接到跨 crate 匯入。以 rustc_parse/src/parser/ty.rs 的 `use rustc_ast::util::case::Case;` 為例，對應的 `import { Case } from "rustc_ast::util::case::Case";` 單行相似度為 65.22%。這個分數只涵蓋一行 use，前述行內模組宣告的停點仍保留。

路徑對照由翻譯器寫入 output/tsconfig.json。Bun 不能靠單一萬用路徑把任意層數的 :: 全換成 /，因此逐項登記來源模組和實際輸出。預設完整重建會清理已失效的對照。標準位置的單檔翻譯只更新該檔及引用到的路徑。測試涵蓋自訂 crate 入口、改名依賴、mod.rs、行內模組、#[path]、pub use、項目改名和保留手寫設定。

本次實際重建產生 2 個 TS 檔和 5 條 paths，原有 TS 內容不變。另在暫存鏡像使用產生的設定匯入 Case、EntryPointType、entry_point_type，驗證兩種路徑取得同一個 Case 物件及 main 的入口判定。Bun 1.5.0 ARM64 strict、一般執行、Native AOT --no-script --explain=json 皆通過，causes=0，unknown calls=0。

### 跨 crate 巨集與區塊作用域更新

在翻譯支援的函式區塊內，先收集該層的 use，再依序產生敘述。已測試先引用後匯入、兩個 use 之間插入其他敘述，以及子區塊透過外層別名匯入。稽核會區分不同函式裡的同名行內模組，並讓 super 指向所屬模組。函式內宣告 mod 尚未接入 TS 輸出。

已支援部分跨 crate 的 macro_rules 展開，包括從私有模組匯出的巨集、依賴改名、$crate 指向定義端、複合型別與表達式參數。已用上游的 DefIdMap、NodeMap、OutputType、AstFragmentKind、MutVisitor、Thir、ACCEPTED_LANG_FEATURES 驗證。程序巨集部分會追蹤轉呼叫、syn 解析的名稱與可見性，以及 quote! 送出的宣告。僅有相符證據時標為 inferred。這仍無法驗證巨集執行結果，生成 TS 時會拒絕這些匯入。

| 稽核方式 | 樹內宣告 | 推斷 | 未解析 | 外部 | 總路徑 |
|---|---:|---:|---:|---:|---:|
| 只用 compiler | 34,669 | 878 | 921 | 5,035 | 41,503 |
| 加入 synstructure 0.14.0 與 bitflags 2.13.2 | 35,431 | 878 | 189 | 5,035 | 41,533 |

預設比上次多掃出 642 條路徑，包括展開 lint 巨集後的區塊匯入。額外提供兩個套件的巨集來源後又增加 30 條。878 條推斷中，595 條來自 newtype_index，283 條來自 extension。另有 rustc_middle::query::Providers 等待處理。兩次掃描都沒有模組或解析例外。以下指令使用環境變數指向兩個套件的 src 目錄。

```sh
bun src/import-audit.ts --json \
  --macro-source=synstructure:proc-macro="$SYNSTRUCTURE_SRC/macros.rs" \
  --macro-source=bitflags="$BITFLAGS_SRC/lib.rs" \
  --macro-source=bitflags="$BITFLAGS_SRC/public.rs" > imports.json
```

### Bun 內建巨集與原生編譯

用同一組 Case 成員值測試本機 Bun 1.5.0 ARM64。一般執行支援 `import { getCases } from "./macro" with { type: "macro" }`，直接 `bun compile --no-script --explain=json` 呼叫 getCases() 會回報 TS100053，Macros are disabled。先以 bun build --target=bun 展開再原生編譯可以輸出 0 1。直接使用 TS 常數物件或既有的 Case enum 也輸出 0 1，三者 causes=0、unknown calls=0。這個測試只涵蓋成員值讀取，沒有比較吞吐量。保留純 Bun 的 Rust 解析與 TS 生成流程，輸出不依賴 Bun macro。

本輪 51 項測試與 Bun strict 通過。巢狀區塊匯入案例的原生執行通過，causes=0、unknown calls=0。重建 compiler 的兩個成功輸出與 tsconfig.json 和既有檔案一致，仍有 2,275 個檔案未完成整檔翻譯。

### 程序巨集產生的模組、查詢回呼與標準庫巨集

新增對 `pub macro`、區塊參數、`${concat(...)}`、外部 ABI 宣告，以及本地依賴要求和轉送的 feature 的解析。尚未模擬完整的 Cargo 工作區與可選依賴選擇。外部 ABI 宣告只能定位名稱，產生 TS 時仍需要實作。

`rustc_middle::query::Providers` 經過程序巨集產生的回呼才宣告。`rustc_span::symbol::kw::MacroRules` 則來自程序巨集讀取的關鍵字清單。稽核追蹤輸入、轉呼叫和輸出模板，保留生成模組的可見性。兩者都列為 `inferred`，無法據此直接產生 TS 匯入。

標準庫的 `thread_local!` 會轉呼叫 `$crate::thread::local_impl::thread_local_process_attrs!`。提供巨集來源與模組路徑後，解析器能追到 `rustc_thread_pool::tlv::TLV` 的 const 宣告。這只驗證宣告，尚未實作執行緒區域儲存。

| 稽核來源 | 樹內宣告 | 樹外宣告 | 推斷 | 未解析 | 外部待核對 | 總路徑 |
|---|---:|---:|---:|---:|---:|---:|
| 只用 compiler | 34,805 | 0 | 978 | 752 | 5,037 | 41,572 |
| 加入 library、std 巨集、synstructure 0.14.0 和 bitflags 2.13.2 | 35,568 | 19 | 978 | 0 | 5,037 | 41,602 |

兩次靜態掃描都涵蓋 2,277 份來源，沒有匯入語法錯誤。主機設定的模組圖包含 2,062 份來源，其餘 215 份列在 outside。外部巨集展開後多出 30 條路徑。預設未解析項目有 579 條以 rustc_macros 開頭、66 條以 rustc_type_ir_macros 開頭。兩種模式都仍有推斷和外部項目，因此稽核退出碼均為 1。執行方式見 README。

完整重建仍產生兩份 TS 和 tsconfig.json，與原輸出逐檔一致。其餘 2,275 份仍無法整檔翻譯。區塊別名案例通過 Bun 原生編譯與執行，--explain=json 回報 causes=0，unknown calls=0。

### 標準庫與本機套件原始碼稽核

標準庫的重新匯出可以跨 crate。例如 `std::fmt::Debug` 落在 `core/src/fmt/mod.rs`，`std::sync::Arc` 落在 `alloc/src/rcs/arc.rs`。本輪補上了 `const trait`、`impl(self) trait`、`const extern`、常數或型別位置的 `cfg_select!`、巨集呼叫前的 cfg，以及巨集參數的 item 和逗號分隔 meta。標準庫和 compiler 的套件 feature 分開處理，避免把標準庫的 rustc-dep-of-std 套到 compiler 直接依賴的 libc。

從上游 Cargo.lock 和本機快取核對到 152 組套件名稱與版本。追蹤 `tracing::instrument` 到 `tracing-attributes-0.1.31/src/lib.rs`，以及 `libc::sysconf` 到 `libc-0.2.191/src/unix/mod.rs`。自動查找巨集與另行明列三組巨集來源的完整 JSON 結果逐位元組一致。

| 稽核來源 | 樹內宣告 | 樹外宣告 | 推斷 | 未解析 | 外部待核對 | 總路徑 |
|---|---:|---:|---:|---:|---:|---:|
| 只用 compiler | 34,805 | 0 | 978 | 752 | 5,037 | 41,572 |
| 加入 library | 34,806 | 2,533 | 978 | 732 | 2,523 | 41,572 |
| 加入 library、鎖定檔和本機套件快取 | 35,568 | 3,715 | 978 | 0 | 1,341 | 41,602 |

三種模式均無匯入語法、模組或解析例外。最後一組剩下的外部路徑以 rustc_hash 306 條、thin_vec 167 條、smallvec 140 條和 gccjit 131 條最多。數字會隨本機來源、主機條件和上游版本改變。程序巨集推斷、外部依賴以及模組圖外的 215 份檔案仍須分開處理。

59 項測試和 Bun strict 通過。重建結果仍為 2 份 TS 和 tsconfig.json，與既有輸出相同。區塊匯入的原生編譯案例執行成功，causes=0、unknown calls=0。

### 後端鎖定檔、獨立快取與生成檔

上游根目錄的 Cargo.lock 不包含所有後端依賴。例如 Cranelift 使用 gimli 0.33.0，根目錄記錄 0.34.0。現在會先在各鎖定檔內解析套件版本，再以使用端的套件名稱和版本核對依賴。若多個工作區對同名同版本套件仍有多種相容選擇，會保留為外部待核對項目。對啟用 rustc_private 並明列 extern crate 的目標，會查找 compiler 依賴中唯一符合的函式庫，這只能定位原始碼，不能驗證系統已安裝對應的二進位函式庫。

補上了區塊內巨集和同名 crate 並存、#[macro_use] extern crate、可選依賴的隱含 feature、第三方套件間的巨集呼叫。用 Bun 建立獨立快取，按三份鎖定檔驗證 106 個套件版本。加入既有本機套件快取後，報告逐位元組相同。沒有執行 Cargo、rustc 或第三方建置程式。

| 稽核方式 | 樹內宣告 | 樹外宣告 | 推斷 | 未解析 | 外部待核對 | 總路徑 |
|---|---:|---:|---:|---:|---:|---:|
| 只用 compiler | 34,805 | 0 | 978 | 752 | 5,037 | 41,572 |
| 加入 library、獨立快取、三份鎖定檔 | 35,568 | 5,053 | 981 | 0 | 0 | 41,602 |

主機設定下 2,062 個檔案進入模組圖，另有 215 個檔案只做了語法掃描。第二種模式還有 598 條 newtype_index、283 條 extension、94 條 rustc_queries、3 條 symbols 和 3 條建置產生器推斷。這 3 條分別是 opcodes.rs 的 InstructionData 與 Opcode，以及 inst_builder.rs 的 InstBuilder。靜態分析會追蹤建置呼叫、檔名參數、輸出串流和宣告模板，未驗證實際生成內容。提供 OUT_DIR 時以生成檔為準。兩次稽核皆因剩餘項目回傳 1。

62 項測試與 Bun strict 通過。重建仍只有 2 份成功的 TS 和 tsconfig.json，與原輸出相同，2,275 份來源尚未整檔翻譯。區塊別名原生編譯與執行測試通過，causes=0、unknown calls=0。

### 從程序巨集模板展開匯入宣告

新增 `expanded` 狀態，把 Bun 實際展開並重新掃描的 Rust 宣告與只靠模板推斷的名稱分開。這一輪沒有將展開後的 Rust 寫回 compiler，也沒有跳過相似度檢查去產生 TS。

- `newtype_index!` 讀取委派的 syn 解析程式與 quote 模板。按輸入展開可見性、自訂常數、上限、格式及條件實作。更改模板內的建構函式名稱或預設上限會反映在結果中。
- `#[extension]` 讀取 trait 及 impl 的輸入，把方法簽名與關聯常數放進 trait，保留原 impl 的方法內容。測試涵蓋泛型、where、解構參數及 mut self。
- `rustc_queries!` 將 332 個查詢和 8 個非查詢項目送入三個回呼的 macro_rules 模式。解析到 1,660 個新增作用域和 6,319 條額外匯入。分析只涵蓋匯入需要的輸出，未重建 rust-analyzer 提示或文件註解。
- `symbols!` 按插入順序建立索引，處理 ASCII 數字與字母及延後插入的環境值。稽核用上游 src/version 的 1.102.0 作為 CFG_RELEASE，此設定下 MacroRules 為 65、main 為 1228、預先定義符號共 2,469 個。產生的兩個模組各新增一條 `use super::Symbol`。

| 稽核來源 | 樹內宣告 | 樹外宣告 | 展開 | 推斷 | 未解析 | 外部待核對 | 總路徑 |
|---|---:|---:|---:|---:|---:|---:|---:|
| 只用 compiler | 36,807 | 0 | 5,292 | 3 | 752 | 5,037 | 47,891 |
| 加入 library、獨立快取、三份鎖定檔 | 37,570 | 5,053 | 5,292 | 6 | 0 | 0 | 47,921 |
| 再提供 CFG_RELEASE | 37,572 | 5,053 | 5,295 | 3 | 0 | 0 | 47,923 |

逐條比對上一輪含依賴的 41,602 筆紀錄，978 條程序巨集推斷改為展開，其餘 40,624 筆狀態相同。新增 6,321 筆。三條建置產物推斷仍需用實際的 opcodes.rs 和 inst_builder.rs 核對。主機模組圖外仍有 215 份來源，只做了語法掃描。稽核仍回傳 1。

68 項測試與 Bun strict 通過。重新翻譯仍只有 2 份 TS 整檔成功，與原有輸出和 tsconfig.json 一致。區塊別名的 Native AOT 案例執行成功，causes=0、unknown calls=0。這項測試沒有執行尚未轉為 TS 的程序巨集產物。

## 雙架構匯入與測試入口

以 `bun src/compiler-audit.ts` 搭配 README 的快取、鎖定檔、標準庫與 CFG_RELEASE=1.102.0 驗證。兩個 CPU 設定分開解析 cfg，各自啟用測試與 Cranelift JIT。額外移除 rustc_data_structures 的 unix 條件，只用於檢查檔案鎖備援分支。

| 設定 | 讀入 .rs | 圖外 .rs | 樹內宣告 | 樹外宣告 | 已展開 | 推斷 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ARM64 | 2,264 | 13 | 73,010 | 10,008 | 10,522 | 6 |
| x64 | 2,275 | 2 | 73,010 | 10,011 | 10,522 | 6 |
| 備援分支 | 2,065 | 212 | 37,572 | 5,043 | 5,295 | 3 |

合併後 2,277 份來源都有讀入。各次的語法失敗、unresolved、external、module-error 與 resolution-error 均為 0。相同檔案可能同時出現在普通入口與測試入口，紀錄數不可直接相加當成不同的 use 數。三個 Cranelift 名稱 InstructionData、Opcode、InstBuilder 依然需要實際建置產物核對。稽核回傳 1。

- 已支援單元測試的 cfg(test)、整合測試的自動及顯式入口、autotests、required-features 與開發依賴。以入口區分模組快取，讓不同測試共用的 common/mod.rs 各自解析 super。
- 已處理子模組內部的 #![macro_use]、腳本首行、2015 版入口與指定的外部 crate。include! 讀入的來源另列 included。兩個 unwinding_difftest 文字片段依產生器順序放進同一作用域，僅查核這兩段的匯入。沒有執行產生器或重建中間隨機產生的函式。
- 兩種架構分別翻譯整樹，各有 2 份 TS 成功、2,275 份未支援。兩次成功的輸出與 tsconfig.json 均與現有 output 相同。檔案覆蓋只計入匯入分析，沒有驗證所有 feature、作業系統或全部 Rust 語意。
- 相似度仍以原始檔為準。只含兩個互斥架構 enum 的測試檔選定 ARM64 後僅 48.61%，已測試低於 60% 時兩個架構都拒絕寫入。未變更正式輸出的門檻。

ARM64 主機跑完 72 項測試與 Bun strict。跨檔別名案例的 ARM64 Native AOT 執行成功，causes=0。以 QEMU 執行 x64 Bun 1.4.5，關閉 JIT，驗證 4 項匯入及架構測試、26 項翻譯及詞法與相似度測試，另執行跨檔別名範例及單檔 hello.rs → hello.ts。x64 這版 Bun 會將 String.raw 範本中的中文改寫成反斜線 u 字面文字，已改用插值並斷言測試輸入包含原始中文。尚未在 x64 實機或 x64 Native AOT 驗證。

## 以發布原始碼查核 Cranelift 生成名稱

取得 cranelift-codegen 0.138.0 的 [rustdoc JSON](https://docs.rs/crate/cranelift-codegen/0.138.0/json)。Rustdoc 記錄的建置目標是 x86_64-unknown-linux-gnu。用 Bun 內建的 Zstandard 解壓縮及 HTMLRewriter 還原生成原始碼，核對本地 build.rs 的呼叫、目標檔、模組和公開型別，再依本次 cfg 解析該段 Rust token。具體位置如下。

| 匯入的名稱 | 定義模組 | 發布來源 |
| --- | --- | --- |
| InstructionData | ir::instructions | [opcodes.rs 第 200–405 行](https://docs.rs/cranelift-codegen/0.138.0/src/cranelift_codegen/opt/rustwide/target/x86_64-unknown-linux-gnu/debug/build/cranelift-codegen/07dee4b0edce8ae8/out/opcodes.rs.html#200-405) |
| Opcode | ir::instructions | [opcodes.rs 第 1612–2048 行](https://docs.rs/cranelift-codegen/0.138.0/src/cranelift_codegen/opt/rustwide/target/x86_64-unknown-linux-gnu/debug/build/cranelift-codegen/07dee4b0edce8ae8/out/opcodes.rs.html#1612-2048) |
| InstBuilder | ir::builder | [inst_builder.rs 第 17–4923 行](https://docs.rs/cranelift-codegen/0.138.0/src/cranelift_codegen/opt/rustwide/target/x86_64-unknown-linux-gnu/debug/build/cranelift-codegen/07dee4b0edce8ae8/out/inst_builder.rs.html#17-4923) |

在鎖定版本的 cranelift-codegen-meta/src/lib.rs，generate_rust 先以 shared::define() 建立共同定義。gen_inst::generate 接收共用的 all_formats、all_instructions、檔名與輸出目錄，位在逐一處理 ISA 的迴圈前。已核對 src/shared、src/cdsl 和 src/gen_inst.rs，這三個宣告沒有依 CPU 切換。據此在範例命令明列兩個共用檔名。ARM64 使用的是同一份發布來源，仍缺獨立的 ARM64 建置產物。未提供共用設定時，跨目標證據保留 inferred。

兩個新測試涵蓋版本、路徑、宣告種類、行號、HTML 實體、中文與 emoji、來源雜湊、平台隔離、同名條件分支及 TS 輸出限制。ARM64 的 74 項測試和 strict 檢查通過，QEMU 的 x64 Bun 也通過兩個新測試。

### 別名片段實驗

以 compiler/rustc_errors/src/markdown/tests/parse.rs 的 `use ParseOpt as PO;` 測量。原檔另有 `use super::*;`。前兩個方案假設已有 ParseOpt 綁定，第三個假設提供者可直接匯出 ParseOpt。以兩個變體的測試 enum 分別驗證值與型別位置。

| TS 片段 | 單行相似度 | ARM64 AOT causes | 未知呼叫 |
| --- | ---: | ---: | ---: |
| `import PO = ParseOpt;` | 27.78% | 0 | 0 |
| `const PO = ParseOpt; type PO = ParseOpt;` | 39.39% | 0 | 0 |
| `import { ParseOpt as PO } from "./parse";` | 38.24% | 0 | 0 |

三個案例都能以 Native AOT 編譯與執行。單行分數不能代表整檔，暫未變更正式輸出。現有區塊別名已能用 const 與 type，模組層的同檔 enum 別名仍需補齊型別行為。

### 雙架構重跑結果

提供發布快取和兩個明列共用的檔案後，compiler-audit 首次回傳 0。ARM64 共 93,546 筆中 6 筆轉為 shared-published，x64 共 93,549 筆中 6 筆轉為 published，備援探測 47,913 筆中 3 筆轉為 shared-published。逐筆核對原始報告，其餘紀錄均相同。兩個架構與備援分支合計仍涵蓋 2,277 個來源檔。這個結果只保證所選條件下已收集的匯入都有來源證據，沒有執行全部巨集或確認每個宣告均有可執行的 TS。

## 跨 crate 公開模組別名與完整轉送

上游 rustc_middle/src/infer/canonical.rs 使用 `pub use rustc_type_ir as ir;`。先前解析到原始宣告就丟掉這一層名字。現在能沿公開模組別名保留消費端路徑，並用路徑表指向實際提供項目的檔案。四個測試 crate 串接兩層別名，確認原始 enum 的物件身分不變，公開子模組可載入，私有子模組沒有透過別名公開。單檔重譯提供者仍保留入口，改名則清掉舊路徑和依賴該別名的對照。手寫 tsconfig 仍保留。

另以 compiler/rustc_driver/src/lib.rs 全檔及其 Cargo.toml 原文驗證單一 `pub use rustc_driver_impl::*;`。這個隔離測試的提供者只取自 compiler/rustc_driver_impl/src/lib.rs 的 `pub enum Compilation { Stop, Continue }`。這個 enum 沒有取代專案內的完整來源。

| TS 寫法 | rustc_driver 入口整檔相似度 | ARM64 AOT causes | 行為 |
| --- | ---: | ---: | --- |
| `export * from "rustc_driver_impl";` | 54.84% | 未測 | 未過門檻 |
| `export * from "rustc_driver_impl::*";` | 64.71% | 0 | Bun 會把 Missing 也解析到入口檔 |
| `export * from "rustc_driver_impl::";` | 63.64% | 0 | 精確命中，找不到 Missing |

後兩種路徑先用相同的 enum 與函式做解析和 AOT 實驗。正式選用第三種，另用上游入口和 Compilation 測試。翻譯器用 Bun.Transpiler 掃描 TS 執行時匯出，補查型別宣告，只有公開名稱與 Rust 萬用匯入相符時才整體轉送。若有額外的型別、非公開項目或間接匯出，回到逐項處理。尚未翻譯的提供者仍會阻止輸出。

76 項測試、Bun strict 檢查通過。兩層別名和整體轉送都通過 ARM64 執行、Native AOT 以及 QEMU 下的 x64 Bun 執行，ARM64 AOT 的 causes 與未知呼叫均為 0。未測 x64 Native AOT。別名修改後的完整匯入稽核回傳 0，JSON 與前次逐位元組相同。兩架構分別重建真實 compiler，各產生 2 份 TS，另 2,275 份尚未支援，與現有 output 一致。rustc_driver 的實際停點是依賴 rustc_driver_impl/src/lib.rs 尚未翻譯。

## enum 變體匯入及 rustc_lexer 的五條 use

Rust 重新匯出變體時同時保留 enum 與變體身分。兩條路徑指向同一個變體可合併，同一個 enum 的兩個不同變體若都改成同名則仍需報衝突。變體本身不可再當成 enum 匯入其他變體。已用 rustc_lint_defs 的 Level 六個變體、共用來源和不同來源的多層重新匯出驗證。

跨檔案只匯入變體時，Rust 沒有把父 enum 的名稱帶進本地作用域。TS 需要父物件，因此先找已有的具名綁定，若名稱會撞到本地宣告或其他來源才配置 $enum0、$enum1 等內部別名。包含垂直及水平方向判斷的三檔測試，入口 65.61%、left 68.18%、right 70.21%。四個方向都通過。ARM64 Native AOT 的 causes 與未知呼叫都是 0。

### 已驗證的 lexer 片段

從 compiler/rustc_lexer/src/lib.rs 檔頭到 Base 的原文開始，合併 tokenize 至 advance_token 與處理空白、識別字、字串及 emoji 的方法。五條 use 都保留在輸入內。使用原本的 compiler 模組索引，沒有用檔名判斷應匯入什麼。

| Rust | 翻譯行為 |
| --- | --- |
| `use std::str::Chars;` | 在共用 import 匯入 type Chars |
| `use LiteralKind::*;` | 依宣告找出 RawStr、ByteStr 等變體的來源 |
| `use TokenKind::*;` | 依宣告決定 Literal 等變體的來源，單字元分支仍共用區域 K |
| `use rustc_unicode::{unicode_ident, unicode_properties};` | 追蹤上游巨集重新匯出的外部名稱，再接到相容層 |
| `use unicode_properties::UnicodeEmoji;` | 解析前一條 use，再使用 Bun 的 Unicode Emoji 屬性 |

兩個 enum 改名並調換兩條 use 的順序時，輸出的標籤來源與區域別名會隨輸入改變。明列路徑、作用域與其他模組的同名宣告仍優先。啟用同檔簡化的條件是模組層的萬用匯入均來自同檔私有 use，且沒有區塊內萬用匯入。測試片段需要包含實際 use 與 enum 定義，翻譯器不再依裸變體名稱猜測 TokenKind 或 LiteralKind。

非連續片段按標準輸出位置計算為 63.42%。其中從 tokenize 開始的部分單獨比對為 62.94%，未額外計入合併到檔頭的共用 import。兩種目標架構產出的片段相同。一般 Bun 執行不使用替身，從 examples/hello.rs 取得 17 個 token、45 bytes，另驗證中文與 emoji。完整 lexer 仍停在 strip_shebang 的 `if let Some(input_tail) = input.strip_prefix("#!")`。

這個片段省略 frontmatter、line_comment、block_comment、raw_double_quoted_string、c_or_byte_string、number、lifetime_or_char。片段單獨做 strict 仍會報錯。只在 ARM64 Native AOT 測試檔加入這七個方法的拋錯替身，測試通過 strict，執行 Hello World、中文與 emoji，causes=0、unknown calls=0。未驗證 x64 Native AOT。ARM64 專案測試 83 項通過、Bun strict 通過。QEMU 的 x64 Bun 另跑 10 項相關測試通過。完整 ARM64、x64 重建各 2 檔成功，2,275 檔未支援，既有 output 無差異。

### 仍受相似度阻擋的短檔

第一版合成案例讓函式以 u32 回傳 enum，Rust 型別不符，45.22% 作廢。修正為 `use left::Direction::{self as Vertical, North, South};` 與 `use right::Direction::{self as Horizontal, East};`，回傳型別分別為 Vertical 與 Horizontal。以下用相同整檔與四個結果驗證。所有實驗均通過 ARM64 strict、Native AOT 與執行，causes=0、未知呼叫為 0。

| 做法 | 整檔相似度 |
| --- | ---: |
| 父 enum 與內部別名重複匯入 | 51.77% |
| 共用 Vertical 與 Horizontal，逐一 const 綁定 | 56.98% |
| 共用別名，改成解構綁定 | 57.55% |
| 在使用處寫 Vertical.North 等完整名稱 | 53.23% |

一般解析器會重用現有的 enum 別名。這個短檔仍在 60% 以下，測試會確認沒有寫出入口檔。若需要優先改善短檔，解構是本次分數最高的候選，仍不足以過門檻。

另一個公開轉送案例只取 rustc_lint_defs 的 `pub use self::Level::*;` 加上 Level 原始定義。逐項 export const 為 20.50%，解構 export const 為 42.24%，兩者 ARM64 AOT 的 causes 與未知呼叫皆為 0。這是片段結果，未變更正式公開轉送規則。

更新後以相同的標準庫、依賴快取、公開生成宣告與兩個明列的共用檔名再跑 compiler-audit，回傳 0，JSON 與改動前逐位元組相同。兩個架構與備援條件合計讀入 2,277 份來源。另在 ARM64 和 QEMU x64 解壓執行分詞示範，逐位元組比對輸出相同。這些結果沒有涵蓋未啟用的條件分支或每一條匯入的 TS 執行。

### x64 與 ARM64 的條件匯入和可選依賴

**已修正**。QEMU 下的 x64 Bun 1.4.5 使用 musl，原先只檢查 glibc 版本，導致 target_env 為空。現在可從 Bun 執行檔的 ELF 載入器辨識 musl。對應的完整名稱為 `x86_64-unknown-linux-musl`。ARM64 主機為 `aarch64-unknown-linux-gnu`。先套用指定架構和移除的 cfg 條件，再選取各種依賴表。測試用兩個順序相反的 enum，驗證同一個 use 在兩種 CPU 上產生不同的對應路徑，且 Bun 執行結果符合各自順序。

**已修正**。過去把可選依賴直接加入模組範圍，快取內未使用的套件也可能間接啟用其他 feature。現在追蹤套件啟用和 feature 轉送，弱轉送等待依賴啟用。以兩種架構分別查詢 rustc_codegen_cranelift 的 `cranelift_jit::JITModule`，關閉 jit 時無法匯入，開啟後可定位外部依賴。仍以整樹各 crate 為獨立入口，尚未分離同一套件的 host 與 target feature 集合。

ARM64 主機 88 項測試及 strict 檢查通過。QEMU x64 關閉 JIT 後通過 7 項架構與依賴測試，沒有在 x64 實機或 x64 Native AOT 驗證。ARM64 主機執行 GNU 的雙架構與備援稽核，合計涵蓋 2,277 檔，結果與前次逐位元組相同。兩個目標各重建出 2 份 TS，和 output 相同。另 2,275 份仍未能完整翻譯，rustc_lexer 仍停在條件式的字元迭代器綁定。

### 跨檔 enum 型別、別名及相容層路徑

**已解決**。原本只在同檔知道 LiteralKind 的欄位型別，跨檔參數和 struct 欄位可能被標成數字標籤。現在從 Rust 宣告追蹤 enum 的組成，沿著 use、改名和公開轉送回查，遇到全部都是具名欄位的 enum 時帶入對應的 Value 型別。必要的型別名被占用會停止翻譯。混合型 enum 仍用原名。這個處理沒有加入 tuple 變體或任意 match 語法。

將 rustc_lexer/src/lib.rs 的宣告拆為兩個測試 crate，另加一條公開轉送。沒有更改 compiler。原本測試暫存目錄到 src/compat.ts 的長相對路徑讓 LiteralKind 到 Base 片段只剩 58.92%，未寫入。相同片段模擬存到專案 output 可得 62.07%。改用受管理的路徑對應後，暫存目錄與專案內可以使用相同的名稱。增量更新會追蹤使用者，最後一個匯入消失就移除對應。

| 測試 crate | 翻譯內容 | 相似度 |
| --- | --- | ---: |
| literal | LiteralKind 至 Base | 62.50% |
| token | Token 至 DocStyle 及 LiteralKind 公開轉送 | 62.85% |
| chars | Unicode 識別字及 emoji 執行期匯入 | 68.95% |
| arch | 同模組數字 enum 的公開別名 | 66.67% |

arch 片段的別名放檔尾為 56.36%。放 enum 前可達 76.63%，但執行時會過早讀取。改用 export 並將使用處改成原名是 72.83%，將 export 和本地別名拆開是 71.47%。採用緊接 enum 的單一別名，保持原有引用與初始化順序。

**仍受阻擋**。三個字串變體的短 match，跨兩層 use 改名後保留解構是 48.97%，直接讀 value.terminated 是 46.95%，直接讀欄位並保留來源型別名是 48.11%。三種都未達門檻，測試檢查入口 TS 沒有寫入。

ARM64 主機 92 項測試和 Bun strict 通過。四個案例加入 Bun 型別宣告後另行 strict 通過，ARM64 Native AOT 實際執行，causes=0、unknown=0。QEMU x64 Bun 另跑 11 項通過，解壓示範後重新翻譯 4 檔及執行，output 與 ARM64 一致，印出 true 和中🙂。未驗證 x64 Native AOT。完整匯入稽核與上一輪報告逐位元組相同，兩個目標重建 compiler 各寫入 2 個檔，2,275 個尚未支援。

### 群組匯入與建構函式轉送

**已解決**。原先僅靠 TS 檔是否有 export const 或 export class 來識別 struct 的執行期物件，經過 export 子句重新匯出後，下游可能只得到型別。現在將支援的建構函式資訊放回 Rust struct 的宣告，重新匯出、改名和循環引用都能保留。已支援同模組先定義 struct，之後獨立撰寫含單一 new 的 impl，可使用 pub、const、Self 和同名欄位簡寫。此處只處理已支援的建構形式，沒有完整翻譯 impl 或檢查方法的可見性。

使用 rustc_ast/src/token.rs 的 Token 宣告和 pub const fn new 函式，提供簡化的 TokenKind 及 Span，拆成三個測試 crate。預檢首次未達門檻，未寫入。當只有單一數值型別需要相容層時，改用本地 type 宣告。跨 crate 多項匯入會先解析每個項目，再對同一來源合併。保留不同子模組及公開模組別名的路徑。直接轉送若可能丟失本地綁定，仍使用 import 加 export。含 mod 的既有測試若直接轉送是 55.88%，沿用分開匯入及匯出為 60.98%。

| 片段 | 原本分開逐項匯入 | 調整後 |
| --- | ---: | ---: |
| token 宣告與建構 | 59.92% | 64.98% |
| api 改名轉送並呼叫 | 48.09% | 60.00% |
| parser 再改名呼叫 | 57.69% | 71.77% |

ARM64 主機測試 95 項和 strict 通過，QEMU x64 Bun 測試 14 項通過。三個測試 crate 的 strict、ARM64 版 Bun、ARM64 Native AOT、QEMU x64 Bun 執行結果一致，保留原 Span 物件，印出 2 6。ARM64 Native AOT 的 causes 和未知呼叫為 0。解壓後由 x64 版 Bun 自動選擇架構重新產生 output，與 ARM64 逐檔相同。尚未跑 x64 Native AOT。完整匯入稽核回傳 0，三組報告與上輪逐位元組相同。兩個目標的整樹翻譯結果維持 2 檔成功，2,275 檔尚未支援。

**仍受阻擋**。取 rustc_ast/src/ast.rs 中一行公開轉送 FloatTy 等六個 enum，另取 rustc_ast_ir 的六個原始 enum 宣告。提供者為 86.55%，單行轉送則如下表。這是片段分數，沒有代表整份 ast.rs。回歸測試確認單行案例未寫出入口。

| 寫法 | 單行相似度 | 限制 |
| --- | ---: | --- |
| export 具名轉送 | 55.00% | 保留型別和值 |
| import 後 export | 50.70% | 可在本檔引用 |
| import 命名空間後 export const 解構 | 70.00% | JS 可執行，strict 報 TS2749，缺少同名型別 |
| 解構加六個 type 別名 | 24.48% | 可補回型別，差異過大 |

沒有採用只保留執行期值的解構方案。針對六個名稱中的 FloatTy 另用最小 TS 案例驗證，補回 type 後 strict 通過。

### 群組 self、帶模組路徑的型別與靜態建構函式

**已解決**。之前辨識 use 後，參數或欄位出現 token::Span 仍停在第一個雙冒號。現在型別、回傳值、Option 內的型別和運算式都能沿模組解析。保留明列的群組 self 和模組別名。未明列 use 的依賴可自動補入，重複使用只加一次。檢查不存在、不可見及函式誤用為型別的情況。以 crate 或 super 存取私有兄弟模組時，依 Rust 可見性直接連到來源檔，不必以父模組公開該子模組。三檔驗證的入口為 74.00%、client 64.12%、internal 93.48%，兩條分支均可正常執行。

測試引用 rustc_parse/src/parser/diagnostics.rs 的群組匯入和 rustc_ast/src/token.rs 的 Token、Lit、兩個 new，另外提供簡化的 Span、Symbol、TokenKind、LitKind。入口初次量測為 59.75%，只做記憶體預檢。把 export 移至檔尾是 59.12%，export import 搭配 require 是 61.69%，保留原本參數列尾逗號有無是 60.13%。採用最後一種，繼續用靜態 ES 模組。相同示範其餘三檔最終分數為 token.rs 66.36%、parser 62.96%、implicit 64.06%。這些測量只代表示範，未翻譯完整的 ast 或 parser。

兩個不同物件都提供 new 時，ARM64 Bun Native AOT 的 explain 在四處回報 many-functions。各方案都保留 Type.new 呼叫及一般物件回傳結果。

| 建構方式 | token.rs 相似度 | causes | 未知呼叫 |
| --- | ---: | ---: | ---: |
| 原物件方法 | 67.50% | 4 | 4 |
| 箭頭函式屬性 | 66.99% | 4 | 4 |
| 具名函式屬性 | 66.30% | 4 | 4 |
| class 的 static new | 68.19% | 0 | 0 |
| abstract class 的 static new | 66.36% | 0 | 0 |

採用 abstract class 與同名 interface 合併，避免 TS 使用者誤以為可以直接呼叫空建構式。這個 abstract 限制在 JS 執行期會消失。四檔示範通過 strict，ARM64 Native AOT 與 Bun 都印出 5 42 3。QEMU x64 Bun 解壓後重建相同的 output，結果一致。沒有測 x64 Native AOT。

99 項測試及專案 strict 通過。QEMU x64 版 Bun 另跑 18 項通過。舊 lexer 片段重測相似度 63.41%，仍使用先前七個拋錯替身，ARM64 及 QEMU x64 通過 Hello World、中文與 emoji 驗證。ARM64 Native AOT 的 proven calls 為 50、unknown 和 causes 皆為 0。整樹匯入稽核與前次報告逐位元組相同。兩種架構各寫出 2 份 TS，2,275 份尚未支援。帶泛型的關聯型別及任意方法解析仍未完成。

### 三份完整上游檔案與 derive 匯入

**已解決名稱解析及 TS 輸出**。加入十進位 u8、u32、usize 常數，檢查寬度與 JS 安全整數範圍。Hash 和既有標準 derive 一樣保留於註解。列舉最後一個成員到右括號間的 tidy 註解保留。Rust 原始樹未改動，以下皆為完整檔案的相似度。

| 來源 | 相似度 |
| --- | ---: |
| rustc_ast/src/entry.rs | 68.19% |
| rustc_ast/src/util/case.rs | 86.84% |
| rustc_session/src/config/sigpipe.rs | 70.91% |
| rustc_type_ir/src/lang_items.rs | 97.65% |
| rustc_structures/src/collapse_macro_debug_info.rs | 67.88% |

最後一份在 nightly 條件下引用 rustc_macros，由 synstructure 的 decl_derive 宣告三個巨集。只保留 use 註解時預檢為 49.64%。直接引用 rustc_macros 的型別可達 74.17%，但該 crate 的 TS 入口尚未完成。改用獨立的 @rc2ts/derive/rustc_macros，從已解析的 proc_macro_derive 名稱產生型別宣告並驗證 Bun 移除執行期匯入。以只寫三個字串名稱的 tuple 可得 80.14%，缺少對提供者的實際匯入，因此沒有採用。這些候選只有正式輸出的方案進行執行驗證。

整樹不提供快取時產出 4 檔，另 2,273 檔未支援。透過 --registry 和 --lockfile，或者 --macro-source 指定 synstructure 的規則，皆得到 5 檔和 1 份輔助宣告，另 2,272 檔未支援。這份宣告不計入成功翻譯檔數。巨集本身沒有執行，雜湊、序列化及反序列化 trait 方法仍未翻譯。rustc_structures 的入口現在停在 crate_type.rs。

**公開轉送**。若入口尚未完成，只有通過原始 Rust 可見性檢查、未改名且能在輸出找到同名宣告的項目可以使用定義檔。已核對 rustc_structures::CollapseMacroDebuginfo。路徑表不列私有子模組。當入口成功翻譯後，增量更新會將對應移回入口。若移除最後一個 derive 使用者，增量更新會移除路徑映射，整樹重建會清除過期的輔助宣告。

完整匯入稽核回傳 0，與前輪 JSON 逐位元組一致。ARM64 與 x64 目標的整樹輸出相同。102 項測試和 strict 通過，QEMU x64 Bun 的 21 項相關測試通過。手寫檢查程式同時匯入以上五份 TS，ARM64 Bun、ARM64 Native AOT 及解壓後的 QEMU x64 Bun 均印出 OK 1 1 3 10 2。ARM64 AOT 的 causes 和未知呼叫均為 0。未驗證 x64 Native AOT。

**仍受阻擋**。rustc_middle/src/query/modifiers.rs 的十個 pub(crate) 單元結構。原始代表為 `pub(crate) struct arena_cache;`。所有分數都包含完整檔案的十個項目，沒有寫入正式輸出。另用兩個名稱做最小身分比較，三種方案均通過 ARM64 strict 及 Native AOT，causes=0、未知呼叫=0。

| 寫法 | 相似度 | 限制 |
| --- | ---: | --- |
| `export abstract class arena_cache {}` | 49.45% | 名稱同時可作值和型別，但空 class 結構型別不區分其他空 class |
| `export const arena_cache = Symbol();` | 46.69% | 保留唯一值，型別位置還要補 typeof |
| 上式另加 `export type arena_cache = typeof arena_cache;` | 27.66% | 保留唯一值和同名型別，重複名稱較多 |

建議暫時維持阻擋。若後續有能過門檻的通用寫法，應保留獨立身分及型別行為。

### rustc_middle 的型別匯入與跨架構驗證

[dependency_format.rs](compiler/rustc_middle/src/middle/dependency_format.rs) 的 [TS 輸出](output/rustc_middle/src/middle/dependency_format.ts) 達 62.60%。提供 synstructure 規則後，整樹共寫出 6 / 2,277 份 TS，另有 4 份型別與 1 份 derive 宣告。未提供規則時寫出 4 份。這些數字只計整檔翻譯，並未驗證完整 rustc 的語意。

- 已解決純型別別名引用尚未完成的模組。用 `type:` 加上包含項目名稱的 Rust 路徑區分型別與執行期模組。別名能保留 `IndexVec<CrateNum, Linkage>` 和 `FxIndexMap<CrateType, DependencyList>`。用唯一 symbol 區分來源並保留泛型參數。尚未還原容器實作、泛型限制或型別別名的等價關係。
- 以 `@rc2ts/types/<module>` 表達的整檔相似度只有 56.34%。直接沿用模組或項目路徑可達 61.31% 或 65.04%，但可能與執行期路徑衝突。
- 暫停輸出 rustc_attr_ir 的 diagnostic_items.rs。試算含項目名稱的 `type:` 為 49.74%，直接項目路徑為 51.92%，另加 types 前綴為 46.63%。仍需處理 Default 與 stable_hash 屬性。
- rustc_metadata 的 dependency_format.rs 第 59 行群組匯入在 TS 中移動了路徑位置。只比較這一行時，混合匯入為 24.74%，namespace 加別名為 48.68%，拆開值與型別為 48.63%。尚無消費端整檔分數。三個手寫測試入口經 ARM64 Bun 原生 AOT 的 `compile --no-script --explain=json` 驗證，均為 unknown 0、guarded 0、causes 0，輸出一致。這只代表範例中未發現這些問題。
- 補齊外部來源及指定的建置產物後，ARM64、x64、備援設定的 import 稽核分別掃過 2,264、2,275、2,065 檔，聯集 2,277 檔。切換 ARM64 與 x64 目標的六檔及輔助輸出逐位元組相同。ARM64 通過 104 項測試及嚴格型別檢查，QEMU x86_64 使用 x64 Bun 關閉 JIT 通過 23 項選測。六檔範例於兩種 Bun 和 ARM64 原生 AOT 均印出 `OK 1 1 3 10 2` 和 `Linkage 2 3`。尚未驗證 x64 原生 AOT。

### 群組型別匯入與單檔巨集搜尋

- 原本把 `use renamed::items::{Collection as Sequence, Key};` 拆成兩行型別匯入，整份測試檔相似度 63.00%。現在在解析 use 樹時記住群組來源，同一模組的直接定義可合併為一行，實測 73.52%。分開寫的單項匯入仍保留完整項目路徑。跨模組轉送各自解析，避免假設它們來自同一個定義檔。
- 依定義模組產生 `.types.d.ts`，收錄可表示的公開型別。單項與群組匯入指向同一檔案，使用同一個唯一 symbol 與各自的完整 Rust 路徑區分型別。增量重建一個檔案時會保留其他使用者的路徑。手寫 TS 若直接使用這些內部路徑，可以看到定義模組中其他公開型別。Rust 原始碼仍須先經過可見性與轉送檢查。
- 上游 diagnostic_items.rs 的 DefId 與巨集產生的 DefIdMap 在 ARM64、x64 均能合併。僅在記憶體先略過未支援的 Default 與 stable_hash 屬性後，整檔試算為 52.45%，仍未輸出。因相似度門檻排除 Rust 屬性，這個試算可用來比較兩種匯入寫法，但尚未涵蓋實作這些屬性後的 TS。
- 修正單獨解析 rustc_attr_parsing/src/attributes/prelude.rs 找不到 crate::unstable 的問題。完整稽核會先走訪 stability.rs，單檔解析原先沒有載入其中的 macro_export。現在一般 use 和巨集呼叫共用 crate 根層查找邏輯，無須預先稽核。這個檔案接下來仍需要 rustc_attr_ir/src/lib.rs 完成翻譯。
- 新版完整稽核 JSON 與上一版逐位元組一致。ARM64 通過 107 項測試及嚴格型別檢查，QEMU x64 Bun 通過 26 項選測。六檔範例的 ARM64 原生 AOT 與 x64 Bun 輸出一致，原生 AOT 的 unknown、guarded、causes 均為 0。

### 區塊萬用匯入、路徑前綴與群組 self

原本只檢查萬用匯入的路徑能否找到名稱，函式也可能誤列為解析成功。現在遇到 `::*`，稽核與翻譯都會檢查已知的來源是否為模組或列舉。外部來源缺失及尚待展開的宣告仍分開記錄。

- `rustc_index_macros/src/newtype.rs` 的 `use syn::parse::*;` 以前指向 syn 的 lib.rs 內同名函式。修正後定位到 syn 3.0.10 的 src/parse.rs。查找路徑前綴與一般名稱使用不同快取，經別名和公開轉送時也保留這個區別。
- `rustc_thread_pool/src/unwind.rs`、`rustc_driver_impl/src/lib.rs` 和 GCC unwinding_difftest 的 prelude.rs 透過群組 self 匯入 std::panic。原先指向 std/src/macros.rs，現在是 std/src/panic.rs。依上游 tests/ui/imports/issue-38293.rs 驗證群組 self 不會單獨匯入函式。一般名稱同時存在於多個命名空間時，仍未完整實作 Rust 的所有綁定。
- 函式內 `use Shade::*;` 可經同層或外層萬用匯入尋找 Shade。以 Bun 在記憶體執行翻譯片段驗證宣告順序和巢狀別名。另測試同名衝突、明列優先、私有名稱與兄弟區塊隔離。
- `rustc_codegen_cranelift/src/num.rs` 的 BinOp 可定位到 rustc_middle/src/mir/syntax.rs。IntCC 未提供套件時會回報缺少 cranelift_codegen 的來源。提供鎖定版本後定位到 cranelift-codegen 0.138.0 的 src/ir/condcodes.rs，仍缺外部 TS 實作。沒有產生替代列舉。
- ARM64 通過 111 項測試，Bun 嚴格型別檢查通過。QEMU x64 Bun 通過 33 項選測。兩個目標整樹重建仍各有 6 份成功、2,271 份未完成，與既有 output 逐位元組相同。

### 外部套件的列舉值與公開轉送

`compiler/rustc_codegen_cranelift` 使用的 cranelift-codegen 0.138.0 提供 IntCC 與 FloatCC。這兩個外部宣告可從已提供的 Rust 原始碼產生 TS 數字 enum。輔助檔由成功的匯入者觸發，存放在 output/@deps 下。使用與本地 enum 相同的輸出函式。路徑以套件名稱和版本區分來源。針對同一份定義的不同公開路徑，tsconfig 指向同一個 TS 檔。單檔重建及整樹重建都會更新路徑，整樹會移除過期的產物。

- 驗證空資料列舉的變體名稱與判別值，支援十進位負數、明確起始值與後續自動遞增。遇到重複值、超出安全整數、未支援運算式或含資料的變體會停止。非泛型列舉在查找名稱與產生序號前套用變體的 cfg 和 cfg_attr。以 ARM64 和 x64 選取不同變體，測得各自的後續值為 11、12 和 21、22。
- 實際的 IntCC 與 FloatCC **宣告片段**分別為 97.50% 與 97.93%。手寫 Rust 消費端包含整數小於、大於等於和浮點相等三個函式，整檔 62.98%。兩種目標的輸出完全相同，ARM64 Bun、ARM64 原生 AOT、QEMU x64 Bun 均輸出 `2 6 3 7 2 5`。原生 AOT 的 unknown、guarded、causes 均為 0。尚未驗證 x64 原生 AOT。
- 測試套件把內部 Predicate 轉送為 Condition，匯入者寫作 `use comparisons::Condition as Relation;`。測試檔第一種寫法低於門檻，已停止輸出。以下用相同的三個手寫 AOT 測試入口比較路徑，均印出 `-2 -1 11 12`，unknown、guarded、causes 均為 0。

| import 的來源路徑 | 測試檔相似度 | 取捨 |
| --- | ---: | --- |
| `dep:conditions-1.0.0::internal::Predicate` | 59.10% | 暴露私有結構，未通過 |
| `dep:conditions-1.0.0::Condition` | 62.15% | 已採用，保留版本與公開名稱 |
| `dep:comparisons::Condition` | 64.38% | 不同 crate 可能用同一別名指向不同版本 |

這次僅處理列舉宣告，未翻譯完整 condcodes.rs、方法或 trait。使用三份鎖定檔重建 compiler，兩種目標仍各有 6 份成功，2,271 份未支援。num.rs 的 `use IntCC::*` 已能解析十個變體，接下來遇到 match 對無資料列舉的限制。optimize/peephole.rs 遇到尚未支援的可變引用。整樹稽核與前次 JSON 相同。另修正呼叫 translateFile 時以相對路徑指定來源與輸出根目錄會錯過模組解析的問題。

### 兩組列舉萬用匯入與巢狀 match

[Cranelift num.rs](compiler/rustc_codegen_cranelift/src/num.rs) 的 bin_op_to_intcc 同時匯入 `BinOp::*` 與 `IntCC::*`。原本產生 26 加 10 筆變體綁定，並在 match 要求帶資料的列舉。現在可對已知的無資料列舉建立區塊別名。比對分支會核對變體來源、重複分支與完整性。支援尾端的巢狀 match 和 `unreachable!()`，尚未涵蓋所有 pattern 和 guard。

以下比較同一函式片段，三者均計入相容層 unreachable 的匯入。原始 `Eq => Equal` 取自 Rust。AOT 測試用相同的 12 組輸入。第二、三種是手寫對照。

| 寫法 | 片段相似度 | ARM64 Native AOT 的 proven / unknown / guarded / causes |
| --- | ---: | --- |
| `const B = BinOp; const I = IntCC;` 與 `case B.Eq: return I.Equal;` | 61.78% | 13 / 0 / 0 / 0 |
| 解構六個運算子名稱與 `case Eq: return I.Equal;` | 61.43% | 13 / 0 / 0 / 0 |
| `case BinOp.Eq: return IntCC.Equal;` | 56.65% | 0 / 0 / 0 / 0 |

實作採用第一種，保留兩個列舉的身分且避免為未使用變體建立綁定。proven 是建置報告的呼叫分類，不能直接用來比較速度。以實際 BinOp、Signedness 宣告及鎖定套件的 IntCC 比對 Eq、Ne、Lt、Le、Ge、Gt，每組依序傳入 Unsigned、Signed，得到 `0 0 1 1 6 2 9 5 7 3 8 4`。ARM64 Bun、原生 AOT、QEMU x64 Bun 一致。測試另將 IntCC 起始值改為 30，確認沒有寫死序號。num.rs 下一個函式的 `<'tcx>` 仍未支援，未寫入整檔。

### object::elf 與第七份完整輸出

[avr.rs](compiler/rustc_target/src/spec/base/avr.rs) 和 [avr.ts](output/rustc_target/src/spec/base/avr.ts) 均為 404 行，整檔相似度 68.23%。Rust 的 `use object::elf;` 會產生 `import * as elf from "dep:object-0.39.1::elf::@4d615ed5f3e39a13";`。翻譯器由一般模組解析取得外部常數，並依實際用到的名稱產生 [18 個常數](output/@deps/object-0.39.1/elf/constants.4d615ed5f3e39a13.ts)。沒有為特定 CPU、套件或檔名建立特例。

- 目前只接受公開、可見且直接宣告的指定無號整數常值。未支援運算式與越界值不輸出。常數集合依名稱排序，Bun 的 SHA-256 前 16 位十六進位字元用來區分不同集合。逐檔重建會保留其他使用者的路徑。另測試把上游的模組匯入改為明列常數和別名，測試版本 70.14%，不列入整檔數。
- 字串 match 支援字串常值、Rust 和 JS 共用的部分跳脫、最後的萬用分支。以原始分支及 object 0.39.1 的 elf.rs 各自讀取期待值，逐筆測試 380 個不重複的 CPU 名稱、空字串、大小寫差異、中文與 emoji、未知 CPU。384 項在 ARM64 Bun、ARM64 原生 AOT、QEMU x64 Bun 全部通過。單獨 AVR 測試與七檔合併測試的原生 AOT 均為 unknown 0、guarded 0、causes 0。尚未驗證 x64 原生 AOT。
- 三個字串分支的合成短檔 `use object::elf as codes;` 未通過，已保留阻擋測試。以下三個手寫路徑對照均輸出 `10 20 10 0`，ARM64 原生 AOT 的 unknown、guarded、causes 均為 0。

| 短檔的來源路徑 | 整檔相似度 | 限制 |
| --- | ---: | --- |
| `dep:object-0.39.1::elf::@c24f58b2173a0e5b` | 51.67% | 支援獨立增量重建，路徑較長 |
| `dep:object-0.39.1::elf` | 54.52% | 需要跨使用者合併常數集合 |
| `object::elf` | 56.52% | 另外需要避免多版本衝突 |

整樹預設 4 份、只提供 synstructure 時 6 份、使用完整快取與上游鎖定檔時 7 份。提供三份鎖定檔的 ARM64 和 x64 輸出逐位元組一致。仍有 2,270 份未完成。ARM64 118 項測試和嚴格型別檢查通過，QEMU x64 Bun 通過 40 項選測。

### 跨層公開轉送與私有定義檔

[metadata.rs](compiler/rustc_codegen_ssa/src/back/metadata.rs) 透過 `rustc_target::spec` 的群組匯入取得 ef_avr_arch。原本解析器已能定位定義，但自動產生路徑時只檢查定義檔上一層，漏掉 [spec/mod.rs](compiler/rustc_target/src/spec/mod.rs) 的 `pub use base::avr::ef_avr_arch;`。現在逐層檢查公開模組的明列和萬用轉送，核對來源身分與 TS 宣告種類。值匯入另以 Bun.Transpiler.scan 核對擦除型別後的實際匯出，避免把同名 type 當作可呼叫的函式。

- 已驗證 `import { ef_avr_arch } from "rustc_target::spec::ef_avr_arch";`。不公開 base、avr 或整個 spec 命名空間。增量測試涵蓋移除轉送、改用萬用轉送、同名錯誤型別以及 pub(crate) 不得外流。
- 七檔範例改走此公開路徑，ARM64 Bun、ARM64 Native AOT 和 QEMU x64 Bun 重新驗證 384 組輸入。ARM64 原生報告 unknown 0、guarded 0、causes 0。整樹仍為 7 份成功，ARM64 通過 119 項測試，QEMU x64 Bun 通過 41 項選測。
- 當時消費端群組中的 CfgAbi、LlvmAbi、Os、RelocModel、Target 仍缺少已翻譯的提供端。前三個列舉由 target_spec_enum 展開，含有資料的 Other 變體。尚未輸出整份 metadata.rs。

## 巨集列舉的值匯入與單欄位建構子（部分解決）

用 metadata.rs 的實際群組取出四個列舉，在暫存目錄測試。解析器從宣告式巨集展開結果讀取變體順序，追蹤 StaticCow 的型別別名及 Cow 的匯入來源。serde 的 rename 只影響序列化名稱。完整模組尚未翻譯時，成功的消費端才會在輸出目錄取得輔助模組與對應路徑。

- namespace 加獨立型別別名讓 CfgAbi 和 LlvmAbi 只達 57.14% 和 50.92%。改用 namespace 箭頭函式並共用型別後通過相似度，但 ARM64 AOT 記錄 96 個 causes。
- 目前採用常數物件與 `Other: (v: string) => ({ tag: 17 as const, v })`（以 LlvmAbi 為例）。共用的 Variant 會取出建構子的回傳型別。無資料的 RelocModel 保留數字 enum。排除註解、空白、attribute 後，各自與巨集展開的宣告比較，Os 65.56%、CfgAbi 62.60%、LlvmAbi 60.19%、RelocModel 92.75%。
- 實際產出的四個模組與測試函式通過 Bun 嚴格檢查，傳入數字則得到 TS2345。ARM64 原生 AOT 回傳 `12 1 0 0 外部🧑‍💻 21 17`，unknown、guarded、causes 皆為 0。ARM64 全部 120 項測試通過，QEMU x64 Bun 通過本次新增測試。兩種架構的整樹輸出一致，仍為 7 份完整翻譯。
- 尚未支援 Target 的完整實作、列舉方法及單欄位模式解構。metadata.rs 整檔仍遇到「預期 {，讀到 ;」，未將測試片段寫為完整輸出。

## 同一群組混合型別與值匯入（部分解決，群組輸出待選）

以前只要檔案有 fn 就禁止所有缺少實作的型別匯入。現在會核對每個名稱的出現位置，只有匯入宣告及已解析的型別位置才可擦除。呼叫同名建構子或存取關聯項目仍需值實作。支援函式參數的共享借用，對可追溯至標準庫 Cow 的靜態字串別名產生唯讀公開欄位。此處只驗證直接讀取的欄位，沒有還原所有 Rust 借用語意、完整結構或方法。

- 獨立測試取自 metadata.rs 的 macho_is_arm64e，為呼叫測試將函式公開，僅匯入它使用的 Target。相似度 60.59%。Bun 嚴格檢查通過，ARM64 原生 AOT 對 arm64e-apple、x86_64、外部🧑‍💻 回傳 true、false、false，causes 0。QEMU x64 Bun 通過相關四項測試。
- 另取原本六個名稱的 use 和此函式做局部試算。解析器可以找到四個 enum、一個型別和一個函式，六行 import 加上公開測試函式只有 31.81%，暫停輸出。以原始私有函式為固定基準，六行 import 為 31.55%，合併到 rustc_target::spec 並保留 type Target 及 bool 別名為 56.25%，改用 boolean 為 60.67%，再省略 type 標記則是 62.07%。後三項是候選文字的試算，尚未產生群組模組。以上皆非整份 metadata.rs 的分數。

## entry.rs 的完整列舉路徑和同名模組（部分解決）

[entry.rs](compiler/rustc_passes/src/entry.rs) 的 sigpipe 函式同時使用同名模組和四個完整的 OnBrokenPipe 路徑。現在會先檢查 Rust 模組可見性和變體的定義身分，再把同名的私有模組匯入改成 $sigpipe。對於符合條件的完整列舉路徑，自動產生 tsconfig 的斜線路徑與只轉送所需列舉的 .enums.ts。增量重建會保留其他使用者的轉送，並移除已失效的映射。完整模組仍走原本的路徑。

- 測試片段只匯入 sigpipe，公開該函式供測試，將 TyCtxt 欄位讀取換為直接傳入 OnBrokenPipe，保留四個 match 分支。片段相似度 60.42%。沒有覆蓋整份 entry.rs，亦未將此片段計入整檔翻譯。
- 搭配已完整翻譯的 rustc_session/src/config/sigpipe.ts，ARM64 Bun、QEMU x64 Bun 和 ARM64 原生 AOT 都印出 `0 3 2 1`。嚴格型別檢查通過，ARM64 原生報告 proven 4、unknown 0、guarded 0、causes 0。
- 另驗證 pub use 改名後的巨集列舉與萬用匯入共用定義，私有模組不能直接匯入。rustc_driver_impl 的區塊匯入 `SplitDebuginfo::{Off, Packed, Unpacked}` 只載入一次，支援 #[default] 標記，未實作 Default trait。
- ARM64 通過 124 項測試，QEMU x64 Bun 通過 9 項選測，兩種設定的整樹輸出一致，完整翻譯仍為 7 個檔案。metadata.rs 的混合群組輸出仍待選擇。

## 完整 method_autoderef.rs 型別轉送（已解決，底層結構仍為部分宣告）

[原檔](compiler/rustc_trait_selection/src/traits/query/method_autoderef.rs) 只包含一組 pub use。一般 export type { … } from 寫法會把路徑移到所有名稱之後，相似度 38.94%。現在自動建立只選出指定結構的 .d.ts，讓 [輸出](output/rustc_trait_selection/src/traits/query/method_autoderef.ts) 能用原本的群組路徑轉送，整檔相似度 81.74%。宣告檔沿用同一來源的型別身分。支援改名及增量更新，排除單元結構、元組建構子、私有項目和函式。

- 來源結構帶有單一生命週期，TS 會擦除這個參數。驗證過的欄位包括布林、usize、唯讀借用切片及可選借用。CandidateStep.self_ty 等尚未能翻譯的複合欄位仍然省略。
- 以 rustc_hir_typeck 的 probe.rs 匯入清單驗證轉送。另加三個合成函式的片段相似度只有 59.52%，改成 import type 群組為 59.69%，兩者均未輸出。probe.rs 整檔仍未翻譯。
- 獨立 TS 測試驗證直接與轉送型別相容。嚴格檢查正確拒絕未轉送的 DropckConstraint、型別錯置和寫入唯讀欄位。測試資料在 ARM64 Bun、QEMU x64 Bun 及 ARM64 原生 AOT 都得到 3。AOT 只有測試程式一個模組，unknown、guarded、causes 均為 0。
- ARM64 全部 126 項測試、QEMU x64 Bun 七項選測及 Bun 嚴格檢查通過。無額外來源時成功 5 份，只提供 synstructure 成功 7 份，完整快取與鎖定檔下 ARM64 和 x64 各成功 8 份、未支援 2,269 份，兩份輸出相同。

## probe.rs 下游型別匯入（片段已解決）

沿用前一次的實際匯入和三個測試函式。逐項 type 標記配合 Rust 路徑為 59.52%，改成 import type 群組為 59.69%。群組配合自動產生的斜線路徑達 60.09%，保留 bool 別名。已將此規則套用到跨 crate 匯入同一公開型別轉送模組的多個型別。原始 Rust 路徑仍有效。另支援匯入型別的唯讀借用切片，並檢查增量翻譯時的來源、別名、缺少欄位及誤用型別作為值。

- 新測試直接從 Rust 測試片段產生 TS，檢查三個欄位的讀取。Bun 嚴格檢查通過，三個布林值的八種組合在 ARM64 Bun、QEMU x64 Bun 及 ARM64 原生 AOT 都得到預期結果。原生報告只含測試和函式兩個模組，unknown、guarded、causes 均為 0。
- 片段在暫存目錄驗證，未將 probe.rs 列為整檔成功。ARM64 126 項測試、QEMU x64 Bun 7 項選測通過。兩種架構的整樹輸出相同，成功 8 份，未支援 2,269 份。

## 外部套件的泛型與改名轉送（部分解決）

- 以前外部完整路徑只接受整數常數等少數值。現在解析器會追蹤具體套件版本、公開轉送與原始定義。單一版本和多版本的宣告都放在版本目錄。已驗證同時使用 indexmap 2.14.0 和 2.14.2、私有路徑拒絕、原名和別名一致、增量重建後保留其他使用者。外部泛型結構帶有預設參數時，只接受明確給齊參數的使用方式。
- 使用實際快取和三份鎖定檔，rustc_type_ir 的 FxBuildHasher 匯入及兩個泛型別名片段相似度 60.10%，再加入原始 FxHashMap、FxHashSet 改名轉送為 60.59%。Bun 嚴格檢查驗證九個相關檔案，並拒絕顛倒泛型順序、混用 IndexSet 和 IndexMap、將純型別當作值。ARM64 原生 AOT 只有測試程式一個模組，causes 0。尚未驗證集合運算或實作泛型限制。
- rustc_type_ir/src/data_structures/mod.rs 整檔目前卡在 rustc_data_structures::sso。rustc_span/src/def_id.rs 的下一個問題是 CrateNum。ARM64 和 x64 整樹輸出相同，仍有 8 份成功、2,269 份未完成。ARM64 全部 128 項測試、QEMU x64 Bun 九項選測通過。
- QEMU x64 下既有 AVR 匯入測試超出 30 秒。長文本比較當時改用 Bun BigInt 執行 Myers 位元向量算法，保持相同的 Levenshtein 距離與 Unicode 純量比較。新舊 AVR 分數均為 68.22670172363423%，另核對 150 組隨機 Unicode 字串及 60% 邊界。保留原時限重測 AVR 約 11 秒通過。

## 外部多層常數與整數字面值（已解決此類路徑）

以前詞法分析會拆開 0xFFFF_FF00，quote 屬性處理另行拼接。現在統一辨識整數基底、底線和後綴。變更後 ARM64、x64 和補充設定的整樹 import 稽核 JSON 與前一版逐位元組相同。

取 metadata.rs 三條 object::elf 路徑放入兩個測試函式。原先完整套件版本加十六進位雜湊為 57.07%，只用版本路徑為 60.82%，只用模組路徑為 62.01%。後兩者無法單靠路徑區分不同常數集合。保留版本及內容資訊的 64 位元摘要，改以 Base64URL 放在模組路徑後，實測為 60.00%。已驗證增量更新會移除舊映射，並拒絕私有、超出範圍及後綴不符的常數。

- ARM64 Bun、QEMU x64 Bun、ARM64 原生 AOT 都印出 5、3221225474、3221225472。原生報告 causes 0。ARM64 130 項測試及 QEMU x64 8 項選測通過，整樹輸出仍為 8 份。
- 此為路徑測試片段，未將 metadata.rs 當作完整輸出。

## CrateNum 的執行期表示（未解決，停在相似度門檻）

同檔 StableCrateIdMap 出現時，項目翻譯器尚未認得後方 newtype_index! 產生的 CrateNum。模組解析器已能取得實際展開結果。使用其中的結構及第一個 inherent impl 試算，已確認上限為 0xFFFF_FF00。三個候選都在暫存目錄測試，未加入翻譯輸出。

| 方案 | 相似度 | ARM64 AOT causes | 限制 |
| --- | ---: | ---: | --- |
| A 直接 class | 38.32% | 3 | 物件身分與數值相等語意不同 |
| B 數字加型別標記與 namespace | 32.42% | 0 | 呼叫需改成 CrateNum.as_u32(index) |
| C class 保留 Self 和 assert | 48.49% | 3 | 同 A，仍能保留方法呼叫位置 |

三者嚴格型別檢查通過。測試相同的建構、取值及三個越界或非法輸入，結果均為 4295032576、255、3。A 與 C 的三項提示均為一次性的 static-field。仍需探索可保留呼叫位置和數值語意的方案，未放寬相似度。

## 同名 derive 和 trait（名稱解析已修正，TS 輸出待選）

提供 synstructure 0.14.0 的 src/macros.rs 並啟用 proc-macro 後，以 ARM64 和 x64 設定讀取 rustc_span/src/def_id.rs。普通名稱查詢會找到 StableHash、Decodable、Encodable 的 trait，derive 查詢也能獨立找到三個巨集。ContextOrd 只找到 trait。新增測試涵蓋兩種匯入順序及 as 改名。尚未把兩個同名項目一起輸出，仍保留重複名稱檢查。

下列測試片段使用 compiler 的匯入路徑與無資料列舉，並交換兩行 use 重測。分數只代表片段，未量測 def_id.rs 整檔。

```rust
use rustc_macros::StableHash;
use rustc_data_structures::stable_hash::StableHash;
#[derive(StableHash)]
pub enum CollapseMacroDebuginfo { No=0, Unspecified=1, External=2, Yes=3, }
```

| 方案 | 巨集在前 | trait 在前 | ARM64 Native AOT causes |
| --- | ---: | ---: | ---: |
| A 只保留 derive，別名 $derive_StableHash | 54.48% | 57.24% | 0 |
| B 保留兩條，derive 以 crate 為路徑 | 60.89% | 57.33% | 0 |
| C 保留兩條，derive 以完整路徑匯入並用 $StableHash | 61.30% | 61.30% | 0 |

```ts
// A 使用第一行，B 使用前兩行
import type { StableHash as $derive_StableHash } from "@rc2ts/derive/rustc_macros";
import type { StableHash } from "type:rustc_data_structures::stable_hash::StableHash";

// C
import type { StableHash as $StableHash } from "@rc2ts/derive/rustc_macros::StableHash";
import type { StableHash } from "type:rustc_data_structures::stable_hash::StableHash";
```

各候選都接相同的 export enum。A 在翻譯器試跑時被門檻擋下，三案均只在暫存區用手寫宣告檔與 tsconfig 比較。嚴格型別檢查通過，ARM64 原生與 QEMU x64 Bun 均印出 0 1 2 3。未測 x64 Native AOT。建議 C，兩種順序都達標，保留 trait 名稱並利用 Rust 識別字不能含 $ 避免衝突。import type 只記錄身分，無法提供 trait 方法或 derive 產生的實作，遇到實際呼叫仍須驗證提供端。

## 公開轉送的無資料列舉和多選 match（CrateType 片段已驗證）

rustc_resolve/src/late/weak_lang_items.rs 使用 `use rustc_structures::CrateType;`。直接匯入私有的 crate_type 模組仍會被拒絕。若公開轉送和提供端都尚未翻譯，現在能沿公開路徑取得無資料列舉的數字值。只有型別需求的 dependency_format.rs 仍走 import type。

先試的縮寫版只保留 Rlib 和萬用分支，配合定義端路徑得到 48.22%，未使用。正式測試抽取上游 use 和完整七個變體，將 match *kind 包成接收值的 needs_check 函式。Rust 的 `CrateType::Dylib | CrateType::ProcMacro` 等選項會輸出連續的 `case CrateType.Dylib:` 和 `case CrateType.ProcMacro:`，共用回傳敘述。對同一段七變體測資比較以下 TS 匯入路徑。

| import { CrateType } 的來源 | 片段相似度 | ARM64 Native AOT causes |
| --- | ---: | ---: |
| enum:rustc_structures::crate_type::CrateType | 58.02% | 0 |
| enum:rustc_structures::CrateType | 60.26% | 0 |
| rustc_structures::CrateType | 61.24% | 0 |

使用第二種合格路徑，讓列舉輔助模組與未來的完整模組有各自的 tsconfig 映射。第一種未達門檻，第三種會佔用完整模組路徑。三者在 ARM64 Native AOT 都只有 Rlib 回傳 false。公開 enum: 路徑也在 ARM64 Bun 和 QEMU x64 Bun 得到相同結果。未驗證 x64 Native AOT。列舉方法與 trait 仍未翻譯，測試會拒絕 CrateType::default()、私有路徑、錯誤、缺漏及重複變體。ARM64 共 132 項測試、QEMU x64 共 5 項選測通過。兩種目標的整樹輸出相同，完整檔案仍為 8 份。

## 同名數字列舉的 LLVM 轉換（片段已驗證）

rustc_codegen_llvm/src/llvm/conversions.rs 的 FromGeneric 實作使用兩個 AtomicOrdering。rustc_middle 透過公開路徑轉送，LLVM 則以 `pub(crate) use self::ffi::*;` 限制在 crate 內。現在兩者都能從原始宣告產生獨立的數字列舉。新增跨 crate 拒絕測試。輔助模組與直接翻譯都會檢查重複值、非法成員名稱和遞增後的安全整數上限。

測試抽取原始 from_generic，改成獨立的 pub(crate) 函式，額外匯入 `use crate::llvm::AtomicOrdering as LlvmOrdering;` 取代 Self。這是測試輸入的手動調整，尚未翻譯 trait impl。五個 match 分支保留，含匯入的片段相似度 62.80%。ARM64 Bun、QEMU x64 Bun 及 ARM64 Native AOT 都把 0、1、2、3、4 轉成 2、5、4、6、7。LLVM 的 3 保持空缺。ARM64 的 --explain=json 報告 causes 0。未測 x64 Native AOT。

另以文字篩選 compiler 的 pub 和 pub(crate) 非泛型 enum，限大括號內沒有其他大括號，且至少一行以成員名、等號和整數開頭。30 段宣告都能產生 TS，最低相似度 80.49%。這個數字只包含列舉宣告，未涵蓋整檔或所有 Rust 列舉形式。LLVM Linkage 的四條 deprecated 說明以 JSDoc 保留，對應成員仍在原來的位置。

## LLVM conversions 的整組匯入與 Self（匯入已驗證，impl 寫法待選）

直接讀取 rustc_codegen_llvm/src/llvm/conversions.rs 的 use 和六組 impl 指向的列舉路徑。群組匯入保留在同一行。私有模組別名可載入已確認的列舉集合，巢狀模組另有自己的映射。例如 `use crate::llvm;` 使用 `llvm::Visibility` 與 `llvm::debuginfo::DebugEmissionKind`，分別對應至 llvm.Visibility 和 llvm__debuginfo.DebugEmissionKind。若同一模組另有未實作的函式，不能用列舉集合代替完整模組。測試涵蓋 12 個列舉，以及私有、缺少與尚未翻譯的成員。

原始碼節錄如下。

```rust
impl FromGeneric<AtomicOrdering> for llvm::AtomicOrdering {
    fn from_generic(ordering: AtomicOrdering) -> Self {
        match ordering {
            AtomicOrdering::Relaxed => Self::Monotonic,
            // 其餘分支略
        }
    }
}
```

A 把每個 impl 翻成型別受限的物件，B 把 Self 宣告在 namespace 中，C 使用獨立函式。

```ts
// A
export const AtomicOrderingFromGeneric: FromGeneric<AtomicOrdering, llvm.AtomicOrdering> = {
    from_generic(ordering: AtomicOrdering) { const Self = llvm.AtomicOrdering; /* switch */ }
};
// B
export namespace AtomicOrderingFromGeneric {
    import Self = llvm.AtomicOrdering;
    export function from_generic(ordering: AtomicOrdering): Self { /* switch */ }
}
// C
export function AtomicOrdering_from_generic(ordering: AtomicOrdering): llvm.AtomicOrdering {
    const Self = llvm.AtomicOrdering; /* switch */
}
```

逐項匯入的物件版初算 59.59%，未採用。以下皆使用同一組實際生成的匯入和 tsconfig，trait 與六個 impl 則在暫存區按原始 match 產生比較版本。這是整檔相似度，未將實驗輸出算入整樹成功數。

| 方案 | 整檔相似度 | ARM64 Native AOT causes | 限制 |
| --- | ---: | ---: | --- |
| A 物件 | 60.55% | 50 | 測試端的 50 個呼叫都報 many-functions，均為一次性呼叫 |
| B namespace | 61.75% | 0 | 用目標列舉和 trait 命名，仍須處理同名實作及呼叫端解析 |
| C 獨立函式 | 58.26% | 0 | 低於門檻，方法名稱及呼叫位置都會改變 |

三案均通過 Bun 嚴格型別檢查。ARM64 Bun、QEMU x64 Bun 及 ARM64 Native AOT 都逐項核對 50 個輸入，包含整數謂詞的 32 起始值及 DebugInfo 的兩個共用分支。未測 x64 Native AOT。推薦 B，Self 可同時用於型別和變體，保留 from_generic 名稱。暫未將 trait 實作寫入正式翻譯器。ARM64 137 項測試與 QEMU x64 的兩項新增選測通過，兩個架構各輸出 8 個完整檔案。

## MIR 跨檔列舉轉送（匯入已解決）

在 rustc_codegen_ssa/src/mir/mod.rs 中，`use rustc_middle::mir;` 同時用到 `mir::CallSource::Use` 及 `mir::Mutability::Not`。前者由 rustc_middle/src/mir/syntax.rs 宣告，後者由 rustc_ast_ir/src/lib.rs 宣告。先前兩者各自解析成功，合併時因來源不同而拒絕產生 TS。

現在以匯入者可見的模組組合 `import * as mir from "rustc_middle/mir";`，由 mod.enums.ts 轉送需要的公開名稱。測試加入 UnOp 和 LocalKind，四個值依序為 3、0、1、1。另用兩個都叫 State 的列舉測試 as 改名與增量更新。移除其中一個使用端後仍保留另一個需要的名稱，最後一個移除後清除 tsconfig 映射。僅限能核對來源的無資料列舉。ARM64 139 項測試、QEMU x64 4 項選測及嚴格型別檢查通過。兩架構各有 8 個完整輸出。

### 四個常數回傳函式（輸出試算，未套用）

用自建的四個短函式檢查上述匯入。以下以第一個函式為例，分數包含同一條 use 與全部四個函式，不代表上游 mod.rs。

```rust
pub fn call_source() -> mir::CallSource { mir::CallSource::Use }
```

| 寫法 | 片段相似度 | ARM64 Native AOT causes |
| --- | ---: | ---: |
| A `export function call_source(): mir.CallSource { return mir.CallSource.Use; }` | 57.73% | 0 |
| B `export const call_source = (): mir.CallSource => mir.CallSource.Use;` | 60.23% | 0 |
| C `export function call_source() { return mir.CallSource.Use; }` | 41.18% | 0 |

三者的 Bun 嚴格型別檢查、ARM64 原生執行及 QEMU x64 Bun 均通過，未測 x64 Native AOT。只有 B 達標且保留明確回傳型別。不過 const 在初始化前不能呼叫，若未來採用 B，應先確認沒有提前呼叫或循環初始化依賴。這個測試沒有改動通用函式輸出規則。

## MIR 完整路徑與群組轉送（已解決）

rustc_public/src/unstable/convert/internal.rs 透過 crate::mir 匯入 BinOp 和 UnOp，並以 rustc_middle::mir 的完整路徑存取目的列舉。原先即使已找到兩個列舉的宣告，輸出仍依賴 rustc_middle/src/lib.rs。現在沿完整路徑查核可見性，並依原始 use 的模組和群組產生轉送。改名後的公開名稱與原始定義分開記錄，避免兩個來源同名時互相覆蓋。

測試取出兩個上游 match，將 self 換成獨立函式參數 op，去掉未使用的 tables 與 tcx，原來的群組匯入只保留這兩個列舉。這是測試片段，未翻譯整個 RustcInternal impl。Rust 與 TS 的對照如下。

```rust
use crate::mir::{BinOp, UnOp};
// match 中的一個分支
BinOp::Sub => rustc_middle::mir::BinOp::Sub,
```

```ts
import { BinOp, UnOp } from "rustc_public/mir";
import * as rustc_middle__mir from "rustc_middle/mir";
// switch 中的一個分支
case BinOp.Sub: return rustc_middle__mir.BinOp.Sub;
```

| 輸入列舉匯入方式 | 片段相似度 | ARM64 Native AOT causes |
| --- | ---: | ---: |
| 兩條獨立的 enum: 路徑 | 58.66% | 0 |
| 群組使用定義端 rustc_public/mir/body | 59.93% | 0 |
| 群組使用公開路徑 rustc_public/mir | 60.11% | 0 |

前兩種只在暫存區比較。保留原本群組和公開路徑可達標，也不需依賴私有 body 模組的名稱。23 個二元運算子和 3 個一元運算子均逐項驗證。內部 BinOp 另有 AddWithOverflow、SubWithOverflow、MulWithOverflow，公開的 Sub 值 2 會正確轉成內部的 3。ARM64 Bun、ARM64 Native AOT、QEMU x64 Bun 結果相同。x64 Native AOT 未測。ARM64 141 項測試與 QEMU x64 五項選測通過，兩種目標的整樹輸出一致，完整翻譯仍為 8 份。

## derive 宣告的欄位屬性（辨識已解決，DiagnosticItems 輸出待選）

從 proc_macro_derive 的 attributes(...) 記錄該 derive 宣告的輔助屬性。包含經 macro_rules! 展開的宣告及 use as 別名。換到下一個結構後重新收集 derive，不沿用上一個結構的授權。支援無參數或單一識別字形式，其他參數會停止。rustc_macros 的 StableHash 經 synstructure 展開後包含 attributes(stable_hash)，因此能辨識欄位的 `#[stable_hash(ignore)]`，保留屬性註解與原欄位。這只識別屬性來源，未實作雜湊或檢查巨集接受的所有參數。

以 rustc_attr_ir/src/diagnostic_items.rs 整檔比較。暫存版把 Default 保留為 derive 註解，B、C 在暫存區改寫產生的 TS 匯入及對應 tsconfig。沒有將候選寫進 output。原始匯入節錄如下。

```rust
use rustc_macros::StableHash;
use rustc_span::Symbol;
use rustc_span::def_id::{DefId, DefIdMap};
```

| 方案 | 整檔相似度 | ARM64 原生 AOT causes | 限制 |
| --- | ---: | ---: | --- |
| A 現行 type: 與 @rc2ts/derive/ | 52.45% | 0 | 未達標 |
| B 直接使用 Rust 路徑與群組 | 61.77% | 0 | 單一型別路徑會與未來的值匯入共用 tsconfig 鍵 |
| C 型別清單與 derive: 分開 | 60.06% | 0 | 單一型別路徑也使用大括號 |

```ts
// A
import type { StableHash } from "@rc2ts/derive/rustc_macros";
import type { Symbol } from "type:rustc_span::Symbol";
import type { DefId, DefIdMap } from "type:rustc_span::def_id";

// B
import type { StableHash } from "rustc_macros::StableHash";
import type { Symbol } from "rustc_span::Symbol";
import type { DefId, DefIdMap } from "rustc_span::def_id::{DefId, DefIdMap}";

// C
import type { StableHash } from "derive:rustc_macros::StableHash";
import type { Symbol } from "rustc_span::{Symbol}";
import type { DefId, DefIdMap } from "rustc_span::def_id::{DefId, DefIdMap}";
```

推薦 C，保留群組並為後續值匯入留出獨立路徑。三案嚴格型別檢查通過，對調 id_to_name 和 name_to_id 時都正確拒絕兩個錯誤賦值。所有匯入都在型別擦除時消失，ARM64 Native AOT 及 QEMU x64 Bun 的測試只讀取欄位名稱，無法代表 map 或雜湊效能。未測 x64 原生 AOT。ARM64 142 項測試、QEMU x64 四項選測通過，雙架構正式整樹輸出仍為 8 份。

### Cranelift 的私有 prelude 萬用匯入（輸出方案待選）

從 `rustc_codegen_cranelift/src/num.rs` 只取下列匯入和完整的 `bin_op_to_intcc`。解析器依使用處追蹤 `lib.rs` 內的轉出，找到 rustc_middle 的 BinOp、rustc_abi 的 Signedness 和 cranelift-codegen 0.138.0 的 IntCC。未使用的同名項目不阻擋翻譯，實際引用衝突名稱或私有項目會報錯。這次只驗證無資料列舉。

```rust
use crate::prelude::*;
fn bin_op_to_intcc(bin_op: BinOp, signedness: Signedness) -> IntCC {
    use BinOp::*;
    use IntCC::*;
    // 省略 match
}
```

```ts
// A  58.49%
import { BinOp, Signedness, IntCC } from "rustc_codegen_cranelift/prelude";
import { unreachable } from "@rc2ts/compat";

// B  60.23%
import { BinOp, Signedness, IntCC, unreachable } from "rustc_codegen_cranelift/prelude";

// C  61.15%
import { BinOp, Signedness, IntCC, unreachable } from "./lib.prelude.enums";
```

三案共用函式本體，分數只計片段，排除測試匯出。A 保留來源區別，低於門檻。B 和 C 在測試用的 TS 模組額外轉出相容函式。推薦 B，保留 crate 路徑並讓 tsconfig 處理檔案位置。需防止同名衝突，也不能讓其他 Rust 萬用匯入看見額外的 TS 匯出。C 的路徑會隨輔助檔位置而變。B、C 尚未套用。

三案皆通過嚴格型別檢查。ARM64 Bun、QEMU x64 Bun 與 ARM64 Native AOT 對六種比較各測有號及無號，結果均為 `0 0 1 1 6 2 9 5 7 3 8 4`。ARM64 的 `--explain=json` 均為 proven 13、guarded 0、unknown 0、causes 0。未測 x64 原生 AOT。整份 num.rs 仍在解析泛型時遇到 `預期 (，讀到 <`，雙目標整樹各輸出 8 / 2,277 份。

### 私有萬用匯入的型別宣告（簽名解析已驗證）

原先只有明列的型別匯入能使用宣告檔。現在頂層私有模組萬用匯入也能依語法中的型別使用位置解析別名、泛型參數和借用，並沿原始定義檢查公開欄位。測試涵蓋經由其他模組重新命名的泛型、未宣告的型別、錯誤參數數量及私有欄位。

取自 `rustc_mir_dataflow/src/debuginfo.rs` 的三個原始匯入和函式簽名如下。

```rust
use rustc_index::bit_set::DenseBitSet;
use rustc_middle::mir::visit::*;
use rustc_middle::mir::*;

pub fn debuginfo_locals(body: &Body<'_>) -> DenseBitSet<Local>
```

```ts
import type { DenseBitSet } from "type:rustc_index::bit_set::DenseBitSet";
import type { Body } from "type:rustc_middle::mir::Body";
import type { Local } from "type:rustc_middle::mir::Local";
```

`Body` 和巨集產生的 `Local` 共用 `rustc_middle/src/mir/mod.types.d.ts`。測試以 `unreachable!()` 隔離尚未翻譯的函式本體，單獨驗證簽名及產生的宣告檔通過嚴格型別檢查。這些型別匯入在執行前會消失。測試不計入整檔翻譯或 AOT 效能，原檔解析仍停在 for 迴圈。ARM64 通過 145 項測試，QEMU x64 Bun 通過 6 項選測。雙目標各成功翻譯 8 份，產物逐位元組一致。

### 外部模組別名與生命週期（已驗證型別匯入）

- Cranelift 的 `common.rs` 從私有 prelude 取得 `types` 模組與 `Type`。翻譯器現在能經由兩條路徑找到同一個 `cranelift-codegen 0.138.0` 宣告，避免把限定路徑末端的 Type 誤判成對本地 Type 的值引用。以原始 `pointer_ty` 與 `scalar_to_clif_type` 簽名做雙向回傳型別賦值，通過 Bun 嚴格型別檢查。整檔目前停在對方法呼叫結果做 match。
- `rustc_macros` 的 lift、visitable、type_foldable、type_visitable 和 serialize 共 13 個公開給父模組的 derive 函式簽名，可從 `synstructure 0.14.0` 和 `proc-macro2 1.0.107` 產生 `Structure`、`TokenStream` 宣告。具名欄位結構只接受一個明確提供的生命週期。上述簽名測試以 `unreachable!()` 隔離函式本體，未執行 derive，也未計入整檔相似度。
- 同一個模組別名同時讀取型別和已驗證的整數常數時，常數模組會以 `export type *` 轉出對應宣告。測試套件的 `machine.Pair<T, T>` 通過嚴格檢查，`machine.WIDTH` 在 ARM64 Bun、QEMU x64 Bun 和 ARM64 Native AOT 都讀到 32。AOT 的 causes、unknown、guarded、proven 均為 0，這個常數案例沒有留下可衡量的呼叫。未測 x64 原生 AOT。
- ARM64 全部 148 項測試及 QEMU x64 的 7 項選測通過。雙目標各寫出 8 / 2,277 份，兩份輸出樹相同。整樹首個錯誤為「外部模組成員尚未實作」的檔案由 7 份降到 2 份，剩下 `gccjit::Visibility` 和 `synstructure::AddBounds::Generics`。此數字只涵蓋每檔最先遇到的錯誤。

### 外部列舉的限定路徑（GCC 與 synstructure 已驗證）

`rustc_codegen_gcc/src/base.rs` 的兩個可見性函式和兩行相關 use 一起翻譯後為 66.26%。這是片段相似度。翻譯器沿著 gccjit 的公開轉出取得私有模組中的定義，生成 `import * as gccjit from "enum:gccjit-8.0.0";`。輸入的 `Visibility.Protected` 是 2，輸出的 `gccjit.Visibility.Protected` 是 3。實測六組轉換依次得到 0、1、3、1、3、0。

同一套件的型別與多個列舉可以共用一個 TS 命名空間。使用實際的 synstructure 0.14.0 套件測試，`AddBounds::Generics` 和 `BindStyle::Move` 分別得到 2 和 0。`#[doc(hidden)]` 只影響文件，仍保留該變體的序號。測試中的 Structure 參數未被讀取，未執行程序巨集。上述組合通過 Bun 嚴格型別檢查，ARM64 Bun、QEMU x64 Bun 和 ARM64 Native AOT 的八個數值一致。AOT 的 causes、unknown、guarded、proven 均為 0，未測 x64 原生 AOT。兩份原始檔仍分別停在識別字和敘述解析。

### 標準庫型別匯入與短名稱（路徑方案待選）

`--library` 原本只供稽核使用，現已接到單檔和整樹翻譯。以 ../rust/library 和四份上游檔案的型別或簽名片段驗證，`rustc_interface` 的 Result、`rustc_middle` 的 PrintError 及 `rustc_macros` 的 extension 與 msg_macro 皆可通過嚴格型別檢查。兩個巨集函式以 unreachable!() 隔離實作。標準庫型別依定義所在 crate 共用宣告，仍未提供 Result 建構子、TokenStream 操作或 AtomicU64 執行期實作。

以下是合成的單檔測試，用於核對兩個翻譯入口的相似度阻擋。未納入 compiler 檔案統計。

```rust
pub struct MacroInvocation {
    pub attribute: proc_macro::TokenStream,
    pub input: proc_macro::TokenStream,
    pub expansion: proc_macro::TokenStream,
}
```

```ts
// A  58.86%  現行路徑，已阻擋寫入
import type * as proc_macro from "sysroot-proc_macro";
// B  61.08%  僅在無同名衝突時沿用原始 crate 名稱
import type * as proc_macro from "proc_macro";
// C  59.65%  較短的專用目錄前綴
import type * as proc_macro from "sys/proc_macro";
```

建議 B，遇到同名套件或既有路徑時沿用 A，仍逐檔檢查 60% 門檻。B、C 只在臨時目錄試算。三案共用相同宣告檔、interface 和 keyof 測試，通過嚴格型別檢查。ARM64 Bun、QEMU x64 Bun 與 ARM64 Native AOT 均印出 attribute,input,expansion。三案 AOT 的 causes、unknown、guarded、proven 均為 0。型別匯入會擦除，此結果無法衡量程序巨集效能。未測 x64 原生 AOT。

ARM64 全部 152 項及 QEMU x64 的 12 項選測通過。提供標準庫和套件後，雙架構整樹仍各寫出 8 / 2,277 份，輸出樹逐位元組一致。

### AtomicU64 與 Ordering 的跨模組轉出（ARM64、x64 片段已驗證）

`rustc_data_structures/src/sync.rs` 透過私有 atomic 模組依 cfg 選擇提供端，再由父模組公開轉送。現在依 Rust 解析所得的標準庫路徑與目標的 `target_has_atomic = "64"` 選擇相容層，支援兩層轉送、改名、直接匯入 Ordering 變體和區塊萬用匯入。不會將本地同名模組套用此實作。對照實際標準庫及未提供標準庫的翻譯，均可載入同一個原子計數器類別。完整 sync.rs 現在停在「預期公開項目」，其他同步原語仍需實作。

- 使用 Bun 的 SharedArrayBuffer、BigUint64Array 和 Atomics。兩個 Worker 從 2 開始，各透過翻譯出的 fetch_add 呼叫累加 10,000 次，合計 20,002。QEMU x64 Bun 在整組執行時曾找不到暫存 Worker 入口，測試改用 Bun.build 將相同程式交給兩個 Worker，原生 AOT 另行驗證。
- 匯入的 u64 常數及有 u64 後綴的數值直接以 bigint 解析，超出範圍就拒絕。最大值加一會回到 0，並回傳原先的 18446744073709551615。依 GCC atomic_extremum 中的無號案例測試 fetch_max 與 fetch_min，驗證最高位元及更新前的值。尚未完整支援所有無後綴數值的 Rust 型別推導。
- 計數片段 ARM64 Native AOT 的 `--explain=json` 起初有兩個原因。將 number 和 bigint 分支各自檢查範圍後，消除了每次更新的 lost-track。最後 proven 5、guarded 0、unknown 1、causes 1，剩下的是建構計數器時的 `new SharedArrayBuffer(8)`。極值測試為 proven 7、guarded 0、unknown 1、causes 1。未測 x64 原生 AOT。
- 嚴格型別檢查通過。ARM64 全部 158 項及 QEMU x64 的 14 項選測通過。雙架構整樹輸出相同，各 8 / 2,277 份。尚未載入 portable_atomic 的非原生 64 位元替代路徑。

### 單元測試、整合測試與 JIT 的模組歸屬（已驗證）

稽核能找到測試入口，翻譯器原先只用一般 crate 設定查找子模組。整樹翻譯有 16 份檔案因此停在「未由 mod 宣告」，包含 12 份單元測試、3 份整合測試及 Cranelift 的 driver/jit.rs。

翻譯器與稽核共用 feature 和入口選項。翻譯時 `--tests` 讓單元測試有自己的 cfg 和開發依賴，整合測試使用各自的 crate 根。一般模組與測試共用同一份來源時，預設保留一般設定。測試專用檔若有多個父入口，單一鏡像位置只能使用其中一個。以 `rustc_pattern_analysis/tests/common/mod.rs` 為例，指定 `--test-entry=rustc_pattern_analysis/tests/intersection.rs` 後，`super::check` 指回 intersection.rs。若未指定，會列出 complexity.rs、exhaustiveness.rs 和 intersection.rs。架構限制及 required-features 未滿足時會回報原因。

- 啟用測試和 `--feature=rustc_codegen_cranelift:jit`，在 ARM64 與 x64 檢查全部 16 份檔案的 crate 根、self 與 cfg，均正確。另以模擬套件實測開發依賴，單元與整合測試的完整檔案各為 62.98%，單檔重建與批次輸出一致。
- 使用標準庫、外部快取及三份鎖定檔，指定 intersection.rs 後兩個目標的整樹翻譯均無「未由 mod 宣告」錯誤。模組歸屬已解決，原始的 16 份檔案仍遇到其他語法限制。整樹各輸出 8 / 2,277 份，雙目標位元組一致。
- 完整稽核加上外部套件、建置資料與獨立測試入口。ARM64、x64、備援設定分別涵蓋 2,264、2,275、2,065 份來源，聯集 2,277 份，三組未解析及語法稽核錯誤均為零。此結果不含完整函式本體的翻譯驗證。
- Bun 嚴格型別檢查、ARM64 全部 162 項及 QEMU x64 的 10 項選測通過。

### rustc_ast/src/util/unicode.rs 的位元組切片（待選，未輸出）

rustc_parse 的 lexer 匯入這個檔案的方向控制字元表和檢測函式。原始碼在找到 UTF-8 開頭的 0xE2 後檢查兩個範圍。

```rust
let ch = &bytes[idx..idx + 3];
match ch {
    [_, 0x80, 0xAA..=0xAE] | [_, 0x81, 0xA6..=0xA9] => break true,
    _ => {}
}
```

暫存實驗均保留 memchr.memchr。B 至 F 把三位元組模式轉成以下共用判斷，首位元組已由 memchr 確認。match3 只適合首項為萬用字元、第二項固定、第三項為閉區間的三位元組模式。

```ts
if (match3(ch, 0x80, 0xAA, 0xAE) || match3(ch, 0x81, 0xA6, 0xA9)) return true;
```

| 方案 | 代表性寫法 | 整檔相似度 | AOT unknown / guarded / proven | byName | causes |
| --- | --- | ---: | ---: | ---: | ---: |
| A | while、bytes.subarray、逐項直接比較 | 56.34% | 2 / 0 / 5 | 0 | 2 |
| B | loop(() => match(...))、bytes.subarray | 60.19% | 2 / 0 / 9 | 6 | 3 |
| C | while、bytes.slice(idx, idx + 3) | 60.04% | 2 / 0 / 7 | 4 | 3 |
| D | while、slice(bytes, idx, idx + 3) | 59.53% | 0 / 0 / 5 | 0 | 2 |
| E | loop(() => match(...))、slice(bytes, idx, idx + 3) | 60.19% | 0 / 0 / 9 | 0 | 2 |
| F | D 的 char、bool 改成 string、boolean | 60.28% | 0 / 0 / 5 | 0 | 2 |

建議 E，保留 char、bool 和 loop、match 的結構。slice 透過 Buffer.prototype.subarray.call 共用記憶體。此處輸入為有效 UTF-8，切片範圍一定合法。一般 Rust 切片還需加上越界檢查。E 使用 null 表示繼續迴圈，只適合回傳值不含 null 的情況。F 可省下回呼，但失去型別別名。C 依賴 Buffer.slice 的檢視語意，不能直接套用到 Uint8Array。

六組均通過嚴格型別檢查、ARM64 Bun 與 QEMU x64 Bun 的 U+2000 至 U+2FFF 全部 4,096 個碼位、控制字元表順序、中文、emoji、NUL、空字串與長字串測試。ARM64 Native AOT 以同一對命中和未命中輸入驗證，表內兩個共同 causes 均來自測試入口 process.argv，B 和 C 另有一個來自 as_bytes 內的 Buffer.from。未量測執行時間或 x64 Native AOT。

### 提供標準庫及套件原始碼後的 lexer 匯入（已解決）

原本提供來源後，解析器會把原先可由相容層提供的外部名稱視為需要整份翻譯的依賴。以 rustc_lexer/src/lib.rs 的模組環境測試，兩個架構都能重現 Chars、unicode_ident 及 memchr 的錯誤。

解析器現在從標準庫的公開 str::Chars 追到宣告，並核對套件身分、根模組、UnicodeEmoji 的公開轉出及函式可見性。呼叫僅開放相容層已提供的 memchr、is_xid_start 和 is_xid_continue。翻譯片段若額外包含與隱含匯入完全相同的 use，只建立一次繫結。

- 使用 ../rust/library、unicode-ident 1.0.27、unicode-properties 0.1.5 和 memchr 2.8.4，在 ARM64、x64 目標設定驗證 lexer 匯入與呼叫片段。memchr 另以 ../rust/Cargo.lock 的 SHA-256 核對下載內容。
- 回歸測試涵蓋改名、公開轉出、同名本地模組、私有與未實作成員，並執行中文及 emoji 測資。ARM64 全部 163 項、QEMU x64 兩項選測及 Bun 嚴格型別檢查通過。
- 原整樹設定重跑後，兩個目標各自的輸出及錯誤清單與修改前一致。完整 lexer 仍受函式本體語法限制。相容層的 Unicode 屬性由 Bun 提供，未驗證與上游所有 Unicode 碼位的版本一致性。

### 標準庫自動匯入的型別與預設配置器（已驗證）

先前只能從 edition prelude 查找巨集。沒有顯式 use 的 Result、Vec、Box 在型別別名和函式簽名中會被判定為未知型別或不支援的泛型。提供標準庫後，模組解析器改在本地宣告、顯式匯入與萬用匯入之後，查找對應 edition 的標準庫 prelude。測試涵蓋 2018、2024、no_std、停用自動匯入和型別參數遮蔽。

以 rustc_type_ir/src/relate.rs 的別名為例，節錄時從原群組保留 TypeError 匯入。

```rust
pub type RelateResult<I, T> = Result<T, TypeError<I>>;
```

```ts
import type { TypeError } from "type:rustc_type_ir::error::TypeError";
import type { Result } from "sysroot-std/prelude/rust_2024";
export type RelateResult<I, T> = Result<T, TypeError<I>>;
```

- Vec、Box 的泛型參數帶有屬性與預設值。解析器會確認末尾的預設型別能追到公開、無泛型的標準庫結構，再以同一份宣告表示省略與明寫的配置器。複雜預設運算式仍需明寫型別參數。
- 用上游 library 在兩個目標驗證 RelateResult、rustc_public 的 Bytes / InitMaskMaterialized、rustc_serialize 的 MemEncoder 宣告片段。帶入 Bun 型別宣告後通過嚴格型別檢查。另驗證 Vec 和 Box 省略 Global 與明寫 Global 的雙向賦值。ARM64 全部 164 項測試及 QEMU x64 四項選測通過。
- 目前支援檔案層級型別位置的大寫開頭名稱。Option 仍沿用既有的 null 表示法。這項查找不提供建構子、方法或標準庫執行期行為。
- 完整 compiler 在 ARM64、x64 各有 39 份檔案越過先前的型別解析錯誤，停在後續語法。各自 8 份完整輸出與修改前一致。

### compiler 獨立入口和跨片段型別匯入（已驗證）

補上 Vec 的自動匯入後，cargo-clif.rs 首次進入需要查詢所屬 crate 的步驟。先前整樹翻譯只指定測試、JIT 和共用測試的父入口，未帶入稽核所用的獨立腳本設定，導致誤報「未由 mod 宣告」。

- 新增 `--compiler-targets`，由翻譯器和稽核共用 src/compiler-targets.ts。單獨的 `--root`、`--edition` 和 `--extern` 仍可自行組合。以真實上游檢查 cargo-clif.rs 自己的 crate 根、include! 帶入的 rustflags_from_env 與 Cranelift 範例的 mini_core::Option。
- `--fragments` 讓所有片段和子模組能查詢同一個 crate 根。GCC 的 unwinding_difftest/program/main.rs 可以找到 prelude.rs 的 print_log，反方向也可解析 main。後段檔案會為使用的型別補上前段引入的別名或萬用匯入成員。重複指定同一片段為兩個入口會報錯。尚未串接跨片段執行期狀態。
- 帶上 library、套件快取、三份鎖定檔及稽核所需的建置資料後，ARM64、x64 和備援設定的稽核 JSON 與原先逐位元組一致，聯集 2,277 份。整樹翻譯另指定 intersection.rs，兩個架構均無「未由 mod 宣告」，各輸出 8 份。cargo-clif.rs 接著停在 Ok 模式。架構限定測試依原始註記排除，ARM64 排除 12 份 x86_64 專用檔，x64 排除 1 份 aarch64 專用檔。
- Bun 嚴格型別檢查、ARM64 全部 165 項及 QEMU x64 的 6 項選測均通過。

### 生命週期和型別混合的匯入

依宣告分別檢查前置生命週期和型別參數的數量，涵蓋具名匯入與限定路徑。驗證 rustc_target 的 CrtObjects 別名可保留 BTreeMap、Vec 和 Cow<str> 的巢狀關係。此片段為 28.81%，未單獨寫入 output。生命週期關係與 Cow 的執行期實作仍未翻譯。

### 採用 Unicode E

完整 unicode.rs 相似度 60.19%。保留字元表、loop、match 和 memchr 呼叫。只在來源為 str.as_bytes()、搜尋三位元組 UTF-8 起始值且切片正好涵蓋該字元時使用不複製的 Buffer 檢視。其他長度或不確定的切片仍拒絕。兩種目標各測 U+2000 至 U+2FFF 與混合 emoji，固定命中和未命中輸入的 ARM64 Native AOT 報告 proven 8、unknown 0、guarded 0、causes 0。

### 採用 LLVM conversions B 與 MIR 常數回傳 B

上游 conversions.rs 整檔 61.75%。單一靜態方法的轉換 trait 產生型別，每組無資料列舉實作產生 namespace 與 Self 別名。驗證全部六組、50 個輸入，ARM64 Native AOT causes 0，但命名空間呼叫仍有 50 個 unknown。未涵蓋一般 trait 派發。

四個 MIR 函式的測試片段 60.23%，輸出 3 0 1 1。ARM64 Native AOT causes 0、unknown 0。無參數函式僅在回傳經核實的限定列舉變體、沒有前置引用及 const/static 初始化時使用箭頭寫法。尚未分析任意外部 TS 循環初始化。

### 採用 derive 同名 C、DiagnosticItems C、標準庫短路徑 B

同名 derive 與 trait 的兩種順序均為 61.30%，測試印出 0 1 2 3。巨集綁定使用 $ 前綴，trait 僅保留型別身分。DiagnosticItems 完整輸出為 60.06%，保留 derive 和欄位屬性註解，以 derive: 和帶大括號的型別路徑分開映射。單獨重建時提供 synstructure 0.14.0 的 proc-macro 來源。未實作 StableHash 或 Default 行為。

proc_macro 根模組使用原名，與套件或既有映射衝突時回退至 sysroot- 前綴。合成片段 61.08%，單檔和整樹輸出相同。三案的固定輸入 ARM64 Native AOT 測試均為 causes 0、unknown 0，型別匯入由編譯器擦除。

### 採用 Cranelift prelude B 及 metadata 混合匯入

私有萬用匯入在確認來源沒有 unreachable 同名成員後，由產生的列舉轉送模組提供相容函式。Rust 端查名仍以來源為準。metadata 保留原始六個名稱和 type Target，沿用自動映射的斜線路徑，實際片段 61.02%。轉送模組只包含已驗證的列舉、型別及函式，依賴最後一個使用者移除時清除路徑。

以下皆為實際翻譯器的輸出，測試入口額外公開私有函式時不計入相似度。Native AOT 為 ARM64，八組亦以 QEMU x64 Bun 比對，輸出相同。未測 x64 Native AOT。

| 方案 | 來源範圍 | 相似度 | causes | unknown |
|---|---|---:|---:|---:|
| Unicode E | 完整 unicode.rs | 60.19% | 0 | 0 |
| LLVM B | 完整 conversions.rs | 61.75% | 0 | 50 |
| DiagnosticItems C | 完整 diagnostic_items.rs | 60.06% | 0 | 0 |
| 同名 derive 與 trait C | 雙匯入加列舉測試 | 61.30% | 0 | 0 |
| proc_macro 短路徑 B | 合成結構 | 61.08% | 0 | 0 |
| MIR 常數函式 B | 四個合成函式 | 60.23% | 0 | 0 |
| Cranelift B | num.rs 的 bin_op_to_intcc 和 prelude 匯入 | 60.23% | 0 | 0 |
| metadata 混合匯入 | macho_is_arm64e 和六個匯入 | 61.02% | 0 | 0 |

metadata 的測資為 arm64e-apple、x86_64、外部🧑‍💻，結果為 true、false、false。Cranelift 依序測試 Eq、Ne、Lt、Le、Ge、Gt 的無號與有號組合，得到 0 0 1 1 6 2 9 5 7 3 8 4。原生報告 proven 13。完整 num.rs 仍遇到泛型函式，metadata.rs 尚有其他語法和依賴。整樹兩個架構輸出逐位元組一致，各 11 / 2,277。ARM64 共 170 項測試和 Bun 嚴格型別檢查通過。

### rustc_parse 的 Unicode 群組匯入

已連接完整 rustc_ast/src/util/unicode.rs 與 rustc_parse/src/lexer/mod.rs 的一條原始 use 和兩個呼叫。測試用兩個函式包住呼叫，尚未翻完 lexer。解析器沿匯入和別名找到 `const ...: &[char]`，確認字元引數後，將 `.contains(&c)` 轉成 `.includes(c)`。區域遮蔽或無法確認型別時停止。

保留相容層匯入的片段相似度為 55.23%。僅在原方案低於門檻、全部函式簽名可替換且函式本體不使用相容層時，才嘗試原生 string、boolean，達標才採用。這次為 60.46%。ARM64 Native AOT proven 8、unknown 0、guarded 0、causes 0。ARM64 與 QEMU x64 的 Bun 都得到 false true false true false。兩個目標的測試遍歷 U+2000 到 U+2FFF，混入中文與 emoji，兩種呼叫皆命中相同九個控制字元。整樹輸出仍為 11 / 2,277，兩架構各自與前版逐位元組一致。

### 公開重匯出常數列舉函式

已修正 `pub use` 透過尚未翻完的上層模組轉出箭頭函式時遺失路徑的問題。Bun 確認執行期匯出後，額外接受翻譯器產生的零參數列舉投影，要求回傳型別路徑與右側列舉一致。測試排除一般數字常數、純型別與列舉不符的情況。

以測試 crate 的私有模組包住四個 MIR 合成函式，搭配上游 rustc_middle 等來源和 `pub use hidden::*`。四條公開路徑由翻譯器產生。函式來源相似度 60.23%，ARM64 和 QEMU x64 的 Bun、ARM64 Native AOT 都輸出 3 0 1 1，causes 0，unknown 0。全套 172 項測試及嚴格型別檢查通過。

### 切片中的匯入型別與公開結構

切片元素現在會遞迴解析型別，支援同檔案宣告、匯入、字串借用和 tuple。tuple 切片的兩層都保留唯讀，未解析的元素仍會報錯。上游原有 8 個檔案停在切片入口，現在都能繼續分析，後續仍有 dyn、泛型、常數與方法等障礙。兩個架構的既有 11 份完整輸出未改變。

以 rustc_attr_parsing/src/template.rs 的 Symbol 匯入和完整 AttributeTemplate 宣告測試。初版 interface 相似度 35.53%。純型別結構可改用 declare class 和合併的 import type，保留 public 欄位，透過 `$static<[T]>` 表達靜態唯讀切片，實測 61.71%。這個型別不檢查 Rust 生命週期。Symbol 仍使用現有的字串相容定義。未達門檻的候選不採用。

自動產生的 rustc_attr_parsing::AttributeTemplate 路徑通過 Bun 嚴格檢查。改寫 one_of 元素和 list.push 都被拒絕。測試端以物件常值建立資料，ARM64、QEMU x64 和 ARM64 Native AOT 輸出相同的中文與 emoji，causes 0、unknown 0。此處型別在執行前已擦除。完整 template.rs 下一個障礙為 impl 中的 suggestions 方法。

### 同一個 compiler 模組的型別和執行期列舉

已解決 rustc_builtin_macros/src/autodiff.rs 的 rustc_ast 隱含匯入衝突。公開路徑可以同時轉送 AttrStyle 的數值列舉和已確認的型別。NormalAttr 和 Attribute 來自 rustc_ast::ast，AttrId 由 rustc_span 重匯出。型別宣告共用定義端的唯一識別，仍屬不透明型別，未提供建構或 clone。明確別名、跨 crate 重匯出、父層型別與子模組列舉、可見性、泛型與生命週期參數都有測試。增量更新只移除沒有其他使用者的路徑。

用上述三個型別作為測試函式參數，執行上游的 AttrStyle::Outer 指派，測得相似度 67.76%。測試端傳入未讀取的佔位物件。ARM64、QEMU x64 與 ARM64 Native AOT 都得到 0，causes 0、unknown 0。兩架構各 11 / 2,277 份完整翻譯與前版一致。整份 autodiff.rs 已進到結構初始化，尚未實作 AttrKind::Normal 的資料建構和 Attribute 的結構常值。

### 跨 crate 的字串切片常數

已讓匯入索引和常數翻譯共用切片型別辨識，涵蓋 `&[char]`、`&[&str]` 和明示的靜態借用。提供端的 `use Stability::*` 並未遮蔽 str，現在會查實際名稱，遇到同名型別或不明的外部 glob 則拒絕推定。測試包含原始字串、中文、emoji、換行、非字串參數和同名遮蔽。

取 rustc_target/src/target_features.rs 的 RUSTC_SPECIFIC_FEATURES 原始常數，以 readonly string[] 輸出，相似度 73.13%。rustc_codegen_ssa/src/target_features.rs 的兩處同形 contains 呼叫取一處測試，只匯入用到的常數並包成函式，片段相似度 66.51%。ARM64、QEMU x64 和 ARM64 Native AOT 對 crt-static、neon、sse、中文👩🏽‍💻 依序得到 true false false false，proven 1、unknown 0、causes 0。兩個架構完整輸出仍各 11 / 2,277。提供端接下來遇到 Stability 的帶資料列舉，整組 use 仍需要它。

### 匯入同一模組的 Stability 和 RUSTC_SPECIFIC_FEATURES

已連接 rustc_target 和 rustc_codegen_ssa 的 target_features.rs 片段。提供端保留 StableHash 與 Symbol 兩個依賴、實際的字串切片常數和完整 Stability 宣告。StableHash 使用 synstructure 展開後確認的 derive 身分，只產生型別宣告。Symbol 維持上游來源的不透明型別。使用端保留原始群組 use 和 contains 呼叫，另用測試函式建構四種變體。這些測試函式不屬於上游整檔翻譯。

| 提供端候選 | 相似度 | ARM64 Native AOT causes |
| --- | ---: | ---: |
| 數字索引鍵 `({ 1: v })` | 60.49% | 11 |
| 固定欄位 `({ v1: v })` | 60.00% | 0 |

採用固定欄位。無資料變體保留數值，單欄 tuple 保留 `Stability.Unstable(feature)`，具名資料用 `Stability.InternalOnly({ reason, target_modifier, hard_error })`。欄位編號依 Rust 宣告順序決定。使用端以 Variant 取得回傳型別的聯集，只有型別宣告的匯入則避免引用尚未生成的建構函式。多欄 tuple、顯式判別值和這種列舉的 match 解構仍未支援。

使用端測試片段相似度 60.23%。兩個目標都通過嚴格型別檢查。以測試字串代替尚未實作的 Symbol 實例，ARM64、QEMU x64、ARM64 Native AOT 皆輸出 `true false 0 中文👩🏽‍💻 中文👩🏽‍💻 中文🙌 true false`。完整測試呼叫報告 proven 1、unknown 0、guarded 0、causes 0。整份提供端下一個障礙是 impl Stability。

### 完整翻譯 rustc_borrowck/src/def_use.rs

已支援同一組 use 匯入外層 tuple 列舉及其內層列舉的窮舉 match。從宣告解析單欄型別與別名，追蹤 MIR 的 ty::Variance 到 rustc_type_ir。依原始順序以 v0、v1 等固定欄位存值，匹配時以變體名稱讀取。編譯時會拒絕缺漏、重複或引用錯誤內層列舉的分支。只有解析至 rustc_span::macros::bug 的字串常值呼叫使用相容層，拋出 Error 並保留訊息。尚未實作 rustc 的診斷環境、呼叫位置和格式化參數。

完整 def_use.rs 相似度 66.44%，visit.rs 四個依賴列舉的宣告片段 61.42%，Variance 宣告 92.19%。額外兩個來源檔只翻譯需要的宣告。首次翻譯、重複翻譯和整樹重建的 TS 一致。修正了整樹解析型別時將使用端本身誤認為提供端的問題。

23 種組合共 6 個 Def、12 個 Use、1 個 Drop、2 個 None、2 個 bug。測試也涵蓋 AscribeUserTy 的全部四種 Variance。ARM64、QEMU x64 及 ARM64 Native AOT 結果一致。以 e.message 讀取測試端捕捉到的例外產生 2 個 unknown-object，改用 String(e) 並保留兩條錯誤路徑後，proven 25、unknown 0、guarded 0、causes 0。預設整樹 8 份，提供 synstructure 時 11 份，完整依賴設定下兩架構均為 12 / 2,277。183 項測試及嚴格型別檢查通過。

### SSA 後端的 trait 匯入與公開轉送

已翻譯 rustc_codegen_ssa/src/traits 下的 coverageinfo.rs 和 declare.rs。前者若一律加上 `type:` 前綴，相似度只有 57.61%。對簽名中可直接解析的公開型別，改用原 Rust 路徑並自動產生 tsconfig 對應。涉及巨集展開的 DefId 仍保留前綴。兩檔共用同一份 Instance 宣告，整檔相似度各為 60.09% 和 64.35%。

以 interface 表達只有方法簽名的 trait，將借用接收者轉成 `this: this`。兩個 trait 可透過公開的 traits 模組轉送。Bun 會移除型別匯入和 this 參數。尚未涵蓋預設方法、關聯型別和實際後端實作。生命週期參數會檢查數量，未檢查借用規則。

測試後端使用兩個介面，驗證三次方法呼叫的參數順序及中文與 emoji。交換 Instance 與 CoverageKind 時嚴格檢查回報 TS2741。ARM64、QEMU x64 和 ARM64 Native AOT 輸出一致。AOT 的 proven 3、unknown 0、guarded 0、causes 0 衡量的是測試呼叫。整樹預設 10 份，提供 synstructure 時 13 份，完整依賴設定下兩架構均為 14 / 2,277。

### 跨模組保留 trait 簽名中的生命週期名稱

只有生命週期參數的 compiler 型別，在方法簽名中可保留為 TS 泛型。例如 `Instance<'tcx>` 會變成 `Instance<$tcx>`。產生的型別宣告會把標記放入原有的唯一符號欄位。沒有指定標記的既有呼叫端預設使用 unknown。這不檢查借用、存活區間或生命週期間的約束。帶一般型別參數的宣告仍沿用原本的處理方式。

coverageinfo.rs 和 declare.rs 相似度提高至 64.43% 和 66.46%。未宣告的生命週期名稱會在翻譯時被拒絕。嚴格檢查能拒絕將 Instance<"B"> 傳給要求 Instance<"A"> 的方法。相同標記的測試後端在 ARM64、QEMU x64、ARM64 Native AOT 結果一致，proven 3、unknown 0、guarded 0、causes 0。

### GCC 後端經由 SSA 公開路徑匯入 trait

已翻譯 rustc_codegen_gcc/src/coverageinfo.rs。只保留方法表並移除生命週期的候選約 52%。以泛型函式產生方法表，全用 import type 的版本為 59.15%。保留 trait 的顯式型別匯入，另外三個參數型別交由 Bun 移除，相似度為 60.78%。使用 Bun.Transpiler API 單獨轉 JS 時需要設定 trimUnusedImports。ARM64 和 QEMU x64 皆可在沒有其他輸出檔和 tsconfig 的目錄載入這份 TS。

目前支援獨立模組中單一、只帶生命週期參數的 impl，從匯入的 trait 介面檢查方法名、參數數量，並由 TS 檢查參數型別。只接受空白或註解的方法本體。上游 add_coverage 只有 FIXME，兩架構與 ARM64 Native AOT 皆回傳 undefined。AOT 報告 proven 0、unknown 0、guarded 0、causes 0，空呼叫可省略。尚未把方法表接到 Builder 實例，也未實作 GCC 插樁。

整樹預設 11 份，提供 synstructure 時 14 份，完整依賴設定下兩架構皆為 15 / 2,277。先翻譯 SSA 提供端後，GCC 的單檔更新與整樹翻譯結果一致。

### 透過模組匯入帶生命週期的 tuple struct

先前遇到帶生命週期的 tuple struct 時會丟棄其泛型資訊，導致無法在簽名使用 Ty 和 GenericArgs。現在保留宣告的參數數量和型別身分，私有欄位及建構子仍不會匯出。同步更新原本要求排除整個 Borrowed 型別的測試，改為精確比對不含私有欄位的宣告。

rustc_public 的 unstable/internal_cx/helpers.rs 經由 ty:: 路徑傳遞生命週期，相似度從 57.39% 提高至 65.87%。rustc_public_bridge 的 context/helpers.rs 原為 57.52%，省略泛型預設值後為 59.34%，讓 Bun 移除只用於型別的具名匯入後為 60.94%。兩份都使用同一套 compiler 型別解析。只提供生命週期的宣告允許以匿名參數選用預設值，混合時匿名位置使用 unknown。

兩組測試物件分別呼叫三個 new_from_args 和兩個橋接方法。ARM64、QEMU x64 和 ARM64 Native AOT 都保留參數及回傳值身分。AOT proven 各為 3、2，unknown、guarded 和 causes 均為 0。嚴格檢查在 GenericArgs 輸入與 Ty 輸出標記不符時分別回報 TS2345 和 TS2322。整樹預設 13 份，提供 synstructure 時 16 份，完整依賴設定下兩架構均為 17 / 2,277。

### 從 super 匯入只宣告關聯型別的父 trait

rustc_codegen_ssa 的 abi.rs 和 statics.rs 經由 super::BackendTypes 取得 backend.rs 的公開宣告。依照 Rust 的 use 和 pub use 追蹤定義後，抽出十個關聯型別，共用 BackendTypes.d.ts。Self::Value 轉成 `Self["Value"]`，由呼叫端的 Self 決定回傳型別。翻譯時會拒絕未知的關聯型別。Option<&str> 在這些簽名中使用 string | null。

ABI 的第一版額外宣告 usize 且使用 interface，相似度 51.85%。把 usize 與關聯型別放在同一份宣告，以泛型 type 表達方法和接收者，整份 abi.rs 為 60.74%，statics.rs 為 61.94%。BackendTypes 的宣告片段為 60.06%。只有這個片段納入輔助宣告，backend.rs 其餘部分尚未翻譯。現階段只接受一個純關聯型別的父 trait。Copy、Hash 等約束以預設為 unknown 的泛型參數保留名稱，未驗證 Rust trait 實作。

使用測試後端檢查 get_param、get_static、static_addr_of 和 codegen_static，包含 Unicode、空值和參數身分。把 Self 的 Value 從 string 改成 number 時，嚴格檢查回報 TS2322。ARM64、QEMU x64 與 ARM64 Native AOT 皆輸出 `arg3 static 靜態📦 none` 及 `true`。測試程式的 AOT proven 1、unknown 0、guarded 0、causes 0。整樹預設 15 份，提供 synstructure 時 18 份，完整依賴設定下兩架構均為 19 / 2,277。

### SSA 常數建構與同名 Scalar 匯入

已完整翻譯 rustc_codegen_ssa/src/traits/consts.rs。初版使用定義端的完整路徑並在本地宣告 Option，相似度 60.05%。使用 Rust 公開匯入路徑並從共用相容層匯入 Option 後為 60.78%。保留 `use rustc_abi as abi` 的名稱空間，讓 `abi.Scalar` 和 MIR 的 `Scalar` 具有不同的型別身分。MIR 列舉的預設參數在定義端解析，經由 super 取得 CtfeProvenance，與顯式指定的宣告共用型別。交換兩個 Scalar 會得到 TS2741，傳入不同的泛型參數會得到 TS2345。目前預設值只接受可解析到無泛型公開 struct 的簡單名稱。

含轉送方法的 trait 產生抽象類別。翻譯器檢查被呼叫的方法、參數數量與 None 位置，保留 self 的方法呼叫並將 None 轉成 null。現階段只接受將方法參數或 None 直接傳給另一個方法的尾端呼叫。其餘方法交給具體後端。i64 與 u128 使用 bigint，尚未強制檢查數值範圍。

用測試後端繼承翻譯出的 scalar_to_backend，確認兩個物件的身分、字串「常數📦」、空 schema 和回傳值 42n，並傳遞 i64 最小值與 u128 最大值。ARM64、QEMU x64 和 ARM64 Native AOT 一致，AOT proven 1、unknown 0、guarded 0、causes 0。實際 LLVM 常數建構尚未接上。預設整樹 16 份，提供 synstructure 時 19 份，完整依賴設定下兩架構皆為 20 / 2,277。

對模組路徑上的列舉一律產生純型別宣告，會導致 entry.rs 的 sigpipe 無法取得 OnBrokenPipe 的變體，並讓增量翻譯留下不再需要的型別路徑。已將這條規則限於帶資料的列舉。ARM64、x64 與備援設定的匯入稽核聯集仍涵蓋 2,277 份來源，各設定均無解析失敗。此稽核檢查 Rust 名稱解析，完整執行仍取決於每個提供端的實作。

### 透過巢狀模組匯入 SSA intrinsic 的型別

rustc_codegen_ssa/src/traits/intrinsic.rs 同時使用 ty::Instance 與 ty::layout::TyAndLayout。現在會逐層驗證可見性並在產生的型別模組中以 `export type * as layout` 轉送，保留 `ty.layout.TyAndLayout`。模組改名時維持使用端名稱。增量更新會移除最後一位使用者已不再引用的子模組路徑，保留父模組的其他型別。

只保留一般型別參數時相似度為 59.39%。現在混合生命週期與型別的宣告依 Rust 順序接收參數，例如 `OperandRef<$tcx, Self["Value"]>`。在 trait 簽名以外尚未綁定的生命週期使用 unknown。父 trait 的 Self 放在生命週期之後，整檔達 61.32%。改動影響既有泛型宣告，升級時應重新產生整樹。提供鎖定的依賴後，單檔與整樹的 SSA 宣告一致。沒有套件來源時，SSA lib.types.d.ts 缺少巨集產生的 MemFlags 和 RetagFlags。

使用測試後端呼叫全部十個方法，包含中文、emoji、u64 最大值及選用參數。ARM64、QEMU x64、ARM64 Native AOT 輸出一致。AOT proven 2、unknown 0、guarded 0、causes 0。讓 OperandRef 或 TyAndLayout 使用不同的生命週期標記時，嚴格檢查回報 TS2345。此檔只宣告介面，LLVM intrinsic 的實際實作尚未翻譯。整樹預設 17 份，提供 synstructure 時 20 份，完整依賴設定下兩架構皆為 21 / 2,277。

### 在同一組 use 中匯入 self 與分散定義的型別

rustc_codegen_ssa/src/traits/misc.rs 透過 `use rustc_middle::ty::{self, Instance, Intrinsic, Ty}` 取得命名空間和三個型別。各型別分開匯入時相似度為 57.14%。現在使用共同的公開模組轉送已驗證的型別，並讓 ty::ExistentialTraitRef 使用相同的命名空間。PointerAuthSchema 和 Session 也共用 rustc_session 的型別模組。整檔達 62.06%。std::cell::RefCell 與 rustc_hash::FxHashMap 需要提供 library 和鎖定的套件原始碼，只產生型別宣告。

有關聯型別的 trait 若提供空白的預設方法，會保留可覆寫的方法本體。測試後端呼叫全部十一個方法，兩個預設方法均回傳 undefined，子類別也能覆寫。ARM64、QEMU x64 和 ARM64 Native AOT 結果一致。AOT proven 0、unknown 0、guarded 0、causes 0。此測試不衡量真實後端的虛函式表和雜湊操作。預設整樹 17 份，提供 synstructure 時 20 份，完整依賴設定下兩架構皆為 22 / 2,277。

### SSA 除錯資訊的泛型回呼與匯入

已整份翻譯 rustc_codegen_ssa/src/traits/debuginfo.rs，相似度 68.63%。從標準庫驗證 std::ops::Range 的轉送路徑，合併 rustc_span 的 BytePos、SourceFile、Span 與 Symbol。保留參數間的註解，將借用的 Option<Range<Size>> 表達為可為 null 的型別，FnAbi 依序接收生命週期與 Ty。

with_move_annotation 的預設實作接受一個泛型回呼，將 `f(self)` 轉成 `return f(this)`。目前接受單一無約束的方法型別參數，以及直接回傳 `FnOnce(&mut Self) -> R` 呼叫結果的形式。測試確認回呼只執行一次，保留接收者與回傳物件身分，例外也能傳出。指定 R 為 number 卻回傳字串時，嚴格檢查回報 TS2345。尚未實作 LLVM 除錯中繼資料生成。

ARM64、QEMU x64、ARM64 Native AOT 均輸出 true、42n 變數🦀、回傳📦。AOT proven 1、unknown 0、guarded 0、causes 0。完整依賴設定下兩架構皆為 23 / 2,277，預設與只提供 synstructure 時分別維持 17 和 20 份。

### 從尚未完整翻譯的模組匯入 trait

私有 `use …::*` 會先檢查同名遮蔽、可見性與歧義。若公開模組以原名重新匯出 trait，且定義檔已翻譯並確實匯出該名稱，便能透過公開路徑載入。impl 的 trait 與接收者會在萬用匯入解析後檢查。僅用於簽名的列舉沿用型別宣告，避免原檔其他方法的值引用引入多餘的執行期依賴。

測試採 LLVM mono_item.rs 的 `use rustc_codegen_ssa::traits::*;`、GCC mono_item.rs 的 CodegenCx 與兩個 predefine 方法簽名，方法本體留空。保留匯入順序後，片段相似度由 53.42% 提升至 60.25%。ARM64、QEMU x64 與 ARM64 Native AOT 呼叫兩個方法都得到 undefined。AOT proven 0、unknown 0、guarded 0、causes 0。若測試程式額外讀取兩個函式的 .length，AOT 會在測試程式報兩個 unknown-object，參數個數另由 Bun 單元測試檢查。

將 GCC coverageinfo.rs 原本的具名匯入實驗性改成萬用匯入只有 55.05%，不採用。上游原檔與現有輸出保持不變。兩個 mono_item.rs 的方法內容仍待支援，完整依賴設定下兩架構維持 23 / 2,277 份。

### SSA 組合語言操作數的泛型列舉與再匯出

已完整翻譯 rustc_codegen_ssa/src/traits/asm.rs。InlineAsmOperandRef 與 GlobalAsmOperandRef 沿用數字列舉，對應的 Value 型別用 Tagged 保存各變體的具名欄位。支援一個生命週期和可選的一個 `B: Trait + ?Sized` 參數。從匯入的 BackendTypes 驗證關聯型別，讓 `B::Value` 與 `B::BasicBlock` 分別對應後端指定的欄位型別。String 經 Rust 2024 標準前導模組追溯至 alloc，仍是未實作內部表示的型別宣告。

完整檔案使用顯式 import type 時相似度 59.74%。改用一般匯入並經 Bun.Transpiler 比對兩份輸出的 JavaScript 完全相同後，達到 60.49%。只有不需要執行期匯入的部分才允許這種縮寫。從 LLVM 端的私有萬用匯入可以取得 SSA 已翻好的泛型列舉與資料型別。若定義檔只有數字標籤而缺少公開的 Value 宣告，會拒絕轉送，避免同一路徑另建不相容的型別。

ARM64、QEMU x64 和 ARM64 Native AOT 經公開路徑匯入兩組操作數，輸出「標籤🦀 true」與「0 1 2 3 4 5 0 1」。AOT proven 0、unknown 0、guarded 0、causes 0。後端設定 BasicBlock 為 string 時，傳入 bigint 會得到 TS2322。測試涵蓋型別連接和標籤存取，LLVM 的組合語言產生方法仍待翻譯。

完整依賴設定下兩架構均為 24 / 2,277 份。只提供 compiler 或另加 synstructure 時缺少標準庫 String，分別維持 17 和 20 份。

### 跨 crate 匯入衍生的列舉預設方法

rustc_session/src/config.rs 的 parse_crate_types_from_list 透過 rustc_structures 的公開路徑呼叫 CrateType::default()。發現階段現在會保留有效的 derive(Default)。對已解析的具名匯入，只有無資料列舉且有唯一的 #[default] 變體才提供預設方法。列舉輔助模組使用 ES default export，呼叫端匯入為 CrateType$default 並保留零參數呼叫。實際回傳 Rlib。此做法尚未涵蓋手寫 Default 實作、其他 derive 路徑或區塊內遮蔽的名稱。

從原始檔抽取完整函式與原本的 use。支援的語法範圍是 Vec<String> 到 Result<Vec<T>, String> 的字串清單轉換，包含逐層 split、字串 match、單一字串捕捉的 format! 錯誤回傳，以及可選的去重。使用 JS 原生陣列與字串，Ok 和 Err 以 ok 欄位區分。完整 config.rs 尚有其他未翻譯語法。

| 實驗 | 相似度 | ARM64 Native AOT causes |
| --- | ---: | ---: |
| 列舉宣告和 namespace 預設方法 | 50.70% | 未採用 |
| 列舉宣告和 default export | 66.06% | 0 |
| 函式使用 for…of 直接遍歷 split 結果與具名匯入 | 62.94% | 2 |
| 函式使用索引讀取 split 結果與預設匯入 | 60.70% | 0 |

AOT 指出內層迭代有 builtin-property 和 checked-result。保留外層 for…of，內層只分割一次並以索引讀取。最終 proven 5、unknown 0、guarded 0。ARM64、QEMU x64 和 ARM64 Native AOT 對全部八種輸入名稱回傳相同的七個值，lib 與 rlib 只保留第一個。空陣列回傳成功，錯誤輸入「錯誤🦀」會保留在原始錯誤訊息。完整依賴設定仍為 24 / 2,277 份。

### 選項解析模組的兩層萬用匯入

rustc_session/src/options.rs 先以 `use crate::config::*` 匯入列舉，內層 parse 再用 `pub(crate) use super::*`。先前解析器會將父模組私有的名稱當成必須公開給整個 crate，導致子模組不能使用。現在限制範圍的萬用匯入保留原項目較窄的可見性。測試證實 options 內可見的 FunctionReturn 不能經 parse 對 session 兄弟模組公開。

抽取上游兩個 use 和 parse 中七個完整函式，涵蓋 Polonius、Strip、DebugInfo、DebugInfoCompression、MirStripDebugInfo、FunctionReturn、MirIncludeSpans。自動產生的 rustc_session/config 路徑只轉送七個列舉。函式接收 `mut<T>`，以物件的 value 欄位反映原本的 `*slot` 寫入。Some 保留非空值，None 對應 null。無效字串回傳 false 且不修改原值。

| 片段的 TS 表達方式 | 相似度 | ARM64 Native AOT causes | unknown |
| --- | ---: | ---: | ---: |
| namespace 和單元素陣列 | 62.15% | 22 | 7 |
| namespace 和 value 欄位 | 60.45% | 0 | 7 |
| 靜態 class 方法和 value 欄位 | 60.76% | 0 | 0 |
| 物件方法和 value 欄位 | 61.15% | 0 | 0 |

陣列版的原因是 checked-element。選用物件方法，AOT proven 0、guarded 0、unknown 0、causes 0。29 種輸入各呼叫七個解析函式，ARM64、QEMU x64 和 ARM64 Native AOT 的輸出一致。

目前物件方法輸出只涵蓋父模組由私有匯入和一個行內子模組組成，子模組經 super 萬用匯入讀取無資料列舉，並且只含符合此語法的獨立函式。尚未翻譯整份 options.rs。完整依賴設定下兩架構均維持 24 / 2,277 份。

### 萬用匯入的列舉預設值與 Vec

具名匯入優先於萬用匯入。多個萬用匯入若提供不同的同名列舉，使用時回報衝突。檢查標準前奏名稱時也會檢查可見的萬用匯入，避免誤用內建型別。

對有明確 #[default] 成員且衍生 Default 的無資料列舉，支援 derive 和 derive_const。若額外匯出預設函式會讓短列舉低於相似度門檻，便在呼叫端以已確認的列舉綁定建立函式，保留呼叫形式。另用 Vec<T> 型別別名保留 Rust 容器名稱。

| rustc_session/src/config.rs 的 parse_crate_types_from_list 片段 | 相似度 | ARM64 Native AOT causes |
| --- | ---: | ---: |
| 上游具名匯入 | 62.54% | 0 |
| 測試改用萬用匯入 | 61.55% | 0 |

兩版產生相同 TS，AOT proven 5、unknown 0、guarded 0。另以測試函式驗證 FunctionReturn、MirIncludeSpans 和 RtsanSetting 的預設值，ARM64、QEMU x64 及 ARM64 Native AOT 均輸出 0 2 0 2 2，causes 0。這些測試函式只驗證匯入與預設值，尚未涵蓋 options! 巨集展開。

全樹具名匯入稽核結果與前一階段一致，涵蓋 2,277 份。完整依賴設定下兩架構均可翻譯 24 份完整檔案。

### 巨集型別參數與 hooks::Providers

rustc_middle/src/hooks.rs 的 declare_hooks! 使用 `$V:ty;`。先前比對器只讀到回傳型別的第一個識別字，導致整個巨集規則未命中，util/mod.rs 也就無法解析 crate::hooks::Providers。現在會辨認分號結尾或以分號分隔的型別，跳過巢狀泛型、函式參數與陣列長度中的分隔符號，遇到多餘的頂層逗號則拒絕比對。

ARM64 和 x64 的完整建置都已解析到 hooks.rs 內的結構體。util/mod.rs 下一個阻礙是 util/bug.rs 尚未翻譯。兩架構仍各輸出 24 份完整檔案，既有 TS 內容未變。這一階段只修正匯入索引，沒有新增可執行的 hooks 輸出。另重跑萬用匯入版 parse_crate_types_from_list 作為回歸測試，ARM64 Native AOT causes 0。

### 同模組的巨集型別與欄位 cfg

rustc_span/src/def_id.rs 的 StableCrateIdMap 先引用 CrateNum，後面才由 newtype_index! 宣告它。翻譯片段現在會先展開模組索引中的宣告，核對來源、泛型和生命週期，為未包含在片段中的公開 struct 共用原模組的 .types.d.ts。這些型別沒有執行期值，若同時用於值運算就拒絕翻譯。無泛型的具名 struct 也會先依 cfg 篩選欄位，避免載入停用分支的依賴。

驗證片段取自 StableCrateIdMap、DefId 和 LocalDefId 三份完整宣告，保留所需的 Unhasher 與 BuildHasherDefault，從原本 std::hash 群組移除其他實作才使用的 Hash、Hasher。逐一匯入時相似度 49.53%。改由同目錄的 @def_id.d.ts 轉送經過解析的型別，將 indexmap 限於別名右側的 import 型別後，相似度為 60.20%。自動產生的宣告檔保留原始型別身分，嚴格檢查會以 TS2322 拒絕將 DefIndex 指派給 CrateNum。

此片段只輸出型別。另寫測試程式讀取兩個欄位，ARM64、QEMU x64、ARM64 Native AOT 皆輸出 5 7，AOT causes 0。這不涵蓋 newtype_index! 的建構函式或方法。完整 def_id.rs 仍停在巨集呼叫，rustc_hir_id/src/definitions.rs 已通過欄位 cfg，下一步需要支援私有欄位。具名匯入稽核結果未變，兩架構各可翻譯 24 / 2,277 份完整檔案。

### newtype_index! 的執行期匯入與公開轉送

先前以 class 表示索引時，同值物件不相等，AOT 也有 static-field 提示。現在使用帶有原始模組路徑標記的 number，與型別宣告共用身分。只有已驗證的 rustc_index_macros::newtype_index 展開能提供這個實作。比對第一個 inherent impl、整數上限和巨集常數，並從同模組讀取直接引用 MAX 或 ZERO 的公開常數。

支援具名匯入、改名及公開轉送。只有匯出集合完全一致時才使用 export *。from_u16、from_u32、from_usize 保留建構呼叫，並檢查負數、非整數、位寬和巨集上限。數字本身沒有 Rust 的方法，已確認型別的函式參數會將 `value.index()` 改為 `DefIndex.index(value)`，as_u32 和 as_usize 同理。這維持數字比較與 Map 鍵的行為。未支援任意表達式的接收者、額外的 trait 或同檔後續 impl。

| 相似度量測範圍 | 相似度 |
| --- | ---: |
| rustc_ast/src/ast.rs 的原始 NodeId 三項公開轉送 | 71.62% |
| NodeId 展開及 DUMMY_NODE_ID | 61.36% |
| CrateNum 展開及 LOCAL_CRATE | 61.14% |
| DefIndex 展開 | 60.75% |
| FieldIdx 展開 | 60.43% |
| SplitPointIndex 展開 | 60.00% |
| 含改名、建構與取值的測試用 Rust 函式 | 65.04% |

展開的比較範圍是結構、巨集常數與第一個 inherent impl。這些數字只代表列出的片段。直接初始化 MAX、ZERO 時有 4 個 unknown-object。將已檢查的值用 >>> 0 明確轉為無號整數後，五種索引合併測試的 ARM64 Native AOT causes 0、unknown 32、guarded 0、proven 8。ARM64、QEMU x64 與 ARM64 Native AOT 輸出一致，19 次非法輸入全數拒絕。另確認不同索引型別之間的指派會觸發 TS2322。

完整依賴建置兩架構仍各通過 24 / 2,277 份，更新三份宣告檔內的六個索引型別。完整 def_id.rs 的同檔巨集呼叫尚待處理。

### 同檔 newtype_index! 與跨檔轉送共用實作

模組頂層會先找出公開的索引宣告，因此先出現的型別、常數和函式也能使用後方巨集建立的名稱。比對已解析的程序巨集、原始呼叫路徑和輸入 token，只有相符的展開才會產生匯入。修改呼叫路徑、常數內容或重複宣告都會拒絕翻譯。

本地匯入路徑由翻譯器自動寫進 tsconfig.json。若另一模組已使用同一個巨集和索引名稱，會加上定義模組路徑以區分來源。直接宣告與跨檔轉送共用同一份 .index.ts。先翻譯定義或先翻譯轉送都得到相同的 NodeId 物件與常數值。

| 未展開的上游原始片段 | 相似度 |
| --- | ---: |
| rustc_span/src/def_id.rs 的 CrateNum 呼叫與 LOCAL_CRATE | 61.48% |
| rustc_ast/src/node_id.rs 的 NodeId 呼叫與 DUMMY_NODE_ID | 60.81% |
| rustc_ast/src/ast.rs 的 NodeId 公開轉送 | 71.62% |

這次只取出各自的巨集呼叫和常數，未納入中間的 trait 實作。ARM64、QEMU x64 和 ARM64 Native AOT 的執行結果一致，19 次非法輸入全數拒絕。AOT causes 0、unknown 17、guarded 0、proven 5。完整建置仍為兩架構各 24 / 2,277 份，def_id.rs 與 node_id.rs 下一個未支援項目分別為 ContextOrd 和 StableHash 的 impl。尚未支援私有索引或函式內的巨集宣告。

### 索引型別的關聯常數與公開路徑

索引型別除了巨集本身的 MAX 與 ZERO，也可以在後續的 inherent impl 定義公開常數。現在會依定義模組和型別尋找常數，支援直接引用 MAX、ZERO 及 from_u32 的整數常值。公開常數在同一份 .index.ts 的第二段 namespace 裡初始化。本地 impl 必須逐項符合已驗證的宣告，遇到額外方法、變更內容或重複常數就停止。私有常數與 trait 常數不會公開，Rust 也不能直接用 use 匯入這些關聯常數。

已確認的公開型別路徑會以斜線分隔並寫入 tsconfig.json。例如 `rustc_middle/ty/UniverseIndex` 對應 rustc_type_ir 的索引實作。五個測試函式合併後的相似度從使用定義路徑時的 56.79% 提高到 61.51%。

| 巨集展開與公開常數對應的提供端片段 | 相似度 |
| --- | ---: |
| FieldIdx::ONE | 60.95% |
| ItemLocalId::INVALID | 60.90% |
| DepNodeIndex::FOREVER_RED_NODE | 61.19% |
| UniverseIndex::ROOT | 61.13% |
| LocalExpnId::ROOT | 60.33% |

上表比較巨集展開的結構、第一個 inherent impl 及後續公開常數，排除其他方法和私有項目。消費端為測試用 Rust 函式。ARM64、QEMU x64 和 ARM64 Native AOT 都輸出 1 4294967040 1 0 0，AOT proven 5、unknown 0、guarded 0、causes 0。完整建置仍為兩架構各 24 / 2,277 份。rustc_abi/src/layout.rs 已通過 FieldIdx::ONE 和 VariantIdx 的宣告，下一個障礙是 absent 的泛型參數。

### 私有萬用匯入中的 MIR 索引型別

rustc_mir_build/src/builder/custom/parse.rs 同時使用 mir::*、thir::*，透過前者呼叫 BasicBlock::from_usize 並讀取 Local::ZERO。現在索引型別和列舉共用萬用匯入的可見性與歧義檢查。明確匯入和本地宣告優先。只有讀取關聯常數或呼叫索引方法時也會保留執行期匯入。產生的模組依使用者合併轉送，在增量更新時只清除無人使用的名稱。

合成測試沿用上述兩條 use，加入索引方法和公開的 TEMP_BLOCK。逐一匯入相似度 56.87%，合併成 rustc_middle/mir 後為 60.88%。ARM64、QEMU x64 與 ARM64 Native AOT 都輸出 42 0 4294967040。AOT proven 2、unknown 4、guarded 0、causes 0。完整雙架構建置各 24 / 2,277，匯入稽核結果與上一階段逐位元組相同。

限制仍有兩項。coverage/tests.rs 的 TEMP_BLOCK 原本是私有常數，項目翻譯仍要求公開宣告。另在合成測試追加回傳 START_BLOCK 和 RETURN_PLACE 的兩個短函式時，相似度降到 57.69%，改用箭頭函式的實驗最高 59.70%。這個加長版本仍受 60% 門檻阻擋。

### 私有常數使用萬用匯入的索引型別

已支援上節提到的私有 TEMP_BLOCK。模組的私有 const 與公開 const 共用型別、成員與數值範圍檢查，輸出時保留私有可見性。若整份檔案無其他 import 或 export，就加入 `export {};`，避免 TypeScript 把私有名稱放進全域作用域。

從 rustc_mir_transform/src/coverage/tests.rs 擷取原本的 mir::* 及 TEMP_BLOCK 兩行，在測試組態下相似度 65.06%。加入讀取該常數的測試函式後為 65.97%。ARM64 和 QEMU x64 都讀到 4294967040，Bun 的模組匯出沒有 TEMP_BLOCK。ARM64 Native AOT 的初次測試因測試程式使用 in 檢查模組物件，回報一次 unknown-object。保留執行期可見性測試，另以 keyof 在編譯期檢查相同條件，翻譯結果不變，AOT proven 1、unknown 0、guarded 0、causes 0。

完整雙架構建置仍各 24 / 2,277 份。該測試檔後續還有私有 MockBlocks 結構，另抽取 bcb 函式和 super::graph::{self, BasicCoverageBlock} 時，self 仍要求載入尚未翻譯的 graph.rs。

### 群組匯入的 self 與同模組轉送的索引型別

在 rustc_mir_transform/src/coverage/tests.rs 的片段中，`use super::graph::{self, BasicCoverageBlock}` 透過 graph.rs 的 pub(crate) use 取得 rustc_middle 定義的索引。現在會先解析整組路徑並檢查可見性、名稱衝突。若同 crate 內的模組未完成翻譯，且私有 self 名稱未在該宣告外出現，就能只轉送已驗證的索引成員。已翻譯模組、公開 self 和其他地方仍使用模組名稱的情況會保留正常的模組檢查。

擷取上游的 mir::*、graph 群組匯入、bcb 和 TEMP_BLOCK，透過 ./graph.enums 轉送 BasicCoverageBlock 及相容層的 type u32，保留 Rust 的匯入順序與型別拼法。片段相似度 61.99%。加入兩個測試函式後為 64.57%，ARM64、QEMU x64 及 ARM64 Native AOT 都得到 37 和 4294967040，TEMP_BLOCK 仍為私有。Native AOT 的 proven 為 3、unknown 為 1、guarded 與 causes 皆為 0。

完整檔案後段仍使用 graph::CoverageGraph 和 from_mir，目前不能只靠索引成員處理這些引用。雙架構整樹翻譯各 24 / 2,277 份。

### 同 crate 的型別匯入與群組 self

rustc_mir_transform 的 coverage/graph.rs 將 CoverageGraph 宣告為 pub(crate)。同一 crate 的私有 use 現在可以直接匯入這類型別，也能在簽名使用 graph::CoverageGraph。具名匯入和模組路徑共用同一份不透明型別宣告。跨 crate 的引用、私有項目和超出可見範圍的重新匯出仍會被拒絕。

群組 self 只用於型別時，能和同組的索引型別放在同一行。crate 內部的型別路徑使用 crate-types/，混合列舉或索引時另產生 .crate.enums.ts，避免把內部型別混入其他 crate 共用的公開模組。以相同來源增量切換有無 graph 型別引用，tsconfig.json 會移除失效的路徑並在再次引用時恢復。

沿用上節的原始片段，加入測試函式 borrow_graph，參數和回傳型別都是 &graph::CoverageGraph。分開匯入時為 47.94%，共用公開模組時為 64.84%，分開內外部模組後採用的版本為 63.61%。ARM64、QEMU x64 和 ARM64 Native AOT 都保留輸入物件身分。AOT proven 2、unknown 0、guarded 0、causes 0。再加入 bcb 與 TEMP_BLOCK 的測試函式後為 65.17%，三種執行方式均回傳 true、37、4294967040。此時 AOT proven 3、unknown 1、guarded 0、causes 0。

此階段支援型別傳遞。測試傳入不透明物件，尚未實作 CoverageGraph 的欄位或 from_mir 建構流程。雙架構完整建置仍各 24 / 2,277 份。

### SSA 後端關聯型別、合併匯入與 Option tuple

rustc_codegen_ssa/src/traits/type_.rs 的 BaseTypeCodegenMethods 使用 BackendTypes 提供的關聯型別。vector_element_type 和 vector_length 都先呼叫 vector_element_type_and_length，再用 Option::map 取出其中一個欄位。翻譯器會檢查轉送參數、回傳的 tuple 長度、選取欄位與回傳型別。以 `?.[0] ?? null` 和 `?.[1] ?? null` 保留數值零與 None 的差異，也只呼叫來源方法一次。

測試保留完整 BaseTypeCodegenMethods 和所需的 AddressSpace、Float、BackendTypes 匯入。第一版 56.39%，將 this 參數改用 Self 與多型 this 的交集，保留借用切片的 readonly 並用一般 tuple 表示 Option 內的自有值。若個別匯入仍未達門檻，就試用同目錄的 @type_.d.ts 合併轉送型別。最終片段達 60.01%。tsconfig.json 也會追蹤宣告檔間接引用的 @rc2ts/compat。再納入 LayoutTypeCodegenMethods 和 TypeMembershipCodegenMethods 及所需匯入後達 63.16%，這一版可直接保留個別匯入。

測試最初手動從 prototype 取出方法，Native AOT 在測試程式回報兩個 unknown-object。改用繼承抽象類別的測試後端，兩份片段皆通過嚴格檢查，ARM64、QEMU x64 和 ARM64 Native AOT 皆輸出 7、3n、0、0n、null、null，來源方法共呼叫六次。AOT proven 2、unknown 0、guarded 0、causes 0。測試後端提供 tuple，尚未呼叫 LLVM。

整份 type_.rs 下一個障礙是 DerivedTypeCodegenMethods 同時繼承本地和匯入的多個 trait。另試排了 rustc_codegen_gcc/tests/hello-world 的兩份測試來源及 rustc_type_ir/src/intern/mod.rs，試排結果均未達 60%，未採用。

### SSA 多重父 trait 與方法內的列舉匯入

在 `rustc_codegen_ssa/src/traits/type_.rs` 中，`DerivedTypeCodegenMethods` 同時依賴四個父 trait。翻譯器用 `extends` 繼承同檔的 `BaseTypeCodegenMethods`，確認已翻譯的 `MiscCodegenMethods` 使用同一份 `BackendTypes`，再從宣告所在的模組解析 `HasTyCtxt`、`HasTypingEnv` 和上層的 `HasDataLayout`。後三者只產生型別宣告，目前限於無額外參數、回傳具名型別的 `&self` 方法。

`type_from_integer` 和 `type_from_float` 在方法內分別匯入 `Integer::*` 和 `Float::*`。翻譯時會檢查 match 是否漏掉或重複變體，以及各分支呼叫的父方法是否接受零個額外參數並回傳所需型別。測試片段包含這兩個方法、完整的 BaseTypeCodegenMethods、LayoutTypeCodegenMethods、TypeMembershipCodegenMethods 和必要的匯入。分開匯入時相似度為 59.50%，保留兩個列舉的執行期匯入，將純型別匯入合併到 `@type_.d.ts` 後達 60.50%。

ARM64 和 QEMU x64 的測試後端均通過嚴格型別檢查，五個整數及七個浮點數分支都呼叫預期的方法。ARM64 Native AOT 的 proven 為 14，unknown、guarded、causes 均為 0。測試後端回傳識別值，尚未呼叫 LLVM。整份檔案仍需處理 `type_int` 中的 `match &self.sess().target.c_int` 等語法。

### SSA 跨模組欄位、Deref 和 Ty 查詢方法

`type_int` 中的 `self.sess().target.c_int` 經過兩次自動解參考。從已匯入的父 trait 找到 `sess()` 的回傳型別，再依各模組的公開欄位及 `std::ops::Deref` 或 `core::ops::Deref` 宣告取得 `early_sess.target.options.c_int`。目前只辨識直接借用單一公開欄位的 Deref 實作。遇到同名欄位會先檢查本身，遇到循環或與 match 所用列舉不同的型別就停止。產生的 Session 型別在原有型別上補足唯讀欄位。

`type_needs_drop`、`type_is_sized` 和 `type_is_freeze` 會呼叫 `Ty` 的方法。翻譯器會在型別所在模組與直接子模組搜尋公開的布林查詢方法，透過 `use` 驗證實作對象及參數型別與父 trait 存取方法的回傳型別相符。測試使用 `rustc_middle/src/ty/util.rs` 的簽名，方法實作由測試後端提供，尚未翻譯這些查詢的內部邏輯。

沿用上一階段片段，加上 `type_int`、三個 Ty 查詢方法和 `rustc_span::bug`。直接讀取 `Integer[int]` 的版本相似度 60.42%，Native AOT 回報一個 computed-name。改用依宣告順序產生的名稱陣列，只適用於未指定判別值的無資料列舉。片段相似度 60.09%，兩種架構的嚴格檢查通過，ARM64、QEMU x64 及 ARM64 Native AOT 結果一致。I16、I32 呼叫對應方法，I8、I64、I128 的錯誤訊息保留變體名稱。額外測試 I128 時，測試程式改用 String(error) 印出例外，避開直接讀取 error.message 造成的 caught-exception。包含這條錯誤路徑的 AOT 結果為 proven 20、unknown 0、guarded 0、causes 0。

完整 type_.rs 已前進到 type_from_primitive。下一步要解析 Primitive::* 的 Bool、Int(Integer, Signedness)、Float(Float) 及 Pointer(AddressSpace)，其中 Int 有兩個欄位。

### 混合列舉的區塊匯入與多欄位 tuple

`rustc_codegen_ssa/src/traits/type_.rs` 的 `use Primitive::*` 同時匯入無資料的 Bool、雙欄位的 Int，以及單欄位的 Float 和 Pointer。翻譯器在列舉的宣告模組中解析每個欄位的型別，將具名標籤放在 tuple 的第一格。即使分支寫成 `Int(i, _)`，產生的型別仍為 `["Int", Integer, Signedness]`。Float 在此區塊是變體，外層同名的列舉仍可正常使用。方法轉送會檢查綁定位置、參數與回傳型別，以及是否漏掉或重複變體。

`Primitive` 宣告本身的相似度為 64.95%，不含輔助宣告檔中的依賴匯入。使用完整 BaseTypeCodegenMethods、DerivedTypeCodegenMethods、LayoutTypeCodegenMethods、TypeMembershipCodegenMethods 和所需匯入測試。單獨加入 type_from_primitive 的初版直接用索引讀欄位，片段為 59.10%。保留 address_space 解構綁定、將 Session 的 c_int 直接連到既有 Integer 宣告，並一起翻譯 type_from_scalar 後，四個 trait 的片段為 60.06%。Scalar 的公開方法會依原始 impl 核對簽名，保留 `s.primitive()` 呼叫。產生的型別宣告只涵蓋使用到的方法，尚未實作 Scalar 本身，也尚未支援所有 tuple 建構式。

兩種架構的嚴格檢查通過。ARM64、QEMU x64 和 ARM64 Native AOT 的測試後端對 Bool、Int、Float、Pointer 分別回傳 8、16、64、3，另由 Scalar 測試物件提供 Int 變體。AOT proven 27、unknown 0、guarded 0、causes 0。回歸測試另驗證有號與無號整數、指標欄位物件身分、錯誤的綁定位置及不相符的存取方法。

整份 type_.rs 下一個障礙是同時宣告生命週期和型別參數的 impl<'tcx, T>，它會替滿足父 trait 約束的型別套用預設方法。

### SSA 型別後端整檔翻譯與泛型 impl 約束

完整翻譯 [type_.rs](compiler/rustc_codegen_ssa/src/traits/type_.rs) 至 [type_.ts](output/rustc_codegen_ssa/src/traits/type_.ts)，相似度 60.96%。這份檔案依賴已翻譯的 misc.rs。加入完整依賴後，ARM64 和 x64 各有 25 份完整翻譯，另有 2,252 份尚未完成。

這個空白 `impl<'tcx, T>` 只套用父 trait 的約束。翻譯器核對被實作的 trait、接收型別、生命週期和 where 列出的每一個父 trait，要求完整且沒有重複項目。產生的 DerivedTypeCodegenMethodsBounds 同時約束抽象類別及 TypeCodegenMethods 別名。後者以交集型別合併三組方法。測試後端繼承 DerivedTypeCodegenMethods 取得預設實作。嚴格檢查接受具備完整約束的後端，移除 typing_env 時回報 TS2344。尚未自動將預設方法加入任意已存在的類別。

ArgAbiBuilderMethods 解析 ArgAbi 和同 crate 的 PlaceRef，將可變的 usize 借用表示成相容層的 mut<usize>。兩個 x87 預設方法保留輸入的物件身分與負零。store_fn_arg 和 store_arg 仍是抽象方法。測試後端提供 Ty 查詢與 Scalar 存取方法，尚未串接 LLVM。

用兩份乾淨重建的輸出測試，ARM64、QEMU x64 及 ARM64 Native AOT 執行結果一致，包含 x87 預設方法、列舉分支、I128 錯誤路徑與向量欄位投影。Native AOT proven 27、unknown 0、guarded 0、causes 0。

### 跨模組轉送 trait 別名與執行期類別

`type_.ts` 已匯出 TypeCodegenMethods，但產生 tsconfig 的步驟原先只辨識 interface、抽象類別和部分物件型別。現在會從 Rust trait 別名讀取相同生命週期下的本地成員，核對 TS 交集型別及額外的 Self 約束，再登記 `rustc_codegen_ssa::traits::TypeCodegenMethods`。若轉送的類別缺少公開匯出，或交集缺少成員，就拒絕該組轉送。

測試取自 traits/mod.rs 的 `mod type_;` 與完整的六項 `pub use self::type_::{…}`，相似度 72.99%。TypeCodegenMethods 和 LayoutTypeCodegenMethods 只轉送型別，另外四個抽象類別可在執行期取得。用相同六項建立跨 crate 轉送測試時，若以第一個項目的完整公開路徑代表整組，相似度僅 57.08%。改用 tsconfig 的 `rustc_codegen_ssa/traits/@type_` 後達 61.73%。此路徑只供已通過 Rust 可見性檢查的群組使用，Rust 仍無法直接匯入私有子模組。單項和較短的兩項試排分別為 58.54% 和 34.02%，未寫入 output。

在測試中另翻譯上層的轉送片段後，跨 crate 使用公開模組路徑，相似度 63.68%。若只增量更新上層，tsconfig 會先將舊使用端的群組路徑改指上層，待使用端重新翻譯後清除。兩種路徑在 ARM64 和 QEMU x64 執行結果一致，兩次 ARM64 Native AOT 都是 proven 27、unknown 0、guarded 0、causes 0。整份 traits/mod.rs 的 CodegenObject 和 CodegenMethods 仍有未支援的約束，跨 crate 測試沒有取代 LLVM 的實際來源。

### 標準庫的同名 trait、巨集與 CodegenObject

`core/src/marker.rs` 同時宣告 Copy trait 和 Copy 巨集。原本後出現的巨集會取代型別查找所需的 trait。現在將兩個宣告分開保存，型別查找取得 trait，巨集查找仍可使用同名巨集。回歸測試涵蓋兩種宣告順序、模組及項目改名、停用隱含 prelude、錯誤的型別種類與泛型參數。

在 `traits/mod.rs` 中，Copy 沿著 crate edition 的標準 prelude 解析，fmt::Debug 沿著 `use std::fmt` 解析。兩個公開路徑都指向 core 中各自的定義。產生的 `export type CodegenObject = Copy & fmt.Debug;` 以兩個獨立的 unique symbol 標記約束。Bun 嚴格檢查接受兩個標記的交集，僅有任一標記時回報 TS2344。這些標記只用於型別檢查，尚未推導任意 Rust 型別是否實作了這些 trait，也未提供 Debug 的格式化方法。

測試採用上游 consts、debuginfo、misc、statics、type_ 五個私有模組的 mod 宣告、公開轉送、標準庫匯入與完整 CodegenObject 別名。直接轉送可避免為沒有用到本地名稱的 pub use 重複列出 import 和 export。片段相似度 60.38%。ARM64 和 QEMU x64 執行結果一致，ARM64 Native AOT proven 27、unknown 0、guarded 0、causes 0。擴至十個已翻譯的子模組後，片段相似度 53.50%，未寫入 output。整份 mod.rs 另需處理 CodegenMethods 的 LayoutOfResult 和 FnAbiOfResult 約束，以及尚未翻譯的 backend、builder 和 write。

### CodegenMethods 的父 trait 關聯型別與循環匯入

已支援從匯入的 trait 組合別名，並沿直接父 trait 查找第一個關聯型別。解析器會比對限定條件、預設值與別名指定的 Rust 定義，包含巢狀型別、借用及生命週期。缺少借用、換錯生命週期、錯用同樣接受一個生命週期的型別或指定不存在的欄位都會停止。此路徑目前只處理具體預設值與單一生命週期，尚未支援任意關聯型別約束。

從 rustc_middle 的 LayoutOf 和 FnAbiOf 產生兩個及三個方法簽名。用端保留 LayoutOfResult 和 FnAbiOfResult 名稱，透過自動產生的 @mod.d.ts 取得已翻譯子模組的 trait 與後端約束。這五個方法只供型別檢查，尚未翻譯方法本體與錯誤處理。實測 Bun 嚴格檢查可從 CodegenMethods 取得 TyAndLayout 與含 Ty 的 FnAbi 回傳型別。

全樹重建曾因子模組查找 BackendTypes 時載入尚未完成的父模組，誤判七個檔案有循環依賴。現在已確認只需關聯型別宣告的匯入會直接讀取 Rust 定義。雙架構重建都恢復為 25 / 2277 個完整檔案，與前一版輸出逐檔相同。匯入稽核亦相同，兩個架構各有 73,010 筆 resolved 與 10,522 筆 expanded。

使用上游 traits/mod.rs 的 asm、consts、debuginfo、declare、statics、type_ 六個模組，包含其公開轉送、全部私有匯入及完整 CodegenObject 和 CodegenMethods 別名，片段相似度為 60.26%。測試後端透過這個入口執行既有方法，ARM64 Native AOT proven 27、unknown 0、guarded 0、causes 0，與 Bun 及 QEMU x64 執行結果一致。擴為十個已翻譯子模組的片段相似度為 57.72%，未採用。整檔仍缺 backend、builder 和 write 的實作，沒有把片段寫入 output。

### 轉送帶資料的 enum 與十個 SSA 子模組

已解決上一階段十個子模組的相似度問題。保留 Rust 的公開名稱清單，將 TypeScript 額外需要的 GlobalAsmOperandRefValue 和 InlineAsmOperandRefValue 集中到自動生成的 @mod.exports.d.ts。主模組只從這份限定名稱的宣告轉送型別，實際 enum 仍由 asm.ts 提供。若定義端缺少對應的資料型別，翻譯會停止。複合 trait 別名的公開型別匯入使用 Rust 路徑轉成斜線的名稱，例如 rustc_middle/ty/layout。自動生成的 tsconfig 會將它們對應到原本的型別定義。

取用 traits/mod.rs 中除 backend、builder、write 之外的全部內容，十個子模組片段相似度由 57.72% 提升至 60.14%，原六個子模組片段為 62.16%。相似度依原規則比較 Rust 與主 TS 檔，額外的 .d.ts 由嚴格型別檢查驗證。使用端可匯入兩個資料型別，執行時讀到 GlobalAsmOperandRef.Const 為 0、InlineAsmOperandRef.Label 為 5。ARM64 Native AOT proven 27、unknown 0、guarded 0、causes 0，結果與 Bun 和 QEMU x64 一致。兩個架構全樹輸出仍為 25 / 2277 個完整檔案，與上版逐檔一致。整個 mod.rs 仍等待三個子模組，尚未寫入 output。

### 複合 trait 別名的使用端驗證

已修正同一個 crate 內的 use super 會將 CodegenMethods 當成執行期值，以及跨 crate 的 pub use 無法轉送這個別名。讀取既有輸出時，使用端會回到定義所在的 Rust 模組，重新解析約束和匯入路徑，再比對輸出的型別宣告。驗證使用獨立的型別登記表，避免讀取舊檔時改動本次產生的 tsconfig。測試涵蓋省略 AsmCodegenMethods、換錯 layout 來源與改錯 FnAbiOfResult 三種錯誤。

保留 builder.rs 的九行 use super 與 OverflowOp，片段相似度 60.29%。複合別名所在的整組匯入使用 import type，其他同層匯入只有在 Bun 移除未用匯入後的 JavaScript 完全一致時才採用精簡寫法。跨 crate 測試將上游 type_ 的公開轉送群組加上 CodegenMethods，組成相似度 65.07% 的測試案例。此測試使用上一階段的十個子模組片段作為父模組，沒有將測試案例當作完整上游檔案輸出。

使用端透過轉送後的類別執行測試後端，並讀取 OverflowOp 的 Add、Sub、Mul，得到 0、1、2。兩個架構皆通過嚴格型別檢查。ARM64 Native AOT proven 27、unknown 0、guarded 0、causes 0，執行結果與 Bun、QEMU x64 一致。尚未完成父模組缺席時的複合別名匯入，BuilderMethods 的 CodegenCx 約束也尚未翻譯。

### 父模組尚未完成時的複合別名匯入

已解決上一階段 builder.rs 必須先有 traits/mod.ts 才能解析分組匯入的問題。遇到私有的 `use super::{CodegenMethods, StaticBuilderMethods}` 時，先查詢父模組是否已完成。若父模組仍在翻譯，這次型別查詢不會登記執行期循環依賴。已有父模組時，仍須通過既有的別名與來源比對。

當父模組缺席，翻譯器從原始 Rust 作用域重建別名，將所需宣告登記在使用端。自動產生的 @mod.d.ts 包含別名、後端約束與已驗證的子模組公開 trait。只有來自別名成員所在子模組且已確認匯出的同組 trait 才能一起取得。這條路徑不提供執行期值，也不會將未完成的模組偽裝成 mod.ts。測試涵蓋改名、移除必要定義以及父模組完成後重新翻譯，確認 tsconfig 的宣告使用紀錄會跟著更新。

以現有 output 為起點，未提供 mod.ts 的 builder.rs 九行 use super 與 OverflowOp 片段相似度 60.16%。提供父模組片段時為 60.29%。兩種情境皆通過嚴格型別檢查，ARM64 Native AOT proven 27、unknown 0、guarded 0、causes 0，執行結果與 Bun、QEMU x64 一致。全樹重建仍為 25 / 2277 個完整檔案，兩個架構與上一版輸出相同。尚未翻譯 BuilderMethods 本身的 CodegenCx 及方法。

另在暫存的 compiler 副本將 builder.rs 換成上述片段，以 ARM64 全樹流程測試。父模組因缺少 BuilderMethods 而停止時，builder.ts 仍通過輸出門檻。補入 Bun 型別參照後，暫存輸出通過嚴格型別檢查，@mod.d.ts 也與單檔增量翻譯逐位元相同。此實驗未改動專案的 compiler 或 output，也不計入完整檔案數。

### BuilderMethods 的 CodegenCx 與後端型別一致性

已解析 builder.rs 的 BuilderMethods 父 trait 清單、CodegenCx 宣告與從 build 到 br 的十個方法簽名。使用端先解析匯入的複合別名，再從其父 trait 定義取得關聯型別清單。此版支援逐項對應到同名 Self 成員的完整清單。重複、遺漏、指錯成員或使用其他後端來源都會停止。LayoutOf 與 FnAbiOf 的結果會與別名中已驗證的 Rust 定義及借用比對。Deref 透過 std 的公開路徑找到 core 的 trait，確認方法和 Target 宣告後保留 deref() 的回傳型別。Sized 透過 edition prelude 解析為標記。

生成的 Context 約束要求 CodegenCx 具備後端與 CodegenMethods 的方法。映射型別搭配泛型限制，檢查使用端和上下文的每個成員能否互相賦值。實測以相同的數字型別建立測試後端，Bun 嚴格檢查接受 build 的參數、cx 與 deref 的回傳型別。逐一將十個欄位改成字串後，ARM64 與 x64 產出的 TS 分別得到十個 TS2344。此處採用 TypeScript 結構型別規則，未實作 Rust 借用檢查。

測試片段保留相關匯入、OverflowOp、父 trait、完整 CodegenCx 和上述十個方法，未納入 ReturnSlot、未使用的外部型別及 br 之後的方法。依使用順序產生型別匯入的初版相似度為 59.46%，依 Rust 原始 use 順序排列後，缺少父模組時為 60.97%，提供十個子模組的父模組片段時為 60.99%。宣告在執行時會被移除。測試後端與 OverflowOp 在 ARM64 Native AOT 為 proven 27、unknown 0、guarded 0、causes 0，結果與 Bun、QEMU x64 一致。完整 builder.rs 仍停在泛型列舉 ReturnSlot。全樹兩個架構的 25 個完整輸出與前版相同。

### 泛型列舉 ReturnSlot 的跨 crate 匯入

已支援一個無資料變體搭配一個單欄位泛型變體，並可翻譯緊接在列舉後、以 matches! 判斷帶值變體的公開方法。用獨立標記區分 Direct 和 Indirect，後者即使帶入 0、false、null 或 undefined 仍保留原值。靜態欄位初始化在 Native AOT 產生一個 unknown-object 原因，改用靜態 getter 後歸零。每次讀取 Direct 都建立新物件，不能以 JS 物件身分比較變體。一般 match 解構尚未支援。

父模組尚未輸出時，跨 crate 測試透過 rustc_codegen_ssa::traits::ReturnSlot 解析到 builder.ts。翻譯器會核對來源宣告和實際匯出的類別，並在同時使用建構式和型別時保留泛型參數數量檢查。回歸測試涵蓋改名匯入、缺少方法、錯誤參數數量、遭修改的實作和 🦀 字串。

延續上一節的 builder.rs 片段，加入完整 ReturnSlot 與 impl，保留到 br 的方法和相關匯入。依 Rust use 排序，只有在 Bun 移除型別後的 JS 完全相同時才採用較短的匯入。缺少父模組時片段相似度為 60.06%，跨 crate 測試使用端為 63.56%。另提供十個子模組的父模組片段時，builder.rs 片段為 60.09%，此情境尚未包含 builder 的整組再匯出。兩組均通過嚴格型別檢查，ARM64 Native AOT proven 28、unknown 0、guarded 0、causes 0，執行結果與 Bun、QEMU x64 一致。全樹重建仍為 25 / 2277 個完整檔案，兩架構輸出與前版相同。完整 builder.rs 目前停在複合 trait 的預設方法 br_with_attrs。

### 複合 trait 的預設轉送方法和 UnrollAttr

已支援複合 trait 中直接呼叫先前宣告方法的預設實作。翻譯器核對接收者是否可變、參數名稱與型別、個數和回傳型別，再將被呼叫的方法和預設實作移到同一個抽象基底 Base。BuilderMethods 的交集型別保留 Base<Self>。現階段限於不依賴外層生命週期和 CodegenCx 的簡單轉送。透過 rustc_attr_ir 公開的 pub use data_structures::* 找到 UnrollAttr，tsconfig 直接指向 data_structures.types.d.ts。此處只使用唯讀切片型別，尚未產生該列舉的執行期建構式。

沿用前一節的上游片段並保留 UnrollAttr 匯入與完整 br_with_attrs，初版相似度為 58.43%。改由 @builder.d.ts 匯出隱含的 Sized、共用 Types 和包含 CodegenCx 約束的 Context 後，缺少父模組時達 60.10%，提供父模組片段時為 60.13%。將十個後端欄位逐一改成不相容的字串型別，兩架構各得到十個 TS2344。測試後端實際呼叫 br_with_attrs(42, []) 後，br 收到 42。兩組 ARM64 Native AOT 皆為 proven 28、unknown 0、guarded 0、causes 0，結果與 Bun、QEMU x64 一致。雙架構全樹輸出仍為 25 / 2277，完整 builder.rs 停在 br_with_phi 的 const N 泛型參數。

在暫存 compiler 副本中用上述片段替換 builder.rs 後，ARM64 全樹生成的 @builder.d.ts 與增量翻譯逐位元相同，builder.ts 只多出生成器標頭。補入 Bun 型別參照後 422 個檔案通過嚴格檢查。此測試未替換專案內的上游檔案，片段不計入完整輸出數量。

### br_with_phi 的常數參數、固定陣列與可變參照

複合 trait 的方法簽名已支援一個 const N: usize 參數，以及用該參數表示長度的陣列。以 TypeScript 的 const N extends usize 保留長度，透過 @builder.d.ts 從 @rc2ts/compat 再匯出 Fixed、Pair、mut 和 usize。Fixed 用空元組或非空元組讓 TS 推斷常值長度，並排除 number 和多個長度的聯集。此處以型別檢查長度，沒有加入執行期長度檢查。尚未處理一般常數運算式、任意數量的 const 參數和 Rust 借用檢查。

測試片段延伸到 cond_br，保留 br_with_phi 的註解和順序。用 JS 陣列表示兩欄元組時相似度 60.43%，測試後端在迴圈中同時讀取物件和數字，Native AOT 回報一個 unknown-object。陣列解構、for of 索引與一般索引迴圈都出現同樣原因。改用數字鍵物件時有七個原因。固定陣列中的兩欄元組改用 Pair 的 first 和 second 欄位，第一欄透過 mut 保留可變參照，直接讀取或具名解構都降至零。既有切片和其他元組的表示維持原樣。

缺少父模組時相似度為 60.37%，提供父模組片段時為 60.39%。兩組 ARM64 Native AOT 皆為 proven 30、guarded 0、unknown 0、causes 0。測試後端接收空陣列及兩筆資料，更新兩個參照為 7 和 9 並跳到指定目的地，結果與 Bun、QEMU x64 一致。此處翻譯的是方法宣告，測試用的後端實作為手寫 TS。兩架構的生成宣告各拒絕九組錯誤呼叫，涵蓋長度、動態陣列、長度聯集、元素及參照型別。暫存 compiler 副本換入片段後產生的 builder.ts 與 @builder.d.ts 除生成標頭外和增量版本一致，422 個檔案通過嚴格檢查。原始全樹仍為 25 / 2277 個完整檔案，下一個未支援的預設方法為 cond_br_with_expect。

### 跨父 trait 的 Option 條件轉送

已支援 cond_br_with_expect 使用的 if let Some 模式。翻譯器從直接父 trait 中找出唯一的同名方法，核對 Rust 接收者、關聯型別及 TS 宣告，再把簽名加入抽象基底。此處的 expect 來自 IntrinsicCallBuilderMethods。現在限於以布林值和原有關聯型別值為輸入、回傳同一關聯型別的父方法。被賦值的參數必須有 mut，Some 和 Option 必須可從 prelude 使用。Option 和 bool 經由 @builder.d.ts 匯入共用宣告。

上游片段延伸至 cond_br_with_expect。缺少父模組時相似度為 60.02%，提供父模組片段時為 60.04%。用 !== null 判斷後，None 跳過 expect，Some(false) 和 Some(true) 都會呼叫它，再將回傳值傳入 cond_br。測試後端刻意依提示回傳不同結果以確認轉送。父方法改成字串參數時，翻譯器會拒絕不符的匯出，錯誤的後端實作也分別收到 TS2416 和 TS2430。兩組 ARM64 Native AOT 皆為 proven 30、guarded 0、unknown 0、causes 0，結果與 Bun、QEMU x64 一致。

以片段替換暫存 compiler 副本中的 builder.rs 後，ARM64 全樹重建與增量生成的 builder.ts、@builder.d.ts 除標頭外相同，422 個檔案通過嚴格檢查。原始全樹仍為 25 / 2277 個完整檔案，下一個卡點是 switch 的 impl ExactSizeIterator。

### ExactSizeIterator 的標準庫來源與延遲 map

已支援 switch 和 switch_with_weights 使用的 impl ExactSizeIterator<Item = (...)>。依 crate 版次透過 prelude 找出 trait，核對 core::iter 的公開定義、Iterator 父 trait 和 len 的簽名。也支援直接改名匯入與模組別名。生成的 traits/std/prelude/rust_2024 透過實際來源路徑連到 @rc2ts/compat，測試確認同名的其他匯入不會取得這個實作。現階段只翻譯元組元素，以及 map 閉包依型別選取欄位和忽略欄位的形式。迭代器用 null 表示結束。

用同一個類別儲存不同的讀取及計數閉包時，獨立 AOT 測試出現 unknown-callee。改由 ArrayIter 讀取陣列、Mapped 延遲套用轉換並查詢來源剩餘長度，兩組整合測試均為 ARM64 Native AOT proven 35、guarded 0、unknown 0、causes 0。生成的預設方法直接呼叫 cases.map，交給測試後端時仍有兩筆資料，消費後剩餘長度依序為 1、0。u128 以 bigint 保留 2 的 120 次方加 2。Bun、原生執行檔與 QEMU x64 輸出相同。

片段延伸到 switch_with_weights，缺少父模組時相似度 60.32%，提供父模組片段時 60.33%。暫存 compiler 副本換入片段後，ARM64 全樹流程和增量生成的 builder.ts、@builder.d.ts 除標頭外相同，423 個檔案通過嚴格檢查。雙架構原始全樹仍為 25 / 2277 個完整檔案，解析停在 unreachable_nonterminator。此前的 invoke 雖可解析，產生的 TS 仍需處理方法順序與保留字參數。

### invoke 的跨 crate 型別與方法順序

BuilderMethods 片段延伸到 invoke 和 unreachable，保留 CodegenFnAttrs 及與 Ty 同組匯入的 Instance。原本只有 Self 的基底無法使用外層生命週期，所以 invoke 被移到前面的交集型別，初版相似度為 44.17%。現在由方法解析階段記錄型別參數實際引用的生命週期，只把需要的參數傳給 Base。此例生成 Base<Self, $tcx>，同時引用兩個生命週期的測試則為 Base<Self, $a, $tcx>。保留字參數與轉送引數共用名稱轉義規則，catch 會寫成 $catch。

先前由父 trait 約束引入的型別，在方法簽名再次出現時可能略過參數檢查。現在會共用已解析的宣告，逐項比對其生命週期數與允許的型別參數數量。兩架構嚴格檢查確認 invoke 的十個參數，將 Instance、FnAbi 和 Ty 的生命週期分別改錯、把 Instance 傳給 CodegenFnAttrs 或把唯讀切片當成可變陣列，均收到預期的型別錯誤。仍使用 TS 型別參數表示生命週期，尚未實作 Rust 借用檢查。

保留顯式型別匯入後，缺少父模組時相似度 60.08%，提供父模組片段時 60.09%。兩組 ARM64 Native AOT 皆為 proven 35、guarded 0、unknown 0、causes 0，結果與 Bun、QEMU x64 一致。測試後端手寫 invoke 以驗證參數傳遞，並未執行 LLVM 呼叫。暫存 compiler 副本換入片段後通過 424 個檔案的嚴格檢查，生成的 builder.ts 與 @builder.d.ts 除標頭外與增量版本相同。原始完整 builder.rs 仍停在 unreachable_nonterminator。

### 透過 use 取得結構的公開關聯常數

已支援從尚未整檔翻譯的模組匯入單一私有無號整數欄位的公開結構，解析其固有 impl 內以結構字面值定義的公開常數。會沿著重新匯出和別名回到原始宣告，檢查欄位、整數寬度與常數可見性。常數模組共用原有的具名型別宣告，額外的唯讀欄位在 TS 型別中為可選，讓只持有原宣告的程式仍能傳遞該型別。產生的每個常數都有實際儲存值。Rust 端直接存取私有欄位仍會被拒絕。

rustc_abi 的 Align 宣告及四個常數片段相似度 62.24%，以四個 pub const 跨 crate 引用的測試為 74.07%。ARM64 Native AOT 為 proven 4、guarded 0、unknown 0、causes 0。Bun、原生執行檔及 QEMU x64 都由 pow2 算出 1、4、8、536870912。改用四個只回傳常數的短函式時只有 54.01%，維持相似度阻擋。這一階段只處理具名匯入的常數，完整 builder.rs 的 unreachable_nonterminator 仍需要跨 trait 的方法解析。

### 透過 Deref 呼叫上下文的 trait 方法

已支援複合 trait 預設方法內，以不可變接收者呼叫上下文方法、將結果繫結到區域變數，再傳給後方宣告的方法。從複合約束、trait 別名和直接繼承的第一個父 trait 取得候選來源，以實際 use 綁定、Rust 簽名和已匯出的 TS 方法交叉核對。一般的公開重新匯出不會自動成為方法來源。找不到唯一來源、接收者不符、引數型別錯誤或直接方法遮蔽解參照時會停止。

在 builder.rs 的 unreachable_nonterminator，明確的 self.cx() 保留為 this.cx()，隱含解參照則產生 this.deref().const_poison(this.cx().type_ptr())。測試分開記錄 cx 和 deref，確認呼叫順序與傳給 store 的值。片段只取 store 的原始簽名，由測試後端覆寫，尚未翻譯依賴 MemFlags 的預設實作。片段相似度 60.26%，ARM64 Native AOT 為 proven 36、guarded 0、unknown 0、causes 0。Bun、原生執行檔和 QEMU x64 皆得到 1、-64、0。完整檔案下一個未支援的呼叫為 unchecked_suadd 轉送給 unchecked_sadd。

### 複合 trait 的多層預設方法轉送

已驗證的預設方法也可成為後續方法的呼叫目標。保留 this.unchecked_sadd(lhs, rhs) 讓後端能覆寫中間方法，並沿用接收者可變性和參數檢查。測試將 10 和 3 傳給 unchecked_suadd，預設結果為 13，覆寫中間方法後得到 113。

builder.rs 片段延伸至 atomic_load，包含 rustc_abi 群組中的 Align 常數和 Scalar、Size 型別，以及 rustc_middle::ty 的 AtomicOrdering、Instance、Ty。相似度 62.14%，兩架構各通過 346 個檔案的嚴格檢查。ARM64 Native AOT 為 proven 36、guarded 0、unknown 0、causes 0，Bun、原生執行檔和 QEMU x64 的結果一致。測試中的算術由測試後端執行，尚未產生 LLVM IR。

### 泛型結構的公開欄位與 Option 斷言

已支援單一型別參數的公開結構中直接使用 T、Option<T> 或具名匯入的非泛型公開結構作為欄位。宣告依定義端的 use 綁定解析具名型別，保留跨 crate 的型別識別。增量生成時，使用同份宣告的每一個檔案都會登記遞移依賴，最後一個使用者移除後才會清理路徑。重新生成的宣告涵蓋 PlaceValue、ModuleCodegen、RetagInfo 和 Spanned 的部分欄位。

複合 trait 預設方法可以將公開欄位轉送給另一個方法，檢查型別參數、欄位可見性和實際宣告來源。只支援對 Option 欄位與 None 的 assert_eq!，以 null 表示 None。node:assert 的 strictEqual 產生一項 many-functions，直接比較及相容函式均為 causes 0。選用保留 assert_eq 呼叫的版本，測試確認 Some(0) 也會觸發斷言。

builder.rs 片段延伸至 write_operand_repeatedly，相似度 62.17%，兩架構各有 346 個檔案通過嚴格檢查。ARM64 Native AOT 為 proven 39、guarded 0、unknown 0、causes 0。Bun、原生執行檔和 QEMU x64 的測試後端都得到 43 並拒絕非空的額外資料。完整檔案接著停在 assume_integer_range。

### WrappingRange、u128 與跨 trait 的 assume

已能從 rustc_abi 的重新匯出解析 WrappingRange，將公開 u128 欄位宣告為 bigint。結構解構目前限完整列出所有公開 u128 欄位的簡寫，檢查重複、遺漏及型別來源。let 的條件運算會限定分支區域變數的範圍，並檢查兩邊回傳型別。對定義在後方的直接方法，先辨識回傳的關聯型別，等整個 trait 解析後再核對接收者與參數。父 trait 的 assume、同 crate 的 IntPredicate 和透過 Deref 找到的 const_uint_big 分別驗證來源。預設方法用雙向映射檢查後端和上下文的關聯型別，嚴格檢查已確認較窄、較寬和不同的 Type 都被拒絕。

u128.wrapping_sub 在相容層使用 BigInt.asUintN(128, lhs - rhs)。用 namespace 匯出時 Native AOT 有一個 unknown，改成同名型別與 const 物件後保留原有呼叫形式，proven 49、guarded 0、unknown 0、causes 0。含 assume_integer_range、assume_nonnull、range_metadata 和 nonnull_metadata 的片段相似度為 62.26%，兩架構各通過 348 個檔案的嚴格檢查。Bun、ARM64 原生執行檔和 QEMU x64 確認 0 減 1 得到 2 的 128 次方減 1，2 減該最大值得到 3。測試使用原始 icmp、store 簽名和測試後端，完整 builder.rs 接著停在 store 轉送給 store_with_flags。

### bitflags! 產生的結構與 store 轉送

透過套件來源的巨集規則解析公開旗標結構，逐層核對公開常數、empty() 到內部旗標的轉送、整數 Bits 的 EMPTY 實作。只接受已展開且使用 1 左移整數常值的具名旗標。目前支援 u8、u16 和 u32 的低 31 位元。沒有可核對的套件、超出寬度、未知常數或缺少空值實作都不能產生執行期模組。具名匯入使用獨立模組與 ReturnType 保留 MemFlags.empty()。只匯入型別的宣告使用 number，TS 本身不會阻止兩個數值旗標互傳，翻譯器另檢查轉送方法的 Rust 型別名稱。

上游 bitflags 2.13.2 的 MemFlags 模組相似度為 60.00%。將套件名改為 bits 的人工測試只有 59.29%，已保留相似度阻擋。builder.rs 片段延伸至 inbounds_nuw_gep，相似度 60.76%，包含原本的 store、store_to_place 和 store_to_place_with_flags，改由測試後端實作 store_with_flags。Bun、ARM64 Native AOT 與 QEMU x64 都得到 0、3、8 並拒絕不應有的額外資料。兩架構各通過 349 個檔案的嚴格檢查，Native AOT 為 proven 53、guarded 0、unknown 0、causes 0。完整 builder.rs 下一個待處理的是 ptradd 轉送給 gep 時的 Size::from_bytes(1)。

### 匯入單欄位結構的整數建構方法

已支援 trait 轉送參數中的 Size::from_bytes(1)。從匯入來源核對公開固有方法、單一 u64 欄位、TryInto 的前置匯入和完整的 try_into().ok().unwrap() 後，將用到的方法合併成呼叫端的同名 const 物件，保留 Size.from_bytes(1)。同一檔案只產生一次。型別沿用原始模組的宣告，私有欄位限建構時使用。現階段只接受非負、符合 i32 範圍的無後綴整數或明示 u64 的常值。相容層只支援這條連續轉換，沒有實作一般 Result 或自訂 TryInto。測試涵蓋改名、改變方法本體、最大 u64、溢位、負值和不精確的 number。

Size 的 impl 建構方法片段相似度 62.69%。builder.rs 片段延伸至 pointercast，另保留後方的 icmp 簽名，相似度 60.86%。兩架構各通過 349 個檔案的嚴格檢查。Bun、ARM64 Native AOT 和 QEMU x64 的測試後端都收到兩次 1n 的步幅，ptradd(7, 4) 與 inbounds_ptradd(11, 5) 分別回傳 11 和 16。Native AOT 為 proven 56、guarded 0、unknown 0、causes 0。完整 builder.rs 下一個待處理的是 cast_float_to_int 的連鎖 if let、元組解構、斷言與 match。

### 無資料列舉的字面值 match 方法

已能從固有 impl 讀取公開的 self 方法，支援函式內 use 列舉名::* 後，直接 match self 回傳布林或無跳脫的靜態字串。每個變體都要明確覆蓋一次，含 | 的分支一併檢查。保留 enum 的數值與原始順序，方法以具名匯出放在同一個模組。cases 在載入時將分支對應到數字，之後每次呼叫只查一次 Map。若整組方法無法驗證或相似度不足，現有的列舉宣告仍可用，不提供這些方法。

rustc_abi 的 Float 宣告加上 is_ieee 單獨轉成 switch 約 47.72%。一起翻譯同樣結構的 ty_str 與 is_ieee，整個投影模組相似度為 60.58%。初版動態讀取屬性有 3 個 causes，改用 Object.entries、Map 並明確轉換字串後，ARM64 Native AOT 為 proven 10、guarded 0、unknown 0、causes 0。兩架構各通過含測試程式的 253 個檔案嚴格檢查。Bun、ARM64 原生與 QEMU x64 對七個變體的字串和布林結果一致，F16B、X87F80、PpcF128 都回傳 false。下一步要讓上下文方法回傳的 Option 能找到同一個列舉模組。

### 上下文方法的 Option 與 cast_float_to_int

已按宣告方法的 trait 所在模組解析 Option 內的列舉，核對原始宣告、翻譯後簽名及實際產生的布林方法。以 rustc_abi 的同一個 Float 模組匯入 is_ieee。連鎖 if let Some 目前支援彼此獨立的查詢，使用 && 短路、暫存綁定和二元組解構，只有兩次查詢都成功才使用向量元素型別。分支限定同型別的區域變數。支援 is_some、單一布林方法的 is_some_and 斷言，以及窮舉無資料列舉並轉送到 trait 方法的回傳式 match。共用 assert 的錯誤訊息已改為一般斷言失敗。

cast_float_to_int 方法相似度 64.92%，從上游取到 fcmp 的 builder.rs 片段為 60.68%。兩架構各通過 350 個檔案嚴格檢查。ARM64 Native AOT 為 proven 73、guarded 0、unknown 0、causes 0。Bun、ARM64 原生和 QEMU x64 的測試後端均驗證有號純量、無號向量呼叫、原始目標型別、短路順序，以及非 IEEE、非浮點、非整數和兩種純量與向量混用的拒絕行為。完整檔案下一個待處理的是 three_way_compare，包含區域 use std::cmp::Ordering 和閉包。

### 標準庫的數字列舉與區域 use

提供 Rust library 來源時，可從標準庫解析公開的無資料列舉。std::cmp::Ordering 與 core::cmp::Ordering 共用定義，顯式匯入、完整路徑和純型別匯入都指向同一份數字列舉。辨識標準庫的 stable 版本屬性，保留明示負值。區域 use 經核對可共用同名且同來源的外層匯入。只有在名稱不會影響其他區塊時，才將區域列舉匯入直接提升成具名 import。外部列舉的 as i8 轉型會先驗證變體數值，在範圍內保留 as i8，超出範圍則用位移截斷並保留符號。原子操作的 Ordering 維持原本的來源檢查。

實際 core/src/cmp.rs 的 Ordering 投影相似度 89.13%，Less、Equal、Greater 分別為 -1、0、1。測試用的具名與區域匯入組合為 61.76%，完整路徑版本為 60.84%。單獨只包含一個短區域匯入函式的人工測例為 40.82%，仍受整檔門檻阻擋。兩架構各通過含測試程式的 257 個檔案嚴格檢查。Bun、ARM64 原生和 QEMU x64 都得到相同結果，Native AOT 為 proven 1、guarded 0、unknown 0、causes 0。另以 compiler 中直接寫 use std::cmp::Ordering; 的 26 個來源檔測試解析，兩架構都能處理 23 個模組匯入和 3 個區塊匯入。這只驗證各檔案的匯入環境及簡短呼叫，three_way_compare 的完整方法仍待翻譯。

### 比較運算的列舉 match 與跨檔函式

已能翻譯 base.rs 的 bin_op_to_icmp_predicate 和 bin_op_to_fcmp_predicate。支援以一個無資料列舉或兩個列舉的元組為輸入、直接回傳列舉變體的 match。第二欄可用 _，拒絕與其他分支重疊。最後一個分支須將完整輸入綁定給已驗證的 rustc_span::bug，訊息限單一 {:?} 且輸入列舉須派生 Debug。跨模組的具名 use 及 crate:: 路徑在原始檔尚未完整翻譯時，可依定義模組的匯入和可見性產生單一函式模組。輸入與回傳型別共用原本的數字列舉。增量重建更新 tsconfig 的路徑，整樹重建才清理不再使用的產物。

含必要匯入的兩函式片段相似度 65.75%。雙層 switch 約 56%，改用載入時建立的 Map。個別投影模組的整數版本為 62.66%，浮點版本為 63.33%。以 Reflect.get 在錯誤路徑讀取列舉名稱後，ARM64 Native AOT 為 proven 20、guarded 0、unknown 0、causes 0。含兩個轉送函式的人工短呼叫端只有 48.02%，僅作跨檔測試，不能通過整檔輸出門檻。兩架構各通過跨檔探針的 260 個檔案嚴格檢查。Bun、ARM64 原生和 QEMU x64 的六種有號、無號與浮點比較結果一致，錯誤輸入保留 (Add, Unsigned) 及 Cmp。完整 base.rs 已推進到泛型 compare_simd_types，builder.rs 仍待接上 three_way_compare。

### Session 的跨模組欄位

欄位解析能沿公開型別路徑及已展開的巨集宣告查找欄位。兩種架構都從 sess() 驗證到 early_sess.opts.optimize，最終型別必須是匯入的 OptLevel。找不到欄位或列舉來源不同時拒絕產生型別。既有 builder 片段相似度維持 60.68%，ARM64 Native AOT causes 0。此階段只驗證欄位解析，尚未輸出比較方法。

### BuilderMethods::three_way_compare

方法內的 use std::cmp::Ordering 沿用區塊作用域解析。閉包目前支援一個列舉引數，第二個引數來自捕捉參數的無參數方法。解析時核對定義模組、impl 的接收者與回傳型別，以及 mir::BinOp 的變體。每次呼叫 pred 都重新讀取 ty.signedness()。對 self.cx().sess() 的欄位比較，只有實際 trait 約束提供的方法才參與查找，包含其他模組宣告的次要父 trait。以唯讀型別補足 Session 的存取路徑。

方法本身相似度 70.19%，含必要匯入及後方 select、zext 宣告的 builder 片段為 60.63%。兩架構的探針各通過 355 個檔案嚴格檢查。兩個測試替身各自建立不同形狀的 Session 時，Native AOT 在 type_int 顯示一個 unknown-object。讓兩處共用同一個含 target 和 opts 的 Session 後，ARM64 proven 94、guarded 0、unknown 0、causes 0。Bun、ARM64 原生和 QEMU x64 在 No 與 Aggressive 都得到有號 -1、0、1 及無號 1、0、-1。測試使用翻譯出的比較方法和整數謂詞函式，Ty.signedness、Session 與後端指令仍由測試替身提供。完整 builder.rs 的下一個阻塞點是 typed_place_copy_with_flags。

### 匯入 bitflags 的 contains

對已解析的旗標參數，先驗證套件巨集展開的公開 contains 確實委派給內部實作，再核對內部以位元交集檢查子集。Flags.contains 使用原來的數字表示，支援同一匯入名稱的常數和 empty()，拒絕不同來源、名稱遮蔽及改過運算的巨集。SSA、LLVM、GCC 用到的三個 MemFlags 呼叫式相似度為 76.92% 至 81.63%，原始旗標模組為 60%。只包三個布林查詢的人工短檔為 55.15%，改成 number 別名仍只有 58.64%，保留由 empty 推導的型別和原有整檔門檻。使用 bitflags 2.13.2 測試所有 256 種 u8 值，Bun、ARM64 原生和 QEMU x64 結果一致，ARM64 Native AOT causes 0。

### LLVM 記憶體操作中的旗標斷言

支援函式區塊內的 assert! 搭配已驗證的旗標 contains、可選的否定和字串訊息。拒絕遮蔽 assert、未知旗標和格式化訊息。從 LLVM builder 的 memcpy、memmove、memset 各抽出原有斷言和 is_volatile 綁定，包成只接受 MemFlags 的測試函式，整組相似度 67.59%。此測試不包含 LLVM FFI 或記憶體操作。兩架構各 253 個檔案嚴格檢查通過。測試程式直接讀取捕捉例外的 message 時有一個 caught-exception，改以 String(e) 比較完整錯誤後 ARM64 Native AOT causes 0，QEMU x64 結果相同。既有 SSA 探針仍為 proven 94、causes 0。

### 透過泛型別名解析借用的 Deref 目標

TyAndLayout 的型別別名從定義模組解析外層包裝與同生命週期的型別引數，並經 rustc_abi 的重匯出找到 Deref 目標 LayoutData。對直接借用欄位的實作，核對目標參數與結構和 impl 的泛型約束，補上公開、無參數、以 &self 接收並回傳 bool 的方法宣告。包裝型別自身已宣告的方法會遮蔽同名目標方法，例如 is_scalable_vector。此處依賴 Rust 已檢查過的 Deref 回傳型別，未翻譯內部的 layout.0.0 儲存方式。

已能翻譯 typed_place_copy 的轉送和 typed_place_copy_with_flags 開頭三個斷言。較早的轉送方法會繼承目標需要的 this 約束。兩方法截至斷言的片段相似度 78.68%，含先前方法和相依宣告的 builder 片段為 61.43%。兩架構各通過 356 個檔案嚴格檢查。模擬 layout.is_sized() 並分別傳入來源及目的地的額外指標，Bun、ARM64 原生和 QEMU x64 得到相同三個錯誤。ARM64 Native AOT proven 95、causes 0。此片段不含斷言後的複製分支。

### 帶生命週期的上下文方法與 NONTEMPORAL 分支

解析 LayoutTypeCodegenMethods 的 backend_type 時，分別在 trait 和呼叫端查找 TyAndLayout，確認兩者指向同一定義，並核對生命週期、關聯型別和已輸出的方法簽名。已能翻譯 typed_place_copy_with_flags 的第一個分支。分支相似度 83.53%，含相依宣告的 builder 片段為 61.64%。兩架構各通過 356 個檔案嚴格檢查，ARM64 Native AOT proven 98、guarded 0、unknown 0、causes 0。使用模擬 backend_type、load、store_with_flags，經翻譯後的 load_from_place 和 store_to_place_with_flags 將值 52 傳到位址 80，保留對齊指數 2 和旗標 3。Bun、ARM64 原生和 QEMU x64 結果一致。全檔遇到下一個 else 時仍會拒絕輸出，未省略其餘分支。

### Deref 目標上的列舉欄位與短路條件

已能從 TyAndLayout 的 Deref 目標 LayoutData 查找公開欄位 backend_repr，再解析其列舉 BackendRepr 的公開無參數布林方法。私有或複合的同名包裝欄位仍會遮蔽目標欄位。支援 self.sess() 與 self.cx().sess() 兩種存取路徑。第二個 else if 條件片段相似度 70%，含相依宣告的 builder 片段為 61.70%。兩架構各通過 356 個檔案嚴格檢查。Bun、ARM64 原生與 QEMU x64 都只在未走 NONTEMPORAL 且 OptLevel 為 No 時呼叫判斷方法，ARM64 Native AOT proven 100、causes 0。測試擷取到第二個分支的條件，is_scalar_or_simd 仍為測試替身，尚未翻譯其 matches! 本體。完整方法繼續在 src.with_type(layout) 停下。

### 跨模組呼叫 PlaceValue::with_type

對單一型別參數的結構，核對 impl 約束、參數生命週期、Option 欄位、布林方法、斷言引數及回傳結構的兩個公開欄位後，可以單獨輸出有檢查的結構建構方法。原始提供者檔案尚未整檔翻譯時，以模組和接收型別分隔同名方法，透過自動產生的 tsconfig 路徑匯入。原始 src.with_type(layout) 產生 with_type(src, layout)，回傳物件保留 val 和 layout 兩個參考。

方法相似度 73.38%，投影模組含匯入為 60.43%，builder 片段 61.58%。兩架構各通過 358 個檔案嚴格檢查。測試涵蓋無額外指標、未定大小、不可居住型別及不合法指標。Bun.inspect 造成 unknown-callee，帶 replacer 的 JSON.stringify 造成 exposed-object。改成只在失敗時直接序列化物件後，ARM64 Native AOT proven 113、guarded 0、unknown 0、causes 0。診斷使用 JSON 顯示物件，無法序列化時使用提示字串，尚未實作 Rust 自訂 Debug。Bun、ARM64 原生與 QEMU x64 的結果一致。load_operand 仍使用後端測試替身。

### 經 OperandRef.val 呼叫 crate 內方法

支援由單一泛型欄位呼叫 pub(crate) 方法，接收者與呼叫端必須在同一 crate。從方法定義所在模組解析 glob 匯入的 BuilderMethods、PlaceRef 與 MemFlags，核對可變借用、生命週期與 Value 關聯型別。把必要的欄位及方法宣告放進 load_operand 的回傳型別後，可直接保留 temp.val.store_with_flags 的呼叫位置。呼叫式相似度 80%，完整第二分支 73.80%，含相依宣告的 builder 片段 61.59%。

兩架構各通過 360 個檔案嚴格檢查。使用模擬 load_operand 和 OperandValue.store_with_flags，兩端的 with_type 都是實際翻譯的函式。Bun、ARM64 原生及 QEMU x64 都確認來源位址 40，目的位址 40、90，旗標 0、1，以及同一個 builder 和 layout。ARM64 Native AOT proven 117、guarded 0、unknown 0、causes 0。尚未翻譯 OperandValue 的完整儲存實作，完整 builder.rs 在下一個 !layout.is_zst() 條件停下。

### Builder 的零大小判斷（條件已解決）

條件與 && 右側共用區域變數的方法解析，支援直接呼叫、單層欄位和前置 !。由匯入來源及解參照目標核對布林方法，拒絕未知方法、一般欄位及錯誤接收者。取上游至 !layout.is_zst() 的片段，第三分支保留空區塊，相似度 61.64%。模擬 layout 驗證 true、false 兩種回傳及前兩分支的短路順序。兩架構各 360 檔嚴格檢查通過，ARM64 原生、Bun 及 QEMU x64 輸出一致。ARM64 Native AOT proven 118、guarded 0、unknown 0、causes 0。第三分支內的 typetree_from_ty 與 memcpy 尚未翻譯。

### AST 的向量包裝與跨 crate 匯入（部分解決）

取 rustc_ast/src/expand/typetree.rs 從 use crate::expand 到 impl Type 之前的原始區段。包含 Kind、TypeTree 和它的四個方法、FncTree、Type。標準前置項目檢查涵蓋 Vec、vec! 和整數型別。由本地結構定義核對建構欄位、型別和無資料列舉值，透過 derive:rustc_macros 的自動路徑保留三個 derive 身分。測試另換型別與欄位名稱，並驗證缺少欄位、錯誤變體、變數遮蔽等輸入會被拒絕。

| 試作 | 片段相似度 | ARM64 Native AOT causes |
| --- | ---: | ---: |
| 數字欄位 [0] 和原生陣列 | 55.54% | 10 |
| 具名欄位 v 和原生陣列 | 55.92% | 0 |
| 具名欄位 v、Vec.new、Vec.with_capacity 和精簡 derive 路徑 | 60.10% | 0 |

採用第三種。Rust 的 .0 在此以 .v 表示。Vec.with_capacity 檢查 JS 陣列長度範圍，回傳空陣列，沒有預先保留容量。isize 和 usize 使用 number，限安全整數。尚未支援任意 .0 存取或自動產生 Clone。

直接用 rustc_middle/src/ty/typetree.rs 第一行 use 作為測試匯入，FncTree、Type 只匯入型別，Kind、TypeTree 保留執行時綁定。單行 use 因模組路徑移到末尾，單獨計分為 26.32%，未將它作為獨立檔案輸出。兩架構探針各通過 254 檔嚴格檢查。Bun、ARM64 原生及 QEMU x64 驗證巢狀指標、不同元素的獨立子樹、位置 2、全整數位置 -1、空向量，結果一致。最終 ARM64 Native AOT proven 6、guarded 0、unknown 0、causes 0。整個 AST 檔案仍停在 Type::from_ty，另有 add_offset 及 fmt::Display 待處理。尚未提供 rustc_middle 的 typetree_from_ty 實作。

### Type::from_ty 與遞迴 Clone（片段已解決）

延伸 AST 片段至第一個 impl Type 結束。驗證向量及元素的 Clone、無資料列舉的 Copy，以及工廠函式逐欄複製、僅替換一個整數欄位的完整語法。把原值傳回同一個工廠即可遞迴複製，保留 Type.from_ty 與 child.clone() 呼叫和新子樹的方法。跨 crate 的 Type 同時匯出 interface 和 const，消費端保留 Type 的執行時綁定。未涵蓋任意 Clone 派生。

直接用 Array.map 的原型相似度 58.40%。改用 Vec.Box 後，Array.map 仍有一個 builtin-result cause，改成逐項 push 後實際片段相似度 60.75%，ARM64 Native AOT proven 8、unknown 0、guarded 0、causes 0。兩架構各 254 個檔案通過嚴格檢查。Bun、ARM64 原生及 QEMU x64 都驗證新位置 18、修改複本後子項位置 9、原值 0、兩層子樹身分獨立及方法可用。下一個未翻譯的實作是 add_offset。另發現增量輸出若先前已註冊 FncTree 的不透明宣告，後來加入實作會遇到路徑衝突。

### 公開型別從不透明宣告切換到實作（已解決）

重現先翻譯 SSA builder 片段，再補上 AST 型別樹時，rustc_ast::expand::typetree::FncTree 同時指向 typetree.types.d.ts 與 typetree.ts 的衝突。現在只允許同一來源模組的公開型別接替它自己的自動宣告。同步移除對應 typeUsers 記錄，其他仍需宣告的型別保留原映射。測試涵蓋同批、分批、再次更新及手寫宣告保護。

實際增量重建讓舊 builder 的 FncTree 匯入直接指向 typetree.ts。新舊消費端一起嚴格檢查，兩架構各 356 檔通過。TS 片段不變，相似度 60.75%，ARM64 Native AOT proven 8、guarded 0、unknown 0、causes 0，Bun、原生及 QEMU x64 輸出一致。全樹重建兩架構仍各 25 個完整檔案，既有輸出一致。

### AST typetree.rs 整檔與 std::fmt 匯入（已解決目前檔案）

完整依賴設定下，兩架構都能輸出 [typetree.ts](output/rustc_ast/src/expand/typetree.ts)。以未裁切的 [上游檔案](compiler/rustc_ast/src/expand/typetree.rs) 對應主輸出，相似度 60.20%。另外自動產生 [typetree.derive.ts](output/rustc_ast/src/expand/typetree.derive.ts)，和其他派生輔助檔一樣未併入主檔相似度。整樹完整翻譯從 25 增至 26 份，剩餘 2,251 份。這個檔案屬於 rustc_ast，rustc_middle 的 typetree_from_ty 還在處理範圍內。

解析器核對 sysroot 的 fmt 模組及其公開 Formatter、Result、Display、Debug。只有明確委託 Debug 的 Display 實作會使用這個轉換。由具名欄位順序、向量元素、無資料列舉與 derive 產生建構、遞迴複製和一般文字格式化程式碼。依序檢查 match 的 -1 特例、相加分支與回傳的欄位，再保留實例的 add_offset 呼叫。測試涵蓋 LLVM 的 TypeTree as RustTypeTree 別名以及 middle 的群組匯入。數值限 JS 安全整數，格式化限普通輸出，未實作美化旗標、可失敗的寫入器或任意 derive。

輔助檔若直接匯入主檔的執行時物件，先載入輔助檔會在建立父類別前讀取它。延遲 require 的試作有 45 個 AOT causes。改用 import type，主檔在定義後透過 fmt.implDisplay 註冊類別、列舉與實作，兩種載入順序都通過。列舉名稱由 switch 產生，避免動態索引。

最終兩架構探針各 255 檔嚴格檢查通過，Bun、ARM64 原生及 QEMU x64 的深層複製、偏移和巢狀文字完全一致。ARM64 Native AOT proven 21、guarded 0、unknown 2、causes 0。兩個 unknown 分別來自兩個衍生類別的隱含建構式，逐一明寫時各消除一個。早期原型兩者都明寫可達 unknown 0，但相似度降至 56.31%。保留通過兩項門檻的隱含建構式。

### SSA builder 採用原始 TypeTree 群組匯入（已驗證）

回歸測試在空的輸出樹中翻譯完整 AST typetree.rs，再從 builder.rs 原文讀取 use rustc_ast::expand::typetree::{FncTree, TypeTree}。以小型 synstructure 巨集與 sysroot 測試資料驗證跨 crate 路徑和綁定，另以實際依賴重跑兩架構探針。FncTree 保留為型別，TypeTree 保留為值。到 !layout.is_zst() 的 builder 片段相似度 61.73%，兩架構各 362 檔嚴格檢查通過。Bun、ARM64 原生和 QEMU x64 結果一致，ARM64 Native AOT proven 118、guarded 0、unknown 0、causes 0。此處 TypeTree 尚未在函式內被呼叫，第三分支仍需 rustc_middle 的 typetree_from_ty。

### AutoDiff 與列舉中間的 String 變體（匯入已解決）

rustc_middle/src/ty/typetree.rs 透過 rustc_session::config::AutoDiff::Enable 和 NoTT 判斷是否產生資料。config.rs 尚無法整檔翻譯，現在可以依使用端的需要從原始宣告產生 config.AutoDiff.enum.ts，並透過自動產生的 config.enums.ts 支援完整路徑、模組匯入與別名。保留原來的 14 個位置。PrintTAFn(String) 位於索引 2，建構式把字串放入 v2，PrintAA 從 3 開始，NoTT 是 13。資料型別使用 Variant<typeof ...>，避免把建構物件當作 TS 型別。

比對定義端的 String 和 sysroot 的 std::string::String，拒絕同名自訂型別、前導項目停用時未匯入的 String、多欄位及明寫判別值。與現有 tuple 投影共用輸出邏輯。上游 AutoDiff 列舉宣告相似度 72.20%。兩架構探針各 255 檔嚴格檢查通過，Bun、ARM64 原生及 QEMU x64 結果一致，ARM64 Native AOT proven 3、guarded 0、unknown 0、causes 0。另測試中文和包含膚色、零寬連接符的 emoji。

此分數只涵蓋實際列舉宣告。測試用三個合成取值函式加入 Variant 型別與匯入後相似度 51.70%，未輸出為 compiler 檔案。探針中的 includes 判斷為手寫驗證，尚未翻譯 typetree_from_ty、parse_autodiff 或 Enzyme 操作。全樹兩架構各 26 份完整檔案，與本階段之前的輸出及匯入稽核一致。

### 跨 crate 解析 typetree_from_ty 的兩個條件（外層已驗證，遞迴待處理）

從 SSA builder 原始 use 解析到 rustc_middle 的函式。現在可以透過 ResolveUse.guardedCall 按需產生外層函式、型別宣告和 tsconfig 路徑。依定義端的欄位、生命週期及 Deref 實作追蹤 TyCtxt.gcx 和 Session.early_sess，包含巨集展開後的 Options 與 UnstableOptions。核對標準庫 Vec、元素宣告與條件中的 AutoDiff 為同一列舉，只有無資料變體的 contains 才轉成 includes。PrintTAFn(String) 可與數值變體並存，資料變體的結構相等比較仍待處理。

對上游外層函式和三個實際使用的匯入項目計算相似度為 60.20%。分數包含生成函式的 TS 匯入，另產生的型別宣告不在比較範圍。私有函式 typetree_from_ty_impl_inner 只核對簽名，暫時要求呼叫端明確傳入第三個參數。輔助模組使用獨立的 ::guarded 路徑。一般 use 仍不能藉此取得完整的雙參數函式，整樹翻譯也尚未接入 builder 的這一行。

測試用帶有型別標記的模擬上下文和回傳兩個整數欄位的測試函式。缺少 Enable、開啟 Enable 並帶有中文及 emoji、同時指定 Enable 和 NoTT 時，結果長度依序為 0、2、0。Bun、ARM64 原生與 QEMU x64 一致，兩架構各 262 檔嚴格檢查通過。ARM64 Native AOT proven 14、guarded 0、unknown 2、causes 0。單獨呼叫 TypeTree.new() 和 TypeTree.int(2) 的對照組也有 unknown 2、causes 0。

完整測試 244 項通過。使用鎖定檔和實際依賴重跑兩架構探針與整樹翻譯，兩邊仍各產生 26 份完整檔案。輸出樹、未翻譯清單與涵蓋 2,277 檔的合併稽核報告均與上版一致。

### 模組直接重匯出的列舉變體與配對 match（已驗證無資料列舉）

rustc_middle::ty 的 pub use rustc_type_ir::* 會接收由 pub use Variance::* 匯出的各個變體。原本可以查到 ty::Covariant 的宣告，產生 TS 時卻預期每個變體前面還有一層列舉名稱。現在會區分 ty::Variance::Covariant 和 ty::Covariant。後者由產生的模組轉送原本的成員，包含改名後的路徑，保留定義端的數值與順序。單一參數與配對 match 都會核對變體所屬的宣告。

使用 rustc_hir_analysis/src/variance/solve.rs 原文的 use rustc_middle::ty 和完整私有 glb 函式。兩個同型別的數字列舉參數透過條件運算式依序比對，產生前先檢查所有組合是否涵蓋。模式中的 x 依所在位置回傳對應的參數。最後一組替代模式保留兩個條件，所有合法輸入都會在其中或先前分支命中。此處的 == 僅用於已確認的數字列舉。未實作一般任意型別的配對模式。

Variance 宣告相似度 92.19%，glb 函式 62.80%，連同匯入為 61.41%。測試探針另加 export 以呼叫私有函式。兩架構各 253 檔嚴格檢查通過，16 組配對在 Bun、ARM64 原生和 QEMU x64 的結果一致，ARM64 Native AOT calls proven 0、guarded 0、unknown 0、causes 0。另測試不同列舉、私有或缺失的成員、綁定不一致、未涵蓋和已覆蓋的分支。

這個階段沒有翻譯完整 solve.rs。typetree_from_ty_impl_inner 使用的 ty::Slice 與 ty::IntVar 也能解析到 rustc_type_ir/src/ty_kind.rs，但泛型 TyKind 和 InferTy 的資料變體尚需相應的執行期表示。

完整測試 245 項通過。兩架構整樹仍各產生 26 個完整檔案，合併匯入稽核報告與前版相同。solve.rs 接下來停在私有 SolveContext，rustc_codegen_cranelift/src/linkage.rs 使用異型列舉配對和守衛條件，仍未支援。

### InferTy 的索引資料變體（建構與重匯出已驗證）

rustc_type_ir/src/ty_kind.rs 的 InferTy 有六個單欄位變體。解析器在宣告端查找每個型別，先核對 rustc_index_macros::newtype_index 的實際展開與既有的索引表示，保留 TyVid、IntVid 和 FloatVid 各自的型別身分。未被遮蔽的 u32 可以重複作為另外三個變體的欄位。相同數值依原始順序分別放在 v0 到 v5，經過 rustc_middle::ty 與 rustc_type_ir 的重匯出後仍共用原始建構函式。支援以模組、完整路徑、群組和改名匯入。

第一版在建構函式表用數字選取函式。ARM64 Native AOT 回報 17 個 causes，包含 unknown-object 與 unknown-callee。改成在 tuple.ts 產生靜態具名函式，對相同欄位型別以原始位置區別名稱，讓 Bun 能直接追蹤每個呼叫。上游 InferTy 宣告與生成的列舉模組（含匯入）相似度 60.53%。型別與建構函式輔助檔另計。六個測試用的合成包裝函式加上 Variant 型別和匯入為 52.00%，只用於探針，不列入 compiler 翻譯成果。

實際依賴與鎖定檔下，兩架構各 261 檔嚴格檢查通過。另測得 FloatVar(IntVid.from_u32(2)) 與 TyVar(3) 都會在型別檢查被拒絕。Bun、ARM64 原生、QEMU x64 的六種值與函式身分一致。ARM64 Native AOT proven 17、guarded 0、unknown 3、causes 0。只建立三種索引的對照組也有 unknown 3、causes 0。這一階段尚未處理 InferTy 的格式化、雜湊與外層泛型 TyKind 的建構和解構。

完整測試 246 項通過。ARM64 與 x64 的輸出樹、未完成清單和合併匯入稽核均與前版相同，各有 26 份完整檔案。

### 泛型 TyKind 建構與匯入（30 個變體已驗證）

從 rustc_type_ir/src/ty_kind.rs 解析只有一個 trait 約束參數的泛型列舉，遞迴核對每個欄位的宣告、可見性和型別參數個數。對 I::Ty 等 13 個關聯型別，只接受 Interner 直接宣告的非泛型成員。產生的 TyKindFields 保留巢狀 Binder 和各個欄位順序，types.ts 提供聯集型別及固定參數個數的建構函式。無資料變體使用原始位置，單一欄位沿用 vN，多欄位放在 vN 的有序 tuple。Infer 欄位與既有 InferTy 模組共用型別。

上游 TyKind 宣告和產生的欄位模組含匯入及重匯出相似度 68.09%，輔助檔 types.ts 另計。測試從 crate::ty 匯入 28 個變體，Alias 與 Placeholder 先以 rustc_type_ir::TyKind 路徑匯入，避免與同名型別混淆。逐一核對 30 個變體的參數個數、位置和資料順序。兩架構各 270 檔嚴格檢查通過，Bun、ARM64 原生和 QEMU x64 結果相同。ARM64 Native AOT proven 7、guarded 0、unknown 1、causes 0。

大部分欄位以數字測試資料搭配 as never 檢查執行期排列。另以具體的字串型別測試 Slice 和 UTF-8 emoji，以實際 IntVid 測試 Infer(IntVar(...))。這些測試不代表已建立完整 TyCtxt。未指定的關聯型別保留 unknown，尚未翻譯 Interner 方法、完整 ty_kind.rs 或 typetree_from_ty_impl_inner 的 match。

完整測試 248 項通過。整樹兩架構各 26 份完整檔案，匯入稽核報告和輸出與上一版相同。

### 型別和變體同名時的值查找（ty::Alias 和 ty::Placeholder 已驗證）

rustc_type_ir 明確匯出 Alias 與 Placeholder 結構，同時透過 TyKind::* 匯出同名變體。rustc_middle::ty 又明確匯入 Alias 型別別名。現在解析運算式時，遇到型別別名或具名欄位結構會追蹤值命名空間中的匯入，先核對明確綁定再核對萬用匯入，保留可見性並阻止循環與歧義。型別查找仍會回傳原本的別名或結構。這一步未涵蓋同一個本地 use 綁定同時作為型別和值使用的所有情況。

以解析器依序要求 30 個 ty 模組的變體，再翻譯 use crate::ty。產生的命名空間與原始 TyKind 模組共用全部 30 個成員。與上一階段的建構探針逐項比對結果一致。宣告相似度維持 68.09%，兩架構各 271 檔通過嚴格檢查，Bun、ARM64 原生和 QEMU x64 結果相同。ARM64 Native AOT proven 7、guarded 0、unknown 1、causes 0。另以測試資料確認同名的公開型別無法讓私有變體變成公開，兩個不同的萬用匯入來源也不能任選其一。

尚待處理的型別問題來自 rustc_middle/src/ty/sty.rs 的 TyKind<'tcx> = ir::TyKind<TyCtxt<'tcx>>。測試函式回傳 ty::Slice(value) 或 ty::Infer(ty::IntVar(id)) 時，回傳型別仍會使用不透明的 TyKind 宣告，嚴格檢查報 TS2741。實驗中改用具體的泛型別名，並讓 Slice 保留實參型別後可通過，也能拒絕把數字當作 Ty。這個實驗只改動暫存的輸出，尚未整合到翻譯器。

完整測試 251 項通過。兩架構整樹輸出與合併匯入稽核維持不變，完整翻譯 26 份。

### TyKind 別名與 Interner 關聯型別（已解決前述 TS2741）

翻譯器從 sty.rs 的 TyKind 別名追蹤到泛型列舉與 TyCtxt，按 trait 和結構的實際定義比對 impl_interner.rs 中的實作。產生的型別宣告綁定 13 個關聯型別，包含 Tys 使用的 List<Ty>。建構函式保留實參型別，因此透過 ty 模組或改名匯入的 Slice 都能回傳對應的 TyKind。這條路徑支援單一生命週期、同生命週期的共享參考和單參數包裝型別，僅在結構所在模組或直接子模組找到唯一符合的實作時套用。

原始別名與輸出別名宣告相似度 69.09%，未計入額外的型別輔助宣告。驗證用的短函式只在暫存目錄測試，沒有把它們當成通過整檔門檻的上游程式。兩架構測試各 290 檔通過嚴格檢查。另測試以數字充當 Ty 或 IntVid，以及把 Ty<2> 的 Slice 指派給 TyKind<1>，三者皆按預期被拒絕。Bun、ARM64 原生與 QEMU x64 下的 Bun 輸出相同。ARM64 Native AOT proven 8、guarded 0、unknown 1、causes 0。x64 僅驗證執行結果。

完整測試 252 項通過。合併匯入稽核覆蓋 2,277 檔，三組設定均無失敗。兩架構整樹各完整翻譯 26 檔，輸出及稽核報告與上一版一致。

### 透過型別別名取得列舉變體（明確匯入已驗證）

rustc_public/src/unstable/convert/internal.rs 將 rustc_middle::ty 匯入為 rustc_ty，再以 rustc_ty::TyKind::Bool 等路徑建立值。原先解析器在遇到 TyKind 別名後無法繼續。現在運算式會查證別名對應的泛型列舉及變體，再由同一個模組匯出具體型別和指向原列舉的 const。直接把 TyKind 改名成 Kind 也能保留 Kind.Slice(value)。use 路徑解析維持原規則，不能把型別別名當模組匯入其變體。

上述上游檔案 22 條不同的 rustc_ty::TyKind 變體路徑皆解析成功，路徑片段最低相似度 80.95%，別名宣告仍為 69.09%。三份人工短函式測資含匯入的整體分數為 49.16%、36.09%、54.63%，僅用於暫存測試。未將這些片段視為上游整檔通過或寫入 output。尚未涵蓋模式比對及區塊內別名。

兩架構測試各 293 檔通過嚴格檢查。Bun、ARM64 原生、QEMU x64 下的 Bun 均保留 Slice 實參物件，Bool 為 0，巢狀 IntVar 取值為 42。ARM64 Native AOT proven 8、guarded 0、unknown 1、causes 0。

完整測試 253 項通過，擴充 22 條上游路徑後另跑該項測試通過。2,277 檔合併匯入稽核與基準相同，兩架構各完整翻譯 26 檔。

### LLVM 最佳化等級函式中的區塊萬用匯入（已解決）

rustc_codegen_llvm/src/back/write.rs 的 to_llvm_opt_level 與 to_pass_builder_opt_level 使用 self::config::OptLevel::* 及 config::OptLevel::*。原本額外載入一次列舉並為每個變體建立區塊常數，兩函式連同必要模組匯入相似度只有 43.48%。現在確認萬用匯入與已載入的模組列舉指向同一個可見定義後，才在區塊內共用 const O = config.OptLevel。名稱被占用時會自動避讓，變體仍需通過 match 歸屬與完整性檢查。

原始兩函式分別為 63.17% 與 65.48%，合併兩個函式及必要模組匯入為 60.90%。這是上游片段，整份 write.rs 仍未翻譯完成。兩架構各 256 檔通過嚴格檢查。依 No、Less、More、Aggressive、Size、SizeMin 順序，CodeGenOptLevel 結果為 0、1、2、3、2、2，PassBuilderOptLevel 為 0、1、2、3、4、5。Bun、ARM64 原生、QEMU x64 下的 Bun 一致，ARM64 Native AOT proven 8、guarded 0、unknown 0、causes 0。

完整測試 254 項通過。合併稽核 2,277 檔、兩架構整樹輸出與基準相同，各完整翻譯 26 檔。

### MIR 運算子區塊匯入與布林 match（四個上游函式已驗證）

rustc_const_eval/src/util/mod.rs 的 binop_left_homogeneous、binop_right_homogeneous 和 rustc_ty_utils/src/consts.rs 的 check_binop、check_unop 從 mir::BinOp 或 mir::UnOp 萬用匯入。逐一列出 switch 標籤會拉低相似度，且原先不接受單一布林值外的區塊括號。曾試驗陣列 includes，三個二元函式配合輔助函式約 66%。最後沿用專案的 cases，在模組初始化時建立查表，並保留參數、回傳型別與分組。只有確認參數和匯入指向相同列舉、所有變體各出現一次、分支為布林常值且宣告達門檻時才套用。若有 const 或 static 可能提早呼叫，保留原本函式翻譯。

四個函式依序為 85.71%、85.71%、86.79%、62.35%。依原檔分組加入必要的 mir 匯入後為 77.29% 與 68.62%。最短的 check_unop 若單獨負擔匯入只有 40%，未單獨輸出。這些都是上游片段，尚未通過整檔翻譯。

兩架構測試各 257 檔通過嚴格檢查。測試程式以 mir.BinOp[i]、mir.UnOp[i] 反查名稱時 AOT 報兩處 computed-name，兩處都在測試程式。逐一使用具名變體呼叫相同的翻譯結果後 ARM64 Native AOT proven 12、guarded 0、unknown 0、causes 0。兩種測法輸出完全一致，Bun、ARM64 原生和 QEMU x64 下的 Bun 都通過 26 個二元與 3 個一元運算子驗證。重複、遺漏、匯入其他列舉的測試也按預期拒絕。

完整測試 255 項通過，合併稽核覆蓋 2,277 檔且報告未變。兩架構整樹各完整翻譯 26 檔。唯一改變的錯誤是 rustc_const_eval/src/util/mod.rs 已推進至 context_spans 的 if let Some(sp) 綁定。

### 標準庫 prelude 父 trait（宣告解析已接通）

原有 trait 別名可以查詢標準庫，普通 trait 卻一律要求父 trait 有明確的 use。現在提供 Rust library 時，普通 trait 及其關聯型別的約束共用這條解析路徑。依 crate 的 edition 與 prelude 設定找出標準庫定義，保留顯式改名、模組別名及核心型別身分。本地同名項目、萬用匯入遮蔽及 no_implicit_prelude 都不會自動補上標準庫綁定。

以 compiler 的五個原始宣告測試。JoinSemiLattice 的 Eq 和 Self 參數為 60.87%，FnPtrDiscriminatorSource 的 Sized 與生命週期為 83.58%，Erasable 的 Copy 和 Storage 為 65%，MayLeak 的 Copy 和按值接收者為 60%，ForestObligation 的 Clone、Debug、hash::Hash、Eq 與 Self::CacheKey 為 61.54%。當方法引用關聯型別時，輸出 interface 配合 this["CacheKey"]，實作收窄關聯型別後仍能拿到相應回傳型別。這些分數只計宣告，獨立片段加上所有額外型別匯入為 24.77% 至 43.40%，均未當成整檔寫入 output。

以實際標準庫在兩架構各嚴格檢查 266 檔。Clone 不能單獨滿足 Copy，收窄後的 true 也不能指派為 false。五個片段只產生型別，沒有執行期匯入。測試程式在 Bun、ARM64 原生、QEMU x64 下的 Bun 輸出相同，ARM64 Native AOT proven 0、guarded 0、unknown 0、causes 0。這只驗證型別擦除。標準庫 trait 的唯一標記仍未實作其所有方法和傳遞性父約束。含預設方法、泛型方法、生命週期約束或混用專案 trait 的完整宣告仍需支援。

257 項測試通過。2,277 檔合併匯入稽核與前一版一致。ARM64、x64 各完整翻譯 26 檔。兩架構的首個錯誤為「需要匯入父 trait」的檔案都從 15 個減為 1 個，剩下 rustc_const_eval/src/check_consts/ops.rs 的 std::fmt::Debug 路徑。

### 父 trait 的完整標準庫路徑（已接通）

rustc_type_ir/src/region_constraint.rs 的 ConstraintSpan 同時使用 Clone、std::fmt::Debug、Eq 與 std::hash::Hash。翻譯器現在會沿完整路徑逐段檢查可見性及定義來源，將 fmt、hash 的型別宣告轉送到同一個 traits/std，再由自動產生的 tsconfig 對應到輸出檔案。std.fmt.Debug 和 std.hash.Hash 的最終型別仍指向 core 的定義。測試涵蓋 std 的改名匯入、本地同名模組、停用 prelude 與多個子模組共用根路徑。

原始 ConstraintSpan 宣告轉為 export type ConstraintSpan = Clone & std.fmt.Debug & Eq & std.hash.Hash;，宣告相似度 66.15%。若單獨負擔所有型別匯入則為 22.96%，未單獨輸出到 output。空 trait 的交集目前僅表達父約束，尚不檢查是否明確實作該空 trait。兩架構嚴格檢查各 268 檔，確認 ConstraintSpan 同時滿足四個約束。Bun、ARM64 原生與 QEMU x64 下的 Bun 輸出一致，ARM64 Native AOT causes 0，僅驗證型別擦除。

完整測試 258 項通過。合併匯入稽核 2,277 檔與前一版相同。ARM64、x64 各完整翻譯 26 檔，唯一改變的首個錯誤是 rustc_const_eval/src/check_consts/ops.rs 的 NonConstOp 已解析 std::fmt::Debug，接著停在 status_in_item 預設方法。兩架構均無檔案再以「需要匯入父 trait」為第一個錯誤。

### 標準庫父 trait 與列舉預設方法（NonConstOp 宣告已驗證）

rustc_const_eval/src/check_consts/ops.rs 的 NonConstOp 需要 std::fmt::Debug，且兩個方法分別回傳 Status::Forbidden 與 DiagImportance::Primary。先試過在使用端合併 class 與 interface，宣告相似度只有 46.55%。改成 export abstract class NonConstOp<$tcx> extends std.fmt.Debug，保留 build_error 為抽象方法。只有已驗證回傳型別、變體名稱且不帶欄位的本地列舉常數能走這條路徑。單一父 trait 的抽象基底沿用標準庫的型別標記，不提供 Debug 格式化實作。仍不支援在這類預設方法內呼叫其他方法或建立帶資料的變體。

只有 class 繼承時才讓對應的標準庫路徑載入執行期模組。只剩下型別使用者時，增量建置會把 tsconfig 路徑切回 .d.ts。NonConstOp 宣告相似度 62.26%，合併兩個本地列舉宣告為 65.24%。片段單獨負擔額外匯入為 51.60%，僅在暫存目錄執行。兩架構測試各 262 檔通過嚴格檢查，Bun、ARM64 原生和 QEMU x64 下的 Bun 均通過兩個預設方法與子類別覆寫測試。ARM64 Native AOT causes 0。整份 ops.rs 已通過這段宣告，接著遇到 FnCallIndirect 的單元結構。

完整測試 260 項通過。2,277 檔匯入稽核維持不變，兩架構整樹各完整翻譯 26 檔。

### 由公開模組轉送標準庫父 trait 的型別宣告（JoinSemiLattice 已驗證）

lattice.rs 可產生 JoinSemiLattice<Self>，但 framework/mod.rs 的 pub use 原本只認得 interface、abstract class 和部分後端型別，因而回報未匯出 trait。現在會在原定義的作用域中用同一套宣告翻譯邏輯重新核對型別和標準庫匯入。驗證用的宣告與套件登記單獨建立，不會把檢查時的匯入寫進輸出。變更參數型別、父約束、標準庫匯入來源的舊輸出均被拒絕。這一步涵蓋不含預設實作、最多一個生命週期且不帶型別參數的公開 trait，尚未包含一般泛型 trait 或行內模組。

以原始 JoinSemiLattice 宣告測試 framework、crate 根模組及 rustc_borrowck 端的改名轉送。三層均使用 type，Bun 掃描確認無執行期依賴。只完成定義時，tsconfig 公開路徑指向 lattice.ts，增量加入公開模組後改指向 lib.ts。原始宣告相似度仍為 60.87%。三份縮小的匯入測資分別是 34%、12.96%、37.18%，只用於暫存驗證，沒有輸出整個上游檔案。

兩架構各 256 檔通過嚴格檢查。手寫的測試實作以 Object.assign 建立接收者時，ARM64 Native AOT 在測試檔報 1 個 builtin-result。改為等價的物件字面值，proven 3、guarded 0、unknown 0、causes 0。兩種寫法均在 Bun、ARM64 原生及 QEMU x64 下的 Bun 得到 true false 7。這是對轉送後型別的使用測試，未翻譯上游 join 的具體實作。

完整測試 261 項通過。合併稽核 2,277 檔和整樹輸出維持不變，兩架構各完整翻譯 26 檔。

### impl 標頭的完整路徑與型別轉送

原本 `impl<'tcx> crate::MirPass<'tcx> for InstSimplify` 只會讀到 crate。現在對帶生命週期參數的 trait 實作使用模組索引解析兩側路徑，檢查可見性、定義種類、型別和生命週期參數數量。行內路徑沿用既有匯入驗證，在 TS 型別位置用 import 表示，跨 crate 的公開轉送只輸出已驗證的成員。既有具名 use 保持原樣。

以 GCC coverage 實作改寫兩個 use 為完整路徑，最初額外產生兩條匯入時相似度只有 50.46%。改用行內型別後，crate 版本 60.43%，super 版本 60.16%。原始 GCC 和 SSA 檔仍為 60.78% 和 64.43%。兩架構各 256 檔通過嚴格檢查，Bun 移除型別後沒有執行期匯入。ARM64 Native AOT 在測試程式讀取函式 length 時有 1 個 unknown-object，改為直接呼叫後 causes 0，參數數量另由測試驗證。Bun、ARM64 原生和 QEMU x64 下的 Bun 均得到 true。

兩架構整樹輸出和基準相同，各完整翻譯 26 檔。「需要匯入 trait」作為首個錯誤的檔案由 15 減為 4。MirPass 和 QueryTypeOp 已能解析到方法或關聯型別。尚未處理一般方法本體、關聯型別實作、帶預設泛型的 DefId，以及沒有 for 的固有實作。ty::AliasTyKind 是型別別名，目前在接收者檢查時被拒絕。

完整測試 262 項通過。合併稽核結果與前一版逐位元組相同，覆蓋 2,277 檔、零失敗。

### 沒有泛型的 impl、型別別名與固有實作辨識

`impl crate::traits::BuilderMethods for Backend` 和 `impl Trait for Type` 原本會把 trait 名稱當成本地 struct。現在沿用帶生命週期的實作解析，延後到解析完所有匯入才組合方法表，保留文件註解。接收者也接受已核對的型別別名。rustc_public 的 ty::AliasTyKind 已推進到關聯型別。遇到 crate::AttributeParser 和 crate::MirBorrowckCtxt 時，先檢查是否屬於本 crate 及其泛型參數，並指出尚未支援跨模組固有實作，不會當成 trait。

以 SSA 的五個方法名建立無泛型縮小測資，trait 與本地 enum 實作相似度為 61.86% 和 60.08%。兩架構各 252 檔通過嚴格檢查。ARM64 Native AOT causes 0，Bun、ARM64 原生及 QEMU x64 下的 Bun 都得到 true true。前一階段的 GCC 測資也重跑通過。兩架構各有 22 個上游檔案的首個錯誤改變，仍各完整翻譯 26 檔。新辨識出的 ToJson 和 PartialEq 分別涉及本地 trait 和標準前置匯入，仍未翻譯。

完整測試 263 項通過。合併稽核仍為 2,277 檔、零失敗，報告與上一階段一致。

### 公開模組完成翻譯後仍可驗證 impl 方法

當 SSA traits/mod.rs 尚未翻譯時，公開路徑會指向 coverageinfo.ts。增量翻譯加入 mod.ts 之後，原本會在 mod.ts 尋找 interface，造成已能翻譯的 GCC 實作再次失敗。現在先確認同一 crate 的公開模組直接從正確的定義檔轉送該型別，再從定義檔核對方法名和參數數量。轉送到錯誤檔案、註解掉的介面及方法改名均會拒絕。具名 use 和行內路徑兩種消費端在新增公開模組前後分別保持相同輸出。尚未支援透過多層已翻譯模組逐層查找介面。

最小轉送測資只有 mod 和一條 pub use，相似度 24.64%，僅在暫存測試中使用。另用 SSA 十個完整子模組和排除 builder、backend、write 的 traits/mod.rs 片段驗證，十檔均達 60%，片段為 60.14%。原始 GCC coverageinfo.rs 仍為 60.78%，改用 crate 和 super 行內路徑的測資分別為 60.43% 和 60.16%。兩架構各 340 檔通過嚴格檢查，ARM64 Native AOT causes 0，Bun、ARM64 原生和 QEMU x64 下的 Bun 皆得到 true。x64 尚未驗證原生 AOT。

完整測試 263 項通過，另以擴充後的 SSA CodegenMethods 測試驗證原始 GCC 消費端及錯誤轉送。合併稽核 2,277 檔、零失敗。兩架構整樹各完整翻譯 26 檔，各有 34 檔以「依賴未翻譯」為首個錯誤。

### 結構欄位的 crate 相對型別匯入

`crate::queries::Providers` 和 `crate::hooks::Providers` 同名但來自不同的巨集展開。現在直接寫在公開 struct 欄位上的 `crate::模組::型別` 可從原模組驗證可見性、型別及泛型參數，透過當前檔案的宣告檔轉送型別命名空間。每個 crate 都有自己的相對路徑，不會把 crate 放到全域 tsconfig 共用。來源為已翻譯的模組時仍走原本的模組匯入。

rustc_middle/src/util/mod.rs 首先用 interface、明確 type 匯入產生 57.53% 的版本。改用 declare class 的 public 欄位，加上由 Bun 確認擦除後 JS 完全相同的命名空間匯入，達到 60.10%。測試提供暫時的 bug 子模組，確認執行期只引用它，並拒絕不存在的欄位型別、錯誤泛型數量和缺少子模組。兩架構各 257 檔通過嚴格檢查，ARM64 Native AOT causes 0，Bun、ARM64 原生及 QEMU x64 下的 Bun 皆得到 true true。尚未翻譯實際的 bug.rs，整樹仍各完整翻譯 26 檔。

完整測試 264 項通過。2,277 檔合併稽核和整樹輸出與前一版相同。

### 查詢提供者的跨模組匯入與原地註冊（rustc_middle/src/util 兩檔）

原本 bug.rs 的無回傳值函式會卡在預期箭頭，util/mod.rs 則因缺少 bug 子模組停止。現在會從展開後的查詢表函式指標取得上下文型別，核對 cfg 選定的 Key、LocalKey、Value、ProvidedValue。透過 reexport 匯入的 rustc_hir::def_id::DefId 與查詢定義都指向同一個 rustc_span 型別。診斷方法從上下文實作的回傳型別解析，並檢查查詢結果可轉入接收端的參數型別。子模組的 crate::query::Providers 和父模組的 crate::queries::Providers 共用型別，同名的 hooks::Providers 仍保持獨立。

支援範圍是模組內的公開、無回傳值查詢函式及一個透過可變參照更新函式表的註冊函式。函式本體目前支援由上下文取得接收者、查詢結果和字串訊息的呼叫。只有欄位簡寫對應本模組函式、且更新基底是同一個借用時才改成逐欄位賦值。宣告中待安裝的欄位允許尚未註冊。查詢快取、診斷系統及其他 provider 的實作尚未翻譯。

兩份完整上游原檔相似度為 bug.rs 63.64%、mod.rs 60.10%。嚴格檢查通過，改傳 hooks 或 extern_queries 的負向測試各得到 TS2345。以測試物件提供上下文、鍵及診斷接收者，安裝後呼叫原本的欄位，確認同一個鍵、span 與原始訊息，其他欄位仍為 123。兩架構各 261 檔通過測試程式的嚴格檢查。Bun、ARM64 Native AOT 和 QEMU x64 下的 Bun 結果相同。ARM64 causes 0，unknown 3，guarded 0，proven 0。x64 尚未測試原生 AOT。

兩架構整樹輸出相同，完整翻譯由 26 增為 28 檔，剩下 2,249 檔。「依賴未翻譯」作為首個錯誤由 34 降為 33 檔。單檔增量輸出與完整重建的差異僅為不同目的目錄至 src/compat.ts 的相對路徑。

完整測試 265 項通過，專案嚴格檢查 265 檔通過。2,277 檔合併匯入稽核維持零失敗。

### 從 symbols! 取得 sym 和 kw 的常數值

原先獨立示範只宣告 sym.main。現在有模組索引時，翻譯器沿著 Rust 匯入、改名及萬用轉送找到巨集產生的常數，核對 Symbol::new 的輸出模板，再取用已驗證的字串。沒有提供 CFG_RELEASE 時，仍可使用與環境無關的常數。不會補出缺少的環境值，也不會把不完整的符號索引當成完整巨集展開。獨立示範仍保留沒有來源樹時的簡易宣告。

原始 entry.rs 輸出不變，相似度 68.19%。改名匯入並讀取 proc_dash_macro 的測資為 67.07%，值為 proc-macro。另檢查 kw::Match、錯誤型別、未知符號以及明確傳入的中文與 emoji 版本字串。兩架構嚴格檢查通過，ARM64 Native AOT causes 0，Bun、ARM64 原生與 QEMU x64 的 Bun 皆得到 1 1 0 0。整樹兩架構仍各完整翻譯 28 檔，2,277 檔合併稽核與上版一致。

完整測試 266 項通過，專案嚴格檢查 265 檔通過。

### 翻譯 allocator 靜態表並驗證兩個後端的匯入

新增對共享切片中巢狀結構常值、&str 常數及以 Symbol 參數插值的簡單 format! 支援。翻譯器核對欄位與型別，保留 Some 呼叫，逐層用 Object.freeze 保護靜態資料。型別斷言版本相似度達 75.70%，但執行時仍可修改資料，因此採用相似度 66.65% 的凍結版本。此階段只翻譯配置器的介面資料和名稱函式。LLVM 與 GCC 後端各取原始 allocator 匯入群組測試，兩個後端本身仍待翻譯。

ARM64 Native AOT causes 0。Bun、ARM64 原生程式與 QEMU x64 Bun 的四筆配置器資料、七個輸入參數及中文和 emoji 名稱一致。完整測試 267 項通過，嚴格檢查 266 檔通過。兩架構各完整翻譯 29 / 2,277 檔，合併匯入稽核與上版一致。expand/mod.rs 下一個未翻譯依賴是 autodiff_attrs.rs，其 DiffMode 為 enum，目前 impl 翻譯只接受 struct。

### 讓 Symbol 在型別匯入與執行時共用字串表示

把 allocator 的 ALLOC_ERROR_HANDLER 傳入 rustc_span::{Symbol}、經 types/rustc_span 轉送後再呼叫 global_fn_name，原先嚴格檢查會報 TS2322 和 TS2345。現在透過定義來源辨別 rustc_span::symbol::Symbol，讓型別宣告產生器與符號常數使用同一判斷。ByteSymbol 等其他型別仍保留原本的獨立身分。

兩架構整樹重建只變動 symbol.types.d.ts，完整翻譯仍各 29 檔。diagnostic_items.rs 相似度 60.06%，allocator.rs 維持 66.65%。跨模組測試通過嚴格檢查，ARM64 Native AOT causes 0，Bun、ARM64 原生程式和 QEMU x64 Bun 皆輸出 __rust_alloc_error_handler。合併匯入稽核與上版一致。

### 讓群組匯入的列舉同時提供型別與建構函式

以 rustc_attr_ir/src/data_structures.rs 的 RustcAutodiff、兩個 impl 及 AutoDiffItem 為消費端，取用原始碼中這段需要的匯入和 derive。在 rustc_ast/src/expand/autodiff_attrs.rs 整檔尚未翻譯時，也能經原本的群組 use 取得 DiffMode 和 DiffActivity。後者混合無資料變體與帶 Option<u32> 的變體，建構函式保留原始位置，Some(0) 和 None 分別保留 0 和 null。解析時檢查定義端的 Option 與純量是否被遮蔽。

只匯出建構函式物件會讓欄位反覆出現 Variant<typeof ...>。省略工廠回傳型別又會把可變欄位限縮到初始變體，嚴格檢查無法通過。現在由自動產生的群組模組同名轉送值和型別，保留 class 呼叫位置和明確的工廠回傳型別。只有在確認 thin-vec 來源與空建構函式簽名後，才會用相容層的 Vec.new() 建立獨立空陣列。這不涵蓋 ThinVec 的記憶體佈局或其他方法。

DiffMode 宣告相似度 89.80%，DiffActivity 宣告 66.67%，消費端片段 62.45%。兩架構探針嚴格檢查通過，ARM64 Native AOT causes 0。Bun、ARM64 原生與 QEMU x64 Bun 的判斷方法、向量、TypeTree 及中文與 emoji 名稱結果一致。增量輸出保留同名型別。兩個來源檔都尚未完整翻譯，整樹完整輸出仍各 29 檔，合併匯入稽核與上版一致。DiffMode::all_modes 所需的列舉 impl 及符號切片仍待處理。

### 解析透過字元索引建立的 Symbol 常數

sym::C、sym::f 和 sym::d 的值由 const fn 建立。翻譯器從 symbols! 的預填順序與展開後的基準索引取得連續字元表，再核對來源函式的參數、範圍、位移、失敗分支及常數呼叫。沒有宣告的 sym::Z 仍會拒絕。sym_generated::* 匯入的 Option、char、u32 常數屬於值命名空間，不會遮蔽同名型別。此功能只涵蓋已驗證的字元表查詢，尚未通用求值 const fn。

entry.rs 改名匯入測資中 C、f、d 的相似度各 68.78%，kw::MacroRules 經 sym::macro_rules 轉送為 67.21%。測試涵蓋有無 CFG_RELEASE、錯誤位移與預填順序變動。Bun、ARM64 原生和 QEMU x64 Bun 皆輸出 1 1 1 1 1 0 0，ARM64 Native AOT causes 0。兩架構完整翻譯仍各 29 檔，合併匯入稽核與上版相同。

### 待決定的列舉靜態符號切片

暫存實驗只比較 DiffMode、DiffActivity 的宣告、Symbol 和 sym 匯入與 all_modes、all_activities 兩個關聯函式。使用 sym 輔助模組時，共用凍結陣列的主片段相似度 61.59%。模擬 expected_specific_argument 接收切片並核對 JSON，ARM64 AOT causes 0。額外在兩個回傳值直接呼叫 join() 會出現 4 個 causes，位置在呼叫端。每次凍結新陣列為 61.02% 和 2 個 causes，僅用 as const 為 56.34% 和 0 個 causes，但後者沒有執行時凍結。這些寫法都還沒有套用到翻譯器。

### SSA write.rs 的標準庫匯入、關聯函式與重新匯出

rustc_codegen_ssa/src/traits/write.rs 同時有接收 self 的實例方法和 B::run_thin_lto 這類關聯函式。TS 沒有 abstract static 方法，因此產生抽象類別和同名的純型別 namespace。實作端可用 WriteBackendMethods.Static<Self> 核對靜態簽名。透過上層 pub use 仍可讀到這個型別，也可直接呼叫靜態預設方法。ModuleBufferMethods 僅在型別空間轉送。

Clone、Send、Sync 以及 PathBuf 沿標準庫路徑解析。Box<dyn Any> 先驗證 Box 和 Any 的來源，輸出 unknown，預設的 Box::new(()) 用 null 表示。這不模擬裝箱配置、釋放或動態向下轉型。只有在來源定義確為 ! 的型別別名、方法簽名相符且空 match 完整時，才允許轉成 never 接收者。LTO 的外部結構和泛型別名保留型別身分，尚未包含其運算實作。

整檔相似度 62.02%。另外從 traits/mod.rs 只移除未完成的 backend 和 builder 兩組宣告及轉送，保留其餘 11 個子模組，該片段相似度 60.00%。直接匯入和經上層重新匯出的兩種測試都通過嚴格檢查，ARM64 Native AOT causes 0。Bun、ARM64 原生及 QEMU x64 Bun 均確認 supports_parallel() 為 true，thread_profiler() 為 null。兩架構完整依賴整樹各成功 30 / 2,277 檔。

### SSA 關聯型別宣告與匯入約束（部分解決）

原本只在其他模組使用關聯型別時產生 Types，直接讀取宣告時卻要求第一項是 fn。現在頂層純關聯型別 trait 共用同一套投影，直接輸出保留原名。顯式 use、as 別名和版本對應的 prelude 會確認約束指向可見的 trait，允許 PartialEq<Rhs = Self> 這類所有型別參數都有預設值的宣告。泛型欄位只表示型別關係，沒有檢查 Rust trait 的實作。

取 backend.rs 的 BackendTypes 和原本 Hash、CodegenObject 兩條 use，片段相似度 67.28%（只計 trait 為 64.22%）。嚴格檢查驗證與既有 Types 雙向相容，ARM64 Native AOT 測試為 0 causes，Bun、ARM64 原生及 QEMU x64 Bun 的欄位型別使用範例輸出一致。介面本身會在執行前消除。整檔仍卡在 CodegenBackend::init 的預設方法，未計入完整翻譯檔數。

### compiler 內的 auto trait 與方法生命週期（部分解決）

ExtraBackendMethods 從 rustc_data_structures::sync 匯入 DynSend、DynSync。sync 透過 pub use crate::marker::* 轉送這兩個空的 unsafe auto trait。現在確認可見性、宣告種類和參數後，依定義路徑產生各自的 unique symbol，並由公開的群組路徑轉送。型別身分可區分，尚未推導 Rust 自動實作、負實作或平行安全性。方法宣告的生命週期只在該方法的簽名內有效。

取 backend.rs 的 ExtraBackendMethods 與其使用的匯入，九條分開的 TS 匯入相似度為 40.20%。保留外部群組路徑和順序、本地與隱含型別共用 @backend.d.ts，Bun 確認消除型別後的 JS 相同才採用，片段相似度 60.70%。直接載入產生的模組並驗證兩個方法的回傳型別，嚴格檢查通過，ARM64 Native AOT 為 0 causes，Bun、ARM64 原生、QEMU x64 Bun 均印出 true true 🦀。這是介面與匯入測試，未執行 codegen_allocator 或 compile_codegen_unit 的實作。backend.rs 整檔仍需處理 CodegenBackend 的預設方法。

### CodegenBackend 初始化與列舉向量（部分解決）

對沒有父 trait、以 Default::default() 和結構常值組成二元組的預設方法，按 use 路徑解析回傳型別。探索階段保留 struct 的 derive(Default)，核對完整公開欄位和 prelude 來源。CodegenBackendInit 的 thin_lto_supported 明寫為 true，不能套用 bool 的一般預設值 false。TargetConfig 的空集合會核對單欄包裝、Default 實作以及 FxHashSet、FxBuildHasher 來源，使用新的 JS Set。這只涵蓋目前的空集合建構，尚未實作 UnordSet 的完整 API。建構函式和型別轉送由翻譯器產生在同目錄的 @backend.defaults.ts。

呼叫 init 兩次，解構後寫入第一組的向量和集合，再讀第二組。陣列版有 24 個 ARM64 AOT causes，來源是取出欄位後無法確認物件與方法。改用既有 Pair 的 first 和 second 後降到 0。這項選擇限於這類回傳兩個結構的預設方法，後續 rustc_interface 的解構呼叫端也要對應，尚未翻譯該檔。

保留使用到的匯入，name 到 init 片段相似度 62.12%，延伸到 has_mnemonic 為 63.16%。透過 rustc_structures 的公開路徑取得 CrateType，vec! 產生的七個變體順序為 0 到 6。兩組測試皆通過 strict，Bun、ARM64 Native AOT 和 QEMU x64 Bun 回傳相同結果，含 🦀。兩次 ARM64 AOT 皆 proven 6、unknown 0、guarded 0、causes 0。backend.rs 整檔仍停在 metadata_loader 的 Box::new，尚未取得可執行的 DefaultMetadataLoader。

### 動態 trait 別名的跨 crate 匯入（部分解決）

rustc_metadata/src/creader.rs 的 MetadataLoaderDyn 由本地 MetadataLoader 與四個 auto trait 組成。透過 sync::{self} 引用的 DynSend 和 DynSync 沿公開路徑轉送，型別身分仍來自 marker 模組。讀取方法的 Result、String 先核對標準庫來源，Path、Target 和 OwnedSlice 在定義端解析。即使整個 creader.rs 尚未翻譯，匯入時也可由原始宣告產生 .d.ts 和 tsconfig 路徑。直接翻譯與經由 SSA 匯入的宣告內容一致。嚴格檢查拒絕缺少 DynSync 的實作，也拒絕交換 Target 和 Path。

Box<dyn Any> 現在保留為 Box<Any>，包含方法引數和回傳型別。Box<T> 只表示 JS 中持有的值，Any 為 unknown。這次也核對了 Option<&mut IncrCompSession>。creader.rs 宣告與所用匯入片段相似度 60.92%。CodegenBackend 從 name 到 post_codegen_metrics 的測試片段保留 metadata_loader 簽名、移除其方法本體，相似度 60.81%。這組測試使用回傳 Err 的測試載入器，尚未翻譯 Box::new(crate::back::metadata::DefaultMetadataLoader) 或實際讀取 rlib、dylib，也未包含 link。不能計為 backend.rs 整檔完成。

write.rs 整檔重建後相似度 62.01%，經由 11 個子模組的 traits/mod.rs 片段仍為 60.00%。上面四組均通過 strict、ARM64 Native AOT causes 0，Bun、ARM64 原生與 QEMU x64 Bun 的各組結果一致。

### Box::new 的無欄位結構匯入（部分解決）

保留 CodegenBackend 從 name 到 post_codegen_metrics 的方法本體及所用匯入。直接匯入 DefaultMetadataLoader 並以短名稱建構的相似度為 59.72%。改由翻譯器在 @backend.defaults.ts 依路徑建立巢狀物件，產生 `return Box.new(new crate.back.metadata.DefaultMetadataLoader());`，相似度提高至 60.72%。Box.new 保留傳入物件，沒有模擬 Rust 配置器或所有權。

目前處理同 crate、檔案頂層的公開無欄位結構，要求定義模組有可解析的 `impl Trait for Unit`。藉由 Bun 消去型別後的 JS 檢查匯出類別、簡單的實例方法及參數數量，另產生主 trait 的建構式型別檢查。auto trait 標記沿用動態別名，尚未推導負向 impl。

實驗提供端僅供測試，兩個方法分別回傳含 🦀 和「測試」的錯誤。兩個架構均通過 strict，Bun、ARM64 Native AOT 和 QEMU x64 Bun 輸出相同，ARM64 AOT proven 8、unknown 0、guarded 0、causes 0。整樹重建仍各完成 30 個檔案。backend.rs 已定位到缺少的 back/metadata.rs，仍須翻譯實際讀取 rlib、dylib 的程式碼和後續 link 方法。

### 公開無欄位結構的型別與值（部分解決）

`pub struct DefaultMetadataLoader;` 產生 `export class DefaultMetadataLoader {}`。型別位置沿用原名，值位置建構新實例。匯入時沿 Rust 路徑檢查提供端，拒絕只有 declare class 的值。空類別可以建構，但無法通過上一階段要求兩個讀取方法的 Box::new 檢查。這次沒有為 metadata.rs 補上假的讀取方法。

metadata.rs、archive.rs 中兩個原始宣告各為 64.71%、66.67%。跨 crate 測試提供端合併這兩個宣告，為 67.14%。使用端透過 as、萬用匯入及完整路徑建立實例，將同模組的匯入合併並去除未使用的萬用匯入後，由 54.49% 提高到 65.67%。兩架構通過 strict，Bun、ARM64 Native AOT 和 QEMU x64 Bun 均驗證類別身分及不同實例，ARM64 causes 0。另重跑原有的 CodegenBackend 測試片段，60.72%、causes 0。兩架構整樹產物相同，各完成 30 檔。純轉送的合成測試中，單行 pub use 改寫成 export from 僅 45.71%，仍受相似度門檻限制。

限制可見性的無欄位結構尚待決定。rustc_middle/src/query/modifiers.rs 整檔包含十個供文件與查詢巨集使用的 pub(crate) 標記。直接 export class 為 46.83%、ARM64 causes 0。以 @pub(crate) 裝飾器保留可見性資訊為 60.10%、causes 10。Bun 指出裝飾器可替換類別，每項於模組載入時觸發一次。兩種方案均未套用至限制可見性的結構。保留整檔 60% 門檻，新增短名稱 X 未達門檻時不寫入的測試。

### 未完成模組的字串常數與私有 static（部分解決）

rustc_codegen_ssa/src/back/metadata.rs 的 METADATA_FILENAME 由 rustc_metadata/src/fs.rs 匯入。定義檔尚未翻譯時，從 Rust 宣告擷取完整的公開、不可變字串常值，沿用同一套字串跳脫檢查和相似度門檻。輔助模組由 tsconfig 指到 fs.METADATA_FILENAME.ts。已有正式輸出時直接向原模組匯入。私有 AIX_METADATA_SYMBOL_NAME 留在檔案內。拒絕私有匯入、只有宣告的提供端、無法求值的 concat! 及遮蔽原生 str 的同名型別。std::str 模組可以和原生 str 並存。

METADATA_FILENAME 宣告相似度 81.25%，DefaultMetadataLoader 和私有 static 兩個宣告合計 73.96%。在原始宣告與匯入後加入兩個測試用長度函式，Buffer.byteLength 直接改寫為 53.51%，保留 str(value).as_bytes().length 為 62.69%，但兩次 Buffer 屬性存取造成 2 個 ARM64 AOT causes。採用 str(value).as_bytes_len() 轉呼叫既有的 UTF-8 長度方法，避免配置暫存 Buffer，相似度 62.12%、causes 0。需要實際位元組時仍使用 str(value).as_bytes()。加入 memchr 尋找 lib.rmeta 的句點後為 62.04%，偏移 3，兩個長度為 9 和 19。ARM64 AOT proven 9、unknown 0、guarded 0、causes 0。另以轉送和改名的原始字串「路徑🦀」驗證 UTF-8 長度 10、emoji 位元組偏移 6。

整樹重建仍為每個架構 30 檔。allocator.rs 的字串常數標註改為 string，整檔相似度 66.56%、ARM64 causes 0。上述長度、搜尋及 allocator 探針均通過 strict，Bun、ARM64 Native AOT 和 QEMU x64 Bun 的結果一致。metadata.rs 下一處為 load_metadata_with 使用的 impl for<'a> FnOnce，讀取檔案和解析封存格式尚未完成。

### 模組限定的字串與 pub(crate)（部分解決）

link.rs 同時使用跨 crate 的 METADATA_FILENAME 和同 crate 的 rmeta_link::FILENAME。現在會在解析每個成員時檢查可見性，保留模組別名，並在使用端的 @link.str.ts 只轉送用到的字串。使用端若也需要該模組未翻譯的函式，仍會要求完整依賴。跨 crate 讀取及公開轉送 crate 內限定常數都會失敗。這一項只涵蓋字串，和 query/modifiers.rs 的無欄位結構分開處理。

rmeta_link.rs 的 FILENAME、SECTION 宣告相似度各為 73.91%、71.43%。測試取用 link.rs 的檔名判斷，另以測試函式檢查 SECTION.to_string() 與位元組長度。使用端相似度 60.36%，接受 lib.rmeta 和 lib.rmeta-link，拒絕 lib.rmeta🦀，傳回 .rmeta-link 和長度 14。兩架構通過 strict，Bun、ARM64 Native AOT、QEMU x64 Bun 輸出相同，ARM64 proven 6、unknown 0、guarded 0、causes 0。兩架構整樹均完成 30 檔，link.rs 尚未完整翻譯。

### load_metadata_with 讀檔與 FnOnce（實驗，未套用）

用手寫 TS 比較 metadata.rs 中 File、Path、Mmap、OwnedSlice、try_slice_owned 匯入與 DefaultMetadataLoader 到 load_metadata_with 的片段。保留 map_err、and_then 和 path.display()，以型別別名表示 FnOnce 和 Result，片段相似度 64.49%。這個數字不含相容層，也不代表翻譯器已支援該函式。

測試中的 Bun.mmap 使用 shared: false，但仍以讀寫模式開檔，0444 檔案實測得到 EACCES。只使用 mmap、單一回呼時 ARM64 causes 0，加入另一個回呼後有 1 個 many-functions。改為 readFileSync 或在 mmap 失敗時使用 readFileSync，兩種回呼合計都有 2 個 causes，另一個來自 fs 呼叫。備援版覆蓋成功切片、回呼錯誤、空檔、缺檔、目錄、唯讀檔與含 emoji 的路徑，Bun、ARM64 Native AOT、QEMU x64 Bun 輸出相同。未放寬門檻。仍須處理唯讀開檔、回呼分派及 Rust 所有權和生命週期語義。

### Arc 位元組切片與結構方法（部分解決）

rustc_middle/src/middle/debugger_visualizer.rs 使用 std::sync::Arc。此版標準庫的實際定義在 alloc::rcs::arc::Arc。解析匯入時比對 std::sync::Arc 指向的定義及 alloc 的來源，讓別名和多層重新匯出共用相同規則。測試另有一個同名的非標準庫實作，必須拒絕。

Arc<[u8]> 以 Uint8Array 共用資料。翻譯器檢查建構時的欄位與參數型別，支援 Some、None、Arc::clone(&self.field) 和已確認衍生 Copy 的無資料列舉欄位。保留 Type.new(...) 和物件方法呼叫。第一版把結構名稱再寫一次作為基底泛型，整檔相似度 58.80%。改用 protected 建構子，欄位檢查由翻譯器負責，整檔達 60.79%。兩版 ARM64 Native AOT 均為 0 causes。

Bun、ARM64 Native AOT、QEMU x64 Bun 的探針均確認 path_erased() 回傳新物件，清除新物件路徑且保留原始 emoji 路徑、列舉值及相同的位元組陣列。探針使用代入值測試尚未完整翻譯的 PathBuf 和 DebuggerVisualizerType。JS 端仍可修改 Uint8Array，尚未支援一般 Arc<T> 的可變性、跨執行緒原子操作或 Rust 引用計數。

兩架構整樹各完成 31 / 2,277 檔，新增 debugger_visualizer.ts 與自動產生的 tsconfig 對應。三組設定合併的匯入稽核與上版一致。完整測試 280 項通過，嚴格檢查 279 檔通過。

### 同一項目的多條萬用匯入路徑（已修正）

對照 compiler/rustc_resolve/src/imports.rs 和 lib.rs 的 DeclData::vis。原先名稱查找會取最後一條路徑，TS 輸出則偏好寫有 pub 的路徑，兩者都可能遺失可見性更廣的轉送。現在先取每條路徑受來源和 use 共同限制的可見範圍，再對同一定義保留其中最廣的一條。不同變體仍按名稱衝突處理，明確匯入仍優先。

測試取用 rustc_structures 的 CrateType 和 rustc_resolve/src/late/weak_lang_items.rs 的 match，在測試 crate 加入三條轉送路徑。兩種順序都能跨 crate 使用公開項目，只有 pub(crate) 和私有路徑時則拒絕跨 crate 存取。自動產生的 tsconfig 指向原始列舉。使用端片段相似度 60.88%，七個變體在 Bun、ARM64 Native AOT、QEMU x64 Bun 結果相同，ARM64 causes 0。另以 rustc_lint_defs 的 Level::is_error 改成獨立函式試譯，switch 寫法只有 51.87%，沒有套用到輸出。兩架構整樹各 31 檔，原輸出沒有改動。

### 未被使用的明確轉送（稽核已修正）

先前 audit() 只確認匯入端能否讀取項目，若沒有人使用轉送後的名稱，就會漏報 pub use 擴大可見性的錯誤。現在對已解析的具名轉送套用與翻譯相同的可見性檢查。萬用匯入仍逐項限制，不會因為來源模組是私有就拒絕其公開成員。未取得來源的外部依賴保留原本分類。

測試中的型別、列舉變體和 pub(super) 結構三種非法轉送原本都沒有報錯，現在均為 resolution-error，另外四項合法匯入仍可解析。上一階段完整測試 281 項通過。本次重跑直接使用稽核的 21 項測試與 279 檔嚴格檢查，全部通過。ARM64、x64 和備援設定合併涵蓋 2,277 檔，稽核 JSON 與修正前一致。本階段只變更稽核，不變更 TS 輸出。

### 循環萬用匯入的快取（已修正）

rustc_middle/src/mir/mod.rs 以 pub use terminator::* 轉送名稱，terminator.rs 也有 use super::*。以同類結構建立三個互相轉送的測試模組，加入同一定義的私有路徑後，先查 bridge 會使後續的 api::Choice 被誤判為不可見。現在追蹤查找途中被循環截斷的路徑，在回到該路徑的起點之前，不快取部分結果。兩種查找順序的型別和變體均正確，缺少的名稱仍回傳未解析，重複查找互相衝突的變體也不會誤用快取。

將上一階段的 CrateType 測試改用循環轉送並預先查找 bridge，使用端相似度 60.88%。兩架構通過嚴格檢查，Bun、ARM64 原生程式及 QEMU x64 Bun 的七筆結果一致，ARM64 AOT causes 0。兩架構完整輸出與三組匯入稽核皆與上版相同。

### 匯入數字列舉的常值方法（部分解決）

延續前次 Level::is_error 試譯。這次從定義端擷取 rustc_lint_defs 的 Level 宣告及 as_str、is_error 兩個原始方法。除了區塊內 use Enum::*，也解析明寫 Enum::Variant 或 Self::Variant 的分支。只接受完整且不重複的變體，回傳值限布林或簡單字串常值。對應的 TS 在模組載入時以實際判別值建表。第一次以巢狀 for of 走訪，Bun AOT 指出陣列迭代器結果未知，causes 1。改用索引讀取後兩個方法合併宣告的相似度為 60.87%，causes 0。

在 rustc_lint/src/levels.rs 的上下文，依 insert_spec 裡 Forbid 允許內層 Deny 的條件建立獨立測試函式。Level 為數值，沒有 JS 實例方法，所以 level.is_error() 轉為匯入的 Level$is_error(level)。直接匯入的測試函式相似度 64.37%。在 rustc_driver_impl 中經 rustc_lint 的 pub use rustc_lint_defs::Level::{self, *} 轉送，再以 LintLevel 為別名，測試函式為 60.98%。兩條路徑的 tsconfig 指向同一個 lib.Level.enum.ts。Bun、ARM64 Native AOT、QEMU x64 Bun 的六個字串、錯誤判斷及降級條件相符，兩版 ARM64 均 proven 6、unknown 0、guarded 0、causes 0。

數字僅涵蓋上述宣告與測試函式。以 rustc_errors 的 unused_externs 邏輯試作兩個短包裝函式，改寫呼叫及增加匯入後合計只有 46.65%，合併為單一條件函式為 41.36%，均未寫入 output。帶參數的方法、額外語句、守衛及 unreachable! 分支仍未納入此規則。

完整套件 284 項通過。補上轉送別名後另外重跑該測試，34 個斷言通過。嚴格檢查 279 檔通過。兩架構各完成 31 檔，整樹輸出及三組設定的稽核 JSON 與上版一致。

### 萬用匯入的數字列舉方法（已修正）

將上次的 lint 等級判斷改成 use rustc_lint_defs::* 後，原輸出只引入列舉，卻保留了數字上的 level.is_error()。Bun 嚴格檢查報 TS2339。現在沿用函式簽名所在模組的萬用匯入查找，從同一份列舉檔載入方法和判別值。區塊內的 use 不會改變參數的型別，局部變數遮蔽接收者時仍會拒絕。

測試函式經 rustc_lint_defs::* 匯入為 62.45%，經 rustc_lint::* 轉送為 61.72%。同時從 rustc_errors::* 引入不同的 Level 時會拒絕，另有明確匯入則以其為準。兩種路徑的六個等級在 Bun、ARM64 原生程式與 QEMU x64 Bun 的結果一致，ARM64 均 proven 6、unknown 0、guarded 0、causes 0。兩架構整樹輸出及三組匯入稽核皆與上版相同。

### 完整列舉路徑與模組別名的方法轉送（已修正）

rustc_errors 的部分參數直接寫 rustc_lint_defs::Level。這類完整路徑原先會產生命名空間匯入，但數字上仍留下 JS 不支援的 is_error()。現在翻譯器會把方法轉送到對應的 .enums.ts，先驗證原始列舉定義和方法，再使用 Level$is_error 這類名稱，避免與同名模組函式衝突。tsconfig 記錄每個使用端的轉送需求。若只移除一個使用端的方法呼叫，該路徑仍能使用原來的變體，其他路徑仍保留所需方法。

沿用 lint 降級條件測試函式，完整路徑 rustc_lint_defs::Level 為 62.54%，經 rustc_lint::Level 轉送為 63.94%，另建含同名函式的測試 crate，使用依賴別名和模組別名為 67.82%。三種寫法均通過兩架構 strict，六個等級的字串與布林判斷在 Bun、ARM64 原生程式和 QEMU x64 Bun 相同，ARM64 proven 9、unknown 0、guarded 0、causes 0。這些是使用端片段的數字，尚未完整翻譯 rustc_errors。

完整測試 286 項、嚴格檢查 279 檔通過。兩架構各完成 31 檔，輸出與三組設定的匯入稽核皆與前版相同。

### 依 crate 根與編譯目標決定 extern prelude（部分解決）

原先每個目標都自動取得 std、core、alloc、test 和 proc_macro。提供標準庫來源後，連沒有宣告 alloc 的一般 crate 都能找到 alloc::Item。對照 compiler/rustc_resolve/src/lib.rs 的 build_extern_prelude，現在僅依根屬性自動提供 std 和 core。no_std 關閉 std，no_core 同時關閉兩者。明確依賴及 extern crate 別名仍可解析，proc-macro 函式庫的 proc_macro 不會傳給建置腳本或整合測試。原有兩個普通 crate 的測試現在明列 proc_macro 依賴。尚未涵蓋所有 rustc 命令列選項與 Cargo workspace 規則。

在 rustc_codegen_gcc/example/alloc_example.rs 中，extern crate alloc 可追到 library/alloc/src/boxed.rs 的 Box，std 不可見。在 rustc_codegen_cranelift/example/mini_core_hello_world.rs 中，Option 來自 mini_core.rs，未自動引入 std 或 core。兩架構都核對了實際來源檔。另於 alloc_example 的模組上下文翻譯測試用的兩個 core::cmp::Ordering 函式，片段相似度 61.67%，嚴格檢查通過。Bun、ARM64 原生程式和 QEMU x64 Bun 均輸出 -1、1、0、-1，ARM64 AOT causes 0。尚未完整翻譯這兩個上游範例。

完整測試 287 項通過，補上上游獨立入口斷言後另跑該測試 60 個斷言通過。嚴格檢查 279 檔通過，兩個架構各完整翻譯 31 檔，整樹輸出及三組匯入稽核 JSON 與上版一致。

### no_std 的宣告巨集（部分解決）

對照 compiler/rustc_builtin_macros/src/standard_library_imports.rs，預設巨集來源依 crate 屬性選 std 或 core。原本 no_std 連 core 都略過，現在 --library 會查對應 edition 的 prelude。以 --macro-source 單獨提供規則時，會分開記錄兩者的 macro_export。僅宣告 extern crate std 不會取代 core 的預設巨集，明列 #[macro_use(declare)] 才會引入指定巨集。本地 macro_rules 優先，no_core 和 no_implicit_prelude 會關閉自動查找。

在測試用的 no_std crate 中，提供給 core 的測試巨集在子模組宣告三個無資料變體的列舉。使用端兩個函式與匯入合計相似度 62.96%，兩架構 strict 通過，Bun、ARM64 原生程式與 QEMU x64 Bun 都輸出 0、2、1、0，ARM64 AOT causes 0。這裡量的是使用端，巨集規則為測試資料。改讓巨集重新匯出真正的 core::cmp::Ordering 時，解析已能找到 cmp.rs，但輸出 TS 仍被來源樹外實作檢查擋下。

完整測試 288 項通過，嚴格檢查 279 檔通過。兩個架構各完整翻譯 31 檔，輸出與三組匯入稽核結果均與上版一致。

### 經本地模組具名匯入標準庫列舉（部分解決）

上一節的重新匯出案例已修正。Rust 可見性檢查通過後，若本地模組公開轉送的是標準庫中可驗證的無資料列舉，具名使用端可以直接共用原始定義。測試同時涵蓋巨集產生的 pub use、手寫別名及不可見的私有別名。尚未把這條規則套用到 glob 或直接匯入變體。

以測試巨集重新匯出 ../rust/library/core/src/cmp.rs 的 Ordering，使用端保留 use crate::exports::Ordering 和兩個比較函式。相似度 60.33%，兩架構 strict 通過，Bun、ARM64 原生程式及 QEMU x64 Bun 都輸出 -1、1、0、-1，ARM64 AOT causes 0。兩架構各完整翻譯 31 檔，整樹輸出與三組匯入稽核和上一版一致。

完整測試 289 項通過，嚴格檢查 279 檔通過。

### no_std 關聯型別的 trait 約束（部分解決）

原先 no_std 會跳過所有隱式 trait 約束。現在關聯型別會查 core 對應 edition 的 prelude，並保留遮蔽、no_implicit_prelude、no_core 和來源檢查。從 rustc_codegen_ssa/src/traits/backend.rs 擷取 BackendTypes 及相關 use，在 no_std 測試 crate 將 std::hash 改成 core::hash，保留 super::CodegenObject。使用 ../rust/library 時含匯入相似度 67.38%。兩架構 strict、Bun、QEMU x64 Bun 和 ARM64 原生程式通過，AOT causes 0。輸出是純型別介面，執行時沒有 trait 實作或方法呼叫。

### no_std 父 trait（實驗，未套用）

將 JoinSemiLattice、MayLeak、Erasable 和 ConstraintSpan 四段上游宣告放入 no_std 測試 crate，將 std:: 路徑改為 core::。例如 pub trait MayLeak: Copy { fn may_leak(self) -> bool; } 產生 export type MayLeak = Copy & { may_leak(): bool; }。宣告部分 62.33%，但每個 trait 分開 import type 時整段 32.86%，改為 import type { Eq, Copy, Clone } from "traits/core/prelude/rust_2024" 時整段 42.02%。兩者均保留 core::fmt 和 core::hash 的型別身分，兩架構 strict 通過，純型別模組 ARM64 AOT 均為 0 causes。兩個候選都低於整段 60%，建議繼續保留門檻。

關聯型別修改通過 290 項測試和 279 檔嚴格檢查。兩架構各完整翻譯 31 檔，整樹輸出和三組匯入稽核與上版相同。

### 標準庫列舉經本地模組匯入變體（部分解決）

測試用的 no_std crate 由 exports 模組重新匯出實際的 core::cmp::Ordering。先寫 use crate::exports::Ordering，再寫 use crate::exports::Ordering::* 或 use crate::exports::Ordering::{Less,Greater,Equal}。原先解析到變體後仍要求本地轉送模組的完整實作。直接改用定義端會產生重複的值和型別匯入。現在兩條路徑先比對同一列舉的定義，再透過自動產生的 demo::exports::Ordering:: 映射，一次匯入變體和原始列舉。轉送檔仍引用原始列舉，沒有另編序號。測試涵蓋可見性、別名、不存在的變體與增量更新最後一個使用端時移除映射。

兩個比較函式連同使用端匯入的相似度，萬用匯入為 61.37%，具名匯入為 61.01%。輔助檔若使用 export const { Less, Equal, Greater } = Ordering，兩者 ARM64 AOT 各有 3 個 unknown-object。改用 export const Less = Ordering.Less 等逐項匯出後，兩者都是 0 causes。兩架構嚴格檢查通過，Bun、ARM64 原生程式和 QEMU x64 Bun 都輸出 -1、1、0、-1。這組測試使用模組層級的 use，函式內 use Ordering::* 的合併仍待處理。

直接使用 core::cmp::Ordering 及其變體時，同一規則把轉送檔寫到 @deps/sysroot-core/cmp/Ordering.variants.ts。直接萬用匯入和具名匯入各 61.54%，兩架構 strict 與執行結果相同，ARM64 AOT causes 0。原子操作用的 Ordering 保留既有相容層。

兩輪並行時較早一輪 SSA builder 測試 30.39 秒逾時。最終版本完整測試 291 項全部通過，該項 13.47 秒，單獨重跑 14.84 秒、548 個斷言通過。嚴格檢查 279 檔通過，兩架構各完整翻譯 31 檔，整樹輸出及三組匯入稽核與上版一致。

### 全域 prelude 宣告的作用域（實驗，未套用）

沿用前面的四個 no_std 父 trait。把 Eq、Copy、Clone、bool 和 core 的型別放進非模組的 prelude.d.ts，使用端只加三斜線 reference，排除註解後相似度為 62.33%。但在同一份 tsconfig.json 下，另一個未匯入任何名稱的檔案也能使用這五個名稱。將同一個檔案移到獨立專案後，Bun strict 才正確回報五個找不到名稱的錯誤。此方案無法隔離不同 crate 和停用 prelude 的子模組。另試算單行 import type { Copy, Eq, Clone, core, bool } 與 core 命名空間匯入，分別為 50.76% 與 49.82%。這些方案未通過作用域或相似度檢查，未跑 AOT。

### 先呼叫巨集，後宣告 macro_use extern crate（部分解決）

對照 rustc_resolve/src/ident.rs 的 Scope::MacroUsePrelude、build_reduced_graph.rs 的 process_macro_use_imports 和上游 tests/ui/macros/macro-use-scope.rs。原先掃到呼叫時只看前面出現的 extern crate。現在先記錄未解析的呼叫，掃完模組後才查 crate 根的 macro_use 清單，依指定的巨集名稱篩選。函式及同名 extern crate 不再遮蔽這項查找。no_implicit_prelude 會連同子模組關閉這項匯入，保留 Rust 2015 的例外。no_core 仍可明確匯入巨集。本地 macro_rules 的文字作用域仍由掃描階段處理。僅處理匯入所需的宣告，尚未模擬所有巨集展開順序與衝突診斷。

擷取 rustc_codegen_ssa/src/lib.rs 的 MemFlags，測試時把 bitflags::bitflags! 改成 bitflags!，並將 #[macro_use(bitflags)] extern crate bitflags; 放在呼叫之後。用實際 bitflags 2.13.2 原始碼驗證，巨集呼叫與產出的旗標模組相似度 60.00%，六個測試函式連同 use 相似度 62.90%。兩架構 strict 通過，Bun、ARM64 原生程式、QEMU x64 Bun 均得到 0、1、2，逐一驗證 256 個 u8 值的三種 contains 判斷，ARM64 AOT causes 0。未修改上游。

完整測試 292 項通過。補上 Rust 2018 對照後，另跑四項相關測試共 1,589 個斷言通過。嚴格檢查 279 檔通過，兩架構各完整翻譯 31 檔，整樹輸出與三組匯入稽核結果均與上版一致。

### macro_rules 與 macro_use mod 的宣告順序（部分解決）

原本延後讀入子模組時會沿著父模組最後的巨集表往上找，讓較早的 mod before; 誤用檔案末尾的同名巨集。對照 rustc_resolve/src/build_reduced_graph.rs 的 MacroRulesScope，每個 mod 現在保存宣告當下可見的 macro_rules，透過鏈結共用既有規則。#[macro_use] mod 會把子模組結尾的文字作用域帶回父模組，普通 pub macro 仍須走路徑查找。即使新巨集不產生項目，也能遮蔽原來同名的規則。晚於呼叫的 macro_rules 不會遮蔽較早呼叫當下可見的 prelude 巨集。這次涵蓋原始碼直接宣告的模組，尚未涵蓋所有由程序巨集延後產生的模組。

測試在不同順序查找外部檔、內嵌與巢狀子模組，另在 ARM64 和 x64 的 rustc_public 中沿著 ty 的 pub use def::*，確認 crate_def! 和 crate_def_with_ty! 產生的 AdtDef、CoroutineClosureDef、FnDef、FieldDef 均來自 ty/def.rs。沒有完整翻譯該檔。

另在測試 crate 依次讓同名巨集展開成空內容、列舉、結構。中間模組從 #[macro_use] mod definitions 取得列舉。兩個比較函式與匯入的相似度 62.96%，兩架構 strict 通過。Bun、ARM64 原生程式和 QEMU x64 Bun 都輸出 0、2、1、0，ARM64 AOT causes 0。

完整測試 293 項通過，補上 rustc_public 對照後重跑五項相關測試共 75 個斷言通過。嚴格檢查 279 檔通過，兩架構各完整翻譯 31 檔，整樹輸出和三組匯入稽核與上版一致。

### crate:: 巨集路徑與連續 use 別名（部分解決）

原本 crate::hidden! 會直接讀取根模組最後同名的 macro_rules，即使該巨集沒有匯出或透過 use 取得路徑名稱。現在根模組透過 use 引入巨集時保留當下的定義，往後同名宣告只影響文字查找。#[macro_export] 的定義也保留自己的規則。多層別名可在呼叫之後才宣告。測試涵蓋未匯出的私有巨集、同名遮蔽、連續三層 use 及顯式 crate:: 呼叫。

rustc_target/src/lib.rs 先宣告 mod spec，後面才透過 use target_spec_enum 取得巨集路徑。兩個架構都驗證了 spec/mod.rs 內的 22 個 crate::target_spec_enum! 產生的列舉。第一次改為延後查找時，兩個 metadata 測試顯示 Os 等列舉失去了展開來源。修正後，立即可見的根模組綁定直接展開並保留 impl，延後查找產生的宣告也保留巨集展開深度。延後展開仍只讀取匯入所需的項目。

以 rustc_driver_impl 的模組環境匯入實際的 SplitDebuginfo，兩個測試函式和 use 相似度 70.18%，輸出 1、0、2、0。另以三層別名從先宣告的子模組產生測試列舉，使用端相似度 62.96%，輸出 0、2、1、0。兩例均通過兩架構 strict，Bun、ARM64 原生程式和 QEMU x64 Bun 的結果相同，ARM64 AOT causes 0。以上皆為片段，尚未完整翻譯 rustc_target 或 rustc_driver_impl。

最終完整測試 296 項通過，嚴格檢查 279 檔通過，兩架構各完整翻譯 31 檔，整樹輸出與三組匯入稽核皆與上版一致。

### 萬用匯入中的巨集名稱（部分解決）

原先未限定路徑的巨集呼叫只找具名匯入和 prelude，use module::* 引入的宣告巨集可能被略過。現在巨集查找有獨立的快取鍵，從目前模組沿著具名和萬用重新匯出查找。函式、型別及 trait 可以和巨集同名。明確匯入巨集優先於萬用匯入，兩條路徑指向同一定義時共用該定義，呼叫兩個不同萬用來源的同名巨集時回報衝突。另測試私有匯入、循環路徑，以及 use ::renamed::* 在尚未造訪相依套件子模組時查找 #[macro_export]。

在 Cranelift 的 mini_core_hello_world.rs 驗證 global_asm 經 mini_core::* 指向 mini_core.rs 的巨集宣告。此處只核對宣告，未實作內建組合語言巨集。另以測試 crate 的兩條萬用匯入路徑帶入同一巨集，讓它和本地函式同名並產生列舉。兩個比較函式含匯入相似度 62.96%，輸出 0、2、1、0。重測 rustc_target 的 SplitDebuginfo 使用端，為 70.18%，輸出 1、0、2、0。兩例均通過兩架構嚴格檢查，Bun、ARM64 原生程式和 QEMU x64 Bun 執行一致，ARM64 AOT causes 0。

完整測試 298 項通過，嚴格檢查 279 檔通過。兩架構各完整翻譯 31 檔，整樹輸出和三組匯入稽核與上版一致。

### 重新匯出巨集裡的 $crate（部分解決）

外部套件的巨集經過改名、重新匯出和萬用匯入後，原本可以找到外層巨集，卻會略過它展開的 $crate::helper!，導致後續查不到產生的列舉。現在延後展開宣告時會保留定義端的套件來源，依照該來源查找頂層的輔助巨集及 pub use $crate::Shared。測試確認呼叫端的同名巨集不會覆蓋它，外部私有巨集也不會新增可見宣告。這一階段只處理宣告索引，函式內的運算式巨集仍待支援。

以改名套件經由 gateway 產生 Ordering，使用端兩個比較函式含匯入相似度 62.96%。兩架構嚴格檢查通過，Bun、ARM64 原生程式和 QEMU x64 Bun 均輸出 0、2、1、0，ARM64 AOT causes 0。

完整測試 299 項通過，嚴格檢查 279 檔通過。兩架構各完整翻譯 31 檔，整樹輸出和三組匯入稽核均與上版一致。

### 直接呼叫與 macro_use 的 $crate 來源（解析已修正，跨模組輸出待決）

先前從套件原始碼取得巨集規則時，只把呼叫端的相依名稱代回 $crate。以 #[macro_use(expose)] extern crate supplier as renamed 引入巨集，若子模組也有 mod supplier，展開的 pub use $crate::Shared 會誤指向呼叫端的同名結構。現在規則和定義套件一起傳遞，直接呼叫、具名改名、macro_use 和隱式 prelude 共用解析流程。明確提供的獨立巨集檔仍沿用設定的名稱。

測試中輔助巨集同時匯入外部 Shared 並在本地產生 Ordering。先確認 Shared 的來源檔，再翻譯使用本地 Ordering 的比較函式。相似度 62.96%，ARM64 AOT causes 0，兩架構嚴格檢查通過，Bun、ARM64 原生程式和 QEMU x64 Bun 均輸出 0、2、1、0。

另一個實驗直接用外部 Shared 改名為 Ordering，經由尚未翻譯的本地模組轉匯出。改成 import { Shared as Ordering } from "dep:make-items-0.2.9::Shared" 能執行，ARM64 AOT causes 0，但相似度只有 57.70%。未納入此輸出變更，現階段仍會回報依賴未翻譯。待決方案包括自動建立保留本地名稱的轉匯出檔和 tsconfig 對應、接受完整套件路徑，或只保留來源解析。

完整測試 300 項通過，嚴格檢查 279 檔通過。三組匯入稽核和整樹輸出與前版一致，兩架構各完整翻譯 31 檔。

### 同名的具名型別與巨集匯入（名稱解析已修正）

原先延後展開 declare!(...) 時只取第一個具名 use 的來源。若先匯入同名 trait，後面的巨集匯入會被漏掉，甚至讓 #[macro_use] extern crate 提供的巨集無法使用。現在先在巨集名稱空間查找具名和萬用匯入，再查 macro_use 與 prelude。測試涵蓋交換匯入順序、具名巨集優先於 macro_use，以及只有同名 trait 時使用 macro_use。

在 rustc_session/src/config/print_request.rs 核對 AllVariants。一般名稱查找得到 trait，指定巨集名稱空間後，短名與 crate::macros::AllVariants 都指向 macros.rs 的 AllVariantsDerive。這項測試驗證來源，未展開 derive 產生的 impl。

以同名 trait 和巨集分開匯入並產生 Ordering，使用端兩個比較函式含匯入相似度 62.96%。兩架構嚴格檢查通過，Bun、ARM64 原生程式和 QEMU x64 Bun 均輸出 0、2、1、0，ARM64 AOT causes 0。

首次修正後完整測試 301 項通過，整樹輸出和三組匯入稽核與前版一致，兩架構各完整翻譯 31 檔。抽出共用巨集路徑查找並加入 AllVariants 測試後，重測 31 項相關測試和 279 檔嚴格檢查皆通過。

### 多層具名 pub use 的 trait 實作核對（同 crate 檔案模組已支援）

已翻譯的公開模組原本只能直接從定義檔轉送 trait。多一層 pub use 或中途改名後，實作端會找不到原始介面。現在從 Rust 每一層的公開匯入確認名稱、可見性與定義身分，再核對 TS 的相對路徑和轉送名稱。支援直接轉匯出和分開的 import、export。方法名及參數數量仍在原始 interface 核對。測試包含兩層改名、註解、缺少匯入或匯出、錯誤路徑與錯誤方法。這條驗證只處理同 crate 的檔案模組與具名轉送，尚未涵蓋跨 crate 轉送鏈、萬用轉匯出或含樣板字串的轉送檔。

在暫存的 compiler 副本加入 SSA relay.rs，先把 CoverageInfoBuilderMethods 轉為 Via，再由 traits/mod.rs 的測試片段轉回原名。GCC coverageinfo.rs 使用未改動的原始檔，兩架構相似度都是 60.78%。兩架構各 257 檔通過嚴格檢查，Bun、ARM64 原生和 QEMU x64 Bun 均輸出 true，ARM64 AOT causes 0。暫存的轉送片段只用來驗證路徑，不列為完整翻譯的上游檔案。另重測把 GCC 具名匯入改成萬用匯入的實驗，原輸出 55.05%，試排模組路徑仍未達 60%，未改變該輸出。

完整測試 303 項通過，嚴格檢查 279 檔通過。三組匯入稽核、兩架構整樹翻譯輸出和錯誤清單與上版一致，各完整翻譯 31 檔。

### 跨 crate 具名轉匯出的 trait 實作（已接通）

舊的實作檢查要求每層 pub use 和 trait 定義都屬於同一個 crate，跨套件轉匯出會在讀到原始 interface 前被拒絕。現在逐層核對來源樹內的公開模組、Rust 改名和 TS 匯出項目。使用自動產生的 tsconfig 時，單一項目與同模組群組的路徑都必須在本次登記或前次 paths 對應到正確的 TS 檔案。關閉路徑別名時核對相對路徑。測試包含相依套件改名、單一與群組匯入、增量重讀、錯誤模組、錯誤路徑對應和方法改名。

在暫存的 compiler 副本把 SSA 的 coverageinfo.rs 原文放入獨立的 coverage_api 套件，SSA 透過改名的相依套件及中間模組轉匯出原始 trait，使用端保留 GCC 的 coverageinfo.rs。兩份原文相似度分別為 64.43% 和 60.78%。中間的測試轉送片段只驗證路徑，不計入上游完整檔數。兩架構各 257 檔嚴格檢查通過，Bun、ARM64 原生和 QEMU x64 Bun 均輸出 true，ARM64 AOT causes 0。

完整測試 304 項通過，嚴格檢查 279 檔通過。三組匯入稽核與整樹輸出和上版一致，兩架構各完整翻譯 31 檔。

### 萬用轉匯出的 trait 實作（部分解決）

pub use upstream::* 可能只轉送一部分公開名稱，也可能在純轉送 crate 產生 export *。實作端原先只查具名 pub use，且下一層模組可能把 export * 轉送的 interface 當成執行期值。現在先核對具名來源，再查可見的萬用來源。純轉送 crate 會比對完整的公開匯出集合、原始介面和 tsconfig 模組對應。若上游 TS 多出一個 Rust 未公開的值，實作驗證會拒絕這條路徑。兩個不同的中間模組轉送同一定義時，尚未支援自動選擇 TS 實際使用的路徑。

在前一組暫存的 SSA 和 GCC 測資分別加入轉送所有公開項目的 bridge crate，以及只轉送具名型別的中間模組。SSA 原始 trait 相似度 64.43%，GCC 原始實作 60.78%，兩種測資各有 258 和 257 檔通過兩架構嚴格檢查。兩組 ARM64 AOT causes 0，Bun、ARM64 原生及 QEMU x64 Bun 都輸出 true。

另在未改動的 compiler 以 rustc/src/main.rs 為查找起點，兩架構透過 rustc_driver 的 pub use rustc_driver_impl::* 找到 main、Callbacks、Compilation、compiler_entrypoint 和 override_c_allocator_in_binary 巨集。後三個一般項目是額外查詢，未展開 rustc_public 的 run_driver! 函式區塊，也未翻譯完整 rustc_driver_impl。

完整測試 305 項通過，嚴格檢查 279 檔通過。三組匯入稽核、兩架構整樹輸出與錯誤清單皆與上版一致，各完整翻譯 31 檔。

### 同一 trait 經兩個模組萬用轉匯出（已接通）

原本檢查實作時，看到兩個不同的中間模組會直接拒絕，即使兩條 pub use 路徑通往同一個 trait。現在從產生的 TS 讀出唯一的型別轉送來源，再與 Rust 的定義身分、可見性、具名匯入優先順序和模組路徑逐項比對。兩個不同的 Rust trait 即使方法簽名相同，仍會回報萬用匯入名稱衝突。測試交換兩條路徑順序、改用另一條合法路徑、移除使用中或未使用的分支，並拒絕重複轉送、越過中間模組和違反具名匯入優先順序的輸出。

在暫存的 compiler 副本讓 SSA 的兩個子模組各自轉送同一 CoverageInfoBuilderMethods，父模組透過兩個萬用匯入對外轉送。SSA trait 和 GCC 實作原文的相似度為 64.43% 和 60.78%。兩架構各 257 檔嚴格檢查通過，ARM64 AOT causes 0，Bun、ARM64 原生與 QEMU x64 Bun 均輸出 true。中間模組是測試片段，不計為完整翻譯上游檔案。

另以未改動的 rustc_codegen_ssa/src/traits/backend.rs 為查詢起點，兩架構從 rustc_middle::ty 經 rustc_type_ir 的萬用轉匯出找到 fold.rs 內的 TypeFolder、TypeSuperFoldable、TypeFoldable、FallibleTypeFolder。這只核對實際來源樹的多層解析，雙路徑的 TS 驗證使用上述暫存測資。

完整測試 307 項通過，嚴格檢查 279 檔通過。三組匯入稽核、兩架構整樹輸出與錯誤清單和上版一致，各完整翻譯 31 檔。

### 跨模組函式轉送的執行期檢查（部分解決）

原本即使產生的 TS 已把 export * 指向錯誤套件，Rust 路徑查找仍能成功並輸出 rustc_driver.main()。現在來源樹中公開函式經由檔案模組轉送時，具名匯入和模組限定呼叫共用轉送檢查。逐層核對 Rust 定義、TS 路徑和改名，並用 Bun 掃描最終模組的執行期匯出。拒絕註解掉的轉送、只有型別的宣告、已移除的匯出和錯誤路徑。這項檢查不涵蓋行內模組、尚在編譯中的循環相依或函式參數和回傳型別是否相符。

測試保留原始 rustc_driver/src/lib.rs 和 rustc_driver_impl 的 Compilation 列舉，另寫兩個測試函式與使用端，分別驗證 main 呼叫、Stop 分支和有參數的呼叫。使用端 64.20%、原始轉送檔 63.64%、縮小的實作檔 67.10%。兩架構各 253 檔嚴格檢查通過，Bun、ARM64 原生與 QEMU x64 Bun 都輸出 1、0、1、0，ARM64 AOT causes 0。只轉送兩個呼叫的短測資在既有輸出下為 57.26%，未寫入 output。此階段沒有修改輸出語法，也未翻譯完整 rustc_driver_impl 或執行真正的 rustc。

完整測試 309 項通過，嚴格檢查 279 檔通過，三組匯入稽核、兩架構整樹輸出及錯誤清單與前版一致，各完整翻譯 31 檔。

### 含 feature 屬性的 crate 入口（實驗暫停）

rustc/src/main.rs 開頭的 #![feature(rustc_private)] 使翻譯器走到簡易 main 解析。以暫存副本嘗試讓 #![feature(...)] 開頭的檔案走一般項目翻譯，保留模組探索時的屬性。整樹試跑在 rustc_codegen_cranelift/example/issue-72793.rs 的 pub trait T { type Item; } 停下，現有關聯型別輸出相似度 30.56%。未採用此實驗，也未調降門檻。

### 表達式巨集的區塊匯入（已補入稽核，函式本體翻譯仍待完成）

直接掃描巨集參數會把 stringify! 和 quote! 的內容誤認成當前作用域的程式碼，也看不到巨集展開才引入的 use。現在記住呼叫點的外層區塊、別名和當時有效的 macro_rules!，選到規則後才掃描展開的區塊。支援以分號結束的巢狀 expr 重複，以及透過 $crate 委派給下一個巨集。尚未支援的巨集若在參數內帶有匯入，仍有漏查的可能。

rustc_target/src/asm/mod.rs 的 types! 會在區塊內匯入 super::InlineAsmType::*，讓呼叫處可以寫 I8 等變體短名。整樹找到 65 處，包含 x86 的 7 處和 aarch64 的 4 處。rustc_middle 的 define_helper! 同時產生同名函式和巨集，分開保留後，rustc_codegen_llvm/src/builder.rs 傳給 with_no_trimmed_paths! 的區塊內兩處 std::fmt::Write 都能解析。

與前版逐筆比較，ARM64 和 x64 各新增 24,622 筆匯入紀錄，包含一般和單元測試目標，主要來自 tracing。各移除 6 筆，均為 rustc_macros 中 quote! 模板的 _analyzer_hints、kw_generated、sym_generated。fallback 新增 12,783 筆、移除 3 筆。三組稽核均無未解析紀錄。

巢狀巨集測資相似度 62.96%，函式轉匯出回歸測資為 67.10%、63.64%、64.20%。兩組 ARM64 原生 AOT causes 均為 0，與 ARM64 Bun、QEMU x64 Bun 執行結果一致。這些測資驗證既有輸出路徑，尚未執行完整的 rustc 巨集本體。兩架構整樹輸出和錯誤清單與前版一致，各完整翻譯 31 / 2,277 檔。

完整測試 314 項通過，嚴格型別檢查 279 檔通過。

### 模式參數與區域巨集轉交的匯入（部分解決）

find_attr! 的六種規則依賴 pat、可選的 if 條件和 =>，原本無法選中對應規則。現在匹配時跳過成組的 token，保留 pat 頂層的 |，在 pat_param 則以 | 分隔各模式。受委派的巨集後面可以接方法呼叫，例如 .is_some()。函式內的巨集先選規則再檢查實際展開內容，避免處理已捨棄的參數。這是匯入探索用的模式邊界判斷，未實作完整 Rust 模式語法和所有 edition 差異。

使用上游 find_attr!、stat!、try_validation!、throw_validation_failure! 的規則測試。與 7c35d17 比較，ARM64 和 x64 各新增 559 筆，含一般及測試目標的 AttributeKind::* 477 筆、ValidationErrorKind::* 66 筆、tracing 依賴 16 筆。fallback 新增 301 筆，三組均無移除或未解析紀錄。逐檔比對 find_attr! 後仍找到兩處未進入稽核，分別是 const_to_pat.rs 的 matches! 條件及 naked_functions.rs 的 debug_assert! 參數。

模式含 | 和 if 的巨集產生 Ordering，匯入該型別的消費端相似度 62.96%。ARM64 原生 AOT causes 為 0，與 ARM64 Bun、QEMU x64 Bun 均輸出 0 2 1 0。完整測試 317 項通過，嚴格檢查 279 檔通過。兩架構整樹輸出及錯誤清單與前版一致，完整翻譯仍為 31 / 2,277 檔。

### 標準庫巨集內的匯入與同名模組（已修正）

上一版漏查的 find_attr! 位於 matches! 的條件及 debug_assert! 的參數。依呼叫端 edition 從標準庫 prelude 查找巨集，保留區域宣告與 macro_use 的優先順序，遵守 no_std 和 no_implicit_prelude。從 core 原始碼辨認 rustc_builtin_macro 標記，補查 assert! 空殼宣告所代表的條件和格式化參數。stringify! 中的文字不列入。此處只處理匯入探索，沒有執行 assert!。

內嵌模組的 macro_export 可以從 crate 根找到。公開模組與巨集同名時，具名 use 會記錄兩條可見路徑，例如 tracing::instrument 和 std::env。群組中的 self 只匯入型別命名空間。私有模組不會遮蔽公開巨集，路徑前綴仍可選取模組。

與 c16c463 逐筆比較，ARM64 和 x64 各新增 555 筆，含上述兩處 find_attr! 在一般與單元測試目標的 4 筆。fallback 新增 288 筆。三組均無舊紀錄遺失或未解析錯誤。兩架構整樹輸出與錯誤清單未變。以同名的 exports 模組與巨集搭配實際標準庫測試，確認三個求值位置都解析到 Ordering。消費端相似度 62.96%，ARM64 原生 AOT causes 為 0，與 ARM64 Bun、QEMU x64 Bun 均輸出 0 2 1 0。

完整測試 320 項通過，嚴格型別檢查 279 檔通過。

### 函式裡由巨集產生的區域函式（已補入稽核）

rustc_metadata/src/rmeta/decoder/cstore_impl.rs 的 provide! 產生 provide_extern，裡面的 provide_one! 再依查詢形式產生 118 個區域函式。先前只會掃描巨集展開的區塊，這些函式內的 use rustc_middle::dep_graph::DepKind 全部漏查。現在辨認區域函式宣告並在函式的作用域內檢查匯入，包含委派到另一條規則才產生函式的情況。

以原始巨集與完整呼叫測試，118 處均解析成功。整樹的 DepKind 指向 rustc_middle/src/dep_graph/dep_node.rs 中從查詢表產生的宣告。相較 54f4046，ARM64 與 x64 各新增 236 筆，fallback 新增 118 筆，無舊紀錄遺失。兩架構輸出和錯誤清單均未改變。用區域函式匯入 Ordering 的測資驗證解析，消費端相似度 62.96%，ARM64 原生 AOT causes 為 0，與 ARM64 Bun、QEMU x64 Bun 均輸出 0 2 1 0。這項測試未執行完整的查詢函式。

完整測試 321 項通過，嚴格型別檢查 279 檔通過。

### 跨 crate 巨集產生的 impl 方法匯入（已補入稽核）

rustc_hir/src/arena.rs 和 rustc_middle/src/arena.rs 都呼叫 rustc_arena::declare_arena!。原本延後展開跨 crate 巨集時略過整個 impl，漏掉 alloc_os_str 與 alloc_path 方法裡的絕對路徑匯入。現在用區塊掃描器檢查展開的 impl，保留方法內部的作用域，不把方法或區域名稱登記為模組成員。

以兩份上游呼叫及原始宣告測試，OsStr 和 Path 在 crate 根均不可見。相較 2d2f9ac，ARM64 和 x64 各新增 8 筆，fallback 新增 4 筆，均解析至 library/std/src/ffi/os_str.rs 或 library/std/src/path.rs。三組合計覆蓋 2,277 個不同來源檔，沒有未解析紀錄。這表示稽核走訪了這些檔案，仍可能漏掉未展開的巨集內部匯入。

以跨 crate 巨集產生 impl 並在方法內匯入 Ordering 的測資驗證解析，消費端相似度 62.96%，ARM64 原生 AOT causes 為 0，與 ARM64 Bun、QEMU x64 Bun 均輸出 0 2 1 0。兩架構整樹的 TS 及錯誤清單均與 c16c463 一致，完整翻譯仍為 31 / 2,277 檔。

完整測試 322 項通過，嚴格型別檢查 279 檔通過。

### derive 的字串屬性和公開型別路徑（已支援結構宣告）

rustc_infer/src/diagnostics.rs 原本停在 #[diag(...)]。翻譯器現在從當前項目的 derive 找出宣告該輔助屬性的巨集，保留單一字串引數，未註冊的屬性仍會報錯。欄位也接受字串標記，原始字串的每個換行都繼續置於註解中。中文、emoji 及 Unicode 行分隔符另有測試。

產生的 output/rustc_infer/src/diagnostics.ts 保留兩條具名匯入。tsconfig 將 rustc_macros::Diagnostic 指向巨集型別宣告，rustc_span::Span 沿公開轉匯出指向 span_encoding 的型別宣告。Bun 確認 JS 與顯式 import type 相同才縮短匯入。整檔相似度 61.82%。OpaqueHiddenTypeDiag 是包含三個 Span 的介面，保留診斷文字與欄位註解。尚未實作 Diagnostic 產生的執行期方法或 Span 的內部編碼。

用 rustc_infer/src/infer/opaque_types/mod.rs 的原始 use 搭配測試結構，在同一 crate 內匯入新介面，消費端相似度 62.79%。從 rustc_hir_analysis 跨 crate 存取該私有路徑會報錯。執行測資使用三個相異的測試值驗證欄位傳遞，ARM64 Bun、原生 AOT、QEMU x64 Bun 均輸出 true true true，ARM64 AOT causes 為 0。測資未執行整份 opaque_types/mod.rs。

兩架構整樹輸出一致，成功產生 TS 的來源檔從 31 增為 32 / 2,277，剩餘 2,245 檔。增量與整樹輸出比對，只有相容層相對路徑隨暫存目錄位置調整。

完整測試 323 項通過，嚴格型別檢查 280 檔通過。重跑單檔翻譯後，TS 和 tsconfig 的 SHA-256 均未改變。

### 同 crate 匯入 derive 無欄位結構（部分解決）

rustc_mir_dataflow/src/diagnostics.rs 同時匯入 Diagnostic 和 Span。頂層 pub(crate) 無欄位結構若帶有已解析的 derive，現在能在有模組索引的鏡像輸出中產生可建構的 class。可見性由 Rust 模組索引檢查，測試確認跨 crate 存取和擴大為 pub use 均被拒絕。直接使用 TS 檔案時，TS 的 export 本身不會限制 crate 邊界。

整檔相似度 61.87%。取用 rustc_peek.rs 的六項原始匯入，搭配測試結構與函式，五個介面只在型別位置使用，StopAfterDataFlowEndedCompilation 在值位置保留建構子。消費端相似度 77.45%。ARM64 Bun、原生 AOT 和 QEMU x64 Bun 都確認兩次建構得到同一類別的不同實例，ARM64 AOT causes 為 0。尚未實作 rustc_peek.rs 的分析及診斷流程。

整樹兩架構各產生 33 / 2,277 檔，剩下 2,244 檔。未套用全面放行 pub(crate) 無欄位結構的實驗，未帶 derive 的 rustc_middle/src/query/modifiers.rs 在該實驗中仍只有 46.83%。

完整測試 324 項通過，嚴格型別檢查 281 檔通過。

### derive 輔助屬性中的常數匯入（部分解決）

rustc_hir_analysis/src/diagnostics/precise_captures.rs 的 E0799 只出現在 #[diag(..., code = E0799)]。rustc_error_codes 提供數字 0799，rustc_errors 的 codes 模組透過巨集產生常數，再由 pub use codes::* 公開轉匯出。翻譯器沿來源路徑檢查可見性與宣告種類，支援具名、別名和私有萬用匯入。若常數另有執行期用途，會停止翻譯，避免移除需要的值。

產生的 import type 透過 tsconfig 指向 codes.E0799.const.d.ts，字串字面型別記錄原始宣告路徑。屬性留在註解中，尚未產生 ErrCode 的值或 Diagnostic 的診斷方法。結構欄位的 String 確認來自 alloc::string::String 後才轉成 string。

原檔相似度 61.55%。另在測資將首行替換成 use rustc_errors::codes::*;，解析器先處理具名匯入造成輸出順序改變，相似度只有 58.66%。保留 Rust 原始匯入順序後為 61.06%。兩種測資均檢查常數來源型別及結構欄位，ARM64 Bun、原生 AOT 和 QEMU x64 Bun 均輸出 rustc_errors::codes::E0799 true 型別 🧑🏽‍💻，兩次 ARM64 AOT causes 均為 0。

兩架構整樹輸出一致，各產生 34 / 2,277 檔，剩餘 2,243 檔。嚴格型別檢查 283 檔通過，完整測試 325 項通過。

### 獨立入口的 feature 與 x64 匯入（已修正）

rustc_codegen_gcc/build_system/src/test.rs 在 GCC master 設定下分別為 alloc_system.rs 和 std_example.rs 傳入 cfg(feature = "master")。先前獨立入口只套用架構等共用條件，造成 std_example.rs 遺漏同時需要 master 和 x86_64 的萬用匯入。現在 --feature 也能以已登記的獨立入口路徑為目標，翻譯和稽核共用同一份條件。測試涵蓋多 feature、同目錄不同入口、僅 x64 啟用的入口，以及未登記的檔案。

逐筆比對修改前後的稽核，x64 新增一筆 rustc_codegen_gcc/example/std_example.rs 的 std::arch::x86_64::*，指向 library/stdarch/crates/core_arch/src/mod.rs。ARM64 和 fallback 無變動，三組合計走訪 2,277 檔，無未解析紀錄。兩架構的完整翻譯仍各為 34 / 2,277 檔，整樹輸出和錯誤清單均未改變。std_example.rs 本身仍停在檔案層級屬性，尚未執行其 SIMD 程式碼。

另用獨立入口的 feature 切換 std 與 core 的 Ordering 匯入。啟用 feature 的測資相似度 62.56%，在 ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 都輸出兩行 -1 0 1，ARM64 AOT causes 為 0。嚴格型別檢查 283 檔通過，完整測試 326 項通過。

另行試算 rustc_codegen_gcc/src/diagnostics.rs 的生命週期與 std::io::Error 型別表示，行內型別匯入搭配 declare class 的測試版本仍只有 56.89%，未套用。

### 停用預設 feature 與條件式內的區域匯入（部分解決）

加入可重複指定的 --no-default-features=crate，在依賴圖啟用前取消指定入口的 default 請求。明列的 feature、其他 crate 對同一依賴的預設功能請求仍會合併。測試涵蓋可選依賴、轉送 feature、重新啟用 default，以及指定不存在的本地入口。

雙架構稽核的 fallback 現在也停用 rustc_codegen_gcc 預設的 master。第一次測試找到 builder.rs 的 crate::context::new_array_type，但 intrinsic/simd.rs 的 Signedness::* 被報為未解析。原因是條件編譯移除了外層 use rustc_abi::Signedness，仍保留相同條件的 if 敘述。現在對 cfg 和 cfg_attr 先選取整條 if、else if、else，再掃描區域匯入。以原始 simd_cast 分支驗證兩種設定，另有巨集條件、解構及後續匯入測試。尚未涵蓋任意巢狀 Rust 條件表達式。

相較 9886cbf，ARM64 與 x64 預設稽核逐筆一致。fallback 新增一筆解析到 context.rs 的 new_array_type，少了 61 筆 GCC 匯入。三組合計涵蓋 2,277 檔，沒有未解析紀錄。非 master 設定的兩架構整樹輸出均與原先 34 檔一致，context.rs 和 mono_item.rs 因切換分支而停在不同語法。

停用預設 feature 後由 core 匯入 Ordering 的測資相似度 62.56%。ARM64 Bun、ARM64 原生 AOT 及 QEMU x64 Bun 均輸出兩行 -1 0 1，ARM64 AOT causes 為 0。另加一段停用的條件式及區域萬用匯入時，短測資相似度降至 57.60%，未輸出。評分仍包含未啟用分支的 Rust 程式碼。尚未執行 GCC SIMD 函式。

完整測試 330 項通過，嚴格型別檢查 283 檔通過。兩架構預設整樹輸出和錯誤清單均與前版一致。

### 隔離 crate 入口與區塊條件匯入（部分解決）

rustc_trait_selection 依賴 rustc_next_trait_solver 時要求預設功能，導致整樹即使對求解器指定 --no-default-features，仍會啟用 nightly。現在可重複指定 --crate-root，先從列出的本地入口計算實際啟用的依賴，再解析匯入。依賴可用 default-features = false 避免要求下游的預設功能。批次翻譯採增量更新，保留未選取的輸出與路徑設定。局部執行不會清理上游已刪除的檔案。

單獨選取 rustc_next_trait_solver 並停用預設 feature 後，solver_region_constraints.rs 的 TransitiveRelationBuilder 指向 rustc_type_ir/src/region_constraint.rs。首次稽核另有兩筆 rand 匯入無法解析，來自 rustc_abi/src/layout.rs 內停用的 randomize 區塊。現在先依 cfg 選擇區塊，再查找其中的匯入。外層 cfg! 仍是布林表達式。Cursor 翻譯也改為讀取已選出的區塊，UTF-8 與 emoji 測試通過。

五組稽核合計走訪 2,277 檔，未解析紀錄為零。ARM64 和 x64 預設稽核紀錄與 b61c64f 完全相同。fallback 唯一移除的 OpenOptionsExt 位於 flock.rs 的 #[cfg(unix)] 區塊。新增的兩組非 nightly 求解器稽核各走訪 97 檔、1,881 筆匯入，包含 572 筆依賴、1,278 筆直接解析及 31 筆展開。

兩架構預設整樹輸出和錯誤皆未變，仍為 34 / 2,277 檔。單獨翻譯求解器與本地依賴時，按套件目錄嘗試 105 個來源檔，包含目前條件下模組樹未讀取的檔案。其中只有 rustc_type_ir/src/lang_items.rs 完整通過，相似度 97.65%。測資取用 select_assoc_candidate.rs 的原始群組匯入和七個變體路徑，以測試函式取值，相似度 73.27%。ARM64 Bun、原生 AOT 與 QEMU x64 Bun 均輸出 8 2 3 1 10 0 30，ARM64 AOT causes 為 0。未執行完整的求解器。

完整測試 333 項通過，嚴格型別檢查 283 檔通過。

### 診斷列舉的變體屬性與結構欄位的生命週期（部分解決）

rustc_ty_utils/src/diagnostics.rs 同時依賴 Diagnostic、Subdiagnostic、E0792、Ty、GenericArg 和 Span。翻譯器先跳過變體前的屬性來判斷列舉布局，再依該列舉實際匯入的 derive 檢查變體和欄位上的輔助屬性。#[label(...)] 和 #[primary_span] 保留在對應建構函式前的註解。沒有註冊該屬性的 derive 會拒絕翻譯。

結構的 'tcx 對應 TS 型別參數 $tcx，傳給已解析的 Ty 和 GenericArg。預設參數 unknown 允許省略生命週期。這只保留型別關聯，沒有借用檢查。若欄位轉換後沒有任何型別使用指定的生命週期，會停止翻譯。試圖直接放行此情況時，rustc_codegen_gcc/src/diagnostics.rs 的借用字串版本只有 52.55%，未輸出。

整份 rustc_ty_utils/src/diagnostics.rs 相似度 60.90%。consts.rs 原始群組匯入搭配測試結構及四個建構函式呼叫為 66.40%，產生同一行的 type GenericConstantTooComplex 與執行期 GenericConstantTooComplexSub 匯入。驗證所有 21 個變體的欄位編號與傳入值，另以中文和 🧑🏽‍💻 測試物件傳遞。ARM64 Bun、原生 AOT 和 QEMU x64 Bun 結果一致，ARM64 AOT causes 為 0。實際的 consts.rs 運算和診斷巨集產生的方法尚未翻譯。

兩架構各完成 35 / 2,277 檔，剩下 2,242 檔。整樹輸出相同，與增量輸出比對只有相容層相對路徑因目錄位置而異。既有 34 份 TS 均未修改。

初版將欄位輔助屬性也視為項目屬性，影響既有 Symbol 匯入路徑。分開處理後完整測試 334 項通過，嚴格型別檢查 285 檔通過。

### 群組 derive 匯入、具名變體與多行診斷（部分解決）

rustc_query_impl 和 rustc_privacy 的 diagnostics.rs 都從同一組 use 匯入 Diagnostic 和 Subdiagnostic。兩者解析到同一個程序巨集 crate 時，現在共用 derive:rustc_macros 和自動產生的路徑對照。翻譯器會檢查無欄位或具名變體及其欄位的屬性是否由該項目的 derive 宣告。多行訊息和反斜線續行保留在註解，每行都加上註解符號。執行期字串仍使用既有轉義檢查。

結構欄位的 Vec 先核對標準庫 prelude 和 alloc::vec::Vec，空元組欄位用 undefined。具名變體用數字 enum 搭配 Tagged 表示，包含 StackCountValue 和 FieldIsPrivateLabelValue。rustc_privacy 的型別匯入省略 type 前會比對 Bun 轉出來的 JS，確認型別不會成為執行期依賴。尚未產生 Diagnostic 的執行期方法，E0391、E0446 和 E0451 仍是宣告來源的型別記錄。

兩份新增的整檔相似度分別為 rustc_query_impl 61.30%、rustc_privacy 60.54%。既有 rustc_ty_utils 的診斷檔改用同一組 derive 後為 61.87%。只在欄位型別使用 str 的 allocator.rs 和 precise_captures.rs 改為明列型別匯入，分別為 66.48% 和 61.17%。

取用 execution.rs 和 rustc_privacy/src/lib.rs 的原始群組匯入，搭配測試結構與函式，相似度各為 72.40% 和 73.53%。測試傳遞查詢深度、可見性描述、含中文與 🧑🏽‍💻 的字串，並檢查向量中的兩種欄位標記、空元組和列舉值。ARM64 Bun、ARM64 原生 AOT、QEMU x64 Bun 的結果一致，ARM64 AOT causes 為 0。這兩份消費端僅測試匯入與資料傳遞，未執行查詢或隱私檢查流程。

整樹在兩架構各完成 37 / 2,277 檔，剩下 2,240 檔。兩架構輸出一致，單檔增量重建的產物也只在 tsconfig 的相容層相對路徑因目錄位置而異。

完整測試 335 項通過，嚴格型別檢查 294 檔通過。

### 診斷結構的借用字串與匯入型別共用生命週期

rustc_monomorphize 的 AbiErrorDisabledVectorType 讓 required_feature 和 Ty 共用 'a，StaticInitializerCyclic 則讓兩個借用字串共用 'a。現在結構欄位會先核對 str 沒有被其他型別遮蔽，再輸出 str<$a>。相容層以選用的 unique symbol 屬性區分顯式標記，JS 仍使用原生字串。嚴格型別檢查會拒絕將明確標記為 "a" 的 StaticInitializerCyclic 指派給 "b"，但無法檢查實際的借用期限。

整檔相似度為 rustc_monomorphize 61.97%、rustc_privacy 60.14%。僅單一字串欄位使用生命週期的情況仍未開放。rustc_codegen_gcc 的診斷檔在暫存目錄試譯為 48.60%，試算縮短及合併匯入的候選最高為 59.13%，未寫入 output。

取用 collector.rs 和 rustc_privacy/src/lib.rs 原始群組匯入的測試片段分別為 66.89% 和 73.53%。測試包含結構傳遞、中文、🧑🏽‍💻 和單元結構建構。ARM64 Bun、ARM64 原生 AOT、QEMU x64 Bun 的輸出一致，ARM64 AOT causes 為 0。尚未執行完整的 collector 或診斷方法。

兩架構各完整翻譯 38 / 2,277 檔，其餘 2,239 檔仍有翻譯錯誤。兩份整樹輸出一致，嚴格型別檢查 295 檔通過。

完整測試 336 項通過。

### 透過 use 取得已翻譯結構的生命週期

先前產生型別宣告時能保留 Rust 的生命週期，但來源模組一旦已有 TS，匯入端就可能遺失參數。現在掃描結構時保留生命週期順序。對於只有生命週期參數的結構，解析器會沿著重新命名、公開轉出和萬用匯入核對來源，確認頂層介面宣告及其參數順序。註解中的宣告、轉出路徑不符和參數錯序都有負向測試。若來源仍在編譯，型別查詢沿用 Rust 宣告，避免把循環依賴當成空的 TS 檔。混用 'static 和具名生命週期時，前者用 unknown 保留參數位置。

測試模組直接匯入 rustc_monomorphize 診斷檔的 AbiErrorDisabledVectorType 和 StaticInitializerCyclic，兩個欄位共用同一參數，片段相似度 64.85%。使用完整 compiler 輸出的診斷檔驗證，ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 傳遞中文與 🧑🏽‍💻 的結果一致，AOT causes 為 0。嚴格型別檢查拒絕傳入其他顯式標記的 ItemDiagnostics。重新命名和轉出的短小合成測試只用於檢查解析規則，沒有匯入 output。

整樹兩架構仍各完成 38 / 2,277 檔，輸出一致。rustc_mir_transform/src/promote_consts.rs 的 Body<'tcx> 經 mir 模組萬用匯入後能保留參數，下一個錯誤在可變借用。嚴格型別檢查 295 檔通過。

完整測試 337 項通過。

### 結構欄位透過模組路徑帶入生命週期

使用 use crate::diagnostics 後，原先 diagnostics::StaticInitializerCyclic<'a> 只讀到型別名稱，留下未解析的角括號。現在直接匯入和模組路徑共用來源介面核對。對已翻譯的結構欄位，輸出 diagnostics.StaticInitializerCyclic<$a>，並檢查參數數量和作用域。這項支援限於只有生命週期參數的結構，尚未涵蓋同時含一般型別參數的結構。

同一測試模組改用模組路徑後片段相似度為 68.89%。ARM64 Bun、ARM64 原生 AOT、QEMU x64 Bun 的字串與結構檢查結果一致，ARM64 AOT causes 為 0。嚴格型別檢查 295 檔通過，兩架構各完成 38 / 2,277 檔，輸出和上一階段相同。

與模組路徑、生命週期、命名空間和轉出相關的 46 項回歸測試全部通過。

### 已匯入型別的可變借用

trait、impl 簽名和帶生命週期的結構欄位現在能辨認直接匯入或帶模組路徑的可變借用。具名借用用 mut<T, L> 保留外層生命週期，與 T 自己的泛型分開。執行時仍透過 value 寫回。這不會檢查 Rust 的獨佔借用，也沒有自動翻譯任意方法內的解參考或寫入。

對只有介面、且只需要 mut 相容型別的短簽名，若原寫法未達門檻，可將無具名標記的參數展開為 { value: T }。只有相似度通過並且 Bun 轉出的 JS 相同時才採用。從 rustc_mir_transform/src/pass_manager.rs 擷取 MirPass::run_pass 和 MirLint::run_lint 原簽名，use 僅保留所需的 Body 和 TyCtxt。這份片段從 53.82% 提升至 60.52%。還原 mir 的五項群組匯入後，試算候選最高 58.39%，未採用。單獨的 run_pass 和完整 pass_manager.rs 都沒有列為成功輸出。

測試實作透過 run_pass 更換 value，run_lint 讀到更新後的中文及 🧑🏽‍💻。直接把 Body 傳給 run_pass 時嚴格檢查報 TS2741。另一份測試結構透過模組路徑借用四個 rustc_monomorphize 診斷型別，共用生命週期的片段相似度 65.07%。分開命名兩個生命週期的版本只有 58.79%，僅作解析測試。不同的顯式借用標記會觸發 TS2322。

測試程式使用物件展開時，Bun 的 changed-shape 原因指向展開位置。改成明列欄位後，產物執行結果相同。兩組測試都在 ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 得到一致結果，最後 ARM64 AOT causes 都是 0。這是測試程式的寫法選擇，不會改寫一般 Rust 結構更新語法。

兩個架構仍各完成 38 / 2,277 檔，輸出一致。原本停在 mut 的 84 檔中有 15 檔推進到下一個錯誤。promote_consts.rs 現在停在 run_pass 方法內的 if，LLVM value.rs 則停在 fmt 的回傳型別。嚴格型別檢查 295 檔通過。

完整測試 338 項通過。

### MIR 簽名保留整組列舉與型別匯入（部分解決）

pass_manager.rs 從 rustc_middle::mir 一次匯入 AnalysisPhase、Body、MirDumper、MirPhase 和 RuntimePhase。上次擷取 run_pass 和 run_lint 的方法簽名時，只有將群組縮減到 Body 才能通過。這次保留原始五個名稱、順序和另一行 TyCtxt 匯入，片段相似度 60.26%。兩個 trait 仍只測這兩個方法，尚未翻譯完整的 pass_manager.rs。

對只有介面宣告的模組，解析器核對同一私有 use 群組的每個公開來源。即使無資料列舉只出現在 use 裡，仍會核對其定義並沿用既有列舉匯出。Body、MirDumper 和 MirPhase 沿著各自的定義路徑提供型別宣告。五項經由同一個 rustc_middle/mir 路徑匯入。若有執行期使用、公開轉出、未核對的來源或可見性不符，這項合併不適用。

其餘單獨的型別匯入和相容層型別可以共用同目錄的型別宣告檔。檔名以內容 SHA-256 的前八個十六進位字元起算，重用前比對完整內容。遇到不同內容或手寫檔會延長檔名。只有達到相似度門檻且 Bun 移除型別後的 JS 相同才寫出。將同一片段依序改為五項、單項、五項匯入後，tsconfig 自動移除並恢復路徑，與全新產生的設定一致。

ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 的測試結果一致。測試核對 AnalysisPhase 與原定義的物件身分、兩個列舉值，以及可變借用寫回中文和 🧑🏽‍💻 的效果。ARM64 AOT causes 為 0。Body、MirDumper 和 MirPhase 尚未提供完整的執行期實作。

完整測試 339 項和嚴格型別檢查 295 檔通過。五組匯入稽核合計涵蓋 2,277 / 2,277 檔，沒有未解析紀錄。結果與上一版稽核一致，仍使用指定的外部原始碼快取及 Cranelift 發布文件。兩架構各完整翻譯 38 檔，其餘 2,239 檔的第一個錯誤也與上一版相同。

### LLVM 中繼資料識別碼的常數表與受限轉出

rustc_codegen_llvm/src/llvm/metadata_kind.rs 以 repr(transparent) 包裝 libc::c_uint。區域 macro_rules 在私有模組中宣告 42 個常數，再由兩層 pub(crate) use 轉出。先前只追得到名稱，無法產生可執行的常數表。

翻譯器現在讀取透明包裝型別、匯入及巨集定義，用既有的純 Bun 巨集展開器核對每列的名稱、常值和建構式。巨集名、列標記、模組名和型別名均來自來源。解析器沿 libc 的轉出核對 core::ffi::primitives::c_uint。在目前的 ARM64 和 x64 組態，僅接受 0 到 4294967295 的十進位整數。TS 的 MetadataKindId 用 unique symbol 標記，JS 保留數字。把普通 number 指派回 MetadataKindId 時，嚴格型別檢查回報 TS2322。

整檔相似度為 65.65%。所有名稱和數值都與 RustWrapper.cpp 的 FIXED_MD_KIND 清單一致。原始巨集呼叫的列標記保留為函式，展開後的每個常數都有具名匯出。此規則目前只處理單一透明無號整數型別、單一私有模組和逐列對應的常數表。沒有載入 LLVM 或呼叫其 C 介面。

當 llvm 父模組尚未翻譯，使用端仍可透過 use crate::llvm 和 llvm::MD_dbg 取得常數。解析器核對 Rust 的可見性及實際輸出，僅在所需成員都由同一份已驗證的常數表提供時使用該路徑。測試包含改名、過期的 TS、跨 crate 存取、重複名稱、溢位、錯誤來源和展開式改變。模組匯入測試片段相似度 63.99%，含 MD_dbg as DebugKind 的群組匯入片段為 68.39%。兩者都在 ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 得到相同結果，兩次 ARM64 AOT causes 都是 0。

兩架構整樹各完成 39 / 2,277 檔，剩下 2,238 檔。輸出相同，單檔增量與整樹重建僅相容層的相對路徑因輸出目錄而異。嚴格型別檢查 297 檔通過。

完整測試 340 項通過。五組稽核報告與上一版逐位元組一致，合計涵蓋 compiler 的 2,277 份 Rust 檔案，沒有未解析紀錄。

### 群組中的 self 和萬用匯入共用常數表

當父模組尚未輸出，私有的 `use crate::llvm::{self, *};` 可將型別和常數連回同一張已驗證的表。翻譯器沿用 Rust 的名稱解析，在讀取運算式時把裸常數 `MD_dbg` 寫成 `llvm.MD_dbg`。若使用 `self as ll` 則輸出 `ll.MD_dbg`。明確匯入優先，兩個萬用匯入提供不同的同名常數時會報錯。輸出時再次核對實際定義和 namespace import。

以 metadata_kind.rs 配合四個取值函式測試，具名和命名空間分開匯入的相似度為 52.08%，解構的估算值為 54.77%。共用命名空間的實際結果為 60.66%，使用 ll 別名時為 61.81%。兩種輸出在 ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 都得到 0、36、7、41，兩次 ARM64 AOT causes 均為 0。

這是使用真實常數表的測試片段。只在同 crate、檔案頂層、私有匯入且能驗證表內常數時套用。compiler 中的 mir、thir 和 rustc_ast 等混合萬用匯入仍需各自的型別和執行期定義。兩架構整樹各完成 39 / 2,277 檔，輸出一致，剩餘 2,238 檔的首個錯誤和前版相同。

完整測試 340 項、嚴格型別檢查 297 檔通過。五組匯入稽核合計涵蓋 2,277 檔，報告和前版逐位元組一致。

### 經多層 pub(crate) use 匯入 LLVM 型別

原先只允許從定義所在的模組匯入 crate 內部型別。現在同 crate 的型別匯入可以經過具名或萬用轉出，宣告的身分仍取自定義位置。測試涵蓋兩層轉出、改名、未轉出的同層項目、跨 crate 存取、型別被誤用作建構式，以及生命週期參數缺漏。

同一組 `{self, T}` 的兩條型別路徑可以共用依內容命名的 .d.ts。只在同一路徑、同一群組、都是型別匯入，且 Bun 移除型別後的 JS 一致並達到相似度門檻時合併。以實際的 llvm/ffi/branded.rs 和六個傳回原物件的測試函式驗證，分開匯入的相似度為 55.41%，合併後為 64.55%。ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 都保留物件身分，ARM64 AOT causes 為 0。對兩份輸出傳入 Value 取代 Type，Bun 嚴格檢查都回報 TS2345。這些宣告只保留型別身分，不模擬 LLVM 指標配置或 C 呼叫。

兩架構的 context.rs 和 builder/gpu_offload.rs 都已通過原先出錯的欄位，分別停在方法回傳型別和 OffloadGlobals 的 impl。只擷取 SCx 並精簡 use 至 self 和 Type 的實驗相似度為 38.14%，未輸出。兩架構整樹輸出相同，各完成 39 / 2,277 檔。

完整測試 342 項、嚴格型別檢查 297 檔通過。五組稽核涵蓋 2,277 檔，結果與前版逐位元組一致。

### 保留 SCx 的完整 use 和外部不透明型別

先前只解析 extern 區塊裡的名稱，現在辨識以分號結尾的外部型別宣告，依 Rust 可見性提供有獨立身分的 TS 型別。外部函式和靜態變數仍需 ABI 繫結。只有型別用途的群組可保留同一份 use 中尚未讀取的結構與型別。已翻譯的常數表直接提供原始型別，缺少或過期時拒絕使用。

採用 rustc_codegen_llvm/src/context.rs 未修改的 LLVM use 和 SCx 結構，保留完整群組後相似度為 64.58%。Metadata 經 ffi 的外部宣告取得，MetadataKindId 連回 metadata_kind.ts。Module、Context 和 Type 都保留同一個生命週期參數。兩架構產生的 TS 都能通過嚴格檢查。分別將 Context 當成 Module、一般數字當成 MetadataKindId、Type 當成 Metadata 時，檢查均會拒絕。

SCx 測試以物件檢查欄位身分並讀取兩個常數。另用五個借用函式測試 MCSubtargetInfo、DiagnosticInfo、DiagnosticHandler、SMDiagnostic 和 Metadata，片段相似度 66.22%。兩組測試的 ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 結果一致，兩次 ARM64 AOT causes 均為 0。上述測試未配置真實 LLVM 物件。context.rs 的其他內容仍未完成。

完整測試 344 項、嚴格型別檢查 297 檔通過。五組稽核合計涵蓋 2,277 檔，結果不變。兩架構整樹輸出一致，各完成 39 檔，2,238 檔的第一個錯誤也與上版相同。

### 公開定義經由 crate 內部路徑轉出

LLVM 的 TargetMachine 在 ffi.rs 以 pub type 宣告，llvm/mod.rs 的 pub(crate) use 限制了轉出範圍。先前和 MCSubtargetInfo 等 crate 內部型別一起引用時，翻譯器無法合併兩種可見性。現在分開處理定義和匯入路徑。TargetMachine 使用原本的公開宣告檔，llvm 這條路徑只在 crate 內部可見。測試包括改名後的具名和限定匯入、外部直接匯入公開型別，以及拒絕外部存取內部別名。

六個借用函式的測試片段相似度為 67.10%。ARM64 Bun、ARM64 原生 AOT 及 QEMU x64 Bun 均保留六個傳入物件的身分。ARM64 AOT causes 為 0。再次驗證 SCx 及其完整 LLVM use，相似度為 64.58%，ARM64 AOT causes 仍為 0。

完整測試 346 項和嚴格型別檢查 297 檔通過。五組稽核合計涵蓋 2,277 檔，結果與上版一致。兩架構整樹輸出相同，各完成 39 檔，剩下的 2,238 檔首個錯誤也與上版一致。

### 從外部套件匯入單欄結構常數並核對整數轉型

rustc_codegen_llvm/src/debuginfo/dwarf_const.rs 以區域巨集從 gimli::constants 讀取單欄結構的第 0 欄，轉成 c_uint 或 u64，再以 i128 比對轉型前後的值。常數和單欄結構本身也是由 gimli 的巨集產生。原先能解析名稱，卻沒有保留欄位寬度和初始化常值。

翻譯器現在記錄展開後的公開單欄結構和同型別建構式。沿 Rust 絕對路徑查找依賴，檢查來源套件、可見性、公開欄位、整數寬度和斷言兩端的路徑。僅當來源和目的型別都能精確表示該無號常值，才在翻譯時完成等值檢查。u64 保留為 bigint。測試包括套件改名、巨集改名、私有欄位、超過來源或目標範圍、修改斷言和 u64 最大值。尚未處理任意常數運算式。

直接輸出常值的整檔估算相似度為 52.81%。保留 declare_constant 呼叫、將巨集產生的十個常數合併為一組具名匯出後，實際整檔為 60.60%。十個值都與鎖定的 gimli 0.34.0 原始碼一致。其餘六個直接定義的值也與 Rust 一致，其中 DW_OP_LLVM_fragment 另對照 RustWrapper.cpp 的 static_assert。使用端測試片段透過模組匯入讀取八個 u64 常數，相似度為 64.10%。兩組測試的 ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 結果一致，兩次 ARM64 AOT causes 均為 0。

ARM64 和 x64 各完整翻譯 40 / 2,277 檔，輸出一致。其餘 2,237 檔首個錯誤與前版相同。增量輸出和整樹重建只有相容層的相對路徑因輸出位置而異。嚴格型別檢查 298 檔通過。

完整測試 347 項通過。五組稽核合計涵蓋 2,277 檔，報告與上版逐位元組一致。

### 函式內群組匯入 DWARF 常數

rustc_codegen_llvm/src/debuginfo/mod.rs 的兩個函式使用同一個 dwarf_const 模組，其中一個多匯入 DW_OP_stack_value。原先每個常數都會重複寫一次模組和成員名稱。翻譯器現在保留單一模組匯入，並在每個區塊內依該層解析到的常數解構。只有一個成員時仍用直接取值。Bun.Transpiler.scan 核對執行期匯出，包括同一條 export const 中的後續宣告。型別別名和 declare const 無法代替缺失的值。

擷取原來兩條 use 搭配測試函式，逐項宣告的相似度為 53.39%，解構為 67.29%，將 DW_OP_deref 改名為 Dereference 時為 67.93%。使用上游 dwarf_const.rs 的實際翻譯結果驗證，兩組測試在 ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 都分別得到 4096、35、6 和 4096、35、159、6，都是 bigint。兩次 ARM64 AOT causes 均為 0。回歸測試涵蓋兄弟區塊重用別名、同名衝突、私有常數和過期的 TS 匯出。尚未翻譯原函式內建立 SmallVec 及排列位址運算子的邏輯。

完整測試 349 項、嚴格型別檢查 298 檔通過。五組稽核合計涵蓋 2,277 檔，報告和前版逐位元組一致。兩架構整樹輸出相同，各完成 40 檔，其餘 2,237 檔首個錯誤不變。

### 獨立實驗：Bun 載入 LLVM 的 AOT 診斷

以 bun:ffi 的 dlopen 載入 LLVM，透過 LLVMInt32Type、LLVMConstNull、LLVMTypeOf 和 LLVMGetIntTypeWidth 驗證值和型別。Linux ARM64 Bun 使用 LLVM 19，Termux ARM64 Bun 和原生 AOT 使用 LLVM 21。三者都取得相同型別及 32 位元寬度。ARM64 原生編譯的 --explain=json 在 dlopen 那一行回報兩個 causes，分別為 unknown-object（call-result）與 unknown-callee（property-read），均標記 runs once。這是獨立手寫測試，未併入翻譯器，也沒有驗證 x64 LLVM。依目前 causes 0 門檻保留待決。

### 檔案與區塊共用模組匯入

rustc_codegen_llvm/src/debuginfo/metadata.rs 會以 dwarf_const::DW_LANG_Rust 讀取單一常數，也會在函式內分別 use 同模組的位址運算子與編碼常數。先前會同時產生 dwarf_const 和 $use0。現在對函式最外層的具名常數匯入，先核對同 crate 的模組身分、輸出路徑和區域名稱，安全時沿用檔案層的命名空間。常數仍在原區塊中解構。

`use data::{First as data, Second}` 的第一個別名屬於值命名空間，不會取代第二個項目的模組前綴。當 JS 的參數、let 或區塊匯入會遮蔽外層名稱，保留獨立模組別名，該區塊的限定常數路徑也會使用它，避免初始化前讀取區域變數。測試包含同名的兩個來源和匯入改名。

兩條原始 use 搭配測試函式的相似度從 67.17% 提高到 68.42%，另加同名參數和 let 的版本為 67.48%。兩個片段都讀取了實際翻譯的 dwarf_const.ts。ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 回傳的 11 個值相同，兩次 ARM64 AOT causes 均為 0。尚未翻譯整份 metadata.rs。

完整測試 351 項、嚴格型別檢查 298 檔通過。五組匯入稽核合計涵蓋 2,277 檔，報告不變。兩架構整樹各完成 40 檔，輸出相同，剩下 2,237 檔的第一個錯誤不變。

### MIR 查詢的區域鍵與註冊函式

rustc_mir_transform/src/body_is_nounwind.rs 直接在傳入的 Providers 上指定回呼。查詢宣告用 DefId，但回呼收到 LocalDefId。翻譯器沿著 rustc_hir 與 rustc_middle 的重新匯出找到原始型別，再從展開後的 LocalKey 和 QueryKey 實作確認區域鍵。解析方法參數中的 maybe_into_query_key! 時，保留產生 impl 約束的巨集規則，核對 IntoQueryKey 的實作及兩個查詢的回傳型別。

目前支援先判斷查詢是否可用、再對借用結果呼叫布林方法並取反的回呼形式。測試涵蓋改名、鍵型別錯誤、缺少欄位及方法簽名不符。產生的型別宣告只描述這個模組需要的介面，查詢引擎尚未翻譯。

整檔相似度 67.17%。測試傳入模擬的 TyCtxt，沒有 MIR 時回傳 false 且不讀取 optimized_mir，有 MIR 時依 can_unwind 的結果分別回傳 false 和 true。ARM64 Bun、ARM64 原生 AOT 與 QEMU x64 Bun 的結果一致，ARM64 AOT 的四個呼叫均已確認，causes 為 0。

完整測試 352 項、嚴格型別檢查 301 檔通過。五組匯入稽核合計涵蓋 2,277 檔，報告不變。ARM64 與 x64 整樹重建輸出一致，各完成 41 檔，其餘 2,236 檔的第一個錯誤不變。

### 父模組轉交可變參照

rustc_mir_transform/src/lib.rs 匯入 rustc_middle::util::Providers。子模組接收的 rustc_middle::query::Providers 經重新匯出後指向 rustc_middle::queries::Providers。兩者名稱相同，但只有前者的 queries 欄位符合子模組的參數型別。

現在能解析單一結構參數傳給私有子模組的呼叫，支援依序轉交原參照或明確借用公開欄位。以結構定義的身分核對參數，並確認 Rust 可見性、TS 結構宣告與子模組匯出的函式簽名。型別匯入沿用自動產生的 tsconfig 路徑，執行時保留模組限定呼叫。沒有相應實作的子模組不會自動略過。

從上游抽取 use、mod、函式頭和 body_is_nounwind 的註冊呼叫，相似度為 60.51%。以已翻譯的子模組和模擬的查詢環境測試，確認回呼寫入原本的 queries 物件。ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 均得到 false 0 false true 2，ARM64 原生 AOT causes 為 0。負向測試涵蓋 hooks、extern_queries、缺少欄位、錯誤函式與簽名不符。完整 lib.rs 還包含其他子模組、回呼指定和結構更新，尚未產生該檔案。

完整測試 353 項、嚴格型別檢查 301 檔通過。五組匯入稽核的合併報告與上一版相同。ARM64 與 x64 重建均完成 41 檔，各自的整樹輸出和剩餘 2,236 檔的錯誤清單均未改變。

### 多個子模組共用查詢表

rustc_ty_utils/src/lib.rs 宣告 14 個私有子模組，只有 13 個有 provide 呼叫，呼叫順序也與宣告順序不同。現在先沿 Rust 的重新匯出解析巨集產生的 Providers 型別及所有子函式參數，再載入各子模組。任一實作缺少時列出缺件，不會產生不完整的父模組。透過自動產生的 @lib.modules.ts 按宣告順序匯出命名空間，保留沒有直接呼叫的 diagnostics 匯入。父模組依 Rust 本文順序傳入同一個物件。

以完整上游父模組、真實子模組 Rust 簽名和已翻譯的 diagnostics.ts 測試。其餘 13 個子模組的測試實作僅記錄呼叫順序。直接匯入的父模組相似度 60.08%，集中匯入為 69.74%，採用後者。兩種寫法均通過嚴格型別檢查，ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 的 13 次呼叫順序均符合上游，兩者的 ARM64 AOT causes 均為 0。這項結果只驗證模組連接，正式輸出仍缺少這 13 個實作。

匯入或模組宣告前的 crate 層 #![feature(...)] 會先略過，保留行註解。兩架構各有 11 檔從開頭的「預期 fn」推進到後續語法或依賴檢查，包括 rustc/src/main.rs。曾嘗試全域處理 feature，rustc_codegen_cranelift/example/issue-72793.rs 的短 trait T 轉成泛型介面只有 30.56%，已停止，未採用全域處理，也未修改 60% 門檻。

完整測試 354 項、嚴格型別檢查 301 檔通過。五組匯入稽核合併報告未變。ARM64 與 x64 重建各完成 41 檔，整樹輸出一致，剩餘 2,236 檔。

### 巨集產生的 extern crate

rustc/src/main.rs 呼叫 rustc_driver::override_c_allocator_in_binary!()。rustc_driver 透過 pub use rustc_driver_impl::* 重新匯出這個巨集。開啟 jemalloc 時，展開結果只有 extern crate tikv_jemalloc_sys as _。先前規則篩選會捨棄這類巨集，跨 crate 延後展開也沒有掃描 extern crate，導致兩架構在開啟此功能時的入口稽核都只列出 std::process::ExitCode。

現在保留會產生 extern crate 的規則，依呼叫端的依賴解析。匿名匯入會記錄依賴，不建立名為 _ 的綁定。具名的根模組匯入在掃描到宣告時就更新 extern prelude。從子模組或絕對路徑開始查詢時，先處理根模組尚未展開的宣告。測試使用上游巨集及重新匯出，加上具名別名、停用的 cfg 分支、先查子模組和重複稽核。

這次只修改原始碼索引與匯入稽核，沒有把 jemalloc 連結進 Bun，也沒有新增 TS 執行期程式碼。入口函式本身仍待翻譯。

以 --crate-root=rustc_main 分別測試 ARM64 和 x64。開啟 --feature=rustc_main:jemalloc 後兩者皆新增 ::tikv_jemalloc_sys，指向依 ../rust/Cargo.lock 核對 SHA-256 的 tikv-jemalloc-sys 0.6.1 原始碼。關閉時兩者都只有 ExitCode。五組既有稽核合併報告不變。完整測試 355 項、嚴格型別檢查 301 檔通過。雙架構重建各完成 41 檔，輸出和其餘 2,236 檔的錯誤清單與前版相同。

### rustc_public 的 run! 與 run_with_tcx! 區塊匯入

在函式裡用 #[macro_use] extern crate 帶入的巨集，即使引數只有兩個名稱，也可能展開出 use。原本 run!(args, test_stable_mir) 會在查找前被略過。現在依 extern crate 所指的來源查找巨集，保留選定的巨集清單、區域遮蔽、edition 和 no_implicit_prelude 等限制。跨 crate 委派到 $crate::run_driver! 後，八個匯入項目都在呼叫端區塊解析。

當回呼包含 ControlFlow::Continue::<(), bool>(true) 時，舊的 expr 匹配器把泛型參數的逗號誤判成可選的第三個巨集引數。現在遇到 ::< 後會追蹤巢狀泛型深度，並跳過括號及常數區塊。一般比較式中的 < 和 > 不會啟動泛型解析。這是匯入用的片段匹配，尚未涵蓋完整的 Rust 表達式語法。

在暫存來源樹加入 ../rust/tests/ui-fulldeps/rustc_public 的 36 份原始範例，逐檔比對 run! 與 run_with_tcx! 呼叫次數和成功解析 rustc_driver::compiler_entrypoint 的次數。ARM64 從 13 次提升至 41/41 次，x64 為 42/42 次，差異來自 check_abi_cast.rs 只適用 x86_64。全用 2024、以及依檔案指定的 edition（未指定者另測 2015），兩輪都得到相同結果。ARM64 範例共 778 筆匯入，x64 共 800 筆，沒有未解析項目。測試只執行匯入稽核，沒有執行這些範例或產生 rustc_driver 的 TS 實作。

完整測試 357 項、嚴格型別檢查 301 檔通過。原有五組匯入稽核合併報告不變。雙架構各完成 41 檔，TS 輸出和其餘 2,236 檔的錯誤清單不變。

### 查詢巨集內受 cfg 控制的 let

rustc_middle/src/query/query_api.rs 的 define_query_api! 為每個查詢建立子模組。provided_to_erased 只有在 arena_cache 為真時才需要匯入 ArenaCached。先前 cfg 處理會保留 let 的兩個版本，讓 332 個查詢都被計為使用該 trait。

現在停用的 let 會略過整條敘述直到外層分號，包括結構解構、巨集、區塊初始化、閉包與 let-else。啟用時繼續解析內部匯入。測試從上游擷取 provided_to_erased，依 queries.rs 的每個查詢修飾詞建立測試輸入，另外驗證 cfg_attr 和後續 use 的範圍。

以實際巨集展開的整樹稽核逐一比對查詢名稱。332 個子模組均保留 super::*，只有 53 個匯入 ArenaCached。ARM64 和 x64 各移除 558 筆誤計（一般和單元測試目標各 279 筆），fallback 移除 279 筆。兩組 solver 沒有變化。五組報告移除上述紀錄後，其餘匯入逐筆相同。這次沒有新增 TS 執行期程式碼。

完整測試 359 項、嚴格型別檢查 301 檔通過。雙架構整樹各完成 41 檔，輸出與剩下 2,236 檔的錯誤清單不變。

### 函式內的 cfg_select! 與巨集模板

以前只有最外層的大括號形式會套用條件選擇。現在也處理函式內的 cfg_select! 及小括號、中括號形式。選中的分支沿用呼叫位置的區塊深度，分支外框不另外建立作用域。沒有符合條件的分支也沒有萬用分支時會報錯。巨集參數與 cfg_select! 共用泛型逗號的掃描邏輯。已辨識的同名區域 macro_rules! 和帶模組前綴的巨集呼叫不直接套用此規則。尚未支援透過任意別名辨識內建巨集。

macro name(...) { ... } 的參數與本文都要等到代入後才處理 cfg。以 Rust 標準庫 sys/env_consts.rs 和 os/unix/io/mod.rs 確認原先誤讀的模板參數不再觸發錯誤。在 thread/id.rs、sync/reentrant_lock.rs 分別驗證 ARM64 與 x64 預設的 AtomicU64 分支，以及拿掉 target_has_atomic="64" 後的替代匯入。

回歸測試涵蓋 rustc_codegen_gcc 的 master、rustc_ast_lowering 和 rustc_data_structures 的 debug_assertions 兩種設定，另測試依架構選擇區塊別名及兄弟函式隔離。取用 metadata.rs 的兩組 DWARF 匯入，在測試函式中加入指標寬度選擇，未啟用的分支指向不存在的依賴。片段相似度 62.13%，上游 dwarf_const.rs 整檔為 60.60%。ARM64 Bun、原生 AOT、QEMU x64 Bun 的 11 個結果一致，ARM64 Native AOT causes 為 0。這個測試未翻譯完整的 metadata.rs。

完整測試 362 項、嚴格型別檢查 301 檔通過。五組匯入稽核合併報告不變。ARM64 與 x64 各完成 41 檔，TS 輸出與其餘 2,236 檔的錯誤清單不變。

### core 的 crate::cfg_select! 與 C 型別匯入

已解決標準庫 core 中帶 crate:: 路徑的 cfg_select!。只在提供的標準庫 core 內辨識這個路徑，保留其他 crate 的同名自訂巨集。區域 macro_rules! 可以遮蔽無前綴的呼叫，帶 crate:: 的呼叫仍從根模組選擇。

單獨啟用展開時，缺少 target_c_* 條件使 ARM64、x64 各有 41 筆匯入找不到符合的分支，包含 rustc_codegen_llvm 的 libc::c_uint。依 rustc_session/src/config/cfg.rs 和 rustc_target/src/spec/mod.rs 補上 7 個 C 型別條件。LLVM 常數表只允許確認為 32 位元的 C int，測試另含 16 位元的拒絕案例。

用 Linux ARM64 和 x64 設定分別處理上游 core/src/ffi/va_list.rs、ffi/primitives.rs、hint.rs，三檔共 20 處 crate::cfg_select! 都完成選擇。ARM64 的 c_char 是 u8，VaListInner 含 gr_top，x64 則是 i8 和 gp_offset。這裡驗證的是條件展開，尚未把這三檔翻成 TS。

五組稽核合併結果與上一版相同，涵蓋 2,277 檔。兩架構各產生 41 檔，其餘 2,236 檔失敗清單不變。完整測試 364 項通過，另在更新 c_uint 寬度檢查後重跑相關 8 項，嚴格型別檢查 301 檔通過。dwarf_const.rs 整檔相似度 60.60%，metadata.rs 衍生的匯入測試片段 62.13%。ARM64 Bun、ARM64 原生 AOT 與 QEMU x64 Bun 的 11 個結果一致，原生 AOT causes 為 0。

### crate 入口的混合內層屬性與匯入

先前只略過直接接 use 或 mod 的連續 #![feature(...)]。像 rustc_codegen_llvm 的 expect、feature、register_tool 和 pub use 交錯時，翻譯器在讀取匯入前便停止。現在共用 Rust 分詞器和 cfg_attr 條件判斷，確認後面是 use、mod 或 extern crate 才略過已辨識的檔頭設定。保留可見性、項目外層屬性及檔頭行註解。未辨識的啟用中屬性、no_std、no_implicit_prelude 和非匯入開頭的 feature 仍交由既有流程處理。recursion_limit 僅辨識其宣告，未調整巨集展開深度。

測試直接讀取 LLVM、GCC、HIR 分析、type_ir、MIR 轉換、序列化六個上游 crate 入口。另測巢狀註解、中文與 emoji、無效 feature、條件式 no_std 和未啟用的 use。早期版本也接管了只有 deny 的 rustc_lexer 檔頭，將註解移到第一行 import 前，導致 3 項測試失敗。限縮適用範圍後 20 項 lexer 測試全數通過。

ARM64 與 x64 分別有 64 檔通過原本出錯的檔頭，其中 54 檔是 src/lib.rs。14 檔接下來需要子模組實作，包含 rustc_codegen_llvm 的 back/llvm_backend.rs。其餘仍受後續語法與名稱解析限制。兩邊完整輸出都維持 41 檔，與前版逐檔一致。

以 rustc_codegen_llvm/src/lib.rs 的檔頭搭配 metadata.rs 的 DWARF 匯入測試，片段相似度 62.13%，dwarf_const.rs 整檔 60.60%。ARM64 Bun、ARM64 原生 AOT 和 QEMU x64 Bun 共 11 個結果一致，原生 AOT causes 為 0。未翻譯完整的 lib.rs 或 metadata.rs。

完整測試 366 項通過，嚴格型別檢查 301 檔通過。五組匯入稽核合併結果與前版一致，共涵蓋 2,277 檔。

### 未完成子模組的泛型型別別名群組

rustc_middle/src/ty/mod.rs 的 `pub use self::list::{List, ListWithCachedTypeInfo};` 指向 list.rs 內兩個帶有泛型參數的 type。原本只有具名欄位結構可以透過這條路徑轉出。現在只含匯入的模組可以轉出同一群組中符合條件的公開別名，型別宣告沿用定義端的來源識別和參數數量。仍以不透明型別表示，尚未展開 RawList 的型別等式、欄位和方法。

同目錄的 self 子模組在名稱長度允許時會產生 `export type * from "./list.{List,ListWithCachedTypeInfo}";`。對應的 .d.ts 只轉出指定項目，外部使用者可透過自動產生的 tsconfig 路徑 rustc_middle/ty 匯入。重新讀取輸出時核對模組與成員來源。改名或跨 crate 轉出沿用完整的型別路徑。若型別與值或巨集同名、需要建構式或依賴動態 trait，不能直接用這種純型別轉出。

取上游的 list 群組單獨翻譯，相似度 66.67%。另用兩個傳回原參照的測試函式從 LLVM crate 匯入，相似度 65.63%。ARM64 Bun、原生 AOT 與 QEMU x64 Bun 都保留兩個物件的身分，原生 AOT causes 為 0。兩架構的 Bun 嚴格檢查都拒絕未轉出的 RawList、混用兩個型別和多傳泛型參數。這是群組和呼叫端測試，尚未完成 ty/mod.rs 全檔。

完整測試 368 項通過，嚴格型別檢查 301 檔通過。五組匯入稽核結果與前版一致，兩架構各完成 41 檔，輸出和其餘 2,236 檔的失敗清單不變。

### 同一個 pub use 群組轉出型別和無資料列舉

以 rustc_middle/src/query/mod.rs 的 `pub use self::system::{QueryMode, QuerySystem, QueryVTable};` 驗證。system.rs 尚未整檔翻譯時，翻譯器會核對公開性、來源、同名值、建構式和列舉資料，再為同目錄的具名子模組群組建立 .exports.ts。這個檔案明列轉出項目，QueryMode 連到依 Rust 宣告產生的數字列舉，QuerySystem 與 QueryVTable 連到 .d.ts。執行期只看得到 QueryMode。混合轉出目前限單一、未改名的 self 子模組群組，尚未涵蓋整份 query/mod.rs 的其他群組。

先前只要轉出端已有 TS，型別解析就可能遺失原本的生命週期位置。例如 QueryVTable<'tcx, C> 的宣告需要兩個型別參數。現在用呼叫端實際的 use 找出提供者，在型別宣告仍由翻譯器補齊時保留生命週期參數。以改名的泛型結構測試，另確認兩架構的 Bun 嚴格檢查會拒絕 new QuerySystem()、QueryMode.Disabled 與只提供一個參數的 QueryVTable。

上游轉出片段相似度 63.64%，在 rustc_query_impl 位置測試兩個接收 QuerySystem 或回傳 QueryMode 的函式，相似度 60.90%。ARM64 Bun、ARM64 原生 AOT 與 QEMU x64 Bun 的結果一致，EnsureOk 為 1，Get 為 0，列舉值比對與物件身分檢查通過，原生 AOT causes 為 0。這些函式是測試輸入，未翻譯完整的 query_vtables.rs 或查詢引擎。

完整測試 370 項與嚴格型別檢查 301 檔通過。五組匯入稽核合併報告不變，ARM64 和 x64 的完整輸出各 41 檔，其餘 2,236 檔失敗清單不變。

### 跨模組的混合轉出與公開萬用匯入

原本混合群組只能透過同目錄的 self 子模組轉出，改名或使用 crate 路徑時會回到要求完整依賴的分支。現在也能為單一來源的公開群組生成具名輔助模組，依原始名稱找出每個列舉或型別，保留 as 別名。短相對路徑仍沿用原格式，其他路徑以 dep:mixed: 加上完整來源與成員清單交給自動產生的 tsconfig 解析。初版共用 dep: 時誤認了 newtype_index! 的常數群組，改用獨立前綴後 DUMMY_NODE_ID 相關的兩個回歸測試都通過。

以 rustc_session/src/session.rs 轉出 code_stats 的五個名稱為例，lib.rs 以 pub use session::* 對外公開。當 lib.rs 尚未產生時，翻譯器核對公開群組與私有子模組的實際定義，確認每個成員都能從父模組取得，才讓 rustc_ty_utils/src/layout.rs 的相同群組共用 rustc_session/@session。一般的 rustc_session::session 路徑仍然不可見。這部分限於有可驗證輸出的直接子模組。增量設定保留單一路徑的舊格式，同一檔案同時用到多組時改用陣列。測試包含移除部分匯入、錯誤來源、成員遺失、額外未公開成員及兩組改名。

上游 session.rs 的轉出片段相似度 70.75%，layout.rs 原始匯入加上五個測試函式為 67.08%。另測兩組改名，轉出相似度 72.04% 和 73.20%，使用端 60.05%。兩組測試的 ARM64 Bun、原生 AOT、QEMU x64 Bun 結果一致，兩次 ARM64 原生 AOT causes 都是 0。驗證涵蓋數字列舉和傳回相同的物件參照，未翻譯完整的 session.rs、layout.rs 或 FieldKind 的 Display 實作。

完整測試 372 項、嚴格型別檢查 301 檔通過。五組匯入稽核合併報告不變，ARM64 和 x64 各完成 41 檔，輸出和其餘 2,236 檔的失敗清單不變。

### LLVM coverage 的結構、列舉與關聯常數匯入

rustc_codegen_llvm/src/coverageinfo/ffi.rs 原本遇到 repr(C) 就停止。現在翻譯器會辨識由 repr(C) 無資料列舉及具名結構組成的完整模組。結構可引用先前的宣告及 8、16、32 位整數，欄位需與結構有相同的 pub 或 pub(crate) 可見性。TS 用 declare 欄位表示資料形狀，數字列舉保留上游明訂的值。CounterKind、ExprKind 的五個值已對照 rustc_llvm/llvm-wrapper/CoverageMappingWrapper.cpp。

緊接結構的 impl 可宣告 Self 結構常數，初始值支援無資料列舉成員與範圍內的非負十進位整數。以靜態 getter 讓每次讀取 Counter::ZERO 都取得獨立的值。檢查欄位完整性、重複欄位、列舉成員及整數上限。匯入時依來源重建並比對完整輸出，防止讀到過期的同名常數。以另一個 crate 經公開模組匯入 pub(crate) 結構的測試確認仍會拒絕存取。

整份 ffi.rs 相似度 62.67%。在 mapgen/covfun.rs 的模組位置測試三個函式，以模組匯入後使用 ffi::Counter::ZERO 的相似度 67.97%，直接具名匯入後使用 Counter::ZERO 為 67.30%。兩種寫法的 ARM64 原生 AOT causes 都是 0，ARM64 Bun、原生程式與 QEMU x64 Bun 同樣輸出 7 0 0 1 2 1。這些使用端是測試片段，covfun.rs 整檔仍未完成。這一步只建立 TS 資料模型，尚未實作 C 記憶體布局、原生函式連結或 derive 產生的 trait 方法。

完整測試 375 項、嚴格型別檢查 303 檔通過。五組匯入稽核合併結果不變。ARM64 和 x64 各完成 42 檔，較前版新增 ffi.rs，剩餘 2,235 檔的錯誤不變。增量輸出與乾淨重建的 TS 檔一致，tsconfig.json 只有因目錄位置不同而變動的 compat.ts 相對路徑。

### 跨模組建構 LLVM coverage 結構

匯入 repr(C) 結構後，函式現在能用具名欄位、同名變數簡寫或巢狀結構建立值。解析器沿用 Rust 模組與區塊匯入規則，從相同的來源和已翻譯輸出核對欄位及關聯常數。一次翻譯內重用同一份宣告。拒絕缺少、重複、未知欄位、無來源的簡寫、超出整數寬度的常值與過期的結構宣告。

最初為每個物件加上 satisfies 的測試片段相似度 59.15%，未採用。現在回傳型別與結構名稱一致時，直接由 TS 的回傳型別檢查物件，其餘建構式保留 satisfies。取用上游 spans.rs 的 CoverageSpan 和 covfun.rs 的 CodeRegion、BranchRegion 建構式，另測巢狀 CounterExpression、Counter::ZERO 和 Counter as C。四個測試函式以模組匯入時相似度 68.93%，具名匯入加改名為 75.69%。兩者的 ARM64 原生 AOT causes 均為 0，ARM64 Bun、原生程式和 QEMU x64 Bun 皆輸出 4 5 17 2 0 1。測試使用上游建構式搭配測試函式，未完成兩個使用端整檔翻譯，也未模擬 Rust 的所有權及 Copy 語意。

完整測試 376 項、嚴格型別檢查 303 檔通過。五組匯入稽核結果與前版相同，兩種架構的完整重建仍各成功 42 檔，其他 2,235 檔的失敗清單和所有已產生的檔案內容都沒有變動。

### 翻譯片段中的模組別名

原本解析多段路徑和型別時只查原檔索引。在 covfun.rs 的位置翻譯帶有 use crate::coverageinfo::ffi as cov 的片段時，索引只認得上游原本的 ffi。現在傳入片段中實際的具名 use，先查區塊內的匯入，再查片段明確指定的模組，最後才回到原檔索引。crate、self、super 和絕對路徑仍使用各自的起點。測試另行確認同名模組來源改變時能拒絕舊來源的項目，區塊內的同名匯入仍可遮蔽外層。

以 cov::CoverageSpan、cov::CounterKind::Expression 和 cov::Counter::ZERO 驗證型別與值。模組別名版本的四個函式相似度 69.44%，ARM64 原生 AOT causes 為 0，ARM64 Bun、原生程式和 QEMU x64 Bun 的結果均為 4 5 17 2 0 1。

未解決的短片段案例：模組別名在區塊內被同名模組遮蔽，同時函式簽名透過 crate::previous::Choice 指向區塊內的來源。既有輸出為區塊與簽名分別產生命名空間匯入，兩函式測試片段相似度 51.68%。文字試算共用命名空間為 56.56%，改短本地名稱並用 boolean 為 58.61%，再把無參數的列舉投影改成箭頭函式為 59.13%。這些替代輸出都未達門檻，沒有採用或測試其 AOT。解析優先順序有單獨測試。

完整測試 377 項、嚴格型別檢查 303 檔通過。ARM64 和 x64 整樹重建各 42 檔，與上一版的輸出及其餘 2,235 檔失敗清單一致。

### 已解決區塊內外同名匯入的短片段

前一節的兩函式案例維持相同 Rust 輸入。解析 crate 相對路徑時，記住同一個來源模組的合成名稱。當區塊 use 再次匯入這個模組時，沿用該命名空間並保留區塊內的 const values。只有輸出路徑與綁定名稱都相同才省略第二行 import，外層的 values 仍然指向 current。

現在已翻譯模組的無資料列舉也能沿用既有的無參數函式簡寫。共用匯入並簡寫後，保留 type bool 的相似度為 57.82%。若相似度不足，嘗試在函式簽名使用 boolean，並省略緊接右大括號的簡單回傳式分號。只有 Bun 移除型別後產生完全相同的 JS，且相似度達標，才選用這個簡化版本。

兩個來源模組相似度 81.82%、83.78%，使用端從 51.68% 提升到 60.23%。ARM64 原生 AOT causes 為 0，ARM64 Bun、原生程式和 QEMU x64 Bun 均輸出 1 0 1。重測五組 LLVM coverage 片段，相似度為 67.30% 至 75.69%，原生 AOT causes 均為 0。

完整測試 378 項及嚴格型別檢查 303 檔通過。五組 import 稽核結果與前版一致。ARM64、x64 完整重建仍各成功 42 檔，所有輸出和其餘 2,235 檔的失敗清單不變。

### 尚未整檔翻譯的模組也支援片段別名

在 rustc_codegen_ssa/src/mir/mod.rs 的位置把 use rustc_middle::mir 改為 use rustc_middle::mir as body，原本雖能解析成員，建立輔助模組時仍會查原檔的 mir 名稱，因而要求完整的 rustc_middle/src/mir/mod.rs。現在依目前具名匯入的來源與可見性判定能否只取需要的型別或列舉。公開轉出仍須有完整來源，不能用部分成員代替。

同一個 moduleIndex 先嘗試公開轉出再改回私有匯入時，失敗的公開別名曾污染 tsconfig.json。現在先暫存別名，等最外層匯入解析成功後才更新該檔的公開路徑。內部核對型別與產生輔助模組的解析器不會改寫這份資料。

四函式測試片段涵蓋 CallSource、Mutability、UnOp 和 LocalKind，橫跨 mir、mir::syntax 與 rustc_ast_ir。相似度 66.03%，產生的路徑為 rustc_middle/mir，body 只在檔案內使用。增量重建時把 body 改為 ir 並移除 CallSource，確認舊成員從 tsconfig.json 清除，片段相似度 64.07%。兩次 ARM64 原生 AOT causes 都為 0，ARM64 Bun、原生程式和 QEMU x64 Bun 的結果一致，分別為 3 0 1 1 及 0 1 1。這些結果僅涵蓋匯入測試片段。

完整測試 379 項、嚴格型別檢查 303 檔通過。五組匯入稽核報告不變。ARM64 與 x64 的完整重建各完成 42 檔，輸出與其餘 2,235 檔的失敗清單沒有變動。

### 帶字串變體的巨集列舉與模組別名

在 rustc_codegen_ssa/src/back/metadata.rs 的位置測試 use rustc_target::spec as target。原本 target::Os 會先被當成只有型別的宣告，後續 target::Os::Other 需要值時便與同名命名空間衝突。現在會檢查展開後的列舉能否建立數值成員與單一尾端 StaticCow<str> 建構子。符合條件時沿用共用的列舉轉出檔，同時匯出常數物件和 Variant 型別，使用端可保留 target.Os 和 target.Os.Other。型別引用仍可在無法生成值時使用不透明宣告。

上游 Os、Arch、CfgAbi、LlvmAbi 與 RelocModel 的五個測試函式相似度 67.47%。兩個架構確認增量重建會保留仍使用的列舉，並在最後的使用端移除後清掉相關路徑。ARM64 原生 AOT causes 0，ARM64 Bun、原生程式和 QEMU x64 Bun 均輸出「外部🧑‍💻 0 1 0 0 28 30 新🦀」。僅傳遞 target::Env 的型別測試相似度 61.38%，原生 AOT causes 0。這些是使用端片段，尚未翻譯整份 metadata.rs。

Env 的值匯入仍受阻。以下測試把五個列舉中的 Arch 換成 Env，對同一個跨模組使用端呼叫 Env.Other("新🦀")。列舉相似度以展開後的 Rust 宣告為基準。

| Env 的候選表示 | 相似度 | ARM64 原生 AOT causes |
| --- | ---: | ---: |
| 常數物件與箭頭建構子 | 57.80% | 0 |
| 私有數字 enum 加 Object.assign | 62.31% | 2 |

兩者在三個執行環境都輸出「外部🧑‍💻 0 1 0 0 18 19 新🦀」。Object.assign 單獨執行時為 0，但在跨模組測試中，Bun 的 explain=json 指出無法辨識 Other 屬性所指的函式及其回傳物件。兩案都未達雙門檻，未啟用 Env 的值輸出。

完整測試 381 項、嚴格型別檢查 303 檔通過。額外的反例 Arch.Other(42) 由 Bun 回報 TS2345。五組匯入稽核報告與前版相同。ARM64 與 x64 整樹各 42 檔完成，輸出及其餘 2,235 檔的錯誤清單不變。

### 匯入列舉用於 matches! 的模式

先前 target::Arch::Other 能建構值，卻無法在 matches! 中辨識 Other(_)。現在從通過相似度檢查的巨集展開結果取得數字成員及唯一字串建構子的名稱，檢查參數型別、匯入路徑、區塊遮蔽與每個模式。對具名群組與模組別名皆可保留函式呼叫形式，例如 !matches!(arch, Arch::Other(_)) 產生 !matches(arch, Arch.Other)。編譯期已確認此種列舉只有一個帶資料的變體，因此執行期可區分數字與物件，不需要呼叫建構子或讀取字串內容。

測試取自 rustc_target/src/spec/consistency.rs 的 Arch、Os、LlvmAbi 判斷及 CfgAbi 三選一模式，將 self 欄位改成測試函式參數。逐一驗證四個列舉的所有數字成員和空字串、外部🧑‍💻、新🦀。另測未知名稱、跨列舉模式、萬用字元用錯位置及被同名匯入或區域變數遮蔽。具名群組相似度 63.31%，模組別名 64.63%。兩種輸出的 ARM64 原生 AOT 皆為 14 個 proven calls，unknown、guarded、causes 皆為 0。ARM64 Bun、原生程式及 QEMU x64 Bun 的十個判斷結果一致。

限制仍包含多欄位或多個帶資料變體、綁定字串內容及 guard。此次沒有翻譯整份 consistency.rs。整樹重建兩個架構皆完成 42 檔，輸出不變。剩下 2,235 檔中只有 rustc_codegen_ssa/src/mir/retag.rs 的第一個錯誤改變，現在能進入 !matches!，但 Rvalue::Ref(..) 和 Rvalue::Use(.., WithRetag::No) 需要一般 tuple 模式。五組匯入稽核報告與前版相同。

另試 Env 數字 enum 搭配 namespace，跨模組測試回報 19 個 computed-name causes。其他 Object.assign 變形也沒有同時通過門檻，未套用。

完整測試通過 382 項，失敗 0 項。Bun check --strict 通過 303 個檔案。

### 跨 crate 的無資料列舉與 matches!

rustc_codegen_ssa/src/back/link.rs 透過 rustc_structures 重新匯出的 CrateType 判斷連結方式。現在 matches! 共用匯入解析器查找來源與可見性，對全為無資料變體的列舉檢查成員名稱，沿用數字列舉與 matches 呼叫。未知成員、錯用其他列舉、對無資料變體使用 (_) 都會被拒絕。

抽取 link.rs 的兩個判斷式放入測試函式，驗證七種 CrateType。具名匯入相似度 65.63%，改名為 Kind 為 61.93%，模組別名 s 為 63.10%。產出的 CrateType 宣告包含預設值，相似度 66.06%。三組 ARM64 原生 AOT 皆為 2 個 proven calls，unknown、guarded、causes 皆為 0。ARM64 Bun、原生程式和 QEMU x64 Bun 執行結果一致。兩個架構整樹輸出都維持 42 檔，尚未完成整份 link.rs。

rustc_const_eval/src/interpret/operator.rs 則使用區塊內的 use rustc_middle::mir::BinOp::* 和無前綴的變體。暫存實驗以兩個判斷式各自包成函式。若為所有變體產生區域常數，相似度只有 11.55%。改用 const B = mir.BinOp 為 51.31%，只解構用到的成員為 52.55%。這些方案都未達 60%，未套用。

完整測試 383 項通過，0 項失敗。補入模組別名後，單獨重跑該測試的 115 個斷言全部通過，Bun check --strict 通過 303 檔。

### 由模組萬用匯入解析 matches! 的列舉

先前只能以具名匯入或模組別名確認列舉。現在參數型別為單一名稱時，也可從當次翻譯的頂層私有萬用匯入查找來源。沿用可見性和同名衝突檢查，避免從索引中取用片段已移除的 use。測試另建兩個都輸出 BinOp 的模組，變體名稱相同但順序相反，確認翻譯器拒絕歧義。

把 rustc_mir_transform/src/known_panics_lint.rs 和 rustc_codegen_cranelift/src/num.rs 各一個判斷式放進兩個測試函式，共用前者的 use rustc_middle::mir::*。相似度 60.95%。兩個架構的測試逐一驗證 26 個 BinOp。全部 52 個判斷在 ARM64 Bun、ARM64 原生程式與 QEMU x64 Bun 結果一致，ARM64 AOT 有 28 個 proven calls，unknown、guarded、causes 皆為 0。

以上僅驗證判斷式。若將同一組函式改用 num.rs 的 use crate::prelude::*，相似度為 58.18%，改成相對路徑也只有 58.81%。另一種 operator.rs 的區塊匯入 use rustc_middle::mir::BinOp::* 仍未解決，兩個判斷式合併成單一函式共用區域別名的試驗只有 48.79%。均未採用低於門檻的輸出。

完整測試通過 385 項，失敗 0 項，Bun check --strict 通過 303 檔。五組匯入稽核報告與前版一致。ARM64 與 x64 重建各完成 42 檔，輸出及錯誤清單不變。

### 跨 crate 泛型別名、生命週期與關聯型別

rustc_middle 的別名會透過 ir 指向 rustc_type_ir，並把 TyCtxt<'tcx> 當成泛型引數。現在可以保留生命週期和後續的型別參數，接受由明列匯入提供的預設型別，拒絕未宣告、重複或未保留的生命週期。只出現在這些型別別名中的泛型列舉可走型別宣告。先前 CandidateSource 會要求產生未使用的建構子，該版本相似度僅 54.41%，未採用。

直接把一般 TyCtxt 傳給 TyKind 時，strict 檢查發現缺少 Interner 的 13 個關聯型別。現在比對別名原文、模組與上下文的來源，確認相同後與匯入端共用已解析的 .applied.d.ts。只有整檔解析和匯入成功才要求產生這份宣告，避免未完成的檔案預先建立執行期依賴。ty/predicate.rs 曾在這一步碰到 ExistentialPredicate 的 50.21% 門檻，該輸出未採用。

從 traits/solve.rs 擷取前 7 個別名，包含 PredefinedOpaques 的借用串列與 tuple，相似度 68.56%。從 ty/sty.rs 擷取前 24 個別名，相似度 76.86%。兩組都保留其使用的匯入，未翻譯整份來源。Bun strict 驗證兩個架構的合併輸出、預設型別、不同生命週期及 Slice 欄位。ARM64 Bun、ARM64 原生程式與 QEMU x64 Bun 都能透過 Slice 保留中文與 emoji。原生 AOT 測試 causes 0，沒有剩餘的動態呼叫。未具體化的型別沿用不透明宣告。

接續的 BoundRegionKind 欄位模組相似度只有 43.59%，尚未納入。兩個架構整樹輸出維持 42 檔，各有 22 檔的第一個錯誤改變，包括 fast_reject.rs 的 const 泛型及 solve.rs 的 tuple struct。

完整測試通過 386 項，失敗 0 項。Bun check --strict 通過 303 檔，兩個架構的輸出測試各通過 292 檔。

### BoundRegionKind 經由型別別名與模組轉送共用建構子

若一般欄位介面低於 60%，而每個變體都是無資料或只帶一個直接的關聯型別，現在會嘗試把欄位直接寫成 I["Symbol"] 之類的型別，省去單元素 tuple。新的 fields.ts 與原始列舉相似度為 61.19%，仍由相同的 checkSimilarity 檢查。types.ts 負責產生判別聯集與建構子，.enum.ts 保留公開入口，避免既有 tsconfig 和轉匯出路徑失效。分數只比較原始列舉和欄位宣告，未納入另產生的建構子及轉送檔。

sty.rs 開頭可連續翻譯 25 個別名，包含 BoundRegionKind，該片段相似度為 74.55%。四種變體的測試函式透過 crate::ty 呼叫，合計相似度 60.46%。直接匯入與模組轉送使用同一個物件，兩個無資料成員序號為 0 和 3，另兩個保留 Symbol 和 DefId 的欄位型別。以「符號🦀」和 321 作為測試值，ARM64 Bun、ARM64 原生程式及 QEMU x64 Bun 結果相同。兩個架構的測試程式 strict check 各通過 300 檔，ARM64 AOT causes 0。

下一個 BoundTyKind 只有兩個變體，這種寫法相似度 48.86%。改用結構約束的 type 為 50.68%，直接參數化 DefId 為 52.83%。仍維持門檻，不輸出未通過的版本。兩個架構整樹重建各完成 42 檔，與前版輸出和錯誤清單相同。

兩個相鄰列舉共用一次 Interner 匯入的試排相似度為 59.43%，未採用。完整測試 386 項通過，0 項失敗，Bun check --strict 通過 303 檔。

### 同一模組的列舉共用 Interner 型別匯入

binder.rs 中的 BoundTyKind 單獨產生欄位宣告時只有 48.86%。同一模組若有數個使用相同 trait 且都只有無資料變體或單一關聯欄位的列舉，現在可依原始順序產生一份 fields.ts 並共用一次型別匯入。合併兩個 Rust 列舉與新欄位檔相比為 60.29%，含 TS import，不含另外產生的 trait、建構子與轉送檔。合併未通過時保留個別檢查，門檻仍是 60%。

共享的欄位宣告以 ty.ts 表示共同及個別的關聯型別，每個建構子的泛型約束仍保留各自必須提供的欄位。實測只匯入 BoundRegionKind 時，沒有產生 BoundTyKind 建構子及其路徑。兩個架構 strict check 都拒絕 Symbol 取代 DefId、缺少 Symbol 和缺少 DefId 的測試。

sty.rs 開頭 26 個型別別名的相似度 72.68%，solve.rs 的 7 個為 68.56%。六種變體的測試函式合計 61.18%。ARM64 Bun、ARM64 原生程式與 QEMU x64 Bun 輸出相同，ARM64 原生 AOT causes 0，兩架構 strict check 各通過 305 檔。完整重建各為 42 檔，輸出和錯誤清單與前版相同。

完整測試 387 項通過，0 項失敗。Bun check --strict 通過 303 檔。

### 同檔別名與型別命名空間共用 Binder

原先別名若引用同檔的其他別名，內層的生命週期會遺失。現在預先辨識帶生命週期的別名，保留每一層的引數，等整個模組解析完才核對生命週期和必填、選填泛型數量。倒序宣告的 Binder 和 FnSig 也能正確套用。

合併輸出時，直接使用的 Binder 與經 crate::ty 轉匯出的 ty::Binder 曾分別指向已翻譯的型別和不透明宣告，導致 strict check 拒絕互相賦值。現在比對定義檔、完整 Rust 路徑、可見性與 TS 匯出標頭，再連結 type: 路徑。先翻譯 predicate.rs 片段時對應 sty.types.d.ts，補上 sty.rs 片段後改指向 sty.ts，重建使用端仍維持同一個型別。提供端缺少該別名或型別參數變更時會退回產生的宣告。此對照目前適用於同時有生命週期和一般型別參數的公開別名，只有生命週期的宣告仍允許省略引數。

從 sty.rs 取出 FnSig、Binder、PolyFnSig 和 CanonicalPolyFnSig，片段相似度 63.35%。predicate.rs 取出六個 OutlivesClause 相關別名，相似度 71.06%。這些片段包含需要的匯入，沒有翻譯整份原始檔。另試 RegionConstraint 欄位模組只有 46.08%，未納入。兩種架構整批和分批輸出都通過 263 檔的 strict check，驗證型別可相互賦值且不同的引數仍可區分。別名會在執行前移除，測試程式只載入兩個模組並印出中文和 emoji。ARM64 原生 AOT causes 0，結果與 ARM64 Bun、QEMU x64 Bun 一致。

Bun.Transpiler 確認兩架構、整批與增量輸出的兩個型別模組均無執行期程式碼。完整測試 388 項通過，0 項失敗。Bun check --strict 通過 303 檔。兩個架構完整重建各 42 檔，輸出和錯誤清單維持不變。

### 經 crate::ty 呼叫帶泛型欄位的列舉建構子

RegionConstraint 和 ExistentialPredicate 的欄位包含 OutlivesClause<I, I::GenericArg> 這類泛型。原先逐一包成單元素 tuple 的欄位宣告相似度只有 46.08% 和 50.21%。現在先解析並核對欄位路徑和泛型數量，若每個變體最多一個欄位，且外部泛型欄位的第一個引數是 I、其餘都是 I 的關聯型別，就能直接保留欄位型別。兩個 Rust enum 分別對照產生的 fields.ts，排除註解、空白和 attribute 後為 61.07% 和 66.09%，不含獨立的建構子輔助檔。

套用 TyCtxt 時，型別層的 $context 保留原始上下文，讓欄位的 I 與 I::GenericArg 各自對應正確的型別。公開路徑經私有模組轉匯出時會核對別名宣告，再為可省略的生命週期提供預設引數。回歸測試涵蓋先翻譯使用端再增量加入定義，以及同一批先翻譯定義再翻譯使用端。

rustc_middle/src/ty/predicate.rs 的七個別名加匯入相似度 60.21%，五個測試呼叫函式 68.72%。兩架構的測試輸出各通過 273 檔 strict 檢查。傳錯欄位型別和混用不同生命週期標記分別觸發 TS2345 和 TS2322。ARM64 Bun、ARM64 Native AOT 和 QEMU x64 Bun 的五種建構子結果相同，包含 🦀。ARM64 Native AOT 的 causes 為 0。

完整測試 389 項通過，0 項失敗。Bun check --strict 通過 303 檔。五組匯入稽核合計涵蓋 2,277 檔，報告未變。ARM64 和 x64 整樹各完成 42 檔，輸出與其餘 2,235 檔的錯誤清單未變。

### 匯入型別的泛型預設值引用其他模組

rustc_type_ir 的 SelectAssocCandidate<I, K> 在省略 K 時使用 ty::AliasTermKind<I>。現在從定義所在模組解析路徑、轉匯出與原始名稱，檢查可見性和引數數量後，以 import 型別引用同一份宣告。引數可以按不同順序引用先前的型別參數。尚未支援任意巢狀運算式或關聯型別作為預設引數。

rustc_middle/src/ty/predicate.rs 開頭連續 26 個別名加必要匯入的相似度為 76.35%。兩架構各通過 280 檔 strict 檢查。省略 K 和明寫 AliasTermKind<TyCtxt<1>> 可互相賦值，換成 TyCtxt<2> 時兩個方向都得到 TS2344。ARM64 Bun、ARM64 Native AOT 和 QEMU x64 Bun 的建構子測試輸出一致，ARM64 Native AOT causes 為 0。五組匯入稽核報告不變。整樹重建兩架構仍各完成 42 檔，只有 predicate.rs 的第一個錯誤由泛型語法推進至 lint 屬性。

完整測試 390 項通過，0 項失敗。Bun check --strict 通過 303 檔。

### 標準庫與外部套件的 Entry 生命週期

外部套件原本檢查生命週期數量後就丟棄引數，造成 rustc_data_structures/src/fx.rs 的 StdEntry、IndexEntry 和 IndexOccupiedEntry 遺失 'a。現在外部不透明型別和使用端一起保留生命週期欄位，具名引數保留為 $a，'static 和 '_ 依現有約定使用 unknown。這只保留型別引數的位置與身分，沒有實作 Rust 借用檢查。舊 Cow 和 Pair 回歸測試也已調整為檢查這些位置。

三個別名搭配獨立命名空間匯入的相似度只有 49.70%。完整路徑改用內嵌 import 型別，透過自動產生的 tsconfig 查找實際版本，達到 66.67%。測試可區分 std 和 indexmap 的 Entry、不同生命週期與 OccupiedEntry。兩架構各通過 257 檔 strict 檢查。別名本身無執行期程式碼，載入測試的 ARM64 Native AOT causes 為 0，ARM64 Bun、原生程式與 QEMU x64 Bun 輸出一致。

五組匯入稽核不變，兩架構整樹輸出仍為 42 檔。fx.rs 的下一個錯誤為 macro_export，rustc_codegen_gcc/src/declare.rs 則進入 impl。單獨取 NamedGlobal 及 LValue 匯入只有 50.39%，未採用該片段輸出。保留 interface 改用 boolean 為 53.91%，同時省略生命週期預設值為 57.03%，均未達門檻。

Bun check --strict 通過 303 檔。第一輪完整測試有 390 項通過，原先要求丟棄 Cow 和 Pair 生命週期的測試失敗。更新預期後，該測試與新加入的外部 Entry 測試皆通過。

### 群組匯入中逐個切換帶生命週期和型別引數的別名

上一階段更新 Cow 和 Pair 的預期後，完整重跑 391 項通過。接著用 rustc_data_structures::fx 的三個 Entry 別名測試跨 crate 引用。若定義先翻譯，現在會核對輸出的公開別名宣告，再按原本的順序傳入生命週期和型別引數，少傳 K 或 V 時拒絕翻譯。若使用端先翻譯，原本共用的整檔不透明宣告會使三個別名都無法與後續輸出互換。現在透過共用型別命名空間分別追蹤各成員，增量加入部分定義時，尚未輸出的其餘成員仍使用自己的暫時宣告。

以 rustc_middle 為使用端的三個測試別名，定義先翻譯相似度 62.23%，使用端先翻譯為 63.48%。兩種順序的 strict 檢查分別通過 258 和 259 檔，確認三種別名與原始定義可互相對應。ARM64 Bun、ARM64 Native AOT 和 QEMU x64 Bun 載入測試一致，兩種順序的 ARM64 Native AOT causes 都是 0。兩架構整樹重建結果與前一階段相同。

完整測試 392 項通過，0 項失敗。Bun check --strict 通過 303 檔。另確認 ARM64、x64 的 crate::registry::Registry 和 crate::Registry 都能解析到 rustc_thread_pool/src/registry.rs，但接續的 current_num_threads 關聯函式路徑仍未支援。

### 區分關聯函式路徑和 use 匯入

rustc_thread_pool/src/lib.rs 的 crate::registry::Registry::current_num_threads() 先前只能解析到結構。模組索引現在分開記錄同一模組中 impl Type 的無參數關聯函式，依原本的模組和可見性判斷能否呼叫。直接路徑和 crate::Registry 轉匯出都能找到 registry.rs 裡的 pub(super) fn current_num_threads。測試也驗證跨 crate 不能讀取 pub(super)，use 不能直接匯入這種函式，帶 self 的方法、停用的 cfg 分支和 trait impl 不會誤入索引。

執行期呼叫需確認翻譯後的結構有匯出 class，且對應方法為公開靜態方法。以 rustc_attr_ir 的 RustcAutodiff 片段實測，定義端相似度 62.38%。使用端以兩個測試函式分別呼叫 source 和 error，兩者都用具名匯入時為 61.54%，都用完整路徑時為 60.94%。混用兩種路徑產生額外命名空間匯入，只有 54.95%，改為共用具名匯入也只有 54.87%，兩個混用版本均未採用。

兩個達標版本在 ARM64 和 x64 的 strict 檢查各通過 260 檔。ARM64 Bun、ARM64 Native AOT 和 QEMU x64 Bun 都得到 true、false，兩個版本的 ARM64 Native AOT 均為 proven 2、causes 0。整樹重建各完成 42 檔，已輸出內容完全相同。唯一改變的錯誤是執行緒池入口已找到關聯函式，但 registry.rs 本身仍無法翻譯，尚未執行這個函式。泛型 impl、其他模組新增的 impl、帶引數的函式和完整的方法解析仍待處理。

完整測試 393 項通過，0 項失敗。Bun check --strict 通過 303 檔。五組匯入稽核與前版報告完全一致。

### 帶參數和泛型的關聯函式

模組索引現在可以處理同一模組內的一般 impl，以及型別、生命週期和 const 引數逐一對應的泛型 impl。解析函式參數時會略過巢狀泛型、tuple 和函式簽名內的逗號。含 self 的方法、trait impl、針對特定型別的實作不會當成通用的靜態函式。呼叫時檢查 Rust 宣告、生成的 class 靜態方法和呼叫端三者的引數數量。轉匯出會核對每一層的執行期來源，避免把 class 當成 type 匯入。

ARM64 和 x64 均能解析 WithTokens::new、Sccs::new_with_annotation、WorkerLocal::new，包含經 sync 轉匯出的 WorkerLocal。另用測試用的泛型 TS class 驗證重新命名和跨 crate 呼叫。這些測試尚未翻譯三個泛型函式的 Rust 本體。帶 where 子句的 impl、泛型約束求解、顯式 turbofish 呼叫和跨模組新增的實作仍待處理。

用整份 rustc_ast/src/expand/typetree.rs 翻譯出 TypeTree 和 Type，定義檔相似度 60.20%。在 rustc_middle 以三個測試函式呼叫 TypeTree::int(size)、Type::from_ty(offset, other) 和 TypeTree::all_ints()，相似度 61.99%。兩架構各通過 256 檔 strict 檢查。ARM64 Bun、ARM64 Native AOT 與 QEMU x64 Bun 都輸出 2 7 -1。ARM64 AOT 的 calls 為 proven 9、unknown 1、guarded 0，causes 為 0。

五組匯入稽核報告與前版相同。整樹重建兩架構都完成 42 檔，輸出內容未變。各有 17 檔的首個診斷改為依賴未翻譯，其中 11 檔指向 rustc_target/src/spec/mod.rs。TargetOptions::link_args 可由 spec 的子模組呼叫，從 crate 根模組呼叫會被拒絕。

完整測試 394 項通過，0 項失敗。補上跨模組可見性斷言後，兩個相關測試的 65 項斷言皆通過。Bun check --strict 通過 304 檔。

### 帶 where 的關聯函式與分散在不同模組的 impl

原本只會在結構或列舉的定義模組找關聯函式，因此查得到 Span::new，卻漏掉 Span::with_root_ctxt。現在按需建立 compiler 內各 crate 的函式名稱索引，在每個 impl 所在的模組解析接收型別路徑並比對原始型別。別名、重新匯出和同名的其他結構不會混在一起。可見性以 impl 所在的模組為準，use 仍然不能直接匯入關聯函式。

解析器辨認型別後面的 where 子句，也能略過巢狀泛型、函式型別和 for<'a> 約束。兩架構都能從 rustc_ast 找到 rustc_span/src/lib.rs 中的 Span::with_root_ctxt 和 span_encoding.rs 中的 Span::new，亦能查到 RangeSet::new 及 TaggedRef::new。這一步沒有求解 where 約束，也未實作把多個 Rust 檔案的 impl 本體合併成同一個 TS class。外部套件的關聯函式仍只搜尋型別的原始模組。

跨模組測試用預先提供的 TS class，經轉匯出和改名後翻譯兩個呼叫函式，含巢狀呼叫，相似度 68.61%。兩架構各通過 253 檔 strict 檢查。另以實際翻譯的 TypeTree 驗證，定義端與使用端分別為 60.20% 和 61.99%，各通過 256 檔 strict 檢查。兩組在 ARM64 Bun、ARM64 Native AOT 和 QEMU x64 Bun 的結果一致，ARM64 AOT causes 均為 0。

五組匯入稽核報告與前版相同。ARM64 和 x64 整樹重建各完成 42 檔，已輸出的內容沒有變化。唯一的診斷差異是 rustc_parse/src/parser/tokenstream/tests.rs 已能辨認 Span::with_root_ctxt，接著需要尚未翻譯的 rustc_span/src/lib.rs。

完整測試 395 項通過，0 項失敗。新增巢狀呼叫斷言後，兩個相關測試的 53 項斷言全數通過。Bun check --strict 通過 304 檔。

### 跨檔案的結構建構函式

已解決單一實作檔的情況。先前即使能查到另一個模組中的 `impl`，單獨的 TS interface 在執行時仍沒有可呼叫的值。直接匯入或轉匯出同名物件會觸發 TS2440 或 TS2484。現在實作檔匯出普通函式，結構檔用 `export * as ArgAttributeFlags from "./ops";` 提供同名的模組命名空間。呼叫端可保留 `ArgAttributeFlags.new(...)`，不必手寫 TS class。

從 `rustc_public/src/abi.rs` 擷取 ArgAttributeFlags 結構，搭配測試用的建構函式和跨 crate 呼叫端。三個 Rust 檔案都由翻譯器產生 TS，相似度依序為 62.80%、85.23%、80.05%。另一版將兩個 mod 宣告單獨放在入口檔，該檔只有 35.71%，未通過 60% 門檻，未採用。如何保留這類短入口檔仍待處理。

ARM64 與 x64 的範例各通過 253 檔 strict 檢查。ARM64 Bun、ARM64 Native AOT 和 QEMU x64 Bun 都輸出 `false true true false`。ARM64 AOT 的兩處呼叫均為 proven，causes 為 0。回歸測試涵蓋漏欄位、重複欄位、參數與欄位型別不符、引數不足及實作檔過期。

目前只處理直接建構公開整數或布林欄位的非泛型結構。多個實作檔的合併、接收 self 的方法與一般函式本體仍待處理。五組匯入稽核合計涵蓋 2,277 檔，報告與前版一致。ARM64 與 x64 整樹重建各完成 42 檔，輸出與診斷均與前版相同。

完整測試 396 項通過，0 項失敗。調整無關模組的診斷後另重跑跨檔測試，27 項斷言全數通過。Bun check --strict 通過 305 檔。

### 合併同一個結構的多個 impl

已支援同檔多個 impl，以及同一 crate 中多個單獨的建構函式模組。每個模組依自己的 use 找到原始結構。依路徑排序的第一個實作檔負責具名轉匯出，結構檔只需要一個命名空間。翻譯器會檢查各實作檔的內容和相依關係，拒絕重複定義及過期的轉匯出來源。

用 ArgAttributeFlags 搭配測試用的建構函式與跨 crate 呼叫端驗證兩種排列。第一組由 api.ts 轉匯出 from_flags，結構、api、ops 和呼叫端的相似度分別為 62.80%、70.00%、83.33%、80.05%。第二組由 ops.ts 保留兩個 impl 的函式並從 setup.ts 轉匯出 new，結構、ops、setup 和呼叫端分別為 62.80%、82.67%、77.23%、80.05%。兩組在兩種架構各通過 254 檔 strict 檢查。ARM64 Bun、ARM64 Native AOT、QEMU x64 Bun 執行結果相同，兩組 ARM64 AOT 都是 2 個 proven，causes 為 0。

rustc_span 的 Span 在 lib.rs、span_encoding.rs 和 hygiene.rs 都有 impl。這些檔案還有其他項目和接收 self 的方法，尚無法用以上方式完整翻譯。

完整測試 397 項通過，0 項失敗。Bun check --strict 通過 305 檔。五組匯入稽核與前版一致，ARM64 和 x64 整樹重建各完成 42 檔，輸出與診斷不變。

### 查詢帶有 self 的方法路徑

已解決一般 inherent impl 的方法查詢。Rust 能把 `Span::to` 當作函式傳給 `reduce`。現在索引辨認 self、mut self、帶生命週期的借用、可變借用和明確指定型別的接收者。查詢方法時會檢查可見性，use 和靜態建構函式翻譯仍排除接收者方法。

在 ARM64 和 x64 驗證 rustc_ast 與 rustc_resolve 的 Span::to、rustc_hir_typeck 的 Span::lo_hi、rustc_trait_selection 的 Span::from_expansion。四處原先只能查到 Span，現在都能找到實作檔。五個相關測試共 132 項斷言通過，Bun check --strict 通過 305 檔。整樹輸出與診斷在兩種架構均不變。此階段只改名稱解析，沒有新增方法本體的 TS 產生規則。

五組匯入稽核報告與上一版一致。

### 經過泛型 type 別名查詢方法

已支援別名右側為具名型別路徑的情況。查詢方法時從每層別名定義所在的模組解析下一層，保留原本的可見性檢查，遇到循環或由泛型參數決定的路徑就停止。單獨查詢別名仍回傳別名本身。這項功能不會將方法加入 use 的候選項，也不會替特化 impl 選擇泛型實參。

抽查 compiler 中傳入 map、filter、and_then、reduce、is_some_and、flat_map、filter_map、any、all 的雙段大寫型別路徑。以未指定外部依賴的預設 moduleIndex，先前 ARM64 可定位 197／388 處，修改後 ARM64 和 x64 均可定位 261／388 處。Unnormalized 的 85 處全部能定位，其中 skip_norm_wip 有 82 處。這是原始碼抽查，未依 cfg 排除測試檔或分支，與五組 use 稽核分開計算。

其餘 127 處中，101 處未找到第一段名稱，包含 Self、泛型參數和標準前置匯入。6 處所在檔案未納入預設模組樹。20 處已找到型別或 trait，但仍缺方法，包含巨集產生的索引建構函式與 trait 方法。

六個相關測試共 152 項斷言通過，Bun check --strict 通過 305 檔。

加入別名追蹤前的完整測試 397 項通過。加入後重跑 modules.test.ts 中使用 resolvePath 的 64 項測試，1,220 項斷言通過。五組匯入稽核報告與前版一致，兩種架構的整樹重建均完成 42 檔，輸出和診斷沒有變化。

### 延後展開的巨集與 impl 快取

已修正先查 Ty::kind 再查 Local::from_usize 時遺漏後者的問題。第一次查詢會建立 crate 的方法索引，後續 newtype_index 展開可能再加入新的方法名稱。現在只要模組新增方法名稱就讓該 crate 的索引失效。已存在的同名方法繼續透過模組的即時資料查找。

ARM64 和 x64 均驗證兩種查詢順序，共 22 項斷言。Bun check --strict 通過 305 檔。預設 ARM64 回呼抽查從 261 增至 266／388。Idx trait 提供的 new 仍需另外解析。

### trait 方法宣告和 edition 前置匯入

已支援透過 trait 查詢必要方法及有預設實作的方法。跳過方法本體內的區域函式、關聯常數和型別。rustc_const_eval 的 eval_context.rs 和 stack.rs 兩處 Provenance::get_alloc_id 現在能找到 rustc_middle/src/mir/interpret/pointer.rs 的 trait 宣告。

提供標準庫原始碼時，resolvePath 對一般未限定路徑使用所在 edition 的前置匯入，保留本地遮蔽與 no_std、no_implicit_prelude 行為。use 解析仍獨立處理。這項改動只定位定義，尚未產生方法的 TS 本體。

兩架構的回呼抽查結果一致。未提供標準庫時定位 268／388 處。提供 ../rust/library 時由本輪開始前 ARM64 的 245／388 增至兩架構各 320／388。兩種設定不能直接比較，未提供原始碼時部分外部路徑只有名稱，提供後則會檢查實際定義。新增兩個測試共 38 項斷言，Bun check --strict 通過 305 檔。

五組匯入稽核和前版完全一致。兩種架構的整樹重建各完成 42 檔，輸出和診斷均無變化。

### 從型別查找作用域內的 trait 實作

已支援具體的 `impl Trait for Type`。解析器比對實作檔的接收型別和 trait 定義，並在呼叫端查找相同的 trait。型別本身的方法優先。兩個可見的 trait 同時提供同名方法時回報歧義。測試涵蓋改名、匿名匯入、轉匯出後再萬用匯入、遮蔽、缺少 trait 和同名不同來源。

rustc_middle/src/mir/mod.rs 兩次使用 Local::new，rustc_mir_transform/src/simplify.rs 使用 BasicBlock::new，三處都能找到巨集產生的 Idx 實作。prettify.rs 只匯入 mir::*，沒有帶入該模組私有的 Idx，查詢 Local::new 仍會失敗。這些檢查不會讓 use 直接接受方法名稱。

此階段只定位型別所在 crate 內的具體實作。泛型、附帶條件的實作、未覆寫的預設方法和必須依據區域型別資訊選擇的方法仍待處理。

加入具體 trait 實作查詢前的完整測試 401 項通過。加入後重跑 68 項 resolvePath 測試，共 1,295 項斷言通過。Bun check --strict 通過 305 檔。五組匯入稽核均與前版一致。ARM64 和 x64 整樹重建各完成 42 檔，輸出與診斷不變。兩種架構各能定位 271／388 處回呼，提供標準庫時各為 323／388。後者剩餘 65 處中有 16 處使用 Self，6 處屬於預設模組樹外的測試檔。

### 依原始碼位置解析 Self

新增 resolvePathAt(file, offset)，以 JS 字串索引定位路徑。先透過 Rust 詞法分析與 cfg 篩選確認該位置有效，再依所在的行內模組和 impl 或 trait 建立接收型別。閉包保留外層 Self，巢狀函式不繼承。原本的 resolvePath 不猜測接收型別。

16 處 Self 回呼中能定位 14 處，包含 Tree::Byte 變體、Dfa::from_tree、Ty 的方法，以及 Step for Size 中的 Self::from_bytes。剩餘兩處位於 rustc_index_macros/src/newtype.rs 的 quote! 樣板，展開前無法決定 #name 代表的型別。

對同一批 388 處回呼全部改用帶位置查詢，並提供 ../rust/library。舊查詢可定位 323 處。帶位置查詢額外定位 14 處 Self，同時排除先前只依檔案名稱查到的 5 處，包含 macro_rules 樣板中的兩處 AstFragment、Windows 分支一處和 cfg(test) 分支兩處。因此本次能定位 332 處。一般巨集引數中的名稱依呼叫端查詢，未執行巨集展開。

兩個相關測試共 52 項斷言通過，ARM64 與 x64 抽查結果一致。Bun check --strict 通過 306 檔。

### 泛型參數的 trait 方法查詢

resolvePathAt 現在會查找函式、impl、trait 標頭中的直接約束與 where 子句。泛型參數遮蔽模組裡的同名型別。不同 trait 都提供該方法時回報歧義。方法定位到 trait 的宣告，後續若要挑選特定實作，仍需知道實際型別。

兩個測試共 38 項斷言，涵蓋遮蔽、同名方法衝突、內層函式和跨 crate 的 Idx。六處 I、R、S、T 的 new 均能找到 rustc_index/src/idx.rs。傳入標準庫後 B::into 可找到 core 的 Into 宣告，再提供快取與 ../rust/Cargo.lock，V::from_index 也能找到 ena 0.14.4 的 UnifyKey。未提供 ena 原始碼時保持未解析。

ARM64 和 x64 的 388 處回呼抽查結果完全一致。提供標準庫能定位 339 處，加上鎖定版本的依賴後可定位 340 處。Bun check --strict 通過 306 檔。

### 在原始碼位置查詢區塊匯入

已讓 resolvePathAt 依詞法作用域收集函式內的 use，交由既有的區塊名稱解析器處理。支援稍後宣告的匯入、群組、改名、萬用匯入、內層遮蔽和匿名 trait 匯入。方法內的 use 可讓 trait 生效，但不會改變 impl 標頭中 Self 所代表的型別。

驗證 rustc_mir_build 的 Reason::ConstantParameter、rustc_codegen_llvm 的 Dk::InlineAsm 和 rustc_ast 的 AssocOp::*。使用標準庫和鎖定版本依賴時，新找到 rustc_lint/src/non_ascii_idents.rs 的 GeneralSecurityProfile::identifier_allowed，對應 unicode-security 0.1.3 的 trait 宣告。兩個架構的回呼定位結果均從 340／388 增至 341／388。

此階段重跑 78 項路徑與區塊測試，1,428 項斷言全部通過。新增的 compiler 實例另通過 18 項斷言。Bun check --strict 通過 306 檔。

區塊查詢改動前的完整測試共 406 項通過，0 項失敗。五組匯入稽核報告與前版完全一致，兩個架構的整樹重建各完成 42 檔，輸出及診斷沒有變化。

### 帶泛型參數的 trait 方法來源

已支援從具名接收型別及作用域中的 trait 查找方法宣告。泛型實作可能有多個輸入型別，例如 PathBuf 的 From 有多個版本。查詢結果用 traitDeclaration 標明 trait 名稱，file 指向宣告。對於 String::clone 這類可核對的單一具體實作，file 仍指向實作。不同 trait 提供同名方法時維持歧義診斷，針對 Only<u8> 的特化實作不會推廣到任意 Only<T>。

提供標準庫與鎖定依賴後，回呼抽查新增 13 處，包括 PathBuf::from、Place::from、String::from、String::clone 及 PoloniusRegionVid::from。定位宣告不代表已完成型別推導或能執行這些方法。兩項相關測試共 24 項斷言通過，Bun check --strict 通過 306 檔。

ARM64 和 x64 抽查結果相同，均定位 354／388 處。

### 從匯入的 trait 找到外部型別的實作

已支援型別、trait 和呼叫端分屬不同 crate。沿著呼叫端的匯入和萬用轉匯出找出提供指定方法的 trait，只檢索型別及可見 trait 所在的來源 crate。測試涵蓋 as _、轉匯出後改名、遮蔽和缺少匯入。

曾將所有匯入當成路徑前綴查詢，使 rand::rng 指向私有模組而遮蔽同名公開函式，連帶影響不相關的 String::clone。修正後以一般 use 規則查找末段，並加入同名模組與函式的回歸案例。

提供標準庫及鎖定依賴後，新增 rustc_mir_build 的 BasicBlock::unit，原先定位的 354 處全部保留。ARM64 和 x64 均定位 355／388 處。兩項測試共 15 項斷言通過，Bun check --strict 通過 306 檔。

### 巨集展開的型別別名、impl 和獨立生命週期

已讓模組內即時與延後展開的 impl 共用同一個索引流程。型別別名也保留展開後的目標路徑。以 rustc_apfloat 為例，Half、Single、Double、Quad 的 from_bits 現在都能透過 IeeeFloat 和 Float 找到 trait 宣告。原有的接收者檢查要求 impl 所有泛型參數都出現在型別上，漏掉 VirtualIndex 在方法使用的生命週期。現在只允許生命週期不出現在接收型別上，保留型別參數檢查。

使用標準庫及鎖定依賴時，兩個架構均從 355 增至 369／388 處，原本能定位的路徑均保留。新增項目包括 8 處浮點數 from_bits、UndoLog::from、VirtualIndex::from_index、RelocModel::desc、TlsModel::desc、Features::cfg_version 和 NonZeroU32::new。兩項測試共 36 項斷言通過。Bun check --strict 通過 306 檔。

### 區塊內 enum、泛型標頭和條件變體

區塊匯入稽核與 resolvePathAt 共用區域 enum 的變體解析。用區塊對應的 WeakMap 保存定義身分，讓不同查詢和兄弟區塊的同名 enum 各自獨立。查詢可使用完整路徑、別名或萬用匯入。rustc_ast_pretty/src/pprust/state.rs 中的 AsmArg::Operand 現在只會在宣告它的函式內被找到。

測試發現泛型 enum 上的 cfg 變體未被篩選，導致 ARM64 也能找到 x64 的變體。現在會跳過泛型參數、const 預設值中的大括號和 where 子句再定位列舉內容。對兩種架構驗證完整路徑與萬用匯入，兩項新增測試共 36 項斷言通過。

提供標準庫和鎖定的依賴時，兩個架構都定位到 370／388 處回呼。再提供兩個後端的鎖檔、--compiler-targets 及 --test-entry=rustc_codegen_gcc/build_system/src/main.rs 後，另有 8 處測試路徑生效，完整抽查在兩架構都定位到 378／388 處。其餘 10 處包括 4 處巨集樣板、1 處 Windows 分支、Result::transpose、Region::to_string、Vec::into 和兩處 Cow::from。

區域 enum 改動前完整測試 412 項通過，改動後重跑路徑、enum、cfg 及區塊相關測試 155 項，共 3,143 項斷言通過。Bun check --strict 通過 306 檔。兩輪的五組匯入稽核報告均與前版一致，兩個架構的整樹重建各完成 42 檔，輸出與診斷不變。

### 可重跑的回呼抽查

將回呼抽查整理為 tests/callback-audit.ts。工具直接分析每個檔案的 Rust token，依來源位置呼叫 resolvePathAt，並在 JSON 中標記只有 trait 宣告的結果。README.md 記錄兩個架構的驗證指令。依該設定重跑後，兩份報告的 388 筆 records 完全相同，378 筆能定位，其中 68 筆為 trait 宣告，10 筆未定位。Bun check --strict 通過 307 檔。

### 泛型 trait 實作與預設匯入

查詢 `Type::method` 時，先前只比對具名型別的實作，會漏掉 `impl<T> Trait<T> for T` 這類通用實作。現在也追蹤單一具名 trait 約束及 `U: Bound<T>` 的反向轉換關係。後者要求來源中存在 `impl<T> Bound<T> for T`，只能據此定位 trait 宣告。尚未推導實際轉換的目的型別，也未驗證完整的 where 條件。

初版直接遍歷標準庫預設匯入，會碰到為了只匯出巨集而刻意設為私有的同名模組，ARM64 回呼定位降至 349／388。改由型別命名空間篩選候選，再依呼叫端的實際綁定檢查可見性。測試涵蓋區塊內匿名匯入、遮蔽、同名衝突、跨模組實作、缺少約束以及特定型別參數的實作。

兩架構各定位 382／388 處（98.45%），其中 72 處只定位到 trait 宣告。與前版逐筆比較，只新增兩處 `Cow::from`、一處 `Vec::into` 和一處 `Region::to_string`。剩餘 6 處為四處巨集樣板、Windows 分支的 `String::from_utf16_lossy` 以及需要知道內層型別的 `Result::transpose`。五組匯入稽核合計覆蓋 2,277 檔，失敗數為零。兩架構各輸出 42 檔，TS 及 2,235 筆診斷與前版相同。這次只更動名稱解析，未重跑 Native AOT。

完整測試 415 項通過，Bun check --strict 通過 307 檔。

### 帶明確泛型參數的路徑

`resolvePathAt` 原先把每個 `::` 後的 token 都當成名稱，遇到 `Encodable::<E>::encode` 便中止。現在依括號層次越過泛型參數，保留前面的模組路徑和後續方法或 variant。這一步只定位名稱，仍排除僅適用於特定型別的 impl。測試包含函式指標、巢狀泛型、生命週期、const 區塊、方法本身的泛型和錯誤的重複參數。

兩架構各定位 177／203 處，其中 52 處為 trait 宣告。23 處 Encodable::<E>::encode 都能定位。路徑相關測試 9 項、116 項斷言通過，Bun check --strict 通過 307 檔。

### impl 定義處的預設匯入與 default fn

`rustc_serialize` 在 impl 標頭直接寫 `Vec<T>` 和 `Option<T>`。查詢端與實作端可能使用不同的名稱或 edition，因此實作端需要獨立查詢自己的預設匯入，並尊重區域遮蔽及 `no_implicit_prelude`。這一步補上 `Option::<LocalDefId>::decode`。其餘三處 `Vec` 的解碼還需要辨認 `default fn`。索引逐個方法記錄能否被更特定的實作覆寫，遇到這類方法只回報 trait 宣告，避免誤選方法本體。

兩架構的泛型路徑各定位 181／203 處，逐筆一致，其中 56 處為 trait 宣告。原本回呼抽查維持 382／388，兩份 JSON 均與前版完全相同。相關測試 25 項通過，補充同一 impl 內混合方法測試後單獨重跑該項，8 項斷言通過。Bun check --strict 通過 307 檔。兩階段均未更動 TS 輸出邏輯，未重跑 Native AOT。

### 巢狀泛型與切片的固有方法

查詢保留方法前一段的泛型參數，與 impl 的接收型別逐層比對。具名型別分別在定義端和呼叫端解析，必須指向同一個 struct 或 enum。切片與固定長度陣列分開處理。無實參、不同的同名型別、別名可能重排參數或需要證明重複參數相等時，都不會直接選用該實作。這項查詢仍無法從上下文推導 `Result::transpose` 的接收型別。

ARM64 和 x64 都能找到兩處 `Pointer::<Option<…>>::without_provenance` 和一處 `Box::<[u8]>::try_new_zeroed_slice`，共定位 184／203 處。原有 388 筆回呼結果逐筆不變。兩架構整樹重建各輸出 42 檔，所有輸出和 2,235 筆診斷與前版一致。Bun check --strict 通過 307 檔，沒有重新執行 Native AOT。

### 關聯常數

原先只對方法建立索引，漏掉了 `HasBottom` 的 `BOTTOM`。索引現在區分 `const` 與 `fn`，依型別固有項目、可見 trait 的順序查詢，泛型實作仍只標示 trait 宣告。函式轉譯流程不會把常數當作零參數函式。

兩架構的泛型抽查都定位到 186／203 處，其中 58 處為 trait 宣告。新增兩處 `FlatSet::<Scalar>::BOTTOM`。原有 388 筆回呼的結果不變。相關測試 36 項、616 項斷言通過，Bun check --strict 通過 307 檔。兩架構的整樹輸出和診斷與前版完全一致，未重跑 Native AOT。

### impl 標頭的關聯型別等式

`impl<D: Delegate<Cx = X>, X: Cx> SearchGraph<D>` 的接收型別未直接寫出 `X`。舊索引把這種標頭視為缺少約束。現在會從接收型別中出現的參數出發，沿著標頭和 where 子句中的直接關聯型別等式追蹤其他參數。只有普通泛型引數、反向等式、無起點循環或仍有參數未受約束時都會略過。這項檢查只用於索引 impl 宣告，不會求解任意 trait 條件或推導具體關聯型別。

兩個架構都新增 `SearchGraph::<D>::new` 和經由別名查詢的 `SearchGraph::<D>::evaluate_root_goal_for_proof_tree`。泛型路徑定位達到 188／203，兩份記錄逐筆相同。尚有 15 處未定位，包含巨集樣板和外部依賴中的路徑。

巢狀泛型階段的完整測試 418 項通過。加入關聯常數和等式後重跑相關測試 37 項、624 項斷言通過，Bun check --strict 通過 307 檔。兩架構的一般回呼報告、整樹 TS 輸出和診斷與前版相同，未重跑 Native AOT。

### trait 提供的預設項目

外部套件 `object` 的 ELF 檔頭型別和 `FileHeader` 在不同模組。32 位元及 64 位元的 impl 都沿用 trait 提供的 `parse`，所以只索引 impl 明寫的方法會漏查。現在會核對作用域內的 trait、接收型別與相符的具名 impl。只有 trait 已提供方法本體或常數初始值時，才能從省略該項目的 impl 回查宣告。明確覆寫仍優先，缺少必要方法時不會推測實作。

兩架構都定位 190／203 處泛型路徑，其中 60 處為 trait 宣告，原有回呼的 JSON 逐位元組不變。38 項相關測試、634 項斷言及 307 檔嚴格型別檢查通過。這一步不涉及 TS 產生，未重跑 Native AOT。

### 明確指定的 prelude

標準庫的 `#[prelude_import]` 與萬用匯入之間還有 `#[allow(unused)]`。過去這會讓該匯入變成普通 glob，子模組查詢 `BuildHasherDefault` 的 impl 時便找不到 `Default`。現在按照 rustc_resolve/src/build_reduced_graph.rs 的做法，獨立記錄 prelude 模組，在一般名稱查詢時才用它補足缺少的名稱。測試涵蓋子模組、同名宣告、明確匯入、私有項目及停用預設匯入。

兩架構各定位 191／203 處泛型路徑，含 61 處 trait 宣告。一般回呼報告與前版相同。五組匯入稽核合計涵蓋 2,277 檔且零失敗，報告、整樹輸出及診斷均未改變。307 檔嚴格型別檢查通過，未重跑 Native AOT。

### 省略的型別引數與停用的選用依賴

`HashTable<T, A = Global>` 將 `with_capacity` 放在 `impl<T> HashTable<T, Global>`。若呼叫端只寫出第一個引數，現在會在宣告模組解析尾端的具名預設型別，與實作端比對定義。呼叫端若有提供引數，則依其作用域查詢。同名但定義不同的型別、無法證明相等的重複參數，或完全省略接收型別引數的路徑，均不套用這項補全。

`hashbrown` 另有一個未啟用的選用依賴名為 `alloc`，使 `extern crate alloc as stdalloc` 被錯誤攔截。現在明確的 extern 可查詢已提供的 sysroot。啟用的依賴仍優先，且別名不會自動引入原名。兩架構的泛型路徑都定位 192／203 處，新增一處 `HashTable::<SerializedDepNodeIndex>::with_capacity`。一般回呼、整樹 TS 與診斷不變。49 項相關測試與 307 檔嚴格型別檢查通過，擴充限定路徑後另跑 3 項測試，26 項斷言通過。

完整測試發現一條舊斷言仍預期無法定位 trait 關聯常數。現在分別驗證普通路徑能取得 const 宣告，直接用 use 匯入該常數仍失敗。兩項相關測試、36 項斷言通過，五組匯入稽核報告不變。

### 結構的內建 derive 與方法來源

宣告掃描保留結構上啟用的 derive 路徑，包括行內模組、重新命名和限定路徑。只有巨集命名空間解析到 core 內建巨集、且它與作用域可見的 trait 是同一宣告模組中的同名項目，才回報該 trait 的宣告。這不會執行自訂 derive，也不會證明所有欄位符合 trait 約束。自訂同名巨集及停用預設匯入都會阻止錯誤的推斷。

兩架構都新增 `LifetimeSyntaxCategories::<Vec<_>>::default`，泛型定位達到 193／203，其中 62 處是 trait 宣告。

### 區塊型別與 union 的固有方法

`Foo::<dyn Send>::new` 出現在同區塊的 struct 和 impl 前。查詢現在先收集該區塊內的型別和固有方法，依區塊作用域解析。查詢 `Self` 會保留 impl 宣告處的綁定，方法內的同名匯入不能改變它。區塊內的特定泛型實作及跨區塊 impl 尚未涵蓋。模組中宣告的 union 也能查詢固有方法，因而能定位 `MaybeUninit::<&Struct>::uninit`。

逐筆核對後，未定位的八處泛型路徑有五處在 macro_rules! 的展開樣板內，分屬 attribute_parsers、check、into_diag_arg_for_number 和 top_level_options。另三處在 rustc_macros 與 rustc_type_ir_macros 的 quote! 內。這些來源位置仍計入分母，必須有實際展開上下文才能判定呼叫端的名稱。

內建 derive 階段重跑完整測試，425 項、18,642 項斷言全數通過。區塊型別改動後另跑相關測試 75 項、1,038 項斷言通過，Bun check --strict 通過 307 檔。兩架構逐筆比對一致，泛型定位 195／203，含 62 處 trait 宣告。一般回呼維持 382／388。五組匯入稽核合計涵蓋 2,277 檔，零失敗。兩架構整樹各輸出 42 檔，輸出和 2,235 筆診斷與改動前相同。本輪未重跑 Native AOT。

### 依 macro_rules! 的實際呼叫位置查詢

同一個樣板可能因使用不同匯入而指向不同定義。新增 `resolveMacroPathsAt`，標記樣板中的路徑，透過既有規則比對及展開器保留選中分支和重複位置，再放回各自的呼叫區塊查詢。巨集定義前的呼叫、同名巨集遮蔽、停用的 cfg 分支和其他巨集內尚未展開的輸入都不列入。測試發現原先 cfg 掃描只處理模組層的巨集呼叫，現在這項查詢會額外篩選區塊內的呼叫。不同位置的名稱衝突分別記錄。

兩架構的 `--expansions` 報告逐筆一致。泛型樣板的 214 處展開都能定位，包括 attribute_parsers 的 195 處、check 的 6 處、into_diag_arg_for_number 的 12 處及 top_level_options 的 1 處。一般回呼另有 ast_fragments 的 2 處，皆能找到對應 enum variant。直接來源位置的結果維持 195／203 和 382／388，沒有把展開次數加進原始分母。

目前只追蹤同檔案直接呼叫的宣告式巨集，並沿用既有的片段比對能力。其餘五處 quote! 樣板、Windows 分支及需要型別推導的 Result::transpose 尚未定位。這次僅新增查詢與抽查，沒有更動 TS 產生流程，未重跑 Native AOT。

相關測試 32 項、335 項斷言通過，Bun check --strict 通過 308 檔。

### 指定匯入目標的作業系統

新增 `--target-os=windows|linux`，由翻譯、匯入稽核和回呼查詢共用。Windows MSVC 依目標設定 C 型別寬度、原子操作、目標架構及條件依賴。兩架構都能在 Windows 分支定位 `String::from_utf16_lossy`，一般回呼從 Linux 的 382／388 變成 Windows 的 383／388。這項檢查只在 Bun 模擬目標條件，沒有在 Windows 原生執行。目標相關兩項測試與 308 檔嚴格型別檢查通過。

初次 Windows 稽核遇到 48 筆需補外部套件的路徑，以及 3 筆 GCC 後端工具或測試直接匯入 Unix API 的路徑。補入鎖定的 windows 套件後發現其中 45 筆需修正 include! 的模組搜尋目錄。

### include! 的子模組搜尋目錄

`windows` 的 lib.rs 用 `include!("Windows/mod.rs")` 引入 `pub mod Win32;`。先前展平 token 後失去來源目錄，會錯查 src/Win32。現在只為被引入的 mod 記錄來源檔，按照 rustc_builtin_macros/src/source_util.rs 的目錄規則定位。邏輯模組不變，巢狀 include!、行內模組、#[path] 與引入結束後的外層模組分別驗證。三項測試、14 項斷言通過。

使用上游鎖檔校驗的 windows、windows-core、windows-strings 等套件重跑 Windows ARM64 稽核，45 筆 Win32 模組搜尋錯誤已消失，仍有一筆因不同架構的同名 union 被同時讀入而失敗。

### Windows 同名 union 的架構選擇（已解決）

`windows 0.61.3` 依架構宣告不同的 `CONTEXT_0`。先前 cfg 過濾漏掉 union，造成同名衝突。現在對 union 宣告及其具名欄位套用 cfg。32 項相關測試通過，Linux 五組設定合併的稽核 JSON 與修正前逐位元組相同。

Windows MSVC ARM64、x64 各自的 rustc_driver 依賴圖都涵蓋 1,881 檔，匯入零錯誤。擴大到 compiler-targets 後，每種架構的 48 筆 windows 匯入（24 條不同路徑）全部定位。仍有 3 筆未解析，來自 rustc_codegen_gcc/build_system/src/build.rs 第 4 行的 Unix symlink（一般與測試各一筆）及 tests/lang_tests.rs 第 4 行的 Unix CommandExt。保留診斷。Windows 回呼來源另計，兩種架構各定位 383/388。

### 跨檔案查詢 quote! 樣板中的 Self

已支援在呼叫端解讀模組層級的程序巨集展開。查詢會比對原始展開結果，條件未啟用時不建立記錄。`impl ::std::iter::Step for T` 這類絕對路徑現在也能取得接收型別。Windows、Linux 各以 ARM64 和 x64 重跑，原始回呼記錄逐筆不變。兩處 from_usize 各有 90 筆命中，加上原有兩筆 macro_rules!，已收集的 182 筆全部定位。對照原始碼另發現函式內宣告的 BasicBlockRank 尚未收集。相關 18 項測試、367 項斷言與 308 檔嚴格檢查通過。

### 區塊中的程序巨集與 trait 實作

函式區塊裡的宣告巨集原本只查 macro_rules!，漏掉 rustc_mir_dataflow 的 BasicBlockRank。現在會將支援的程序巨集展開放回當地作用域，依 impl 所在區塊解析 trait 名稱，再檢查呼叫位置能否使用該 trait。BasicBlockRank::ZERO、透過 Idx 提供的 BasicBlockRank::new 都可定位。另以同名區塊型別、trait 別名與匿名匯入測試隔離。

Linux、Windows 的 ARM64 與 x64 各有 186／186 筆回呼展開可定位。兩處 quote! 樣板各 92 筆，涵蓋原始碼中 47 個帶有 orderable 屬性的型別，一般與單元測試目標分開計數。另有兩處 macro_rules! 展開。直接查詢仍為 Linux 382／388、Windows 383／388。Linux 五組設定的匯入稽核 JSON 保持相同，相關測試 25 項、297 項斷言與 308 檔嚴格型別檢查通過。本階段只修改解析與查詢，未新增 TS 輸出或重跑 Native AOT。

### 由前一個 map 的建構式定位泛型回呼

`rustc_trait_selection/src/traits/select/mod.rs` 的 `Result::transpose` 未明寫接收型別，方法只存在於 `Result<Option<T>, E>`。現在會讀取前一個 map 閉包的直接回傳值或 match 分支，依 enum 宣告找出承載型別參數的位置，再用呼叫端的匯入與 prelude 解析內外層 variant。只在受限制的參數有一致證據時採用對應的單參數實例方法。其他泛型參數可保持未知。此查詢假設標準 map 類方法的資料流，沒有執行完整型別檢查。

ARM64 和 x64 的 Linux 回呼由 382 增至 383／388，Windows 由 383 增至 384／388。逐筆比較只有 transpose 改為指向 core/src/result.rs，四組回呼展開各 186 筆不變。測試含互換泛型參數順序、同名 enum、別名、分支衝突與未呼叫的 tuple variant。16 項測試、219 項斷言和 309 檔嚴格型別檢查通過。本次未變更 TS 產生流程，未重跑 Native AOT。

### synstructure 產生的欄位 trait 呼叫（已定位三個樣板）

原本 `resolveQuotePathsAt` 只會重播支援的 syn 解析器。derive 巨集還需要追蹤 synstructure 產生的登記函式、接收結構的處理函式，以及可能共用的樣板函式。現在依照這些連結與呼叫端的匯入，解析 `quote!` 裡固定的絕對 trait 路徑。單一 variant 和多個 variant 分開處理，每個啟用的欄位各記一次。這是對支援的欄位迭代方式做靜態分析，未執行任意程序巨集或驗證 trait 約束。

測試發現原先只在部分 enum 保留 derive 屬性，造成單獨使用自訂 derive 的 enum 消失。保留所有 enum 的 derive 後，四組平台各增加 1,178 筆。Linux 和 Windows 的 ARM64、x64 展開記錄逐筆一致。Encodable::encode 有 5,394 筆，GenericTypeVisitable::generic_visit_with 有 516 筆，另有 214 筆 macro_rules!，共定位 6,124／6,124。原始泛型路徑仍為 195／203，8 個未直接定位的位置都有展開記錄。一般與單元測試目標分開計算。

41 項相關測試、478 項斷言與 310 檔嚴格型別檢查通過。Linux 五組匯入稽核 JSON 與先前版本逐位元組相同。兩種架構各自的 42 個 TS 輸出和 2,235 筆未支援診斷也與先前相同，未重跑 Native AOT。

### 跨平台查證失敗的匯入（已補來源，Windows GCC 工具仍不相容）

明確指定作業系統的匯入稽核，現在會在同一架構的另一種設定下檢查未定位的匯入。透過原本的模組索引重查相關入口，保留測試種類與別名，不對 GCC、Unix 或檔名特判。沒有明確對應來源時不加註。

Windows ARM64 和 x64 的整樹稽核各有 3 筆 unresolved，兩個架構皆回傳 1。建置工具的一般與單元測試入口都能在 Linux 對應到 `library/std/src/os/unix/fs.rs` 的 symlink，整合測試對應到 `library/std/src/os/unix/process.rs` 的 CommandExt。移除新增的 otherTarget 欄位後，兩份 JSON 都與修改前一致。上游程式使用 pre_exec 呼叫 setrlimit，匯入層不能直接把它替換為 Windows 的同名 trait。24 項相關測試、275 項斷言與 310 檔嚴格型別檢查通過。沒有更動 TS 輸出或重跑 Native AOT。

### 本地宣告式巨集產生的 use

預掃描列舉時曾把未展開樣板中的 `use $ty::*;` 與路徑內的 `$name` 當成一般 Rust 名稱。現在略過巨集的原始 token 群組，在同模組內依宣告順序匹配直接呼叫。所選分支全部展開為 use 才會交給翻譯器，保留群組、別名、重複、可見性與本地 $crate 的意義。混合一般項目的展開仍會拒絕，避免遺漏函式。

使用 README 的 CompilationPhase 範例，以完整原始碼計算相似度。ARM64 主機上的 Bun 1.5.0 Native AOT 結果如下。

| TS 方案 | 相似度 | causes | 輸出 |
| --- | ---: | ---: | --- |
| function，明寫回傳型別 | 50.66% | 0 | 0 8 |
| function，從 enum 成員推斷回傳型別 | 61.84% | 0 | 0 8 |
| 箭頭函式，明寫回傳型別 | 55.26% | 0 | 0 8 |
| 箭頭函式，推斷回傳型別 | 66.45% | 0 | 0 8 |
| 從 enum 解構成員，明寫回傳型別 | 48.36% | 0 | 0 8 |

採用第二種。函式宣告保留原來的提升行為，Bun 轉出的 JS 與明寫型別時完全一致。只在原寫法低於門檻且能確認回傳的是同一個本地無資料 enum 的成員時省略標註。ARM64、x64 兩種來源設定的輸出均通過嚴格檢查與原生編譯，兩個原生執行檔都在 ARM64 主機驗證。

兩種架構的整樹輸出均與前版逐檔一致，維持 42 檔、2,235 筆未支援診斷。7 筆診斷文字改變。query_vtables.rs、query_api.rs、rmeta/table.rs 已不再誤報匯入名稱，仍需支援其餘項目。另 4 個以 macro_rules! 開頭的檔案改走項目解析器。完整 Bun 測試通過 445 項、18,857 項斷言，310 檔嚴格型別檢查通過。

## HIR 巢狀走訪設定的跨模組匯入

`rustc_middle/src/hir/nested_filter.rs` 原先卡在私有欄位的 `pub struct OnlyBodies(())`。這類標記型別以 namespace 保留關聯常數和型別。解析器由 `rustc_hir::intravisit::NestedFilter` 讀取 trait 的項目，沿 `crate::ty::TyCtxt` 的重新匯出找到定義，並在實作索引核對 `HirTyCtxt` 和接收型別使用同一個生命週期。翻譯器自動產生 trait 宣告與 tsconfig 路徑，共用既有的 TyCtxt 宣告。

已支援兩個同名匯入、單一生命週期、一個有 trait 約束的關聯型別及依宣告順序列出的布林常數。namespace 內的私有 `impl` 型別用來檢查常數形狀。尚未涵蓋建立實例、任意泛型約束或 trait 方法。

使用完整路徑後相似度 60.34%。ARM64、x64 的 Linux 整樹輸出一致，各 43 檔、2,234 筆未支援診斷，既有 42 檔內容不變。Bun 和 ARM64 Native AOT 依序讀取 OnlyBodies 和 All 的 INTER、INTRA，皆印出 `false true true true`。AOT 四次存取均為 free，causes 和 unknown calls 皆為 0。x64 驗證翻譯結果，尚未在 x64 主機實跑原生檔。

## 關聯型別上的常數與方法路徑

原本遇到 `Self::NestedFilter::INTER` 時，查詢器會把中間的關聯型別當作一般模組成員，找不到 HIR 訪問器使用的旗標。現在會在宣告 trait 的作用域解析關聯型別上的直接約束，保留從其他 crate 重新匯出的 trait 身分。多個約束提供同名成員時回報歧義。實作內直接指定的具體型別則沿 impl 所在作用域查詢，函式內的同名匯入不會改變它。尚未推導一般泛型關聯型別或任意 where 條件。

`tests/callback-audit.ts --projections --expansions` 掃描到 26 處。Linux 和 Windows 的 ARM64、x64 四組設定都直接定位 24 處，其中 23 處指向 trait 宣告，另 1 處指向 rustc_ast 中 TokenStream 的 new。剩餘 2 處來自 common_visitor_and_walkers 的樣板，在展開 Visitor 後皆指向 rustc_ast_ir 的 VisitorResult::output。這次只改路徑查詢，沒有新增 TS 產物或重跑 Native AOT。42 項相關測試、596 項斷言與 313 檔嚴格型別檢查通過。

Linux 五組設定的整樹匯入稽核結果與前版逐位元組相同，合計涵蓋 2,277 檔，零失敗。

## 顯式指定 trait 的關聯路徑

`resolvePathAt` 現在接受 `<B as WriteBackendMethods>::TargetMachine` 開頭的小於號。可略過巢狀泛型、辨認區塊別名與絕對路徑，回傳 trait 宣告的關聯型別、方法或常數。查詢只證明宣告位置，不判定某個接收型別實作了該 trait。

巨集比對新增以 `>` 結束的 ty 擷取，讓 define_tables 展開的 83 個 EncodeFrom 呼叫能定位。一般 quote 依呼叫位置重播。synstructure 處理函式尾端的 bound_impl、gen_impl 方法樣板每個 derive 型別計一次，空 struct 也有方法。逐欄位的樣板仍按欄位數計算。

`bun tests/callback-audit.ts --qualified --expansions` 搭配 compiler-targets、GCC 建置工具測試入口、標準庫與鎖定來源，共掃到 304 個具名路徑。Linux 直接定位 285 個，Windows 284 個，差異是 apple.rs 第 300 行的 cfg(unix) 分支。兩個系統各有 14 個樣板展開 1,371 筆，全部定位。每個系統的 ARM64、x64 記錄逐筆一致。

仍有 5 個樣板缺乏展開證據，包括兩個巢狀 AST 清單巨集、型別走訪的轉送巨集、查詢產生的 ArenaCached 與 parse_quote 的 Lifted。這組抽查另未計入以 $crate 開頭的 trait 名稱。

Linux 五組整樹匯入稽核 JSON 與前版相同，涵蓋 2,277 檔。兩架構整樹重建的 43 個 TS 產物及 2,234 筆未支援診斷均不變，未重跑 Native AOT。75 項相關測試、816 項斷言及 313 檔嚴格型別檢查通過。

## 查詢回呼與區塊巨集中的 $crate

限定路徑抽查現在涵蓋 6 處以 $crate 起頭的 trait。解析器保留已確認的巨集參數、定義端與呼叫端，重播時逐 token 核對展開結果。跨 crate 的同名 trait 不會取代定義端的 trait。停用的區塊巨集也會在建索引時移除。

初次重播發現泛型結構的欄位 cfg 未生效，導致 QueryArenas 的 Allocated 多算 279 筆。修正後，332 個查詢中有 120 個使用 LocalQueryKey，53 個使用 arena_cache。Provided、Allocated 和 alloc_in_arena 三處各出現 53 次。另有 21 個 enter_trace_span 呼叫和 34 個型別走訪呼叫可定位。這些數量來自實際展開。

Linux 和 Windows 的 ARM64、x64 抽查各掃到 310 處，21 個樣板產生的 2,037 筆路徑均可定位。每個系統兩種架構的結果逐筆一致。兩架構各自重建的 43 個 TS 輸出和 2,234 筆未支援診斷均不變，沒有重跑 Native AOT。

## 巢狀項目巨集的限定路徑

只看同檔案的直接呼叫會漏掉外層巨集產生的呼叫。現在按實際匹配的巨集規則記錄參數與展開 token，再用呼叫端的作用域解析。同名規則分開保存，已記錄位置的直接呼叫不再重複計數。

AST 的 Visitable 與 MutVisitable 各增加 16 個 Extra。rustc_middle 透過型別走訪巨集產生 51 個 VisitorResult::output 呼叫，來源為 mir/basic_blocks.rs 和 ty/structural_impls.rs。Linux 與 Windows 在 ARM64、x64 都能定位 24 個樣板的 2,120 筆展開，兩架構逐筆一致。310 個原始位置中，Linux 直接定位 285 個，Windows 284 個。Windows 少的是 cfg(unix) 停用的 from_vec。尚缺 parse_quote! 內依泛型參數產生的 Lifted 路徑。

上一階段的完整 Bun 測試通過 454 項、18,963 項斷言，Linux 五組匯入稽核 JSON 與前版相同。巢狀追蹤改動後另跑相關測試 11 項、115 項斷言及 313 檔嚴格型別檢查，均通過。未變更 TS 產生邏輯或重跑 Native AOT。

## parse_quote 產生的關聯型別

原先查不到 `<#param as ::rustc_type_ir::lift::Lift<J>>::Lifted`。這個樣板位於 derive 呼叫的輔助函式。現在從型別訪問器找出另行處理的參數名稱，追蹤 `split_for_impl` 取得的 Self 泛型引數，並確認轉換結果出現在最終 `bound_impl` 的關聯型別中。只用來建立欄位約束的中間型別不另計。這是針對上述語法結構的靜態解析，尚無法執行任意 Rust 程序巨集。

第一次只找到 5 個型別。逐一比對 derive 宣告後發現 SelectAssocCandidate 的 K 有預設值。現在直接從宣告收集型別參數，不依賴預設值能否輸出 TS。排除特殊分支的 I、生命週期和 const 參數後，得到 Goal 的 P、Binder 和 Placeholder 的 T、OutlivesClause 的 A、SelectAssocCandidate 和 Alias 的 K。一般與單元測試入口各 6 筆，都指向 rustc_type_ir/src/lift.rs。

四組平台的限定路徑抽查各有 25 處樣板、2,132 筆展開，全部定位。與前版逐筆比較只增加上述 12 筆。Linux 直接找到 285 處，加上樣板共 310／310。Windows 直接找到 284 處，加上樣板共 309／310，剩下的 from_vec 在 cfg(unix) 下停用。這組數字只涵蓋限定路徑抽查。

Linux 兩架構另查 `--turbofish --expansions`，各有 6,290 筆展開可定位。與早期 6,124 筆的紀錄比對，增加的 166 筆均來自先前支援的 LazyTables 兩組各 83 個欄位。忽略呼叫序號後其餘紀錄不變。相關測試通過 81 項、891 項斷言，嚴格型別檢查通過 313 檔。本次僅修改查詢與分析，未重跑 Native AOT。

## Interned 關聯型別的相似度（待決定）

`rustc_type_ir/src/intern/mod.rs` 只有一個顯式匯入 Hash。TS 若將 Copy、Hash、Eq、PartialEq 放在同一個 `import { Hash, Copy, Eq, PartialEq } from "./types";`，再用第二個泛型參數保留 Value，則下列兩種寫法都低於 60% 門檻。原始碼中的 `type Value;` 移至泛型列表，且方法的 self 改由 TS 隱含接收，對這個短檔案影響很大。

| 試算寫法 | 相似度 |
| --- | ---: |
| `export type Interned<I, Value> = Copy & Hash & Eq & PartialEq & { get(): Value; }` | 25.69% |
| `export interface Interned<I, Value> extends Copy, Hash, Eq, PartialEq { get(): Value; }` | 25.21% |

僅試算字串，未產生 TS 或輔助檔，未跑 AOT。維持現行門檻。

### 關聯型別約束與父 trait

已支援在函式簽名與項目內追蹤 `Trait<Item = T>` 的 Item。從各 trait 定義所在的作用域解析父 trait，包含 `[const]` 與 CodegenMethods 這類 trait 別名。多條繼承路徑指向同一宣告時合併，指向不同宣告時保留歧義。

Linux、Windows 各自的 ARM64 與 x64 抽查逐筆一致。1,065 處中直接定位 1,049 處，另有 9 處巨集樣板產生的 87 筆均可定位。剩下 rustc_arena 五處、rustc_ast 一處巨集以及 rustc_type_ir 一處未啟用的非 nightly 分支。相關測試 105 項、1,621 項斷言通過，嚴格型別檢查通過 313 檔。只改查詢與稽核，未產生 TS 或重跑 AOT。

### 跨模組與跨 crate 的巨集約束

已解決上輪剩餘 6 處巨集。查詢器依巨集規則的身分記錄項目展開，核對完整 token 後在呼叫端解析。具名 `pub macro` 支援參數列表與多臂寫法，預設搜尋定義 crate 和直接依賴它的本地 crate。經其他 crate 間接轉出的呼叫仍可指定呼叫檔查詢。

- rustc_arena 的 `declare_arena!` 在 rustc_hir 和 rustc_middle 展開，5 處樣板共 73 筆，均找到 `IntoIterator::Item`。
- rustc_ast 的 `common_visitor_and_walkers!` 只在 mut_visit.rs 展開 `MutVisitorResult<Result = ()>`。另兩處樣板也各補到一次呼叫。
- Linux、Windows 各自的 ARM64、x64 報告逐筆一致。預設設定直接定位 1,049 處，另 15 處樣板的 163 筆展開全部定位。對 region_constraint.rs 第 26 行另用 `--crate-root=rustc_next_trait_solver --no-default-features=rustc_next_trait_solver` 查詢，四組平台都找到 core 的 Iterator。合併設定後，這組抽查共定位 1,065／1,065 處。

Linux ARM64 的限定路徑抽查 JSON 與前版完全相同，含 2,132 筆展開。嚴格型別檢查通過 313 檔。本階段只追蹤名稱來源，未重建 TS 或重跑 AOT。

### 關聯型別的冒號約束

`--bindings` 現在同時辨識 `Item: Bound` 和 `Item = T`，排除一般宣告與巨集樣板中的泛型參數。Linux 和 Windows 各自的 ARM64、x64 掃描新增 41 處，其中 37 處直接定位，另 4 處在 generate_arg_methods 巨集內。6 項測試與 313 檔嚴格檢查通過。未產生 TS，未重跑 AOT。

核對呼叫端發現該巨集傳入 8 個相鄰的型別，現有展開器卻把它們視為單一參數。4 處來源均能找到 IntoIterator 的 Item，但展開次數偏低，需修正無分隔符號的重複匹配。

### 沒有分隔符號的型別重複

已修正 `$($T:ty)*` 把相鄰型別當成同一個參數的問題。遇到連續的型別路徑、巢狀泛型、括號、陣列、參照、指標和帶生命週期的 dyn 約束時，分開記錄各次匹配。一般單一型別及有分隔符號的重複沿用原本的解析方式。這個分支尚未涵蓋所有 Rust 型別語法，例如函式指標。

連結器的 8 個接收型別各產生 4 個約束，合計 32 筆，均指向 IntoIterator。四組平台各定位 195／195 筆展開。另核對兩個 `Self::Result::output` 樣板，均會在 visit.rs 和 mut_visit.rs 展開，測試已分別驗證來源。

Linux 五組匯入稽核合計涵蓋 2,277 檔，報告與前版完全一致。ARM64、x64 各自整樹重建，43 個 TS 輸出和 2,234 筆診斷不變。4 項針對性測試、41 項斷言和 313 檔嚴格檢查通過。未重跑 Native AOT。

### 巨集代入的關聯型別名稱

`declare_lift_into!` 在 trait 與 impl 裡各寫了一次 `$assoc: crate::lift::Lift<…>`。現在保留代入位置，展開後依序查每個識別字。兩處各有 25 筆，全部指向 Interner。跨 crate 呼叫也會沿用 `$crate` 指定的定義，缺少宣告時保留未定位結果。匹配規則中的 `Table<$T:ty>` 只宣告片段，不計入約束。尚未涵蓋任意運算產生的名稱。

Linux 與 Windows 各自的 ARM64、x64 報告逐筆一致。1,108 處裡直接定位 1,086 處，21 處巨集樣板共 245 筆展開全部定位。剩下的 region_constraint.rs 第 26 行在四組平台的非 nightly 設定也都找到 Iterator。Linux ARM64 的限定路徑報告與前版逐位元組一致。

上一階段的完整測試共 465 項、19,037 項斷言通過。本階段另跑 100 項相關測試、1,128 項斷言及 313 檔嚴格型別檢查，均通過。這次只修改查詢與稽核，未重跑 Native AOT。

### 匿名 trait 經由萬用匯入傳遞

原本查詢方法時，只有當前模組的 `use Trait as _` 會進入候選清單，子模組的 `use super::*` 以及跨 crate 的萬用匯入會漏掉它。依上游 `tests/ui/imports/underscore-imports` 的 basic、cycle 和 intercrate 案例，改為沿實際的匯入路徑傳遞，逐層限制可見性。循環轉出只在可見範圍變寬時重查。自訂 prelude 與區塊匯入也套用相同處理。

新增測試包含中間私有路徑、同名 struct、重複匿名轉出和停用 prelude。119 項相關測試、2,136 項斷言與 313 檔嚴格檢查通過。只改方法來源查詢，未重跑 AOT。

### 從 use 的原始碼位置定位匯入

新增 `resolveImportAt`。由原本的 use 樹解析器回報末段和別名的位置，依所在模組、區塊和目標 cfg 解析。和整樹稽核共用萬用匯入及重新匯出可見性檢查。可查群組中的 self、星號、別名、匿名匯入及 extern crate。查詢回傳主要來源，尚未逐一列出同名的其他命名空間。

四組平台的匿名匯入抽查各有 124 處，122 處直接定位，含 `Idx as _` 及程序巨集產生的 `PrimitiveExt as _`。剩下 declare_passes 的 use 樣板及 jemalloc 條件下的 extern crate 樣板，必須查詢展開後的呼叫位置。31 項相關測試、1,296 項斷言與 313 檔嚴格檢查通過。未產生 TS 或重跑 AOT。

### 從巨集樣板追蹤匿名匯入

已補上上輪兩處樣板。查詢 `resolveMacroPathsAt` 時保留匯入位置，等巨集代入名稱後再解析 use 樹。具名巨集與公開匯入樣板可經由間接依賴找到呼叫端。查詢仍須比對巨集規則身分和實際展開內容，不能只憑名稱相同就認定是同一個巨集。

在 Linux、Windows 的 ARM64、x64 各自啟用 `--feature=rustc_main:jemalloc`，`--anonymous --expansions` 各掃到 124 處，直接定位 122 處，兩處樣板的 69 筆展開都找到來源。每個系統兩個架構的記錄逐筆一致。declare_passes 產生 68 筆，配置器巨集從 rustc/src/main.rs 定位到 tikv-jemalloc-sys。停用 jemalloc 時後者不產生匯入。這只涵蓋上述語法的抽查，不代表任意巨集都能展開。

前一階段的 Linux 五組整樹匯入報告與基準完全一致，合計涵蓋 2,277 檔。本階段 Linux ARM64 的關聯型別和限定路徑報告也與基準完全一致。105 項相關測試、1,172 項斷言通過，另跑包含間接依賴的 3 項測試、40 項斷言及 313 檔嚴格檢查通過。未產生 TS 或重跑 Native AOT。

### 無分隔符號的重複運算式

在 rustc_lint_defs 查詢 `serde::Deserialize` 的 derive 巨集時，掃描 serde_core 會遇到 `atomic_impl!`。它使用 `$($ty:ident $size:expr)*` 接收多組識別字與字串。原本第一個 expr 把其餘組一起帶入 `target_has_atomic`，造成「未結束的 cfg」。

現在依相鄰運算元的邊界分組，保留呼叫、泛型引數、運算子和轉型。這項處理只用於無分隔符號的重複尾端，尚未涵蓋任意 Rust 運算式。用實際鎖檔的 serde_core 1.0.229 驗證，cfg 已可解析。4 項相關測試、20 項斷言通過。沒有新增 TS 產物。

### 同名巨集與主要宣告

具名匯入現在會在匯出模組中獨立查詢同名巨集，保留別名和可見性，排除分組 self、萬用匯入來源和 extern crate。也修正了 struct、enum、type 或 const 與具名巨集宣告順序影響結果的情形。rustc_lint_defs 的 `serde::Deserialize` 分別指向 serde_core 的 trait 和 serde_derive 的程序巨集。rustc_trait_selection 的 `with_no_trimmed_paths` 則同時指向 pretty.rs 產生的函式與巨集。

Linux 五組整樹稽核合併涵蓋 2,277 個檔案，零失敗。與前版逐筆核對，兩個主要架構各新增 459 筆巨集來源，包含 141 筆 std::hash::Hash 和 128 筆 std::fmt::Debug。備援設定新增 231 筆，兩組求解器設定各新增 24 筆。沒有遺失原有紀錄。數字包含不同測試入口重複載入的檔案。

兩架構重建各 43 個 TS 檔和 2,234 筆診斷均不變，未重跑 Native AOT。96 項相關測試、994 項斷言通過，擴充宣告順序測試後另跑 3 項測試、23 項斷言通過。

### 從呼叫位置選擇巨集命名空間

同名匯入的兩個來源都能查到後，在 `with_no_trimmed_paths!(…)` 查詢卻仍會得到 fn。現在依驚嘆號和後續分隔符號識別巨集呼叫，區塊別名和萬用匯入使用獨立的巨集查詢。原始碼中更早出現的 macro_rules 依所在區塊和子模組宣告順序生效。查詢與區塊展開共用這套匯入規則。

Linux 五組匯入稽核涵蓋 2,277 個檔案，報告與同名巨集階段逐位元組相同。該階段全套測試 477 項、19,121 項斷言通過。更新呼叫解析後另跑 132 項測試、1,928 項斷言和 313 檔嚴格檢查，均通過。四組平台各抽查到 165 處列印輔助函式和巨集的呼叫，160 處直接定位，其餘 5 處需在展開時查詢。未重跑 Native AOT。

### 追蹤巨集內以 $crate 指定的巨集

`resolveMacroPathsAt` 現在能標記字面寫出的 `$crate::路徑::名稱!`，在代入呼叫參數後保留定義所在的 crate。跨 crate 轉出、別名、未選中的匹配分支和 cfg 條件均有測試。這裡追蹤具名路徑，不處理任意運算產生的巨集名稱。

以 pretty.rs 的 `define_helper!` 清單為準，在 Linux、Windows 的 ARM64、x64 各抽查 165 處列印輔助呼叫。18 個函式與 142 個巨集可直接定位。其餘 5 處樣板共展開 340 筆，均找到正確的巨集宣告。query_vtables.rs 的一處隨查詢清單產生 332 筆，`with_no_queries!` 的四處各在 queries.rs 和 interface.rs 產生一筆。這些是呼叫來源的統計，不是 TS 翻譯數量。

108 項相關測試、1,203 項斷言與 313 檔嚴格型別檢查通過。未新增 TS 產物或重跑 Native AOT。

最終驗證時，Linux 五組匯入稽核與上一階段逐位元組一致，涵蓋 2,277 檔。Windows 的 ARM64 與 x64 各有三筆既有的 unresolved，分別為 GCC 建置工具一般與單元測試的 Unix symlink，以及整合測試的 Unix CommandExt。兩架構重建的 43 個 TS 產物及 2,234 筆診斷都與修改前一致。

### 區塊內同名函式和模組的別名（已修正）

當函式與模組都叫 `parse`，區塊內的 `use lib::parse as p` 會同時帶入兩者。原本查詢區塊別名時總是優先取模組，導致 `p()` 也指向模組。現在分開快取直接查詢與路徑前綴，各自偵測循環。測試涵蓋直接匯入、經別名轉出、`use p::Kind` 與不同查詢順序。

62 項相關測試、588 項斷言與 313 檔嚴格型別檢查通過。本階段修改解析器，未新增 TS 產物或重跑 Native AOT。

### 同一筆具名匯入的三個命名空間（已修正）

當函式、模組與巨集同名，查詢具名匯入時原本只列出函式和巨集。現在會沿著匯出端的別名查找可見的型別或模組，在 `resolveImportAt` 回傳 `typeBinding`，並在稽核中分列來源。測試涵蓋跨 crate 轉出、區塊內匯入、私有模組及群組中的 `self`。

4 項針對性測試、40 項斷言與 313 檔嚴格型別檢查通過。ARM64 和 x64 重建後各 43 個 TS 及 2,234 筆診斷均與修改前一致，未重跑 Native AOT。

### 多條 use 共用別名與私有同名模組（已修正）

分開匯入函式與模組並指定相同別名時，模組層原本會報重複名稱，區塊層則只看第一條。現在兩處依命名空間選擇來源。兩個函式同名或函式與 tuple、unit struct 建構子同名仍會報錯。

初次全樹檢查發現 std::iter::once、repeat_n 與 std::thread::panicking 的公開函式在查找同名模組時產生 13 筆額外錯誤。現在只在查詢附帶的型別時處理不可見路徑，直接存取私有模組仍報錯。ARM64 重查這 13 筆均已消失。另用 compiler 的 region.rs 驗證 find_anon_type 在 ARM64 與 x64 同時引入模組和函式。兩架構重建結果未變。

### 多個鎖檔共用同一版套件（已修正）

同時載入主專案和 Cranelift 鎖檔時，syn 3.0.10 的 proc-macro2 版本有兩個候選。syn::Ident 的函式可定位，但附帶的型別仍是 external，稽核原本誤把它記在 syn/src/ident.rs。需要保留工作區來源，並分開記錄未解析的附帶型別。

現在會在讀取鎖檔時保留各工作區的依賴關係，將多個工作區共用的 registry 套件分開解析與啟用 feature。若本地套件的名稱與版本無法唯一識別工作區，仍保留合併候選的限制。缺少鎖定版本時，附帶型別會列為 external。兩份鎖檔順序互換、缺一版本、工作區 feature 不同均有測試。

Linux 五組設定共涵蓋 2,277 檔，原有匯入紀錄逐筆一致。ARM64 與 x64 各額外辨識 29 筆型別來源，fallback 增加 13 筆。Windows 兩架構仍各有 3 筆 GCC Unix API 未解析。兩個作業系統與兩個架構的 syn::Ident 型別均指向 proc-macro2-1.0.107/src/lib.rs。152 項相關測試、4,559 項斷言、313 檔嚴格型別檢查通過。兩架構重建的 43 個 TS 檔及 2,234 筆診斷與修改前一致，未重跑 Native AOT。

### 型別標註和同名函式（已修正明確標註）

匯入 syn::Ident 後，原本查詢函式參數的 &Ident 會指向 syn 的函式。現在依據函式簽名、欄位、區域宣告和簡單型別別名辨識型別位置，支援參照、生命週期與巢狀泛型。結構初始化欄位中的函式呼叫仍會選擇值。這裡只查明確標註，未涵蓋任意型別運算式及推導。

以三份鎖檔查詢 rustc_macros 的 print_attribute.rs、query.rs、symbols.rs。Linux 和 Windows 的 ARM64、x64 各有 18 處 Ident 使用位置，全部指向 proc-macro2-1.0.107 的結構。51 項相關測試、736 項斷言和 313 檔嚴格型別檢查通過。本階段只修改位置查詢，未新增 TS 產物或重跑 Native AOT。

### 複合型別中的限定路徑（已修正）

整樹另有 14 處使用完整路徑 `syn::Ident`。原本只正確辨識 5 處，其餘 9 處落在切片、泛型內的 tuple、函式指標參數和 enum 變體欄位。現在會回溯包含該路徑的型別，跳過已結束的泛型、陣列及 tuple，並區分宣告與呼叫。

以三份鎖檔及實際套件來源檢查 Linux、Windows 的 ARM64、x64，每組 14 處均指向 proc-macro2-1.0.107 的結構。53 項相關測試與 773 項斷言、313 檔嚴格型別檢查通過。本階段只修改位置查詢，未新增 TS 產物或重跑 Native AOT。

### 萬用匯入的同名函式與模組（已修正）

兩條萬用匯入分別提供函式與同名模組時，原本會報名稱衝突。現在依照使用位置選取值或型別，並延後到選中有歧義的命名空間才回報衝突。這適用於模組、公開轉出與區塊內匯入。測試包含兩種匯入順序、兩個函式和唯一模組、兩個模組和唯一函式。

129 項相關測試、2,136 項斷言與 313 檔嚴格型別檢查通過。ARM64 和 x64 重建後各 43 個 TS 與 2,234 筆診斷均未變更，未重跑 Native AOT。

### 巨集別名的模組前綴與多組重複參數（已修正）

具名巨集匯入在查找最後一段之前，應沿模組解析整個前綴。若 `parser` 同時是函式和模組，先前 `use parser::make as build` 會選到函式，導致 `build!()` 找不到來源。修正後也能追到經過二次轉出的巨集。

這項修正讓解析器開始展開先前漏掉的 quote 呼叫。rustc_macros 的 query.rs 和 symbols.rs 隨即報出未綁定的 `$b2`，因為展開器只取了第一組重複參數。現在會依索引配對同一層的多組參數，長度不同時回報錯誤。空的可見性捕獲與零次重複分開保存。使用 quote 1.0.44 和 1.0.47 的兩種 quote_tokens_with_context 規則，驗證七組輸入各三個 token 的展開順序。

整樹驗證另外發現 object 0.40.0 的 `$(: …)?` 會把左括號誤認成捕獲名稱，在 Cranelift 產生 15 筆重複次數錯誤。已修正捕獲名稱辨識，並在 ARM64 和 x64 確認這 8 條不同的路徑都指向 object 套件。新增巢狀清單、別名與可見性測試。

最終比對 Linux 五組稽核及 Windows ARM64、x64 的 JSON 均與本輪修改前逐位元組一致。Linux 合計涵蓋 2,277 檔，Windows 各保留 3 筆 GCC Unix API 未解析。雙架構的 43 個 TS 檔和 2,234 筆診斷未變更，未重跑 Native AOT。313 檔嚴格型別檢查通過。並行稽核期間有一項 callback 測試超過預設五秒，改用單次執行參數 `--timeout 30000` 重跑，192 項相關測試、2,757 項斷言通過。

### 區域變數遮蔽匯入值（一般 let 與函式參數已修正）

`let borrowed_locals = borrowed_locals(body);` 原本在宣告、初始化和後續讀取三處都指向同一個匯入函式。現在只有初始化仍能使用外層函式，區域變數本身不回報匯入來源。依完整敘述結尾判斷遮蔽起點，保留 let-else 的失敗分支、常數樣式、內層 use、模組前綴和巨集。加入 pretty.rs、precise_liveness.rs 和 loan_kills.rs 的回歸測試。

用三份鎖檔及 compiler 目標設定掃描 89 處 `let x = x(…)` 或 `let mut x = x(…)`。ARM64 和 x64 均未把左側當成匯入。右側 72 處定位到函式，16 處為區域閉包、解構取得的函式值或參數，另 1 處 bit_set.rs 的 num_words 在啟用 test 後兩架構都能定位。43 項相關測試、430 項斷言、313 檔嚴格型別檢查通過。僅修改位置查詢，未新增 TS 產物或重跑 Native AOT。

### 條件綁定與迴圈的作用域（已修正常見樣式）

rustc_driver_impl 的 `if let Some(ice_path) = ice_path() && …open(ice_path)` 原先三處都指向函式。現在樣式宣告和後續條件中的參數都不會被當成匯入，初始化呼叫仍能定位。這項規則也套用在 while let 的後續條件、成功分支、for 的迴圈變數及 let 初始化內的條件式。else 分支與迭代來源保留外層名稱。尚未驗證所有閉包參數、match 分支和複雜樣式的遮蔽語意。

Linux 與 Windows 的 ARM64、x64 各自檢查 driver 範例與前述 89 處同名宣告，四組結果一致。50 項相關測試、546 項斷言及 313 檔嚴格型別檢查通過。只修改位置查詢，未重跑整樹匯入稽核或 Native AOT。

### 閉包參數與匯入同名（已修正常見形式）

`|ty| ty.kind()` 的參數與讀取原本都誤指向 rustc_middle::ty。現在會檢查閉包參數中的解構、型別標註和閉包本體的範圍。內層區塊仍可用 use 引入同名值，後續引數與外層敘述也能取得原本匯入。測試涵蓋借用閉包、結構欄位、巢狀閉包及位元 OR 運算式。

以三份鎖檔、compiler 目標及 rustc_pattern_analysis/tests/intersection.rs 測試入口檢查整樹的 199 處 `|ty|`，其中 177 處在檔案層能找到同名模組。ARM64 和 x64 都能辨識 199 處參數，無一誤報匯入來源。另測試 pat.rs 與 constant.rs 中實際讀取的位置。52 項相關測試、584 項斷言與 313 檔嚴格型別檢查通過。本階段只修改位置查詢，未新增 TS 產物或重跑 Native AOT。

### match 分支和守衛條件的同名綁定（已修正常見形式）

`Some(ty) if expected == ty => …` 的樣式和守衛原本會被查成匯入模組。現在依分支分隔符、區塊和守衛界線判定作用域，也處理 if let 守衛、解構別名、或樣式與省略逗號的區塊分支。測試涵蓋相鄰分支恢復外層名稱、內層 use 和同名模組前綴。

Linux、Windows 的 ARM64 和 x64 各掃描 199 處 `|ty|` 和 25 處 `Some(ty)` 接 if 或箭頭的樣式。每組 224 處中有 198 處在檔案層可找到 ty 模組，均未把綁定位置當成匯入。這是指定文字形式的抽查，其中 shim.rs 的 matches! 範例另有同名函式參數，不能據此推論任意巨集中的樣式都可解析。82 項相關測試、2,501 項斷言及 313 檔嚴格型別檢查通過。本輪修改位置查詢，未重跑完整匯入稽核或 Native AOT。

### 欄位名稱與同名匯入（已修正常見形式）

在 THIR 的 expr.rs、place.rs 和 constant.rs，`expr.ty`、`ty: fun_ty` 以及解構欄位 `ty: expected_ty` 的 ty 原本會被查成 rustc_middle::ty。現在跳過成員存取、欄位標籤及生命週期名稱，保留欄位簡寫讀值、欄位右側呼叫、範圍運算和關聯型別約束。這些查詢不推導接收端的欄位或方法來源。

27 項相關測試、442 項斷言及 313 檔嚴格型別檢查通過。只修改位置查詢，未新增 TS 產物或重跑 Native AOT。

### 以 :: 開頭的絕對路徑（已支援直接引用）

位置查詢原先跳過所有接在 `::` 後的名稱。現在可從開頭分隔符或 crate 名稱定位，保留 Rust edition 的查找規則。測試涵蓋區域別名、巨集呼叫、列舉成員及 `impl<T> ::std::ops::Index`，也檢查路徑中段不會被當成絕對路徑。

Linux、Windows 的 ARM64 和 x64 各抽查 53 處 `::std::`，17 處直接引用均可解析，另 36 處位於巨集或 quote 樣板，待展開後另驗。58 項相關測試、820 項斷言和 313 檔嚴格型別檢查通過。這次只改位置查詢，未重跑整樹匯入稽核或 Native AOT。

### 絕對路徑的巨集展開（已驗證 ::std 抽樣，其他來源持續補齊）

巨集查詢曾跳過接在 `::` 後面的名稱，也沒有保留部分只產生運算式的呼叫。現在保留絕對路徑的項目和區塊呼叫，依實際呼叫端展開，並支援以 `::` 開頭的巨集呼叫。一般 quote 展開也能定位其中的絕對路徑。

上輪 36 處 `::std` 樣板在 Linux 和 Windows 的 ARM64、x64 各以指定呼叫端驗證，合併 rustc_index 預設及 rustc_randomized_layouts 設定，每組 121 筆均找到標準庫來源。涵蓋 rustc_span 的 hygiene.rs、rustc_target 的 wasm.rs、rustc_pattern_analysis 的 intersection.rs 等。141 項測試與 1,731 項斷言通過，313 檔嚴格型別檢查通過。

新增 `--absolute --expansions` 擴及其他 crate。Linux ARM64 在預設功能、compiler-targets 與 intersection.rs 測試入口下共掃到 148 處，26 處直接定位，58 處樣板展開 8,748 筆均有來源。其餘 64 處包含未啟用的分支和未支援的程序巨集。這項抽查只統計可辨識的路徑開頭。

### synstructure 最終實作的絕對路徑（已支援字面路徑）

`bound_impl` 的第一個 quote 會提供 trait 及其泛型引數，第二個提供實作內容。現在兩者可各自定位字面絕對路徑，並沿著傳遞 Structure 和模式參數的尾端呼叫找到共用實作。未輸出的輔助 quote 不計入。這項支援尚未涵蓋任意插值與依欄位屬性篩選的程式碼。

前一階段整樹稽核與先前 Linux 五組、Windows 雙架構結果逐位元組相同。ARM64、x64 各重建的 43 檔和 2,234 筆診斷相同，未重跑 Native AOT。這一階段只調整位置查詢，56 項相關測試、872 項斷言及 313 檔嚴格型別檢查通過。

相同 Linux ARM64 設定的 148 處中，26 處直接定位，84 處樣板產生 21,011 筆展開結果，均有來源。剩餘 38 處在這組設定下未取得來源。這是按查詢紀錄計數，同一個型別在不同編譯目標出現時可重複計入。

### 同模組的具名巨集（已修正區塊呼叫）

區塊呼叫在缺少 use、文字作用域綁定或隱式巨集匯入時會被提前略過。現在同時檢查模組內宣告的具名巨集和與其他項目同名的巨集。測試涵蓋在宣告前後呼叫，以及同名函式。Linux GNU ARM64、x64 的 signal_handler.rs 各有 9 次 raw_errln! 呼叫，write_fmt 和 write_char 各 9 筆均追到 core/src/fmt/mod.rs。Windows 使用不同的條件分支。

73 項相關測試、685 項斷言與 313 檔嚴格型別檢查通過。

Linux ARM64 的 compiler-targets 匯入稽核與修改前完整 JSON 一致。本次未重跑其他整樹設定、翻譯或 Native AOT。

### derive 加入的泛型約束（已支援直接加入後產生或轉交實作）

從 add_impl_generic 中的 parse_quote 追蹤絕對路徑，檢查接收 Structure 的函式是否直接產生實作，或將它傳給尾端呼叫的共用實作函式。不同 derive 共用實作時，約束仍只計入各自的呼叫端。未使用的 parse_quote 不產生紀錄。

Linux ARM64、compiler-targets 和 intersection.rs 入口下，serialize.rs 的七個約束共 3,130 筆，均定位到宣告。57 項相關測試、879 項斷言、313 檔嚴格型別檢查通過。這次只改查詢，未重建 TS 或重跑 Native AOT。

### 列舉標籤的 derive 分支（已支援 variants 長度和逐變體計數）

serialize.rs 在多變體分支用 variants.len() 或 each_variant 計數。查詢依實際啟用的變體數辨識 `< u8::MAX as usize`，追蹤標籤和最終實作的插值。Linux ARM64 和 x64 各定位 read_u8、emit_u8 各 823 筆，沒有選到 usize 分支。測試使用原版 serialize.rs 搭配空列舉、單變體、兩變體、254 個有效變體加一個停用變體，以及 255 個變體，確認只有最後一組使用 usize。

58 項相關測試、889 項斷言和 313 檔嚴格型別檢查通過。只有查詢變更，未重跑 Native AOT。

### 解碼方法的欄位型別分支（已支援直接參考與一般欄位）

synstructure 的 construct 回呼將欄位交給輔助函式，再用 quote_spanned! 呼叫選定的方法。現在查詢會辨識 syn::Type::Reference 的分支，按保留的欄位分別計數。測試涵蓋命名欄位、元組結構、混合列舉、受限可見性、停用欄位和巢狀參考。Linux ARM64、x64 各定位 10 筆 RefDecodable::decode、5,586 筆 Decodable::decode。63 項測試共 941 項斷言，嚴格型別檢查修正測試的 readonly 陣列後通過 313 檔。未變更翻譯輸出邏輯，未重跑 Native AOT。

Linux ARM64 的 --absolute --expansions 重跑結果為 148 處中 26 處直接定位、97 處樣板共 31,401 筆展開均有來源。前一輪 21,011 筆紀錄逐筆一致。25 處沒有產生紀錄，包含此設定未使用的 size_of、read_usize、emit_usize 分支。

### 逐欄位產生的折疊與走訪路徑（已支援上游兩套過濾形式）

追蹤 each_variant 的 construct 分支與 each 前面的 filter，從輔助函式或內嵌的屬性檢查讀取要略過的標記。按啟用欄位計算，重複標記同一欄位只扣一次。測試包含更名的巨集處理函式與屬性、cfg_attr、兩種標記同時出現，以及全數略過的結構。這裡支援可辨識的條件與插值，沒有執行任意程序巨集。

Linux ARM64 的 --absolute --expansions 共 148 處，26 處直接定位、111 處樣板展開 41,906 筆均有來源。原有 31,401 筆逐筆一致，新增 14 個樣板、10,505 筆。CanonicalUserTypeAnnotation 在 primary 和 unit 目標各自有兩筆 visit_with。64 項相關測試、956 項斷言、313 檔嚴格型別檢查通過。只變更查詢與欄位統計，未重跑 Native AOT。

### derive 的 where 條件與自訂約束（已支援直接條件與預設欄位約束）

支援 add_where_predicate 直接加入的條件、unsafe_bound_impl 的 trait 引數、欄位約束解析回傳 None 時的預設條件。投影內的絕對 trait 路徑也能依產生投影的普通泛型參數定位。自訂約束只取消預設條件，不取消走訪。泛型參數從多個欄位蒐集再加入的條件仍需另外處理。

Linux ARM64 的 148 處中，26 處直接定位、115 處樣板產生 42,660 筆，全部有來源。原先 41,906 筆逐筆相同，新增 754 筆。65 項測試、969 項斷言及 313 檔嚴格型別檢查通過。此階段只變更查詢，未重跑 Native AOT。

### macro_rules 的 derive() 規則（已支援 compiler 中兩個宣告式 derive）

將 derive() 規則與一般呼叫分開匹配，保留條件編譯後的項目及其非 derive 屬性。尾端可選的判別值運算式沿用外層重複的分隔符，避免吞掉後面的列舉變體。按呼叫端的匯入與定義端的規則身分追蹤別名，紀錄附上 receiver。支援這裡使用的空括號 derive()，未涵蓋任意附加參數。

TryFromU32 在 llvm/ffi.rs 和 coverageinfo/mapgen.rs 共有五個列舉，TryFrom 和 Result 各定位五次。AllVariantsDerive 經別名 AllVariants 找到 PrintKind 和 PrintCategory 的兩次呼叫。Linux ARM64 --absolute --expansions 在加入外層屬性保留前掃出 26 處直接引用、117 處樣板，42,670 筆都有來源，原有 42,660 筆逐筆一致。另以原版巨集與混合規則驗證外層屬性匹配。

修正屬性保留後，154 項測試、1,825 項斷言和 313 檔嚴格型別檢查通過。Linux ARM64 的 compiler-targets 匯入稽核與先前 JSON 相同。ARM64、x64 重建的 43 個 TS 和 2,234 筆診斷逐一相同，未重跑 Native AOT。

### 從欄位型別收集泛型約束（已支援上游兩種去重方式）

TypeFoldable_Generic 以同一個 IndexSet 累積欄位使用的普通型別參數。Lift_Generic 逐欄位將參數集合轉成 where 條件。查詢依上游訪問器的分支辨識特殊參數，分別略過 identity 欄位，保留每個參數第一次出現的順序。測試包含更名後的 interner、巢狀泛型、同欄位重複、跨欄位重複、關聯型別前綴和停用欄位。這裡以型別語法辨識普通參數，不嘗試展開任意型別巨集或推導型別別名。

Linux ARM64、x64 的 --absolute --expansions 逐筆相同，148 處中 26 處直接定位、119 處樣板共 42,704 筆均有來源。原有 42,670 筆逐筆一致，新增加的 TypeFoldable 約束共 22 筆、Lift 約束共 12 筆。size_of 的第二個分支另以 rustc_index:rustc_randomized_layouts 在兩個系統及兩種架構驗證。read_usize 和 emit_usize 的上游 derive 沒有選到這兩個分支，以原版 serialize.rs 加上 255 個變體的列舉另測。

Windows ARM64、x64 的直接引用與展開紀錄也逐筆相同。148 處中 25 處直接定位、117 處樣板共 42,686 筆均有來源。比 Linux 另少的三處是 link.rs 的 Unix 專用 E2BIG 和 signal_handler.rs 的兩處 Write 呼叫。這份位置稽核掃描所有原始檔，因 Windows 根模組不載入該 signal_handler.rs，後兩筆在原始紀錄會顯示未由 mod 宣告。這與整樹匯入稽核的三筆 GCC Unix API 診斷是不同項目。

完整模組測試 483 項和其他八份測試 41 項均通過，合計 19,672 項斷言。313 檔嚴格型別檢查通過。四組稽核均以 Bun 在目前主機套用目標設定，未在四台原生機器執行。此次只變更來源查詢，沒有新增翻譯產物，未重跑 Native AOT。

### use 的共用前綴及絕對路徑（已支援直接查詢）

readDirective 會在進入下一段前提供當下的完整前綴。resolvePathAt 可依型別命名空間查詢各段模組或列舉，保留群組外層路徑、區塊別名、條件編譯和同名函式的區別。resolveImportAt 仍只查詢實際匯入的末段與別名。同時修正將 use 當作絕對路徑第一段的錯誤，解決 `use ::syn::*` 和 `use ::renamed::api::{Build, Flag}` 的末段定位。

Linux、Windows 的 ARM64、x64 各查詢 rustc_macros/src/query.rs 的十個位置，兩個 syn 萬用匯入及 core::fmt::Write 各段的來源均一致。rustc_codegen_ssa 的 retag.rs 已能定位 mir 前綴和 Rvalue、WithRetag 宣告。完整翻譯仍受 matches! 對多資料變體的表示限制，這項修改未新增 TS 產物。

136 項相關測試、2,148 項斷言及 313 檔嚴格型別檢查通過。只變更位置查詢，未重跑 Native AOT。

### 巨集樣板內的 use 前綴（已支援展開後選擇）

同一個變數可能展開成末段名稱，也可能在後方選配群組出現時成為前綴。現在依實際展開的 token 選擇查詢方式，支援跨 crate 的 $crate 前綴與改名再匯出，並在前綴結果標示 `item.prefix`。測試也檢查末段不會被加上前綴標記。

Linux 和 Windows 的 ARM64、x64 設定下，declare_passes! 的 68 筆 $mod_name 均與各自 $pass_name 的來源檔一致。rustc_arena 中兩個 use 在 rustc_middle 和 rustc_hir 呼叫端共查詢 16 個位置，模組與末段各有來源，四組結果一致。27 項相關測試、383 項斷言及 313 檔嚴格型別檢查通過。本階段只有查詢變更，未重跑整樹稽核或 Native AOT。

### 空群組的前綴檢查（已解決）

先前 use api::missing::{} 會直接消失。依 compiler/rustc_resolve/src/build_reduced_graph.rs 的空群組規則，只有含來源的群組才建立私有的 self as _。模組與區塊都會驗證型別命名空間和可見性，位置查詢不會多出虛構的末段。測試涵蓋不存在的項目、私有模組、同名空間限制與匿名 trait 的作用域。

206 項測試、13,219 項斷言和 313 檔嚴格型別檢查通過。Linux ARM64 的整樹匯入稽核與修改前逐位元組相同。本階段未新增 compiler 的 TS 產物，未重跑 Native AOT。

### 路徑末段 self 與目前模組的別名（已解決）

原先解析器和一項測試都要求末段 self 必須放在大括號中。對照上游 tests/ui/use/use-self-at-end.rs 後，改為同時接受兩種寫法，保留型別命名空間和原始位置。裸 self 需要別名，路徑中段的 self 仍拒絕。絕對路徑 ::self 的稽核保留原名，依 edition 選擇 crate 根或回報不能匯入 extern prelude。

38 項相關測試、451 項斷言和 313 檔嚴格型別檢查通過。Linux ARM64 整樹匯入稽核與前版逐位元組相同，之後另補 ::self 的稽核顯示名稱與對應測試。本階段沒有新增 compiler 的 TS 產物，未重跑 Native AOT。

### 同一模組宣告同名型別和值（已解決）

原本模組索引遇到具名欄位結構及同名常數時只留下結構。另一種情況是巨集在型別之後產生同名函式，索引會以函式蓋掉型別。兩種情況下 use 都有來源，光看未解析數量無法發現漏項。

現在索引分開儲存型別、值和巨集，查詢匯入時依可見性回傳主要宣告和其他命名空間的來源。測試包括兩種宣告順序、改名再匯出、區塊與萬用匯入、私有值搭配公開型別、巨集產生同名函式，以及 ARM64 和 x64 上 rustc_public 的六個來源檔。

Linux ARM64 整樹稽核新增 23 筆型別紀錄，crate::ThreadLocalIndex 13 筆、syn::LitStr 8 筆、syn::Lit 2 筆。移除新增的紀錄後，其餘紀錄與前版逐筆一致。Linux 和 Windows 的 ARM64、x64 都在 rustc_macros/src/symbols.rs 確認兩個 syn 匯入各有函式和型別，欄位與列舉變體都能定位。跨平台查詢採用對應目標設定。

171 項相關測試通過。調整私有值的查詢共用邏輯後另跑 6 項測試、72 項斷言和 313 檔嚴格型別檢查。調整前的 ARM64、x64 重建各完整翻譯 43 檔，輸出樹與 2,234 筆診斷均與前版一致。未新增 compiler 的 TS 產物，未重跑 Native AOT。

### 同名型別和值從不同路徑匯入（已解決匯入查詢與稽核）

具名型別別名或具名欄位結構會遮住萬用匯入的同名型別，仍可保留值命名空間中的建構式或變體。現在 resolveImportAt 的 valueBinding 和整樹稽核共用翻譯階段的值查找，追蹤別名與多層重新匯出。測試也確認不會將私有變體或群組 self 的同名值公開。

Linux ARM64 和 x64 整樹稽核各有 108 筆新增的值來源，兩邊逐筆相同。Region 66 筆、Const 32 筆、OutlivesClause 4 筆、TypingModeEqWrapper 2 筆、Alias 2 筆、Placeholder 2 筆。ARM64 移除新增紀錄後與前版逐筆相同。11 項相關測試、115 項斷言與 313 檔嚴格型別檢查通過。只有查詢與稽核變動，未重跑 Native AOT。

### 呼叫與元組樣式的來源選擇（已解決）

之前 resolvePathAt 查詢 ty::Alias(_, alias) 會選到 Alias 型別。現在按實際路徑末端的左括號辨認呼叫及元組樣式，包括帶有 ::<_, _> 的建構式。若型別別名或具名欄位結構另有同名值，查詢會回傳可見的值。區塊裡只透過群組 self 取得的型別不會帶入原模組的同名值。

以 Rust token 掃描 compiler 中 ty::Alias、ty::Placeholder、ty::TypingModeEqWrapper 和 ty::OutlivesClause 緊接括號或 ::<_, _>( 的位置，遇到 crate::ty 時從 crate 起查。略過註解後 Linux ARM64 和 x64 各 567 處均符合預期來源檔、結構或列舉變體。這項掃描限於上述四個名稱。21 項相關測試、256 項斷言及 313 檔嚴格型別檢查通過。本階段只修改位置查詢，未重跑整樹匯入稽核或 Native AOT。

### 泛型引數與 as 後方的同名匯入（已修正型別選擇）

先前 input.parse::<LitStr>() 和 input.peek(LitStr) 都查到 syn 的函式。現在對泛型引數優先尋找型別，涵蓋巢狀引數、多個引數、參照、區塊別名及 as 後的型別，並排除 use 別名、陣列長度和常數運算式。

Linux 和 Windows 的 ARM64、x64 設定各查驗 rustc_macros 的 17 個 LitStr 位置。4 處匯入各有函式和結構，11 處型別、2 處函式皆指向 syn/src/lit.rs。26 項測試、332 項斷言及 313 檔嚴格型別檢查通過。只有查詢變動，未重跑 Native AOT。單一名稱的 const 泛型引數仍需另驗證值查找。

### 底線開頭的路徑與常數泛型（已解決單名引數）

use 已接受底線開頭的名稱，但位置查詢在檢查路徑段時會排除它們。現在一般路徑、巨集、quote 和關聯項目的查詢共用識別字檢查。單獨的 _ 仍不當成路徑。對 ::<N> 這類單名引數，若找不到型別，則查找具名或萬用匯入的值和區塊常數。測試涵蓋型別優先、常數寫在使用處之後、內層改名，以及 bit_set.rs 和 analyze_source_file.rs 的實際區塊。

使用本地標準庫與鎖定依賴，彙整 Cranelift 的 std_example.rs 中以 _mm、_SIDD、_MM 開頭的 119 個 token。Linux 和 Windows 的 x64 設定各有 117 處指向 core_arch/src/x86，2 處指向 core_arch/src/x86_64，函式與常數種類均正確。兩個 ARM64 設定均排除全部 119 處。profiling.rs 的 _SC_PAGESIZE 在兩個 Linux 設定都指向 libc 的常數，Windows 則排除該分支。45 項相關測試、574 項斷言和 313 檔嚴格型別檢查通過。只變更位置查詢，未重跑整樹稽核或 Native AOT。

### 先查巨集呼叫導致匯入遺失（已解決）

先透過 resolvePathAt 查詢匯入的巨集，再查它展開的 use，曾讓後一次查詢找不到項目。原本查找會先把巨集放入循環檢查集合，結果展開同一呼叫時被當成遞迴。現在先處理待展開的呼叫，再將名稱加入本次查找路徑。

在隔離的前版原始碼重現失敗。單獨套用這項修正後，5 項測試、40 項斷言通過。測試比較先查巨集、先查匯入的函式、先跑稽核三種順序，並確認重複稽核不會重複加入項目。這項修正沒有新增翻譯產物，未重跑 Native AOT。

### 原始識別字與模組作用域（已修正匯入與位置查詢）

rustc_transmute/src/maybe_transmutable/tests.rs 內的 mod r#ref 已由匯入解析器登記為 ref，位置查詢卻使用 r#ref 尋找模組，導致 use crate::layout::Reference 與結構建立位置都沒有來源。現在詞法分析保留原始拼法，索引與查詢在識別字位置使用相同名稱。測試涵蓋外部模組、列舉變體、UTF-8 名稱、別名與區域變數遮蔽、trait 關聯項目、巨集 path 和 ident 參數，並排除原始字串。依 rustc_span 的 can_be_raw 規則拒絕 r#self、r#Self、r#super、r#crate 與 r#_。

ARM64 和 x64 的測試設定都能定位 r#ref 內的兩個 use 和 Reference 使用位置。Linux ARM64 整樹匯入稽核與修改前逐位元組相同。兩架構各重建 43 個完整 TS，輸出樹與 2,234 筆診斷均未變。90 項模組測試與另外 8 個測試檔的 41 項測試通過，共 1,579 項斷言。313 檔嚴格型別檢查通過。這次處理名稱查找，未新增 compiler 的 TS 產物，未重跑 Native AOT。

## 2026-12-18 · 循環萬用匯入的重複查找（已解決）

macOS 的 profiling.rs 查找 libc::PROC_PIDTASKINFO 時，libc 0.2.191 的多個 pub use 會彼此查找模組前綴，單一查詢超過十萬次仍未完成。現在只在同一次查詢內共用尚待驗證的模組路徑。若有重用，會逐一重新檢查同名衝突與可見性，直到沒有新路徑或更寬的可見性才寫入快取，最後重查原名稱。x64 探針在 11,092 次查找後找到常數。

循環、可見性與競爭來源三項測試共 55 個斷言通過。Linux ARM64 的整樹匯入報告未變。Linux ARM64 和 x64 各重建 43 個完整 TS，輸出樹和 2,234 筆診斷均與修改前相同，未重跑 Native AOT。

## 2026-12-18 · macOS 條件匯入（已解決目前兩架構的整樹稽核）

compiler/rustc_data_structures/src/profiling.rs 的 macOS 分支使用 std::mem 及六個 libc 名稱。現在可明確指定 --target-os=macos 選取 Apple Darwin 依賴、Unix 分支、Apple vendor 與空的 target_env，並補上 x64 的原子操作與 CPU 條件。

--compiler-targets 稽核在 ARM64 走訪 2,264 檔，在 x64 走訪 2,275 檔，兩邊失敗數皆為 0。測試篩選通過 126 項、2,298 個斷言，嚴格型別檢查通過 313 檔。本次只驗證來源解析，未完整模擬 Apple CPU 特性，未執行 macOS 二進位檔或新增 compiler TS 產物。

## 2026-12-18 · 條件巨集原樣轉送宣告（已解決）

rustc_data_structures/src/sync.rs 在沒有 target_has_atomic="64" 時引用 portable_atomic::AtomicU64。portable-atomic 1.15.0 透過 cfg_has_atomic_64! 原樣轉送多個 atomic_int!，再由 doc_comment! 包裝結構宣告。舊篩選器略過只有重複 token 的外層規則，連帶造成三筆匯入失敗。現在會辨認展開式頂層直接轉送的 tt 重複擷取，依匹配的分支展開。測試也涵蓋空輸入、丟棄輸入與 cfg 排除的宣告。

雙架構稽核加入 atomicArm64、atomicX64。僅對 rustc_data_structures 移除該條件，兩組各走訪 116 檔、1,095 筆匯入，均無未解析項。Linux ARM64 一般整樹報告逐位元組相同。90 項測試、857 個斷言與 313 檔嚴格型別檢查通過。兩架構各重建 43 個完整 TS，輸出樹和 2,234 筆診斷均未改變，未重跑 Native AOT。

## 2026-12-18 · 單一 crate 的 cfg 與 Miri 分支（已解決）

rustc_data_structures/src/memmap.rs 在 miri 或 wasm32 分支透過區域 use 引入 std::io::Read。新增 --cfg=crate:flag 和 --cfg=crate:key=value，與 --without-cfg 共用同一組驗證。先對指定 crate 套用，再選取條件依賴與宣告，避免把旗標帶到依賴套件。衝突、格式錯誤與未知 crate 都會回報。

加入 miriArm64 和 miriX64 兩組稽核。兩架構各查驗 116 檔、1,096 筆匯入，Read 均來自 library/alloc/src/io/read.rs，未解析數為零。40 項測試與 359 個斷言通過，313 檔嚴格型別檢查通過。這是來源條件解析，未執行 Miri，未新增 compiler TS 或重跑 Native AOT。

## 2026-12-18 · 標準庫內部路徑依賴與架構偵測巨集（已解決列出的匯入）

rustc_span/src/analyze_source_file.rs 的 LoongArch 分支經 std::arch 引用 is_loongarch_feature_detected。std 的清單以 path 指向 std_detect，該套件在多層子模組內用 features! 產生 #[macro_export] 巨集。現在從指定的 library 目錄循宣告的依賴載入清單，依實際路徑去重，內部套件不會成為使用端可直接引用的 crate。巨集匹配器接受分號和 => 分隔的 meta，並辨認只產生 macro_rules! 的規則。

實際標準庫測試在 ARM64 和 x64 均能循 std::arch 找到偵測巨集，也確認不能直接使用 std_detect。另以條件旗標測試 x86、LoongArch64 的 core_arch 萬用匯入、LoongArch 的偵測巨集及 rustc_fs_util/src/lib.rs 在 WASI p1 的 OsStrExt。這些是分支解析測試，未提供額外 CPU 的完整 ABI 設定或執行測試。

相關測試共 169 項、1,973 個斷言通過。313 檔嚴格型別檢查通過。兩架構各重建 43 個完整 TS，輸出與 2,234 筆診斷未變，output/tsconfig.json 的 225 個對應路徑均存在，未重跑 Native AOT。

Linux 九組稽核合計涵蓋 2,277／2,277 檔，均無未解析匯入。Windows ARM64 與 x64 分別從 rustc_driver 入口走訪 1,881 檔，均無未解析匯入。入口不包含 GCC 建置工具與 lang_tests，因此 Windows 整樹原有的三筆 Unix API 診斷仍保留。

## 2026-12-18 · 公開萬用匯入供本地實作使用（已解決型別查找）

rustc_middle/src/ty/relate.rs 的 pub use rustc_type_ir::relate::* 已經在匯入索引中提供 Relate，但產生 TS 時只查私有萬用匯入。現在查找本地型別與記錄使用位置時會納入所有可見性的萬用匯入，保留公開再匯出。測試驗證同一個 trait 可供本地 impl 使用與對外轉送、錯誤方法簽名會被拒絕、同名衝突和具名匯入優先順序。

ARM64 和 x64 重建後都通過 Relate 與 rustc_trait_selection/src/traits/mod.rs 的 PredicateObligation 查找，分別停在 impl 方法屬性和欄位生命週期。各 43 檔完整 TS，輸出樹未變，2,234 筆診斷中只有這兩筆改變，未重跑 Native AOT。

128 項測試、2,315 個斷言與 313 檔嚴格型別檢查通過。

## 2026-12-18 · 萬用匯入型別別名的生命週期（已解決）

rustc_trait_selection/src/traits/mod.rs 透過 rustc_infer::traits::* 引入 PredicateObligation<'tcx>。查詢結果在使用端重新綁定，翻譯器因此誤讀正在產生的 TS，把空的循環載入結果當成型別定義。現在別名和結構共用來源驗證，追到實際匯出端後才判斷是否保留生命週期。測試查驗 import type、使用端型別參數、tsconfig 路徑及對應 .d.ts 的生命週期槽，並拒絕多餘的參數。

26 項測試、424 個斷言及 313 檔嚴格型別檢查通過。兩架構都通過該欄位，下一處是把 FulfillmentError 的固有實作當作 trait 匯入。各 43 個完整 TS 的輸出樹不變，2,234 筆診斷只改變一筆，未重跑 Native AOT。

## 2026-12-18 · 區分本地 trait、匯入的實作型別與固有實作（部分解決）

翻譯器原本把 impl 後第一個短名一律當成外部 trait。現在可以把本地簡單 trait 套用在匯入的型別上，並在整個模組解析後比對方法名稱、接收者是否可變、參數與回傳型別。trait 放在 impl 之後也能處理。未完成的提供端只需型別時使用 import type，測試確認沒有執行期匯入。

rustc_trait_selection 的 FulfillmentError、rustc_middle 的 Adjustment 等已改由固有實作查詢，仍未翻譯泛型固有實作和 dyn 方法。rustc_target/src/json.rs 能辨認本地 ToJson，停在有回傳值的方法。rustc_data_structures/src/stable_hash.rs 能辨認本地 StableHashCtxt，停在 panic 呼叫。尚未支援完整的方法本體或泛型本地 trait。

兩架構各 43 檔完整 TS，輸出樹相同。2,234 筆診斷中 117 筆改變，仍有三筆來自標準 prelude 的 PartialEq 與 From。定稿後 18 項測試、279 個斷言及 313 檔嚴格型別檢查通過。未重跑 Native AOT。

## 2026-12-18 · impl 標頭的預設 trait 匯入（已解決查找）

impl 標頭現在查詢作用域的 prelude，要求名稱指向 trait 並核對產生的匯入路徑是否回到同一宣告。一般 use 不套用這項後備查詢。測試涵蓋自訂 prelude、停用隱含匯入、同名本地結構與明確 use。

ARM64 與 x64 分別核對 rustc_target/src/spec/tuple.rs、rustc_codegen_llvm/src/debuginfo/metadata.rs 的 PartialEq，以及 rustc_infer/src/infer/unify_key.rs 的 From，均指向 Rust 2024 prelude 匯出的 trait。兩架構各 43 檔完整 TS 的輸出樹不變，2,234 筆診斷只改變這三筆，接著分別停在 TargetTuple、&Self 和不帶 self 的方法。25 項測試、215 個斷言與 313 檔嚴格型別檢查通過，未重跑 Native AOT。

## 2026-12-18 · impl 的引用與元組接收者（已解決匯入查找）

rustc_data_structures 的 obligation_forest/tests.rs 使用 impl<'a> super::ForestObligation for &'a str，stable_hash/tests.rs 使用 impl StableHashCtxt for ()。舊邏輯把 & 和 ( 當成需要匯入的名稱。現在讓型別解析器處理引用與元組，只為具名組成型別查找來源。支援以 impl 開頭的檔案，並讓實作內的私有萬用匯入只查詢使用到的名稱，避免載入無關的子模組。

測試涵蓋字串生命週期、空元組、元組內的匯入別名、缺失型別與未宣告的生命週期。33 項測試、589 個斷言和 313 檔嚴格型別檢查通過。ARM64 和 x64 各 43 個完整 TS，輸出樹不變。2,234 筆診斷只改變上述兩筆，接下來分別停在關聯型別 CacheKey 與 panic!，未重跑 Native AOT。

## 2026-12-18 · 內嵌模組轉送外部套件結構（已解決具名欄位結構的型別轉送）

rustc_codegen_cranelift/src/lib.rs 內的 prelude 透過 pub(crate) use cranelift_codegen::Context 轉送外部套件的結構。在純匯入的內嵌模組，現在可把具有具名欄位且無同名值或巨集的結構轉成 namespace 裡的 export type，連回鎖定套件的型別宣告。保留別名和生命週期、泛型順序。遇到單元結構、元組建構子或需要執行期實作的程式碼，仍需可執行的來源。

22 項測試、1,817 個斷言與 313 檔嚴格型別檢查通過。雙架構重建各 43 檔完整 TS，輸出樹不變。2,234 筆診斷只改變一筆，通過 Context 後遇到 ir::function::Function 中的保留字模組路徑。未重跑 Native AOT。

## 2026-12-18 · 外部型別路徑的保留字與 Unicode（已解決）

cranelift_codegen::ir::function::Function 中的 function 只出現在路徑字串。現在模組路徑按 Rust 識別字驗證，TS 宣告名稱另行檢查。測試確認 support/編譯/function 保留原文、別名 function 轉成 $function，並讀回 tsconfig 的路徑與生成宣告。

11 項測試、1,624 個斷言與 313 檔嚴格型別檢查通過。兩架構各 43 檔完整 TS，輸出樹未變。2,234 筆診斷只有 Cranelift 入口改變，接著遇到外部元組結構 Block。未重跑 Native AOT。

## 2026-12-18 · 外部元組結構的建構子可見性（已解決明確受限的欄位）

Cranelift 的 Block、FuncRef 與 Inst 是公開結構，內部 u32 欄位未公開。現在確認至少一個欄位限制建構子可見性後，可在純轉送的內嵌模組產生型別宣告。遇到附帶屬性而無法確認的欄位時，不以該欄位作為限制證據。所有欄位公開、空元組結構與公開元組型別欄位仍保留建構子需求。

35 項測試、2,021 個斷言與 313 檔嚴格型別檢查通過。雙架構各 43 檔完整 TS，輸出樹未變。2,234 筆診斷只有 Cranelift 入口改變，接著需要建置產物 inst_builder.rs。未重跑 Native AOT。

## 2026-12-18 · 翻譯與稽核共用 OUT_DIR 和巨集環境（部分解決）

原本只有匯入稽核能傳入 --out-dir 與 --macro-env。現在單檔、整樹翻譯及回呼稽核都從 sourceOptions 讀取相同選項。明確提供的外部套件生成結構可產生純型別宣告。推斷、發布文件與需要執行期提供端的項目仍不適用。本機缺少 Cranelift 的實際 inst_builder.rs，生成 trait 方法的 TS 實作也仍需處理。

測試以外部套件 include! 載入 GeneratedContext，ARM64 單檔和 x64 整樹輸出一致，移除目錄後會拒絕使用舊宣告。範例相似度 71.86%。ARM64 Bun Native AOT 編譯範例及含呼叫的測試均為 causes 0，呼叫報告 proven 1。Bun 與原生執行檔都驗證回傳同一物件。18 項測試、1,741 個斷言與 313 檔嚴格型別檢查通過。預設兩架構各重建 43 個完整 TS，輸出樹和 2,234 筆診斷均未改變。

## 2026-12-18 · 追蹤生成項目的實際來源（已解決）

先前查詢 InstBuilder::iadd 只看到呼叫 include! 的 builder.rs。現在解析結果和回呼稽核另列 generatedSource，保留本機生成檔位置或已驗證的發布文件範圍。別名、trait 方法與關聯型別也會沿用來源。實測 InstBuilder、iadd、iconst 和 return_ 均可追溯到 inst_builder.rs，x64 使用發布文件，ARM64 使用明確允許共用的文件。這些資料只供定位，仍缺少可翻譯的生成方法實作。

23 項測試、272 個斷言及 313 檔嚴格型別檢查通過。ARM64 和 x64 各重建 43 個完整 TS，輸出樹和 2,234 筆診斷均與前次一致。未重跑 Native AOT。

## 2026-12-18 · 泛型路徑沿父 trait 查找方法與關聯常數（已解決）

原本 T::method 只看直接約束。現在沿各層 trait 宣告模組解析匯入和別名，同一宣告去重，多個來源報歧義。巢狀函式的約束使用簽名外層的區塊匯入。明寫 <T as Child>::method 時仍只查 Child 自己宣告的項目。

抽樣比對 1,148 個候選位置，新增定位 EngineError::try_report_errors、HasAttrs::SUPPORTS_CUSTOM_INNER_ATTRS、IndexedVal::to_val，均加入 ARM64 和 x64 測試。95 項相關測試通過，擴充後的兩項測試另跑 15 個斷言通過。313 檔嚴格型別檢查通過。兩架構整樹各 43 個完整 TS 和 2,234 筆診斷，逐檔比對未改變，未重跑 Native AOT。方法 where 子句另外約束關聯型別的情況仍待處理。

## 2026-12-18 · 在 where 子句補充關聯型別的 trait 約束（部分解決）

rustc_metadata 的 LazyValue<T> 由 ParameterizedOverTcx 宣告 Value<'tcx>，decode 方法另外要求 T::Value<'tcx>: Decodable<M::Context>。現在先確認關聯型別來源，再從 impl 和函式的 where 子句收集同一接收型別的約束。每條約束都在其簽名作用域解析。兩種架構都能將 T::Value::decode 指向 rustc_serialize/src/serialize.rs。

明寫泛型引數時比對 token。省略時只採用沒有型別參數且 lifetime 寫法唯一的約束，尚未做完整 lifetime 或泛型推導。12 項測試、115 個斷言、313 檔嚴格型別檢查通過。

兩架構重建各 43 個完整 TS，輸出樹和 2,234 筆診斷逐檔比對未改變，未重跑 Native AOT。

## 2026-12-18 · 關聯型別與帶多項約束的通用實作（部分解決）

C::Key::try_recover_key 透過 QueryCache、QueryKey、QueryKeyBounds 提供 StableHash 和 Debug。兩個約束都符合且呼叫位置能看見 DepNodeKey 時，才採用方法宣告。通用實作的約束按宣告身分比對，支援重新命名、匿名匯入和 lifetime 參數。目前只接收單一型別參數、明確列出的無引數 trait 條件和可確認預設 Sized 的關聯型別。未選定特化實作。

ARM64 和 x64 的 execution.rs 及 incremental.rs 皆定位成功。16 項測試、141 個斷言及 313 檔嚴格型別檢查通過。兩架構各 43 個完整 TS，逐檔輸出和 2,234 筆診斷未改變，未重跑 Native AOT。ARM64 抽查 317 個泛型候選位置，直接定位增加兩處。其餘四處有三處透過巨集展開找到來源，另有一處在 instrument 屬性內。

## 2026-12-18 · 依位置解析屬性巨集與 derive 路徑（部分解決）

先前 cfg 掃描會丟掉一般屬性，導致已匯入的屬性巨集在使用位置無法追蹤。現在只額外保留含定位標記的有效屬性，區分 proc_macro_attribute、程序 derive 和宣告式 derive。支援 cfg_attr、清單中的多段路徑和區塊別名。巨集自訂參數仍需展開才能判斷，例如 instrument 內的 T::description() 仍未確認。

使用鎖定依賴在 ARM64、x64 各查四處，rustc_expand 和 LLVM builder 的 instrument 均指向 tracing-attributes 0.1.31，LLVM TryFromU32 指向本 crate 的 macros.rs，SSA Diagnostic 指向 rustc_macros。Diagnostic 需要 synstructure 的 decl_derive 展開。25 項測試、276 個斷言及 313 檔嚴格型別檢查通過。兩架構重建各 43 個完整 TS，輸出樹及 2,234 筆診斷未變。最後補上的宣告式 derive 辨識只影響位置查詢，未重跑 Native AOT。

## 2026-12-18 · 依 rustc 內建註冊表定位 derive 與屬性巨集（部分解決）

core 的內建屬性和 derive 可能使用相同的宣告形式。現在以巨集命名空間解析匯入、別名和 prelude，再對照 compiler 內 register_builtin_macros 的註冊表，只有 core 的 rustc_builtin_macro 宣告才可採用。缺少來源或不在兩張表中的直接註冊項目仍不判定種類。

LLVM coverageinfo/mapgen.rs 的 derive、七個標準 derive 及本地 TryFromU32 在 ARM64、x64 都能定位。另測同名遮蔽、停用 prelude、誤用巨集種類和註冊函式外的同名呼叫。14 項測試、243 個斷言、313 檔嚴格型別檢查通過。只改位置查詢，沒有產生新 TS 或重跑 Native AOT。

## 2026-12-18 · 泛型成員逐次稽核與屬性輸入（部分解決）

新增 --generic-members，按 token 收集檔案中宣告的泛型名稱，保留重複路徑的每次出現。舊抽查依檔案和路徑去重且限短名稱，兩組數字不能直接比較。使用與一般稽核相同的鎖定套件、標準庫、compiler-targets 及 intersection 測試入口，兩架構各有 682 處候選，663 處直接定位。其餘 19 處中有 13 處產生 59 個巨集展開位置，30 個已定位。

tracing-attributes 0.1.31 的 attr.rs 會解析 Field.value，expand.rs 會將 custom_fields 傳入 tracing::span!。三個 try_match_macro 函式的 T::description() 在兩架構均追到 Tracker 和 instrument 的來源。新查詢只提供簽名範圍內的宣告候選，沒有模擬任意程序巨集，若巨集丟棄輸入也不會誤列成已展開。

13 項測試、149 個斷言、313 檔嚴格型別檢查通過。Linux 九組設定重新稽核，結果與前版逐位元相同，合計涵蓋 2,277 檔。這次僅新增查詢與稽核，沒有新 TS 或 Native AOT 結果。

## 2026-12-18 · 巢狀項目巨集傳遞程式區塊（部分解決）

rustc_ast 的外層訪問器巨集把 V::Result::output 放在傳給另一個巨集的 block，引入 V 約束的 impl 直到第二層才出現。現在保留呼叫當下可見的文字巨集，根據匹配的內層規則還原方法，並核對帶標記和原始 token 的展開結果。另支援 ty 後接可選逗號參數及分號的重複語法。此處理限於直接傳入本地項目巨集的區塊。

ARM64 和 x64 逐次稽核各有 14 個樣板、72 個展開位置，72 個皆定位成功，含不可變和可變訪問器。另有 3 個屬性輸入候選和 2 個宣告標頭未直接定位。24 項測試、218 個斷言和 313 檔嚴格型別檢查通過。兩架構各重建 43 個完整 TS，輸出與 2,234 筆診斷逐檔相同，未重跑 Native AOT。

## 2026-12-18 · 宣告標頭內的泛型作用域（部分解決）

原先只在函式簽名和 trait、impl 主體收集泛型。現在宣告尚未進入大括號時也讀取約束，並追蹤 struct、enum 和 union 欄位的參數。Cranelift issue-59326 的 F::F 和 rustc_public 的 T::T<'tcx> 都能定位原始 trait。

兩架構 --generic-members 各 682 處中有 665 處直接定位，14 個樣板展開 72 處皆成功，另 3 處為屬性輸入候選。21 項測試、255 個斷言和 313 檔嚴格型別檢查通過。前一階段巢狀巨集的 Linux 九組整樹稽核也已完成，與先前報告逐位元相同。本階段只改位置查詢，未重跑 Native AOT。

## 2026-12-18 · 跨模組巨集裡的泛型關聯型別（部分解決）

--generic-members 現在含一般關聯型別，兩架構各有 3,024 個候選。擴大抽查發現解構參數的括號會讓求解器簽名丟失前段，已修正。另保留 ::serde::Serializer 的絕對路徑，支援 ty 後面的冒號，並讓跨模組項目巨集保存泛型接收者的呼叫證據。

兩架構各確認 28 處 Deserializer、10 處 Serializer、6 處 FallibleTypeFolder 及原本被解構參數截斷的 Interner::Ty。27 項測試、297 個斷言、313 檔嚴格型別檢查通過。各重建 43 個完整 TS，輸出和 2,234 筆診斷逐檔相同，未重跑 Native AOT。synstructure 產生的方法簽名還需查詢外部 trait 的關聯型別。

## 2026-12-18 · 在 derive 呼叫端定位方法與 impl 的泛型關聯型別（部分解決）

synstructure 的 bound_impl 和 gen_impl 會產生方法或實作層級的型別參數。現在先核對最終 quote 與已註冊的處理函式，再用接收 crate 的匯入解析 __V::Result 和 __F::Error。測試中兩個 crate 的同一個 Provider 別名分別指向不同 trait。未使用的 quote 和需插值的限制不提供推測結果。

兩架構各有 3,024 個泛型候選，直接定位 2,968 處、53 個樣板的 2,658 個展開位置全部找到來源，另 3 處是尚未驗證展開的 instrument 輸入。genericCoverage 按原始碼位置分組，保留只有部分展開成功的樣板為未解決。25 項測試、301 個斷言及 313 檔嚴格型別檢查通過。前階段變更後的 Linux 九組稽核結果與基準逐位元相同。此階段僅修改查詢和報告，未重跑 Native AOT。

## 2026-12-18 · 屬性欄位傳入另一個巨集時的匯入來源（部分解決）

新增屬性欄位的靜態追蹤。由附帶參數的程序巨集入口找出 syn 輸入型別，檢查具名 Option 欄位、逗號分隔的項目、Expr 值及 ToTokens 引用，再沿傳入相同型別的函式查找 quote 內的絕對巨集路徑。最後依接收 crate 實際匯入查找巨集定義。沒有寫死套件版本、函式名和檔案位置。

兩架構各三處都能追到 tracing-attributes 0.1.31 的 attr.rs、expand.rs 以及 tracing 0.1.44 的 span 巨集。若欄位被捨棄、選錯欄位、另一個同名型別取代參數或目標是普通函式，測試確認沒有 forwarding 紀錄。尚未判定途中所有分支及表達式重寫，未改列為完整展開。13 項測試、161 個斷言、314 檔嚴格型別檢查通過。此階段僅查詢來源，無新 TS 或 Native AOT 結果。

## 2026-12-18 · 追蹤巨集規則的條件式匯入（部分解決）

巨集的 $crate 必須指向定義端，即使呼叫端替依賴改了名，或有同名模組。查詢現在分規則保留固定 use 的來源及可見性錯誤，追蹤 tt 轉交給同一 crate 的輔助巨集，並避免重複走訪循環。測試涵蓋分組、匿名匯入、cfg、同名遮蔽和跳過 quote 參數。

ARM64 與 x64 各三處屬性輸入都找到五筆可能的匯入。span 第 2、3 條各自引用 Callsite as _，valueset_all 第 27 條引用 debug、display、Value，皆定位到 tracing-core。實際選到哪條規則仍待確認。兩架構各 2,658 次樣板展開均已定位。17 項測試、199 個斷言及 314 檔嚴格型別檢查通過。本階段僅新增來源查詢，無新 TS 或 Native AOT 結果。

## 2026-12-18 · 未引入的絕對 crate 路徑（已解決）

在 no_core 下查詢 ::std 等單段絕對路徑失敗後，關聯成員查找曾把空前綴當作獨立的 :: 匯入，導致例外。現在只有具備接收者的路徑才會進入這一步。已用 Cranelift 的 mini_core_hello_world.rs 與明確替標準庫改名的測試確認，保留原有非法 use 的診斷。

## 2026-12-18 · 依實參追蹤巨集內匯入（部分解決）

新增依實際參數選擇第一條符合規則的查詢，跨 crate 重新匯出和轉交區塊時保留每個 $crate 的來源。原先最末 expr 會吞掉結尾逗號，讓 metadata 巨集重複選到同一條規則。現在區分結尾逗號、群組和閉包參數中的逗號，並回報循環。

使用 rustc_expand/src/mbe/macro_rules.rs 的 trace_span!("Matching arm", %i) 在 ARM64、x64 驗證。兩邊從 trace_span 第 7 條進入 span 第 3 條，定位 Callsite、debug、display、Value 並找到 tracing_core 的 metadata 第 2 條。這是直接呼叫的結果。三處 instrument 的參數還需要由程序巨集產生。4 項相關測試共 55 個斷言及 314 檔嚴格檢查通過。兩架構重建各 43 個 TS，輸出與未支援檔案診斷皆與先前相同，未新增 AOT 結果。

## 2026-12-18 · 由 quote 參數形狀辨識候選規則（部分解決）

追蹤預設初始化後由 kw 分支寫入的 Option<Expr>、iter 及 quote 的選配具名參數。遇到多次賦值或更早的未知比對規則便停止推測。ARM64、x64 各三處 instrument 均未傳 parent，依形狀對應 span 第 3 條。表達式插值及控制流程尚未完整展開，維持 2,968 處直接定位、53 處樣板定位和 3 處候選，2,658 次樣板展開均找到來源。

九組 compiler 匯入稽核與前次一致，合計涵蓋 2,277 檔。全套模組測試首輪 549 項通過，唯一失敗的 no_core 查詢已於 50a9fd8 修正，連同新對照案例重跑 19 項共 294 個斷言通過。314 檔嚴格檢查通過。此階段只增加查詢證據，未產生新 TS 或 AOT 結果。

## 2026-12-18 · 依呼叫位置查詢巨集內匯入（已解決直接呼叫）

位置查詢可直接讀取原始碼中的參數、文字作用域和區塊別名。修正被 cfg 關閉的區塊內呼叫及以 :: 起始的呼叫。ARM64、x64 的 trace_span 實測與手動提供參數的追蹤結果相同。兩架構各抽取 256 個未帶前綴的 find_attr! 位置，255 處直接呼叫都定位到 AttributeKind 的萬用匯入。其餘一處位於 find_attr_span 樣板，須依外層呼叫分別展開。9 項測試共 85 個斷言與 314 檔嚴格檢查通過，無新 TS 或 AOT 結果。

## 2026-12-18 · 巨集樣板內的具體呼叫和匯入（已解決 find_attr 樣本）

resolveMacroPathsAt 可選擇保留樣板展開後的巨集參數，逐次依呼叫端別名和參數解析匯入。新增按巨集名稱抽查的純 Bun 工具。ARM64、x64 各找到 257 個 find_attr! 位置，包含一處帶有 crate 前綴的直接呼叫。find_attr_span 樣板在 stability.rs 展開六次。每個架構共 262 次呼叫，262 筆 AttributeKind 萬用匯入皆定位到 rustc_attr_ir/src/data_structures.rs。測試涵蓋失敗的其中一個外層呼叫、未找到宣告的 use、無匯入的成功規則和遞迴呼叫。315 檔嚴格檢查通過。這個統計只確認匯入來源，尚未判定每個模式使用哪個變體。

## 2026-12-18 · 展開後的模式如何使用萬用匯入（已解決 find_attr 樣本）

保留 pat 與 pat_param 每次替換的位置和長度，依所在區塊與外層匯入解析單一、元組、具名欄位及 | 串接模式的最外層路徑。測試也發現 cfg 關閉的區塊若以 use 開頭，itemEnd 會越過結尾，連帶刪掉區塊外下一個 use。現在直接依區塊括號定位終點。

ARM64、x64 的 find_attr 稽核紀錄逐筆相同。各 262 次呼叫共辨識 269 條模式路徑，其中 7 條有前綴，全部可定位到 AttributeKind，共 152 種變體。尚未追蹤任意模式的內層綁定。位置查詢階段完整模組測試 551 項通過。加入樣板、稽核和模式案例後重跑相關 12 項與其他 8 個測試檔的 41 項皆通過，315 檔嚴格檢查通過。兩架構重建各 43 個 TS，檔案及 2,234 筆未支援診斷與基準一致，無新 Native AOT 測量。

## 2026-12-18 · 一般路徑查詢取得巨集引入的變體（已解決直接模式樣本）

resolvePathAt 依目標位置追蹤被捕捉的 token。規則比對保留原本拼寫，可分辨同名參數、遞迴轉交、分組和重複替換。若同一個參數被用於兩個不同列舉的模式，就不回傳單一宣告。兩架構各 263 個直接 find_attr 模式路徑透過 resolvePathAt 查到預期變體，另六個樣板展開由 resolveMacroPathsAt 驗證。新增真實 GPU lint、同名遮蔽及展開歧義測試。315 檔嚴格檢查通過，未新增 TS 輸出或 AOT 結果。

## 2026-12-18 · 由產生查詢清單的巨集追蹤回呼匯入（已解決四處呼叫）

原有樣板查詢可以定位個別 use，但從 rustc_with_all_queries! 呼叫點查詢時，四處都因缺少一般 macro_rules 規則而未解析。現在從既有的程序巨集解析結果取得具體參數，依當下的文字作用域或路徑選擇回呼，再從展開後各子模組解析一般 use、super、分組和 $crate 路徑。區塊別名不會帶到產生的子模組。

ARM64 與 x64 各四個呼叫都選到回呼。define_query_api 產生 332 個查詢模組，1,049 筆匯入包含 53 筆 ArenaCached。define_queries 的 4,981 筆匯入都能定位。另兩個回呼無 use。合併 find_attr 與 rustc_with_all_queries 抽查時，兩架構各有 266 次呼叫，6,292 筆匯入皆有來源，JSON 紀錄逐筆相同。上一階段模組測試 555 項通過，本階段重測相關 11 項共 155 個斷言與 315 檔嚴格檢查通過。此階段沒有新 TS 或 Native AOT 結果。

## 2026-12-18 · 屬性欄位的格式符號與輸出（部分解決）

從 syn 欄位的 Parse 追到格式列舉的具體變體與 ToTokens 分支，確認鍵名及值的引用後才記錄賦值 token。測試中輸入 %、輸出 ? 時會保留 ?，若輸出依賴未知插值則保留未確認狀態。ARM64 和 x64 各三處的欄位都得到 tracking = %T::description()。45 個斷言和 315 檔嚴格型別檢查通過。本階段無新 TS 或 AOT 結果。

## 2026-12-18 · 依屬性輸入重建接收巨集的呼叫（部分解決）

新增純 Bun 靜態重播。由來源中的預設 quote、字串到列舉的解析分支、ToTokens、函式名稱與排除參數清單，組出接收巨集的具體 token。追蹤欄位表達式時保留原本的比對內容。若輔助巨集捨棄參數或只將它交給 stringify!，不計為直接輸出。

兩架構各三處都重建出 target 為 module_path!()、層級為 ::tracing::Level::DEBUG、名稱為各自函式名的 span! 呼叫。第 3 條規則引入 Callsite，valueset_all 第 27 條引入 debug、display 和 Value。其第 1 條輸出中各找到一次 T::description()。完整泛型抽查仍維持 2,968 處直接定位、53 處樣板、3 處屬性候選。尚未執行完整程序巨集或證明所有外層分支。9 項測試共 127 個斷言及 315 檔嚴格型別檢查通過，無新 TS 或 AOT 結果。

## 2026-12-18 · 檢查屬性欄位的識別字重寫（部分解決）

沿函式參數追蹤已知為 None 的 Option，檢查 VisitMut 的識別字對照表與替換方法。已知不會進入的 Some 分支內，同名變數的 clone 不影響外層參數。若在傳遞過程中改名、覆寫或取走欄位，就停止重播。

Linux arm64、x64 各有 2,968 處直接定位與 53 處樣板，2,658 次展開均找到來源。三處 T::description() 都經過 IdentAndTypesRenamer，沿已檢查的同步路徑保留原名，各追到一次輸出與四個匯入來源。外層程序巨集回傳流程仍待驗證，因此三處繼續列為候選。8 項相關測試共 158 個斷言及 316 檔嚴格型別檢查通過。本次只改查詢，沒有新產生的 TS 或 AOT 結果。

## 2026-12-18 · 程序巨集正常回傳與備援輸出（部分解決）

先前只找到接收巨集的 quote，無法排除結果被丟棄。現在沿各自的呼叫鏈追蹤尾端表達式、立即執行的閉包、quote 插值、match 各分支與 surround 寫入回傳值的過程。若備援路徑遺失、參數不同或某個分支遺漏插值，停止重播。

Linux arm64 和 x64 各三處都追到 instrument_precise 和 instrument_speculative 兩條路徑，各自經過 gen_function、gen_block，四個同步 match 分支都含有原欄位。每處各有四個匯入來源與一次直接輸出。泛型樣板 2,658 次展開均找到來源。尚未證明不會提前回傳或遇到解析錯誤，三處仍列為候選。

8 項相關測試共 184 個斷言、317 檔嚴格型別檢查通過。前一階段的完整模組測試 556 項通過，1 項 query callback 測試超過預設 5 秒，改用 30 秒上限單獨重跑，50 個斷言通過。本階段只改查詢，沒有新翻譯產物或 AOT 結果。

## 2026-12-18 · 巢狀巨集的模式引數（部分解決）

原始碼位置查詢已能追蹤模式參數，巨集樣板內同樣的參數卻可能只查到呼叫方的同名變體。現在保留內層呼叫及引數位置，依每次展開使用的巨集規則和區塊別名定位。測試中，同一樣板的兩個呼叫分別由 Kind 與 Other 提供 Same、Tuple，停用的第三處不計。

Linux arm64、x64 各抽查 find_attr 和 rustc_with_all_queries，266 次呼叫、6,292 個匯入及 269 個變體均找到來源。7 項相關測試及 317 檔嚴格型別檢查通過。查詢變更沒有新增 TS 或 AOT 結果。

## 2026-12-18 · 巨集混合群組匯入（已解決）

在 compiler 內抽取含 use 的 macro_rules 名稱共 20 個，依呼叫拼寫擴大稽核。原本只看 use 的第一個 token 判斷來源，導致 declare_lint 同 crate 展開時無法解析群組內的 $crate。現在逐一保留每個葉節點的定義端與呼叫端，未展開的規則仍只列固定定義端匯入。

Linux arm64、x64 各 700 個位置中待查數從 210 降至 57，declare_lint 的 260 處都能解析。新增 918 個已定位匯入。其餘涉及 pats、provide_one 與 sty_debug_print，含未觀察到具體呼叫的樣板。6 項測試共 158 個斷言及 317 檔型別檢查通過。未變動 TS 產生器。

## 2026-12-18 · 位置查詢中的 macro_use 模組（已解決）

保留呼叫前各層已宣告的模組，依次核對真正啟用 macro_use 的模組與後續同名 macro_rules。修正跨檔案測試入口從 common 取得 pats 的位置查詢。Linux arm64、x64 各補回 24 處具體呼叫和 144 個匯入，20 個名稱的稽核剩 33 個位置待查。4 項相關測試共 26 個斷言及 317 檔嚴格型別檢查通過。未新增 TS 輸出。

## 2026-12-18 · 巨集區塊的局部模組（已解決）

sty_debug_print 在函式區塊內建立 inner，不能當成一般的子模組查找。依展開的模組本體建立隔離作用域，讓 self、super 和巢狀子模組都使用正確的父層。測試同一模組內兩次展開以及呼叫端已有同名模組。

20 個名稱的稽核在 Linux arm64、x64 各有 862 次已辨識呼叫和 2,324 個匯入全部定位。700 個原始碼位置中，另有 32 處樣板未追到呼叫，分別是 pats 29 處和 provide_one 3 處。7 項測試共 38 個斷言以及 317 檔型別檢查通過。無新增 TS 或 AOT 結果。

## 2026-12-18 · 文字作用域的巨集遞迴與範圍比對（部分解決）

在具體呼叫中追蹤同名遞迴，排除參數帶入的名稱、其他巨集尚未消費的 token 以及 cfg 移除的呼叫。共用詞法器將 ..= 表示為兩段，巨集的 tt 與固定運算子比對會一起處理。詞法器已移除空白，因此仍無法區分刻意以空格分隔的 .. 和 =。

Linux arm64、x64 的 provide_one 各 118 次都追到 DepKind，補回 54 個遞迴匯入。pats 各 24 次具體呼叫都選到有效規則。合計 862 次呼叫、2,378 個匯入找到來源，32 處樣板仍待逐點對應。9 項測試共 55 個斷言與 317 檔嚴格型別檢查通過。無新增 TS 或 AOT 結果。

## 2026-12-18 · 遞迴呼叫的原始碼位置（部分解決）

展開前標記樣板中直接寫出的呼叫，再比對完整的匹配模式及輸出樣板定位定義檔。稽核使用外層呼叫作為證據，避免重複計入匯入數。相同規則若有多個可能位置則留空。

兩架構 700 個位置各有 28 個樣板對回遞迴呼叫，剩下 4 處在 rustc_pattern_analysis/tests/common/mod.rs。6 項測試共 32 個斷言及 317 檔型別檢查通過。沒有新增 TS 輸出。

## 2026-12-18 · 呼叫端可見的輔助巨集（部分解決）

依外層呼叫的位置解析樣板直接寫出的輔助巨集。新增測試確認後續巨集可以覆蓋從其他模組引入的同名定義。加入 pat 及 complexity.rs 入口後，Linux arm64、x64 各 707 個位置中 31 處可透過外層呼叫定位，869 次具體呼叫及 2,420 個匯入均有來源。

剩餘一處位於 rustc_pattern_analysis/tests/common/mod.rs 第 375 行。上游樣本使用識別字索引，未觀察到數字索引的呼叫。另以原始巨集和 .0: true 參數測試兩個架構，皆達到該分支，六個匯入均找到測試宣告。這項測試不計入上游覆蓋率。兩項新增測試共 12 個斷言與 317 檔嚴格型別檢查通過。未變動 TS 輸出。

## 2026-12-18 · 自動尋找含匯入的巨集（部分解決）

手動列出 macro_rules 名稱會漏掉具名 macro、轉送巨集及回呼的產生端。新增 --import-macros，自動從 compiler 的 token 找出這些呼叫拼寫。具名巨集由宣告模組取得規則，讓 rustc_arena::declare_arena 的兩處呼叫都能定位 OsStr 與 Path。

Linux arm64、x64 各找到 30 個名稱、746 個位置。去除外層已計入的樣板呼叫後，715 次具體呼叫、8,454 個匯入和 269 個變體全部定位。35 處樣板由外層呼叫追到。missing 和 unobservedTemplates 都是 1，為前述數字欄位索引。盤點以拼寫為起點，仍不保證涵蓋所有別名或巨集產生的名稱。

13 項測試共 207 個斷言及 317 檔嚴格型別檢查通過。重新翻譯兩架構的整個 compiler，各 43 個檔案成功、2,234 個尚未支援，兩份輸出樹及錯誤清單皆與各自先前版本逐位元組一致。沒有變動的 TS 產物，未重跑原生 AOT。

## 2026-12-18 · 屬性巨集提前回傳（部分解決）

原本只看正常與備援的尾端表達式，可能把在前面已被丟棄的輸出當成匯入。現在另外檢查顯式 return 及 ?。根據 TokenStream 的來源、同步函式的簽名、最後一個呼叫的引數形狀、參數清單和對應的 syn 模式，判斷支援的分支是否會提前離開。無法判定時保留候選但不重播。新增的反例涵蓋解析前、跨函式傳遞時、產生輸出後的提前離開、其他輸入串流及未知的錯誤傳遞。

Linux arm64、x64 各三處 T::description() 的正常路徑都有五項檢查，備援路徑各兩項。各自仍追到四個匯入來源及一次直接輸出。泛型樣板 2,658 次展開均定位。未執行完整 syn 輸入解析，仍保留三處屬性候選。8 項測試共 217 個斷言以及 318 檔嚴格型別檢查通過。只修改查詢，未產生新 TS 或 AOT 結果。

## 2026-12-18 · 自動盤點巨集別名（部分解決）

先前只有已知拼寫的呼叫會進入查詢。現在 --import-macros 也會從群組匯入與跨檔案重新匯出收集別名，反向追蹤多次改名，忽略匿名匯入。測試涵蓋純轉送檔案、raw identifier 與函式區塊別名。動態組合的名稱仍無法只靠掃描取得。

Linux arm64、x64 重新盤點的結果各與原有輸出逐位元組一致，沒有新增上游呼叫。6 項測試共 25 個斷言與 318 檔嚴格型別檢查通過。只變更稽核，沒有新翻譯產物。

## 2026-12-18 · 展開區塊內的匯入與輔助巨集（部分解決）

從外層呼叫進入的查詢曾漏掉別名指向的內層巨集，也會把同引數、不同作用域的呼叫合併。現在為每層區塊保留匯入清單，支援晚於使用位置的宣告、不同區塊的名稱遮蔽及萬用匯入。模式引數也會沿著輔助巨集取得外層匯入。

Linux arm64、x64 的巨集稽核各定位 8,454 筆匯入與 269 個變體。去重後為 709 次呼叫，與原先的差額是 stability.rs 第 336 行的六次 find_attr，逐一核對均由 find_attr_span 外層呼叫涵蓋。仍有一個沒有上游實例的樣板。22 項測試共 290 個斷言及 318 檔嚴格型別檢查通過。尚需處理以 ident 轉成模式完整路徑的原始碼位置查詢。

## 2026-12-18 · 模式路徑末端的識別字（已解決）

stability.rs 的 find_attr_span 先取得 ident，再轉交 AttributeKind::$name 模式。先前六處直接查詢中，四處沒有結果，兩處誤指同名型別。現在保留轉送鏈與模式末段的位置。若識別字只作為前綴，不會套用末段的變體來源。衝突的展開仍不推定唯一答案。

Linux arm64、x64 分別在六處確認 Deprecated、Stability 和 RustcConstStability 皆指向 rustc_attr_ir 的 AttributeKind。另把巨集稽核的 269 個變體與原始碼引數逐一比對，每個結果都能配對到不同的原始碼位置，包括同一模式中的兩個 Doc。兩項測試共 21 個斷言及 318 檔嚴格型別檢查通過。未變更翻譯產物。

## 2026-12-18 · 帶模組路徑的輔助巨集（已解決）

先前盤點漏掉透過 tracing 巨集引入的 use。現在依呼叫端別名、外部 crate 絕對路徑或定義端 $crate 解析，並利用提供的相依套件原始碼反查外層巨集。enter_trace_span 與 parse_by_kind 合計補回 51 次呼叫、204 筆匯入。rustc_middle 的 define_query_api 也能沿著 with_no_queries 追完五層，保留原有 1,049 筆匯入。測試同時確認丟棄的引數不會引入名稱。

Linux arm64 和 x64 各盤點 797 處，760 次具體呼叫、8,658 筆匯入和 269 個變體均能定位。37 個樣板中有 36 個可從外層追蹤，rustc_pattern_analysis/tests/common/mod.rs 第 375 行的 pats 仍缺少上游呼叫實例。29 項相關測試共 378 個斷言、318 檔嚴格型別檢查通過。這階段未變更 TS 產物，未重測相似度或 AOT。

## 2026-12-18 · 巨集產生的子模組與輔助呼叫（已解決）

三個子模組用不同的別名綁定呼叫同一個輔助巨集時，先前錯用外層函式的別名並合併成一筆。現在共用 use 與呼叫的模組查找邏輯，進入子模組後只繼承其中的區塊匯入，去重時納入模組位置。回歸案例確認 self、super、稍後宣告的別名及外部重新匯出都能定位，缺少別名的第四個模組會回報未解析。

三項相關測試共 12 個斷言及 318 檔嚴格型別檢查通過。Linux arm64 和 x64 巨集匯入稽核的 JSON 各自與前版逐位元相同。未變更翻譯產物。

## 2026-12-18 · 同一展開中的巨集宣告和呼叫（已解決）

define_queries 同時宣告 for_each_query_vtable 並在查詢模組內呼叫 tracing::span。原本遇到內層巨集宣告就停用整條規則的呼叫追蹤。現在會跳過宣告本體，繼續解析外面的限定路徑。缺少 tracing 原始碼時明確回報 tracing::span。展開時的 4,096 次上限改按模組計算，避免後面的模組被前面的查詢耗盡額度。

提供鎖定版本的相依套件後，Linux arm64、x64 各在 664 個子模組補回 2,656 筆匯入，包含 span 的 664 筆和 valueset_all 的 1,992 筆。各架構共定位 11,314 筆匯入、760 次具體呼叫和 269 個變體。三項測試共 58 個斷言與 318 檔嚴格型別檢查通過。仍需追蹤 with_reduced_queries 轉交的 tracing::trace 呼叫。

## 2026-12-18 · 轉交表達式中的限定路徑與原始識別字（已解決）

with_reduced_queries 把包含 tracing::trace 的區塊放回展開結果。現在可沿用區塊作用域追蹤表達式中的限定路徑，交給 stringify 的引數則不會產生匯入。原先 r#type::read 被誤認為從 ::read 起始的絕對路徑，現在分隔符判斷和詞法器共用識別字檢查。

Linux arm64、x64 各補回 event 的 332 筆和 valueset_all 的 996 筆匯入。巨集盤點各定位 12,642 筆匯入，760 次具體呼叫均成功。單獨稽核 rustc_with_all_queries 的四次呼叫，在預設設定各有 10,014 筆匯入，移除 rustc_query_impl 的 debug_assertions 時各有 7,358 筆，均找到來源。子模組修正後完整測試 572 項通過，後續修改另跑 26 項測試共 208 個斷言與 318 檔嚴格型別檢查通過。未更動 TS 產物。

## 2026-12-18 · 屬性程序巨集備援解析器（部分解決）

parse_macro_input! 遇到錯誤可以直接回傳診斷。現在會核對 item 串流的來源，並從目前模組讀取自訂 Parse 實作，確認外層屬性、可見性、簽名、內層屬性、括號內容及回傳欄位的順序與來源。讀錯串流或緩衝區、未知解析器、錯誤簽名型別、提前返回及遮蔽輸入都會停止重播。

Linux arm64 和 x64 各三處 T::description() 均通過 token-body-parser 檢查，各定位四筆匯入和一次輸出。泛型樣板 2,658 次展開全部定位。仍需驗證具體簽名與選項是否能由解析器接受，三處維持候選。5 項測試共 199 個斷言及 318 檔嚴格型別檢查通過，未更動 TS 產物。

## 2026-12-18 · 重播前驗證具名函式簽名（已解決目前三處）

先前只讀每個參數的名稱和冒號，型別或回傳值缺損時仍會重播。現在以純 Bun 讀取具名函式的泛型、型別限制、參數、回傳型別及簡單 where 條件，必須消耗完整簽名才用參數名稱驗證排除清單。尚未涵蓋所有 syn 語法，未知的簽名保留為候選。

Linux arm64 和 x64 在 macro_rules.rs 第 609、686、742 行各得到 4、5、4 個參數，順序與名稱均符合上游。每處保留四筆匯入和一次輸出。泛型樣板 2,658 次展開皆能定位。6 項測試共 231 個斷言和 319 檔嚴格型別檢查通過。尚需檢查選項解析流程，未更動 TS 產物。

## 2026-12-18 · 屬性選項的關鍵字分支與欄位寫入（部分解決）

過去只要在 Parse 實作中找到寫入語句，就可能重播無法到達的分支。現在依輸入順序追蹤固定順序解析和 lookahead1 關鍵字迴圈，檢查預設欄位、重複寫入、逗號和回傳物件，保留清單中不合法的空項供檢查。若輸入在進入解析器前遭替換、其他分支可能搶先比對、目標分支提前返回，或回傳另一個物件，會停止重播。

Linux arm64、x64 各三處 instrument 都依序寫入 level、skips、fields，各有四筆匯入與一次輸出。2,968 個泛型位置直接定位，53 個樣板的 2,658 次展開全部找到來源。三處屬性輸入仍為候選，尚需驗證各選項內部的值解析器與實際輸出位置。6 項測試共 271 個斷言及 320 檔嚴格型別檢查通過。沒有變更翻譯產物。

## 2026-12-18 · 屬性字串和清單的值解析（部分解決）

先前搜尋整個解析器中的成功分支，可能漏看先匹配的規則或錯誤的輸入來源。現在依序核對關鍵字、等號、字串讀取及選中變體，並確認清單從同一個括號緩衝區讀取，結果直接回傳或由已驗證互異的識別字建立集合。測試範例也補齊等號及緩衝區的初始化，保留原先省略的兩種情況為反例。

Linux arm64、x64 在 macro_rules.rs 的三處輸入各自保留四筆匯入。6 項測試共 287 個斷言及 321 檔嚴格型別檢查通過。欄位清單內部的單一值解析和輸出位置仍需核對。未變更翻譯產物。

## 2026-12-18 · 屬性單一欄位值的選擇（已解決目前三處）

解析具名欄位時，依序確認標識符來源、等號、格式符號、表達式讀取，以及傳回的名稱、值和格式。格式符號依 Parse 選中的變體與 ToTokens 的輸出決定。若讀錯緩衝區、格式分支提前離開、使用其他輸入或回傳前覆蓋值，均不會重播。

Linux arm64 與 x64 的三處 instrument 各保留四筆匯入。欄位測試 251 個斷言及 321 檔嚴格型別檢查通過。尚需追蹤重播後的輸出位置，未更動翻譯產物。

## 2026-12-18 · 在屬性重播的輸出位置重新解析 trait 成員（已解決目前三處）

重播原本只有出現次數。現在保留選中規則的輸出、每次出現的 token 索引和重新解析的宣告來源。轉交途中進入巢狀項目或遇到同名型別時不繼承外層泛型。所有輸出位置都能定位到相同 trait 宣告，且呼叫及匯入來源都能定位時，稽核才會列為 attributeReplayed。部分成功仍列為 attributeCandidates。

Linux arm64、x64 各 3,024 處泛型查詢有 2,968 處直接定位、53 處樣板、3 處靜態重播，候選及未解析各為零。2,658 次樣板展開均有來源。逐一核對 macro_rules.rs 第 609、686、742 行，valueset_all 的第一條規則在 token 索引 19 產生 T::description()，皆指向同檔的 Tracker，每處四筆匯入均可定位。32 項測試共 629 個斷言及 321 檔嚴格型別檢查通過。這些是靜態重播結果，未執行原生程序巨集，未更動翻譯產物。

## 2026-12-18 · 直接呼叫的外部巨集及其輔助規則（部分解決）

原本只沿本地巨集查外部定義，漏掉直接呼叫。現在從路徑、區塊匯入、別名與萬用匯入收集外部候選，沿定義 crate 的輔助路徑檢查是否可能帶入 use，再依呼叫點確認來源。原始碼內 40 次同名本地 error 呼叫均未誤算為 tracing。模板中的外部呼叫由外層展開計入。

擴大盤點後找出 30 次 bitflags 和 13 次 quote 呼叫的解析缺口。函式、常數初始化區塊中的模組現在會保留其區域作用域，60 筆 super::* 均指向正確的呼叫檔。只產生變數綁定的巨集規則也會保留給呼叫查詢，內建巨集不會被誤當成缺少實作的 Rust 規則。

Linux arm64、x64 各定位 3,536 次具體呼叫、22,871 筆匯入及 269 個變體。仍有一個 pats 樣板沒有上游實例。114 項測試共 1,400 個斷言和 321 檔嚴格型別檢查通過。沒有更動翻譯產物。

## 2026-12-18 · 依賴重新匯出的輔助巨集（已解決）

外部巨集透過公開別名呼叫另一個套件的輔助巨集時，原本的候選搜尋會在 crate 邊界停止。現在每次以輔助巨集自身的定義端繼續追蹤。若路徑首段是區塊匯入的模組別名，也會在實際呼叫位置查詢，包括相鄰區塊的同名別名及串接的原始識別字。

Linux arm64、x64 各增加 36 次 parse_quote 呼叫，逐一確認從 syn 進入 quote，原本的紀錄完全一致。累計 3,572 次具體呼叫及 22,871 筆匯入均定位。5 項測試共 19 個斷言及 321 檔嚴格型別檢查通過。未變更翻譯產物。

## 2026-12-18 · 在原始測試 crate 驗證未使用的數字索引（已驗證）

新增位置查詢的 args 選項。現在沿用 complexity.rs 的測試入口、macro_use 文字作用域及原始 pat 和 pats 巨集，僅在記憶體把 .i: true 改成 .0: true。兩個架構都能精確對應到 common/mod.rs 第 375 行，四個名稱指向真實的 constructor.rs，兩個指向 pat.rs。重新查詢原呼叫仍只會選到識別字分支。另確認空參數回報未解析。

這取代先前使用簡化宣告的測試。測試引數不計入上游實際呼叫數，因此稽核的 unobservedTemplates 仍為 1。6 項相關測試共 42 個斷言及 321 檔嚴格型別檢查通過，沒有修改 compiler 或 output。

## 2026-12-18 · 規則查詢的多段巨集路徑（已解決）

無具體引數的規則查詢原先只跟進同一 crate 直接接收 tt 的單段輔助巨集。現在與外部巨集盤點共用固定路徑解析，支援零引數、多段路徑、原始識別字及跨套件重新匯出。查詢先把定義端的 $ 和 crate 合成 cfg 可辨識的路徑，避免停用分支帶入名稱。未代入的路徑和其他巨集尚未處理的輸入仍不會被當成確定呼叫。

116 項測試、1,408 個斷言及 321 檔嚴格型別檢查通過。外部巨集盤點改動後重跑九組 Linux 匯入稽核，共涵蓋 2,277 檔且均無語法失敗，報告與先前基準逐位元組一致。規則查詢另核對 arm64 和 x64 三處 instrument 均保留四筆匯入。未變更 TS 產物。

## 2026-12-18 · 追蹤程序巨集產生的 Symbol 匯入（已解決）

原先只記錄一般 quote 展開，位置查詢也會略過路徑中間的 ::。現在同時記錄完整的分段展開，重播時核對標記以外的所有 token，再用呼叫端的匯入規則解析。arm64 和 x64 各確認兩處 use super::Symbol 都指向 rustc_span/src/symbol.rs。缺少 CFG_RELEASE 時不回報已確認結果。

124 項相關測試共 1,552 個斷言通過，321 檔嚴格型別檢查通過。沒有修改 compiler 或 TS 產物，未重跑 Native AOT。query.rs 回呼旁的 _analyzer_hints 仍待驗證。

## 2026-12-18 · 回呼巨集附帶的模組匯入（已解決固定路徑）

原本只讀取回傳樣板的回呼巨集，漏掉後面行內模組的固定匯入。現在確認查詢引數可展開後，將這些匯入放進呼叫端的模組樹。保留可見性和群組匯入，略過動態路徑及未展開的串流。從定義端或模組層級的原始呼叫都能追到來源。替換成沒有索引的引數時不沿用舊結果。

九組 Linux 稽核涵蓋 2,277 檔。arm64、x64 的一般和單元測試入口各新增一筆，fallback 新增一筆，全部是 _analyzer_hints 的 super::*，來源均為 rustc_middle/src/queries.rs。扣除這五筆與對應的作用域和計數後，報告與原基準完全一致。

在 bb98bef 重現舊測試漏列的 56 次 maybe_into_query_key 規則選擇，改由展開結果的相異鍵型別驗證三個分支。141 項相關測試通過，補上呼叫端查詢後重跑 4 項共 93 個斷言通過，321 檔嚴格型別檢查通過。未修改 compiler 或 TS 產物，未重跑 Native AOT。

## 2026-12-18 · 盤點程序巨集及追蹤匯入插值（已驗證）

原先自動盤點只發現宣告式巨集和外部輔助巨集。程序巨集沒有可選的宣告式規則，原先即使查到匯入也會被判定為未定位。現在從已辨識的 syn 解析器、分段常數和回呼樣板發現候選名稱，沿別名追蹤，並在實際呼叫位置核對來源。缺少 CFG_RELEASE 時，單獨查詢仍將 symbols! 列為未定位。

從 compiler 的 2,277 檔檢查 252 個 quote、quote_spanned、parse_quote 或 parse_quote_spanned 呼叫，找到三處有明文 use 的位置。Linux arm64 和 x64 各新增 rustc_queries! 與 symbols! 兩次呼叫和這三筆匯入。每個架構累計 3,574 次具體呼叫、22,874 筆匯入及 269 個變體均定位。與上一份盤點逐筆比較，其餘紀錄相同。上游未用到的 pats! 數字分支仍算一個未觀察到的樣板。

動態路徑驗證使用測試目錄中的修改版 syn 解析器。位置查詢保留原插值鍵，在兩側標記範圍並核對完整展開，避免同名插值誤配。測試涵蓋不同呼叫端、重複項目、空集合、別名、停用分支及同名區塊巨集。這些測試資料未計入上游數字。

146 項相關測試、2,538 個斷言及 321 檔嚴格型別檢查通過。未變更 compiler 或 TS 產物，未重跑 Native AOT。

## 2026-12-18 · 逐檔核對匯入與呼叫端參數（已解決 LLVM builder 漏項）

之前檢查匯入位置只抽樣特定語法。新增 resolveFileImports 和 tests/import-position-audit.ts，從啟用中的實體檔案逐一定位 use、extern crate 的末段和別名。條件選擇後保留原始 UTF-16 索引。每檔只選一個目標，共用的測試模組以 complexity.rs 為入口。模組圖仍按各目標獨立檢查。

第一輪發現 rustc_codegen_llvm/src/builder.rs 兩處 std::fmt::Write 位在 with_no_trimmed_paths! 的引數中。現在從外層巨集開始沿著捕獲的 token 重播規則，保留原始和展開產生的區塊別名。兩處都能查到 core::fmt::Write，前綴 std 和 fmt 也可單獨查詢。巨集捨棄引數或重複產生不同來源時，不會推定單一宣告。

Linux arm64 的 2,264 檔確認 40,581 筆，x64 的 2,275 檔確認 40,584 筆，各含 712 個別名。兩份報告的位置與模組圖錯誤數皆為零。每份另列 48 個樣板位置，45 個屬於巨集盤點涵蓋的 21 個宣告式巨集，3 個位於 query.rs 和 symbols.rs 的 quote 樣板。這些位置的來源由具體展開判斷，未計入上述筆數。

整檔翻譯遇到的 retag.rs 診斷已確認能定位 Rvalue 和 WithRetag。剩餘問題是 matches! 對多種帶資料變體的表示。本次未改動 compiler 或 TS 產物，未重跑 Native AOT。

43 項相關測試、697 個斷言及 322 檔嚴格型別檢查通過。

## 2026-12-18 · 逐處反查 compiler 的匯入樣板（已驗證）

原本只比對巨集名稱，無法保證從每個匯入位置都能追到呼叫端。現在 import-position-audit.ts 加入 --expansions。群組匯入依名稱分別計數，宣告式巨集和 quote 樣板都沿實際引數核對。找不到具體呼叫的名稱列為 unobserved。有展開但來源未定位的紀錄列為 incomplete，指令會失敗。

修正以下反查問題。

- 保留產生函式的展開層數，讓函式裡的輔助巨集可以回到原始樣板。兩架構都追到 118 處 DepKind、2 處 DepTrackingHash 和 65 處 InlineAsmType 的萬用匯入。
- 區塊內的模組使用該次展開的內容。sty_debug_print! 生成的 inner 能查到 ty、TyCtxt 與 InternedInSet。另以不同區塊和外層同名模組驗證隔離。
- 輔助巨集依呼叫點的文字作用域選擇。complexity.rs 的 pat! 現在會帶入稍後宣告的 pats!。九組 Linux 稽核涵蓋 2,277 檔，arm64、x64 各增加七次呼叫、每次六個名稱，共 42 筆。移除這些新增紀錄與對應計數後，九份報告與上版相同。
- 跨 crate 反查會讀取啟用中的 extern crate。補上 GCC 後端經由 sysroot 引入的 find_attr!，兩種架構都能從 AttributeKind 的星號回查到 262 筆。

Linux arm64、x64 各有 48 處樣板指令、68 個匯入名稱。兩份逐位置報告一致，60 個名稱在 compiler 內的 8,316 筆展開均定位。其餘 8 個名稱均屬於 run_driver!，未計入 compiler 的展開數。將 ../rust/tests/ui-fulldeps/rustc_public 的原始測試檔放在暫存來源樹中，依各檔 extern crate 提供依賴，使用 2024 edition。arm64 的 35 檔共 41 次呼叫，x64 的 36 檔共 42 次呼叫，每次均反查到全部八個名稱。另核對兩種架構停用 unix 時的 flock/unsupported.rs 三個匯入。Windows 的 rustc_driver 入口各涵蓋 1,881 檔，無匯入錯誤。

兩架構的整樹暫存翻譯仍為 43 份完整檔案，TS 樹與 2,234 筆診斷逐一比對均未改變。生成的 tsconfig 有 225 條路徑，全部有對應檔案。ARM64 和 QEMU x64 的 Bun 均成功載入 67 個非宣告 TS 模組。tests/aot.ts 在 Bun、ARM64 Native AOT 與 QEMU x64 Bun 均印出 entry + case OK。ARM64 的 --explain=json 為 causes 0，這次沒有建置 x64 原生執行檔。

152 項相關測試及 322 檔嚴格檢查通過。補充測試另核對備援模組、匿名匯入、無 manifest 邊的重新命名、程序巨集插值與缺少依賴時的錯誤回報。

### 本版 compiler 匯入驗收

九組 Linux 設定的聯集合計 2,277／2,277 檔，無語法失敗或未解析的模組圖紀錄。這個數字包含本版依賴的鎖定原始碼、CFG_RELEASE 及經核對的 Cranelift 生成宣告。主設定 arm64 與 x64 各自核對 40,581 與 40,584 筆直接匯入。兩者皆未啟用的檔案只有 flock/unsupported.rs，已由備援設定覆蓋。兩份樣板逐位置報告完全相同。

模組測試 589 項通過，新增的備援測試另跑通過，其他八個測試檔 41 項通過，合計 631 項。最後再跑四個含增補斷言的案例，87 個斷言均通過。工作樹的 322 檔通過嚴格型別檢查。

這裡驗證的是目前 compiler 的匯入來源與已產生的 TS 路徑。完整檔案翻譯仍為 43／2,277，尚無法從翻譯後的 rustc 產出 Hello World 的 LLVM IR。Windows 驗證範圍是 rustc_driver 入口。先前 Windows 整樹額外工具和測試中的三筆 Unix API 匯入仍保留原始診斷。

### 2026-12-18 · Hello World 的可執行詞法片段

此處記錄早期的片段實驗。現行 `bun src/lexer-fragment.ts` 產生 [完整的 lexer](output/rustc_lexer/src/lib.ts)。當時從原始 rustc_lexer 只產生 `lib.partial.ts`。保留 7 個尚未實作方法的上游簽名，遇到這些分支直接拋出含方法名稱的錯誤。未引用的另外 8 個函式不輸出。片段含簽名對產物含錯誤分支為 61.50%。只保留成功路徑、不保留簽名卻另外補完整方法的初稿為 58.51%，未採用。這是獨立的片段建置，完整檔案計數不變。一般翻譯不接受這些缺少方法本體的 impl。

`bun tests/lexer-aot.ts < examples/hello.rs` 從標準輸入讀取實際檔案。ARM64 Bun 1.4.6 的直接 Bun.stdin.text() 在測試入口產生動態查找。以 new Response(Bun.stdin).text() 讀入，使用 `bun compile --no-script --explain=json tests/lexer-aot.ts --outfile /tmp/rc2ts-lexer` 實測 causes 0、unknown 0。ARM64 原生程式和 QEMU x64 Bun 1.4.5 均得到 17 個 token、45 bytes。另傳入含「中👩🏽‍💻」的緊湊範例，均得到 14 個 token、43 bytes。未測 x64 原生 AOT。

片段、詞法、翻譯、來源樹合計 26 項測試通過。另載本地 @types/bun 通過 63 檔 strict，對 build-imports 的 callee 加上字串註記以消除連鎖 TS7022。尚未進入 rustc_parse 的 token 轉換或 LLVM IR 產生。

### rustc_parse 的 UTF-8 原文切片預檢，未達相似度門檻

比較 compiler/rustc_parse/src/lexer/mod.rs 的 BytePos、Pos 匯入、Lexer 的 start_pos、pos、src 欄位與 impl 內的 src_index、str_from、str_from_to、str_from_to_end。這是四個取值方法的片段，沒有整檔分數。Rust 以 `self.str_from_to(start, self.pos)` 呼叫，並以 `&self.src[self.src_index(start)..self.src_index(end)]` 切片。三個 TS 候選都從目的地匯入 utf8、BytePos、str 與 usize。測試以 number 表示合法 BytePos，透過 Chars 檢查 UTF-8 邊界。相容層與測試不計入相似度。

| 候選 | str_from 的呼叫 | 相似度 | ARM64 causes | unknown calls |
|---|---|---:|---:|---:|
| A class | this.str_from_to(start, this.pos) | 46.32% | 0 | 0 |
| B class、區域 self | self.str_from_to(start, self.pos) | 48.48% | 0 | 0 |
| C interface、namespace | str_from_to(self, start, self.pos) | 52.23% | 1 | 4 |

暫存候選通過 Bun strict 和 ARM64 原生實跑。以非零來源起點 8、A中👩🏽‍💻! 驗證三種切片和六個錯誤位置。C 的一筆原因來自測試入口的輸入值，在入口明確轉為 String 後 causes 為 0，仍有 4 個未知呼叫。未測這三個候選的 x64。尚未寫入翻譯規則或產物。

單獨的片段有四個短方法，類別初始化、型別匯入、Rust 生命週期和位元組範圍語法佔比較大。建議沿用 B 的實例呼叫，連同真正使用這些方法的 next_token_from_cursor 等上游程式碼重新預檢，保留 60% 與 causes 0 的門檻。尚未驗證較完整版本能否達標。

### 2026-12-18 · D 的 Hello World 路徑預檢通過

D 保留 Lexer class 與 self 方法呼叫。最終候選的相似度為 **60.60%**（未四捨五入為 0.6059967205434528）。Bun strict 通過，ARM64 Bun 1.4.6 Native AOT 的 --no-script --explain=json 報告為 causes 0、unknown 0、guarded 0、proven 59。

比對 rustc_parse/src/lexer/mod.rs 的相關 use、六個 Lexer 欄位、mk_sp、next_token_from_cursor 的空白、識別字、一般字串、27 個標點及 EOF 分支、ident、cook_lexer_literal 的 Str 分支、四個取字串方法、symbol_from_to、cook_quoted 的內容切片與符號選取、nfc_normalize。兩側計入對應匯入，排除註解、空白與 Rust 屬性。相容層、詞法模組、AST 型別模組與測試碼另計。沒有計入完整診斷、轉義檢查或其他 token 分支。

初版 switch 為 54.41%、causes 7。改用交錯的數值鍵值陣列，在原 match 位置呼叫 lookup，依序找出相符的標點。回傳的 tuple 改用具名欄位。測試對每個帶資料的變體各自檢查 typeof 和 tag，避免 Bun 把其他數字分支視為物件。初測 60.59% 曾簡化 Rust 尾端的符號選取。恢復該段原文與 symbol_from_to，TS 也保留 suffix 的區域 string 綁定與條件分支後，得到上述最終分數。

用已提交的 rustc_lexer 片段、暫存的 AST 型別與手寫候選進行預檢。ARM64 Bun、ARM64 原生執行檔和 QEMU x64 Bun 1.4.5 的 token、位置與空白標記逐行一致。examples/hello.rs 產生 12 個非空白 token 和 EOF，來源起點 8 時，字串含引號範圍為 [33,48)，EOF 在 53。另驗證「中👩🏽‍💻」含引號為 20 bytes。x64 未建置原生 AOT。尚未整合通用翻譯規則，完整檔案數不變。查表版本每次會建立陣列，未測吞吐量。

### rustc_ast 的 token 資料片段

執行 `bun src/token-fragment.ts` 產生 output/rustc_ast/src/token.partial.ts。依上游宣告順序保留數字列舉，Tuple 型別把帶資料的變體分別對應到一至三個具名欄位。透過模組索引核對外部欄位來源，沿用既有結構和建構方法翻譯。未進入解析路徑的 InvisibleOrigin、Ident、AttrStyle、ErrorGuaranteed 只提供不透明型別。

以四份 enum、兩份 struct 與兩個 new 的原始 token 比對含 TS 匯入的輸出，相似度 64.32%。Bun strict 通過 68 檔，含三種應拒絕的變體組合。新增兩項測試通過。tests/ast-token-aot.ts 在 ARM64 原生程式和 QEMU x64 Bun 皆讀回「中👩🏽‍💻」與 18 bytes，ARM64 causes 0。尚未翻譯完整 token.rs。

### 採用 D，從上游來源重新產生語法分析器的詞法片段

`bun src/parse-fragment.ts` 依序驗證並寫入三個模組。rustc_lexer 61.50%、rustc_ast token 64.32%、rustc_parse lexer 60.51%。第三個分數含實際輸出目的地的相對匯入。從原始方法取得各分支、字串前後綴長度與欄位運算。測試另改動分號的目標變體和字串前綴長度，確認產物隨來源改變。

使用 README 的 Native AOT 指令，指定翻譯器產生的 output/tsconfig.json，ARM64 causes 0、unknown 0、guarded 0。省略設定時，本機 Bun 1.4.6 顯示三個檔案未載入型別，在測試讀取字串和識別字時有兩筆原因。ARM64 Bun、ARM64 Native AOT 和 QEMU x64 Bun 1.4.5 對兩份輸入的逐行輸出相同。七個測試檔共 39 項通過，strict 73 檔通過。測試包含非零起點、NFC、全部單一標點、覆蓋 span、無效字串和所有 UTF-8 切片端點組合。

目前是選定的片段翻譯，沒有處理完整 Lexer。符號以字串表示，Span 限根上下文，省略跳脫診斷與 lint。接下來需要組合 token tree 和處理分隔符。

### Token 的分隔符、標點判定和合併

擴充 token.rs 片段後相似度 61.18%。翻譯 Delimiter、open_delim、close_delim、is_punct 和 glue，從上游 match 的先後順序建立一次性查表，保留特定右側符號先於萬用分支的行為。雙欄位識別字的合併規則從上游 format! 取得字首。初版將閉包放進 Map，Bun 無法追蹤回傳物件，改存目標變體及字首。測試讀取不同形狀的變體時另以 in 確認欄位。

四項測試通過，包含 47 × 47 組標點配對、三種可見分隔符及識別字形成 lifetime。75 檔 strict 通過。使用 output/tsconfig.json 的 ARM64 Native AOT，tests/token-methods-aot.ts 與 tests/parse-aot.ts 均為 causes 0、unknown 0，與 QEMU x64 Bun 的輸出一致。位置合併限根上下文。尚未在游標中套用相鄰標點的合併。

### TokenStream、TokenTree 與同層游標

`bun src/stream-fragment.ts` 從 tokenstream.rs 取得 TokenTree、Spacing、TokenStream、初始空串流、TokenTreeCursor、DelimSpan 和 DelimSpacing 的選定宣告及方法。具名位置欄位透過 Pair 和 Quad 類別保留，分支可用 instanceof。這個宣告群組只允許每一種欄位數量有唯一的變體。Vec 一旦交給非空共享串流，原本的 builder 就不能再 push。尚未實作 Arc 的寫入時複製或跨執行緒同步。輸出為了單獨測試也匯出 TokenTreeCursor，Rust 模組索引中的原始可見性不變。

實際相似度 60.10%。最初物件加索引版本 causes 7。改為 class、以唯讀共享檢查代替凍結底層陣列後，tests/stream-aot.ts 使用 output/tsconfig.json 的 ARM64 原生 AOT causes 0、unknown 0，QEMU x64 Bun 與 ARM64 原生輸出同為 9 0 9 0。80 檔 strict 與三個測試檔 12 項通過。這次測試由建構子組出巢狀範例。仍需翻譯 rustc_parse 的遞迴呼叫，才能從 hello.rs 直接建立這個結構。

### 可重新賦值的 Token 建構子

在 tokentrees.rs 的遞迴預檢中，直接回傳物件的 Token.new 讓 Bun 無法追蹤 self.token 更新後的欄位。加入可選的具體 class 建構模式，要求 Rust 建構欄位與參數同名同序。僅 Token 啟用，保留 Token.new 呼叫。具名回傳欄位搭配此模式讓預檢的原因數由 15 降至 1，測試讀取 Literal 時以 tag 型別守衛代替額外的 in 檢查後清零。

token.rs 片段相似度 60.69%。80 檔 strict 和 15 項測試通過。ast-token、token-methods、parse 三個 ARM64 Native AOT 測試 causes 0，與 QEMU x64 Bun 結果一致。

### 從 Rust 原始碼遞迴建立 token tree

`bun src/tree-fragment.ts` 從 rustc_parse/src/lexer/tokentrees.rs 選取 lex_token_trees、lex_token_tree_open_delim 的正確配對路徑、bump、bump_minimal 和 calculate_spacing。翻譯 if let、迴圈帶值 break、相鄰標點合併和分隔符間距，沿用上游 Lexer 的方法呼叫。Token 與 TokenKind 的 PartialEq 比較必須取出 kind，直接比較整個物件會讓 EOF 間距判斷失敗。

初版 53.93%。保留陣列 tuple 的候選 60.13% 但 ARM64 Native AOT causes 24。採用具名欄位、具體 Token 和迴圈外的兩個結果變數。共用 Result 包裝的預檢為 59.26%、causes 1。此片段直接傳遞成功值，Err 拋出 SyntaxError，保留 Ok 和 Err 呼叫。省略來源地圖、診斷提示和復原，遇到多餘、錯配或未閉合分隔符即拒絕。最終片段相似度 60.62%。

84 檔 strict、8 個測試檔共 48 項通過。ARM64 Native AOT causes 0、unknown 0、guarded 0、proven 118。ARM64 Bun、原生檔和 QEMU x64 Bun 對 examples/hello.rs 及中文 emoji 範例一致，分別從樹中讀出 Hello, world! 和中👩🏽‍💻，字串結束位置為 40 和 41。測試以固定樹位置檢查範例，讀取器本身不依賴範例結構。仍需翻譯 TokenCursor、parser 和後續編譯階段。

### 從 Delimiter 還原開閉 token

翻譯 InvisibleOrigin、兩個 skip、is_delim 和 as_open_token_kind、as_close_token_kind。MetaVarKind 暫作不透明型別。直接 switch 使 token.rs 片段降到 55.51%。沿用 match 並把 glue 長串聯集模式保留為以 | 分隔的名稱，啟動時解析為數字，達 60.55%。以列舉物件動態取值會出現一筆原因，用 Map 對應後消除。涵蓋三組可見分隔符、ProcMacro 隱形分隔符、EOF 和原有標點合併。五項測試與 84 檔 strict 通過。token-methods 與 tree 的 ARM64 Native AOT causes 0，與 QEMU x64 Bun 結果相同。

### TokenCursor 逐層還原 parser 所需的 token

擴充 tokenstream.rs，包含 TokenCursor 的九個方法與 DelimSpan.dummy。從兩種 TokenTree 的 match 分支取得欄位、分隔符、間距和 EOF。以 Stack 存放父層游標，獨立於共享的 Vec。TokenStream.clone 共用唯讀內容。Pair 和 Quad 的 clone 只複製外層，尚未支援修改巢狀內容。InvisibleOrigin 的 MetaVarKind 仍為不透明型別。

初版片段 55.40%。恢復 public 簽名、具名型別、clone 和 unwrap 後達 60.16%。通用 mem.replace 動態欄位寫入產生 40 筆 AOT 原因。分拆壓入堆疊和更新 curr，並區分 Stack、Vec 及檢查 Token 類別後清零。處理關閉分隔符時，先將父層游標還原到 self.curr 再呼叫 curr()，消除最後一個 unknown。若堆疊內部狀態損壞而觸發 panic，這項賦值會比 Rust 提早發生。正常輸入不受影響。

最終 tokenstream.rs 片段 60.03%。86 檔 strict 和 8 檔 53 項測試通過。token-methods、stream、tree、cursor 的 ARM64 Native AOT 均為 causes 0、unknown 0、guarded 0。cursor 逐行讀出 12 個 token 與 EOF，在 ARM64 Bun、原生程式和 QEMU x64 Bun 對 Hello World 和中文 emoji 範例結果相同。另測跳過隱形分隔符、跳到同層結尾、父層查詢和修改上游間距與 span 的翻譯結果。既有的 c_or_byte_string 尚未翻譯，會阻擋 b、c 開頭的識別字。

### 修復 b、c 開頭識別字

rustc_lexer 會先由 c_or_byte_string 檢查兩個預讀字元和可選的字元常值回呼，再決定是否交給 ident_or_unknown_prefix。加入三欄位 match 的字元、萬用、Some 同名綁定和聯集模式翻譯。個別產生 byte 與 C 字串建構閉包時，mk_kind 呼叫出現一筆 unknown-callee。改為每個同名欄位共用一個泛型建構函式，維持原本的函式參數與呼叫位置。

rustc_lexer 片段 61.30%。重建五個片段，86 檔 strict 和 55 項測試通過。lexer、parse、tree、cursor 的 ARM64 Native AOT 均為 causes 0、unknown 0、guarded 0。ARM64 原生檔與 QEMU x64 Bun 對 b、c中文、emoji 與初階 byte/C 字串切詞結果相同。byte/C 字串僅完成 rustc_lexer 的普通雙引號分支，rustc_parse 尚未支援其常值。單引號和 raw 字串仍在未翻譯方法處停止。

### Parser 的 exp! 與預期 token 位元集合

`bun src/token-type-fragment.ts` 產生 rustc_parse/src/parser/token_type.partial.ts。選取 TokenType、兩個 ExpPair 結構、exp! 巨集及 TokenTypeSet 的 new、is_empty、insert、clear、contains。114 個 TokenType 依上游順序編號，以 bigint 保留 u128 位元集合高位。只轉譯目前這組單一識別字巨集比對和三種 helper。從 rustc_span/src/symbol.rs 的 symbols! 找出關鍵字和符號字串，於載入時建立 exp 表。上游 Pin 有兩條比對，第一條指定 KwMut，依序選取後面的 SymPin 不會覆蓋它。

初版將 token 與診斷類型分別指定，為 54.32%。保留 exp(tok, …)、exp(kw, …)、exp(sym, …) 的參數個數與規則，達 60.15%。三項測試共 382 個斷言，涵蓋所有位元與修改 Pin 第一條規則。90 檔 strict 通過，ARM64 Native AOT causes 0、unknown 0、guarded 0，與 QEMU x64 Bun 同為 fn sym 113 true。尚未翻譯迭代器與完整錯誤訊息。目前預期項目尚未整合進 Parser 的 check 和 eat。

### Parser 所需的 Token 識別字及關鍵字方法

將 Token::dummy、ident、lifetime、non_raw_ident 和對應判斷方法從上游轉成 Token class 成員。根據 Rust 的 match 區分一般識別字、NtIdent 及 lifetime。Ident 現在有 name 與 span，NtIdent 複製原有的 Ident，保留內層 span。區分 Normal、Raw、ForcedKeyword，尚未支援從原始碼產生所有這些變體。

初版跨過 Lit 宣告插入方法造成順序錯位，為 56.99%。同步調整兩邊的宣告順序，改用 this 及分開的 id、lt 配對函式後為 60.09%。這兩個呼叫位置刻意獨立，以免 Bun 合併兩組閉包。識別字和 exp.Fn 串接時也揭露兩種配對回傳物件欄位不同，現在共用 tok、kw、token_type 三個欄位，未使用的欄位為 undefined。token_type.rs 片段 60.03%。

92 檔 strict 與四個測試檔 23 項通過。identifier、token-type、cursor 的 ARM64 原生 AOT 皆為 causes 0、unknown 0、guarded 0。identifier 在 ARM64 原生程式與 QEMU x64 Bun 對 hello.rs 的結果一致。

### rustc_parse::Parser 初始化與 token 消耗

`bun src/parser-fragment.ts` 選取 parser/mod.rs 的 Parser 欄位、Recovery、ClosureSpans 及 15 個方法。初始化讀入第一個 token 再將 num_bump_calls 歸零。比對失敗保留預期項目，成功推進時清空，並追蹤上一個 token 和間距。EOF 的 dummy span 以當前 token 的 span 補上，不變更共享串流。Span 僅支援根語法上下文，尚未處理 capture_state、restrictions 或完整診斷復原。相等比較涵蓋目前翻譯的 token 和常值，未展開的 MetaVarKind 等不透明值仍依物件身分比較。

原生預檢最初 causes 39。通用物件比較會讓 Bun 假設物件可能在外部被改寫。以欄位比較取代後，另外在轉移 tuple 時驗證 Token、依 Rust 的複製語意重建 token，將兩種布林 match 分開編譯。保留角括號、閉包與函式狀態的初始宣告後，parser/mod.rs 片段 60.27%，token.rs 片段 60.02%。兩個檔案皆含匯入。

重新生成七個片段，96 檔 strict 及十個測試檔共 63 項通過。parser、token-methods、identifier、cursor、tree 的 ARM64 Native AOT 皆為 causes 0、unknown 0、guarded 0。parser 在 ARM64 Bun、原生檔與 QEMU x64 Bun 上讀取 hello.rs 結果為 main 12 43 44 50，中文函式名和 emoji 字串測資為 名字 12 46 47 50。測試呼叫 Parser 方法，尚未翻譯 parse_item 或產生 AST。

### Parser 讀取巨集參數的 token tree

從 parser/mod.rs 增加 parse_token_tree、clone_enclosing_delim、parse_tokens 與 CaptureState 的 capturing 欄位。一般模式跳過整組內容，捕捉模式逐個前進，兩者都消耗右括號並保留後面的分號。尚未翻譯屬性捕捉的替換紀錄。parse_tokens 遇到外層右括號或 EOF 即停止。片段含匯入相似度 60.29%。

ARM64 原生預檢起初 causes 6。把 clone 改成靜態呼叫的候選讓 tokenstream.rs 降至 59.71%，未採用。直接共用唯讀 tuple 會違反既有副本測試。最終 Pair 和 Quad 共用 cloneTuple 入口並各自建立副本，Vec.get 先檢查範圍，測試讀取常值時確認 value 欄位與 tag。原始 tokenstream 翻譯不變。

96 檔 strict、10 個測試檔 65 項通過。parser、cursor、tree 在 ARM64 Native AOT 都是 causes 0、unknown 0、guarded 0。ARM64 Bun、原生執行檔與 QEMU x64 Bun 對 hello.rs 均讀到 main、println、Hello, world!，另驗證中文名稱和 emoji。測試程式依序呼叫 Parser 方法並印出讀取結果，仍需翻譯 DelimArgs、巨集與函式語法樹及後續編譯流程。

### 語法樹的路徑與巨集參數

`bun src/ast-fragment.ts` 從 ast.rs 翻譯 Path、PathSegment、MacCall、DelimArgs 的欄位與選取的方法，並產生 MacCallStmt、MacStmtStyle、Stmt、Block、函式簽名與 Crate 等結構宣告。PathRoot 由上游 symbols! 取得。NodeId 採 newtype_index 的預設最大值作為 DUMMY_NODE_ID。未翻譯的欄位型別仍使用不透明宣告。只選取路徑及巨集節點的早期手寫候選為 56.80%。含函式和區塊資料結構的生成版為 61.21%，在 MacCall.span 呼叫 entire 前確認 DelimSpan 後為 **60.23%**，AOT 的 unknown 由 1 降至 0。

`bun src/parser-fragment.ts` 加入 parse_delim_args、parse_delim_args_inner、clear_expected_token_types 和 approx_token_stream_pos。直接展開 tuple 檢查的初版為 58.79%。改用共用 Delimited 解構函式，保留惰性求值及 Ok(Box.new(args))，片段為 **60.46%**。缺少括號時記錄預期項目，外層以 SyntaxError 回報，尚未移植 unexpected_any 的診斷復原。

100 檔 strict 及 11 個測試檔 69 項通過。parser 測試 ARM64 原生 causes 0、unknown 0、guarded 0、proven 326。ARM64 Bun、ARM64 原生及 QEMU x64 Bun 都讀到 main、println、Hello, world!，呼叫範圍 [16,41)。中文名稱及中👩🏽‍💻 的呼叫範圍為 [13,42)。三種括號、巢狀參數及分號規則已測。MacCall 仍由測試組裝，下一步是由 stmt.rs 的 parse_stmt_mac 建立陳述式。

### Parser 建立巨集陳述式

`bun src/stmt-fragment.ts` 產生 stmt.rs 的 parse_stmt_mac 陳述式分支、mk_stmt 與 mk_block。stmt.rs 片段 62.03%。保留 Box.new 的泛型和 MacCallStmt 宣告，讓型別檢查涵蓋建立的物件。Parser.new 改用具型別的子類別建構子，讓其他檔案的 Parser impl 能沿用 self 呼叫。mod.rs 片段 60.17%。

ast.rs 增加 StmtKind、BlockCheckMode、Stmt 的分號方法和函式、屬性、區塊依賴的欄位。初版 59.23%。保留資料型別宣告並讓 variant 從標籤引數推論字面值型別。AST 和 token 都使用 value 時，整合後 ARM64 AOT 出現 20 個 causes，包含 stmt.kind.value.mac 後續操作。將 AST 變體改用 data 欄位後，ast.rs 片段 60.16%，parser 的 causes 0、unknown 0、guarded 0、proven 331。

103 檔 strict、12 個測試檔 72 項通過。ARM64 Bun、原生程式與 QEMU x64 Bun 在 hello.rs 及中文與 emoji 測資各產生一個巨集陳述式。測試仍負責把名稱轉成 Path、吃掉驚嘆號與分號、呼叫 add_trailing_semicolon 和 mk_block。parse_stmt_mac 保留分號給呼叫者，parse_full_stmt 尚未翻譯。範圍限於原始檔可見的括號，不含隱形 metavariable、屬性收集與巨集後接運算子的運算式分支，遇到不支援的接續語法會拋出 SyntaxError。

### 識別字解析與版次相關的保留字

`bun src/symbol-fragment.ts` 從 edition.rs 與 symbol.rs 翻譯 Edition、預設值、Keywords、保留字範圍、路徑例外及 Ident 方法。關鍵字按上游宣告順序建立索引，其他字串排在關鍵字之後。Span.edition 未指定時採用 DEFAULT_EDITION（2015）。目前直接讀檔的 Lexer 只產生根上下文 span，其他版次與原始識別字的測試使用手動建立的 token。尚未串接命令列版次或巨集展開上下文。

token.rs 加入 ident_of_kind_is_reserved 與 Token 的關鍵字判斷。實例回呼初版 59.68%，改用 Ident 靜態轉接函式、保留 bool 並分開處理識別字和配對的回呼。mod.rs 加入 parse_ident、parse_ident_common 和 ident_or_err。一般保留字在允許復原時寫入 ParseSess.diagnostics，禁止復原或 ForcedKeyword 則拋錯且不推進。非識別字目前只回報 SyntaxError，尚未移植完整的 expected_ident_found 建議與復原。

原生整合初測 causes 28。診斷物件改為持有 SyntaxError，將 Parser 的 Ok 與 token stream 分開，避免 Bun 合併識別字和 DelimArgs 回傳型別。Span.edition 顯式檢查可選欄位。最終 edition.rs 75.00%、symbol.rs 61.33%、token.rs 60.09%、parser/mod.rs 60.17%。107 檔 strict、13 個測試檔 75 項通過。parser、identifier 的 ARM64 原生 causes、unknown、guarded 皆為 0。hello.rs 及中文與 emoji 測資在 ARM64 Bun、ARM64 原生和 QEMU x64 Bun 結果相同。函式名和巨集名由 parse_ident 讀取，仍需翻譯 path.rs 以取代測試中的 Path.from_ident。

### 路徑分段與 Parser 前瞻

`bun src/parser-fragment.ts` 增加 look_ahead、check_path_sep_and_look_ahead 及 is_import_coupler。非零距離採用上游複製游標的一般分支，逐層複製位置並共用唯讀串流。尚未翻譯距離為 1 的快速分支。初測 59.99%，保留 debug_assert 訊息後通過。原生初測 causes 3，改以單一閉包工廠產生前瞻條件、檢查取出的 Token、以索引取得最後一段，最終 mod.rs 片段 60.03%。

`bun src/path-fragment.ts` 選取 PathStyle、八個 Parser 方法和 chain_span。一般識別字由 parse_ident 讀取，路徑關鍵字另走 non_raw_ident 分支。保留根路徑、:: 分段、::: 診斷和 ::{ 或 ::* 前停止的行為。只涵蓋無泛型參數的原始碼路徑，遇到泛型參數分支拋錯，不含巨集替換、單冒號及角括號復原。path.rs 片段 64.51%。`bun src/stmt-fragment.ts` 改從 path 的 Parser 繼承，stmt.rs 片段 61.97%。

113 檔 strict，14 個測試檔 79 項通過。parser ARM64 原生 causes 0、unknown 0、guarded 0、proven 387。ARM64 Bun、ARM64 原生及 QEMU x64 Bun 對 hello.rs、::std::println! 和 crate::模組::印出! 的輸出一致，含 emoji 的中文呼叫範圍為 [14,58)。這是路徑解析測試，尚未進行名稱解析或巨集展開。測試仍自行吃掉驚嘆號、分號及函式大括號。

### 由 Parser.parse_block 建立函式區塊

從 token.rs 選取一般原始碼的路徑起點判斷，不含已展開巨集的隱形路徑分支。原候選 59.99%，保留 Some 與 None 及縮短區域綁定後 60.04%。parser/mod.rs 加入 check_path、ForceCollect 與 Trailing，60.39%。`bun src/stmt-fragment.ts` 另產生 diagnostics.rs 的 AttemptLocalParseRecovery 列舉，片段 88.64%。

stmt.rs 現在由 parse_block 經 parse_inner_attrs_and_block、parse_block_common、parse_block_tail、parse_full_stmt、parse_stmt_without_recovery 和 parse_stmt_path_start 進入 parse_stmt_mac。測試程式不再讀取區塊內的語法。無屬性且沒有強制收集時，依 attr_wrapper.rs 的 collect_tokens 快速分支取閉包結果的第一個欄位。初版直接展開閉包為 59.60%，保留閉包範圍及 pub(super) 的方法可見性後為 60.14%。未翻譯屬性解析、巨集替換、完整錯誤復原、項目與非巨集運算式。只接受空陳述式與受支援的巨集陳述式，顯式要求收集時拋錯。測試程式仍處理 fn、名稱和空參數，尚未進入 item.rs。

原生初測 causes 6。讓 StmtKind 的空變體和帶資料變體都具有 tag、data，測試中將處理單一陳述式的函式與迴圈分開，驗證 PathSegment 型別。ast.rs 片段 60.29%。114 檔 strict、14 個測試檔 82 項通過。parser ARM64 原生 causes 0、unknown 0、guarded 0、proven 397。hello.rs 區塊 [10,44)，巨集 [16,41)，含分號的陳述式 [16,42)。ARM64 Bun、ARM64 原生與 QEMU x64 Bun 在 hello.rs、根路徑及含中文和 emoji 的五陳述式範例上結果一致。

### 共用逗號序列解析

`bun src/parser-fragment.ts` 從 parser/mod.rs 翻譯 SeqSep、expect 系列和 parse_paren_comma_seq 到 parse_seq_to_before_tokens 的呼叫鏈。以具名物件承接 tuple 的候選片段 59.26%。保留 PResult、FnMut、ThinVec 型別與 tuple 後 60.81%，原生 AOT 在 token_eq 讀取兩個 tag 時有 2 個 unknown-object。透過現有 check_noexpect 比較 token，最終片段 60.51%，ARM64 原生 causes 0、unknown 0、guarded 0、proven 409。

PResult 以成功值表示，失敗拋出 SyntaxError，尚未翻譯錯誤復原。測試涵蓋空清單、多個識別字、尾端逗號、缺逗號和錯誤括號。114 檔 strict、14 個測試檔 84 項通過。ARM64 Bun、ARM64 原生及 QEMU x64 Bun 在 hello.rs、根路徑及含中文與 emoji 的五陳述式輸入上輸出一致。測試入口已交給共用解析器處理空括號，仍自行處理 fn 和名稱，遇非空函式參數會拒絕。尚未接上 function.rs 的 parse_fn_params。

### 泛型起點和複合運算子拆分

從 token.rs 的 break_two_token_op 讀出所有拆分規則，保留 Rust 模式字串並在模組載入時轉為數字查表。直接展開為帶 K 前綴的陣列只有 58.77%，保留模式後片段 61.57%。列舉以動態鍵查找使原生 AOT 有一個 unknown-object，改為 Map 後消除。parser/mod.rs 加入 break_and_eat 和 eat_lt，片段 60.82%。只在拆 ASCII 運算子時使用一位元組的 start_point。名字後的 <<= 可依序拆出兩個 <，保留各自的 UTF-8 位置與游標狀態。

114 檔 strict，4 個測試檔 31 項通過。ARM64 原生 causes 0、unknown 0、guarded 0、proven 425。QEMU x64 Bun 的 hello.rs 結果一致。此步僅檢查泛型起點，還沒翻譯泛型參數。

### 無泛型、無契約和無 where 子句的函式宣告

`bun src/generics-fragment.ts` 翻譯 generics.rs 的 parse_generics、parse_contract、parse_contract_requires、parse_contract_ensures、parse_where_clause 及 parse_where_clause_common。只選取缺省分支，遇到泛型、路徑分隔符、契約或 where 會拋出 SyntaxError。尚未支援泛型參數、契約運算式和 where 條件。測試驗證名字後的空泛型範圍和括號後的空條件範圍皆使用前一個 token 結束的位元組位置。

最初片段 49.51%。改由 src/parser.ts 共用匯入，檢查上游模組解析位置，保留 ThinVec.new() 和 PResult，以 this 直接呼叫，片段 60.71%。相似度只計產生的 generics.partial.ts。共用 Some 和 Box.new 使原生推論混合 token 與 AST，causes 3。解析器使用獨立的 Some 和靜態 Box.new 後 ARM64 原生 causes 0、unknown 0、guarded 0、proven 437。118 檔 strict，15 個測試檔 89 項通過。ARM64 Bun、ARM64 原生與 QEMU x64 Bun 在 hello.rs、根路徑和中文 emoji 範例結果一致。測試入口仍負責依序呼叫各解析方法。

### 函式回傳型別

`bun src/ast-fragment.ts` 加入 FnRetTy、部分 TyKind、FnPtrTy、UnsafeBinderTy 和 TyAlias，片段 60.21%。`bun src/ty-fragment.ts` 產生 ty.rs 片段 64.70%。由 parse_ret_ty 建立缺省回傳型別或呼叫 parse_ty_common，支援 ()、!、_、括號及巢狀 tuple。僅為語法解析，尚未驗證型別或翻譯路徑型別、指標和錯誤復原。冒號與胖箭頭在可復原位置先報錯。FnRetTy.Default 的位置為右括號結尾，顯式 () 則有自己的 Ty 和完整範圍。

整合原生初測 causes 145。型別陣列和陳述式資料共用欄位會令 Bun 失去物件形狀資訊。區分 TyKind.arg、FnRetTy.ret 和 StmtKind.data，檢查 tuple 陣列、明確建立 Span 欄位，讓共用逗號清單使用同一個閉包入口。非空函式參數仍會報錯。測試入口驗證回傳型別範圍，ARM64 原生 causes 0、unknown 0、guarded 0、proven 445。121 檔 strict、16 個測試檔 93 項通過。ARM64 Bun、ARM64 原生及 QEMU x64 Bun 在 hello.rs、根路徑、中文 emoji、顯式 unit 和巢狀 tuple 五組輸入上輸出一致。

### 函式修飾語與關鍵字

ast.rs 片段 60.37%，加入 Const、Safety、CoroutineKind、CoroutineMarker、ConstItem、TraitAlias 和 Extern、VisibilityKind、Defaultness 的無資料變體。parser/mod.rs 從 59.87% 改為透過共用相容層匯入既有 Case、以 Span 查版本後 60.09%。支援 const 閉包與區塊的前瞻排除、async、Rust 2024 gen、safe 和 unsafe。顯式 extern 尚未實作，遇到時拋錯。只取未展開 token 的原始 span。大小寫復原限 ASCII，只記簡化診斷。部分 lexer 尚不接受 r#FN，測試直接傳入 Raw token 驗證解析器不會將它當成關鍵字。

原生 AOT 在修飾語和陳述式共用 data 時出現一個 unknown-object，改以 span 欄位保存修飾語位置後 causes 0、unknown 0、guarded 0、proven 463。123 檔 strict、4 個測試檔 24 項通過。五組輸入在 ARM64 Bun、ARM64 原生與 QEMU x64 Bun 結果一致。

### 解析函式宣告與本體

`bun src/function-fragment.ts` 翻譯 function.rs 的 parse_fn、parse_fn_front_matter、parse_fn_decl、parse_fn_params 與 parse_fn_body，片段 65.06%。parse_fn 以具名欄位傳回 ident、sig、generics、contract 及 body。簽名與區塊使用不同範圍，分號原型會延長簽名，進入區塊後用 finally 還原 in_fn_body。測試入口只呼叫一次 parse_fn，目前仍由測試提供自由函式設定和繼承可見性，尚未接上 item.rs。非空參數、屬性、巨集替換和大部分錯誤診斷仍未翻譯。測試函式內失敗路徑時發現數字字面值會先在部分 lexer 報錯，改用識別字運算式確認確實到達區塊解析器。

展開陣列呼叫 attrs.push 時原生 AOT causes 6。改成按順序逐項 push 後 causes 0、unknown 0、guarded 0、proven 468。126 檔 strict，17 個測試檔 101 項通過，含連續函式、簽名、原型與失敗還原測試。ARM64 Bun、ARM64 原生及 QEMU x64 Bun 五組輸出一致。hello.rs 的 fn 簽名 [0,9)，函式區塊 [10,44)，目前只取得巨集 AST。

### 函式項目起點

ast.rs 加入 ItemKind 的 Fn 分支，原為 59.92%。將 generics.rs 參照的 FieldDef 和相關欄位型別由不透明宣告換成上游結構後為 60.67%。parser/mod.rs 片段 60.41%，支援繼承可見性與普通 pub，遇 pub(crate) 等限制路徑先拒絕。function.rs 的 check_fn_front_matter 支援區分大小寫的 fn、單修飾語及兩個修飾語前瞻，片段 60.23%。尚未翻譯外部模組、async gen 區塊、trait 和 impl 的排除分支，這些輸入會在後續解析失敗。

新增回呼使原生前瞻呼叫有一個 unknown-callee。共用閉包入口後 ARM64 原生 causes 0、unknown 0、guarded 0、proven 483。126 檔 strict，17 個測試檔 102 項通過，五組跨架構輸出一致。

### 從整份檔案建立 Crate AST

`bun src/item-fragment.ts` 在 item.rs 的多個 impl 區塊中翻譯 parse_crate_mod、parse_mod、parse_item、parse_item_、parse_item_common、parse_item_kind 和 parse_defaultness，片段 62.99%。由上游設定自由函式的 FnParseMode，建立 ItemKind.Fn、Item、ModSpans 和 Crate。測試入口不再建立可見性或逐一解析函式。hello.rs 的根模組範圍和 main 項目皆為 [0,44)，額外消耗 EOF，使 bump 次數從 11 增至 12。空檔案得到空項目陣列，文字尾端有未支援項目時拒絕整份輸入。

目前支援無屬性的自由函式與分號原型。強制收集 token、限制可見性、顯式 default 或 final、非函式項目及大部分錯誤復原尚未實作。測試仍直接建構 Lexer 和 Parser，尚未翻譯 rustc_parse 的來源檔載入流程。這個 AST 仍包含 println! 巨集呼叫，尚未展開。

原生 AOT 初測 causes 3，均來自測試讀取回傳型別。先以 lo 欄位區分 Span 與 Ty，再檢查 tag 及位置，ARM64 原生 causes 0、unknown 0、guarded 0、proven 500。129 檔 strict，18 個測試檔 106 項通過。ARM64 Bun、ARM64 原生及 QEMU x64 Bun 六組輸出一致，新增的雙函式案例包含 pub 函式、顯式 unit 回傳和兩個不同巨集。

### 來源檔正規化與 UTF-8 位置

`bun src/source-file-fragment.ts` 翻譯 rustc_span/src/lib.rs 的 SourceFile 片段，相似度 60.39%。解析器測試從標準輸入建立 SourceFile，移除開頭的 BOM，把 CRLF 轉成 LF，保留單獨的 CR。以 UTF-8 位元組記錄移除位置和累積差值，支援原始與正規化位置雙向查詢。bytepos_to_file_charpos 以 Unicode 純量值計算字元數，拒絕落在多位元組字元內的位置。

直接繼承 Array 並操作 Buffer 時，ARM64 原生整合測試出現 136 個 causes。改用包裝陣列、字串切片、Buffer.byteLength 和 replaceAll，將靜態常數轉為 getter。結果 causes 0、unknown 0、guarded 0、proven 531。133 檔 strict，19 個測試檔 109 項通過。七組輸入在 ARM64 Bun、ARM64 原生與 QEMU x64 Bun 結果一致，包含 CRLF 加中文及 emoji。未測 x64 原生 AOT。

目前相容層只掃描多位元組字元並以檔名代表單一 crate 內的識別碼，尚未翻譯完整 analyze_source_file、行索引、雜湊和跨 crate 識別。下一步接入 SourceMap 的檔案讀取和註冊。

### SourceMap 讀取 Rust 檔案

`bun src/source-map-fragment.ts` 產生 rustc_span/src/source_map.rs 片段，包含 RealFileLoader.read_file、SourceMap.load_file、同一檔案 ID 查重、註冊和全域位置查詢。用 `bun tests/parser-aot.ts examples/hello.rs` 可透過翻譯的 SourceMap 解析磁碟上的檔案。沒有參數時仍接受標準輸入。測試入口仍自行建構 Lexer、Parser，下一步接 rustc_parse 的 new_parser_from_file。

第一版 45.72%，整合 AOT causes 120。保留上游 Arc、Result、checked_add 和 borrow 呼叫，翻譯 lookup_source_file、lookup_byte_offset 和 lookup_source_file_idx，最終片段 60.23%。Bun.argv 解構和 Buffer.from 即使在單獨讀檔測試通過，加入解析器後仍產生未知呼叫。改用 process.argv、Bun.file 和 Response。還原 Response 消耗的 BOM，僅遇到 U+FFFD 時檢查對應的 UTF-8 位元組，拒絕無效編碼並允許真正的 U+FFFD。MonotonicVec 獨立保存 SourceFile，避免和正規化位移向量的元素型別混合。

目前僅單執行緒本地路徑，無前綴重映射，檔案大小在讀入記憶體後檢查。136 檔 strict、20 個測試檔 113 項通過。ARM64 原生 causes 0、unknown 0、guarded 0、proven 562。七組路徑輸入在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 結果相同，未測 x64 原生 AOT。

### 詞法入口和 shebang

`bun src/parse-fragment.ts` 新增 rustc_lexer 的 strip_shebang（lib.rs 片段 60.20%）和 rustc_parse 的 StripTokens、lex_token_trees（lexer/mod.rs 片段 60.50%）。從上游 match 產生兩個 switch，讓 tokentrees 的 Lexer 子類透過靜態方法建立游標與實例，避免基底類別反向匯入子類別。初版 if 和三元運算子為 59.31%。#! 行以 UTF-8 長度定位，#! 後方第一個非空白 token 為左方括號時保留屬性。尚不支援註解和 frontmatter 本體，分隔符錯誤仍直接拋出。

137 檔 strict，20 個測試檔 115 項通過。ARM64 原生 causes 0、unknown 0、guarded 0、proven 572。八組檔案在 ARM64 Bun、ARM64 原生與 QEMU x64 Bun 輸出一致，新增帶中文、emoji 及 CRLF 的 shebang。

### rustc_parse 的檔案與字串入口

`bun src/parse-library-fragment.ts` 翻譯 rustc_parse/src/lib.rs 的 new_parser_from_file、new_parser_from_source_str、new_parser_from_source_file、source_file_to_stream 和 source_str_to_stream，片段 62.90%。ParseSess 持有 SourceMap。測試入口改由 rustc_parse 建立解析器，檔案與記憶體字串得到相同 Crate AST。沒有 token 時依照 source_file.end_position() 設定 EOF，涵蓋同一個工作階段內的空檔案、純空白與只有 shebang 的檔案。I/O 錯誤直接拋出，尚無上游的檔名建議、錯誤 span 標示和外部來源補載。

140 檔 strict，21 個測試檔 119 項通過。ARM64 原生 causes 0、unknown 0、guarded 0、proven 574。八組檔案在 ARM64 Bun、ARM64 原生和 QEMU x64 Bun 輸出一致。

### rustc_interface 的 parse 階段

`bun src/passes-fragment.ts` 從 rustc_interface/src/passes.rs 翻譯 parse 的檔案和記憶體字串分支，片段 60.85%。使用 `bun tests/passes-aot.ts examples/hello.rs` 可走 Session → parse → new_parser_from_file → parse_crate_mod，印出 main 和範圍 [0,44)。Session 相容層只提供這條路徑所需的輸入、計時和空的命令列屬性，未翻譯完整 rustc_session。非空 -Zcrate-attr 直接拒絕，尚無 doctest、巨集展開或 IR 產生。

原生 AOT 起初因非同步回傳後存取 krate.items 有 3 個 causes。Crate 使用宣告合併保留欄位初始化並提供類別檢查，ast.rs 片段 60.06%，item.rs 片段 63.14%。145 檔 strict，22 個測試檔 122 項通過。ARM64 原生 parser 和 passes 兩個入口皆為 causes 0、unknown 0、guarded 0，proven 分別為 574 和 552。八組檔案在 ARM64 Bun、ARM64 原生與 QEMU x64 Bun 的項目名稱和範圍相同。

手動檢查 ../rust/library/std/src/macros.rs 的 println 定義，source_str_to_stream 已能將完整 macro_rules! println 區塊讀成四個頂層 token tree，主體八個 token tree。下一步需接 rustc_expand 的宣告式巨集解析、比對及轉錄。

### 宣告式巨集的規則位置表

`bun src/mbe-fragment.ts` 翻譯 rustc_expand/src/mbe.rs 的 KleeneOp、KleeneToken、SequenceRepetition、Delimited 和五種 TokenTree（60.19%）。`bun src/macro-parser-fragment.ts` 翻譯 macro_parser.rs 的 MatcherLoc、count_metavar_decls 和 compute_locs（61.89%）。遞迴呼叫傳回下一個變數編號，保留上游對深度、分隔符、重複入口和結束後位置的計算。

初版以不同長度元組和物件陣列儲存變體，ARM64 AOT causes 10。改用相同欄位排列和獨立 payload，位置表以有邊界檢查的 Locs 保存，初始測試 `tests/mbe-aot.ts` causes 0、unknown 0、guarded 0、proven 49，ARM64 原生及 QEMU x64 Bun 位置標籤相同。152 檔 strict，23 個測試檔 125 項通過。這一步以手動建立的規則測試，尚未比對實際呼叫。片段類別目前僅支援 tt，不含 MetaVarExpr。

### 從標準庫讀取巨集規則

`bun src/quoted-fragment.ts` 翻譯 rustc_expand/src/mbe/quoted.rs 的 parse_one_tt、parse、parse_delimited、parse_tree、parse_dollar_ident、parse_metavar_decl 與 parse_sep_and_kleene_op，片段 63.05%。支援 tt 宣告、變數引用、$crate、可見分隔符及 *、+、?，可保留分隔符和中文變數的 UTF-8 位置。尚未支援其餘片段類別、不可見群組、功能閘門、MetaVarExpr 與錯誤復原。測試入口目前自行消耗規則間的箭頭與分號，尚未實作呼叫匹配和轉錄。

使用同一版標準庫時可測試實際巨集定義。macro-source 以 Rust token 的範圍取出頂層宣告，保留規則原文，未複製整個 library 目錄。

```sh
bun src/macro-source.ts ../rust/library/std/src/macros.rs println > /tmp/println.rs
bun tests/quoted-aot.ts /tmp/println.rs
```

實際 println 有兩個規則，第一個 matcher 為 Eof，第二個為 Sequence、MetaVarDecl、SequenceKleeneOpNoSep、Eof。初版整合 AOT causes 11。改用具名回傳欄位、共用遞迴閉包入口、檢查 DelimSpan 與 Pair，macro_parser.rs 片段 60.67%，parser/mod.rs 片段 60.36%。158 檔 strict，24 個測試檔 130 項通過。恢復原有 parser.look_ahead 後重跑規則測試 5 項通過。ARM64 原生 quoted 入口 causes 0、unknown 0、guarded 0、proven 433。標準庫 println 和自訂 forward 在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 的規則摘要一致。

### 編譯函式式宣告巨集的規則（部分解決）

`bun src/macro-rules-fragment.ts` 從 macro_rules.rs 翻譯 compile_declarative_macro 的函式式分支，依序解析左右側、檢查分隔符並建立 matcher 位置。測試入口仍自行讀取宣告頭與組合 MacroDef，直接回傳 MacroRulesMacroExpander，省略 SyntaxExtension 包裝。錯誤以 SyntaxError 中止，尚未支援完整診斷、屬性與 derive 分支，也還沒拿呼叫參數比對或展開規則。

保留 check_emission 呼叫後通過相似度門檻。兩處呼叫 entire 時原生分析無法確認 DelimSpan，將檢查集中到共用函式後 causes 從 3 降至 0。片段相似度 macro_rules.rs 60.10%、ast.rs 60.39%、rustc_parse/lib.rs 63.29%。測試中刻意縮短上游錯誤訊息會降至 59.79% 並觸發阻擋，改用等長文字驗證來源修改能傳到產物。

`bun tests/rules-aot.ts /tmp/println.rs` 和預設 forward 範例的規則摘要在 ARM64 Bun、ARM64 原生與 QEMU x64 Bun 一致。未測 x64 原生 AOT。163 檔嚴格型別檢查通過，25 個測試檔共 133 項通過。parser、passes、mbe、quoted、rules 五個 ARM64 原生入口 causes 均為 0，rules 的 unknown 和 guarded 均為 0、proven 459。

### 函式式巨集匹配與 tt 捕捉（部分解決）

`macro_parser.rs` 片段加入 MatcherPos、TtParser 的逐步匹配、歧義檢查與具名綁定。`macro_rules.rs` 片段加入 WhichMatcher、Tracker、NoopTracker、try_match_macro 和避免空重複造成無限迴圈的檢查。每次嘗試新規則從同一份不可變 token stream 建立獨立 parser。相容層在共享的捕捉內容需要修改時複製序列。目前只支援 tt，識別字以根語境的名稱查找，沒有完整 hygiene、特性檢查、診斷恢復與 doc comment 解糖。匹配器能區分 raw 與一般識別字的 token，但 lexer 尚未把 r#word 轉為 raw 識別字，直接輸入會出現 unsupported token 6。

初版匹配器片段相似度 54.70%。保留 Rc、Cow、ControlFlow 和原有方法的呼叫形式後，macro_parser.rs 片段 60.50%，macro_rules.rs 片段 60.62%。兩個 parser 路徑共用 look_ahead 時有兩個回呼目標。quoted.rs 在分隔符後直接讀取運算子，片段 62.36%。無效運算子會中止，不回復游標。MatcherLoc 改用一致的欄位順序，讀取具名綁定時依照 matcher 的宣告順序查 Map，避免迭代異質鍵值對。六個 ARM64 原生入口 parser、passes、mbe、quoted、rules、match 的 causes 均為 0。match 的 unknown 和 guarded 均為 0、proven 673。166 檔嚴格型別檢查與 25 個測試檔 138 項通過，未重跑整個 compiler 的匯入盤點。

```sh
bun src/macro-parser-fragment.ts
bun src/quoted-fragment.ts
bun src/macro-rules-fragment.ts
bun src/macro-source.ts ../rust/library/std/src/macros.rs println > /tmp/println.rs
bun tests/match-aot.ts /tmp/println.rs examples/hello.rs
bun compile --no-script --explain=json --tsconfig-override=output/tsconfig.json tests/match-aot.ts --outfile /tmp/rc2ts-match
/tmp/rc2ts-match /tmp/println.rs examples/hello.rs
/tmp/rc2ts-match tests/rules.rs tests/forward.rs
```

ARM64 Bun、ARM64 原生和 QEMU x64 Bun 的摘要一致。未測 x64 原生 AOT。Hello World 選中索引 1 的規則，arg 捕捉一個字串。forward 的空參數選中索引 0，帶中文與 emoji 的呼叫選中索引 1，捕捉字串、逗號與整組括號共三棵樹。測試入口仍負責載入指定的單一巨集定義，列印的是匹配摘要。尚待翻譯 transcribe.rs，將綁定代回規則右側。

### 展開宣告巨集規則右側（部分解決）

`bun src/transcribe-fragment.ts` 翻譯 transcribe.rs 的 Frame 迭代、括號群組、tt 代入、重複及長度一致性檢查。測試入口從指定的巨集宣告與程式檔取得規則和參數，再將匹配結果傳給 transcribe。傳回的是 TokenStream。測試用的 render 只顯示範例涉及的符號，不參與代入。

```sh
bun src/macro-source.ts ../rust/library/std/src/macros.rs println > /tmp/println.rs
bun tests/transcribe-aot.ts /tmp/println.rs examples/hello.rs
bun compile --no-script --explain=json --tsconfig-override=output/tsconfig.json tests/transcribe-aot.ts --outfile /tmp/rc2ts-transcribe
/tmp/rc2ts-transcribe /tmp/println.rs examples/hello.rs
```

上游 println 的第二條規則展開成 `{$crate::io::_print($crate::format_args_nl!("Hello, world!"));}`。空參數則走第一條規則。forward 含 emoji 和括號的輸入、兩組變數逐項配對、空參數和標準範例在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 的展開摘要一致。兩組重複長度不等時，原生版亦回報各自長度。x64 原生 AOT 未測。

初版相似度 58.23%。保留堆疊操作、上游診斷與迭代方法後，最終片段 60.09%。原生整合初測 causes 17。將 frame、重複索引、輸出向量分開儲存，明確判別數字 token 和物件，驗證群組位置並複製間距，避免變更原始規則。七個 ARM64 原生入口 causes 均為 0，transcribe 的 calls 仍有 unknown 2，guarded 0，proven 704。171 檔嚴格型別檢查、26 個測試檔 143 項通過。

限制仍有 MetaVarExpr、非 tt 片段、跨語境 hygiene 和位置衝突回填。此階段保留輸入 tt 的 span，Marker 僅接受根語境路徑使用的 SemiOpaque 模式。尚未遞迴展開 format_args_nl 或產生 LLVM IR。

### 把巨集展開結果交回 rustc Parser（部分解決）

`bun src/hygiene-fragment.ts` 和 `bun src/macro-rules-fragment.ts` 分別產生 hygiene.rs 片段 67.82% 與 macro_rules.rs 片段 62.48%。上游的預設名稱是 SemiOpaque，已修正先前的 SemiTransparent 字串，改由翻譯的 Transparency::fallback 選擇。一般 macro_rules 使用 SemiOpaque，其他宣告選到 Opaque 時，Marker 尚不支援。完整的語境標記仍未實作。

測試入口改呼叫翻譯出的 TTMacroExpander::expand。expand_macro 在成功匹配後呼叫 transcribe，再用 ParserAnyMacro::from_tts 建立新 parser。保留呼叫位置、規則位置與綁定，本地巨集記錄使用過的規則索引。未匹配直接中止，省略 trace、診斷重試和自訂錯誤屬性。此時測試以 parse_tokens 讀回展開結果並驗證 EOF。ParserAnyMacro::make 和 parse_ast_fragment 還要接上區塊、函式呼叫和內層巨集的運算式解析。

原生整合時，enum 與 namespace 合併產生動態存取，改由相容層提供 Transparency.fallback。MacroRule 用 class 保留可檢查的型別。直接匯入 transcribe 時，單獨建置 rules 與 match 出現兩個 token 判別的 unknown-object。改由 ExtCtxt 帶入翻譯出的 transcribe，兩個入口都恢復 causes 0。七個 ARM64 原生入口均為 causes 0，展開入口的 calls 為 unknown 2、guarded 0、proven 716。174 檔嚴格型別檢查、26 檔 145 項測試通過。重跑標準庫 println、自訂 forward、配對重複、空參數與 emoji，ARM64 Bun、ARM64 原生和 QEMU x64 Bun 結果一致，未測 x64 原生 AOT。

### 解析展開後的函式呼叫（部分解決）

`bun src/ast-fragment.ts`、`bun src/expr-fragment.ts`、`bun src/stmt-fragment.ts` 依序產生 ast.rs 片段 60.30%、expr.rs 片段 62.58%、stmt.rs 片段 61.35%。支援由路徑開頭的運算式、連續呼叫、巢狀呼叫、巨集引數、逗號和分號。沿用 parse_paren_comma_seq 和 Stmt::add_trailing_semicolon。省略運算子優先序、外層屬性、結構初始化、限定型別路徑與錯誤復原。字串仍保留在內層巨集的 token stream。

以下示範從上游標準庫抽取 println，再由翻成 TS 的 rustc 展開範例。測試入口依開頭的 token 選擇 parse_block 或 parse_expr，檢查 EOF 並列出 AST 裡的路徑與字串。

```sh
bun src/macro-source.ts ../rust/library/std/src/macros.rs println > /tmp/rc2ts-println.rs
bun tests/expr-aot.ts /tmp/rc2ts-println.rs examples/hello.rs
```

第一次原生整合出現 165 個 causes。將 Call 的函式與引數、Path 的兩個欄位、MacCall 的巨集資料分開存放並維持一致欄位順序。StmtKind 另給運算式獨立欄位。Expr 使用 class，Box.new 建立實例，取回引數後可用 instanceof 檢查。八個 ARM64 原生入口都回到 causes 0，expr 的 calls 為 unknown 2、guarded 0、proven 732。標準庫 println、自訂 forward、空參數與 emoji 在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 結果一致。尚未測 x64 原生 AOT。

目前得到的 AST 是分號陳述式，內容為 `$crate::io::_print($crate::format_args_nl!("Hello, world!"))`。接下來還須接上 ParserAnyMacro::make、parse_ast_fragment 與內建 format_args_nl 展開，尚未進入 LLVM IR 產生階段。

180 檔嚴格型別檢查通過，相關 27 個測試檔共 148 項通過。

### 由 ParserAnyMacro::make 解析展開片段（部分解決）

沿用上一節的指令，現在測試入口直接呼叫 `result.make(AstFragmentKind.Stmts)`。翻譯器從 expand.rs 的 ast_fragments! 讀出型別及名稱，選取 parse_ast_fragment 支援的七個分支。Stmts 會反覆呼叫 parse_full_stmt，遇到 EOF 或右大括號停止。Expr 允許結尾有一個分號，ensure_complete_parse 拒絕殘留 token。目前省略 lint、診斷快照、錯誤復原及未支援的片段種類。

區塊運算式沿用 parse_block_common。這個方法由繼承運算式 parser 的陳述式 parser 提供，BlockParser 介面描述兩者之間的依賴。無屬性、無運算子的陳述式分支簡化為 parse_expr。巨集路徑用 Ident::with_span_pos 套用呼叫位置，目前只處理根語境。

新片段相似度為 expand.rs 60.74%、macro_rules.rs 61.89%、expr.rs 62.37%、stmt.rs 60.41%、symbol.rs 61.42%。最初共用所有片段的資料欄位時出現 12 個 causes，分離 stmts 與 ast 欄位後能保留 for…of，八個 ARM64 原生入口都是 causes 0。expr 的 calls 為 unknown 2、guarded 0、proven 742。184 檔嚴格型別檢查和 28 檔 152 項測試通過。重測標準庫 println、自訂 forward、空參數及 emoji，ARM64 Bun、ARM64 原生、QEMU x64 Bun 結果一致，尚未測 x64 原生 AOT。內層 format_args_nl 尚待展開。

### 格式字串的字面值解析（部分解決）

expr 測試入口把內層巨集的 TokenStream 交給 Parser::new，呼叫從 rustc 翻譯出的 parse_literal_maybe_minus，從 ExprKind::Lit 取得 symbol 並檢查 EOF。parse_expr_bottom 也能辨識 literal token。此時保留原始跳脫拼法，尚待翻譯 format.rs 的 parse_args、字串解碼、附加換行以及格式模板處理。此測試入口只接受一個字面值。

ast.rs 片段相似度 60.34%、expr.rs 片段 63.29%。Unary 與 Block、Path 共用欄位時產生 5 個 causes。把運算子和運算元移到獨立欄位後，8 個 ARM64 原生入口都是 causes 0，expr 的 calls 為 unknown 2、guarded 0、proven 751。185 檔嚴格型別檢查與 28 檔 155 項測試通過。Hello World、forward、空參數及 emoji 在 ARM64 Bun、ARM64 原生、QEMU x64 Bun 結果一致，未測 x64 原生 AOT。

測試也確認 rustc_lexer 的 raw_double_quoted_string 與 number 仍會拋出 untranslated，rustc_parse 的 lexer 目前只轉換一般字串。原始字串及負數僅以手動建立的 token 測試 parser，從 .rs 輸入這兩種語法仍待支援。一般字串已從原始碼驗證中文、複合 emoji、跳脫字元和 UTF-8 位元組位置。

### 格式巨集引數與展開結果（部分解決）

依序執行 `bun src/format-ast-fragment.ts`、`bun src/base-fragment.ts`、`bun src/format-fragment.ts`。rustc_ast/src/format.rs 以整檔計算相似度 60.25%，包含格式模板型別、引數索引、具名及隱式擷取查詢。輸出沿用 .partial.ts 命名，derive 產生的 visitor 與序列化仍未實作。rustc_expand/src/base.rs 片段 61.36%，保留 SmallVec 的行內容量型別、MacResult 預設方法及 MacEager 的 expr、items、ty，尚未翻譯 make_pat 的覆寫。rustc_builtin_macros/src/format.rs 的 parse_args 片段為 60.42%。

expr 入口改用 parse_args。翻譯出的 ExtCtxt::new_parser_from_tts 建立 parser，接著區分直接字串與一般運算式，記錄位置引數和具名引數的原始 span。允許尾端逗號。遇到重名或順序錯誤直接拒絕，尚未提供完整診斷復原。引數查詢使用陣列 at，Normal 改用靜態 getter，解決索引讀取與類別靜態欄位的兩個 AOT causes。

196 個檔案嚴格型別檢查通過，29 個測試檔共 160 項通過。8 個 ARM64 原生入口均為 causes 0，expr 的 calls 為 unknown 2、guarded 0、proven 769。Hello World、forward、空參數、emoji、具名及位置引數在 ARM64 Bun、ARM64 原生和 QEMU x64 Bun 結果一致，未測 x64 原生 AOT。parse_args 回傳 MacroInput，仍待處理字串解碼、換行和格式模板。

### 字串字面值轉換（部分解決）

執行 `bun src/ast-fragment.ts`、`bun src/literal-fragment.ts`。ast.rs 片段 60.04%，util/literal.rs 片段 61.86%。expr 入口已透過 from_token_lit 解碼格式字串。保留 token 原文與 StrStyle，Raw(0) 和 Cooked 可以區分。原始字串仍只測到 token 層。compiler 樹外的 rustc_literal_escaper 由 src/literal.ts 提供字串相容層，支援十六進位、Unicode、續行，尚未還原完整警告診斷。

LitError 繼承 SyntaxError 造成 246 個 causes，改為型別別名及錯誤工廠。Buffer.findIndex 造成 3 個 causes，改回 as_bytes().iter().position 呼叫。202 檔型別檢查與 30 檔 164 項測試通過，9 個 ARM64 原生入口均為 causes 0。中文、複合 emoji、換行、反斜線和 NUL 在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 逐位元組一致。未測 x64 原生 AOT。

### 格式字串的來源位置（部分解決）

`bun src/util-fragment.ts` 翻譯 rustc_builtin_macros/src/util.rs 的 expr_to_spanned_string 直接字面值分支，相似度 61.31%。expr 入口從這個函式取得解碼後的 symbol，另保留 style、span 和 uncooked_symbol。測試驗證 Unicode 跳脫、複合 emoji、原始 token 與 UTF-8 位元組位置。尚未支援內層巨集的 eager expansion 和 Retry，非字面值直接拒絕。206 檔型別檢查和 30 檔 166 項測試通過，9 個 ARM64 原生入口均為 causes 0。下一步是 rustc_parse_format 的字面值與雙大括號解析。

### 格式字串解析器（部分解決）

`bun src/parse-format-fragment.ts` 從 rustc_parse_format/src/lib.rs 產生 Parser 的無 snippet 路徑、格式型別、字面值迭代及未配對右大括號的診斷。相似度 61.03% 為所選片段，含 Argument 和 FormatSpec 等型別宣告。尚未解析占位符，遇到單一左大括號直接拒絕。沒有原始碼 snippet 時，位置依解碼後的 UTF-8 位元組計算，is_source_literal 為 false。

原生入口 `tests/parse-format-aot.ts` 從標準輸入讀取格式字串。陣列 at 回傳型別不明，改用索引仍有 checked-element。以 Map 儲存依序編號的 Unicode 純量，保留 input_vec.get 呼叫後 causes 為 0。Map 的額外記憶體成本未量測。Hello World、中文、複合 emoji、雙大括號及空行在 ARM64 Bun、ARM64 原生和 QEMU x64 Bun 逐位元組相同，未測 x64 原生 AOT。211 檔型別檢查、31 檔 169 項測試通過，另 9 個 ARM64 原生入口也均為 causes 0。

### 建立 FormatArgs 的字面值模板（部分解決）

`bun src/format-ast-fragment.ts` 整檔相似度 60.73%，`bun src/format-fragment.ts` 片段相似度 60.30%。make_format_args 依上游的 append_newline 分支附加換行，經過 parse.Parser.new 和 next，將連續的 Lit 合併成 FormatArgsPiece.Literal。測試確認換行旗標、原有換行、空字串、中文、複合 emoji、雙大括號及原始 token。未配對右大括號及多餘引數會產生錯誤，目前只有簡化的診斷。沒有 snippet 時 is_source_literal 為 false。

整合後初版 AOT 有 252 個 causes，原因包括將 span 暴露給錯誤物件、型別未收窄的字串和格式字面值與 StmtKind 共用 data 欄位。改用純文字錯誤、as_str、數值轉換及獨立 text 欄位後，expr 入口的 calls 為 unknown 2、guarded 0、proven 812，causes 0。211 檔嚴格型別檢查和 31 檔 172 項測試通過，10 個 ARM64 原生入口都是 causes 0。ARM64 Bun、ARM64 原生及 QEMU x64 Bun 的 expr 入口輸出逐位元組一致。未測 x64 原生 AOT。

在 tests/expr-aot.ts 用標準庫 println 規則展開 examples/hello.rs，測試入口依巢狀巨集名稱選取換行旗標，模板為單一字面值 `Hello, world!\n`。測試入口的 console.log 另印一個換行。帶引數的範例只驗證 parse_args，尚未支援占位符。下一步需翻譯 expand_format_args_impl、expand_format_args_nl 和 ExprKind::FormatArgs，將模板接回 AST，再進入 lowering。尚未產生 LLVM IR。

### 把格式巨集展開為 AST 運算式（部分解決）

依序執行 `bun src/ast-fragment.ts`、`bun src/base-fragment.ts`、`bun src/build-fragment.ts`、`bun src/format-fragment.ts`，片段相似度依序為 60.16%、61.22%、66.70%、61.09%。build.rs 翻譯 22 個建立 AST 的方法。翻譯出的 expand_format_args 與 expand_format_args_nl 依上游旗標呼叫 expand_format_args_impl，透過 ExtCtxt.expr、MacEager.expr 和 make_expr 取得 ExprKind.FormatArgs。保留巨集定義位置的本地展開編號及字面值來源位置，未實作完整 SyntaxContext 或混合衛生規則。

tests/expr-aot.ts 將展開結果放回 _print 的引數，巨集名稱目前由測試入口選派。帶占位符的引數測試須明確使用 `--parse-only`。寫入陣列索引及共用 data 欄位的初版有 266 個 causes。改用 splice、獨立 fmt 欄位與一致的運算式欄位配置，9 個 ARM64 原生入口均為 causes 0，expr 的 calls 為 unknown 3、guarded 0、proven 830。214 檔嚴格型別檢查與 31 檔 174 項測試通過，ARM64 Bun、ARM64 原生及 QEMU x64 Bun 輸出一致。未測 x64 原生 AOT。仍需把格式運算式降低至 HIR 的 Arguments::from_str 呼叫。

### HIR 型別和節點編號（部分解決）

`bun src/hir-id-fragment.ts` 翻譯 rustc_hir_id/src/lib.rs 片段 62.42%，保留 ItemLocalId.index() 和 owner 判定。相容層採用 rustc_index 的預設上界 0xffff_ff00，靜態 getter 取代三個靜態欄位後 AOT causes 從 3 降到 0。`bun src/hir-fragment.ts` 翻譯 rustc_hir/src/hir.rs 片段 60.21%。保留 hir 型別參數，用 $hir 表示借用及唯讀切片，沒有 Rust 的生命週期檢查。支援字面值路徑使用的空泛型參數、型別相對路徑、呼叫、區塊和陳述式。未翻譯的泛型及約束內容以 never 限制，Res 暫用結構型別。

222 檔嚴格型別檢查與 32 檔 177 項測試通過。10 個 ARM64 原生入口均為 causes 0。hir 入口中文與複合 emoji 在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 逐位元組一致。未測 x64 原生 AOT。測試手動建立 HIR 呼叫以驗證型別和節點位置，實際 AST 到 HIR 的 lowering 仍待接上。

### 字面值 FormatArgs 從 AST 到 HIR

已接通 `tests/expr-aot.ts` 的內層呼叫。從標準庫取出 println 巨集，讀取 examples/hello.rs，經展開後將 FormatArgs 降為 `format_arguments::from_str("Hello, world!\n")` 的 HIR。測試印出的是 HIR 的內容。外層 `$crate::io::_print` 和 main 還沒有降為 HIR，尚未產生 LLVM IR。

依序執行以下純 Bun 指令可重新產生這批片段。數字只計算各自已翻譯的片段。

| 指令 | rustc 來源 | 相似度 |
| --- | --- | --- |
| `bun src/hir-fragment.ts` | rustc_hir/src/hir.rs | 60.36% |
| `bun src/lowering-fragment.ts` | rustc_ast_lowering/src/lib.rs | 60.62% |
| 同上 | rustc_ast_lowering/src/expr.rs | 70.15% |
| `bun src/lower-format-fragment.ts` | rustc_ast_lowering/src/format.rs | 60.86% |

已解決整合入口的 AOT 推論問題。初版有 211 個 causes。Call、Lit、Path 和兩種 QPath 改用具名欄位，同一聯合型別保持一致的物件布局。用 WeakMap 將解糖原因和 owner 記在複製的 span 上，保留原本的來源位置、edition 和定義位置。路徑片段和呼叫參數分開配置陣列，避免 Bun 合併兩種元素型別。直接改用陣列會讓 lib.rs 或 format.rs 片段降到 59.70% 或 58.81%，因此保留 arena 呼叫，路徑使用 alloc_from_iter_segments。

目前支援空模板和相鄰字面值合併，遇到 placeholder 會拒絕。語言項目的符號及目標種類從 rustc_attr_ir 和 rustc_span 讀出。尚未載入標準庫 metadata，TyCtxt 使用符號識別項目，測試依函式順序指定 owner。只驗證非增量路徑，尚未支援完整 hygiene、穩定雜湊和內部不穩定功能權限。

232 檔嚴格型別檢查通過，33 檔 179 項測試通過。ARM64 的 parser、passes、mbe、quoted、rules、match、transcribe、expr、literal、hir、lower 共 11 個原生入口均為 causes 0。獨立 lower 測試使用明確的 DEFAULT_EDITION，手工建立缺少 edition 的 span 時該入口仍有 1 個 unknown-object，實際解析流程為 0。expr 的 Hello World、轉送巨集、空呼叫與 emoji、具名參數解析、中文與 Unicode 跳脫等五組輸入在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 逐位元組一致。未測 x64 原生 AOT。

### 外層呼叫與路徑進入 HIR

`bun src/lowering-fragment.ts` 更新 rustc_ast_lowering/src/lib.rs、expr.rs 片段，分別為 60.97%、64.05%。`bun src/lower-path-fragment.ts` 產生 path.rs 片段 63.96%。expr 入口在展開後替呼叫、函式路徑、各段及參數編 AST 節點編號，再由翻譯的 lower_expr 遞迴處理 Call、Path 和 FormatArgs。已從 HIR 讀回外層 `$crate::io::_print` 和內層 `format_arguments::from_str`。加入陣列和 Expr 型別檢查、將深層欄位存取拆開後，ARM64 整合入口 causes 從 4 降到 0。

目前支援無泛型、無投影的一般路徑。partial_res_map 可以注入已解析的定義，缺少對應項目時保留上游 Res::Err。測試驗證兩種分支，但標準庫名稱尚未解析，不能據此當作已找到 _print 的函式定義。尚未移植完整的 resolver、屬性、legacy const generics 和本地定義追蹤。遇到未展開巨集、帶屬性運算式或不支援的路徑會拒絕。

234 檔嚴格型別檢查、33 檔 181 項測試通過。11 個 ARM64 原生入口均為 causes 0。五組 expr 輸入在 ARM64 Bun、ARM64 原生與 QEMU x64 Bun 結果一致，未測 x64 原生 AOT。

### main 區塊與巢狀陳述式

`bun src/hir-fragment.ts` 的 hir.rs 片段 60.48%。`bun src/lower-block-fragment.ts` 新增 rustc_ast_lowering/src/block.rs 片段 62.34%。`bun src/lowering-fragment.ts` 的 lib.rs、expr.rs 片段分別為 61.04%、64.43%。expr 入口已將展開的區塊放回 main 函式本體，按原呼叫補分號，再走 lower_block、lower_stmts 和 lower_expr。測試從外層 HIR 區塊依序讀回巢狀 Semi、Call、Path 與字面值。

初版 block.rs 片段 57.61%，補齊安全模式和 alias_attrs 後過門檻。接上遞迴區塊後 ARM64 原生入口初測 225 個 causes。改用具名 Block、StmtKind 和 UnsafeBlock 欄位，Stmt 使用 class，lower_stmts 的二元組用具名欄位區分陳述式陣列與可選尾端運算式，整合入口降到 0。測試含無尾值區塊、尾端運算式、分號、空陳述式、跨 owner 檢查和上游分支變動。

目前測試入口會列出未展開的轉送巨集，這些陳述式不進入 HIR，包括空參數 println!() 轉送的 print!。無分號的尾端巨集呼叫仍被現有 parser 拒絕，尾端運算式只有 AST 到 HIR 的單元測試。未涵蓋標籤、let、內嵌項目、完整屬性和函式 BodyId 登記。下一步需連接 lower_fn_body_block 與 record_body，之後仍需完成後續中間表示及 LLVM 輸出。

236 檔嚴格型別檢查、33 檔 182 項測試通過。11 個 ARM64 原生入口 causes 均為 0。五組輸入在 ARM64 Bun、ARM64 原生和 QEMU x64 Bun 的輸出逐位元組相同。未測 x64 原生 AOT。

### 登記函式本體與 BodyId

重建順序為 `bun src/hir-fragment.ts`、`bun src/lowering-fragment.ts`、`bun src/lower-item-fragment.ts`。hir.rs 片段 60.36%、lib.rs 60.19%、expr.rs 64.43%、item.rs 61.03%。一般函式走 lower_maybe_coroutine_body、lower_fn_body_block、lower_fn_body、lower_body 和 record_body。Body.id 取最外層運算式的 HirId，登記前核對 owner。expr 入口用該 owner 的本體清單和 BodyId 查回區塊。仍未建立 rustc_middle 的完整查詢系統。

Body 使用 interface 和 Body.id(self)，class 寫法最高測得 59.99%。初版 lower_body 將參數和運算式放在同一陣列，整合入口有 251 個 causes。改為具名欄位、在 owner 內循序查詢、分開配置參數後降為 0。限無參數、無合約且有本體的普通函式。未實作參數模式、協程與 intrinsic。try/finally 確保拒絕不支援輸入後也會還原 task_context。

238 檔嚴格型別檢查、33 檔 184 項測試通過，含不同 owner 使用相同 local_id、錯誤 owner、還原狀態和上游變動。11 個 ARM64 原生入口 causes 均為 0，五組 expr 輸入在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 逐位元組一致。尚未驗證 x64 原生 AOT。

### 單檔前端和標準庫巨集定義

`bun tests/expr-aot.ts examples/hello.rs` 現在呼叫 src/driver.ts 的 lowerCrate，回傳具備函式名稱、BodyId 和 HIR 本體的 LoweredCrate。測試遍歷 HIR 輸出診斷。用兩個檔案呼叫時仍保留自訂巨集測試，避免把任意巨集中的同名函式綁成 std 定義。

`bun src/sysroot-macros.ts ../rust/library` 用現有 moduleIndex 從定義巨集的 crate 根解析 $crate 路徑，追蹤 std::io 的 pub use 到 std::io::stdio，並辨認 core::macros::builtin 的格式巨集。輸出到 output/@deps/sysroot-std/macros.data.ts 的是 Rust 原文與解析資料，沒有將標準庫函式本體翻成 TS，因此本步沒有新增 rustc 相似度分數。只支援指定的四個輸出巨集、固定路徑和一層轉送。現在能將空參數 println!() 展開為 print!("\\n")，也支援對應的 stderr 路徑。數字 DefId、完整 hygiene、任意名稱遮蔽和使用者巨集解析尚未實作，HIR 以已解析的符號路徑表示外部定義。

原生 AOT 直接匯入 JSON 的測試有 14 個 causes。改用 TS 資料模組和翻譯的 RealFileLoader，將前端結果包在 LoweredCrate class，整合入口達 causes 0。未翻譯 checker，後續 THIR 需要用已解析的定義、呼叫和字面值建立所需的型別資訊。

243 檔嚴格型別檢查、34 檔 187 項測試及另選的 4 項 modules 匯入測試通過。11 個 ARM64 原生入口均為 causes 0。四組單檔輸入和五組自訂巨集輸入在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 逐位元組一致，含混合 stdout/stderr 呼叫、空參數、Unicode 跳脫和複合 emoji。尚未測試 x64 原生 AOT。

### 從函式 HIR 建構 THIR

依序執行 `bun src/tree-fragment.ts`、`bun src/thir-fragment.ts`、`bun src/thir-cx-fragment.ts` 重建本批翻譯。`bun tests/thir-aot.ts examples/hello.rs` 讀取原始 Rust 檔案，通過 lowerCrate 和 thir_body 建立 2 個區塊、2 個陳述式與 14 個運算式（含 7 個 Scope 包裝）。根節點編號為 13。測試沿著根節點走到內層字串，驗證每個 Scope 的 owner、暫存作用域、引數順序及呼叫型別。

| 上游檔案 | 範圍 | 相似度 |
| --- | --- | --- |
| rustc_middle/src/thir.rs | thir_with_elements 巨集展開後的容器及選取的型別、變體 | 63.74% |
| rustc_mir_build/src/thir/cx/mod.rs | 普通無參數函式的 thir_body 和建構子 | 60.61% |
| rustc_mir_build/src/thir/cx/block.rs | 區塊、安全模式及運算式陳述式 | 60.16% |
| rustc_mir_build/src/thir/cx/expr.rs | 運算式作用域、普通呼叫、區塊、字面值及函式路徑 | 62.10% |
| rustc_parse/src/lexer/tokentrees.rs | 原有成功解析片段的分隔符判斷 | 60.35% |

初版整合入口 343 個 causes。改用 Map 工廠以避免延伸內建 Map 類別影響原生推論，分開運算式向量和其他向量的寫入位置，統一運算式各變體欄位和 HIR 區塊安全模式的欄位。最後一項 lost-track 在 tokentrees 的關閉分隔符比較。現在對有效的整數標記和物件引用使用 Object.is，和原先嚴格相等比較結果一致。沒有變更 Rust 來源。

目前用相容層提供這條路徑的型別資訊。依照 HIR 路徑和標準庫巨集資料辨認輸出函式，將 format_arguments 的 from_str 解析為 core::fmt::Arguments::from_str。函式型別用符號路徑表示，字串借用省略生命週期，沒有 rustc 的完整 typeck、型別調整、泛型代換、暫存值借用分析或 Steal 的所有權限制。只支援零參數、回傳單元型別的普通函式和這批直接呼叫。尚未建構 MIR 或產生 LLVM IR。

253 檔嚴格型別檢查、35 檔 189 項測試通過。新增 thir 及重測 tree，共 13 個 ARM64 原生入口的 causes 均為 0。THIR 入口的 Hello World、混合輸出巨集、Unicode 跳脫與空參數轉送四組輸入在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 的結果逐位元組一致。尚未驗證 x64 原生 AOT。

### MIR 基本區塊與終止指令

從 rustc_middle 的 mir/syntax.rs、mir/mod.rs 和 rustc_mir_build 的 builder/cfg.rs 擷取片段，相似度依序為 64.65%、68.57%、62.00%。THIR 和 MIR 共用結構及帶資料列舉的生成邏輯。相容層的 Either 以 left 和 right 檢查狀態，錯誤分支直接拋錯。以 replace 更新已取得的區塊，避免再次索引陣列。測試涵蓋重複終止、未終止、越界、清理旗標與呼叫資料的保存。

獨立 CFG 入口初測 9 個 causes。以靜態方法保留 new 呼叫，讓建構中的 Either 和完成的 BasicBlockData 各自使用獨立的向量寫入位置。共用 IndexVec 的對照版本仍有 8 個 causes，分開後為 0。262 檔嚴格型別檢查與 36 檔 192 項測試通過。14 個 ARM64 原生入口均為 0 causes。CFG 範例在 ARM64 Bun、ARM64 原生和 QEMU x64 Bun 的輸出一致，尚未驗證 x64 原生 AOT。

這個階段只驗證 CFG 操作。Statement 和 PlaceElem 仍為未支援型別，尚未從 THIR 產生呼叫或輸出 LLVM IR。

### THIR 到 MIR 的普通函式呼叫

已接上翻譯後的 rustc_mir_build/src/builder/expr/into.rs 和 as_operand.rs。選取普通呼叫、作用域、區塊、無需析構的常數和有固定大小的引數路徑。相似度分別為 62.29% 和 65.70%。重測 builder/cfg.rs 為 61.61%，rustc_middle/src/thir.rs 展開後為 63.19%。

第一版以迴圈展開引數，into.rs 片段只有 50.71%，未寫入 output。改用 map 並保留 unpack 的更新順序。每次求值完成都把傳回的基本區塊編號寫回 block。外層呼叫在內層呼叫的成功區塊終止。Hello World 實測為 bb0 將格式化結果存入 _3，bb1 移動 _3 給 _print，bb2 回傳。多次輸出測試檢查每一對呼叫的引數、目的地、後繼區塊和來源範圍。

ARM64 整合入口初測 285 個 causes。動態索引和測試程式直接輸出混合型別欄位會讓推論失去上游物件的型別。改為先取得數字索引，範圍檢查與讀取共用同一變數。陳述式和完成的 MIR 區塊各有獨立向量。各遞迴入口分開呼叫作用域回呼，常數、移動值及帶範圍的引數用 class 區別。測試入口只輸出明確的字串和數字。最終 causes 為 0。

限制仍有符號型別、單元型別區塊和直接呼叫。相容層負責走訪區塊、常數與暫存值，記錄可能發散的區塊，沒有產生析構、清理、覆蓋率或儲存期指令。只支援翻譯後的 THIR 建構器所產生的安全區塊。尚未進入 LLVM 後端。

268 檔嚴格檢查、37 檔 195 項測試通過。15 個 ARM64 原生入口均為 0 causes。Hello World、混合輸出、Unicode 跳脫與內嵌 NUL、空參數轉送四組 MIR 輸出在 ARM64 Bun、ARM64 原生及 QEMU x64 Bun 逐位元組一致。x64 原生 AOT 尚未驗證。

### Hello World 從 MIR 到機器碼

已完成最小路徑。執行 `bun src/rustc.ts examples/hello.rs > hello.ll` 後，LLVM 19 可以直接組譯、驗證及產生機器碼。翻譯器和 TypeScript 版編譯入口都只用 Bun。外部 LLVM 工具只處理已經產生的 IR。重建與執行方式見 [開發指南](DEVELOPMENT.md#用翻譯後的-rustc-編譯-hello-world)。

| 上游來源 | 選取範圍 | 片段相似度 |
|---|---|---|
| rustc_codegen_ssa/src/mir/block.rs | codegen_block、codegen_terminator、普通呼叫、回傳與後繼區塊合併 | 64.05% |
| rustc_codegen_llvm/src/builder.rs | SBuilder 的呼叫、GenericBuilder 的建構和回傳、Builder 的基本區塊操作 | 61.33% |

以上比較使用選取的 Rust 方法簽名與分支，未涵蓋兩個完整檔案。初版 builder 省略型別和引數轉換，只達 54.30%，未寫入正式輸出。保留 funclet bundle 的建構、基本區塊操作、SmallCStr 和 Value<ll>、FunctionSignature<ll> 等型別後通過。片段生成器會檢查選取的上游運算式與先後順序，未選取的其他分支在更新上游時仍需人工確認。

Hello World 的三個 MIR 基本區塊合併成一個 LLVM 基本區塊。第一個 call 接收 14 個 UTF-8 位元組的字串，結果 %v0 經由 MIR 暫存值交給第二個 call。相容層負責直接呼叫的 ABI、符號解析、文字化 LLVM builder API、C 入口和三個純字面值標準庫函式。%slice 包含指標與 i64 長度。write 使用檔案描述符 1 或 2，遇到短寫入繼續輸出，失敗則以狀態 1 結束。尚未實作完整標準庫、Rust ABI、格式參數、異常清理、一般控制流程和多函式程式。

ARM64 入口第一次有 193 個 causes。改用明確的數字索引和字串型別，並用 encodeURIComponent 將 UTF-8 轉為 %HH，再將百分號換成 LLVM 的反斜線跳脫前綴。這樣不用走訪 Buffer.from 的動態結果。長度由 Buffer.byteLength 計算。最終原生入口的 causes 為 0，另有 3 個 unknown calls，與先前 MIR 入口相同。相似度與 AOT 門檻均通過。

五組輸入涵蓋 Hello World、混合 stdout 與 stderr、Unicode 跳脫與內嵌 NUL、空參數轉送和空 main。ARM64 Bun、ARM64 原生 AOT 及 QEMU x64 Bun 的 IR 逐位元組相同。每組都用 llvm-as-19、opt-19 驗證，再以 llc-19 為兩個架構產生物件檔。ARM64 用 Clang 連結後直接執行，x64 用 ld.lld 和 musl 靜態連結後以 QEMU 執行，兩者的 stdout、stderr 與預期位元組一致，結束狀態均為 0。另測試關閉 stdout，ARM64 程式回傳 1。現有 x64 Bun 未提供 compile 子命令，未驗證 x64 版編譯器的原生 AOT。

嚴格型別檢查涵蓋 275 檔，16 個 ARM64 AOT 入口均為 0 causes。分組執行 44 檔測試共 801 項。編譯路徑的 199 項通過，其他 602 項中有三項大型匯入測試超過預設 5 秒，保留原測試內容並以 `bun test --timeout 120000` 重跑這三項後全部通過。

### LLVM 轉換方法的 ARM64 AOT 回歸

逐一編譯 43 個整檔和 55 個片段時，發現 conversions.ts 的六個命名空間別名各產生一個 unknown-object。重測六組共 50 個直接呼叫也得到 6 個 causes、50 個 unknown。把 import Self 改成 const Self 可讓 causes 歸零，相似度 60.82%，但仍有 50 個 unknown。把 Self 放在靜態方法內則只有 58.66%。

共用 conversionImpl 現在產生具名 class，用 static getter 取得目標 enum。方法引用 class 本地名稱，抽出函式單獨呼叫也有效。整檔相似度 60.14%。ARM64 單檔和 tests/conversions-aot.ts 的 causes 都是 0，後者 50 個呼叫全為 proven。ARM64 Bun、ARM64 原生與 QEMU x64 Bun 的結果與預期逐項一致。

### 頂層 rustc CLI 與套件安裝

套件的 rustc 指向頂層 rustc.ts。只有 --emit=ts 載入翻譯器。其餘編譯輸出共用 src/rustc.ts 的 MIR 與 LLVM 後端。預設透過 Clang 連結，仍限單一 main 與支援的輸出巨集。README 及錯誤碼說明以入口檔位置定位。

ARM64 編譯核心的 Native AOT 報告為 0 causes，輸出的 LLVM IR 與既有 Hello World 驗證檔逐位元組一致。CLI 及相關回歸共 21 項通過。本機 tarball 首次用 Bun 安裝時缺少 package.json，改用獨立快取及 --backend=copyfile 安裝後，從其他目錄驗證 --readme、--explain、TS、IR 和連結均成功。

### --build-aot 單檔發行

從套件根目錄執行 bun compile --no-script --aot，讀取 output/tsconfig.json，同時嵌入 README 和錯誤碼目錄。先在呼叫者工作目錄的暫存目錄建置，成功後才以 rename 替換 rustc。ARM64 測試將單一檔案移到新目錄，清空 PATH 仍可查詢文件、翻譯 TS、輸出相同 IR。恢復 Clang 後連結並執行得到 Hello, world!。共 22 項測試通過。

含 CLI 和翻譯器的整體 ARM64 報告有 5265 causes，與逐檔審核分開記錄。翻譯產物 98 件及 src/rustc.ts 核心分別編譯仍都是 0 causes。

本環境 Bun 1.4.6-canary.1 預設安裝本機 tgz 與 --backend=copyfile 的檔案清單僅差 package.json。tgz 內有該檔，使用 bun add --backend=copyfile 安裝後可從 node_modules/.bin/rustc --build-aot 完成建置。直接從專案執行不受影響。

### Android 空容器的單檔 Native AOT 驗證

Android 16 ARM64、Termux 原生 Bun 1.4.6。從空白目錄執行下列指令。假設專案與 bunproot 都在 Termux 家目錄，先在容器外建置，再只複製輸入檔。Android 版執行檔使用 /system/bin/linker64。

```sh
root=$(mktemp -d "$HOME/rc2ts-native.XXXXXXXX")
(cd "$root" && bun "$HOME/rc2ts/rustc.ts" --build-aot) &&
cp "$HOME/rc2ts/examples/hello.rs" "$root/" &&
"$HOME/bunproot/proot" --android-container "$root" \
  -b /dev/null:/bin/bun -b /dev/null:/bin/node -w / /bin/sh -c '
    export PATH=/nonexistent HOME=/ TMPDIR=/
    /rustc hello.rs --emit=llvm-ir && /rustc hello.rs --emit=ts
  '
```

起始目錄僅有 rustc 和 hello.rs。bunproot 借用 Android 系統檔與動態連結器，並以 /dev/null 遮蔽容器預設提供的兩個 Bun 入口。兩次編譯均回傳 0。hello.ll 為 1,342 bytes，hello.ts 為 63 bytes，與同一主機另一個只放入專案、以 Bun 執行原始碼的 Android 容器輸出逐位元組相同。

容器內直接執行 /rustc hello.rs 缺少 Clang，回傳 1。以下在容器外的 Termux 執行，兩者都印出 Hello, world!。

```sh
bun "$root/hello.ts"
clang -Wno-override-module "$root/hello.ll" -o "$root/hello" && "$root/hello"
```

### npm 發行內容與錯誤碼同步

Git 的 compiler/ 保存上游快照。整樹翻譯時依相對路徑複製 rustc_error_codes/src/error_codes/E 加四位數字的 Markdown 文件，完整掃描後清除上游已刪除的錯誤碼。局部 crate 翻譯不變更文件。--explain 與 --build-aot 均從 output/ 讀取。npm 以 .npmignore 排除頂層 compiler/，保留 output/@deps/compiler/。

ARM64 使用 --compiler-targets、intersection.rs 測試入口、Cranelift JIT、標準庫及三份鎖檔的快取重新翻譯，43 個完整檔案成功，2,234 個尚未支援。另以片段產生器重建 55 個片段。154 個整樹 TS 產物（含輔助宣告）及 55 個片段皆與原本內容相同。暫存樹的 tsconfig 只有指向 src/compat.ts 的相對位置不同，因此保留專案的相對路徑。另重建標準庫巨集資料，並同步 518 份錯誤碼說明。

## 早期翻譯示範與里程碑

以下保留專案初期的範例與當時的支援範圍。最新使用方式見 [README](README.md#快速開始)。

### 第一個 rustc 模組示範

執行 `bun run rc2ts compiler/rustc_ast/src/entry.rs` 會產生 [entry.ts](output/rustc_ast/src/entry.ts)。這個模組可以判斷函式是否為入口候選。翻譯限制、處理狀態和驗證指令見 [TRANSPILE.md](TRANSPILE.md)。

### 第一階段的 Hello World 與單檔翻譯器

已完成第一階段的 Hello World 編譯路徑。[單檔測試](DEVELOPMENT.md#單檔翻譯器的基本測試)的 `hello.ts` 僅用於驗證翻譯器。

第一版用 TypeScript 解析單一 `fn main()`，函式內可使用多個接受雙引號字串常值的 `println!`。這個範例尚不支援格式化參數或區域變數。遇到不支援的敘述會報錯並停止寫入。

### HIR 訪問器的靜態項目

可查看 [nested_filter.rs](compiler/rustc_middle/src/hir/nested_filter.rs) 與[翻譯結果](output/rustc_middle/src/hir/nested_filter.ts)。這個模組透過跨 crate 的 trait 和本地重新匯出的型別，決定 HIR 訪問器要走訪哪些巢狀項目。翻譯後可用 `OnlyBodies.INTER` 等常數讀取設定，並用 `OnlyBodies.MaybeTyCtxt<T>` 表示關聯型別。這一階段只輸出這些靜態項目，尚未翻譯訪問器本身。

## 整樹翻譯進度

[Phase 2 驗收](#phase-2--驗收結果) 後共有 95 份 `.partial.ts`。其中 31 份為本階段新增，31 份在既有片段上擴充。這些片段不增加下方的完整檔案數。

以下統計只計入整份翻譯成功的 Rust 檔案。輔助型別宣告和局部翻譯另記在本文件的各階段驗證紀錄中。2026-12-20 的[逐案核准](#單元結構的對照分審核)後，兩個目標設定各有 1,139／2,277 檔通過，其中 1,138 份達到原始門檻，1 份經人工核准。

同一組來源和相依設定下，完整翻譯從 50 份（2.20%）增至 1139 份（50.02%）。兩次最多的增量都來自多個目標共用的程式碼。新增的 1089 份包含 `rustc_target` 440 份、`rustc_middle` 59 份、`rustc_codegen_gcc` 55 份、`rustc_attr_parsing` 46 份、`rustc_mir_transform` 44 份、`rustc_data_structures` 38 份、`rustc_codegen_cranelift` 35 份、`rustc_lint` 31 份、`rustc_builtin_macros` 28 份、`rustc_type_ir` 23 份、`rustc_codegen_llvm` 16 份、`rustc_infer` 15 份、`rustc_borrowck` 15 份、`rustc_mir_build` 12 份、`rustc_hir_analysis` 12 份、`rustc_trait_selection` 12 份、`rustc_macros` 12 份、`rustc_passes` 11 份、`rustc_ast` 9 份、`rustc_span` 9 份、`rustc_mir_dataflow` 9 份、`rustc_session` 9 份、`rustc_traits` 9 份、`rustc_const_eval` 8 份、`rustc_abi` 8 份、`rustc_codegen_ssa` 7 份、`rustc_feature` 6 份、`rustc_ast_lowering` 6 份、`rustc_errors` 6 份、`rustc_next_trait_solver` 6 份、`rustc_attr_ir` 5 份、`rustc_parse` 5 份、`rustc_structures` 5 份、`rustc_pattern_analysis` 5 份、`rustc_ty_utils` 5 份、`rustc_hir` 4 份、`rustc_public` 4 份、`rustc_serialize` 4 份、`rustc_hir_typeck` 4 份、`rustc_index` 4 份、`rustc_metadata` 4 份、`rustc_monomorphize` 3 份、`rustc_driver_impl` 3 份、`rustc_public_bridge` 3 份、`rustc_incremental` 3 份、`rustc_lexer` 2 份、`rustc_interface` 2 份、`rustc_symbol_mangling` 2 份、`rustc_lint_defs` 2 份、`rustc_graphviz` 2 份、`rustc_parse_format` 2 份、`rustc_hir_id` 2 份、`rustc_ast_pretty` 2 份、`rustc_ast_ir` 2 份、`rustc_resolve` 1 份、`rustc_ast_passes` 1 份、`rustc_ty_walk` 1 份、`rustc_error_messages` 1 份、`rustc_fs_util` 1 份、`rustc_sanitizers` 1 份、`rustc` 1 份、`rustc_error_codes` 1 份、`rustc_driver` 1 份、`rustc_hashes` 1 份、`rustc_thread_pool` 1 份、`rustc_windows_rc` 1 份、`rustc_expand` 1 份、`rustc_llvm` 1 份。這是整檔數占比，無法用來推算自我編譯完成度。

| 新增整檔的里程碑 | 新增 | 累計 |
| --- | ---: | ---: |
| 基準 `7b409cd` | — | 50 |
| 人工核准單元結構，支援列舉鍵的表格 | 2 | 52 |
| 跨模組結構、預設值與欄位更新 | 168 | 220 |
| 同層實作與編譯期條件 | 26 | 246 |
| 可變方法、區域閉包與列舉比對 | 120 | 366 |
| 解參照、文字載入與表格更新 | 13 | 379 |
| 字串巨集與重複引數 | 16 | 395 |
| 列舉綁定與執行期環境變數 | 9 | 404 |
| 跨模組列舉方法與 tuple 建構函式 | 24 | 428 |
| `Result` 與檢查式位移 | 3 | 431 |
| 巢狀型別與必要的生命週期參數 | 1 | 432 |
| 重複巨集、靜態結構表及可選的非零整數 | 2 | 434 |
| 巨集展開的方法指標、符號切片與延遲建立的索引 | 1 | 435 |
| 跨模組的關聯常數、列舉建構式與函式指標 | 1 | 436 |
| 固定長度陣列常數和巢狀清單 | 1 | 437 |
| 環境變數查詢與格式化 panic 巨集 | 1 | 438 |
| C 入口、結構和 tuple 的整數轉型 | 3 | 441 |
| 全域變數、唯讀參考、陣列索引與遞迴 | 5 | 446 |
| 閉包同名綁定與整數模式的位元組格式 | 2 | 448 |
| 跨函式的可變借用和結構欄位 | 1 | 449 |
| 具名模組匯入與結構更新共用目錄入口 | 9 | 458 |
| 宣告巨集產生的同層模組表，補齊 346 個目標 | 3 | 461 |
| 成對列舉巨集、暫存器別名和方法轉送 | 6 | 467 |
| 區域巨集的重疊回呼、條件符號和格式化前綴 | 3 | 470 |
| 架構條件、修飾字和實驗開關 | 2 | 472 |
| 同一暫存器的特徵條件與 clobber 參數 | 2 | 474 |
| 具名列舉的實例方法與多重分支 | 1 | 475 |
| UTF-8 字串搜尋和插入、數字格式化、獨立單元測試 | 2 | 477 |
| 跨列舉的架構對應、依宣告順序換算編號與顯示格式 | 1 | 478 |
| 帶修飾字的區域巨集、三欄回呼表與跨列舉的型別大小計算 | 1 | 479 |
| 跨目標欄位、可失敗的呼叫與依序號選擇名稱 | 2 | 481 |
| 巢狀大小比對、列舉投影和格式字串 | 2 | 483 |
| 泛型 trait、借用參數和實作方法 | 3 | 486 |
| 關聯建構式巨集、Into 參數與分支區域變數 | 1 | 487 |
| 以巨集路徑轉發字面值清單 | 1 | 488 |
| 跨 crate 的借用條件、巢狀迭代和 MIR 陳述式過濾 | 2 | 490 |
| 跨檔案固有實作、關聯型別預設值及輸入方法 | 1 | 491 |
| 父 trait 方法、共用切片及可選值分支 | 1 | 492 |
| 標準庫環境變數、字串迭代及子程序呼叫 | 2 | 494 |
| trait 關聯型別、泛型配置與 Option／Result 的提早回傳 | 1 | 495 |
| Unix 啟動程式、編譯時環境與命令列引數 | 2 | 497 |
| 預設純量欄位、Hasher 方法與集合型別別名 | 1 | 498 |
| 核對 include! 與兩個作用域的共用函式 | 1 | 499 |
| 按原始 use 群組轉出純型別與保留診斷宣告 | 2 | 501 |
| 含資料列舉的完整分支與跨模組動態方法 | 1 | 502 |
| Unix 路徑欄位與不可變記錄 | 1 | 503 |
| 標準庫模組、錯誤 trait 與具名裝箱型別 | 1 | 504 |
| 整數寬度、元組陣列走訪與 NonZero 除法 | 1 | 505 |
| 列舉格式化、字串解析與完整模組型別連結 | 1 | 506 |
| 依公開再匯出追蹤星號匯入的關聯常數 | 1 | 507 |
| 整數範圍比對、借用欄位與轉換目標 | 1 | 508 |
| 可變純量欄位、共用狀態與條件運算式 | 1 | 509 |
| 借用向量、選擇性取值與泛型診斷工廠 | 1 | 510 |
| 巨集展開、靜態資料表與具名工廠 | 1 | 511 |
| 數字判別值、元組條件與共用呼叫慣例 | 1 | 512 |
| 具名 trait 限制與泛型方法轉送 | 1 | 513 |
| 同檔多個實作、元組變體與固定容量向量 | 1 | 514 |
| 單元列舉的對應符號、同名 derive 與 trait、巢狀靜態資料 | 1 | 515 |
| 跨模組輸入、局部記錄與條件式變體比對 | 1 | 516 |
| 可變整數借用、帶資料分支寫回及精確 64 位元運算 | 1 | 517 |
| 整數巨集、原生原子操作與同寬位元重解 | 3 | 520 |
| 保留 unsafe 區塊與未命名函式指標參數 | 2 | 522 |
| 泛型資料、限定關聯型別與具名變體 | 3 | 525 |
| 遞迴欄位巡訪、關聯常數與呼叫慣例 | 1 | 526 |
| 整數內建函式、巨集提前回傳與寬整數 match | 2 | 528 |
| 區塊巨集中的浮點轉整數與重複求值 | 1 | 529 |
| 泛型借用、關聯型別與屬性解析方法 | 2 | 531 |
| 泛型索引表、可變欄位與索引收集 | 2 | 533 |
| 借用列舉的完整比對與巢狀診斷呼叫 | 1 | 534 |
| 巢狀元組、旗標寫入與暫存器轉換 | 1 | 535 |
| 迭代借用、let-else、元組解構與可變參照 | 1 | 536 |
| 查詢金鑰、迭代器和按插入順序收集記錄 | 1 | 537 |
| 可變元組元素、單欄位排序和 MIPS 呼叫慣例 | 1 | 538 |
| 沿呼叫鏈傳遞 Rust 檔名、行號與 Unicode 純量欄位 | 2 | 540 |
| 原生產生器、整數範圍與延後取值 | 1 | 541 |
| 泛型 Visitor、MIR 除錯資訊走訪與位元集合 | 1 | 542 |
| 整數欄位上的 bitflags 和共用唯讀型別契約 | 1 | 543 |
| 受邊界檢查的位元組比較與浮點 SIMD 極值 | 2 | 545 |
| Option 閉包、異質元組與診斷靜態值 | 1 | 546 |
| MIR 選項、保留集合與條件式除錯資訊清理 | 1 | 547 |
| 可攜式 SIMD、飽和運算與遮罩讀寫 | 1 | 548 |
| SanitizerSet、序列化與共用旗標實作 | 2 | 550 |
| 無號整數解析、延遲格式化與 Apple 目標 | 1 | 551 |
| 屬性解析器、跨 crate 巨集和 HIR lint 回呼 | 4 | 555 |
| 具名項目的 lint 回呼與立即計數 | 1 | 556 |
| 宣告式巨集轉錄、屬性查詢與早期 AST 回呼 | 4 | 560 |
| 查詢鍵、動態大小欄位、兩個診斷模組與屬性解析器 | 11 | 571 |
| 跨模組關聯型別、字元判斷、屬性標籤和平台測試 | 5 | 576 |
| 泛型方法、結構模式與整數巨集 | 2 | 578 |
| 跨 crate 分支、THIR 分類、UTF-8 掃描與屬性收集 | 5 | 583 |
| 圖的鄰接表、Unicode 命名與匯入 lint | 3 | 586 |
| 圖走訪與跨模組 Debug 實作 | 2 | 588 |
| 圖走訪測試、C 字串、名稱解析與屬性模式 | 4 | 592 |
| 設定檔、環境選項、格式化、分割與 lint 方法 | 5 | 597 |
| 索引圖、集合鍵、連結器參數與敘述 lint | 5 | 602 |
| 支配樹、寬整數與泛型參數配對 | 7 | 609 |
| Unicode 編輯距離、符號索引與敘述 lint | 4 | 613 |
| 連結圖、Unicode 註解與屬性回呼 | 6 | 619 |
| 外部 crate 參數、C 入口與 UTF-8 錯誤位置 | 10 | 629 |
| 版本巨集、巢狀比對與多個 lint 回呼 | 6 | 635 |
| MIR 走訪、位置索引與列舉巨集 | 4 | 639 |
| 借用迭代器、索引範圍與清理順序 | 3 | 642 |
| 完整 UTF-8 掃描、LEB128 與跨模組走訪 | 5 | 647 |
| 覆蓋率計數、S390x 呼叫慣例、借用診斷與 Windows 資源 | 7 | 654 |
| 權杖串流與巨集追蹤、連結器執行期路徑 | 3 | 657 |
| 控制流計數、委派診斷、Cranelift 腳本與 PowerPC | 5 | 662 |
| Unicode 詞法表、資料流走訪與 WebAssembly 呼叫慣例 | 3 | 665 |
| 同一作用域的 include! 與 MIR 資料流游標 | 2 | 667 |
| Option 提早結束、屬性搜尋、資料流結果與 ARM 呼叫慣例 | 3 | 670 |
| 符號索引、雙向資料流與單檔執行 | 2 | 672 |
| 語言項目、Cranelift 建置工具與空方法 | 3 | 675 |
| 診斷建構、詞法預期集合與 MIR 投影鏈 | 3 | 678 |
| 呼叫慣例名稱、詞元流測試和 parser 的 Native AOT | 2 | 680 |
| 跨 crate 的測試委派、語言項目查詢和 MIR 終止區塊及切片長度改寫 | 4 | 684 |
| ABI 名稱剖析、泛型區間集合與字串程序巨集 | 3 | 687 |
| edition 巨集分派、弱語言項目、MIR 覆蓋率和 Apple 工具探測 | 4 | 691 |
| Cranelift JIT 符號、屬性建構、查詢註冊及計時 | 6 | 697 |
| 可恢復的巨集解析、lint 預期與搜尋路徑 | 4 | 701 |
| 延後診斷、原生函式庫修飾詞和診斷名稱索引 | 4 | 705 |
| 屬性列舉的可變借用、資料流借用與符號表 | 2 | 707 |
| HIR 的位置投影、符號實例與型別大小統計 | 3 | 710 |
| 完整詞法分析與原始字串、文件前言 | 1 | 711 |
| 詞法快照、從空目錄建立 lexer 與 ABI 暫存器建構式 | 2 | 713 |
| 完整格式解析、MIR 清理與診斷原始碼上色 | 3 | 716 |
| 格式解析快照、診斷段落與型別轉換 | 3 | 719 |
| 可變 MIR 走訪、參數檔案與控制流程圖 | 4 | 723 |
| 診斷屬性、型別推導與 lint 取值 | 6 | 729 |
| 衍生巨集、診斷設定與指標轉型 | 7 | 736 |
| 屬性列印、查詢與 lint 名稱 | 4 | 740 |
| 衍生編解碼、對齊與 lint 模式 | 6 | 746 |
| 呼叫慣例、切片與診斷 | 6 | 752 |
| 配置器、文件註解與數值處理 | 8 | 760 |
| 自動微分、巨集權杖和變異性查詢 | 4 | 764 |
| PowerPC64、變異性運算及巨集屬性 | 3 | 767 |
| 非同步 trait lint、屬性鍵值與變異性求解 | 3 | 770 |
| 不穩定功能屬性、借用路徑和內部可變性 | 3 | 773 |
| 變異性限制、巨集屬性與具名匯入優先順序 | 2 | 775 |
| MIR 借用檢查、強制內聯屬性、GPU ABI 和迭代器 lint | 4 | 779 |
| MIR 強制內聯、指標 lint、泛型約束與型別查詢 | 7 | 786 |
| LLVM 外部資源、型別轉送、查詢證明和作用域守衛 | 6 | 792 |
| 借用位置、前綴迭代器與 CrateType 符號 | 3 | 795 |
| 不必要的方法呼叫、遍歷巨集與 LLVM 位元組緩衝區 | 4 | 799 |
| 限制圖迭代、區域關係、型別正規化和容器遍歷 | 4 | 803 |
| LLVM 型別生命期、區域反向索引和 AST 訪客 | 5 | 808 |
| 完整 AST IR 型別和 Polonius 活性索引 | 2 | 810 |
| Polonius 存取、推論變數解析和 trait 選擇結果 | 3 | 813 |
| Cranelift 指令比對、型別摺疊、借用追蹤及隔離匯入 | 7 | 820 |
| SSA 分類、區域診斷和延遲雜湊表 | 3 | 823 |
| 借用約束、型別代換、除錯格式與執行緒區域儲存 | 4 | 827 |
| LLVM 覆蓋率座標、相依圖和快照回滾 | 4 | 831 |
| 相依圖邊表與公開索引序列化 | 2 | 833 |
| 公開介面、搜尋快取與相依圖篩選 | 3 | 836 |
| 查詢回呼與搜尋堆疊 | 2 | 838 |
| 查詢工作、相依快取、求解器委派與讀寫鎖 | 5 | 843 |
| LLVM 除錯資訊、查詢驗證、別名求解與型別格式化 | 4 | 847 |
| Session 路徑、固有別名與型別轉換條件 | 3 | 850 |
| LLVM 命名空間、指標寬度和流程分歧 | 3 | 853 |
| 執行緒區域資料、預期型別與生命週期約束 | 3 | 856 |
| 自動解參照、高階生命週期與區域約束 | 4 | 860 |
| 泛型參數、必要的生命週期與關聯型別查詢 | 3 | 863 |
| 模式欄位、遞迴檢查與共用查詢型別 | 2 | 865 |
| 生命週期、型別走訪與推論回滾 | 3 | 868 |
| 型別比較、常見 trait 查詢與可變枚舉 | 4 | 872 |
| 推論快照、引用解碼與 LLVM 向量 | 5 | 877 |
| 內建 derive、字組記錄、不透明型別與屬性索引 | 7 | 884 |
| 雙字指紋、上游指紋測試與跨 crate 宣告檢查 | 3 | 887 |
| 投影快取和入口查詢 | 2 | 889 |
| MIR 覆蓋率、常數函式與求解器快速路徑 | 3 | 892 |
| MIR 編輯、原始碼位置、診斷和查詢 | 7 | 899 |
| LLVM 與常數求值診斷、MIR 走訪及索引 | 4 | 903 |
| 覆蓋率、反向圖、封裝整數與診斷標籤 | 7 | 910 |
| 比較巨集、Graphviz 和 MIR 運算元 | 5 | 915 |
| Graphviz 測試、切片索引與 MIR 暫存值 | 3 | 918 |
| 定義路徑映射、MIR 控制流程圖與記憶體編碼 | 3 | 921 |
| MIR 陳述式、THIR 區塊與生命週期占位符診斷 | 3 | 924 |
| Shell 格式指示與生命週期參數替換 | 3 | 927 |
| 區間集合、定義雜湊表與 MIR 常數分支 | 5 | 932 |
| 格式轉換、傳遞關係與依賴圖反向索引 | 6 | 938 |
| 診斷參數、數值上限、JSON、ABI 與 MIR 呼叫邊 | 9 | 947 |
| 上限屬性、型別走訪與未對齊欄位的解構 | 3 | 950 |
| 呼叫慣例、巨集診斷、trait 引擎與 MIR 走訪 | 8 | 958 |
| 就地向量展開、借用調整、必要常數與 MIPS64 呼叫慣例 | 4 | 962 |
| 區間運算、SPARC64、型別 IR、屬性和 MIR 分析 | 10 | 972 |
| 來源檔、遮罩、MIR 與型別查詢、cfg 巨集及暫存目錄 | 8 | 980 |
| 格式化 AST、運算子、遞迴條件、版本雜湊、檔案系統與 MIR 參數屬性 | 6 | 986 |
| cfg_select 分支解析、增量檔案測試、MIR 指標檢查與平台查詢 | 4 | 990 |
| 屬性安全檢查與模板、trait 求值和 MIR 展開邊界 | 4 | 994 |
| 屬性穩定度、MIR 圖快取、暫存值和 FFI 堆疊展開檢查 | 4 | 998 |
| ABI、MIR 位置測試、模式借用、特化關係與移除多餘解構 | 5 | 1003 |
| 常數與解構檢查、跳轉表、AST 列印、閉包報表和委派屬性 | 6 | 1009 |
| ABI 與屬性穩定性、匯出符號和 Box 投影檢查 | 4 | 1013 |
| 快速排除型別、借用身分、動態接收器和程式結束碼 | 6 | 1019 |
| 功能開關、固有實作和記憶體配置讀取 | 4 | 1023 |
| MIR 區域變數、型別重映射和函式庫功能收集 | 3 | 1026 |
| 區塊降階、型別更新、區域走訪、函式表及兩個 MIR 階段 | 6 | 1032 |
| 配置橋接、常數修改檢查、合約降階與 ABI 對應 | 4 | 1036 |
| 型別樹、樣式診斷、列印與 canonical 查詢 | 5 | 1041 |
| 具名轉匯、簽章編碼及 MIR 指標檢查 | 4 | 1045 |
| 圖形強連通分量、x86-64 呼叫慣例、型別與別名查詢 | 4 | 1049 |
| ABI 版面建構、靜態項目循環診斷與 MIR 實例本體 | 4 | 1053 |
| SCC 測試、MIR 運算元順序和程式碼生成時的實作選擇 | 3 | 1056 |
| x86 呼叫慣例、零大小型別與反向存活分析 | 4 | 1060 |
| 別名的項目種類與協程的區域約束 | 2 | 1062 |
| 整合獨立 trait 查詢與清除空白清理路徑 | 2 | 1064 |
| 串接覆蓋率計數器、閉包轉換與型別可表示性檢查 | 4 | 1068 |
| 串接 HIR 生命週期走訪、表達式分類與覆蓋率查詢 | 4 | 1072 |
| 布局檢查、分隔符號、原子操作與 E0621 | 4 | 1076 |
| 詞法分析的 token tree、常數值走訪、ABI 查詢與 E0623 | 4 | 1080 |
| 常數檢查入口、列印請求、生命週期說明和兩種後端 | 5 | 1085 |
| 組合語言、GCC 宣告、隱含靜態生命週期及 GDB 除錯資訊 | 4 | 1089 |
| 配置器、GCC 屬性、函式查找、除錯介面和區域生命週期 | 6 | 1095 |
| 巢狀函式、診斷巨集、穩定符號雜湊與列舉除錯資訊 | 4 | 1099 |
| 診斷訊息、Cranelift 例外表及 LLVM 回呼 | 8 | 1107 |
| Cranelift 除錯資料、LLVM 診斷與封存檔、型別清單的穩定雜湊 | 5 | 1112 |
| 閉包捕捉、穩定雜湊測試、Cranelift 指標與虛擬方法表 | 4 | 1116 |
| Cranelift 堆疊展開、增量產物與名稱解析 | 4 | 1120 |
| HIR 模式、作用域與靜態連結 | 8 | 1128 |
| Cranelift 數值轉換、對齊、組合語言測試與 lint 名稱 | 5 | 1133 |
| 展開測試的拼接來源、穩定 crate 與定義雜湊 | 3 | 1136 |
| 型別檢查上下文、模式列印與符號診斷 | 3 | 1139 |

以下為先前使用標準庫、鎖定的套件快取、compiler 測試入口和 Cranelift JIT 設定重建時的 50 份基準。原有 44 份的內容相同，包含 [rc_return.rs](compiler/rustc_thread_pool/src/compile_fail/rc_return.rs)。新增 5 份僅含文件註解的模組和 1 份[私有子模組清單](compiler/rustc_thread_pool/src/compile_fail/mod.rs)，沒有新增編譯器演算法。未翻譯的 2,227 份包含 4 份由 cfg 停用的檔案。下表記錄先前分階段加入依賴時的結果。

| 來源設定 | 完整檔案數 | 新增的翻譯 |
| --- | ---: | --- |
| 只提供 compiler | 19 | 包含 SSA 後端的六份 trait 和 rustc_middle 的 [util/mod.rs](compiler/rustc_middle/src/util/mod.rs)、[util/bug.rs](compiler/rustc_middle/src/util/bug.rs) |
| 加入 synstructure 0.14.0 | 23 | [allocator.rs](compiler/rustc_ast/src/expand/allocator.rs)、[diagnostic_items.rs](compiler/rustc_attr_ir/src/diagnostic_items.rs)、[collapse_macro_debug_info.rs](compiler/rustc_structures/src/collapse_macro_debug_info.rs)、[dependency_format.rs](compiler/rustc_middle/src/middle/dependency_format.rs) |
| 再加入 object 0.39.1 | 24 | [avr.rs](compiler/rustc_target/src/spec/base/avr.rs) |
| 完整依賴設定，含 library 與 rustc-hash 2.1.4 | 30 | [write.rs](compiler/rustc_codegen_ssa/src/traits/write.rs)、[misc.rs](compiler/rustc_codegen_ssa/src/traits/misc.rs)、[debuginfo.rs](compiler/rustc_codegen_ssa/src/traits/debuginfo.rs)、[asm.rs](compiler/rustc_codegen_ssa/src/traits/asm.rs)、[type_.rs](compiler/rustc_codegen_ssa/src/traits/type_.rs)、[typetree.rs](compiler/rustc_ast/src/expand/typetree.rs) |

先前只提供 compiler 的 ARM64 預覽能翻譯 23 個檔案，包含 [rustc_public](compiler/rustc_public/src/unstable/internal_cx/helpers.rs) 和 [rustc_public_bridge](compiler/rustc_public_bridge/src/context/helpers.rs) 的 helpers.rs、GCC 後端的 [coverageinfo.rs](compiler/rustc_codegen_gcc/src/coverageinfo.rs)、SSA 後端的 [intrinsic.rs](compiler/rustc_codegen_ssa/src/traits/intrinsic.rs)、[consts.rs](compiler/rustc_codegen_ssa/src/traits/consts.rs)、[abi.rs](compiler/rustc_codegen_ssa/src/traits/abi.rs)、[statics.rs](compiler/rustc_codegen_ssa/src/traits/statics.rs)、[coverageinfo.rs](compiler/rustc_codegen_ssa/src/traits/coverageinfo.rs) 和 [declare.rs](compiler/rustc_codegen_ssa/src/traits/declare.rs)，以及 [def_use.rs](compiler/rustc_borrowck/src/def_use.rs)、 [unicode.rs](compiler/rustc_ast/src/util/unicode.rs)、[conversions.rs](compiler/rustc_codegen_llvm/src/llvm/conversions.rs) 和只轉送型別的 [method_autoderef.rs](compiler/rustc_trait_selection/src/traits/query/method_autoderef.rs)。

完整依賴設定下，SSA 的 [traits](compiler/rustc_codegen_ssa/src/traits) 有 13 個子模組，其中 11 個已完整翻譯。`backend.rs` 和 `builder.rs` 還沒完成，因此 `traits/mod.rs` 的完整重新匯出也仍在等待。以 [write.ts](output/rustc_codegen_ssa/src/traits/write.ts) 為例，`WriteBackendMethods` 保留預設方法，`WriteBackendMethods.Static<Self>` 描述實作端要提供的關聯函式。這份介面沒有實作 LLVM 或 GCC 的 LTO 演算法。

## Phase 1 · rustc_session 輸出設定

從 output.rs 的 define_output_types! 讀取變體、簡寫、附檔名與說明。config.rs 投影 build_session_options 的 edition、crate_name、unstable_opts 和 output_types，連同 parse_output_types 與 split_out_file_name 重建。用 `bun src/session-fragment.ts` 產生，兩份片段相似度 97.37% 和 60.58%。穩定選項子集以外的 -Z 仍未支援，edition 只驗證年份。ts 由主機擴充。

最初直接用 Map 改寫輸出解析只有 47.64%，保留輸出型別 API 並串接實際需要的 session 設定後通過。Bun 1.5.0 Canary Linux ARM64 單檔與實際呼叫皆為 0 causes。實際呼叫需在 list.split 前明確轉為字串。CLI 與 session 測試 7 項通過。

## Phase 1 · 編譯期 Query 最小路徑

先將 parse 和 lowerParsed 分開，讓 callbacks 可以在巨集展開前檢查 AST。每次編譯建立獨立 CompilerQueries，由 resolver_for_lowering、mir_built 和 codegen 依需要呼叫 provider。結果只在這次編譯內重用，偵測到遞迴時列出依賴鏈，發生錯誤後不在已變動的 AST 上重試。這一層尚無跨編譯的增量快取。

Linux ARM64 Bun 1.5.0 Canary 上，以泛型 Query<T> 和 closure 混用 HIR、MIR、IR 的實驗得到 318 causes。改用有具體型別的欄位和直接方法，src/rustc.ts 回到 0 causes。Native AOT 產生的 Hello World IR 與先前驗證檔逐位元組一致，14 項測試通過。

## Phase 1 · rustc_interface 的 session 生命週期

run_compiler 選取 backend 初始化、建立 session、psess_created、track_state、執行回呼與診斷結束流程。用 Bun 的 Promise 和例外承接 unwind，在回呼拋錯時仍會結束診斷並傳回原錯誤。尚未移植 thread pool、完整 target 設定與 rustc 的診斷格式。片段相似度 60.06%，Linux ARM64 單檔 AOT 0 causes。tests/driver-interface.test.ts 可驗證生成結果、執行順序與錯誤傳遞。

## Phase 1 · 上游入口與 driver 接管 Hello World

透過 `bun src/session-fragment.ts` 和 `bun src/driver-fragment.ts` 重建下列片段。產生器按順序選取上游操作，找不到必要呼叫就停止。各分數只比較選取的 Rust 與對應 TS。整樹的完整檔案數不變，局部翻譯由 55 增至 62 個。

| 上游檔案 | 本次涵蓋範圍 | 相似度 |
|---|---|---:|
| rustc_session/src/output.rs | 輸出種類與副檔名表 | 97.37% |
| rustc_session/src/config.rs | edition、crate name、emit 與輸出路徑 | 60.58% |
| rustc_interface/src/interface.rs | run_compiler、session、hooks、結束診斷 | 60.17% |
| rustc_driver_impl/src/allocator.rs | 未啟用 jemalloc 的空巨集分支 | 64.71% |
| rustc_driver_impl/src/lib.rs | Callbacks、compiler_entrypoint、Compilation、退出狀態與 main | 61.54% |
| rustc_driver/src/lib.rs | 重新匯出 driver 實作 | 61.76% |
| rustc/src/main.rs | 配置器呼叫、main 和 ExitCode | 60.00% |

第一版 driver 寫成較長的匯入和型別路徑只有 56.40%。現在保留呼叫形式，用短模組別名和具體的 host 型別。重新匯出使用 package.json 的私有 imports 映射 `#rustc_driver_impl::`，讓安裝在 node_modules 下的套件也能定位片段。main 旁的 deps.ts 是產生的綁定，將 ExitCode 對應至 Promise<number>。未實作 jemalloc、ICE hook、訊號處理、time passes 或完整編譯診斷。

### 整合後的 AOT

各檔獨立測量為 0 causes，第一版整合入口卻有 389 causes。以最小程式加回選項解析，發現錯誤訊息在展開 Map keys 後呼叫 map 會影響 AST 型別推斷。改為直接迴圈，明確初始化可選 hooks，讓 session 和 query 使用組合，並在 run_compiler 內直接捕捉例外。標準輸入經 Response 讀取位元組，重用既有 File 的 UTF-8 檢查。混合輸出只讀一次 stdin。

Linux PRoot 與原生 Termux ARM64 均使用 Bun 1.5.0-canary.1+086e1593d。tests/driver-aot.ts 經實際翻譯入口到 LLVM IR，兩邊皆為 0 causes。這項數字不含翻譯器和完整 CLI。頂層解析基礎參數並處理資訊指令、TS 翻譯、輸出路徑和 Clang。driver 接手編譯選項、階段及退出狀態。full_analysis 目前只要求支援範圍內的 MIR，link 在此交付 IR 給主機端，尚無完整型別檢查或 rustc linker。

### Phase 1 驗收

Linux ARM64 逐檔檢查 43 份完整翻譯與 62 份片段，另測 deps.ts、src/rustc.ts 及整合探針，108 次 Native AOT 均為 0 causes。tests/driver-entry.test.ts 會重新編譯整合探針並檢查 JSON、正確輸入的 IR 和解析失敗時的退出碼。兩個環境的 JIT 與 AOT IR 均與 Phase 0 的 Hello World 基準逐位元組相同。經 llvm-as-19 和 Clang 產生的執行檔印出 `Hello, world!` 並換行。

另用 x86_64-unknown-linux-gnu 產生物件檔，透過 ld.lld 搭配臨時的 Linux 啟動碼、write 與 exit 系統呼叫，在 qemu-x86_64 得到同樣輸出。此項只驗證目標產碼，未使用完整 x64 sysroot。離線 npm pack 解開到 node_modules 後，JIT 和 --build-aot 產物皆能編譯 Hello World，錯誤 emit 回傳 1。

## 註解 · rustc_lexer

`bun src/parse-fragment.ts` 現在選取上游的 line_comment 與 block_comment。翻譯器支援以游標呼叫為主體的字元 match、byte 字元、usize、累加減、break 及帶條件的欄位值。保留上游的深度計數、doc_style 與 terminated。strip_shebang 略過非文件註解，仍能看見後方的左方括號。

原本 eat_until 把剩餘文字整份轉成 Buffer，整合入口出現 379 causes。直接熔合搜尋和切片讓 lexer 相似度降至 59.71%，未採用。改保留 memchr 和 match 呼叫，ASCII 用 indexOf 找位置，長度只量消耗的 UTF-8 前綴。非 ASCII 按實際位元組搜尋，切片拒絕落在多位元組字元內。用 suffix_start 欄位區分字串與註解的 payload 後，Linux ARM64 的 lexer、parse 和 driver 探針均為 0 causes。另測的 tests/cursor-aot.ts 有 1 cause，基準 df272da 的同一探針在相同位置也有 1 cause。

rustc_lexer/src/lib.rs 片段相似度 60.42%，獨立游標測試的子片段 60.00%。43 項測試通過，包含 5,000 層巢狀、未結束的區塊、CRLF、中文、組合字元、旗幟和 ZWJ emoji。此步只完成低階掃描。

## 註解 · rustc_parse 的 Lexer 與 rustc_ast

從 next_token_from_cursor 翻譯兩種註解分支、cook_doc_comment 與 report_unterminated_block_comment。一般註解保留分隔效果，文件註解保留行或區塊、內或外、完整原文及 UTF-8 span。編譯器會回報 E0758 和文件註解中獨立的 CR。此片段未包含雙向文字 lint、未閉合巢狀註解的輔助標籤。此階段已建立 AST 文件屬性型別，尚未接到 parser 的屬性收集。

第一版 Lexer 片段相似度 58.18%。保留上游的診斷建立、錯誤代碼與發出步驟後通過。DocComment 與 Ident 共用 first、second 會讓整合探針有 48 causes，將三欄 tuple 包進 value 也會讓字串 literal 的型別合流。改以 Triple 的獨立欄位、獨立標籤讀取和一欄變體的欄位檢查解決。Lexer 片段 60.94%，ast.rs 片段 60.20%。Linux ARM64 的兩個輸出、lexer、parse、src/rustc.ts 與 driver 整合探針均為 0 causes。73 項相關測試通過，包括 Unicode 原文、絕對位元組位置、標點黏合與引號內的註解符號。

## 註解 · AST 屬性建構

rustc_ast/src/attr/mod.rs 新增 AttrIdGenerator 和 mk_doc_comment 片段。直接展開 JS 計數器只有 52.51%，改以既有的原子型別介面保留 new、fetch_add、Ordering.Relaxed 與 AttrId.from_u32 後為 60.12%。每個 ParseSess 有獨立的 32 位元計數器。Bun 對 SharedArrayBuffer 建構有 1 cause，在目前單一執行緒、未跨 Worker 共用 ParseSess 的情況下，採用 Uint32Array(1) 搭配 Atomics.add。若日後跨 Worker 共用 session，需加上共用儲存。使用共用的 None 匯出避免 token 規則在載入屬性模組時提前讀取未初始化的值。

Linux ARM64 的新片段、實際產生屬性的探針、src/rustc.ts 和 driver 整合探針均為 0 causes。34 項測試通過，包含不同 session 的 ID、溢位與未正規化的 UTF-8 字串。

## 註解 · 文件屬性接上 parser

新增 rustc_parse/src/parser/attr.rs 的文件註解分支，從上游取出兩個屬性迴圈、樣式判斷、E0753 與 mk_doc_comment 呼叫。將 if let 的 tuple 解構與型別判斷放在同一處，沿用三個 Rust 綁定名。只保留未啟用 token capture 的 AttrWrapper 欄位。crate、函式、函式內層及巨集陳述式均接收對應的屬性。錯置內層文件註解、沒有後續 item 的外層註解與區塊尾端的 E0585 均會阻止編譯。一般屬性、延後捕捉、文件產生及 lint 警告仍未涵蓋。

改成直接跳出迴圈時 attr.rs 只有 46.95%，保留樣式判斷、None 分支、start_pos 與 tuple 呼叫後為 63.54%。item.rs 63.44%，stmt.rs 61.96%。Bun 將問題歸到 token_joint_hidden，但 explain 的 uses 指向讀取註解欄位。調整匹配後另有兩個格式化參數的原因，改由格式化用的 Vec.new 單獨配置陣列解決，保留上游的格式化呼叫。83 項相關測試通過。上述輸出、格式化 AST、src/rustc.ts、driver、lexer 和 parse 探針均為 0 causes。額外的 tests/parser-aot.ts 與 tests/cursor-aot.ts 目前各有 1 cause，兩者在 df272da 分別為 2 與 1，後續檢查 TokenTree 的欄位推斷。

## 註解 · UTF-8 切片

每次讀取 doc 內容時從字串開頭重新計算位元組邊界，會讓連續註解的解析時間隨長度呈平方成長。Lexer 現在持有該份來源自己的 UTF-8 切片游標。順向重用位置，往回讀取時從頭開始，純 ASCII 的索引直接對應。錯誤訊息保留 start 或 end 的差別。Linux ARM64 實測同一份 2,000 行中文與組合 emoji 文件註解，修改前一次約 523 ms，修改後三次 13、16、24 ms。此為局部 JIT 觀察，未作為效能門檻。

Lexer 片段相似度 60.92%。獨立輸出、lexer、parse、parse-format、src/rustc.ts 和 driver Native AOT 探針為 0 causes。71 項測試通過，包含 4,096 個連續文件註解、反向切片與每個 UTF-8 邊界。

## 註解 · ParseSess 載入順序

完整測試發現獨立執行 tests/parser-aot.ts 時，從 stream 載入 ParseSess 會經過 AttrIdGenerator、AST、tokenstream，再回到尚未初始化的 LazyLock。先將持有 SourceMap、AttrIdGenerator 的工作階段獨立出來，避免底層 token 和 stream 載入時建立對工作階段的執行期依賴。parse 與 cursor 探針也列出文件註解的本文、種類和樣式。

從四種不同的模組開頭各啟動一次 Bun，在每個新程序中解析同一段含膚色修飾和 ZWJ 的文件註解，確認 AST 文字一致。53 項相關測試及 217 個檔案的嚴格檢查通過，src/rustc.ts 與 driver 探針維持 0 causes。

## 註解 · TokenTree 的 Native AOT 推斷

Bun 的報告分別指向 cook_doc_comment 與 Some(Delimiter.Parenthesis)，追蹤 uses 後發現兩者都在 TokenCursor.inlined_next_and_bump 讀取欄位。先區分四欄的 Delimited，再驗證兩欄的 Token，並在原有 debug_assert 中確認 Token 類別，讓 Bun 分開推斷 DelimSpan 和 Token。由 stream 相容層統一匯出 token 模組、建構子與帶資料的型別別名。

tokenstream.rs 片段相似度 60.31%。Linux ARM64 的 tokenstream、src/rustc.ts、driver、stream、parser、cursor、parse、tree 共八個入口均為 0 causes。54 項測試通過。回歸測試會實際編譯 parse、cursor、parser 三個探針，以混合巢狀註解和 emoji 的原始碼驗證原生輸出與 JIT 逐位元組相同。

## 註解 · 翻譯器的 UTF-8 驗證

單獨執行 --emit=ts 時，原本的文字讀取會把錯誤位元組替換成 U+FFFD。若位元組在註解內，翻譯可能直接成功。現在翻譯器在斷詞前用 Bun 的 TextDecoder 開啟 fatal 模式，對單檔與目錄中讀入的 Rust 來源做同一項檢查。編譯器的 SourceMap 仍自行保留 BOM 與原始位元組位置。

針對 stdin、單檔及目錄，在註解內放入合法的 U+FFFD 加上被截斷的四位元組序列，確認回報 invalid UTF-8 並保留既有單檔輸出。合法的 BOM、U+FFFD 與 emoji 可正常翻譯。

## 註解 · --emit=ts 與整樹預覽

翻譯器的 Hello World 路徑改用既有 rustTokens，保留斷詞位置以便報告原始行號。一般與文件註解都不會成為 main 的 TS 程式碼。宣告由 token 判斷，將頂層宣告標頭中間的行註解移到該段前面，並在 JS 額外辨識的換行字元後補上行註解標記。最初移動所有群組內的註解會破壞 borrowck 的 match 分支，現在只調整頂層，def_use.rs 仍為 66.44%。Rust 允許巢狀區塊註解，在 TS 保留文件範例時逐行加上 //，避免內層結尾讓後面的文字變成程式碼。

現在可辨認以區塊文件註解開頭的 rustc_thread_pool/src/compile_fail/rc_return.rs。兩個空 mod 直接用 namespace 只有 48.39%，舊式 module 無法通過 Bun 的 TS1540。無成員的私有 inline 模組改用 const 綁定空物件，保留名稱與文件範例，相似度 60.00%，AOT 0 causes。此檔的 Rust compile_fail 範例仍是註解，未執行 doctest 或實作其型別檢查。

ARM64 與 x64 以標準庫、套件快取、三份鎖檔、compiler 測試入口及 Cranelift JIT 設定重建至暫存目錄。兩棵輸出樹一致，原先 43 個完整翻譯的 .ts 內容都沒有改動。兩組均有 44 份完整翻譯，2,233 個尚未支援的檔案，回傳狀態 1。只提供 compiler 的 ARM64 預覽為 23 份完整翻譯。--emit=ts 的 main 語法仍限於 println! 字串常值，文件註解的位置驗證由編譯路徑負責。

## 註解 · 編譯結果驗收

在 Linux ARM64 用本機 rustc 1.96.0 的 --edition=2021 --emit=metadata 作為獨立比對，涵蓋 161 份 Hello World 變體。91 份接受、70 份拒絕，與 TypeScript 版產生 LLVM IR 的成敗一致。這項測量只比對是否接受輸入，未逐字比較診斷或警告。現在 tests/comments.test.ts 直接用 Bun 重跑 15 種一般註解與 4 種文件註解在 13 個位置的案例，無需官方 rustc。

同一份程式加入六種註解與多層巢狀後，TS、MIR、LLVM IR 都與未加註解的版本逐位元組相同。原先範例的 IR 也與 Phase 1 相同。llvm-as-19 和 opt-19 驗證 IR，Clang 產生 ARM64 執行檔。Linux PRoot、Termux 原生及以臨時啟動碼連結的 QEMU x64 均印出 `Hello, 臺灣👩🏽‍💻 🇹🇼 é // /* */`，含換行共 51 位元組。x64 使用交叉編譯的應用程式，未在 x64 實機編譯 rustc。

Linux PRoot 與原生 Termux ARM64 均使用 Bun 1.5.0-canary.1+086e1593d。兩邊分別檢查 44 個完整翻譯、64 個片段、output/rustc/src/deps.ts、src/rustc.ts 和 tests/driver-aot.ts，共 111 個入口，各自均為 0 causes。完整 CLI 內含翻譯器，另外以 --build-aot 的功能測試驗收。獨立重建 AST、Lexer、TokenStream、屬性、陳述式與 item 等 10 個片段後，檔案內容均與已提交的 output 相同。

## 註解 · 字串中的跳脫與 emoji

文件註解和字串內都可能出現反斜線。原本編譯器已能解讀 \u{1F469}\u{1f3fd}\u{200d}\u{1f4bb}，--emit=ts 的局部實作卻會拒絕。把已有的字串解碼器抽到 src/unescape.ts，兩邊共用 Unicode 純量、ASCII 十六進位和續行的處理。println! 在跳脫解碼之後才檢查成對的大括號。註解內的反斜線不會經過解碼器。

Linux ARM64 的 32 項相關測試與 Termux 原生的 133 項測試通過。用直接書寫的 👩🏽‍💻 與 🇹🇼 比對跳脫版本的 TS 和 LLVM IR，並執行獨立 AOT CLI 產生的程式。另有非法代理碼與超過 U+10FFFF 的拒絕案例。兩邊重測 111 個 AOT 入口皆為 0 causes。

## 註解 · 保留 ParseSess 匯入介面

初版拆分會使既有程式無法從 src/parse-compat.ts 建立 ParseSess。現在由 src/token-compat.ts 提供底層 token、span 與 UTF-8 切片，符號和 token 片段都從該處匯入。src/parse-compat.ts 保留 ParseSess、診斷介面與原先的匯出項目。測試分別從 token-compat、stream、ast、翻譯後的 tokenstream 及 parse-compat 啟動，確認五種載入順序都能將含 emoji 的註解解析為文件屬性。

symbol.rs 相似度 61.42%，token.rs 相似度 61.57%。52 項相關測試通過，既有 ParseSess 使用端可沿用原路徑。

## 註解 · JIT、Native AOT 與 Android container 最終驗收

Linux ARM64 PRoot 完整測試 845 項通過，Termux 原生 20 個相關測試檔共 143 項通過。兩邊的獨立 AOT CLI 都重跑了 161 個註解案例。每個案例的退出狀態及標準輸出的 IR 均與編譯核心一致。另測 5,000 層巢狀、4,096 個連續文件註解與 1,600,004 位元組的單行註解，都與無註解版產生相同 IR。單獨檢查的 111 個 AOT 入口在兩邊均維持 0 causes。包含翻譯器的完整 CLI 建置仍會出現 Bun 對工作目錄及動態正規表示式的警告，已測試移動後執行。

用 npm pack 離線打包並在乾淨目錄用 bunx --no-install 驗證 README。執行紀錄顯示載入本機套件裡的 rustc_driver_impl。沒有發佈新版本。舊 npm 0.1.1 遇到範例的 // hello.rs 會在 LLVM IR 路徑回報 untranslated: line_comment。

Android 16 ARM64、Bun 1.5.0-canary.1+086e1593d。使用 bunproot --android-container 分別測試套件版、Termux 建置的獨立執行檔及容器內建置的獨立執行檔。遮蔽 /bin/bun 和 /bin/node，單檔仍可產生 LLVM IR 與 TS。README 範例、混合文件註解、Unicode 跳脫三份輸入的 IR／TS 大小依序為 1,342／63、1,459／100、1,430／87 位元組。每組均逐位元組相同。

只有系統檔的 Android 容器缺少 Clang，要求直接連結會回傳狀態 1。掛入 Termux 的 Clang、LLD 21.1.8 和函式庫後，clang -v 顯示前端路徑被解析為 bun -cc1。容器內使用 -no-canonical-prefixes 後改為 clang -cc1，三個程式都能直接在容器內連結和執行，輸出與 Bun 執行 TS 相同。已用全新的兩個目錄重跑[容器驗證步驟](DEVELOPMENT.md#在-android-容器驗證)。

## Phase 2 · 數字詞法

從 rustc_lexer/src/lib.rs 補上 number、eat_decimal_digits、eat_hexadecimal_digits、eat_float_exponent。共用的游標翻譯器現在處理含字元範圍的多選模式、loop、break 和可提前回傳的帶資料變體。保留第一個小數點與方法名稱、範圍的區別。1f32 在這一層仍是整數 token，後續會依後綴分類。

rustc_parse/src/lexer/mod.rs 的整數和浮點診斷第一版相似度 56.39%。保留位元組位置與診斷順序，省去 emit_err 之後的錯誤恢復，先處理字串，再依原序處理整數與浮點數。單靠 tag 判斷讓整合 driver 有 2 causes，parse 探針有 6 causes。按 terminated、empty_int、empty_exponent 區分負載後全部消除。進位數字迴圈只走過 lexer 已切出的 ASCII 部分，Unicode 前綴仍走 UTF-8 游標。

兩個片段分別為 61.43% 與 60.68%。Linux ARM64 的兩份輸出、lexer、parse、parser、src/rustc.ts 和 driver 探針皆為 0 causes。38 項詞法與註解測試通過，含二、八、十、十六進位，指數、後綴及 emoji 後的錯誤位置。此步只到 token。

## Phase 2 · AST 與運算子

從 rustc_ast/src/ast.rs 投影識別字和萬用模式、按值綁定、宣告與初始化、三欄運算式和型別路徑。BinOpKind、AssignOpKind 和 from_assign 保留上游列舉順序和對照表。rustc_ast/src/util/parser.rs 新增 AssocOp::from_token、ExprPrecedence、Fixity 及比較判斷。只投影二元、賦值和複合賦值，尚未處理 cast、range 和語法錯誤恢復。

from_token 逐個 case 的候選為 57.12%，把 Map 移到模組底部為 42.24%。選擇在原方法內按原序建表並快取，61.26%。AST 的 switch 為 57.13%，改用可重用的 cases 和 arms，並在第一次查詢時才讀取循環匯入的列舉值，60.88%。兩個產物與 driver 為 0 causes，184 檔嚴格檢查通過。12 項相關測試通過，包含 18 種二元運算、11 種賦值和變動上游後重新產生的對照表。尚未接到 parse_expr。

## Phase 2 · 運算式優先順序

從 rustc_parse/src/parser/expr.rs 加入 parse_expr_assoc、parse_expr_assoc_rest、check_assoc_op、括號、布林、負號與反相。使用原始 Fixity 和 Bound 控制右側運算式的最小優先順序。parse_expr_res 的限制只投影此處可用的分支，拒絕連續比較。共用 matchArms 現在會跨過 closure 的參數清單。src/projection.ts 的 select 會依序在 Rust token 裡核對選取的範圍，找不到時停止產生。

運算式初版為 57.88%。恢復 finish_parsing_bin_op、parse_outer_attributes、SeqSep 和 interpolated_or_expr_span 的呼叫，並保留各運算子的 span。開始使用括號與前綴運算後，整合 driver 出現 370 causes。逐步隔離後發現括號運算式和陳述式共用 data，遞迴的一元運算又把 kind 合流到其他負載。改用一處建立具名欄位、括號和運算子各用獨立欄位，一元運算回傳具體的 Unary 配對。兩個列舉表各自延後建立，避免循環匯入和呼叫目標混合。

expr.rs 60.77%，parser/mod.rs 60.34%，ast.rs 60.79%。34 項測試通過。driver、src/rustc.ts、parser 和 HIR 運算式探針及上述翻譯輸出在 Linux ARM64 均為 0 causes。此步只解析運算式，尚未產生數值的 MIR。

## Phase 2 · 區域宣告與模式

投影 rustc_parse/src/parser/pat.rs 的按值識別字、mut 與萬用模式，stmt.rs 的 parse_local、parse_initializer、分號及路徑開頭的運算式，ty.rs 的型別路徑。保留冒號、模式、運算式與整個宣告的 UTF-8 範圍。限定簡單模式，不做解構或語法修復。

整合 driver 時，跨層共用的資料欄位使 Bun 難以辨認模式、名稱解析與 token 的物件。為宣告與初始值分開欄位，Pat 與 Definition 使用具體類別。詞法分析、巨集轉錄和 token 黏合共用 TokenPair，使 tag 能直接讀取二欄負載。只換 lexer 的候選會產生 201 causes，一起更新所有建立點後歸零。

ast.rs 60.72%，pat.rs 65.94%，ty.rs 65.32%，stmt.rs 60.15%，quoted.rs 62.51%，lexer/mod.rs 60.66%。這六個產物、src/rustc.ts 與實際 driver 均為 0 causes。65 項相關測試和 222 檔嚴格檢查通過。下一步接續格式參數、解析區域名稱與降低。

## Phase 2 · 格式參數

rustc_parse_format 投影 argument、position、word、integer、format、count 與 next 的單大括號分支。以 Unicode 純量前進，保存 UTF-8 位元組範圍。rustc_builtin_macros/src/format.rs 對應隱式、編號、具名及捕捉參數，多次引用共用索引，保留原運算式。支援缺少或多餘參數、無效格式 trait 診斷。格式解析可辨識旗標與數值寬度，這不代表後端已能執行完整格式規格。

第一版格式解析 54.57%，納入格式規格和 count 的原始流程、由欄位型別產生 Default 後為 60.30%。巨集 56.12%，還原上游診斷及重複編號的去重流程後為 60.62%。格式 AST 為 60.96%。整合時展開 Set 再用 callback 排序讓資料形狀擴散到其他層，最高出現 442 causes。改用 Uint32Array 原生數字排序、Set 儲存已用參數，位置負載與巨集陳述式分開，並用 Span.with_root_ctxt。三個產物、格式探針、src/rustc.ts 和 driver 皆為 0 causes，31 項測試與 195 檔嚴格檢查通過。含參數的 template 仍需下游接手。

## Phase 2 · 數值型別

從 rustc_ast_ir/src/lib.rs 產生 IntTy、UintTy、FloatTy 的名稱與位元數、正負號轉換、指標寬度正規化和 Mutability。isize 與 usize 在指定目標前回傳 None，測試分別代入 16、32、64 位元。按上游 enum 和 match 配對擷取，未知值拒絕。沿用 token-compat 的 lookup 並擴充值域，保留 0 與 null。

switch 48.73%，以 Map 閉包實作各方法 49.49%。保留方法和原順序的配對表達到 60.14%，但合併 enum/namespace 會有 18 個 computed-name。改用獨立的 Impl 物件後 60.56%，產物和兩個入口皆 0 causes。10 項相關測試與 185 檔嚴格檢查通過。此處包含上游 f16 和 f128 的名稱，實際編譯優先支援穩定的 f32 與 f64。

## Phase 2 · 數值與布林字面值

rustc_ast 的 LitKind 擴充到 Int、Float、Bool。用 rustc_span 的 sym 與上游 match 產生後綴對照，含 1f32 這類整數 token 轉浮點值的情況。使用 BigInt 實作 u128::from_str_radix 的相容層，限制有效位數與範圍，保留上游十進位浮點符號給後續型別推導。巨集要求字串時檢查實際變體。

直接把符號轉成字串的初版 literal.rs 56.96%，保留 sym 與 ast 的名稱後為 60.19%。ast.rs 60.10%，symbol.rs 60.26%，util.rs 60.83%。以 Scalar 保存 tag 與兩欄負載，token 檢查正向區分物件，避免 AOT 把數字與 token 物件合流。四個產物、兩個入口、literal 與 parse 探針 0 causes。57 項測試與 230 檔嚴格檢查通過，涵蓋四種進位、u128 兩側邊界及錯誤後綴。

## Phase 2 · HIR 區域變數、型別與運算

投影 rustc_ast_lowering 的 lower_local、lower_pat_ident、lower_ty、lower_res 與運算式分支。區域變數使用當前 owner 的 NodeId → ItemLocalId 對照。保留括號的 span、原始運算子與賦值位置，讓後續型別檢查及 MIR 能辨識同名的不同綁定。

最初合併後 driver 有 484 個 causes。調整 AST 與 HIR 各自的 enum payload，將括號型別、tuple、賦值符號和運算元分欄。以 Ty、Binding、Scalar 等執行期類別確保資料來源。AST 一度 59.88%，依上游順序擷取實際 use 後達 60.19%。ty.rs 64.70%，hir.rs 60.58%，lowering 的 lib、expr、pat、block、path 分別 60.29%、61.25%、60.54%、63.78%、66.63%。這八份產物、src/rustc.ts、driver 與 expr 探針均為 0 causes。32 項相關測試通過。

## Phase 2 · 原生註解測試回歸

完整測試找出 cursor 與 parser 探針各有兩個 unknown-object。依 TokenPair 分辨識別字並獨立讀取 literal，讓原生編譯器看見各自的 payload。投影 Ok(Box::new(x)) 時直接保留 Ok(x)，避免共用 Box.new 混合 DelimArgs 與其他型別。parser/mod.rs 60.33%。游標、解析器、翻譯檔與兩個整合入口均回到 0 causes，20 項相關測試通過。另有一個既有的查詢匯入測試超過 5 秒，單獨以 30 秒上限重跑通過。

## Phase 2 · 名稱解析與遮蔽

在巨集展開與 HIR lowering 之間接入 rustc_resolve 的 LateResolutionVisitor。依上游順序先解析註記與初始值，最後加入綁定。每個區塊有自己的值作用域。型別與值分開查找，保留巨集已經解析好的 std 路徑。Bun 的 Map 儲存已正規化名稱、節點解析結果與模式位置。對尚未實作的模組、多段路徑及複合模式不做推測。

最小的 late.rs 流程只有 49.86%。納入原本的診斷範圍、命名空間回退、浮點功能檢查與模式綁定流程後為 60.21%。AOT 一度出現 27 個 causes，將診斷資料縮成所需的 Span，分開各種 Res 類別，以同質陣列保存作用域。hir.rs 的 PrimTy 對照 60.06%，symbol.rs 60.15%，lowering/path.rs 66.43%。全部四個產物及三個整合入口均為 0 causes。19 項相關測試通過，含初始化時同名遮蔽、中文名稱、組合字、尚未宣告的格式捕獲、錯誤型別名稱。

## Phase 2 · 格式字串與引數的 HIR

格式巨集沿用上游 expand_format_args。無引數時仍呼叫 from_str。帶引數時建構 Arguments::new 的 bytecode 和依來源順序求值的 HIR tuple。格式化特徵與引數位置依上游 argmap 去重，先把對照附在 ByteSymbol 上，等 libcore 載入再接正式的 Argument 建構器。格式編碼涵蓋旗標與寬度等欄位，後端仍須明確檢查可用的規格。

格式片段從 59.70% 到 60.68%。Buffer.from 及混合陣列在整合探針造成 636 個 causes，改走與 lexer 相同的 TextEncoder 原生 API，加上專用位元組向量及集中設定 opcode。ast.rs 60.15%，lowering/expr.rs 61.75%。三份產物及三個整合入口均為 0 causes。47 項測試通過，含 65,535 位元組附近的 emoji 分段、重複索引與不同格式共用同一引數。

## Phase 2 · HIR 型別檢查與基本推導

在 TyCtxt.typeck 執行 rustc_hir_typeck 的宣告、語句、區塊、呼叫、運算式和數值回退流程。區域變數依 HirId 連到可合併的型別變數，後續使用能約束先前未註記的型別。整數和浮點數分別回退到 i32、f64。內建運算依照 op.rs 的分類檢查，賦值另檢查已初始化和可變性。暫以 std 輸出函式及 fmt::Arguments 的已知簽名代替外部 crate 的型別資訊。支援純量的範圍內會先檢查負號與運算子，不包含一般 trait 求解、借用檢查或分支間的資料流分析。

最初的 checks 只轉了部分字面值和宣告，47.83%。補足位元組陣列、區塊結果合併、實際引數檢查後 60.22%。op.rs 70.63%，callee.rs 62.95%，expr.rs 65.30%，fallback.rs 74.36%，THIR cx/expr.rs 61.96%。整合 AOT 從 13 個 causes 降到 0。HIR 獨立儲存一元數字代碼與帶跨度的二元運算，使用 Scalar、BindingPat、Definition 及型別變數的實際資料形狀檢查。THIR 原生探針也對 Scalar 做檢查。六個翻譯檔、編譯器與 driver、thir、hir、lower、expr 探針均 0 causes。27 項測試、425 個斷言通過。驗收範例此時能推導出兩個 i32，後續仍需在 THIR、MIR、LLVM 實作這些節點。

## Phase 2 · 字面值溢位、整數範圍和浮點捨入

沿用 rustc_abi 的 Integer 與 rustc_lint 的 TypeLimits。型別檢查時保留相關 HIR 節點的先序順序，數值推導完成後才檢查字面值和比較。以 HirId 配對直接負號，允許 -128i8，拒絕 128i8。運算結果的溢位另由 MIR 和後端負責。當前目標的指標寬度皆是 64 位元，isize 與 usize 依目標寬度正規化。警告與錯誤分開處理，超界整數可提供更合適的型別。

JS 的 Number 先轉 f64 再捨入 f32，若第一步捨入正好停在相鄰 f32 的中點，第二步有機會捨入到另一側。只在這個窄範圍內用 bigint 計算精確中點並比較原始十進位，保留其他輸入的 Bun 原生路徑。5 個中點與邊界的 32 位元位元樣式都與原版 rustc 相同。

整數 ABI 60.60%，types.rs 60.26%，types/literal.rs 60.60%。初版整合 AOT 有 46 個 causes，改用固定排列的範圍表、明確的 bigint 寬化與分開的警告入口後，三個產物、driver、THIR 和編譯器整合探針均為 0。13 項測試、304 個斷言通過，含 8 到 128 位元、無號、推導後的超界、比較方向、浮點無窮與次正規值。

## Phase 2 · THIR 區域宣告和模式

從 rustc_middle 展開 THIR 的 Let、模式、運算式和 MIR 運算子。型別記錄提供 pat_binding_modes 和 user_provided_types，讓 pattern/mod.rs 的投影留下可變性、綁定 ID、來源 span 與使用者型別註記。每個 let 都有獨立的初始化 scope 和後續 scope，省略初始值仍保留 None。此處僅含簡單識別字與萬用模式。

模式的工廠與 PatCtxt 放在同一個 class，依 Rust 的定義順序產生，從 56.62% 提升至 60.61%。thir.rs 66.79%，mir/syntax.rs 71.19%，THIR cx/block.rs 63.36%，cx/mod.rs 60.02%，cx/expr.rs 62.07%。六個產物及 THIR、driver、編譯器探針均 0 causes。17 項測試通過，包含中文綁定、明示底線的型別推導及沒有初始值的宣告。

## Phase 2 · THIR 運算與引數順序

依 cx/expr.rs 的 bin_op、assign_op 配對 HIR 與 MIR 運算子。保留短路運算、一般運算、賦值和複合賦值的區別，只有貼著字面值的負號折入 Literal。變數以同一函式內的 HirId 索引配對。格式參數的 tuple 維持原始求值順序，即使模板要求反向印出也一樣。

cx/expr.rs 61.11%，產物、driver、THIR 和編譯器整合 AOT 均為 0 causes。四項 THIR 測試通過。

## Phase 2 · MIR 敘述與運算元

IR 型別翻譯可處理 Box 包住的二元組、多欄位 tuple variant 和巢狀泛型。StatementKind 包含 Assign 與儲存期界線，Rvalue 保留 Use、UnaryOp、BinaryOp、Aggregate。CFG 的 statements_mut、push、push_assign、push_assign_constant 從上游投影，已終結與尚未終結的區塊都能寫入敘述。

mir/syntax.rs 66.96%，builder/cfg.rs 63.57%。兩個產物與兩個整合探針 AOT 均為 0 causes。14 項測試通過，包含完整 i128 最大值的儲存與區塊終結後的敘述插入。

## Phase 2 · MIR 溢位運算子

Statement 的結構和建構方法改由 statement.rs 產生，並投影 BinOp 的 HIR 對應與有無溢位旗標的雙向轉換。將 match 的無對應分支保留為 Option，排除上游 unreachable 分支，產物遇到無法映射的運算子仍會拒絕。相似度 62.30%，statement、cfg、driver 和編譯器 AOT 均為 0 causes。

## Phase 2 · MIR 檢查與 LLVM 分支

從 as_place.rs 解析區域位置，as_rvalue.rs 保留左右運算元的先後順序、使用方式與檢查分支。加減乘的 checked 版本產生結果和 bool 旗標，檢查成功後取第 0 欄。位移先把有號右值轉成同寬無號，再和左值位寬比較。整數除法與餘數即使關閉可選檢查也會檢查除零和有號最小值搭配 -1。scope.rs 處理來源位置與 Assert。作用域回呼共用進出邏輯，分開遞迴呼叫點避免 Bun Native 的 many-functions。

SSA block.rs 和 LLVM builder.rs 新增 SwitchInt、Assert 和條件分支。terminator.rs 的 panic_function 依上游 match 選出核心錯誤，SwitchTargets 目前用只容納布林分支的相容型別。暫用 write_slice 與 exit(101) 實作最小 panic ABI，位置顯示來源位元組。仍不支援 unwinding。

as_rvalue.rs 初版 58.83%，加入檢查路徑後 64.77%。as_place.rs 63.01%，scope.rs 62.85%，as_operand.rs 65.26%，into.rs 62.33%，mir/syntax.rs 67.05%，mir/terminator.rs 60.34%，SSA block.rs 65.17%，LLVM builder.rs 61.53%。產物及 MIR、driver、編譯器探針均為 0 causes。15 項測試與 229 個斷言通過，這一步驗證檢查的 MIR 形狀，實際區域變數和純量的 LLVM 指令另接。

## Phase 2 · 串接區域變數、賦值和短路控制流

投影 builder/block.rs、matches/mod.rs、expr/stmt.rs 及 expr/into.rs。用函式內的 ItemLocalId 對應 Local，保留名稱、可變性、來源與可見範圍，沒有初始值也會開啟儲存期，離開區塊時逆序結束。賦值與純量複合賦值先求右邊，讀取透過 Copy。短路布林式以 SwitchInt 和 Goto 匯合到同一目的位置。只支援簡單綁定及萬用模式，後者保留初始化的求值，不需要完整模式決策樹。

整合 driver 曾有 635 個 AOT causes。從暫存副本隔離出 lower_if_condition 多一個 unpack 回呼就會觸發大範圍 exposed-object。改成直接讀取 BlockAnd 的 block、value，讓 MIR 與 THIR 的向量分開配置。統一 terminator、rvalue 與 assertion 欄位排列，明確區分 PatBinding、LocalPlace、Move、Copy。階段內測過共用回呼、分開呼叫位置、不同欄位排列和類別，所有功能都保留的組合已通過 AOT。

相似度 block.rs 62.00%，matches/mod.rs 60.39%，stmt.rs 62.63%，into.rs 68.09%，as_place.rs 61.09%，scope.rs 62.51%，cfg.rs 64.04%，THIR pattern 60.09%，mir/terminator.rs 61.82%，SSA block.rs 65.25%。10 個變動的產物及 THIR、MIR、driver、編譯器入口均為 0 causes。23 項測試和 345 個斷言通過。實際執行 Native MIR 探針，驗收程式產生 4 個區塊和 11 個 local，包含兩個使用者綁定。

## Phase 2 · LLVM 純量指令

builder.rs 的 math_builder_methods! 配對提供 LLVM C API 名稱，翻譯器會檢查巨集形狀、運算子與 C API 是否相符。checked_binop 沿用上游的無號加減比較，其餘使用具正負號和位寬的 llvm.*.with.overflow。LLVM 文字層管理暫存器、入口處的 alloca、記憶體對齊與 intrinsic 宣告去重。bool 在記憶體用 i8，立即值用 i1。浮點立即值用 LLVM 的十六進位拼法，保留負零與 f32 捨入。

相似度 60.30%，LLVM builder、driver、編譯器和獨立純量探針 AOT 均 0 causes。7 項測試 98 個斷言通過，包含 llvm-as-19 對全部整數寬度的檢查。獨立探針的 JIT 與 Native IR 相同，原 Hello World 的 IR 也與階段開始前相同。

## Phase 2 · SSA 比較與位移

common.rs 提供 IntPredicate、RealPredicate 與整數位移遮罩，base.rs 的 match 決定有號和無號比較，以及 NaN 參與比較時的浮點條件。位移量先依左邊位寬遮罩，再截斷或零擴充。LLVM 文字層使用數字 enum 的名稱表，避開 AOT 的動態屬性讀取。

common.rs 66.79%，base.rs 64.67%。5 項測試 97 個斷言通過，含 6 種比較、布林與跨寬度位移組譯。產物、driver、編譯器和 LLVM 探針 AOT 為 0 causes。

## Phase 2 · MIR 二元運算結果型別

從 rustc_middle 的 BinOp::ty 讀取分支，區分同型別算術、帶溢位旗標的 pair、可跨寬度的位移和傳回 bool 的比較。新增 TyCtxt 的基本型別介面供 SSA 使用。產物相似度 60.94%，MIR statement、driver 和編譯器 AOT 均 0 causes，13 項測試 163 個斷言通過。

## Phase 2 · 從 MIR 賦值走到 SSA

投影 rustc_codegen_ssa 的 codegen_statement、codegen_rvalue、cast_immediate 整數分支、codegen_scalar_binop 和 checked 版本。記憶體中的純量使用入口 alloca、load/store 與生命週期標記，溢位 pair 的值和旗標直接以 SSA 欄位傳遞。區分 Copy/Move、格式引數 tuple 和函式回傳值。panic 走 stderr，正確換行、結束狀態 101。整數轉型目前供位移檢查使用，只接受等寬整數。

第一版 rvalue 50.73%，statement 55.06%。保留 mir 路徑、OperandValue、ABI 與 TyCtxt 呼叫後 rvalue 60.21%、statement 60.35%、block 65.05%。初次整合有 765 個 AOT causes。改用具名 RvalueData、獨立的常數字串和格式樣板檢查、確認 IndexVec、PlaceRef 與 LocalPlace 後，三個產物、driver 與編譯器入口均為 0 causes。

20 項測試 288 個斷言通過。JIT 和 Native 編譯器對含浮點、位移及短路除零的程式產生相同 IR。llvm-as-19 驗證通過，Clang 產生的執行檔輸出「完成🚀」，有號 i8 溢位測試走 panic，原 Hello World IR 不變。含引數的格式樣板已傳到輸出 ABI，下一步由最小 sysroot 實作格式寫入。

## Phase 2 · 格式樣板、整數輸出與第一個 30

最小 sysroot 解讀 lowering 產生的位元組碼，依隱含與明確位置索引已求值的欄位。實際數字由目標程式執行 LLVM 無號除餘迴圈寫入共用緩衝區，保留最小負值和 u128 全寬。支援整數、bool、&str 的基本顯示，整數二、八、十、十六進位、正號、前綴、對齊和 UTF-8 填字。動態寬度及精度會明確拒絕。暫用 POSIX write 與私有 slice ABI，完整 core::fmt 留給 Phase 8。

最初直接用 subarray 產生 3 個 causes。明確使用位元組陣列的 buffer 與 byteOffset 建立零拷貝檢視，並把引數索引限制為數字，driver 與編譯器皆為 0。examples/arithmetic.rs 經 JIT、Native、llvm-as-19、clang-19 與預設 CLI 輸出 30。改成 bool 相加得到 E0277。5 項端對端測試通過。極值、UTF-8、欄寬及 stderr 與本機原版 rustc 差異測試一致。

## Phase 2 · 浮點輸出

Display 需要能回讀成原浮點數的最短十進位數字。直接套用 C 的固定精度會失去原始位寬，也會在 123456789012345.125 這類恰好在中間的數字選錯結尾。暫時的目標端格式函式從 C locale 的精確十進位展開逐位嘗試，用 strtof 或 strtod 驗證相鄰候選，預設最短值同距時向上。指定精度交給 snprintf。分開處理負零、NaN、inf、Debug 和科學記號。只有用到浮點輸出的模組會包含這些函式。LLVM frem 在 Linux 連結時需 fmod，CLI 遇到該指令自動加 -lm。

f32、f64 各抽驗 256 個值，含次正規值、最大有限值、二的冪及固定種子隨機位元，五種輸出格式共 2560 次比對與原版 rustc 一致。8 項端對端測試通過。JIT 與 Native IR 一致，兩個整合入口 AOT 均為 0 causes。仍依賴系統 libc，Phase 8 改用目標端標準庫。

## Phase 2 · MIR 文字輸出

原本的 --emit=mir 只列宣告和呼叫，未顯示一般賦值、條件分支與檢查。從 pretty.rs 取出 MirWriter、作用域樹、名稱、基本區塊、終結指令標頭及後繼標籤。從 terminator.rs 的 fmt_assert_args 擷取對應格式，保留溢位訊息中的運算元。主機端補齊 Debug 輸出、縮排、位元組字串、來源資訊和格式化介面。顯示目前的 built MIR，區塊和暫存變數編號可能與原版最佳化後的輸出不同。

最小基本區塊與標籤投影 45.30%，補上作用域樹、宣告和來源位置後 62.76%，terminator 68.08%。兩個產物及整合入口均為 0 causes。14 項相關測試通過，涵蓋 UTF-8 遮蔽、跨寬度位移與短路分支。另修正 impl 搜尋，避免把 fmt::Write 中的名稱當成 fn fmt。

## Phase 2 · 最佳化與溢位檢查選項

上游 config.rs 的 -O 對應 Aggressive，即 -C opt-level=3。原本 CLI 寫成 2，且僅傳給 Clang。改由收錄的 rustc_session 依最後一個旗標決定最佳化，debug-assertions 在未指定時隨 opt-level=0 開啟，overflow-checks 未指定時跟隨 debug-assertions。顯式開關優先。預設值與 CLI、MIR、cfg 及 Clang 共用同份編譯設定。除零和帶號最小值除以 -1 仍保留防護。

options.rs 62.99%，session.rs 60.21%，config.rs 62.01%。driver 起初在 Invocation 的 super 初始化有兩個 causes，改為按需收集參數位置。三個產物、driver 和編譯器均 0 causes。24 項測試 220 個斷言通過，實測最佳化下 i8 環繞成 -128 及強制檢查時結束狀態 101。

## Phase 2 · MIR 常數運算

為已知 panic 的檢查翻譯 rustc_const_eval 的 operator.rs。涵蓋基本型別上的一元、二元運算，包含有號與無號位移、比較、運算結果及溢位旗標。BigInt 暫存完整值，先檢查 i128 或 u128，再按 MIR 型別縮窄。浮點遵守 f32 與 f64 舍入。無法合法求值的整數除法和餘數由呼叫端處理。

初版預檢約 44%，改為保留上游整數運算函式表及 TyAndLayout。最終片段 60.19%。產物 AOT 0 causes，帶動態參數的測試入口原先 15 個，統一純量欄位並明確標示 BigInt 及布林比較的數值轉換後亦為 0。4 項測試 1,871 個斷言通過，涵蓋有號及無號各寬度、移位、NaN 與 f32。

## Phase 2 · 已知的算術溢位與必然 panic

從 rustc_mir_transform 的 KnownPanicsLint 翻譯 MIR 走訪、CanConstProp 的賦值與共用借用規則、常數傳播及錯誤選擇。只處理目前的純量、結果與溢位旗標的欄位、格式化引數和相應的控制流程。格式化引數的精簡 ABI 會記錄直接借用哪個區域變數。重複寫入的區域變數僅在本區塊內傳播。能確定 SwitchInt 條件時只走可達分支，保留原本的 MIR 和執行期防護。編譯期確定的溢位在 -O 下仍會報錯。診斷沿用上游的 assert 訊息與 UTF-8 位元組位置。

已解決兩道門檻交互影響的問題。直接穿透不同種類的 BlockAnd 資料，加上多個共用回呼，讓整合入口一度有 801 個 AOT causes。保留具體 LocalPlace、IndexVec、常數及運算元型別。常數求值以 null 代表無法傳播，浮點分支改成只執行選到的運算，補上上游對不相容型別的檢查和診斷。known_panics_lint.rs 60.04%，operator.rs 60.75%，as_rvalue.rs 64.27%。這三個片段、driver 及編譯核心皆為 0 causes。

26 項測試、2,068 個斷言通過。與原版 rustc 分別在預設和 -O 比對各 37 組，成功、溢位及必然 panic 分類全部吻合。兩個 AOT 入口輸出的加法 IR 完全相同，經 LLVM 組譯及 Clang 連結後輸出 30。driver 遇到含 emoji 註解的 255u8 + 1 會結束於狀態 1，stdout 為空。

## Phase 2 · 識別字和分隔符的 AOT 探針

整合入口與翻譯產物皆為 0 causes，另測 `tests/identifier-aot.ts` 時發現新增數字 token 後，測試自行組裝的 lifetime 讓 `Token.new` 多出一種物件形狀。改用詞法分析器採用的 `TokenPair`。`tests/token-methods-aot.ts` 也改用相同的識別字表示，並補測帶有來源的不可見分隔符來回轉換。這讓 `match` 也執行帶資料的分支。

Linux ARM64 上，兩個探針的 JIT 與原生執行結果分別相同，兩者都是 0 causes。基準 d10c896 分別為 0 和 1。`tests/token-aot.ts` 是產生四種測試程式的效能比較工具，建置該工具本身在基準與本次皆有 38 causes，與翻譯後的編譯核心分開計算。

## Phase 2 · 布林與字串的格式精度

比對官方 rustc 發現 `{:.2}` 套在 `true` 上應輸出 `tr`。原先布林會忽略精度，字串只有不帶寬度和精度的 Display。已在目標端格式化相容層加入 `@fmt.str_prefix`，依合法 UTF-8 的首位元組逐一走訪 Unicode 純量值。回傳的切片記錄位元組長度，補齊欄寬另依純量數量計算。直接輸出時略過掃描。`{:x?}`、`{:X?}` 的進位設定只作用於整數，浮點仍使用 Debug。

中文、組合附標、膚色修飾符、零寬連接符、旗幟、NUL、空字串、零精度和變數重新賦值的輸出皆和官方 rustc 逐位元組一致。10 項 [Phase 2 執行測試](tests/phase2.test.ts) 通過，新增的文字範例在 Clang -O0 和 -O2 都通過。編譯核心和 driver 的原生 AOT 皆為 0 causes。尚未提供字串的 Debug 跳脫和動態寬度、精度。

## Phase 2 · 獨立版 rustc 的 CLI 回歸測試

[CLI 測試](tests/cli.test.ts) 將 `--build-aot` 建出的執行檔搬到新目錄，清空 PATH 後，逐位元組比對 JIT 與 AOT 的 MIR、LLVM IR。涵蓋 `examples/arithmetic.rs`、中文區域變數、重複賦值、浮點餘數、短路比較及 Unicode 精度。型別錯誤與編譯期溢位均會失敗，沒有寫出目標檔。提供 Clang 後兩個程式分別印出 `30` 和 `🚀 30 2.25 true`。6 項測試共 131 個斷言通過。

## Phase 2 · 有號 i128 乘法的連結

擴大整數運算的差異測試後，Linux ARM64 的 Clang 19 在 -O0 會把 `llvm.smul.with.overflow.i128` 交給 `__muloti4`，預設 libgcc 沒有這個符號。保留上游 `checked_binop` 和 `call_intrinsic`，在 [LLVM 文字介面](src/llvm-scalar.ts) 將這個 intrinsic 展為兩個符號延伸、完整的 i256 乘積及截斷後的符號延伸比對，仍回傳 `{ i128, i1 }`。兩個 i128 的乘積都可用有號 i256 表示。其他寬度和運算沿用原路徑。

ARM64 和 x64 以 Clang 19 的 -O0、-O1、-O2、-O3、-Os、-Oz 分別檢查乘法物件檔，這段程式碼都無外部符號。實際編譯測試包含乘積為 i128 最小值、相鄰範圍和執行期溢位。Linux PRoot 與原生 Termux 均可連結，執行期溢位會印出乘法診斷並以 101 結束。整合入口及 LLVM builder AOT 均為 0 causes。另以預設和 -O 比對各寬度的算術、位移、位元、比較、複合賦值及布林運算，六組輸出均與官方 rustc 相同。

## Phase 2 · 在 MIR 前檢查基本格式型別

`println!("{b:x}")` 的 `b` 若為布林，原本只有輸出 LLVM 時會失敗，且缺少 placeholder span 時指向 byte 0。已讓 HIR 型別推導完成後的檢查及目標端格式化共用暫用標準庫的格式支援表。依 `Arguments::new` 的樣板查詢每個引數和 trait 配對，缺少 placeholder span 時採用原引數的 UTF-8 位元組位置。只要求 MIR 也會診斷。Rust 合法但相容層尚未實作的格式會顯示 unsupported，型別不符時回報 E0277。這張表只涵蓋目前支援的型別，通用 trait 選擇留到 Phase 5。

初版有 5 個 AOT causes。固定位置的樣板及 tuple 透過索引讀取，先確認字面值為 Scalar。動態位置的引數仍以 at 取得。錯誤訊息取數字列舉的反向對映，改用 Object.values 後，THIR、MIR、編譯核心與 driver 都回到 0 causes。21 項測試通過。原生 driver 收到含 emoji 的不合法格式引數時指向 byte 52，回傳 1。

## Phase 2 · 驗收結果

[加法範例](examples/arithmetic.rs) 可經頂層 CLI、翻譯後的 driver、HIR、THIR 和 MIR 產生 LLVM IR，經 LLVM 19 驗證及 Clang 連結後輸出 `30` 加換行。MIR 保留 `a` 和 `b` 的區域變數，LLVM IR 先載入兩個值，再呼叫 `llvm.sadd.with.overflow.i32`。把 `b` 改成布林會回報 E0277，結束狀態為 1。Hello World 的 LLVM IR 和 Phase 2 開始前逐位元組相同。[驗證指令](DEVELOPMENT.md#區域變數與基本運算)包含成功、失敗與溢位選項。

| 檢查 | 結果 |
|---|---|
| 片段重建 | 移除暫存副本中的局部翻譯後，自 `compiler/` 重建全部 95 份，均通過相似度門檻。再照開發指南重跑產生器，`output/` 內受 Git 追蹤的 771 個檔案均一致。 |
| 本階段相似度 | 對照基準 d10c896，此階段新增或更新的 62 份局部翻譯，與各自選取的上游片段相比為 60.02% 至 74.36%。逐份報告的算術平均為 62.48%。整檔翻譯仍為 44 份。 |
| 完整測試 | `bun test --timeout 60000` 在 Linux PRoot 與原生 Termux 各通過 66 份測試檔、921 項測試，共 32,009 個斷言。原生 Termux 另依開發指南重跑 52 項主要測試。 |
| 嚴格型別 | `bun check` 以 `output/tsconfig.json` 的路徑設定檢查頂層入口、`src`、`tests` 和可執行的翻譯結果，含相依宣告共 505 檔通過。額外載入 DOM 型別時，基準版 `tests/published.test.ts` 的壓縮測資與 `Response` 型別不相容，已用 `Uint8Array` 保存實際位元組。 |
| Bun Native AOT | Linux PRoot 與原生 Termux ARM64 均使用 `1.5.0-canary.1+086e1593d`。[逐檔檢查](DEVELOPMENT.md#逐檔檢查-native-aot)涵蓋 `output/` 內 165 個非宣告 TS 模組、`src/rustc.ts` 和 27 個測試入口，包含 driver。兩邊各 193 個入口皆為 0 causes。另指定主機端測速工具 `tests/token-aot.ts` 驗證失敗路徑，會報告 38 causes 並回傳 1。 |
| CLI 與容器 | 使用 `--build-aot` 實測含翻譯器的完整 CLI。離線 npm 套件未包含 `compiler/`。在 [Android 容器](DEVELOPMENT.md#在-android-容器驗證)遮蔽 Bun、Node 並清空 PATH 後，獨立執行檔產生的六個檔案與 JIT 相同。加上工具鏈後可執行 Hello World、區域變數及混合型別範例。 |
| x64 | QEMU 執行 musl 版 x64 Bun `1.4.5+a7733435c`。八組輸入的 MIR 與 LLVM IR 均與 ARM64 相同。Clang 19 產生 x86_64 物件檔，LLD 搭配暫用啟動碼、musl 和 libgcc 連結後在 QEMU 執行，stdout 和官方 rustc 產生的 ARM64 執行檔逐位元組相同。另從 ARM64 AOT 交叉編譯 512 個浮點值、每值五種格式，x64 的 2,560 筆結果都相符。本次未測 x64 Native AOT。 |

目前支援的是單一 `fn main()` 的純量運算。相容層為標準庫輸出巨集提供最小格式化與目標端 ABI，完整標準庫、一般函式與控制流程仍按 [ROADMAP](ROADMAP.md) 分階段處理。`--emit=ts` 的單檔 main 翻譯仍限原先的 Hello World 子集。

## 通用翻譯器 · 批次驗收基準

原有整樹命令在首個低相似度單位停止。單獨檢查既有 output 也無法看出這一輪哪些檔案仍可由通用規則重建。已加入[批次檢查](DEVELOPMENT.md#批次驗證通用規則)，在暫存目錄沿用整樹翻譯、相似度檢查及 Native AOT 探針。未達標的單位不會寫入正式輸出。原本的單檔及建置模式仍維持低分中止。

Linux ARM64、Bun 1.5.0-canary.1+086e1593d，加入標準庫、鎖定的套件快取及 compiler 測試入口後，2,277 份原始檔中有 44 份整檔通過，最低 60.00%，最高 97.65%，每一份均為 0 causes。另有 2,233 份語法或依賴尚未支援。只提供 compiler 的翻譯基準為 23 份。95 份局部翻譯另計。此次新增的批次測試驗證了低分阻擋、重複原因分組以及其餘檔案繼續執行 AOT 檢查。

## 通用翻譯器 · 目標平台的 cfg 關閉整段程式

[raw-dylib.rs](compiler/rustc_codegen_cranelift/example/raw-dylib.rs) 是 Windows 動態連結測試。它在 `#[cfg(windows)]` 區塊中以 `unsafe extern "C"` 宣告 `GetModuleFileNameA`，再檢查執行檔路徑。在 Linux ARM64 和 Linux x64 設定下，Rust 只保留空的 `fn main() {}`。相似度計算會排除屬性標記、註解和空白，仍包含原檔的 Windows 程式碼。若直接拿空函式的 TS 與整份 Rust 比較，兩種架構均只得 **4.64%**。

**已解決統計與批次阻擋問題。** [cfg 篩選](src/rust.ts) 記錄實際移除的位置。當整個檔案受到條件編譯排除，或僅剩的函式都因移除條件區塊而失去全部內容，這份檔案列為**未翻譯**。批次報告用 `inactive` 標明原因，若有空函式候選則保留原檔分數。跳過該檔的寫入與 AOT，不當作 0 causes，不計入達標數，繼續處理其餘檔案。原本就是空函式的情況和仍有啟用程式碼的檔案照常驗收。整檔 60% 的算法與門檻維持不變。

**仍待實作 Windows 語意。** 使用 Windows ARM64 與 x64 設定確認該區塊會啟用。目前翻譯器仍無法完整處理其中的原生連結屬性、外部函式及不安全指標操作。需在啟用的設定下完成翻譯，重新檢查相似度及 AOT，並在 Windows 驗證呼叫結果。

## 通用翻譯器 · 函式、區域運算與格式化輸出

**問題已解決。** [arithmetic.rs](examples/arithmetic.rs) 在 TS 版 rustc 中能產生 LLVM IR，原本的 `--emit=ts` 卻只接受一個由字串 `println!` 組成的 `fn main()`。上游也有區域變數及格式化引數，例如 [rustc_lexer 的 Cursor](compiler/rustc_lexer/src/lib.rs) 及 [rustc_parse 的測試](compiler/rustc_parse/src/parser/tests.rs)。局部翻譯涵蓋選定的陳述式，不能直接推論一般函式也能使用這些寫法。

已移除該入口專用文法。一般函式與執行檔入口交由 [items.ts](src/items.ts) 解析簽名，區域宣告、函式呼叫、賦值、回傳與輸出引數共用 [scalar-block.ts](src/scalar-block.ts)。變數遮蔽會分配不衝突的 TS 識別字。基本型別以本地 type 宣告補齊。只有執行檔入口補上 main 呼叫，函式庫與巢狀模組的同名函式保留原樣。裸字串保留 UTF-8，重複或調換格式欄位時有副作用的引數只求值一次。區塊匯入的星號仍交給 use 解析規則。

加法範例使用 Bun 的 `console.log("%s", a + b)` 保留格式字串與運算式。末尾保留分號是 59.02%，省略最後一個可選分號為 60.00%。翻譯器只在 Bun.Transpiler 確認兩份 JS 相同、且較短形式能過門檻時採用後者。未更動相似度公式。原有 Hello World 單檔示範仍維持原輸出，獨立範例不強制套用 compiler 的寫入門檻。

| 測資 | 相似度 | ARM64 Native AOT | 實際輸出 |
| --- | ---: | ---: | --- |
| [加法](examples/arithmetic.ts) | 60.00% | 0 causes | 30 |
| 改名、改值、改成減法 | 76.19% | 0 causes | 47 |
| 中文識別字乘法 | 62.69% | 0 causes | 小計 🧾 45 |
| 重複遮蔽、四則、餘數、比較和調換格式引數的 120 組測資 | 60.33% | 0 causes | 與 rustc 1.96.0 的 5,787 bytes 完全一致 |

壓力測試最初為每次遮蔽增加一個前綴，TS 長度隨次數呈平方成長。改成計數後綴、只為可能需要重複求值的運算式建立暫存值，並在雙方為相同 JS 純量型別時保留 Rust 的等號運算子。測試中以官方 rustc 產生對照輸出，翻譯器本身仍是純 Bun。

兩個目標架構的批次報告各有 49 份通過，4 份 inactive，2,224 份語法或依賴未支援。新增的 5 份都是 [compile_fail](compiler/rustc_thread_pool/src/compile_fail) 內只含文件註解的模組。保留範例原文，沒有執行其中的 Rust。排除註解後兩邊均為空，相似度為 100%。其餘 44 份及 111 份輔助檔案與原始基準逐位元組相同。另以 Linux PRoot 和原生 Termux 的 ARM64 Bun 各檢查 198 個 AOT 入口，均為 0 causes。x64 的 cfg 在 ARM64 上檢查，另用 QEMU 與 x64 Bun 1.4.5 JIT 執行加法範例，尚未驗證 x64 原生 AOT。

**仍有限制。** 型別推導、執行期溢位、一般迴圈、跨模組純量函式呼叫和完整格式化仍需擴充。上游 GCC 測試中的 [my_func](compiler/rustc_codegen_gcc/tests/hello-world/mylib/src/lib.rs) 使用範圍迴圈，其 [main](compiler/rustc_codegen_gcc/tests/hello-world/src/main.rs) 仍依賴尚未翻譯的函式。單一範例成功不代表這些路徑都已接通。

## 通用翻譯器 · 註解位置與純量邊界

在每個 token 間加入註解後，裸函式能執行，公開函式的參數和輸出巨集卻可能解析失敗。已讓函式簽名及純量運算式在向前讀取時略過註解。測試涵蓋中文參數名、借用字串、具名格式引數、巢狀註解與 emoji。這是語法相容性修正。逐字保留所有註解和原始位置仍未完成，[開發指南](DEVELOPMENT.md#註解與-utf-8) 說明目前行為。

Rust 的 `char` 要求一個 Unicode 純量值。單個 🦀 與等值跳脫可直接翻成字串，組合 emoji 必須放在字串中。明確寬度的已知整數常值會檢查範圍。整數除法與餘數的除數若無法靜態確認，使用 Bun 內建 BigInt 運算後轉回 number，確保向零截斷且除以零會失敗。這個步驟不提供完整的 64 或 128 位元整數運算，也未實作 Rust 的 panic 診斷。

已用原生 Termux 的 bunproot 建立兩個 [Android 容器](DEVELOPMENT.md#在-android-容器驗證)。在第一個容器從離線套件建置，第二個只放入獨立 rustc 和三份 Rust 來源並遮蔽 Bun 與 Node，兩邊的 Hello World、加法和混合型別共七份產物逐位元組相同。加法的 TS 和 Clang 連結後的執行檔均輸出 `30` 加換行。CLI 建置仍會提示動態正規式與建置目錄的警告，移動執行檔後可正常執行。

Linux PRoot 和原生 Termux 各通過 66 份測試檔、934 項測試，嚴格型別檢查涵蓋 514 份檔案。只提供 `compiler/` 時有 28 份整檔通過。加入上面的相依來源後，ARM64 與 x64 的 2,277 筆檔名、狀態、分數與 causes 逐一相同。重新產生的 49 份整檔和輔助檔案沒有變動。

## 通用翻譯器 · 只有私有子模組宣告

**已解決。** 子模組能各自翻譯後，仍有只含 `mod child;` 宣告的檔案回報「缺少可翻譯的項目」。原有的解析器只會為公開或被具名使用的子模組產生匯入。現在[模組索引](src/modules.ts)在這類檔案依序檢查每個啟用的子模組，並輸出不建立本地名稱的 `import "./child";`。保留宣告前的註解，不把私有名稱公開。若子模組翻譯失敗，[測試](tests/tree.test.ts)確認舊產物不能讓父模組通過。

[上游的模組清單](compiler/rustc_thread_pool/src/compile_fail/mod.rs) 對應[六個匯入](output/rustc_thread_pool/src/compile_fail/mod.ts)。具名的命名空間匯入會重複模組名，相似度為 36.54%。採用沒有綁定的匯入為 **66.20%**，Linux PRoot 和原生 Termux ARM64 均為 **0 causes**。載入後沒有公開名稱，也不執行文件中的 Rust 範例。加入相依來源的批次結果在 ARM64 和 x64 設定下皆為 50 份通過（包含 5 份純文件與這份模組清單）、4 份條件未啟用、2,223 份語法或依賴未支援。原有產物逐位元組相同。

## 通用翻譯器 · 跨 crate 呼叫與整數範圍迴圈

**未解決，兩檔均未寫入。** 上游 [函式庫](compiler/rustc_codegen_gcc/tests/hello-world/mylib/src/lib.rs) 的 `my_func(a: i32, b: i32) -> i32` 先讓 `res = a`，再用 `for i in a..b { res += i; }` 累加，最後回傳 `res`。[入口](compiler/rustc_codegen_gcc/tests/hello-world/src/main.rs) 用 `use mylib::my_func;` 引入函式，執行 `println!("{}", my_func(5, 10));`。目前批次翻譯在這兩種語法上仍會停止。以下只在暫存目錄比較 TS 候選，未將手寫測試算入批次成果。

| 候選 | 函式寫法 | 入口寫法 | 函式相似度 | 入口相似度 | ARM64 AOT causes（函式、入口） |
|---|---|---|---:|---:|---:|
| A | 本檔宣告 `type i32 = number;`，保留參數與回傳型別 | `console.log("%s", my_func(5, 10));` | 51.96% | 45.12% | 0、0 |
| B | 參數與回傳型別改用 `number` | `console.log(my_func(5, 10));`，省略匯入與最後呼叫的可選分號 | 45.26% | 41.33% | 0、0 |
| C | 共用 `.d.ts` 宣告 `i32`，保留函式簽名中的型別 | 同 A，省略匯入與最後呼叫的可選分號 | 59.30% | 46.25% | 0、0 |

三者都以 `for (let i = a; i < b; i++) { res += i; }` 實作這個不可變上界。B 和 C 也省略最後回傳的分號。使用 `import { my_func } from "mylib"` 和暫存 tsconfig 的路徑對照。三者通過嚴格型別檢查，Bun JIT 及 Native AOT 均印出 `40`。另以 JIT 核對空區間、反向區間及負數。一般範圍迴圈還須處理上下界只求值一次、變數遮蔽和整數溢位。C 最接近原文，但需要額外的型別環境，且兩份檔案均未達 60%。建議保留原門檻，待通用的匯入、呼叫與迴圈規則有更合適的表示方式再重測。

## 整數四則、浮點運算與次方

**已驗證整數四則與餘數。** [CLI 測試](tests/cli.test.ts) 將同一份 Rust 輸入交給兩條路徑，依序輸出 `-17` 和 `3` 的加、減、乘、除及餘數。翻譯的 TS 相似度為 **83.64%**，ARM64 Native AOT 為 **0 causes**。Bun JIT、這份 TS 的 AOT 執行檔及 LLVM 連結的執行檔都輸出 `🧮 -14 -20 -51 -5 -2`。除法向零截斷，餘數與被除數同號。

**LLVM 路徑尚缺次方方法。** [兩條路徑的支援表](DEVELOPMENT.md#單檔與整樹共用的函式規則)列出差異。[上游表達式解析器](compiler/rustc_parse/src/parser/expr.rs) 在 `parse_expr_dot_or_call_with` 遇到點號時會交給 `parse_dot_suffix_expr`。[已翻譯片段](output/rustc_parse/src/parser/expr.partial.ts)只接續處理左括號，遇到 `x.pow(3)` 的點號就停下來。下段為加入[純量翻譯](src/scalar-block.ts)的浮點與次方規則前的測量基準。

以官方 rustc 1.96.0 核對 `2_i32.pow(3)`、`2.0_f64.powi(3)` 和 `2.0_f64.powf(3.0)`，三者都是 `8`。`2 ^ 3` 屬於位元運算，結果為 `1`。以 ARM64 的 JIT 和獨立 CLI 重跑，兩者均拒絕上述三種次方，LLVM 路徑可正確執行 XOR 和浮點四則。另在 QEMU 以 x64 Bun 1.4.5 JIT 測試變數形式，支援項目與 ARM64 相同，產生的 TS 和 LLVM IR 逐位元組一致。

本輪 Linux PRoot 和原生 Termux 各通過 66 份測試檔的 936 項測試與 32,132 項斷言。兩個 ARM64 環境各檢查 199 個 Native AOT 入口，均為 0 causes。嚴格型別檢查涵蓋 515 份檔案。只有 `compiler/` 時 29 份整檔通過，提供鎖定的相依來源後為 50 份。ARM64 和 x64 設定下各檔的狀態、分數和 causes 相同，另有 15 份未支援的檔案因目標架構不同而在不同步驟報錯。x64 Native AOT 尚未驗證。

## 數值方法與 Bun Native AOT

**相容層已支援，直接呼叫仍有 causes。** [相容層](src/compat.ts) 在 `Number.prototype` 可擴充時為缺少的數值方法建立不可列舉屬性。以字面值指定屬性名，讓 Bun 能在建置時檢查寫入對象。動態名稱在本版 Bun 會產生 TS100014 警告。[測試](tests/number.test.ts)涵蓋同名屬性、凍結原型、整數安全範圍、指數型別、負零與非有限浮點值。

Linux PRoot 與原生 Termux ARM64 均使用 Bun `1.5.0-canary.1+086e1593d`。在獨立測試程序中，JIT 可覆寫 `Number.prototype.toFixed`。`bun --aot` 和編好的執行檔會警告 TS100014，執行該覆寫時拋出 `TypeError`。三個新增的名稱在上述環境都能使用。編譯相容層為 0 causes。若一個程式各呼叫一次 `pow`、`powi`、`powf`，會有三個 `unknown-object` 和三個 `unknown-callee`。這是當前版本的實測結果，不保證各版都能擴充原型。

以配對的 `1.5.0-canary.1+6db105083` 和 aot-why 1153 重建最小範例，`origins` 在三個存取位置均顯示 `builtin-property`，`first-escapes` 沒有發現使用者物件逸出。`why-gone` 顯示 `run(n)` 的參數仍有基本型別資訊。為 `n` 補上 `typeof` 判斷或 TS 型別斷言也無法消除自訂原型方法的動態查找。

以下在暫存目錄比較同一段 Rust 的六種 TS 表示。來源宣告 `integer_base: i32 = 2`、`floating_base: f64 = 2.0` 和 `radicand: f64 = 9.0`，分別執行 `.pow(3)`、`.powi(-2)` 和 `.powf(0.5)`，再用三個欄位印出結果。各方案通過嚴格型別檢查，JIT、ARM64 Native AOT 與官方 rustc 均輸出 `8 0.25 3`。以下分數包含呼叫端所需的匯入或型別宣告。

| 表示 | 相似度 | causes | 限制 |
|---|---:|---:|---|
| `x.pow(3)` | 70.76% | 6 | 可直接使用原型方法，無法辨別原始整數寬度 |
| `pow(x, 3)` | 58.51% | 0 | 三個函式與型別匯入佔比高 |
| `i32.pow(x, 3)` | 60.66% | 0 | 靜態查找，調整了接收者的位置 |
| `i32(x).pow(3)` | 71.27% | 0 | 接收者以欄位儲存，這組測資的暫時物件由 AOT 消除 |
| `Math.pow(x, 3)` | 61.57% | 0 | 需另驗證整數溢位與浮點特例 |
| `x ** 3` | 67.22% | 0 | 同上，負底數與巢狀運算要保留括號 |

另將 `powi` 與 `powf` 的 198 組測資和官方 rustc 1.96.0 比對，NaN 只比較分類。兩種 Bun 執行方式均有 197 組完全一致，`2.0_f64.powf(-0.5)` 相差 1 ULP。Rust 的浮點次方沒有保證每次都產生相同的最末位元。`1.0_f64.powf(NaN)` 及 `(-1.0_f64).powf(±∞)` 會得到 `1`，相容層已處理與 JS 的差異。

加入原型方法後，以專案的 `output/tsconfig.json` 重跑[逐檔 AOT 檢查](DEVELOPMENT.md#逐檔檢查-native-aot)。Linux PRoot 與原生 Termux 的 199 個入口各自維持 0 causes。這些入口尚未直接呼叫新增的原型方法，與上表的三次實際呼叫分開計算。

## 通用純量翻譯的浮點與次方

**`--emit=ts` 已支援明確數值型別的點號呼叫。** [詞法解析](src/rust.ts) 辨識小數、指數與 `f32`、`f64` 後綴，保留 `2..4`、`x.0.1` 和 `x.pow(3)` 的點號。[純量翻譯](src/scalar-block.ts) 檢查底數、指數和整數次方結果，處理一元負號、連續方法呼叫與引數求值順序。批次輸入若為沒有 crate 的獨立檔案，[模組索引](src/modules.ts) 會略過沒有來源可查的隱含型別匯入，多函式檔仍能使用同模組的簽名。

以[同一組三次方測試](tests/number.test.ts)重測，直接呼叫新增的原型方法為 70.76% 和 6 causes。整樹可匯入相容層時產生 `i32(x).pow(3)` 一類的呼叫，為 **71.27% 和 0 causes**。獨立單檔以 `**` 處理，為 **68.27% 和 0 causes**。三者都印出 `8 0.25 3`。翻譯產物不需要動態尋找原型方法。若底數或指數在翻譯時無法確定，單檔會按需附上範圍檢查及浮點特例處理。

**已修正單精度的二次捨入。** `3.4028235677973366163e38f32` 先轉 JS `number` 再做 `Math.fround` 會得到無窮大，原本會錯報超出範圍。將編譯器既有的[十進位解析](src/float-literal.ts)獨立出來，兩條路徑共用中點判斷。五個中點與上下界案例的單檔 TS、ARM64 Native AOT 和官方 rustc 的輸出相同。浮點運算仍有前述 `powf` 末位差異。輸出以 [Display 輔助函式](src/display-float.ts) 處理負零、無窮大、單精度及大、小指數。

**仍受相似度門檻阻擋。** 額外三份合成測資在整樹模式分別為 46.94%（多函式呼叫與動態格式化）、35.52%（密集浮點輸出）與 43.99%（多種寬度的連續次方）。這些檔案沒有寫入 `output/`。格式化與型別轉換佔了短檔的大部分文字。之後可比較共用的格式化函式和保留 `println` 呼叫的寫法。這些分數與前述三次方測試分開計算。

**上游與編譯路徑仍有缺口。** [Cranelift 的次方範例](compiler/rustc_codegen_cranelift/example/powi-libcall-signature.rs) 現在能解析 `2.0f32.powi(4)`，下一個錯誤是 `#[unsafe(no_mangle)]`。這個檔案仍計為未翻譯。ARM64 和 x64 目標設定各維持 50 份整檔通過。由翻譯後的 rustc 產生 MIR 或 LLVM IR 時，仍需補上游方法呼叫解析與後續型別檢查、產碼。

### Phase 3 — 函式宣告與呼叫

- ✅ 在解析和 lowering 保留參數，在解析名稱前收集同一 crate 的簽章。每個函式各有 MIR 與 LLVM 函式，支援前向呼叫，內部使用直接傳值的純量 ABI。
- ✅ Bun AOT 曾把回傳型別標為外部資料。集中驗證 AST Ty 實例後再讀取欄位，並逐項收集模組宣告，入口回到 0 causes。函式解析片段以 Decl 保留原本的參數與輸出結構，通過 60% 檢查。

### Phase 3 — 控制流程

- ✅ `if`、`loop`、`break`、`continue` 和 `return` 已進入對應的 THIR 變體。最初把所有分支留在 MIR 的 Call 分支，片段相似度只有約 51%。改由 THIR 還原控制節點，按上游順序翻譯 MIR 的 If、LogicalOp、Loop 分支後，`into.rs` 片段達 65.78%。未調低門檻。
- ✅ AST 和 HIR 的局部翻譯尚缺完整控制節點。[相容層](src/control.ts) 暫時用 Rust 原始碼無法命名的內部識別字傳遞控制運算式。型別檢查會分別檢查條件、分支、迴圈出口與回傳值。這些識別字不會變成 LLVM 呼叫。`while` 展開成迴圈裡的條件分支與 `break`。`match` 先把被比對的值存入作用域內的暫存變數，確保只求值一次，再依次判斷常值與或模式。
- ✅ LLVM 後端先前只接受向前的邊。現在檢查目標區塊範圍，並禁止把回跳目標合併到前驅區塊。迴圈堆疊記錄重測條件、跳出與回傳值寫入的位置。巢狀區塊內的輸出巨集也會在名稱解析前展開。
- ✅ THIR 新變體使用共同欄位配置，避免 Native AOT 失去節點型別。另有一個表達式探針在複製 Span 時產生 2 causes，統一建立起訖位置再保留 edition 與語境後已解決。Bun 1.5.0-canary.1+086e1593d 掃描 199 個入口，全部 0 causes。這項檢查涵蓋輸出模組、編譯核心及探針，完整 CLI 的建置另有翻譯器相關警告。
- ✅ [範例](examples/control_flow.rs) 的 JIT 與獨立 AOT 產物逐位元組比對 MIR 和 LLVM IR 相同，經 LLVM 19 驗證後連結執行，與官方 rustc 1.96.0 同樣得到 6765、21。此次重建的 15 個片段相似度為 60.02% 至 88.64%。
- ⌛️ 目前僅支援同一檔案內的純量函式與控制流程子集。一般模式綁定、守衛、標籤、完整的資料流分析與跨 crate ABI 尚待後續階段。[重跑驗收](DEVELOPMENT.md#控制流程與函式)

### 發佈前四象限驗收與控制流程翻譯

- ✅ 最初 `control_flow.rs` 的 LLVM 產物能執行，兩種入口的 `--emit=ts` 卻在 `n <= 1` 失敗。原因是純量區塊遇到 `if` 就退回另一套項目解析。現在由[共用純量區塊規則](src/scalar-block.ts)遞迴處理分支、迴圈和提前回傳，追蹤分支初始化與詞法作用域。函式尾端的純量 `match` 使用 switch，輸入只求值一次。沒有依檔名、函式名或測試數值分流。
- ✅ 原始 [control_flow.rs](examples/control_flow.rs) 與 TS 相似度 60.27%，產出的 TS 以 Native AOT 檢查為 0 causes。新增[CLI](tests/cli.test.ts) 和[控制流程](tests/phase3.test.ts)回歸測試。發佈前依[四象限原則](ROADMAP.md#發佈前的四象限驗收)在 [bunproot](tests/release-android.sh) 重測 npm tarball。
- ⌛️ 兩條輸出路徑尚有差異。TS 的整數受安全範圍限制，次方方法仍只有 TS 路徑，部分進階格式化與位元運算仍只有 LLVM 路徑。這些項目不計入共同支援範圍。

### Phase 4 · 目標布局（第一段）

- **A 已通過**。用 `bun src/layout-fragment.ts` 從 vendor 重建三個片段。由 rustc_abi 做欄位排序、對齊、前綴與陣列步長，rustc_middle 選擇判別值寬度，rustc_ty_utils 查詢純量、容器、指標及各變體的布局。相似度只比較所選的上游範圍。直接攤成 JS 數字算式會遺失呼叫結構，改保留 Size API。
- **B 相容層**。`src/layout.ts` 在目前 64 位元目標提供 Size、型別、直接標籤與欄位存取契約。超出 JS 安全整數範圍會報錯。未處理 niche 最佳化、隨機布局、跨 ABI 呼叫或任意 DST 尾欄位。
- **C 原生容器**。查詢用 Map，排序用 Map 和陣列做穩定分桶，攜帶原始索引與欄位物件避免 AOT 反覆檢查動態索引。排序鍵由 A 決定。B/C 不納入上游翻譯率。用 `bun test tests/layout.test.ts` 與 `bun tests/native-audit.ts tests/layout-aot.ts` 檢查。

### Phase 4 · 非逃逸的區域資料

- **已接通**。兩條入口共用 `src/aggregate.ts`，由上游 lexer 讀出 token，將固定欄位拆成區域變數，再交給原有的 TS 翻譯器或 rustc parser → MIR → LLVM。保留建構式求值順序，欄位位置使用目標布局。這會改變中間原始碼位置，錯誤訊息尚未映回原始 byte span。此橋接層未計作完整 rustc parser 或 MIR 翻譯。
- **AOT 整合**。獨立測試通過的 Array.sort 回呼放入整個編譯器會造成大量型別推斷退化，改以對齊分組穩定排序，LayoutData 統一用具名類別。原始碼的 UTF-8 位元組位置和 JS 索引分開遞增，避免每個 token 重複解碼。
- **驗證**。`tests/phase4.test.ts` 比對兩種輸出。工具鏈實測 repr(C) 的 u8、u32、u16 欄位大小 12、對齊 4、第二欄偏移 4。JIT、獨立 AOT 的 TS 和 LLVM IR 各自逐位元相同，執行結果與原版 rustc 相符。

### Phase 4 · 切片與指標

- **已接通**。固定陣列的借用切片用常值範圍建立，使用有界 while 與純量選取函式走訪，元素初始化只執行一次。這條路徑適合短陣列，尚未涵蓋任意執行期下標或通用迭代器。UTF-8 的 len 以 Buffer.byteLength 計，字串常值切片及 is_char_boundary 以 Rust 位元組位置判斷。無效的常值範圍在編譯階段報錯。
- **最小記憶體路徑**。以區域 place 的身分保留借用關係，`&mut` 和 `&raw mut` 的解參照寫回同一個 MIR local。原始指標必須在 unsafe 區塊解參照。尚無任意位址運算、跨函式指標 ABI、完整借用檢查或指標 provenance。
- **驗證**。slices、pointers 的 JIT / 獨立 AOT × TS / LLVM IR 與原版結果相同。已加入 Android 隔離驗收腳本。

### Phase 4 · 正常離開作用域時的 Drop

- **A 已通過**。`bun src/mir-scope-fragment.ts` 增加上游 record_operands_moved 與 build_scope_drops 的正常返回片段。以物件身分辨認 local，反向走訪登記順序，排除已搬移的值。作用域順序和欄位順序不同，後者按宣告順序。
- **目前範圍**。區域變數整體搬移、簡單 Copy 快照、tuple 與具名欄位解構、明確 drop 和區塊結束時呼叫析構函式。尚無分支條件 drop flag、提前返回清理、unwind 或借用檢查。橋接層在純量化前排出析構內容，不代表一般 MIR Drop terminator 已完成。
- **驗證**。`examples/drops.rs` 中 second 移至內層區塊，依序印出 drop 2、drop 3、drop 1，與官方 rustc 相同。使用已移動的值回報 E0382。

### Phase 4 · 生命週期和字元詞法

- **A 已解決**。借用子節點的型別參數 `'a` 曾觸發未翻譯的 lifetime_or_char。為 token block 支援 if 初值、布林累積、常數守衛、break 與區塊型萬用分支，重新產生上游 lifetime_or_char 和 single_quoted_string。Rust 布林 `|=` 必須執行右側，不能以短路略過可能推進游標的方法。
- **驗證**。lexer 片段 62.62%，Native AOT 0 causes。測試涵蓋 UTF-8 生命週期、raw lifetime、字元、emoji 和 byte literal。這只表示分詞通過，尚未做生命週期檢查。

### Phase 4 · 巢狀 token payload 與 Native AOT

新增生命週期後，lexer 與編譯器核心的單獨稽核為零，四個組合測試仍各有一處 cause。Bun 無法在游標回傳的聯合型別中證明常值欄位一定存在。現在從混合 enum 的巢狀 payload 型別產生具名類別，解析端從上游模式推導類別名，使用 instanceof。原來的 tag 和欄位名稱不變。重新產生 lexer、token、parse lexer 三個片段分別為 61.56%、61.57%、60.59%。cursor、parse、identifier、tree 的 AOT 測試均回到零。

### Phase 4 · 借用樹、enum 與解構

- **已接通**。[樹狀範例](examples/tree.rs) 使用帶生命週期的 enum、借用子節點、遞迴的 `&self` 方法和 tuple 變體模式。當區域建構式的變體已知，先選擇對應手臂並展開方法，葉節點的函式呼叫和加法仍由目標程式執行。改變葉節點值及樹的連接方式也會改變結果。未涵蓋執行期才知道的變體、模式守衛、一般遞迴資料配置或 Box。
- **入口相容性**。新流程曾誤把含逗號的 raw string 和函式庫內回傳 enum 的 main 當作資料結構程式。現以 token、函式簽名和聚合語法決定是否啟用。維持原本純量及模組翻譯途徑。
- **驗證**。樹的總和為 42，修改樹後為 124。Header 的大小、對齊、length 偏移依序是 12、4、4，Tree 為 24、8。兩架構共用後端的 64 位元指標寬度。額外交叉產生四個範例的 x86_64 Linux 物件檔，用 LLD 和測試用的 _start、write、exit 連結後以 QEMU 執行，比對 ARM64 的輸出。這不涵蓋完整 x64 sysroot 或 x64 主機上的 Bun AOT。

## Phase 5 · 泛型與實例收集

- **A 上游片段**。執行 `bun src/generic-fragment.ts`，依序檢查型別變數、結構比對、泛型引數數量、推導與義務、impl 候選、trait 選擇及實例收集。比較範圍是選取的 Rust 片段，非七個完整 crate。已解析型別只做不變比對，尚無區域子型別、特化或完整 proof tree。
- **B 介面**。用具名型別和候選集合銜接型別關係、巢狀義務與使用圖。第一次把 trait 選擇壓成 JS 陣列操作只有 48.71%，保留 retain、ControlFlow 和原本的選擇流程後為 65.98%。
- **C 儲存**。用 Bun 的 Map、Set 和陣列保存等價類、實例與型別資料。獨立檔皆過關後，組合探針曾有 56 causes。改用確定的欄位存取、具名容器和有界索引後，`bun tests/native-audit.ts tests/generic-aot.ts` 為零。B/C 不計上游翻譯相似度。
- 測試 `bun test tests/generic.test.ts` 包含結構循環、const 長度、預設參數、巢狀 trait、歧義及遞迴限制。此步只驗證元件。

### Phase 5 · 把義務與實例接到兩條輸出路徑

- 共用 lexer 群組與型別介面將區域泛型宣告、建構式、函式和方法送交上游片段。從 main 走訪可達實例，依型別與常數引數去重。已知 enum 變體沿用 Phase 4 純量替換。未對檔名、型別名稱或變體名稱做特判。
- 遇到整合後才出現的 AOT 型別資訊流失。將 Map 解構改為走訪鍵再取值，保留字串型別邊界。用迴圈處理候選、實例和型別引數，避免鏈式回呼及展開陣列。重新產生片段，最低 60.07%，核心和泛型探針皆為 0 causes。
- `examples/generics.rs` 兩種 id 實例和 apply 實例，在 Linux JIT、獨立 AOT 的 TS 與 LLVM IR 皆印出 🦀 42 2，與官方 rustc 相同。缺少 Show 實作的反例四次都回報 E0277。輸出 MIR、TS、IR 在兩種模式逐位元組一致。

### Phase 5 · Iterator 與關聯型別

- `Self::Item` 由選中的 impl 代換，比對 trait 與實作回傳型別。對區域接收者的 `while let`，將產生器的 if 條件、狀態更新與 payload 綁定接到同一個執行期迴圈，避免建立隨即解構的暫時 enum。支援單一 payload 成功分支與無副作用的單位變體結束分支。尚未涵蓋任意控制流程的迭代器。
- 產生器內的純量暫存改名後交給 Phase 4 區塊處理，避免重複泛型分析。核心 0 causes。四象限與官方 rustc 都輸出 🌱 21 7。另測空集合、改名、不可變接收者和回傳型別不符。

### Phase 5 · Closure 捕獲

- 翻譯 rustc_hir_typeck 的 init_capture_kind_for_place、determine_capture_info。保留上游的 capture kind 與合併順序，片段 60.13%。B 介面以具名參數傳遞純量環境，move 建立快照，借用的值從呼叫端讀取。未實作逃逸 closure、FnMut、捕獲大物件或完整非詞法生命週期。
- 組合稽核曾有四個 causes。改用模組常數與直接的引用型別判斷後核心歸零。四象限與官方 rustc 一致，另測相同變數多次捕獲和借用後寫入的診斷。

### Phase 5 · 動態分派與 vtable

- 上游 A 類片段從 trait 定義順序取出可放入 vtable 的方法，計算最少槽數，建立 drop、大小、對齊和方法指標配置。用既有布局查詢計算單一 i32 資料的大小和對齊。vtable.rs 兩段相似度分別為 66.47% 和 63.54%。
- 目前的私有呼叫慣例以資料和表列索引傳遞區域 `&dyn Trait`。MIR 表達可達目標集合。LLVM IR 對同一配置使用 getelementptr、load 和間接 call，TS 依相同索引選取函式。表綁定在單次編譯，只有自動建立的符號可使用。僅限無析構的單一 i32 接收者與無額外參數、回傳 i32 的方法。未支援外部 ABI、父 trait 或物件轉型。
- 異質 tuple 造成 AOT 混淆型別，改用具名查詢鍵。以雙實作、兩個方法槽和缺少實作的案例驗證。核心與範例 0 causes，四象限得到 🎯 42 10。

### Phase 5 · 不變型別關係與整數推導

- 再將兩個推導變數合併、單邊具體化及結構比較的分支移到 `rustc_infer/src/infer/relate/type_relating.rs` 對應片段。最初省略變異性分支只得 54.17%，保留上游呼叫與 bivariance 防護後為 61.36%。目前只開放不變的具體型別。例外時由 finally 還原環境。
- 獨立編譯曾有 7 causes。分開型別相依和執行期引入後，片段與核心各為零。補測型別標註與等號相鄰、明確指定引數、由後續參數限制整數型別，以及將整數傳給 bool 的錯誤。隔離測試也要求兩個編譯器入口以 TS 和 LLVM IR 分別拒絕缺少 trait 實作的輸入，且 stdout 為空。

### Phase 5 · 驗收與已知限制

- 11 個上游片段相似度 60.07% 至 79.72%，個別報告可用 `bun src/generic-fragment.ts` 重建。Termux 原生 Bun 1.5.0-canary.1+086e1593d 的完整 AOT 稽核為 215 個入口、0 causes。包含翻譯器的頂層 CLI 另按功能驗證。
- Linux ARM64 的 11 個內建範例分別透過 JIT 與獨立 AOT 產生相同的 TS、MIR 和 LLVM IR。TS 由 Bun 執行，LLVM IR 經 opt-19 驗證與 Clang 連結後執行。兩者的 stdout 皆與官方 rustc 編譯結果相同。另以嚴格模式單獨檢查四個新 TS，臨時設定使用 ESNext 和 DOM 型別提供 console 宣告。
- 四個新例子另交叉產生 x86_64 Linux IR，使用 Clang、LLD、測試用的 _start、write、exit 和 QEMU 執行，輸出與 ARM64 相同。未驗證 x64 主機 Bun AOT。詳見[實作範圍與重測方式](DEVELOPMENT.md#泛型與單態化)。
- Termux 完整測試 979 項通過，0 失敗。含新範例輸出的臨時嚴格型別設定使用本機 Bun 宣告，557 個檔案通過。
- bunproot Android 容器第一次測試時，獨立容器的 PATH 找不到 printf，使反例誤讀為空輸入。改以 shell here-document 傳入 Rust 原文後，在相同隔離條件下重跑。離線安裝的 npm tarball 和單一 AOT 執行檔各自通過 11 個範例、unicode、branches，四次缺少 trait 的測試皆為非零結束碼、空 stdout 與 E0277。沒有發佈套件。

## 2026-12-20 · 在執行時讀取範例參數

- **已解決**　[11 個範例](examples/) 共用 [參數解析規則](src/program-args.ts)。在編譯階段辨識 `std::env::args().nth(...)` 和後續方法，透過函式簽名把索引與預設值傳入執行階段。編譯器本身的命令列不會成為產物的輸入。
- **已解決**　TS 保留方法鏈。只有讀取參數的程式才會內嵌 [Bun 相容層](src/std-args.ts)。直接索引 `Bun.argv` 曾產生 AOT causes，改用 `Array.from(Bun.argv, String)` 取得字串陣列。LLVM 版用 `argc`、`argv`，按 UTF-8 位元組長度輸出，逐位檢查十進位整數與溢位。
- **驗收**　依 [ROADMAP](ROADMAP.md#標準庫有兩種用途) 分開計算原生 API 與翻譯呼叫端。[測試](tests/arguments.test.ts) 比對完整的 `main`，包括參數、後續呼叫和控制流程。11 個呼叫端相似度為 72.4% 到 84.7%，11 個 TS 產物均為 AOT 0 causes。JIT 與獨立 AOT 產生的 TS、MIR、LLVM IR 一致。預設值和傳入 `6 4 2` 時的執行結果均與官方 rustc 一致。
- **整檔仍有差距**　只扣除內嵌標準庫實作，保留型別、其他函式與入口呼叫後，hello、arithmetic、control_flow、pointers 整檔為 70.3% 到 73.8%。slices、drops、tree、generics、iterator、closures、dispatch 整檔為 21.9% 到 42.6%。這七份的資料結構拆解、泛型單態化、閉包與動態分派會改寫其他函式，僅參數呼叫端通過片段門檻。
- **部分支援**　目前限 [兩種方法鏈](DEVELOPMENT.md#執行時參數) 與有效 UTF-8 參數。任意迭代、其他數值型別、非 UTF-8 作業系統字串及完整 sysroot 仍待實作。Fibonacci 範例改用迴圈處理 `u32` 可表示的第 0 至 47 項，原遞迴版本保留在 [測試輸入](tests/fixtures/control_flow.rs)。

### 範例整檔與結構驗收

**初次檢查阻擋發佈，已於[下一節](#範例直接翻譯驗收)修復。** 上一項的 `main` 分數僅驗證參數呼叫。先前把整個函式的降階結果送入 TS 輸出，遺失 Rust 的資料與呼叫關係。依 [ROADMAP](ROADMAP.md#ts-翻譯必須保留原始結構)，即使執行結果相同或分數達標，這種翻譯仍不合格。

| 範例 | 整檔相似度 | 結果 |
|---|---:|---|
| arithmetic、control_flow、hello | 73.85%、72.37%、70.30% | 通過整檔與已知降階路徑檢查 |
| pointers | 70.70% | 參照與指標被改寫為純量賦值 |
| tree、slices、drops | 37.86%、41.80%、42.63% | 資料結構遭拆解，整檔未達標 |
| generics、iterator、closures、dispatch | 21.95%、22.34%、22.88%、21.92% | 特化與降階改變原始結構，整檔未達標 |

[驗收工具](tests/example-audit.ts) 在本機和既有隔離容器的 JIT、AOT 產物上標出相同的 8 份問題。這次加入發佈阻擋，舊版翻譯器仍能產生這些實驗結果。待修的是 [TS 入口](src/translate.ts) 共用的 `lowerAggregates`，LLVM 編譯路徑可繼續使用它。

以 `tree.rs` 為例，上一版把 `root.sum()` 展開為加法。試用帶靜態建構方法的 TS class 保留 `Tree.Leaf`、`Tree.Branch` 及遞迴 `sum()`，AOT 0 causes，整檔僅 45.71%，未採用。後續優先比較以型別聯集搭配建構方法、或以個別變體類別實作共用介面。兩者都須保留遞迴呼叫、欄位關係及布局查詢，再實測相似度與 AOT。

### 範例直接翻譯驗收

**已解決上節的 8 份阻擋項目。** 11 份 Rust 範例原文均未改動。單檔和整個目錄共用 [TS 翻譯入口](src/translate.ts)。含複合資料或泛型的執行程式從 [Rust 宣告與詞法分組](src/source-items.ts) 直接生成 [TS 原始碼](src/source-program.ts)。TS 不再經過 LLVM 編譯流程的純量替換或單態化。

| 範例 | 修正前整檔 | 修正後整檔 | 結構驗證 |
|---|---:|---:|---|
| arithmetic | 73.85% | 73.85% | 保留兩個輸入與加法 |
| closures | 22.88% | 75.46% | 箭頭函式與 move 快照 |
| control_flow | 72.37% | 72.37% | 保留迴圈、分支、fib 和 gcd |
| dispatch | 21.92% | 66.15% | 介面與 `input.score()` |
| drops | 42.63% | 73.75% | 物件複製、區塊、解構與析構方法 |
| generics | 21.95% | 60.04% | 聯集型別、固定長度陣列與共用泛型函式 |
| hello | 70.30% | 70.30% | 保留參數讀取及預設問候 |
| iterator | 22.34% | 63.67% | 保留 `counter.next()`、狀態和迴圈 |
| pointers | 70.70% | 71.77% | 參照與原始指標共同讀寫一個物件 |
| slices | 41.80% | 78.28% | 保留切片、走訪與 UTF-8 位元組邊界查詢 |
| tree | 37.86% | 61.67% | 靜態建構方法、遞迴 `sum()` 和布局查詢 |

- **相似度**　[整檔稽核](tests/example-audit.ts) 僅扣除既定正規化項目及可精確識別的參數、字串、格式輸出與布局 API 實作。型別、泛型方法、布局資料、呼叫端和入口均計入。分數低於門檻時以未四捨五入的數值阻擋。`generics` 最接近門檻。
- **結構**　Bun 建置的 TS 翻譯入口依賴清單不含 LLVM 降階模組。[回歸測試](tests/example-audit.test.ts) 也涵蓋變體、方法改名及由加法改成減法的非對稱遞迴運算，確認原始呼叫關係與求值順序。
- **執行**　JIT 與獨立 AOT 的整樹翻譯各成功 11 份。逐檔產生的 TS、MIR、LLVM IR 一致。預設值與自訂參數均和官方 rustc 比對，LLVM IR 通過 opt 驗證並由 Clang 連結。x64 機器碼另以 QEMU 跑過全部範例。11 份 TS 全數通過嚴格型別檢查與 Native AOT 0 causes。Termux 的 [bunproot 隔離測試](tests/release-android.sh) 驗證 npm 套件與獨立執行檔兩個容器。
- **stdin**　Bun 從 stdin 讀取泛型箭頭時也辨認 JSX。使用 `<T,>` 消除歧義，改用變數型別標註保留泛型 enum 型別。發佈檢查用檔案和 `bun -` 兩種方式執行全部範例。
- **限制**　目前驗證的是單檔子集。遞迴 enum 限一個整數變體與一個借用子節點的變體，切片僅驗證唯讀走訪，區域指標只模擬共用儲存。泛型 trait 在本階段限可確定的實作，尚無完整借用檢查與任意泛型推導。

## 2026-12-20 · 整樹共用語法與相依模組

### 函式宣告與參數邊界

已共用 [item-syntax.ts](src/item-syntax.ts) 的函式簽名、泛型清單、參數型別和 `where` 分界。模組索引保留 cfg 與 include 展開後的 token，單檔程式保留 rustc_lexer 產生的群組，兩者可用相同的語法讀取。測試涵蓋巢狀泛型、生命週期、const 區塊中的比較、函式型別、UTF-8 名稱和接續宣告。複雜型別的解析與執行仍需由後續階段分別驗證。

以鎖定相依及上游 library 來源稽核 2,277 份 Rust 檔案，arm64 與 x64 目標設定各維持 50 份整檔通過，原分數不變，3 份 cfg 未啟用，2,224 份尚未支援。Native AOT 在 Linux arm64 主機檢查。11 個範例維持通過。

### 私有項目與可見性

- **已解決**　模組能讀入未加 `pub` 的列舉、具名結構、單元結構和型別別名，並保留私有宣告。限制可見性的單元結構用既有 crate 索引檢查。欄位型別保留在 TS 結構中，Rust 端依定義模組檢查私有欄位、`pub(super)` 和 `pub(in …)`。測試包含以 `#[path]` 改變實際位置的子模組與兄弟模組。TS 本身沒有 Rust 的 crate 存取限制，直接寫 TS 讀取欄位不會經過這項檢查。
- **未解決**　兩種架構設定各保留 50 份整檔與原分數。首個「預期公開項目」由 285 份降至 138 份，更多檔案接著遇到泛型參數、實作區塊或其他限制。兩個新抵達的低分候選均未寫入。`rustc_middle/src/query/modifiers.rs` 連續十個 `pub(crate) struct` 改為可建構的 `export class` 為 46.83%，僅存型別的 interface 為 50.35%，不能直接建構的 abstract class 為 53.40%。`rustc_hir_analysis/src/delegation.rs` 所需的 `GenericArgKind` 欄位型別投影採單元素元組為 39.01%，直接使用欄位型別為 53.54%，後兩項是片段分數。

### 低分檔案阻擋整批翻譯

已增加 `--keep-going`。目錄模式在同一份模組索引內收集失敗，只寫入通過分數及相依檢查的檔案，仍以非零狀態結束。原本預設的整批停寫保留。JIT 和獨立 AOT CLI 都驗證含 19 份合格、1 份低分和 1 份語法錯誤的目錄。另測試不可沿用低分檔案的舊產物來滿足匯入。用法與 AOT 稽核分工見[開發指南](DEVELOPMENT.md#更新與重新翻譯-rustc)。

### GenericArgKind 具名匯入

已解決前述欄位投影的低分。原先 Rust 片段只取 enum，TS 多了一條 `import type * as ty`，還在各欄位加上 `ty.`。原文另有 `use crate::{Const, Interner, Region};`。現在逐一確認來源群組完整、每個符號定義相同，再依原順序產生具名型別匯入。來源與產物都包含對應匯入後，命名空間寫法為 51.97%，具名寫法為 **67.65%**。未排除任何 import。別名、缺項、遮蔽與額外項目另有測試。三份相依產物以及呼叫 `GenericArgKind.Type("Rust🦀")` 的探針皆為 Native AOT 0 causes。

兩個目標設定各仍為 50 份整檔通過、1 份低於門檻、3 份未啟用、2,223 份尚未支援。`delegation.rs` 接下來需要 `impl<'tcx> ParamIndexRemapper<'tcx>` 的方法翻譯，仍未列入整檔通過。

### 單元結構的對照分審核

2026-12-20 維護者逐案核准 [modifiers.rs](compiler/rustc_middle/src/query/modifiers.rs) 的十個單元結構。[產物](output/rustc_middle/src/query/modifiers.ts) 使用 `export class arena_cache {}` 等同名可建構類別。來源以 `pub(crate) struct arena_cache;` 宣告，供巨集引用並提供文件。只保留型別的介面沒有執行期值，改成空 enum 也沒有單元結構的建構子。以外層類別加靜態欄位雖有 60.56%，但欄位未初始化且 AOT 有 10 causes，因此不採用。

| 原始分 | 核准的對照規則 | 保留的差異 | 對照分 | Native AOT |
|---:|---|---|---:|---:|
| 46.83% | 宣告的 `pub` 對應 `export`，`struct` 對應 `class` | `(crate)`、分號與空大括號 | 70.39% | 0 causes |

[核准紀錄](src/similarity-reviews.json) 綁定完整來源和產物，未核准任何其他檔案。[測試](tests/tree.test.ts) 涵蓋來源、輸出、路徑和類別名稱變動，以及十個可建構的匯出項目。ARM64 與 x64 的 Rust 目標設定各有 50 份原始達標和 1 份核准通過，檔名、兩種分數與 causes 均相同。其餘 2,223 份未支援、3 份 cfg 未啟用。

### 具名結構的欄位和更新順序

[欄位讀取器](src/record-syntax.ts) 讓模組的平面 token 和程式的括號群組共用同一份欄位規則。保留同名欄位簡寫，檢查漏填、未知欄位、重複欄位和最後一項 `..base`。Rust 會先計算明寫的欄位，再計算基底。直接輸出 `{...make(), a: first()}` 會把兩次呼叫顛倒。

[測試](tests/records.test.ts) 中，純量讀取可直接展開區域變數，含呼叫的更新則以函式引數保留順序。第一次共用更新函式的原始分只有 53.66%。保留整數型別名稱、只在有需要時使用區域箭頭函式後為 61.03%，Native AOT 0 causes，印出「前面 🌱」再印出「後面 🍋」。11 份範例仍全部原始達標，`drops` 75.10%，`tree` 60.16%，產物和編譯核心都為 0 causes。程式路徑目前只支援能安全複製的純量剩餘欄位，尚未處理部分移動和帶有 Drop 的結構更新。這一段是 TS 翻譯能力，沒有新增 LLVM IR 的對外承諾。

### 解析結構來源和既有整數欄位的旗標

跨檔案的結構初始值需要在宣告所在的 Rust 模組解析。新增[模組索引介面](src/record-index.ts)，共用原有的 cfg、include、匯入、可見性及巨集比對。用實際來源確認 `cvs!["🍋"]` 的展開包含內外兩層 `Cow::Borrowed`。不根據巨集名稱猜返回值。

[旗標驗證](src/bitflags.ts) 現在也會讀取 `bitflags! { impl ... }`，先確認原有整數欄位寬度，並從鎖定套件驗證空集合、保留位元、聯集和 `BitOr` 實作。實測 `SanitizerSet` 的 14 個常數均可驗證。修改轉呼叫、運算子、位寬或索引越界時拒絕套用。[模組測試](tests/modules.test.ts) 連同原本宣告新結構的形式共 1,572 項斷言通過。此步只建立來源解析能力，ARM64 和 x64 整樹結果仍各為 51 份。

### 整份翻譯列舉索引的資料表

單獨抽出 `CrtObjects` 別名和必要匯入只有 36.41%。[資料表翻譯](src/record-tables.ts) 現在能處理型別別名、不可變切片、tuple、解構的 `map` closure、`collect` 以及同模組函式互調。[來源](compiler/rustc_target/src/spec/crt_objects.rs) 的 12 個函式和別名都能翻譯，[整檔](output/rustc_target/src/spec/crt_objects.ts) 原始分 77.77%。保留真正的具名匯入與 [LinkOutputKind](output/rustc_target/src/spec/mod.records.LinkOutputKind.ts) 列舉。整樹兩種設定各有 52 份通過。原有的 `InlineAsmOptions(u16)` 也因巨集實作驗證成功，從不透明型別變成數值旗標。

原生 `Map` 的迭代順序取決於插入順序，Rust 的 `BTreeMap` 依鍵排序。對隱含判別值的無資料列舉，[相容層](src/compat.ts) 先保留每個鍵最後寫入的值，再排序鍵並建立結果。直接排序鍵值對時，實際查表的 AOT 程式在排序處有 3 causes。改寫後 JIT 和 Native AOT 對 musl、WASI、重複鍵與 emoji 的結果一致，查表、模組、列舉和編譯核心各為 0 causes。僅支援這種已驗證鍵的建表和查詢，尚未實作一般的自訂 Ord 或任意插入後的有序迭代。

### 連同預設值翻譯跨模組結構

[結構模組](src/record-modules.ts) 依照實際的欄位型別、`use`、重新匯出及可見性找出相連的宣告。[完整宣告投影](output/rustc_target/src/spec/index.ts) 讀出 `TargetOptions` 124 個欄位和初值，保留 `StdSupport::from_crate` 的三個分支，以及具名的關聯建構函式。Rust 明寫的欄位優先於基底。只有可驗證的初值才支援省略基底的 `..`，每次建立各自的集合。把新值寫回既有物件的實驗有 3 個 AOT causes，使用類別欄位和 `{...base, ...fields}` 後為 0。由原始巨集的兩個分支確認借用切片的意義後保留 `cvs("unix")` 等呼叫。原本透過 `pub use` 匯出的名稱也保留具名匯入。

| 同一組結構的相依片段 | 原始相似度 | AOT causes |
| --- | ---: | ---: |
| rustc_target 的目標結構、預設值、列舉和建構函式 | 68.65% | 0 |
| rustc_abi 的數字型別、對齊和位址空間 | 60.06% | 0 |
| rustc_abi 的呼叫慣例 | 61.64% | 0 |
| rustc_structures 的 sanitizer 旗標 | 65.11% | 0 |

`AddressSpace` 是單元素 tuple struct。類別靜態欄位的三個建構運算各有 1 個 cause，改成具名唯讀 tuple 與同名 namespace 的常數後為 0。`SanitizerSet` 採用型別和同名 namespace，原先物件型常數的 56.89% 未採用。以上片段不算完整檔案。

2026-12-20 原生 Termux 上依序執行 ARM64、x64 的 Rust 目標設定稽核。各有 **220 份整檔**通過，較前一批增加 168 份。219 份達到原始門檻，1 份依原有人工核准通過。完整檔名、原始分、採用分和 AOT 結果均相同，沒有建置錯誤和 causes。另有 3 份 cfg 停用、2,052 份未支援、2 份相似度不足。這是 rustc 原始碼的翻譯進度，尚未讓 LLVM 後端能編譯所有這些平台。[執行測試](tests/records.test.ts) 驗證 RISC-V、Thumb、VxWorks 及基底的獨立性。

#### 兩個短模組暫停翻譯

| 檔案 | 直接使用完整模組路徑 | 同 crate 相對路徑 | 另試宣告與路徑對照 | 相對路徑 AOT causes |
| --- | ---: | ---: | ---: | ---: |
| `hurd_gnu.rs` | 36.82% | 41.25% | 51.25% | 0 |
| `linux_uclibc.rs` | 37.68% | 41.57% | 51.81% | 0 |

以 `hurd_gnu.rs` 為例，短函式需要第二條匯入才能使用子模組。

```rust
use crate::spec::{Env, TargetOptions, base};
pub(crate) fn opts() -> TargetOptions {
    TargetOptions { env: Env::Gnu, ..base::hurd::opts() }
}
```

```ts
import { Env, TargetOptions } from "../mod.Target";
import * as hurd from "./hurd";
export function opts(): TargetOptions {
    return TargetOptions.with({ env: Env.Gnu }, hurd.opts());
}
```

即使試算 `use/import`、`pub/export`、`fn/function`、`::/.`，仍低於門檻。這組沒有核准，也沒有新增到字典。先保留阻擋，透過 `--keep-going` 處理其他檔案。等原本的 `base` 模組能輸出完整命名空間後，可再試保留整組具名匯入和 `base.hurd.opts()`。不排除任何匯入。

### 只有一個欄位使用具名生命週期

原先限制借用字串必須和另一個欄位共用生命週期，因而會拒絕合法的單一借用。`struct Text<'a> { value: &'a str }` 現在可保留成 `interface Text<$a = unknown> { value: str<$a> }`。未宣告的生命週期、同名的自訂 `str` 和沒有任何欄位保留的生命週期仍會被拒絕。[匯入測試](tests/modules.test.ts) 驗證了單欄位、跨欄位和未使用的情形。

[五個 GCC 診斷結構](compiler/rustc_codegen_gcc/src/diagnostics.rs) 因此進入整檔比對。原始分 48.60%，暫存產物 Native AOT 0 causes。將純型別的具名匯入改寫成 `import { … }` 仍只有 49.52%。以這個版本試算宣告的 `pub/export`、`struct/interface` 和 `use/import` 為 60.34%。未核准這組對照，維持阻擋。ARM64 重新掃描通過的檔案仍為 220 份。

### 混合型別、生命週期和借用

先前的整樹掃描有 215 份在泛型的 `<` 前期待參數括號，其中 205 份是一般函式。另有 78 份在預期字串借用時遇到 `mut`。[共用簽名](src/item-syntax.ts) 現在先綁定所有型別和生命週期，再解析行內與 `where` 的具名 trait 約束。單一泛型函式在 TS 中仍然只有一份。具名結構可混合兩種參數，模組索引會核對實際匯出的宣告與轉送。原先的試作在匯入端把 `Window<'a, T>` 寫成了 `Window<T>`，現在保留為 `Window<$a, T>` 並核對實參數量。

[參數與欄位運算](src/generic-functions.ts) 支援讀取參數、投影本地結構欄位、具名建構、tuple、條件分支與可變借用寫回。共享借用只在 TS 型別中保存期限，字串和切片在 JS 仍沿用原值。可變借用沿用相容層的 `mut<T>` 槽位。這裡沒有推導任意生命週期、移動語意或 trait 方法，無法確認的操作仍會停止該檔。

[搜尋結果測試](tests/item-syntax.test.ts) 四份合成來源的原始分依序為 72.63%、76.85%、78.39%、62.02%，個別和串起來執行都是 Native AOT 0 causes。嚴格型別檢查通過，JIT 和原生執行檔都印出 `橙🍊 葡萄🍇 true`，最後一項核對是否為同一個陣列。這些測資不列入 rustc 翻譯數量。模組和簽名測試共 598 項通過。

ARM64 整樹重掃有 377 份的首個錯誤改變，完整檔案及分數不變。很多函式仍需要處理區域綁定、呼叫、方法與巨集。[rustc_incremental 的診斷結構](compiler/rustc_incremental/src/diagnostics.rs) 能進入整檔比對，原始分 53.06%，暫存輸出 0 causes。只試算結構宣告的 `pub/export` 和 `struct/interface` 為 61.41%。尚未核准，故不寫入。

### 分類屬性和先選擇目標平台

[屬性判定](src/item-attributes.ts) 讓一般模組、結構工廠和含有結構的主程式共用 lint、文件、格式及最佳化提示的語法。保留受支援項目的屬性註解，處理多行和 Unicode 換行，避免註解後半段變成程式碼。未知巨集、`#[test]`、`#[track_caller]` 和需要額外 ABI 支援的屬性會說明缺口。先前結構化程式可能直接忽略不認得的屬性。編譯器的 `no_core`、`no_std` 和 `no_main` 等組合也不能當作 lint 移除。

[主程式](src/translate.ts) 現在對 token 群組套用相同的 `cfg` 和 `cfg_attr` 選擇後才建立欄位和函式。保留相鄰運算子及原始字串。測試把同名欄位在 ARM64 設成 i32、在 x64 設成 u32，並把未知巨集放入停用分支。兩個設定的暫存 AOT 測試均印出 `🦀 5`，0 causes，重新啟用巨集則拒絕翻譯。該合成反例有大量停用內容，原始分 52.94% 和 53.78%，只驗證設定選擇，不列入達標產物。獨立的屬性與泛型函式測資兩種設定皆為 67.86% 和 0 causes。

泛型階段的整樹稽核在兩個設定各有 220 份通過、4 份低於門檻、3 份由 cfg 停用、2,050 份仍未支援。ARM64 加入屬性處理後再次掃描，含宣告的 336 份 TS 逐位元組相同。沒有把只讀完簽名或只解析屬性的檔案計入完整翻譯。

### 跨模組的固有實作與關聯建構函式

[原有的 impl 索引](src/modules.ts) 現在也提供實際接收型別的實作模組。解析別名後比對型別身分，在 `impl` 所在的模組解析 `Self`、參數、回傳型別和可見性。[投影](src/record-projection.ts) 保留列舉變體與直接回傳該變體的關聯函式。不能用同名型別、私有方法或第二份重複實作繞過來源驗證。

[兄弟模組測試](tests/records.test.ts) 的宣告投影起初為 58.09%。只對單一變體運算式使用箭頭函式，再以等價的純資料別名和具名匯入達到 60.20%。純型別改寫經 Bun 轉譯後的 JS 相同。可變區域變數若使用 `satisfies`，欄位可能被推斷為初始的布林值或列舉變體，無法再寫入。改為明示原結構型別後呼叫端為 75.40%，兩份 Native AOT 都是 0 causes。

[Linux GNU](output/rustc_target/src/spec/base/linux_gnu.ts) 保留原本的條件分支和 `LinkSelfContainedDefault.with_linker()`。建置時只讀取明示的 `--macro-env`，空字串仍是有值。未設定時原始分 60.78%，設定 `CFG_DEFAULT_LINKER_SELF_CONTAINED_LLD_CC=1` 時 60.49%。兩份呼叫程式與投影各 0 causes，JIT 和原生輸出逐位元組相同，分別選到 `Lld.No` 和 `Lld.Yes`。額外在呼叫程式中加入兩次 `Bun.deepEquals` 比較物件的實驗得到 3 causes，直接輸出再於外部比對則為 0。

兩種目標設定各有 **246 份**整檔通過，增加 1 份基底與 25 份目標設定。245 份原始分達標，1 份使用已核准的對照分。4 份相似度不足，4 份 cfg 未啟用，2,023 份未支援。新增的未啟用檔案是 Cranelift 的 `raw-dylib.rs`，因為程式本體限於 Windows。兩種設定通過的檔名、分數及 AOT 結果相同，PRoot 產物與原生掃描的 362 份 TS 及宣告一致。

### 有資料的列舉作為有序表的鍵

Rust 每次建構相同的列舉值，查找都應得到同一筆資料。JS 的 `Map` 用物件身分做查找，直接用兩次建構的物件會得到兩筆。[原生相容層](src/ordered-map.ts) 用判別值和欄位順序比對，保留向量的身分，讓 `entry(key).or_default().extend(...)` 可以連續追加。字串依 UTF-8 位元組排序，涵蓋 emoji、私用區字元和組合字元。數字鍵批次收集仍先合併重複鍵，再排序。

目前有資料的鍵限於一或兩個無資料列舉欄位的 tuple 變體。查找這類鍵採線性比對，適合變體數少的表。建立空表只驗證型別能表示，新增 entry 時還要檢查各層的衍生 `Ord`。自訂比較、具名欄位、巢狀資料和更長的 tuple 尚未實作。相容層採 Bun 的 Map 及 Buffer API，呼叫端照常檢查相似度。

[鍵與型別測試](tests/records.test.ts) 通過，包含不同物件重建相同鍵、覆寫與刪除、向量身分和不支援的型別。[混合鍵測試](tests/records-aot.ts) 及翻譯後的入口各自 Native AOT 皆為 0 causes。這一步補齊容器行為，未增加完整翻譯的檔案數。

### 可變方法、區域閉包和有資料的 match

[方法投影](src/record-methods.ts) 從實際的 `impl` 追蹤函式呼叫，只有整條輔助函式都能翻譯才公開方法。接收者方法存成含有明確 `this` 型別的普通函式欄位，讓 `..base` 展開後的物件仍可使用自己的欄位。[呼叫端](src/record-functions.ts) 驗證可變性、具名欄位、參數型別和可見性。保留上游的 `TargetOptions.link_args(...)`、`base.add_pre_link_args(...)`、`add_link_args(...)` 和局部閉包。只對不可變字串切片及標準庫的 `Cow::Borrowed` 做提前收集，使用 `slice()` 表示可複製迭代器的獨立內容。

[模式解析](src/record-patterns.ts) 依型別定義決定判別值，逐一核對窮盡性、tuple 綁定及空分支的 `|`。比較無資料的列舉時保留 `assert_eq`。尚未支援任意迭代器、有副作用的 map、帶守衛的分支及一般借用檢查。[詞彙表反例](tests/records.test.ts) 換掉了名稱及分支順序，驗證重複分支、錯誤綁定、替換建構函式及不可變借用都會失敗。此測資的短宣告投影只有 53.31%，攔截測試仍須通過，不寫入產物。

兩份 Vega 設定最初各為 58.50% 和 58.54%。直接使用 `super::模組::函式` 且未引入該模組時，可由原模組具名匯入同名函式，並加上 `super_` 避免和自身遞迴呼叫混淆。實際產物各為 60.71%，0 causes。保留完整匯入和型別檢查，未新增人工對照。

逐檔通過的模組一起執行時，第一版[混合測試](tests/records-aot.ts) 有 8 causes。有序表使用固定的 tuple 欄位配置、由物件分支取得鍵內容，並在數字鍵迭代後以 `Number` 保留數字型別。字串列表改用 `Array.from(k, b => Cow.Borrowed(b))`。測試直接以 `Bun.deepEquals` 比對三組完整參數，0 causes，JIT 與 Native AOT 輸出相同。額外用 `Map.get` 結果直接呼叫 `.join()` 的測試仍有 1 個 `call-result`，輸出正確。這項限制仍需追蹤。

ARM64 和 x64 設定各有 **366／2,277 份**整檔通過，兩者通過的檔案、相似度和 causes 一致。365 份原始分達標，1 份沿用已核准的對照。新增 13 份基底和 107 份目標設定，原始分 60.71% 到 86.00%。共用設定投影為 65.48%。4 份低於門檻、4 份由 cfg 停用、1,903 份未支援。PRoot 重新產生的檔案包含原生整樹掃描的全部 482 份 TS 與宣告，逐位元組一致。這些新增檔案描述平台設定，尚未讓目前的編譯器具備對應平台的完整產碼與連結能力。

### 自動解參照、常值與文字資源

[欄位解析](src/record-deref.ts) 會先找本身的欄位，再驗證 `Deref` 指向標準庫、`type Target` 指向實際欄位型別，而且方法確實只回傳該欄位的借用。寫入還要有指向同一欄位的 `DerefMut`。因此 `base.supported_sanitizers` 可以寫成 `base.options.supported_sanitizers`。同名的自訂 trait、會計算結果的存取器、不可見欄位或缺少可變實作均不能代替這項證明。泛型與其他模組的 trait 實作仍有限制。

[結構函式](src/record-functions.ts) 可以處理區域和模組的字串常值、字串切片、`concat!` 的字串常值及 `iter().cloned().map(Cow::from).collect()`。有序表可從一列鍵值對建立，複製字串向量時為每一列建立獨立向量，再由 `values_mut().for_each(...)` 逐項追加。混合呼叫原本有 5 causes。透過固定 tuple 索引區分鍵和值、從鍵單獨讀回向量、在追加前用 `Array.isArray` 確認容器，[整合測試](tests/records-text-aot.ts) 降為 0 causes。避免把長陣列展開成呼叫引數，另測過 15 萬個元素。

`include_str!` 暫支援模組層級的 `const NAME: &str = include_str!("相對路徑");`。[模組索引](src/modules.ts) 從呼叫端檔案解析路徑，拒絕來源樹外的檔案、越界符號連結和無效 UTF-8。翻譯成功才把文字以 `.data.ts` 資料檔寫進對稱的輸出目錄。這些檔案只封裝原文，不計入 Rust 檔案數。呼叫端的靜態匯入仍計入原始分。[測試](tests/records.test.ts) 逐位元組比對三份實際連結腳本，並覆蓋 BOM、CRLF、NUL、Unicode 換行、emoji 和看似模板插值的原文。

函式已宣告精確回傳型別時，外層物件可直接由回傳位置檢查。兩份 BPF 呼叫端省去重複的 `satisfies Target` 後由 58.66%、59.09% 提升至 60.25%、60.68%。267 份既有檔案原始分上升，沒有下降或失去原有的通過檔案。巢狀的具名結構仍保留型別。無預設欄位的結構更新改用 `update<T>(fields, base)`，保留明示欄位先於基底求值的順序。

i586 GNU、i586 musl 與 AArch64 QTEE 目標設定的原始分為 53.14%、46.97%、53.54%，暫存 AOT 各為 0 causes。改動匯入排列、使用函式別名或改寫結構更新均未使這三份達標。保留攔截，沒有套用額外的對照規則。QTEE 基底單獨為 80.04%，可獨立通過。未達標的 QTEE 目標也不會帶出連結腳本。

ARM64 與 x64 目標設定各 **379 份**通過，新增 13 份。378 份原始分達標，1 份沿用人工核准，7 份相似度不足、4 份由 cfg 停用、1,887 份未支援。兩種設定的通過名單與分數相同，沒有編譯失敗或 AOT causes。另以相同 Bun 轉譯器比對上述 267 份既有目標，移除重複型別標註前後的 JavaScript 逐位元組相同。

### 區域字串巨集與重複參數

[字串巨集](src/record-macros.ts) 讀取實際的 `macro_rules!` 規則。單一字面值可作為 `concat!` 的前綴，重複捕捉的參數可組成切片，再交給原本的結構與有序表操作。呼叫端保留巨集名稱和引數。這條路徑只接受字串字面值，避免巨集重複使用或捨棄參數時改變副作用次數。多條規則、任意運算式或不同的重複語法仍會攔截。

[執行測試](tests/records-macros-aot.ts) 比對 WASIp3、Linux Wasm 和 L4Re 的完整連結參數及順序，JIT 與 Native AOT 的輸出逐位元組相同，0 causes。整樹新增 3 份基底和 13 份目標設定，原始分 64.87% 到 83.82%，原有分數均未改變。ARM64 與 x64 設定各 **395 份**整檔通過，394 份原始分達標，1 份沿用人工核准。兩種設定的通過名單與分數相同，沒有編譯失敗或 AOT causes。

### 區域列舉、回傳值比對和執行期環境

[列舉比對](src/record-cases.ts) 從實際宣告取得變體，檢查型別、重複分支與窮盡性。回傳位置使用 `switch`，運算式位置對區域變數使用惰性條件式，只有選中的分支會執行。支援無資料變體、`|`、tuple 解構和單一運算式區塊。QNX 基底的 `Arch` 和外層的 `crate::spec::Arch` 保留不同身分。匯入後者時使用 `Arch as spec_Arch`，避免污染其他模組共用的型別。

[字串處理](src/record-strings.ts) 只在確認來源為標準庫的 `std::env::var`，且 `unwrap_or_else` 捨棄錯誤、回傳字串字面值時使用 `env.var(key) ?? fallback`。不把翻譯器的環境變數寫進輸出。隱含捕捉的 `format!` 只允許已知字串，會跳脫反引號、反斜線及原文中的模板插值。不可變字串的 `leak()` 在輸出中保留字串值，由執行環境管理生命週期。無法表示無效 UTF-8 環境位元組的錯誤細節，尚未支援一般 `Result`。

[整合測試](tests/records-env-aot.ts) 直接讀取 `Bun.env[key]` 出現 2 個 `property-read`。比較 12 種寫法後使用 `Reflect.get(Bun.env, key)` 並確認值為字串，避開繼承屬性及 `builtin-result`，降至 0 causes。分別以未設定、空字串與含中文及 emoji 的目錄執行同一個 AOT 檔案，三組參數及路徑與 JIT 逐位元組相同。

ARM64 和 x64 設定各 **404 份**整檔通過，403 份原始分達標，1 份沿用人工核准。新增 QNX 基底與 8 份目標設定，原始分 60.99% 到 76.36%。兩種設定的通過名單與分數相同，沒有編譯失敗或 AOT causes，既有分數不變。

### 跨模組函式回傳結構與其他值

[函式依賴](src/record-factories.ts) 從具名匯入的函式追到實際呼叫的本地函式與列舉方法，逐項翻譯完整函式本體、必要型別、匯入與常值。支援可複製列舉的 `self` 方法、共享列舉借用、`matches!`、無資料變體的相等比較，以及同名區域變數遮蔽。遮蔽時先求右側值，再把新變數綁到獨立名稱。第一版把 147 份檔案用到的閉包呼叫誤判為同名函式，整樹差異檢查抓到這項退步。現在會先查詢實際宣告，原有檔案和分數全部保留。

[Apple 基底](output/rustc_target/src/spec/base/apple/mod.base.ts) 只含相關的 2 個列舉、6 個方法和 3 個函式，原始分 63.72%，不計為完整的 `apple/mod.rs`。版本解析、部署版本等其他上游項目仍待翻譯。合併數字列舉與同名 namespace 時，Bun 回報 12 個 `computed-name`。比較 7 種寫法後，保留 enum 並把方法放入獨立的 Impl 物件，保留來源宣告順序。

回傳包含結構、字串與數字的陣列時，單獨測試基底為 0 causes，[五種設定的混合測試](tests/records-factories-aot.ts) 卻出現 70 個 causes。測試 10 種布局，固定索引讀取仍有 5 個 `missing-field`。含結構的 tuple 現在用 `{ v0, v1, … }`，型別、建構與解構都依原本的位置對應。其他 tuple 繼續用陣列，原生 Map 的鍵值對也保持陣列。混合測試降至 0 causes。另將 24 份目標設定一起執行並輸出 LLVM 目標名稱、CPU、架構、堆疊探測與浮點 ABI，0 causes，24 行輸出與 JIT 逐位元組相同。直接把含有完整有序表的基底物件傳入 `console.log` 的額外實驗仍有 36 個 causes。

[測試](tests/records.test.ts) 另以車站與售票模組檢查相同規則、拒絕錯誤借用、缺少 Copy 或 PartialEq 與重複的分支。ARM64 及 x64 目標設定各有 **428 份**整檔通過，其中 427 份原始分達標、1 份經人工核准，7 份相似度不足、4 份未啟用、1,838 份未支援。新增 24 份 Apple 目標設定的原始分為 67.39% 到 74.70%。兩種設定的通過名單和分數相同，沒有編譯失敗或 AOT causes。PRoot 產物涵蓋原生掃描的 548 份 TS 與宣告檔，逐位元組相同。

### 可失敗的建構函式與無號整數

[建構函式投影](src/record-checked.ts) 從結構的 `Result<Self, E>` 或具名回傳型別追到關聯常值、其他純量結構的方法、內部函式和單欄位錯誤變體。檢查完整型別和方法本體後才提供給呼叫端。找不到實作時仍可使用已知欄位，不能呼叫未翻譯的方法。測試另用包裹計數與配送上限的模組驗證不同識別字、常值與錯誤變體。

[運算式](src/record-results.ts) 目前能處理單一引數尾呼叫內的 `.ok_or(error)?`。依序求選項和錯誤值，失敗時保留原始錯誤，成功才執行後續方法。只接受相同錯誤型別，尚無一般 `FromResidual` 轉換。支援帶有提前回傳的 `let Some(x) = … else`、純量比較和受限的無號整數運算。`NonZero::new` 必須解析到標準庫宣告。只有已證明在 0 到 63 間的非零 `u64` 尾端零位數能在這條路徑上直接轉為 `u8` 或用作移位量。

最初的手寫草稿 57.33%。依結構與方法分開宣告、保留具名匯入、用同一種變體建構方式後，[實際 ABI 投影](output/rustc_abi/src/lib.records.Target.ts) 由 60.06% 提升到 61.10%。省去混合匯入內的 `type` 只在 Bun 產生完全相同的 JS 且原始分更高時採用，全部型別與匯入仍參與計算。三份 s390x 設定直接呼叫 `Some(unwrap(Align.from_bits(16n)))`，每份原始分為 71.25%、72.60%、76.83%。上限、二次冪檢查和錯誤判定都在上游的翻譯結果中。

[相容層](src/compat.ts) 使用 BigInt 保留全部 64 位，取出高低 32 位後用 `Math.clz32` 計數。加入型別檢查解決 `lost-track`，把錯誤物件直接交給 JS Error 則會有 1 個 `exposed-object`。只在 `unwrap` 失敗時以 `structuredClone` 複製純資料到 `cause`，保留標記和 bigint 欄位。錯誤訊息仍使用通用文字，未投影自訂 Debug。測試檢查全部 64 個位元位置、零值、非整數位元組、非二次冪及超出上限。[混合測試](tests/records-results-aot.ts) 涵蓋三份設定與十組邊界值，JIT 和 Native AOT 逐位元組相同，0 causes。

ARM64 與 x64 設定各有 **431 份**整檔通過，430 份原始分達標，1 份沿用人工核准，7 份相似度不足、4 份未啟用、1,835 份尚未支援。兩份通過名單與分數相同，沒有編譯失敗或 AOT causes。原有 428 份分數都未變。PRoot 產物符合原生掃描的 551 份 TS 與宣告檔。Termux 原生完整測試 1,027 項通過。

## 整樹掃描 · 項目巨集與 derive 之後的註解

先前有 139 份檔案回報「預期公開項目」。[項目解析器](src/item-syntax.ts)現在辨識巨集路徑、定義、外部宣告與 unsafe 項目。錯誤訊息保留具名路徑，避免把同一種巨集散列成不同檔案的可見性問題。當中 92 份先遇到巨集呼叫，38 份先遇到巨集定義，5 份先遇到 `extern` 或 `unsafe`。呼叫中有 46 份 `declare_lint!`、19 份 `def_reg_class!`。這些數字只反映第一個障礙。已能供匯入解析使用的巨集規則，仍須另外翻譯它產生的宣告及演算法。

另 4 份的 `#[derive(...)]` 與後續宣告間有註解，現在會保留原文與位置並繼續解析。兩份在 rustc_borrowck，另外兩份在 rustc_const_eval 及 rustc_middle。後續仍需要建構式、帶資料的列舉、泛型或有回傳值的 trait 實作。這批沒有新增整檔。ARM64 重建的 551 份 TS 及型別宣告內容不變。[項目與匯入測試](tests/item-syntax.test.ts)共 602 項通過，包含中文、emoji、原始識別字及絕對路徑。

## 通用翻譯器 · 巢狀型別與生命週期的使用端

[項目型別](src/items.ts)現在區分空 tuple `()`、括號 `(T)`、單元素 tuple `(T,)` 和巢狀 tuple。空 tuple 以 `undefined` 表示，`Option<()>` 中的 `None` 仍是 `null`。[泛型函式](src/generic-functions.ts)在參數組成的回傳值中保留同一層次。新增的 `[T; N]` 讀取可精確表示的 usize 字面值，沿用 `Fixed<T, N>`。借用切片與經標準庫確認的 `Box<[T]>` 使用唯讀陣列。同名自訂 Box、無法求值的長度和裸的不定長切片仍會停止。

[rustc_middle 的診斷宣告](compiler/rustc_middle/src/diagnostics.rs)原本卡在 `Option<()>`。第一版 59.04%、Native AOT 0 causes。原先每個只帶生命週期的結構都在宣告端加上 `= unknown`。現在保留必要的型別參數，在具體使用時才為省略、匿名和靜態生命週期補入 `unknown`。使用來源模組檢查參數順序，包含改名、重新匯出與萬用引入。[產物](output/rustc_middle/src/diagnostics.ts)為 **60.17%、0 causes**，沒有使用對照分。這份檔案涵蓋診斷資料型別及其屬性，沒有執行 Diagnostic 派生巨集或實作訊息輸出。

同一規則讓 rustc_privacy、rustc_monomorphize 和 rustc_ty_utils 的診斷檔各提高至 60.71%、64.38% 和 62.90%。rustc_codegen_gcc 為 49.29%，rustc_incremental 為 56.49%，這兩份仍未寫入。

兩套 Rust 目標設定各有 432 份通過，431 份原始分達標，1 份沿用核准，未新增對照規則。兩邊各有 1,834 份仍有語法或依賴問題，7 份未達門檻，4 份由 cfg 停用。ARM64 主機逐檔 AOT 建置零失敗、0 causes。原生 Termux 與 Linux PRoot 生成的 557 份檔案內容一致，包含型別宣告和相依片段。1,032 項測試通過，嚴格檢查涵蓋 987 份檔案。6 組目標設定測試另以 QEMU 執行 x64 Bun 1.4.5，與 ARM64 Bun 的輸出逐位元組相同，包含多位元組環境變數。尚未驗證 x64 原生 AOT。

## AOT 追蹤 · 有序表值的陣列方法

在同一份[混合測試](tests/records-aot.ts)讀取四組連結參數後，另測八種 `join` 呼叫。直接使用選擇性串連、非空斷言、真值判斷、空陣列後備值或檢查 undefined，各有 1 個 `call-result`。使用 `Array.from` 有 8 個，先展開複製陣列為 0 個。採用 `Array.isArray` 核對取值後直接呼叫 `join`，0 causes 且保留原陣列。測試繼續逐項比對陣列，另外確認包含中文和 emoji 的連結參數次序。ARM64 JIT、Native AOT 與 QEMU x64 的輸出完全相同。

此結果涵蓋已確認陣列的呼叫端。未檢查的 `get(key)?.join(" ")` 仍有 1 個 cause。相容層的 `get` 繼續支援任意值及缺席的鍵，沒有為字串陣列改變回傳行為。

## AOT 追蹤 · 同時執行所有已翻譯的目標設定

在同一個程式靜態匯入 336 份目標設定並呼叫每個 `target()`，第一版的 JIT 和 AOT 摘要相同，但合併建置有 1 個 `property-read` cause。[Wasm 基底](compiler/rustc_target/src/spec/base/wasm.rs)傳入無資料的 `LinkerFlavor::EmCc`，其他目標傳入 `Gnu(cc, lld)` 等帶資料的變體。只編譯個別模組時，Bun 看不到這些值同時進入 `add_link_args_iter`。

| 產物寫法 | 合併 AOT causes |
| --- | ---: |
| 無資料變體使用數字，進入 switch 前排除數字 | 1 |
| 改用 `typeof flavor === "object"` | 2 |
| 只保留 `{ tag }` | 3 |
| 使用 `{ tag, v0: undefined }` | 2 |
| 同一列舉的所有鍵共用最長 tuple 的欄位配置 | 0 |

[共用規則](src/record-projection.ts)只對用作有序表鍵、含有 tuple 變體的列舉補齊缺席欄位。純無資料列舉維持原本的數字表示。呼叫端繼續使用 `LinkerFlavor.EmCc`、`LinkerFlavor.Gnu(cc, lld)`，型別內部的 `EmCc` 改為 `{ tag: 5, v0: undefined, v1: undefined }`。[有序表](src/ordered-map.ts)先比判別值，實際有資料時依宣告順序比較。沒有增加建構參數，也沒有讓空的 match 分支執行其他變體的動作。

[目標結構片段](output/rustc_target/src/spec/index.ts)相似度由 65.48% 變為 64.08%，整檔分數和通過清單不變。新的[合併測試](tests/target-factories.test.ts)核對直接寫出的來源欄位，並檢查 JIT 與 Native AOT 摘要。336 份合併驗證與 6 組獨立行為測試均為 0 causes。另以 QEMU 執行 x64 Bun 1.4.5，336 筆目標摘要及 6 組行為測試的輸出都和 ARM64 一致。此測試沒有對 336 個目標各自執行機器碼。

## 泛型函式中的區域變數與 tuple 解構

兩組架構原本各有 57 份檔案在泛型或可變借用函式內把 `let` 當作參數查詢。[區塊翻譯](src/generic-functions.ts)現可在原本的型別與生命週期作用域內判讀區域註記、tuple 解構與索引、`let mut`、同名遮蔽及分支內的提早回傳。初始化使用遮蔽前的綁定，離開區塊後恢復外層的名稱。遇到未解析的呼叫、模式或欄位會停在該處。

ARM64 的這 57 份中，有 31 份接著需要欄位或方法解析、8 份需要其他名稱解析、14 份遇到新的運算式或綁定形式，其餘 4 份涉及結構推斷或複合模式。兩組架構仍各有 432 份整檔通過，沒有新增或遺失整檔，原始分數不變。ARM64 輸出逐檔相同。[測試](tests/item-syntax.test.ts)以多型的文件選擇與交換驗證分支及寫入順序，另以包含中文識別字和 emoji 的呼叫端驗證 JIT、Native AOT 結果一致，0 causes。

## 子模組繼承的文字作用域巨集

[模組索引](src/modules.ts)為每個 `mod` 宣告保留當下可見的 `macro_rules!` 定義。原本結構投影的 `macro` 和 `expand` 只查路徑，漏掉父模組以文字作用域傳入的定義。兩者現與一般匯入分析共用同一份快照，取得實際選中的規則。限定路徑仍只查路徑命名空間。同檔內有宣告先後關係的巨集仍交給原有的區域巨集處理。

[測試](tests/records.test.ts)涵蓋宣告前後的子模組、孫模組、同名匯入、別名、巢狀重複與無法匹配的引數。對 [asm](compiler/rustc_target/src/asm) 的 19 個架構子模組探測，19 個 `def_reg_class!`、19 個 `def_regs!` 與 65 個 `types!` 共 103 個呼叫皆能以父模組的實際規則展開。這裡只驗證作用域與展開，尚未將展開後的列舉及方法計入整檔。模組、結構及宣告語法測試 633 項通過，ARM64 整樹分數和錯誤分布不變。

### 架構暫存器巨集的兩次試譯

原始呼叫例如 `def_reg_class! { Wasm WasmInlineAsmRegClass { local, } }`，方法用 `match self` 選擇 `types! { _: I8, I16, I32, I64, F32, F64; }`。實驗停在暫存區，沒有將任何一份架構模組列為通過。

| 方向 | 試驗與限制 |
| --- | --- |
| 執行期工廠 | 試以 `const WasmInlineAsmRegClass = def_reg_class("Wasm", ["local"], { … })` 建立列舉和方法。第一次只量外形，呼叫端 63.41%，三個共用巨集改寫為函式後合計 46.72%。補上型別及實際呼叫後，Wasm 57.60%，含相依宣告的父模組投影 51.61%。可查到 local 和 6 個型別，JIT 與 AOT 結果一致，但動態索引、迴圈、接收者型別等共 43 causes。 |
| Bun 巨集 | `import { index } from "./fold.ts" with {type:"macro"}` 的小型查表測試能在 JIT 執行，目前的 `bun compile --aot` 在巨集呼叫處報 `TS100053: Macros are disabled`，無法取得 causes。 |
| 翻譯期展開 | 建議沿用實際巨集規則，於翻譯器產生靜態宣告及表格，以免執行時動態建立方法。仍需保留來源的呼叫、資料關係、原有計分與 AOT 門檻，待確認。 |

## 重複巨集的靜態結構表

[共用翻譯](src/record-arrays.ts)辨認 `$( (tag, $key:ident, $value:expr, …), )+` 和產生結構陣列的模板。由實際欄位、輔助函式簽名和巨集引數推導每一欄的型別。巨集轉為具名函式，呼叫端保留記錄的順序與註解。識別字必須先通過原來的符號表解析，再使用解析出的字串。資料列支援原始字串、跳脫、多行文字與選填尾欄。新的展開形式仍需分別驗證。

| 驗證單位 | 相似度 | Native AOT causes |
| --- | ---: | ---: |
| [accepted.rs](compiler/rustc_feature/src/accepted.rs) 整檔 | 87.09% | 0 |
| [removed.rs](compiler/rustc_feature/src/removed.rs) 整檔 | 90.09% | 0 |
| [Feature 和 to_nonzero](output/rustc_feature/src/lib.Feature.to_nonzero.ts) 的共用片段，含對應匯入 | 61.07% | 0 |

`&'static str` 由欄位帶到引數的 `str<"static">`。第一版只保留欄位標記，嚴格型別檢查會拒絕一般 `str` 的指派。選填尾欄未傳時為 `None`，有傳時必須通過整數範圍與非零檢查。一般 `to_nonzero(Some(0))` 仍會回傳 `None`。

[相容層](src/compat.ts)的 `NonZero<T>` 用 number 表示 u32，bigint 表示 u64。個別建置通過後，[合併讀取](tests/records-arrays-aot.ts)的 `get()` 曾有 1 個 cause。改為一般欄位或箭頭函式仍是 1，索引為 4，閉包和 JS 私有欄位均為 0。選用 `#raw`，維持共用方法且不必為每個實例分配一個閉包。

[逐列檢查](tests/records-arrays.test.ts)比對 214 筆已穩定及 109 筆已移除功能。合併入口的 JIT、Native AOT 與 QEMU x64 Bun 輸出一致。其餘 6 組結構測試的 x64 輸出也與 ARM64 一致。原生測試共 1,040 項通過、0 失敗。這次只新增兩個整檔，尚未翻譯其餘功能開關的執行邏輯。

ARM64 和 x64 的 2,277 份整樹稽核各有 434 份完整翻譯，433 份達到原始門檻，1 份沿用既有核准。兩邊的檔名、分數與 AOT 結果相同，沒有建置失敗及 causes。另有 1,832 份尚未支援、7 份相似度不足、4 份由 cfg 停用。

### 符號切片、函式指標和延遲索引

**已解決**　[內建屬性表](compiler/rustc_feature/src/builtin_attrs.rs) 使用具名匯入、符號切片、tuple 和不綁定接收端的函式指標。名稱索引現在會保留完成 cfg 篩選與展開的固有實作，依接收型別和方法簽名檢查表格。常數值取自符號定義，通過別名匯入時也能保留與識別字不同的文字。

第一次實驗把每個方法寫成獨立函式，投影相似度為 62.90%。單獨編譯兩個模組都沒有 causes，合併呼叫時卻有 1 個 `many-functions`。改用共用的閉包本體捕捉各自的符號，保留 `Features.cfg_overflow_checks` 等方法身分及呼叫形式。查詢使用原生陣列的 `find`，找不到時回傳 `None`。相容層以 Bun 的 `Set` 實作字串集合，保留 Rust `insert` 的布林結果。單一隔離環境內 `LazyLock` 只執行一次，初始化失敗後不會重試。

| 驗證對象 | 原始相似度 | Native AOT causes |
| --- | ---: | ---: |
| [builtin_attrs.rs 整檔](output/rustc_feature/src/builtin_attrs.ts) | 72.31% | 0 |
| [269 個方法的投影](output/rustc_feature/src/unstable.Features.methods.ts) | 61.65% | 0 |
| [查表後直接呼叫的測試](tests/records-symbols-aot.ts) | 測試程式 | 0 |

方法投影以實際展開的方法、接收端必要方法的原始簽名和使用到的匯入計分。呼叫端仍須提供 `enabled`，功能追蹤和其他實作尚未納入，`unstable.rs` 不計入整檔。測試核對 195 個內建屬性、25 筆 cfg 和 269 個方法。ARM64 JIT、Native AOT 和 QEMU x64 Bun 的 223 行結果一致。

ARM64 和 x64 各有 435／2,277 份完整翻譯，檔名、分數和 causes 逐份一致。另有 1,831 份尚未支援、7 份相似度不足、4 份由 cfg 停用。嚴格型別檢查通過 1,001 個檔案，模組解析和資料表回歸測試共 623 項通過。

### 單元結構的 trait 關聯常數

**解析已補齊一批**　型別查詢繼續拒絕枚舉變體，值查詢另外保留枚舉身分、變體與可見性。解析 `impl Trait for Type` 時，會在各自的作用域確認兩邊的型別、`Self::Item`、函式指標和必填成員。參數名稱不影響函式指標型別，常數最外層的 `&[T]` 與 `&'static [T]` 相容。遇到 glob 時先查名稱遮蔽，再判斷原生純量。

**同檔常數實作已支援**　[通用測試](tests/records-traits.test.ts)使用有預設值的 trait、三個單元結構、帶值和無資料的列舉建構式。直接使用靜態欄位的小型試驗有 19 個 `static-field`，類別與同名 namespace 合併時有 4 個 `other-function`。目前將只用作關聯常數載體的單元實作輸出為單一 `new class … extends …` 值，常數透過唯讀實例欄位繼承，必填欄位另外由抽象類別檢查。號誌範例整檔 60.47%，合併呼叫端 0 causes，JIT 與 AOT 輸出相同。這個表示法尚未提供一般結構建構或多個 trait 的分派。

**跨模組仍在處理**　掃描上游可核對 175 個實作的常數宣告，包含 100 個 `NoArgsAttributeParser`、58 個 `SingleAttributeParser`、15 個 `CombineAttributeParser` 和 2 個 `Direction`。這項數字不代表方法或初始值已翻譯。兩個目標重跑整樹，原有 435 個完整檔案與生成的相依檔內容不變。從第 1 個錯誤看似相同的檔案中，只有六份屬性解析器的所有實作都只需要關聯常數。它們還需要跨模組列舉、巨集和 trait 投影。

### 跨模組的關聯常數與列舉建構式

**2026-12-21 部分解決**　[no_implicit_prelude.rs](compiler/rustc_attr_parsing/src/attributes/no_implicit_prelude.rs) 的[完整翻譯](output/rustc_attr_parsing/src/attributes/no_implicit_prelude.ts)保留 `Allow(Target.Crate)` 等呼叫、清單順序和首尾註解。翻譯器沿著原始 `use` 檢查型別、列舉變體和欄位，解析關聯常數預設值，並核對函式指標的輸入和結果。省略某些未使用的變體時，仍依照上游的宣告順序指定標籤。

| 翻譯範圍 | 原始相似度 | Native AOT causes |
| --- | ---: | ---: |
| no_implicit_prelude.rs 整檔 | 62.18% | 0 |
| NoArgsAttributeParser 與預設值 | 60.18% | 0 |
| AllowedTargets 和 Policy | 61.35% | 0 |
| Target | 60.52% | 0 |
| AssocCtxt | 61.82% | 0 |
| AttributeKind 的無資料和單一 Span 變體 | 76.47% | 0 |

其餘五組是各自計分的局部定義，計入它們使用的匯入。測試逐筆比對 45 筆規則的順序、布林欄位和變體，並且檢查 106 個建構式的標籤。JIT 與合併後的 Native AOT 呼叫結果相同，另有 9 組呼叫端在 ARM64 與 QEMU x64 Bun 輸出一致。仍未處理任意方法、一般多 trait 分派或其他種類的 AttributeKind 參數。

**五份保留待審核**　對簡短的實作，具名匯入、表示建構式的函式及類別宣告占比高。以下各份單獨試編都是 0 causes，但原始相似度未過門檻，未寫入 `output/`。

| 模組 | 直接具名匯入 | 共用 prelude 實驗 |
| --- | ---: | ---: |
| splat | 35.73% | 62.08% |
| body | 36.31% | 61.56% |
| loop_match | 45.54% | 64.52% |
| semantics | 54.55% | 66.82% |
| pin_v2 | 53.53% | 原始碼具名匯入 |

共用 prelude 會轉匯出型別及建構式。它本身原始相似度只有 21.15%，只保留轉匯出部分也只有 34.74%。現有對照分的人工核准只涵蓋一份單元結構檔案，不能套用到轉匯出。先保留具名匯入版本，其他模組照常翻譯。

ARM64 和 x64 目標設定各有 436／2,277 份完整翻譯，通過清單、分數與 causes 逐份相同。其餘 1,825 份語法或相依項目尚未支援，12 份低於門檻，4 份由 cfg 停用。嚴格型別檢查通過 1,016 個檔案。

## 固定長度陣列的常數與靜態值

**2026-12-21 已解決清單初始化**　原有型別解析器能表示 `[[u8; 8]; 64]`，但讀取初始值時只接受單一整數。現在 `const` 和不可變的 `static` 共用宣告的每一層長度，逐列檢查元素數量、整數位寬、布林值和 Unicode 字元。TS 使用 `Fixed<Fixed<u8, 8>, 64>`，保留十六進位常值，每層陣列均用 `Object.freeze` 保護。程式不會依照宣告的長度預先展開陣列。

[上游常數表](compiler/rustc_middle/src/ptrauth/llvm_siphash/llvm_siphash_vectors.rs)和[生成結果](output/rustc_middle/src/ptrauth/llvm_siphash/llvm_siphash_vectors.ts)的原始相似度為 64.65%，單檔及[呼叫端](tests/records-fixed-aot.ts)均為 0 causes。呼叫端最初直接讀取第 0 列有 1 個 `checked-element`，改用 `every` 有 2 個原因。測試現在用 `Array.from` 複製外層參照，逐一確認 64 列的凍結狀態。生成結果沒有這項複製。[測試](tests/records-fixed.test.ts)另比對所有常值、空陣列、越界和 UTF-8 字元。

**仍未解決**　重複值語法 `[1; SIZE]`、以常數式決定長度與可變靜態值尚未納入。8 MiB 重複值範例另有 `crate_type` 屬性。試用 `new Uint8Array(SIZE).fill(1)` 表示資料時，保留數字型別宣告的草稿只有 47.30%，沒有套用。一般清單初始化不會把重複值誤當成兩筆元素。

ARM64 與 x64 目標各有 437／2,277 份完整翻譯，通過清單、分數和零 causes 逐份一致。其餘 1,824 份尚未支援，12 份低於門檻，4 份由 cfg 停用。嚴格型別檢查通過 1,019 個檔案，19 項陣列及項目語法測試通過，10 組呼叫端在 ARM64、QEMU x64 的輸出相同。

## 執行時環境變數和格式化錯誤

**2026-12-21 已解決純量查詢**　`std::env::var(key).is_ok()` 和 `.is_err()` 可以在條件、區域變數及函式回傳值中使用。整樹翻譯先檢查路徑是否解析到標準庫，再共用 `env.var`。單檔獨立輸出若用 `Bun.env[key]` 會有 `property-read`，改為 `Reflect.get` 並檢查結果是字串後，常值和動態鍵均為 0 causes。查詢發生在執行期，空字串是有效值。這一批尚未實作回傳整個 `VarError` 值或處理非 Unicode 環境位元組。

`panic!` 可用既有格式化規則產生錯誤訊息，並結束目前分支。TypeScript 用 Bun 例外傳遞錯誤，保留輸出順序和失敗狀態。Rust 特定的錯誤堆疊、自訂 hook、展開方式和退出碼尚未重現。

[rustc_macros/build.rs](compiler/rustc_macros/build.rs) 的[整檔輸出](output/rustc_macros/build.ts)原始相似度 74.60%，Native AOT 0 causes。[測試](tests/records-runtime.test.ts)在 JIT 和 Native AOT 執行同一份產物，對照兩行標準輸出、缺值時的三行診斷與失敗訊息，另涵蓋空字串、UTF-8、名稱遮蔽和格式化錯誤。這是上游建置腳本的翻譯，測試不需啟動 Cargo。

ARM64、x64 各有 438／2,277 份完整翻譯，其中 437 份原始分達標，1 份沿用人工核准。未支援 1,823 份，低分 12 份，cfg 停用 4 份。兩份通過清單和分數相同，沒有編譯失敗或非零 causes。

### 外部函式的原始宣告

**索引已補齊**　原本只能判斷函式是否位於外部區塊，探索階段會去掉 `#[link]` 和符號改名。`cfg_attr` 選定後，索引現保留連結屬性、ABI 和個別函式宣告。重新匯出、別名或萬用匯入都追到同一個宣告。含有 Rust 本體的 `extern "C" fn` 仍是普通函式。

[測試](tests/records.test.ts)核對條件選擇的函式庫、`link_name`、相鄰區塊的不同 ABI、變長參數及私有符號。[上游的 C 介面](compiler/rustc_codegen_gcc/example/mini_core.rs)可解析到 `#[link(name = "c")]` 下的宣告。這一步只提供可核對的來源，尚未將任何外部函式直接連結到本機。ARM64 和 x64 的快速整樹掃描沿用 438 份通過清單，兩種設定的 572 份掃描產物逐位元組一致，沒有新增整檔。

## C 入口與唯讀位元組字串

**2026-12-21 已支援部分執行測試**　具備來源模組索引時，[入口解析](src/c-entry.ts)檢查 `#![no_main]`、`#[no_mangle]` 或 `#[unsafe(no_mangle)]`、C 呼叫慣例、參數與回傳型別。函式本體、結構及 tuple 仍由[一般程式翻譯](src/source-program.ts)處理。外部函式沿 Rust 原來的匯入與可見性規則解析，確認連結至 C 函式庫且簽名相容後，才接受 `unsafe` 區塊裡的 `printf` 或 `exit`。未支援任意 FFI 連結、外部符號匯出或取用 argv 指標的內容。

依 [ROADMAP](ROADMAP.md) 分工，[Bun 相容層](src/std-c.ts)用 `Bun.argv`、`Buffer` 和標準輸出執行這些主機操作。呼叫端的匯入、型別、轉型和啟動程式都參與原始相似度計算。第一版合併執行出現 12 個 AOT 原因，透過 `Array.from`、原生位元組搜尋和整行寫入降到 0。帶 NUL 結尾的 ASCII 格式字串保留 `\0`，檢查參數數量，只接受已處理的十進位格式及 `%%`。窄化整數會實際執行截斷及符號延伸，無損擴大才直接採用 `as`。

| 上游執行測試 | 原始相似度 | Native AOT causes | 不傳額外參數的輸出 |
| --- | ---: | ---: | --- |
| [operations](output/rustc_codegen_gcc/tests/run/operations.ts) | 61.74% | 0 | 41、39、10 |
| [structs](output/rustc_codegen_gcc/tests/run/structs.ts) | 61.05% | 0 | 1、2 |
| [return-tuple](output/rustc_codegen_gcc/tests/run/return-tuple.ts) | 62.12% | 0 | 10、10、42 |

[回歸測試](tests/records-c.test.ts)從上游讀取預期輸出，驗證 JIT、Native AOT、額外的 UTF-8 引數、模組改名、退出碼和誤接外部宣告的負例。QEMU x64 Bun 另驗證相同的三份程式各兩種引數，結果與 ARM64 相同。這批新增三個上游測試程式，尚未驗證 GCC 後端、C 連結器或原始 ABI 產生的機器碼。

**仍在門檻外**　`empty_main`、`exit_code` 均為 39.23%，`exit` 40.00%，`tuple` 53.59%，`fun_ptr` 56.92%。這些試譯均為 0 causes，啟動碼、型別宣告和匯入占短檔案的比重高，維持阻擋。可變參考的原型未讓修改回到借用對象，已拒絕這些原型。未核准新的對照分。

**數字模式仍在試驗**　`condition` 的 Map 版本原始分 54.31%，0 causes。將數字鍵的物件加入既有 `match` 多載，呼叫端原始分 60.06% 但有 3 個 causes，合併 TS rustc 更出現 1,304 個。撤掉多載後核心恢復 0，未將試驗版寫入輸出。這也是需要測試整個編譯器入口的原因。

ARM64 和 x64 各有 441／2,277 份整檔通過，分數及 causes 一致。其餘 1,815 份尚未支援，17 份低於門檻，4 份由 cfg 停用。嚴格型別檢查通過 1,027 份，全套測試 1,063 項通過。

## 全域變數、參考、陣列索引和內建函式

**2026-12-21 已支援一部分**　[項目解析器](src/rust.ts)以分號判定 `static` 和 `const` 初始值的結尾，能跨過中間的結構大括號。陣列、靜態整數使用[同一份範圍與後綴檢查](src/package-constants.ts)。[程式翻譯器](src/source-program.ts)以物件保存結構的身分，會被借用的全域純量則放入共用儲存格，以 `ref<mut<T>>` 表達唯讀檢視。取用可變全域值會檢查 `unsafe`。尚未支援通用借用檢查、以參考寫入任意欄位或任意全域初始運算式。

| 新增整檔 | 原始相似度 | Native AOT causes | 無額外引數時的行為 |
| --- | ---: | ---: | --- |
| [always_inline](output/rustc_codegen_gcc/tests/run/always_inline.ts) | 67.33% | 0 | 遞迴和相互遞迴的結果相同，退出碼 0 |
| [array](output/rustc_codegen_gcc/tests/run/array.ts) | 63.14% | 0 | 42、7、5、10 |
| [ptr_cast](output/rustc_codegen_gcc/tests/run/ptr_cast.ts) | 65.49% | 0 | 10、10、42、1 |
| [static](output/rustc_codegen_gcc/tests/run/static.ts) | 67.72% | 0 | 10、14、1、12、12、1 |
| [static_alloc_shapes](output/rustc_codegen_gcc/tests/run/static_alloc_shapes.ts) | 60.51% | 0 | 8、12、5、7、7、9 |

常數索引先確認陣列長度，成功時保留 `BYTES8[7]`。原先每個位置都用 `index(BYTES8, 7)`，最後一份只有 58.39%。長度或索引來自執行期時仍由[相容層](src/std-c.ts)檢查。負的有號整數轉為 `usize` 會超過 JS 陣列上限，直接索引時同樣攔截。只支援安全整數範圍內的 `usize → *mut T → usize` 位址往返。這個型別沒有讀寫原生記憶體的功能。回歸測試發現第二次轉型後區域變數遺失型別，已補上轉型結果的推斷。

[模組解析](src/modules.ts)保留 `#[rustc_intrinsic]` 及原始函式宣告。解析出確實宣告為 `fn abort_immediate() -> !;` 的安全內建函式時，才會對應到 Bun 的 `process.abort()`。使用者自行定義的純量 C 函式保留自己的函式本體。JIT 和 Native AOT 分別在獨立子程序試跑，`abort1` 與 `abort2` 皆收到預期的 SIGABRT。兩者原始分 51.23%、46.86%，`custom_abort` 退出碼 42、原始分 46.07%，`slice` 輸出 5、原始分 54.72%。四份試譯均為 0 causes，皆未寫入正式輸出。

[回歸測試](tests/records-c.test.ts)比對上游的輸出，也透過額外引數驗證動態索引、同一個純量的兩個參考、邊界錯誤、模組改名和同名函式辨識。8 份通過的 C 入口在 ARM64 和 QEMU x64 的 Bun 各以兩組引數執行，輸出相同。這些測試只檢查 TS 程式能觀察的結果，未驗證實際 C 記憶體配置、原生呼叫慣例、函式是否內聯或 Windows 連結。

ARM64 和 x64 各有 446／2,277 份整檔通過，原始分、審核結果與 causes 一致。其餘 1,806 份尚未支援，21 份低於門檻，4 份由 cfg 停用。嚴格型別檢查通過 1,032 份，全套測試 1,069 項通過。

## 閉包重新綁定與數字模式

**2026-12-21 已解決前一輪的兩個案例**　[C 入口](src/c-entry.ts)改用[獨立的 C 相容層](src/std-c.ts)。數字分支與 `Option` 不再共用一個執行期函式，避免前一輪實驗在整體編譯器造成的 1,304 個 causes。新舊輸出使用的 `@rc2ts/c` 和 `@rc2ts/compat` 分別由[模組索引](src/modules.ts)追蹤使用者，單檔重建會保留其他使用者的路徑，最後一個使用者移除時清理未用的對照。匯入仍全數計分。原有 8 份 C 入口的原始相似度都有提高。

| 來源 | 原始相似度 | Native AOT causes | 行為檢查 |
| --- | ---: | ---: | --- |
| [closure](output/rustc_codegen_gcc/tests/run/closure.ts) | 69.01% | 0 | 同一個名稱重新綁定五次，依序呼叫各自的閉包 |
| [condition](output/rustc_codegen_gcc/tests/run/condition.ts) | 60.00% | 0 | `argc` 由 1 到 7，涵蓋所有數字分支、條件與預設分支 |

[閉包翻譯](src/source-program.ts)分開處理引數、捕獲和同名綁定。格式參數由使用時的 `*const str` 轉型推斷，再逐一驗證呼叫端傳入的字串、NUL、格式和引數個數。一般 `str` 用 UTF-8 編碼，支援繁體中文、膚色修飾符和含零寬連接符的家庭 emoji。Rust 位元組字串仍遵循 ASCII 字面值限制。未支援任意閉包逸出、未驗證的動態格式或完整的捕獲分析。

這組 `match` 僅接受無副作用的整數模式、可驗證的位元組格式字串及最後一個萬用分支。不同進位寫出的相同整數也視作重複。試驗時直接索引有 1 個 cause，反射讀取有 2 個。最後使用 Bun 原生的 `Object.entries` 和 `Map` 選出字串，再只對命中的分支建立一次 Buffer。呼叫端原始分精確等於 0.6，未四捨五入放行，未啟用對照分。翻譯期檢查與各分支的 JIT、Native AOT 實測見[回歸測試](tests/records-c.test.ts)。

ARM64 和 x64 各有 448／2,277 份整檔通過，原始分、審核結果與 causes 一致。其餘 1,804 份尚未支援，21 份低於門檻，4 份由 cfg 停用。嚴格型別檢查通過 1,034 份，全套測試 1,072 項通過。10 份 C 入口的 ARM64、QEMU x64 行為比對通過。

## 跨函式的可變借用和結構欄位

**2026-12-21 已支援部分整數參考**　[函式本體翻譯器](src/source-program.ts)追蹤被借用的參數、區域變數和欄位。傳 `&mut T` 時共用 `{v: T}`，傳 `&T` 時以 `{readonly v: T}` 檢視同一份資料。欄位由結構型別與欄位名稱一起辨識，其他型別中的同名欄位仍用原來的值。可變參數從呼叫者取得值後才建立本地儲存格。這讓接收參考的函式可以直接修改資料，並保留原本的呼叫順序。

| Rust | 產生的 TypeScript |
| --- | --- |
| `let mut test = test(argc);` | `let test$2 = test(argc.v);` |
| `update_num(&mut test.field);` | `update_num(test$2.field);` |
| `*num = *num + 5;` | `num.v = num.v + 5;` |

先前使用單元素陣列和數字屬性物件的實驗分別有 1、13 個 causes。使用具名欄位後，[mut_ref](output/rustc_codegen_gcc/tests/run/mut_ref.ts) 原始分 60.66%、0 causes。無引數輸出 2、7、6、11，多兩個引數輸出 4、9、8、13。[static_alloc_shapes](output/rustc_codegen_gcc/tests/run/static_alloc_shapes.ts) 的原始分也從 60.51% 提高到 61.39%。`assign.rs` 實測結果正確、0 causes，原始分 57.17%。改成回傳元組會改動簽名且仍只有 58.26%，繼續保留原呼叫形式，這份未寫入正式輸出。

[一般 Rust 函式的測試](tests/records-borrows.test.ts)在 JIT 與 Native AOT 下都輸出 `🦀 8 11 10`，並驗證唯讀寫入、重複可變引數、型別錯誤及不可變結構的欄位借用。這一輪涵蓋直接傳遞的 8、16、32 位元整數和可安全表示的 `isize`、`usize`。巢狀別名、生命週期、完整的 Copy 與借用檢查仍待支援。

ARM64 和 x64 各有 449／2,277 份整檔通過，原始分、審核結果與 causes 一致。其餘 1,802 份尚未支援，22 份低於門檻，4 份由 cfg 停用。嚴格型別檢查通過 1,036 份，全套測試 1,075 項通過。11 份 C 入口在 ARM64 和 QEMU x64 各以兩組引數執行，結果一致。

## 保留父模組的具名匯入和結構更新

**2026-12-21 已解決兩個基底與七個目標的相依問題**　原先把同一行的 `base` 拆成另一個匯入，兩個短檔的原始分只有 41.25% 和 41.57%。[目錄解析](src/record-directory.ts)現在依照有效的 `mod` 宣告、群組 `use`、可見性、回傳型別和 `..模組::子模組::函式()` 找出要匯出的成員。會先試譯沒有額外模組相依的建構函式，並檢查加入所有新匯出後的父模組分數。若遇到既有的 `index.rs`、不完整的成員或過短的父模組，就保留原有的直接路徑。

[上游](compiler/rustc_target/src/spec/base/hurd_gnu.rs)的欄位先求值，再呼叫基底函式。JS 的物件展開若把基底放在最後，會蓋掉前面的 `env`。因此[產物](output/rustc_target/src/spec/base/hurd_gnu.ts)以兩個引數保留求值及覆寫順序。

```rust
use crate::spec::{Env, TargetOptions, base};

pub(crate) fn opts() -> TargetOptions {
    TargetOptions { env: Env::Gnu, ..base::hurd::opts() }
}
```

```ts
import { Env, TargetOptions, base } from "..";

export const opts = (): TargetOptions => TargetOptions({
    env: Env.Gnu,
}, base.hurd.opts());
```

[父模組片段](output/rustc_target/src/spec/index.ts)保留 `class TargetOptions` 和靜態方法，同名的匯出值用於直接建構。需用到靜態方法的檔案以 `TargetOptionsClass as TargetOptions` 取得 class。遇到 `let mut base = base::linux::opts()` 則在匯入處將模組命名為 `base$`，避開 JS 的暫時性死區。這次有 339 份既有檔案的原始分提高，40 份下降，既有通過檔案全部保留。父模組片段原始分 63.01%，[Apple 片段](output/rustc_target/src/spec/base/apple/mod.base.ts) 63.41%，都沒有計入整檔。

| 已驗證的範圍 | 原始相似度 | Native AOT causes |
| --- | ---: | ---: |
| `base/hurd_gnu.rs` | 61.29% | 0 |
| `base/linux_uclibc.rs` | 62.50% | 0 |
| i686、x86_64 的 Hurd GNU 目標 | 72.18% 至 73.89% | 0 |
| Armv5TE、兩個 Armv7、MIPS、MIPSel 的 Linux uClibc 目標 | 67.79% 至 71.01% | 0 |

直接以 `Object.assign` 在函式上掛靜態方法時，合併執行有 330 個 causes。把完整模組物件直接放進父模組時，合併執行雖為零，單獨編譯 `hurd.ts` 及 `linux.ts` 卻各有 59 個。若改用具名函式配合巢狀物件，兩個入口清零，合併執行又有 10 個。最後只具名匯入已核對的函式，用靜態方法保留各模組的呼叫位置。父模組、兩個基底及 343 個目標的合併入口都達到 0 causes。[獨立模組測試](tests/records-directory.test.ts)另驗證改名、錯誤相依、同名變數和目錄衝突。

ARM64、x64 各有 458／2,277 份整檔通過，原始分、審核結果與 causes 一致。其餘 1,795 份尚未支援，20 份低於門檻，4 份由 cfg 停用。嚴格型別檢查通過 1,047 份，全套測試 1,077 項通過。343 份目標設定的 ARM64 JIT、Native AOT 和 QEMU x64 輸出一致，原有 336 份的輸出與上一版逐位元組相同。

## 從宣告巨集還原同層模組名稱表

**2026-12-21 目標設定 346／346 份整檔通過**　[巨集解析](src/record-dispatch.ts)會保留呼叫當下的 `macro_rules!` 定義。展開後，同時核對字串與識別字的配對、子模組宣告、`match` 中實際呼叫的函式和原作用域的模組路徑。重複的名稱、錯誤對應、不可見或缺失的宣告不會建立對照。規則不依平台名或檔名推斷，也不將底線機械地替換成連字號。

```rust
let mut base = super::i686_unknown_linux_musl::target();
base.rustc_abi = None;
```

```ts
import * as $super from ".";
import { Target } from "..";

// 函式內
let base = $super["i686-unknown-linux-musl"].target();
base.options.rustc_abi = null;
```

[模組名稱表](output/rustc_target/src/spec/targets/index.ts)只匯出被其他同層檔案直接呼叫的 10 個模組。每列使用上游的字串鍵和實際模組路徑，例如 `export * as "i686-unknown-linux-musl" from "./i686_unknown_linux_musl";`。依上游呼叫中的這 10 列計算，原始分 72.57%、0 causes。這是 [spec/mod.rs](compiler/rustc_target/src/spec/mod.rs) 的一份投影，整個父模組和巨集的完整載入函式仍待翻譯。試過在此處重新匯出全部 346 個模組，形成包含呼叫端自身的循環。整批程式可執行，但直接將該表當作 AOT 入口有 120 個 causes，因此未採用。

[呼叫端](src/record-modules.ts)仍保留完整的具名綁定、型別和方法。只有經 `Bun.Transpiler` 比對後 JS 完全相同，才會改由 Bun 自行消除僅用於型別的匯入。若 `Option<T>` 的無資料變體 `None` 是唯一的相容層依賴，可以用執行期相同的 `null` 表示。這個選擇由型別及作用域決定，會保留 `Some(...)` 呼叫、同名的使用者宣告及註解，所有實際產出的匯入照常計分。

| 新增整檔 | 原始分 | AOT causes | 執行驗證 |
| --- | ---: | ---: | --- |
| [i586 GNU](output/rustc_target/src/spec/targets/i586_unknown_linux_gnu.ts) | 60.12% | 0 | CPU、ABI、LLVM 目標及中繼資料 |
| [i586 musl](output/rustc_target/src/spec/targets/i586_unknown_linux_musl.ts) | 60.95% | 0 | 靜態 CRT 預設值、CPU、ABI 及父目標獨立性 |
| [AArch64 QTEE](output/rustc_target/src/spec/targets/aarch64_unknown_qtee.ts) | 61.36% | 0 | 繼承欄位、入口名稱及上游連結腳本的 1,741 個位元組 |

其餘 14 份使用同層模組的既有檔案原始分全部提高，通過檔案沒有減少。[目標測試](tests/target-factories.test.ts)現在只要缺少任一上游目標的輸出就會失敗。[模組測試](tests/records-dispatch.test.ts)也以另一個巨集、不同方法名稱和含 emoji 的字串鍵測試這條規則。這些結果驗證建構目標設定的 TS 程式。尚未驗證在所有這些 CPU 和作業系統上產生或執行機器碼。

ARM64 和 x64 各有 461／2,277 份整檔通過，原始分、審核結果與 causes 一致。其餘 1,795 份尚未支援，17 份低於門檻，4 份由 cfg 停用。嚴格型別檢查通過 1,055 份，全套測試 1,080 項通過。346 個目標設定的 ARM64 JIT、Native AOT 和 QEMU x64 執行結果一致，另有 11 組跨架構執行測試通過。

## 父模組的成對列舉巨集

**已解決資料辨識與展開驗證**　[重複語法](src/record-repetitions.ts)和[分類表](src/record-catalog.ts)以實際的巨集作用域、擷取變數、重複次數、展開後的列舉及索引中的宣告互相核對。保留主分類、附加分類、別名、檢查函式的順序與保留名稱的錯誤訊息。分類使用的 symbol 必須已解析成對應字串。一個沒有實體項目的分類表仍具有解析函式和空集合。

[實際來源測試](tests/records-repetitions.test.ts)從 19 組巨集讀出 83 個分類、1,243 筆項目及 74 組錯誤。測試另外更換巨集、型別、方法和擷取名稱，並確認改成刪除項目、反轉條件、重複別名等情形會遭拒。有限數值字尾可用 TS 樣板字面型別表示，例如 `reg16`、`reg32`、`reg64` 仍只容許這三種拼法。7 項測試通過，嚴格型別檢查通過 1,058 份。

這一步尚未接入整檔輸出。前一階段 461 份整檔的實際產物、片段與測試入口共 656 個，重新執行 Native AOT 稽核全為 0 causes。

### 多個架構共用列舉和方法

**已接入整樹翻譯**　[分類表的翻譯規則](src/record-catalog-module.ts)會驗證兩次巨集呼叫和緊接著的固有實作。[外層列舉](src/record-delegates.ts)逐臂確認型別、參數順序和結果包裝。無資料的錯誤變體保留各自的行為。只有當實際展開證明承載資料的列舉沒有任何變體時，才允許省略該分支。對 `match (self, arch)` 的第二欄，這批只在每一臂都寫 `_` 時省略檢查。

最初把各架構的實作寫成不同的衍生類別。六份整檔分別編譯皆為 0 causes，同時執行 Wasm 和 M68k 卻出現 94 個。共用建構子接收不同類別，Bun 無法確認接收端及其方法。直接複製方法到物件也會改變物件形狀。改為在建立每個類別時綁定固定結果或相應的型別表，保留 `supported_types(arch)` 等呼叫。把寫入名稱的方法共用為 `write_name`，由 `satisfies` 核對各呼叫端簽名。兩種 `parse` 的成功值分別透過同一個 `Result` 介面的物件和類別建立，避免混淆資料形狀。

原生 `Map` 和 `Set` 負責儲存。分類和暫存器的每個值只建立一次，名稱、別名和反向索引取得同一實例。測試直接解構 `Map` 的鍵值對時，Bun 對物件來源失去判斷，改用 `keys()` 與 `get()` 逐項核對。類別錯誤回傳整份有效名稱，暫存器錯誤保留上游針對保留名稱和未知名稱寫的不同訊息。

| 來源 | 原始相似度 | Native AOT causes |
| --- | ---: | ---: |
| [CSKY](output/rustc_target/src/asm/csky.ts) | 63.04% | 0 |
| [M68k](output/rustc_target/src/asm/m68k.ts) | 62.14% | 0 |
| [SPIR-V](output/rustc_target/src/asm/spirv.ts) | 61.23% | 0 |
| [MSP430](output/rustc_target/src/asm/msp430.ts) | 61.01% | 0 |
| [WebAssembly](output/rustc_target/src/asm/wasm.ts) | 60.92% | 0 |
| [NVPTX](output/rustc_target/src/asm/nvptx.ts) | 60.30% | 0 |
| [父模組片段](output/rustc_target/src/asm/index.ts) | 60.10% | 0 |

[行為測試](tests/records-catalog.test.ts)核對 11 個類別、77 個暫存器、16 組錯誤以及寫入失敗的回傳值。六個架構在同一個程式裡執行時，ARM64 JIT 與 Native AOT 輸出一致，0 causes。包含這組測試在內的 12 組程式也在 QEMU x64 的 Bun 上得到相同輸出。

**待解決**　父模組只輸出 [已驗證的相依項目](src/record-catalog-projection.ts)。依架構解析符號、帶條件的欄位、暫存器重疊回呼和可分配暫存器的完整計算仍需後續支援。宣告不同、參數調換、方法未翻譯或主體不完整的模組都不計入整檔。

**整樹驗證**　首次 ARM64 測試有 54 次寫出暫存執行檔時遇到 `ENOSPC`。只需要報告的[稽核](tests/native-audit.ts)現在逐次釋放執行檔。完整重跑後，ARM64 與 x64 目標設定各有 467／2,277 份通過，其中 466 份原始分達標，1 份沿用人工核准。兩邊的通過檔名、相似度及 0 causes 一致。其餘 1,789 份尚未支援，17 份低於門檻，4 份由 cfg 停用。沒有新增低分檔案。嚴格型別檢查通過 1,071 份，全套測試 1,091 項通過。

### 函式內的巨集與有順序的回呼

**已解決展開和順序驗證**　[回呼分析](src/record-callbacks.ts)讀取方法裡的 `macro_rules!`，對每一次呼叫選擇符合的規則，從實際展開結果讀取每個 `Self::X` 分支。會保留 `|` 合併分支、萬用字元、未匹配值的綁定、重複呼叫和先後順序。例如 BPF 的 `w3` 先回報自己再回報 `r3`，S390x 的 `f2` 先回報 `v2` 再回報自己。Hexagon 連續套用兩次同一個巨集。

[逐項比對](tests/records-repetitions.test.ts)涵蓋 10 個架構、11 次呼叫、941 個輸入與 2,081 次回呼。只有不同資料列互相獨立、所有引用都在該列內、沒列出的值各自只回呼自己一次時，才使用同一組位置表示重複的動作。改名、中文識別字、缺少分支、跨列引用和額外副作用也有正反例。此步只驗證展開與分組，尚未增加整檔數。

### 重疊暫存器與格式化寫入

**已解決**　[輸出規則](src/record-catalog-module.ts)沿用 Rust 的具名類別和資料列鍵，重複引用同一個類別時使用同一個常數。兩欄的區域巨集保留具名函式和鍵值呼叫，三欄以上保留有順序的引數。翻譯器從展開後的分支推導每列要回呼哪些值，再由產生的程式在初始化時查找各個實體。用 `Array.from` 的映射函式直接查表會讓部分 AOT 呼叫無法解析。先複製鍵值清單再逐項加入，單檔和多架構合測都能確認呼叫來源。

如果每個子模組各自實作 `emit`，單檔測試可以通過，合併九個架構時出現 43 個 causes。共用寫入方法後改用 `write!` 的原始字串前綴，依序傳遞寫入結果，第一段失敗就停止。空的型別切片維持空陣列，功能名稱從符號表讀取。例如 `hvx_length64b` 對應 `hvx-length64b`。

| 架構 | 原始相似度 | Native AOT causes |
| --- | ---: | ---: |
| [BPF](output/rustc_target/src/asm/bpf.ts) | 60.12% | 0 |
| [Hexagon](output/rustc_target/src/asm/hexagon.ts) | 66.36% | 0 |
| [S390x](output/rustc_target/src/asm/s390x.ts) | 68.35% | 0 |
| [CSKY](output/rustc_target/src/asm/csky.ts) | 76.28% | 0 |
| [M68k](output/rustc_target/src/asm/m68k.ts) | 66.19% | 0 |
| [MSP430](output/rustc_target/src/asm/msp430.ts) | 67.15% | 0 |
| [NVPTX](output/rustc_target/src/asm/nvptx.ts) | 60.92% | 0 |
| [WebAssembly](output/rustc_target/src/asm/wasm.ts) | 62.08% | 0 |
| [SPIR-V](output/rustc_target/src/asm/spirv.ts) | 62.17% | 0 |
| [父模組片段](output/rustc_target/src/asm/index.ts) | 61.22% | 0 |

[逐筆驗證](tests/records-catalog.test.ts)覆蓋 24 個類別、270 個暫存器、28 組錯誤，逐一比對來源展開、具體值和外層列舉的回呼結果。S390x 的 `f5` 先回報 `v5` 再回報 `f5`，Hexagon 的 `r1:0` 會回報自己、`r1`、`r0`。組合測試在 ARM64 JIT、Native AOT 與 QEMU x64 的輸出相同，TS 版 rustc 入口維持 0 causes。

**待解決**　依架構和開關選擇型別、含篩選函式的資料列及格式修飾字仍有未處理的寫法。九份子模組通過，父模組仍只計片段。

**整樹驗證**　ARM64 和 x64 目標設定各通過 470／2,277 份，完整檔名、分數與 causes 逐筆相同，469 份達原始門檻。其餘 1,786 份缺少語法或依賴，17 份未達 60%，4 份由 `cfg` 停用。原生 Bun 執行 1,094 項測試、42,421 個斷言，全數通過。嚴格型別檢查通過 1,075 個檔案。

### 同一個類別的架構和功能條件

**已解決**　[分支驗證](src/record-catalog-choices.ts)依實際參數解析 `match self`、`match (self, arch)`、單元變體選項、布林條件和架構比較。每個類別必須有完整結果，包含來源明寫的 `unreachable!`。未宣告的架構、漏掉的分支、重複條件與額外敘述會停止該檔翻譯。字元切片按 Unicode 純量解碼，測試包含中文、emoji 和 Rust 字元跳脫。

普通陣列與有條件的物件放在同一張表時，Native AOT 留下 1 個 `exposed-object`。將預設結果和額外分支分開傳入，再於初始化時為各類別建立索引，查詢只需選擇已建立的切片。數字列舉和布林開關使用不同型別的鍵，避免把數值 1 當成 `true`。

[MIPS](output/rustc_target/src/asm/mips.ts) 的原始相似度為 67.80%，[LoongArch](output/rustc_target/src/asm/loongarch.ts) 為 67.70%，[父模組片段](output/rustc_target/src/asm/index.ts) 為 60.55%。原有九份子模組的最低原始分從 60.12% 提高至 60.49%。[交叉測試](tests/records-catalog-aot.ts)讀取 32 位和 64 位架構時取得 5 和 7 種一般暫存器型別。LoongArch 的 `vreg`、`xreg` 在關閉實驗功能時是空切片，啟用後依序得到 10、16 種，功能名稱為 `lsx` 和 `lasx`。錯誤架構會保留上游的失敗訊息。

**待解決**　帶有 `%` 篩選函式的項目需要再驗證特徵集合、目標設定和 `is_clobber` 參數，不能直接列入可分配暫存器。

**整樹驗證**　ARM64 和 x64 目標設定各通過 472／2,277 份，471 份達原始門檻，檔名、分數與 causes 逐一相同。1,784 份缺語法或依賴、17 份未達門檻、4 份由 `cfg` 停用。11 個子模組合測為 0 causes，12 組 ARM64 與 QEMU x64 測試的輸出一致。逐筆核對 31 個類別、480 個暫存器和 42 組診斷。原生 Bun 測試 1,096 項通過，43,878 個斷言，嚴格型別檢查涵蓋 1,078 個檔案。

### 單一字元的符號查找

**已解決**　[模組索引](src/modules.ts)原先只驗證英數字常數的建構過程。現在也從[字元建構函式](src/symbol-imports.ts)讀出它呼叫的查表函式，核對符號型別、英數範圍、字母表與 `encode_utf8` 後的 `intern`。只有完整符合來源規則時才可在翻譯時求出一個字元的符號。

[測試](tests/records-repetitions.test.ts)確認大寫、小寫、數字、漢字、`🦀` 與 U+10FFFF 都可解析。空字串、孤立代理碼和多個 Unicode 純量組成的 `👩‍💻` 不能當成單一 Rust `char`，字串仍保留完整內容。[變更來源的測試](tests/quote.test.ts)確認重新命名仍有效，改變編碼、緩衝區長度或儲存方法則不套用原規則。這一步建立符號解析能力，未增加整檔數。

### 在呼叫時驗證暫存器的特徵條件

**已解決**　`def_regs!` 的每一列可以用 `%` 指定一個或多個檢查函式。[翻譯器](src/record-catalog-filters.ts)核對定義、特徵符號、引數順序、否定和短路條件，保留原本的函式名稱與錯誤訊息。載入模組時把名稱解析成函式，呼叫 `validate` 或 `fill_reg_map` 時依序檢查，遇到第一個錯誤就返回。這樣同一個暫存器可以在不同的特徵集合下重複使用。

[RISC-V](output/rustc_target/src/asm/riscv.ts) 有 16 列使用 `sym::character('e')`。開啟 `e` 時，指定 `x16` 作為 clobber 仍合法，分配一般暫存器時就要排除它。[Xtensa](output/rustc_target/src/asm/xtensa.ts) 有 44 列含條件，其中 `kw::Loop` 的符號文字是小寫 `loop`。[測試](tests/records-catalog.test.ts)遍歷 64 種特徵組合，核對可分配清單和逐筆驗證，另檢查修改條件、引數、符號或回傳式時會拒絕錯誤的轉換。

**未採用的寫法**　將每個分支寫成獨立的函式再放進陣列，組合呼叫端出現 88 個 AOT causes。逐列重建函式對應時，Xtensa 原始相似度只有 53.10%，父模組片段為 59.49%。最後由同一個有型別的函式產生檢查器，只有無副作用的固定回傳值可以共用，並以 `Object.freeze` 防止後續呼叫受影響。RISC-V 為 72.66%，Xtensa 為 66.79%，父模組的已翻譯片段為 60.02%。父模組仍列為未完成。需要檢查其他架構欄位、額外方法或不同輸出格式的分支仍未支援。

**整樹驗證**　首次與整套測試並行執行時，6 個 ARM64 目標檔案因磁碟空間不足建置失敗。分開重新執行後，ARM64 與 x64 設定各通過 474／2,277 份，檔名、分數和零 causes 逐份一致。473 份達到原始門檻，另有 1 份先前核准的對照分。1,782 份缺少語法或依賴、17 份未達門檻、4 份由 `cfg` 停用。13 個子模組合測為零 causes，涵蓋 38 個類別、627 個暫存器和 50 組診斷。新增不可變回傳值及反例後，26 項相關測試的 14,503 個斷言通過，嚴格型別檢查通過 1,081 份，12 組 ARM64 與 QEMU x64 呼叫端輸出一致。

### 具名列舉的方法、解構與匯入

**2026-12-21 部分解決**　新一輪以首個診斷分類，101 份檔案回報需要同模組的 `struct`，其中 45 份實際在替本地列舉實作方法，35 份涉及泛型 `impl`。這個統計只說明第一個錯誤，後面還可能有未翻譯的相依項目。

[具名變體的方法](src/enum-methods.ts)依宣告次序決定標籤，核對 `match self` 每一個分支的綁定與型別，保留 `&&`、`||`、否定、括號與 `matches!` 的語意。`Some(false)` 仍是有值，所以 `is_some()` 對照 `!== None`。多個分支共用一條回傳式時，欄位的列舉順序可以不同，綁定和實際來源必須一致。若最後一組沒有綁定，檢查全部變體都已覆蓋後，可在該組離開 `switch`，接著執行最後的回傳。

**取捨**　每個變體各放一個靜態建構式的初稿約 55%。改用原有的數字標籤搭配帶方法的類別後，單看類別仍不足以驗證 AOT。把不同變體放進同一個迴圈時，讀取 `as_needed` 出現一個 `unknown-object`。沿用既有的互斥欄位型別後降至零，不必複製物件或修改原型。實際生成的 [native_lib_kind.ts](output/rustc_structures/src/native_lib_kind.ts) 含衍生巨集匯入，原始相似度 60.10%。呼叫保留 `model.has_modifiers()`。跨模組只有型別用途時，`use … as Model` 可直接對應 `import type { ForecastModelValue as Model }`，測試中的結構由 55.98% 升到 60.14%。沒有從分數中扣掉匯入。

[測試](tests/records-enum.test.ts)檢查 39 組可能的輸入、註解和宣告順序，也測試重新命名、改變方法參數及不完整的分支。跨模組方法來自實際的固有實作，匯入時要核對可見性和引數個數。仍缺任意回傳型別、帶有額外參數的方法、巢狀樣式及未相鄰的實作。單純轉送值的短函式另有 57.34% 的實驗，未納入整樹成果。

**整樹驗證**　ARM64 和 x64 設定各通過 475／2,277 份，檔名、分數與零 causes 逐筆一致。474 份達原始門檻。1,781 份缺語法或依賴，17 份低於門檻，4 份由 `cfg` 停用。原生模組與列舉測試 596 項通過。加上呼叫位置和錯誤方法的測試後，PRoot 執行列舉測試 4 項共 81 個斷言通過。嚴格型別檢查涵蓋 1,085 份，整合後的 TS rustc 為零 causes，13 組呼叫端的 ARM64 與 QEMU x64 輸出相同。

### 泛型實作的初步比較

**待處理**　這一組僅量測語法草稿，尚未完成型別與 AOT 驗證，沒有加入正式翻譯。沒有變動原始分算法或增加對照分核准。

- [ReversedGraph](compiler/rustc_data_structures/src/graph/reversed.rs) 的 `successors` 需要內層型別支援 `Predecessors`，反向也一樣。直接限制整個類別會要求兩個方向都可用，縮小原本能建構的範圍。在每個方法上限制 `this` 的幾種草稿約 38%～47%。以獨立的泛型函式表示實作約 52%，其最簡化的結構比較約 55%，仍須解決方法綁定。
- [UnionFind](compiler/rustc_data_structures/src/union_find.rs) 的同名 `interface` 與 `class` 草稿約 63.5%，但它用到的 `Idx`、`IndexVec` 和 `IndexSlice` 片段分別只有約 39%、46%、24%。這些都是編譯器程式碼。還需要讓索引檢查、帶型別的索引建構及連續切片的表示符合 Rust 行為，不能略過這些片段，或把它們改列為標準庫。

### UTF-8 字串處理與獨立單元測試

**已解決**　[字串函式](src/scalar-text.ts)保留上游的條件式、迴圈、區域變數和函式呼叫。Rust 的 `String` 在這組函式中用 JS 字串表示。`find` 回傳相對於切片起點的位元組位置，`insert` 只接受有效 UTF-8 邊界和一個 Unicode 純量。ASCII 使用直接索引，非 ASCII 走與切片共用的游標。以單一字元判斷函式接收進位和預期真假值，避免把不同閉包傳給同一處 Native AOT 呼叫時出現 `many-functions`。

`format!` 的數字捕捉先驗證參數與精度。固定小數位使用 Bun 的 `toFixed`，精確落在中點時依 Rust 的規則取偶數，保留負零。絕對值達 `1e21` 時改用 `BigInt` 取完整整數部分。整數只接受 JS 可精確表示的安全範圍。

**已解決**　直接使用 `bun:test` 的試作在獨立 AOT 入口出現 1 個 `exposed-variable`，獨立執行時也缺少測試執行環境。[測試模組](src/test-module.ts)現在用 `import.meta.main` 保護入口。依照單元測試的 `cfg` 解析具名、別名和萬用匯入，只為確實被子模組引用的私有函式加上匯出。比對兩種配置下的實作與 TS 匯出簽名，避免測到另一個版本的函式。

[千分位模組](output/rustc_data_structures/src/thousands/mod.ts)保留原來跳過負號、尋找第一個非數字和從右往左插入底線的步驟。[上游測試](output/rustc_data_structures/src/thousands/tests.ts)保留四個函式與 35 個斷言。[回歸測試](tests/records-format.test.ts)會改錯暫存副本中的期望值，確認直接執行失敗，單純匯入成功，另測中英文混排、組合字元和 emoji 的邊界。

**待解決**　目前僅涵蓋單一數字捕捉與部分字串操作。測試入口支援無參數的斷言函式，遇到忽略、預期 panic、未驗證的型別或其他測試流程時保留診斷。

**整樹驗證**　兩份原始相似度為 60.89% 和 80.32%，都沒有 AOT causes。ARM64 和 x64 目標設定的 477／2,277 份完整檔名、分數及 causes 相同，前一批 475 份的分數全部維持。1,779 份缺少語法或依賴，17 份低於門檻，4 份由 `cfg` 停用。原生 Bun 執行 1,110 項測試、54,527 個斷言全過。嚴格型別檢查通過 1,091 份檔案。14 組執行測試在 ARM64 和 QEMU x64 輸出一致。

### 列舉轉換、格式與暫存器序號

**已解決**　[SPARC](compiler/rustc_target/src/asm/sparc.rs) 的 `dreg_number` 和 `qreg_number` 依 Rust 列舉的宣告順序求相對位置。翻譯器會核對起訖變體、判斷式和倍率，並將額外方法保留在對應的暫存器上。名稱不同或有別名時仍使用同一序號。重複呼叫的回呼則逐次驗證，保留重疊順序。測試同時檢查 SPARC、SPARC64 是否啟用 `v9` 時的結果。

[父模組](output/rustc_target/src/asm/index.ts) 的 `InlineAsmArch.from_arch` 依來源列舉對應到 28 種目標值，也保留其他架構回傳 `None` 的分支。數字 `enum` 搭配 `namespace` 讓 AOT 回報 28 個 `computed-name`，改由同名值和型別共用依來源排序的數字標籤，保留呼叫形式。`InlineAsmType.fmt` 按原順序輸出 28 種型別，包含上游 `SveVecF16` 對應的 `svfloat26_t` 字串。測試驗證了逐段寫入、64 位元整數與提早回傳錯誤。

**AOT**　測試走訪 `Map` 的鍵值對時曾有 123 個 causes，其中包含 `changed-shape`。依需要使用 `values()` 或 `keys()`，並讓實例在建立時即具備額外方法，保留原來的呼叫後降至 0。14 個架構的組合測試涵蓋 43 個類別、733 個暫存器與 56 組錯誤。12 項測試的 15,625 個斷言全過，14 組執行測試在 ARM64 和 QEMU x64 輸出相同。

**整樹驗證**　SPARC 整檔原始相似度 60.06%，父模組的相依片段 60.10%。ARM64 和 x64 目標設定各通過 478／2,277 份整檔，前 477 份的分數不變，通過檔名、分數和 0 causes 均一致。兩種設定都還有 1,778 份語法或依賴不完整，17 份低於門檻，4 份由 `cfg` 停用。

**待解決**　還有暫存器拼字巨集、依 ABI 與目標欄位選擇的條件、分支式修飾字和大小推算等共用能力。架構資料表通過並不代表 TS 版 rustc 已能產出該平台的機器碼。

### 帶修飾字的巨集和固定大小的向量

**已解決**　[AVR](compiler/rustc_target/src/asm/avr.rs) 使用區域巨集選出暫存器對的高位、低位或預設名稱。[名稱規則](src/record-names.ts)先用原始規則展開呼叫，逐項核對列舉變體、`Some(char)`、萬用分支及 `self.name()`。產生的函式保留 `emit_pairs(this, modifier)`，在模組初始化時建立一次名稱表。最初把表提到暫存器宣告之前，只有 43.64%。保留原順序並把三欄回呼寫成 `pair: [hi, lo]` 後，AVR 達 61.97%，同一規則使 Hexagon 從 66.50% 升到 70.30%，LoongArch 從 67.70% 升到 70.62%。

[跨列舉方法](src/enum-paired.ts)檢查 `matches!`、`match self` 各分支綁定和回傳變體。大小使用 `bigint`，乘積超出 `u64` 時拋出錯誤。沒有固定長度的向量回傳 `None`，與零長度分開。修飾字測試包含 14 對特殊名稱、一般暫存器、別名、Unicode 純量、未知變體、重複分支和寫入失敗。

**AOT 與相似度**　動態索引曾有 `checked-element`，同時引入多個架構又有 `many-functions`。改用陣列解構，讓共用的 `write_name` 在需要時呼叫具體實作。暫存器與類別各用一個回傳型別確定的轉換函式，保留回呼順序。複製一套方法簽名會使父模組低於門檻，改由 `Pick` 和 `typeof` 取得相同型別，父模組片段 60.10%。15 個架構合併執行、父模組與 TS rustc 入口都為 0 causes。

**整樹驗證**　兩種目標設定各通過 479／2,277 份。前一批的 478 份中 2 份提高，476 份維持原始分數。尚有 1,777 份語法或依賴不完整，17 份未達門檻，4 份由 `cfg` 停用。嚴格型別檢查通過 1,098 份檔案，暫存器及重複巨集的 27 項測試共 17,699 個斷言通過，14 組執行測試在 ARM64 和 QEMU x64 輸出相同。

**待解決**　跨目標欄位判斷、可失敗的條件呼叫、跨多種寫入方式的 AOT，以及需要大小和修飾字建議的架構仍需驗證。

### 目標欄位、可失敗的呼叫和名稱選擇

**已解決**　[ARM](compiler/rustc_target/src/asm/arm.rs) 和 [PowerPC](compiler/rustc_target/src/asm/powerpc.rs) 的驗證函式會讀取目標欄位、呼叫其他函式，或依列舉分支決定結果。[條件翻譯](src/record-catalog-filters.ts)核對函式簽名、實際傳入順序和解參照後的欄位，以 `?` 保留第一個錯誤。`Some(RustcAbi::PowerPcSpe)` 會先核對原始型別、等值比較和無資料的列舉變體。`pub(crate)` 的輔助函式保留具名匯出。

[拼字規則](src/record-names.ts)從展開的巨集取得 PowerPC 全部 169 個名稱。ARM 由列舉位置計算數字，檢查 `u32` 邊界，保留字元比較、寫入順序與錯誤。測試切換 Thumb、Thumb-2、Darwin、Windows、重定位模式和 clobber，並對照 12 組 PowerPC 架構、AIX 和 ABI 設定。

**AOT 與相似度**　把不同實作都放進同一個函式陣列，17 個架構一起執行時有 8 個 causes。改由直接呼叫分派帶條件與可失敗的函式，依展開結果區分拼字表、序號和修飾字回呼。固定回傳值與切片查表使用[相容層](src/compat.ts)的通用函式，父模組具名重新匯出。所有判斷、參數與資料仍依來源生成。ARM 整檔 60.34%，PowerPC 66.91%，父模組片段 60.58%。17 份組合執行和 TS 版 rustc 入口都是 0 causes。

**待解決**　大小比對、修飾字建議與可選的列舉索引還需要額外的通用規則。組合測試涵蓋暫存器資料表，不代表後端已能為這些架構產生機器碼。

**整樹驗證**　ARM64 和 x64 目標設定各通過 481／2,277 份，兩者的通過檔名、原始分數及 0 causes 一致，前一批 479 份的分數不變。其餘 1,775 份有語法或依賴問題，17 份未達相似度門檻，4 份由 `cfg` 停用。嚴格型別檢查通過 1,100 份檔案。32 項暫存器與巨集測試共 27,717 個斷言通過，涵蓋 67 個類別、1,037 個暫存器及 67 組錯誤。14 組執行測試在 ARM64 與 QEMU x64 的輸出相同。

### 巢狀比對、元組轉換和格式字串

**已解決**　[分支翻譯](src/record-optional-match.ts)會檢查巢狀 `match`、大小、守衛條件及綁定的變數。只有核對 `impl From` 的元組型別、欄位對應和實作後，才會把 `.into()` 接到同一套 `from`。`u64` 保留為 `bigint`，大小為零與沒有固定大小分開。產生分支判斷時，只有驗證過的無號值才可用範圍外的 `-1n` 區分 `None`，對外仍回傳原來的 `Option`。

[序號和缺號](src/record-ordinal.ts)與[名稱範圍](src/record-name-ranges.ts)依來源產生，檢查列舉順序及陣列長度。[修飾字測試](tests/records-modifiers.test.ts)涵蓋 AArch64 的缺號、保留暫存器、Arm64EC、x86 不同寬度的名稱、類別建議和寫入錯誤。`write!` 在前綴、內容或後綴失敗時立即回傳，不會繼續寫入。

**AOT 與相似度**　AArch64 初次試譯 59.65%，合併執行有 48 個 causes。x86 初次試譯 59.45%，有 9 個 causes。將共用的 `|` 分支保留成一組索引，保留 `None` 和原本的格式字串，再讓回傳同組列舉的方法使用獨立的產生函式，避免 AOT 混淆物件形狀。兩份整檔原始分達 61.34% 和 60.39%。父模組片段 60.26%，19 個架構合併執行、抽驗的個別入口和 TS 版 rustc 都是 0 causes。

**驗證範圍**　嚴格型別檢查通過 1,105 份檔案。42 項暫存器與巨集測試共 51,169 個斷言通過，涵蓋 83 個類別、1,243 個暫存器及 74 組錯誤。14 組執行測試在 ARM64 與 QEMU x64 的輸出相同。`asm/mod.rs` 只翻譯所需片段，另有手寫暫存器邏輯的 `amdgpu.rs` 尚未完成。此處驗證的是暫存器資料與方法，尚未驗證各後端的機器碼生成。

**整樹驗證**　ARM64 和 x64 兩種目標設定各通過 483／2,277 份，通過的檔名和分數逐一相同，0 建置失敗、0 causes。上批通過的 481 份中，17 份原始分提高，464 份不變。其餘 1,773 份仍有語法或依賴問題，17 份未達相似度門檻，4 份因 `cfg` 停用。

### 泛型 trait 實作和借用參數的方法

**已解決**　[泛型方法翻譯](src/receiver-module.ts)保留單元結構對應的類別、靜態建構函式、預設方法、多個型別參數和具名匯入。`where` 的限制依原始模組對應，trait 和實作的型別參數可以不同名。借用的物件保留在呼叫端，`&mut` 修改後仍由呼叫者看見。`Deref` 先驗證標準庫 trait、目標型別和欄位鏈，並核對由巨集定義的索引型別。只有共享借用時不能呼叫需要 `&mut self` 的方法。

**相似度**　省略生命週期參數的 AVR 試譯只有 57.04%。沿用專案的 `$a` 形式，將原始型別參數帶回宣告和呼叫後，[AVR](output/rustc_target/src/callconv/avr.ts) 61.20%、[M68K](output/rustc_target/src/callconv/m68k.ts) 64.88%、[MSP430](output/rustc_target/src/callconv/msp430.ts) 64.31%。共同相依的三份投影獨立計入各自使用的匯入，`callconv` 為 60.20%，`rustc_abi::layout::ty` 為 61.69%，`rustc_abi` 為 60.59%。只有方法簽名時，以對應的 Rust 宣告計分。預設方法有本體，兩邊都納入完整內容。

**AOT**　逐檔編譯都為 0 causes，最初在一個程式一起呼叫時，兩個大小比較出現 `lost-track`。在從接收者讀出的 64 位元值外保留 `BigInt` 轉換後，合併執行回到 0 causes。計算仍在短路條件裡，沒有提前讀取大小。

**驗證範圍**　[測試](tests/records-receivers.test.ts)記錄 224 組輸入在三種呼叫慣例下的讀取與寫入順序，包括略過參數、是否有固定大小、強制間接傳遞、32 位元邊界、可變參數與超過 JS 安全整數的大小。獨立氣象站模組的整檔分數為 67.19%，相依片段為 60.90%。目前執行的是這三個模組如何選擇參數和回傳值的傳遞方式。用來觀測方法呼叫的測試物件不算成上游實作。`ArgAbi`、`TyAndLayout` 等參數的型別宣告及父模組片段也不列入整檔數。

**整樹驗證**　ARM64 與 x64 目標設定各通過 486／2,277 份，通過清單及原始分數相同，0 建置失敗且 0 causes。先前的 483 份原始分維持不變。其餘 1,770 份語法或依賴未完成，17 份低於門檻，4 份由 `cfg` 停用。嚴格型別檢查涵蓋 1,118 份檔案，5 項接收者測試共 538 個斷言通過。15 組執行測試在 ARM64 和 QEMU x64 的輸出相同。

### 純量結構、對齊與可失敗的整數換算

**已解決**　[純量方法](src/receiver-scalar.ts)從單一私有整數欄位、`Copy` 和實際方法簽章辨認不可變值。保留關聯常數、`Self` 建構、區域同名綁定、巢狀溢位處理、位元遮罩與方法呼叫。[平台介面](src/receiver-provider.ts)核對泛型限制、共享借用和實際可用欄位、方法。`Size.checked_add` 和 `checked_mul` 先取得配置，算術溢位時直接回傳 `None`，成功時才向呼叫者查詢物件大小的排他上限。這個上限由目標設定提供。

**相似度**　[大小與對齊](output/rustc_abi/src/lib.receivers.ts)第一版只有 54.88%。共用既有 `Result` 建構式後到 59.28%。加上 `align_to`、`is_aligned` 後 60.07%，改靜態 getter 後剩 59.43%。加入泛型方法、驗證來源及 `NonZero` 的匯入，最後為 60.28%。[目標設定使用的結構投影](output/rustc_abi/src/lib.records.Target.ts)為 60.82%。兩份均屬 `rustc_abi/src/lib.rs` 的一部分，未增加整檔數。

**AOT**　用靜態 getter 保留 `Size.ZERO`、`Align.MAX` 的讀法與值複製，消除 5 個 `static-field`。混合執行產生 7 個原因，來自除法、非零數與成功或失敗物件的辨識。除法明確保留 `BigInt`，非零數先檢查 `u64`。巢狀回傳成功時共用相容層 `OkValue` 的明確物件結構，這也修正原有 [Result 測試](tests/records-results-aot.ts)單獨重建時出現的 2 個 `unknown-object`。

**限制與驗證**　`usize` 仍以 JS 的安全整數表示，超出安全範圍直接報錯。上溢的普通整數運算採檢查模式。[測試](tests/records-size.test.ts)包含全 64 個位元位置、上下界、錯誤參數、呼叫順序、不同命名的票數模型和 Unicode 訊息。由呼叫者提供的 `TargetDataLayout` 只有介面宣告。`Size` 和 `Align` 的上述方法已能執行，其他方法尚未全部翻譯。

**整樹驗證**　ARM64 和 x64 目標設定都維持 486／2,277 份通過，檔案和原始分數相同，0 建置失敗、0 causes。嚴格型別檢查涵蓋 1,122 份檔案，1,142 項測試共 92,751 個斷言通過。Termux 原生重建 690 個 AOT 入口均為 0 causes。16 組執行測試在 ARM64 與 QEMU x64 的輸出一致。

### 建構式巨集、泛型轉換與區域綁定

**已解決**　[CSKY](output/rustc_target/src/callconv/csky.ts) 整檔保留 `ret.cast_to(Uniform.new(Reg.i32(), total))`。翻譯器追蹤 `use` 和轉匯出，確認 `Reg` 的公開路徑和私有模組指向同一個定義。從方法的 `T: Into<...>` 與實際 `From<T>` 簽章推得可接受的來源，核對參數順序、借用與分支內的 `Copy` 值。這一步只翻譯呼叫端、建構式和必要型別。接受參數的物件仍由呼叫者提供，`ArgAbi.cast_to` 的內部轉換尚未完成。

| 來源 | 驗證範圍 | 原始相似度 |
| --- | --- | ---: |
| `rustc_target/src/callconv/csky.rs` | 整檔 | 69.99% |
| `rustc_target/src/callconv/mod.rs` | 介面與 `Uniform` 建構式 | 60.10% |
| `rustc_abi/src/callconv/reg.rs` | `RegKind`、`Reg` 和建構式 | 61.64% |
| `rustc_abi/src/lib.rs` | 整數、浮點數、基礎型別與布局 | 60.99% |
| `rustc_abi/src/layout/ty.rs` | 型別與布局介面 | 61.69% |

**相似度和 AOT**　用物件展開或 `Object.fromEntries` 組裝巨集建構式，試算分別達 63.14% 和 63.20%，但呼叫時各有 30 causes。匿名閉包為 56.83% 和 0 causes。最終保留靜態屬性和巨集呼叫，將原函式名稱交給 `namedFn`，讓堆疊也顯示原名。檢查每個實際巨集的匹配器、展開結果與宣告順序。原始組合的呼叫端介面只有 58.95%，整理簽章後為 59.89%，保留經過驗證的公開匯入後才達標。布局片段從 59.98% 增至 60.99%，包含現已解析的 `AddressSpace` 與 `Integer` 相關宣告。

**未解決**　整份 `reg.rs` 還有 `RegKind.from_primitive` 和 `scratch_align`。直接分支版本 46.52%，動態組合方法 60.62% 但有 40 causes，另一個靜態版本只有 52.21% 且尚缺完整錯誤格式。上述整檔嘗試均未採用。額外的 JS 反射實驗中，直接查詢三個函式的 `.name` 有 3 個 `builtin-property`，使用屬性描述符有 19 個原因。名稱由 JIT 測試驗證，翻譯出的 Rust 呼叫端不依賴反射。

**驗證**　[測試](tests/records-conversions.test.ts)涵蓋 10 個具名建構式、向量提示、不同命名的顏料與重量模型、錯誤型別、錯誤作用域和 80 組傳參情境。四項測試共 205 個斷言。17 組執行測試在 ARM64 與 QEMU x64 輸出相同。

**整樹驗證**　ARM64 和 x64 目標設定各有 487／2,277 個整檔通過。兩份清單、原始分與原因數相同，既有 486 個檔案分數不變。其餘 1,769 份語法或依賴未完成，17 份低於門檻，4 份由 `cfg` 停用。嚴格型別檢查通過 1,129 份檔案。1,146 項測試共 92,962 個斷言通過，Termux 原生重建 693 個 AOT 入口全部 0 causes。

### 以巨集路徑做回呼

**已解決**　[高階巨集](src/callback-macros.ts)檢查原始 `macro_rules!` 匹配器、路徑或識別字捕捉、轉錄內容與結尾分隔符。傳入另一個巨集的字面值在形參匹配前需要保留拼法。直接把 `0001` 轉成數字會讓 `stringify!` 和識別字串接得到錯誤結果。[錯誤碼表](output/rustc_error_codes/src/lib.ts)以 TS 函式傳入有序字面值和尾逗號，沒有讀取檔名來拼湊清單。原始分 70.25%。

**AOT**　把 518 個實參逐一傳入時有 1 個原因。傳入陣列後為 0 causes。測試端對回傳陣列直接呼叫 `map` 再處理結果時另出現 3 個原因，改用迴圈建立有型別的陣列後回到 0。測試比對 1,043 個展開 token，並獨立核對 518 份說明文件。上游的 `0711` 排在 `0716` 後面，保留原順序。四處停用說明維持在各自的項目旁。

**方法清單**　另一種回呼同時接收一棵 `tt` 和函式宣告清單。每個參數保留名稱和獨立的 `ty` 片段，再次分詞必須一致。直接以單一 token 為單位的陣列試算只有 59.00% 與 52.84%。[上游兩段巨集](compiler/rustc_lint/src/passes.rs)依匹配邊界分欄，早期 33 個方法為 70.17%，後期 31 個方法為 74.16%。[測試](tests/records-callback.test.ts)分別使用產物和原始展開作為下一個巨集的輸入，驗證兩個 trait 及兩份實際轉發方法的展開 token。64 筆清單在 ARM64 JIT、Native AOT 和 QEMU x64 完全一致。這兩段僅在測試中抽出驗證，沒有將 `passes.rs` 列為完整翻譯。

**限制**　這組規則接受單一規則的匯出巨集，呼叫者提供回呼。尚未完整翻譯錯誤碼描述表的消費端、組合 lint 的多重巨集或執行全部 lint。不能把任意 Rust 程式存成字串當作翻譯。

**整樹驗證**　ARM64 和 x64 均為 488／2,277 個整檔通過，逐檔分數相同，0 建置失敗、0 causes。兩種設定各有 1,768 個語法或依賴未完成、17 個低於門檻、4 個由 `cfg` 停用。加入方法清單後再次整樹翻譯，產物內容與原始分數不變。嚴格型別檢查通過 1,133 份檔案，4 項回呼測試共 65 個斷言通過。18 組執行測試在 ARM64 和 QEMU x64 的輸出相同。

### 借用欄位、別名及巨集產生的結構

**已解決**　[欄位解析](src/receiver-inputs.ts)能沿用已解析的 `std::ops::Deref`、匯入別名和匿名生命週期。逐層檢查 `Target`、回傳型別、實際取值方式和泛型實參。取出已儲存的共用參考和明確借用欄位都能解析。遇到同名私有欄位會檢查存取權限，循環會被攔下。零泛型的結構也能取用同一作用域內已展開的欄位資訊，展開文字不加入相似度計算。

**驗證**　[新增的測試](tests/records-deref.test.ts)沿著 MIR pass 的 `PassCtx<'_>`、`Session` 和 `EarlySession` 找到選項，確認 `ctx.opts.unstable_opts.mir_preserve_ub` 是 `bool`。兩個 pretty printer 的 `State<'_>` 可以解析到同一個 `Printer`。另有別名、Unicode 欄位、遮蔽與錯誤型別等反例。`Diag` 還需要解開 `Option<Box<_>>`，現階段會拒絕。

**計數**　這一步只完善解析。ARM64 與 x64 重譯的逐檔分數及所有產物均與前次稽核相同，維持 488／2,277。嚴格型別檢查 1,134 份檔案通過，完整測試 1,152 項通過、0 失敗。

### 帶資料的列舉與變體檢查

**已解決**　[型別投影](src/variant-map.ts)沿著欄位解析泛型、別名、具名欄位、元組和共用參考。`Cases` 依照每個變體的欄位決定 `tag` 和實際資料型別，模式使用 `(..)` 或 `{ .. }` 時仍要核對列舉身分和欄位種類。沒有用只含標籤的型別取代整個列舉。

**匯入**　第一輪把各型別引向實際定義模組，原始分 57.69%。[核對原始路徑](src/projection-imports.ts)後，同一組 `use` 可以保留原來的公開路徑及別名，得到 60.53%。型別命名空間現在也能匯出另一個模組定義的數字列舉。`ty::Variance` 和 `ty::Const` 使用同一個 `ty`，後者與 `super::Const` 是兩種不同型別。

**執行驗證**　從 [StatementKind](compiler/rustc_middle/src/mir/syntax.rs) 沿實際依賴解析 23 個宣告。執行時動態建立名稱表得 72.39%，有 3 個 AOT causes。改由翻譯器根據宣告產生 `as const` 變體表得 69.65%，0 causes。13 個變體全部保留，沒有加入未使用的 `TerminatorKind`。[測試](tests/records-variants.test.ts)共 39 個斷言，包含錯誤分支、泛型參數、Unicode 與別名。JIT 和 AOT 皆移除 `Nop` 並保留 `ConstEvalCounter`。整合編譯器仍為 0 causes，嚴格檢查通過 1,137 份檔案。

**限制**　目前以獨立投影驗證，未翻譯整份 `syntax.rs`。未支援任意變體建構、繫結及 guard。兩個架構的整樹重譯產物均未變，整檔維持 488／2,277。

### 保留快取的可變迭代

**已解決**　[共享儲存投影](src/shared-storage.ts)按照實際欄位、關聯方法和型別收集所需宣告。在 [BasicBlocks](compiler/rustc_middle/src/mir/basic_blocks.rs) 驗證了 `new`、`cfg_cache`、`as_mut`、`as_mut_preserves_cfg`、`invalidate_cfg_cache` 五個方法、`Predecessors` 別名與快取欄位。重設時遵循 `Arc::get_mut` 成功與失敗兩條分支，重新配置後釋放原來的擁有者。保留控制流程時仍是同一份快取。私有欄位和 Rust 匯入順序都保留。`StableHash` 同時是 trait 和 derive 巨集，現在只核對投影確實用到的定義。

**原生儲存**　[型別驗證](src/collection-types.ts)檢查透明陣列的實際佈局、可變迭代實作和取用切片的方式。[相容層](src/collections.ts)提供主機陣列、共享控制塊和同步初始化。直接呼叫兩個不同的初始化閉包有 1 個 `many-functions`，改為 Bun 的 `Map.getOrInsertComputed` 後為 0 causes。初始化丟出錯誤可以重試。僅涵蓋單一 JS 執行環境內的顯式擁有者操作，尚未提供跨執行緒同步或一般的 Rust 離開作用域自動析構。

**相似度與驗證**　單一借用方法和欄位試算 54.39%。連同同一結構的建立、快取管理和實際依賴保留完整分支，靜態箭頭欄位得到 60.04% 且有 1 個 `static-field`。靜態方法得到 60.09%，嚴格型別檢查和 Native AOT 0 causes 通過。[測試](tests/records-storage.test.ts)驗證共享、釋放、重設、保留、初始化失敗、Unicode、改名與迭代順序反例。配合列舉測試共 74 個斷言，專案嚴格檢查通過 1,142 份檔案。

**限制**　僅測試上述投影，沒有宣稱翻完圖的走訪及支配關係演算法。兩個架構逐檔重譯及產物比對相同，完整翻譯仍為 488／2,277。

### 萬用匯入與預設名稱

**已解決**　先前結構翻譯器只要見到萬用匯入，就停止使用所有預設名稱。`rustc_middle::mir::statement` 有 `use super::*`，使 `Option`、`Some`、`None` 都被誤擋。現在沿用[原始模組解析](src/modules.ts)檢查實際定義、可見路徑及轉匯出，遇到循環會停止重複查詢。未解析的萬用匯入、有效遮蔽、歧義和停用 prelude 仍會阻擋。

**驗證**　[測試](tests/records-prelude.test.ts)含 26 個斷言。兩種架構重新翻譯的分數、拒絕原因及產物均未變。這項能力供後續方法翻譯使用，未增加整檔計數。

### 可變過濾與除錯資訊的搬移

**已解決**　[集合投影](src/collection-graph.ts)從外部可變借用追到實際的索引、元素、`FnMut` 參數、列舉與轉移方法。[保留方法](src/retained-collections.ts)照原始順序呼叫過濾條件，將被刪除陳述式的除錯資訊前置到下一個保留項目，尾端資訊交給區塊。檢查 `outline` 的實作只有一次無條件的回呼。保留原始閉包並在呼叫位置執行，沒有模擬 `#[cold]` 的機器碼配置。

**原生儲存**　[相容層](src/collections.ts)使用 `copyWithin` 與 `splice` 原地壓縮。回呼中途失敗會保留目前項目與未訪問的尾端。一般向量與 `Option<ThinVec<T>>` 的可變借用分開，交換時搬移完整的緩衝區。合併測試的 AOT 從 22 個原因降到 8 個，再降至 0。這些是單執行緒儲存操作，尚未模擬一般 Rust 析構。

**驗證**　`mir/mod.rs` 的相關欄位與方法 60.56%，`basic_blocks.rs` 60.09%，`statement.rs` 60.77%，`syntax.rs` 69.65%。[測試](tests/records-retain.test.ts)涵蓋長度 0 至 7 的所有保留組合及各個拋錯位置，另有借用型別、方法與交換操作的反例。四組相關測試共 11 項，9,098 個斷言。ARM64 JIT、Native AOT 與 QEMU x64 JIT 的合併測試結果一致，TS rustc 入口 0 causes。這四份投影尚未計入整檔。兩架構全部來源重譯的狀態、相似度及輸出均未變。

### 靜態字串、位元組掃描與執行緒區域快取

**已解決**　[位元組迴圈](src/byte-scans.ts)保留原始掃描方向、邊界、分割位置、同名繫結與 UTF-8 解碼分支。[字串快取](src/thread-strings.ts)核對 `thread_local!`、`RefCell`、`Entry` 與映射表來源，命中直接回傳，未命中才執行 `chars().flat_map(...).collect()`、格式化和插入。從 [pass_manager.rs](compiler/rustc_mir_transform/src/pass_manager.rs) 抽取的快取及兩個輔助函式連同匯入為 63.86%。只以對應原文計分，未列為完整檔。

**原生實作與 AOT**　[主機相容層](src/flow.ts)用 Bun 的編解碼器、同一份 UTF-8 緩衝區的範圍和 `Map`。最初直接使用動態欄位、切片與通用條件回呼，組合探針出現 11 個原因。改用固定欄位的範圍、原生方法與已驗證的表項分支，最後為 0 causes。每個 JS worker 各自初始化。只接受同步、不洩漏可變借用的呼叫。`String::leak` 以不可變 JS 字串交回持有者，沒有模擬配置器。`type_name` 限具名、未改名的類別，僅供驗證過的類別名稱取用。

**驗證**　[4 項測試](tests/records-static-strings.test.ts)共 263 個斷言，涵蓋前導 BOM、中文、組合字元、emoji 的每個位元組邊界、同名快取、匯入遮蔽和實作變動。原始巨集與函式產物的 ARM64 JIT、Native AOT、QEMU x64 JIT 相符。TS rustc 入口仍為 0 causes。兩架構重新掃描 2,277 份來源，整檔結果及輸出均未改變。

### 無資料列舉的常數方法

**已解決**　[單元列舉方法](src/unit-methods.ts)依照實際列舉產生具名值和共享的建立函式。每個變體各有一個實例，保留 `OptLevel.Aggressive.mir_opt_level()` 等方法呼叫。方法內仍有原始的模式、聯集、萬用分支和回傳值。只有每一臂都是可驗證的常數才可直接建立分支表。另一個沒有方法的回傳列舉沿用 TS 數字列舉。這組投影目前用於身分比對和方法呼叫，尚未提供數值轉型和外部 ABI。

**驗證**　TS 靜態欄位方案有 6 個 `static-field`，合併命名空間有 1 個 `other-function`。改為建立函式後，[config.rs](compiler/rustc_session/src/config.rs) 的兩個列舉與兩個方法為 61.61%，JIT、Native AOT 0 causes 和 QEMU x64 JIT 都得到 `1 0`、`2 1`、`2 2`、`2 2`、`2 3`、`2 3`。[測試](tests/records-unit-methods.test.ts)以另一份列舉驗證替換名稱、模式完整性、重複、型別和整數範圍。這份投影不計入整檔。

### 跨模組巨集產生的查詢方法

**已解決**　[模組索引](src/modules.ts)可以從接收者所在 crate 反查其他模組的巨集展開，核對實作接收者與可見性，並在巨集呼叫的模組中解析鍵和回傳型別。[查詢驗證](src/generated-queries.ts)檢查 `impl Trait<Key>` 的鍵型別，只有來源確實有 `impl<K> Trait<K> for K` 且方法只回傳 `self` 才保留原值。`TyCtxt::def_kind` 使用 `DefId` 並回傳 `DefKind`，`codegen_fn_attrs` 使用相同的鍵並回傳共享借用的 `CodegenFnAttrs`。

**範圍與測試**　這是查詢消費端的簽章驗證。查詢實作和記憶化仍由呼叫端供應，未算入整檔。[反例](tests/records-generated-queries.test.ts)包含 `LocalDefId`、不相符的同名輸入、找不到的查詢、變更轉換目標和改寫恆等方法。連同自動解參照測試有 45 個斷言，嚴格型別檢查通過 1,156 份檔案。兩種架構重新翻譯後的分數、拒絕原因及產物一致。

### 條件追蹤及惰性分支

**已解決**　[flow 相容層](src/flow.ts)提供帶欄位的事件接收者、`iter().rev().find_map` 和只執行選中分支的列舉比對。使用 `trace(pattern)?.(value)`，未設定接收者就不讀取 `value`。事件保留格式字串、原值和具名欄位。尚未涵蓋 tracing 的完整輸出格式與過濾器。Rust 型別名稱由產生的型別資訊提供，字串方法用原生 UTF-8 編解碼和 ASCII 規則，重新量測兩個名稱函式連同快取為 65.58%。

**驗證**　合併不同分支數的回呼曾出現 1 個 `many-functions`，按分支數保留固定參數後回到 0 causes。[副作用測試](tests/records-flow.test.ts)在 JIT 和 Native AOT 下驗證未選中的分支及停用的追蹤都不讀取值。另驗證 `false` 能結束搜尋、重複名稱由最後一個覆寫、解除訂閱及非 ASCII 字元。連同字串和單元列舉共 9 項測試、308 個斷言。以上均為共用功能，未增加整檔計數。

### 跨 crate 的 MIR 過濾方法

**整檔已通過**　[remove_place_mention.rs](compiler/rustc_mir_transform/src/remove_place_mention.rs) 為 62.26%，[remove_storage_markers.rs](compiler/rustc_mir_transform/src/remove_storage_markers.rs) 為 63.93%。[訪問方法](src/filter-visitors.ts)從 trait 實作、借用型別和迴圈取得接收者、過濾方法及變體，核對 `use …::*` 的來源。具名匯入仍有具名綁定。更改結構名、閉包參數、訊息或比對變體時會產生相應的 TS。不存在的欄位、錯誤的借用、額外的敘述、遮蔽的巨集或不符的變體形狀會拒絕翻譯。

**共用部分**　[trait 與預設方法](src/flow-traits.ts)、[建構函式](src/context-factories.ts)、[啟用條件](src/conditional-enum.ts)和[覆寫查詢](src/flow-selectors.ts)從原始宣告組成 `pass_manager` 投影，原始相似度為 60.28%。`OptLevel` 為 61.61%，四份 MIR 資料結構及方法投影為 60.09% 到 69.65%。只在已驗證型別名稱函式會去除模組前綴的單元結構上使用短名稱。`TyCtxt` 和 `Session` 仍由呼叫端提供。`@pass_manager.d.ts` 對照上游的欄位、方法和查詢簽章產生，測試交換翻譯次序也得到相同的宣告。這些投影沒有計入整檔，現有 CLI 的 LLVM 路徑尚未接管通用 MIR 排程。

**AOT**　直接把兩個實作傳入同一個泛型函式時，`pass.policy(ctx)` 出現 1 個 `unknown-callee`。改成箭頭函式仍有 1 個，`call` 有 3 個，`bind` 有 69 個。`specialize(P)` 讓 Bun 能依建構式辨認兩個方法呼叫位置，兩邊都保留原始呼叫，各次只執行一次。回傳的 `should_run_pass(pass, ctx)` 保留參數順序。此驗證涵蓋兩種實作，增加實作時需重新測試組合。

**驗證**　[測試](tests/records-passes.test.ts)涵蓋 32 組最佳化條件、惰性查詢、旗標順序、追蹤、除錯資訊和控制流程快取。1,177 項測試共 102,547 個斷言通過，嚴格型別檢查通過 1,175 份，19 組 ARM64 與 QEMU x64 Bun 輸出一致。兩種目標設定各 490／2,277 份整檔通過，0 causes。4 份停用、17 份低於門檻、1,766 份尚有語法或依賴缺口。

### 跨模組的泛型方法與關聯型別預設值

**已通過**　[anon_const.rs](compiler/rustc_next_trait_solver/src/solve/project_goals/anon_const.rs) 的[完整翻譯](output/rustc_next_trait_solver/src/solve/project_goals/anon_const.ts)原始相似度 60.32%。`impl(cx).normalize_anon_const(goal)` 綁定原始接收者，依序呼叫 `expect_ct` 和 `evaluate_const`。兩個方法仍由傳入物件提供。這份驗證涵蓋呼叫端，完整常數求值器和 trait solver 尚未完成。

[型別解析](src/input-shapes.ts)會核對 `D: SolverDelegate<Interner = I>` 和預設參數 `<D as SolverDelegate>::Interner`。動用的欄位、方法簽章和可見性取自各自宣告。`use rustc_type_ir::{self as ty, Interner}` 仍有對應的具名匯入。`.input.d.ts` 只描述呼叫端需要的介面，不增加整檔數。原本只讀欄位的函式沿用既有的 `import type` 解析。測試曾發現新規則攔截這些函式，現已限制新入口必須有實際方法呼叫。

**驗證**　追蹤函式若在執行時讀取 `.name` 會有 2 個 AOT causes。改用翻譯時取得的原始方法名，保留請求追蹤的引數及成功回傳事件，沒有實作完整的 tracing 後端。[測試](tests/records-inputs.test.ts)另用不同的結構和方法確認泛型代入、錯誤引數、借用方式、私有方法、UTF-8 和 emoji。兩個目標設定各 491／2,277 份通過，0 causes。嚴格型別檢查通過 1,184 份，20 組 ARM64 與 QEMU x64 Bun 輸出相同。全套 1,181 項測試、102,617 個斷言通過。

### 萬用匯入、父 trait 與可選輸入

**已通過**　[coverageinfo.rs](compiler/rustc_codegen_ssa/src/mir/coverageinfo.rs) 的[完整翻譯](output/rustc_codegen_ssa/src/mir/coverageinfo.ts)保留 `inlined_instance`、`monomorphize` 和 `add_coverage` 的接收者及引數順序。`use crate::traits::*` 從原本的作用域及完整匯入路徑核對 `BuilderMethods`。產物具名匯入該 trait。[方法解析](src/input-traits.ts)沿著父 trait 找到覆蓋率介面，代入生命週期。`monomorphize` 的已用引數會檢查 `Copy`，並從原始 derive 處理函式讀取 `bound_impl` 的 trait 和泛型。這只涵蓋可解析的宣告，並未執行程序巨集或驗證所有欄位的 trait 義務。

**分支**　`if let Some` 在區域作用域取得一次結果，僅求值選中的分支。所有輸入都用 `!== null` 時這份來源只有 59.28%。當輸入確定是具名欄位的結構物件，直接判斷物件即可區分 `Some` 和 `None`，原始相似度達 60.12%。布林與數字仍會比較 `null`，已實測 `Some(false)` 和 `Some(0)`。處理 `&IndexVec` 到 `&IndexSlice` 的強制轉型時會核對共用借用的 `Deref`、底層欄位及透明檢視，並保留同一個物件。

**邊界**　輸入介面只產生型別宣告。查詢來源範圍、執行單態化及後端計數的實作由呼叫端提供。此進度不代表 CLI 已支援覆蓋率插樁。[測試](tests/records-coverage.test.ts)檢查方法使用次數、引數身分、錯誤的泛型與借用、匯入可見性及註解位置。兩次呼叫各走一個分支，來源查詢兩次，單態化與讀取原始實例各一次。JIT、Native AOT 輸出一致，合併呼叫及 TS rustc 入口各 0 causes。

**驗證**　全套 1,184 項測試、102,691 個斷言通過，嚴格型別檢查通過 1,188 份，21 組 ARM64 與 QEMU x64 Bun 輸出相同。兩個目標設定各 492／2,277 份通過，0 causes。4 份停用、17 份低於門檻、1,764 份仍有語法或相依缺口。

### 解析 tuple struct、泛型解構及連續欄位，部分解決

整檔只會先報一個錯誤。把未通過的檔案拆開探測，141 份檔案中的 203 個結構宣告原本在 `struct 名稱(` 時仍期待 `{`。現在能讀取位置欄位並核對型別。第一輪探測有 74 個宣告能單獨產生輸出，其餘繼續受到相依型別、泛型限制等影響。這批沒有新增通過的整檔，ARM64 與 x64 原有產物逐檔相同。

模組中的位置結構使用具名 class，透過建構子保存欄位順序，`x.0` 對應 `x.v0`。`let Pair(a,b) = p` 根據已確認的欄位型別解構，也可以略過 `_`。每次呼叫各自推導直接型別參數，錯誤的型別、數量與結構名稱都會被拒絕。含 `main` 的結構程式沿用數字欄位表示法，已修正詞法器將 `x.0.1` 後兩個欄位合成浮點字面值的問題。

`tests/records-positional.test.ts` 的泛型交換及重組測例原始相似度 63.6%，JIT 與 Native AOT 的中文、emoji、布林值和零一致，AOT 0 causes。只有一行的小結構仍受 60% 門檻限制。尚未全面支援跨模組建構、泛型固有方法或從任意巢狀型別反推泛型實參。

### 多參數的 derive 輔助屬性，解析已解決

先前欄位上的輔助屬性只讀取一個值，遇到 `#[diag("…", code = ERROR)]` 或建議文字清單時會在逗號處提早要求 `)`。現在先確認目前的 derive 已經宣告該輔助屬性，再處理字串、具名選項、字串清單和尾逗號。常數沿用來源匯入檢查，重複鍵與任意執行式仍拒絕。輸出的註解保留屬性內容。

兩種架構設定中，`rustc_interface/src/diagnostics.rs` 越過解析後原始相似度 53.89%，未加入 `output/`，也未套用對照分。兩邊的逐檔輸出均與上一批相同，仍有 492 份整檔通過，18 份受相似度阻擋，4 份由 cfg 停用，1,763 份仍有語法或相依問題。跨 crate 測例通過原始門檻及 Native AOT 0 causes。
### 同一檔案出現多種錯誤，已加入可重跑的診斷

原本的整樹稽核會在每個 Rust 檔案的第一個錯誤停下。修正被大量檔案使用的語法後，常常只看到下一個錯誤。新增[共同缺口檢查](tests/translation-gaps.ts)，在相同來源選項下分別探測頂層宣告與成員，按出現的檔案數分組，並留下各檔案的錯誤。用法和限制見[批次驗證通用規則](DEVELOPMENT.md#批次驗證通用規則)。

在 `e49bda6` 的 ARM64 鎖檔來源上，1,763 份未支援檔案中，14 份無法進一步拆分，探測到 22,984 個頂層宣告和 25,118 個 impl 或 trait 成員。1,504 份檔案的頂層宣告出現至少兩類錯誤。208 份檔案遇到跨模組固有實作，當中 47 份頂層只觀察到這一類。這些檔案仍需驗證方法內容、相依來源、相似度與 AOT。
### 拆測時同組 use 的其他名稱會干擾診斷，已加入對照

例如 `use crate::codes::{Status as State, Unavailable};` 中，若缺少 `Unavailable`，只用 `State` 的結構宣告在完整群組下也會失敗。保留主要統計，同時對適用的私有具名匯入以較小範圍複測。在上述同批來源上有 12,939 次頂層對照，其中 2,405 次可越過原本的錯誤並產生 TS，另有 18,032 次成員對照中的 75 次可產生 TS。兩組皆無原本可輸出而在對照中失敗的項目。此功能只供診斷，正式整檔匯入規則、計分方式與通過數均維持原狀。

### 環境變數、字串迭代和子程序，已支援建置工具用到的子集

`rustc_codegen_cranelift/build_system/shared_utils.rs`（64.79%）及 `rustc_info.rs`（68.05%）通過。兩份原始碼共用環境變數、路徑、命令參數與 UTF-8 處理。先由來源索引確認標準庫身分和型別，再翻譯 `if let Ok`、區塊遮蔽、字串切分和純函式迭代。呼叫端仍完整計分。Bun 原生的環境和子程序操作在 `src/host-api.ts`，依照 [ROADMAP](ROADMAP.md) 的標準庫原則驗證實際行為。沒有改變建置工具要呼叫的命令名稱或寫死工具的路徑。

空值和不存在的環境變數分開處理。字串修剪採 Rust 的 Unicode 空白集合，UTF-8 無效位元組會回報錯誤並保留有效輸入開頭的 BOM。子程序以參數陣列執行，覆寫環境限於該命令。這裡只支援字串形式的路徑和已驗證為純函式的有限迭代器，目前不涵蓋任意 OS 位元組、帶副作用的惰性迭代或完整建置流程。翻譯器本身未引入 Rust 工具鏈相依。

ARM64 與 x64 目標設定各 494／2,277 份整檔通過，通過的檔案與相似度逐筆相同，0 建置失敗、0 causes。原有 492 份的分數未變。`tests/host-std.test.ts` 的受控命令在 PRoot 及 Termux 原生環境以 JIT、AOT 執行，參數、環境、中文和 emoji 相同。整合 TS rustc 為 0 causes。

### 多欄位、泛型與借用型別的 enum，已支援建構和跨模組呼叫

過去帶資料的變體只讀一個位置欄位，也無法同時保留列舉的生命週期、型別參數與具名欄位。現在先建立每個變體的欄位及引數數目，再對照回傳型別逐一代入參數。`State::Pair(a, b)` 對應 `State.Pair(a, b)`，仍區分兩個位置欄位和一個內含 tuple 的欄位。無資料變體保留原本的取值形式。匯入別名會回查原定義及此次翻譯出的提供者，缺少相依檔案、引數數量錯誤、欄位名稱或型別不合便拒絕。

[跨模組測例](tests/payload-enum.test.ts) 的宣告端和呼叫端分別通過 60% 原始分，單檔與合併探針均為 0 causes，JIT 及 AOT 的中文與 emoji 一致。既有 ARM64 和 x64 兩邊 494 份整檔的輸出與相似度不變。許多 enum 所在的 Rust 檔案另含未支援的 derive、型別和方法，能獨立翻譯變體不列入整檔進度。

### 帶關聯型別的 trait、配置與提早回傳

`rustc_middle/src/query/arena_cached.rs` 以 61.25% 原始分通過。先對照 trait 與各實作的關聯型別及方法簽名，再從接收者形狀選用具名工廠。`&T`、`Option<&T>`、`Result<&T, E>` 仍分別走原有的配置邏輯。共用的 `do_alloc` 保留 `mem.needs_drop()` 和兩條配置器呼叫。巨集產生的泛型結構現在保留宣告和定義端的 `$crate` 來源，能核對經過自動解參照後的欄位路徑。

目前是有條件的子集。TS 無法從已擦除的泛型推知 Rust 析構行為，實例化端須提供已知的 `mem<T>`，遺漏時拒絕。配置器由輸入物件提供。`Option<T>` 使用 `null` 表示空值，僅接受可與空值區別的內容。此進度不代表已翻譯完整配置器或接通新的 LLVM 路徑。

[測試](tests/associated-impl.test.ts)驗證不同名稱的 trait、多個方法、簽名和錯誤借用。合併探針在 JIT 和 AOT 都驗證 `Err`、`None` 不呼叫配置器，`false`、`0`、Unicode 字串與物件身分均保留，0 causes。直接把泛型物件交給 `console.log` 的實驗曾出現 3 個物件逸出相關 causes，正式測試在呼叫端檢查身分並印出布林結果，尚未保證任意外部消費方式都能達標。

ARM64、x64 各 495／2,277 份整檔通過，0 建置失敗、0 causes。兩份通過清單與分數相同，先前的 494 份分數不變。

### Unix 啟動程式與編譯時環境

`rustc-clif.rs` 和 `rustdoc-clif.rs` 的原始分為 65.31% 與 65.41%。翻譯器先核對匯入來源及 `cfg(unix)`，保留 `args_os`、路徑操作、選項判斷和 `Command` 的呼叫順序。`option_env!` 只讀翻譯時明確提供的 `--macro-env`。未指定工具或工具鏈時，譯出的程式仍會依上游 `expect` 報錯。

Bun 的 `process.execve` 負責 Unix 行程替換。這一批只涵蓋能用 UTF-8 表示的引數和路徑。`current_exe` 在 JIT 指向 Bun，在 AOT 指向執行檔。尚未驗證 Windows 或含無效 UTF-8 的原生位元組。測試以隔離的命令擷取器核對兩份上游程式的 JIT 和 AOT 行為，並未執行外部編譯器。

ARM64、x64 各 497／2,277 份整檔通過，0 建置失敗、0 causes，先前的 495 份分數不變。

### 預設純量欄位與標準 trait 的實作

`rustc_data_structures/src/unhash.rs` 原始相似度 60.73%。翻譯器依 `use` 的實際來源核對 `Hasher`、`BuildHasherDefault` 及各種集合，檢查方法的參數、可變性與回傳型別。`derive(Default)` 的純量欄位在每個實例分開初始化，私有欄位用 JS `#` 保留封裝。`write` 的 `unimplemented!` 與 `write_u64` 的 `debug_assert_eq!` 仍由上游方法決定。後者依翻譯目標的 `debug_assertions` 設定生效。

集合別名保留雜湊器型別參數。Bun `Map`／`Set` 只適合鍵比較符合原生身分規則的呼叫端，型別別名本身不會替 JS 集合安裝自訂雜湊器。

[測試](tests/associated-impl-scalar.test.ts)核對重命名的匯入、不同結構與方法，以及 `u64` 最大值、重複寫入、錯誤路徑和 UTF-8。兩種目標各 498／2,277 份整檔通過，0 建置失敗、0 causes，原有 497 份分數不變。

### 跨模組的別名、短路判斷與選項分支

對照 `use orchard as store` 與 `use orchard::fruit as data` 時，需在真正宣告該模組的父層核對匯出。現在會產生具名匯入，並沿用接收者和方法簽名檢查，普通函式也能走這條路徑。`if let Some` 會先求值一次，以 `!== null` 區分 `Some(false)` 和 `None`。`!`、`&&`、`||` 保留原來的優先序與短路行為。`debug_assert!` 只在能核對標準巨集且目標開啟除錯斷言時呼叫。

[測試](tests/records-controls.test.ts)比對 JIT 和 AOT 的真假值及每個方法的呼叫次數。共 150 個相關測試通過。兩個目標的 498 份既有檔案全部相同。這次補齊了部分函式的呼叫和條件判斷，泛型別名與關聯方法的型別來源仍可能阻擋同一份檔案。

### 相對路徑的 `include!` 和呼叫端名稱解析

`rustc_codegen_cranelift/scripts/cargo-clif.rs` 以 62.25% 原始分通過。這裡的 `include!` 原本會把另一個檔案的函式引入呼叫端的作用域。僅當兩邊的函式來源、名稱解析及譯文都一致，而且提供端已整檔通過，才能以具名匯入與轉出保留呼叫。支援頂層、固定相對路徑、無額外上下文的公開函式群組。提供端有私有函式、額外匯入、巢狀展開、條件屬性、巨集遮蔽、名稱衝突、無效 UTF-8 或輸出不同，都會拒絕這條路徑。

`args`、`get`、`remove`、`map`、`chain` 與 `into_iter` 的標準庫操作由 Bun 適配。限能驗證借用生命週期及迭代副作用的形式。相關 11 個測試驗證原始引數、`clif`／`jit` 分支、旗標、空字串、UTF-8 與離開狀態，沒有呼叫 Cargo。兩種目標各 499／2,277 份整檔通過，0 建置失敗、0 causes。三份既有產物相似度提高，沒有降分。

### 診斷項目的具名型別匯入

`rustc_incremental/src/diagnostics.rs` 從 56.49% 提高至 60.33%，`rustc_interface/src/diagnostics.rs` 從 53.89% 提高至 60.14%，兩份都已通過原始門檻。先前各節記錄的這兩個低分阻擋已解除。保留 `derive` 與欄位屬性的內容、所有欄位和單元結構的類別。型別匯入先沿用直接路徑，必要時只將完整的前幾組 `use` 轉到同目錄的純型別宣告，後段的具名匯入留在原檔。兩種形式經 Bun 移除型別後的 JavaScript 必須逐字相同。未改動相似度算法、原始分母或人工對照名單。

這批著重宣告與匯入，尚未執行診斷程序巨集。`rustc_codegen_gcc` 的診斷模組仍未達 60%。ARM64、x64 各 501／2,277 份整檔通過，500 份原始分達標、1 份沿用人工核准，0 建置失敗、0 causes。未達分數的檔案從 18 份降至 16 份。

### 含資料列舉的跨模組完整比對

`rustc_attr_ir/src/encode_cross_crate.rs` 原始分 66.63%，`AttributeKind` 的完整相依宣告 62.60%。展開後的列舉保留來源宣告、每個變體的位置與欄位型別。翻譯器先核對名稱與窮盡性。常值分支用明確的變體編號建立 `Map`，必須讀取欄位與呼叫方法的分支以 `switch` 保留實際呼叫。同一個變體在局部與完整投影中沿用上游序號。位置欄位保留固定的物件形狀，另為需要呼叫方法的物件保留同一參照，避免 Bun 把它和其他變體的純量混用。

[測試](tests/payload-matches.test.ts)對照 197 個變體，含 113 個帶資料的變體，另核對 `Linkage`、`link_name()` 的空值、空字串、中文與 emoji，以及不同欄位位置的合成測例。輸入方法使用有簽名的提供端測例，`LangItem` 所在模組仍不計整檔。ARM64、x64 各 502／2,277 份整檔通過，0 建置失敗、0 causes。

### 不可變欄位、路徑和列舉分派

`rustc_codegen_cranelift/build_system/path.rs` 以 60.57% 原始分通過。翻譯器先核對 `std::path::PathBuf` 及匯入別名，再將需要方法的路徑欄位連到既有 `HostPath`，保留 `dirs.source_dir.join(self.suffix)`。公開欄位放在唯讀建構參數，私有記錄透過具名工廠建立。`&'static str` 保留為 `static_str` 型別。無資料列舉的每個 `match` 分支都必須能核對。

曾嘗試用 `Object.assign` 建立欄位，單獨編譯為 0 causes，實際呼叫卻出現 6 個。改成私有建構子後兩個探針均為 0。[測試](tests/host-records.test.ts)涵蓋相對路徑、絕對路徑、空字串、中文與 emoji。範圍限於已驗證的 Unix 路徑行為。兩種目標各 503／2,277 份整檔通過，先前分數不變，0 建置失敗、0 causes。

### 診斷欄位中的裝箱錯誤與標準庫路徑

`rustc_driver_impl/src/diagnostics.rs` 的 `Box<dyn Error>` 和 `std::io::Error` 有不同的來源與用途。現在先解析標準 prelude 裡的 `Box`，再沿著具名匯入追到 `core::error::Error`。欄位可以保存裝箱輸入，型別宣告保留標準庫路徑，例如 `std.io.Error` 和 `std.path.PathBuf`。遇到遮蔽、附加約束或未確認的 trait 時仍停止。這一層尚未實作動態分派，也沒有執行診斷衍生巨集。

driver 的原始相似度達 60.55%。同一規則將 incremental 的診斷檔由 60.33% 提至 60.46%，monomorphize 由 64.38% 提至 65.20%。ARM64 和 x64 目標各通過 504 份整檔，Native AOT 建置失敗與 causes 都是 0。

### 元組陣列、整數寬度和非零除數

`rustc_codegen_gcc/tests/run/nonzero_div_ceil.rs` 需要走訪元組陣列，重新綁定同名變數，再呼叫 `NonZero::new(...).unwrap()` 和 `div_ceil`。改用 `unwrapOption(...)` 的試譯原始分只有 57.41%。保留原本的方法呼叫和具名匯入後，整檔達 65.77%。ARM64 和 x64 目標各有 505 份整檔通過，建置失敗和 Native AOT causes 皆為 0。

翻譯器檢查各欄的型別、整數寬度和作用域。標準庫相容層以 `number` 處理無號 8、16、32 位元整數，以 `bigint` 保存 64 位元值。向上取整使用 `1 + (x - 1) / y` 的整數商，避免先將兩個大數相加。`black_box` 保留求值及原值，Bun 的最佳化器仍可能簡化計算。獨立 `--emit ts` 和目錄翻譯共用實作。此處只驗證 Rust 轉 TS，LLVM 後端尚未支援這組程式。

### 實作與輔助函式各自的 where 約束

先前要求 trait、impl 和輔助函式的約束集合完全一致，導致多一個 `C: HasDataLayout` 時也被拒絕。現依解析後的 trait 來源和泛型參數核對，逐一檢查被呼叫端需要的約束。多個條件用 TS 交集表示，輔助函式及其註解保留在 `impl` 原來的前後位置。

將同一個實作放進具有相應匯入的作用域，單一額外約束達 61.94%，兩個為 60.81%，真實呼叫的 Native AOT 為 0 causes。這組修正單獨套用時兩份整樹輸出均逐位元組不變，仍是 505 份整檔。

### 列舉的 Display、FromStr 與完整模組接替局部型別

`rustc_span/src/edition.rs` 已完整翻譯，原始分 63.57%。無資料的列舉保留數字順序，`Display.fmt` 依原順序寫入並傳遞第一個錯誤，`from_str` 依原始比對回傳 `Result`。解析與格式化測試涵蓋全部五個版本及無效字串。標準 trait 及衍生巨集都須從作用域追到原始定義。

第一次整合時 `no_implicit_prelude.rs` 仍要求局部的列舉，造成一增一減。現在會核對完整模組的頂層匯出、成員、順序和判別值，再以原始 Rust 名稱連到同一個 `Edition`。原本的 `edition.partial.ts` 和 `edition.Edition.enum.ts` 都已移除。改用完整來源時函式解析片段曾只有 59.99%，保留 `bool` 和型別匯入後達 60.08%。符號片段達 60.27%。

ARM64 和 x64 目標各通過 506 份整檔，無舊檔退出。Native AOT 整檔、解析片段、編譯器入口及實際呼叫測試均為 0 causes。另一次獨立實驗在模組頂層暫存失敗的 `Result` 再重複取值，Bun 曾回報 1 個 `unknown-object`。目前一般函式內同時讀取成功狀態和錯誤值已驗證為 0。

### 從 glob 匯入還原關聯常數的來源

`rustc_attr_parsing/src/attributes/semantics.rs` 在 `use super::*` 後實作四組 parser。以前分散產生的名稱和重複標註使整檔只有 54.55%。現在從實際的 `pub use` 核對名稱、原始定義、呼叫端和投影順序。執行時依賴保留具名匯入，純型別共用由翻譯器產生的 `@semantics.d.ts`。可推導的常數以建構器與判別值確認型別，無法確認來源時仍沿用原本的檢查。

整檔達 60.02%，原有的 `no_implicit_prelude.rs` 和共用投影都保留。兩組目標各 507 份整檔通過、15 份相似度受阻、4 份停用、1,751 份仍有語法或依賴問題。四組 parser 在 JIT、Native AOT 下的屬性、啟用條件和建構結果一致，0 causes。其餘較短的直接匯入案例仍未達標，沒有新增對照分核准。

### 整數範圍與結構轉換

`rustc_target/src/callconv/bpf.rs` 的整數比對先取值一次，依來源順序判斷區間、聯集和預設分支。保留 `CastTarget.from(Uniform.new(Reg.i64(), Size.from_bytes(16n)))` 的巢狀呼叫。輸入欄位的可變借用須符合提供端，轉換建構器從原始型別及 `From` 實作導出。標準集合相容層的 `ArrayVec` 會檢查容量。

整檔原始分 61.78%，四份共用投影分別達標。ARM64 和 x64 目標各有 508 份整檔通過，無建置失敗或 AOT causes。實際呼叫涵蓋 144 組輸入和 `u64::MAX`。額外探測中讀取 `Reg.i16().size.bits()` 曾觸發 Bun 的兩項回退，容量與元素順序測試改用物件身分比對。程式實際使用的 `Reg.i64()` 仍直接驗證位數。

### 可變純量借用與跨呼叫的狀態

`rustc_target/src/callconv/hexagon.rs` 的 `&mut self.regs_left` 會交給多個輔助函式。如果直接傳入 JS 數字，後續引數無法觀察前面的扣減。現在在建立物件時為每份可變 `u32` 欄位配置獨立儲存，借用沿用同一份，解參照的讀寫對應 `.v`。檢查模式會驗證寬度，關閉檢查時的加減按 32 位元回繞。巢狀 `if` 運算式依兩支的型別推導整數寬度，只求值選中的一支。

這份整檔達 63.48%。兩個目標各有 509 份整檔通過，無建置失敗或 AOT causes。真實呼叫測試檢查隱藏回傳指標、成對暫存器對齊、暫存器耗盡、堆疊自然對齊與新物件的狀態。適用範圍限於已核對的欄位和輔助函式簽名。

### 以借用的向量建立診斷資料

`rustc_pattern_analysis/src/diagnostics.rs` 使用 `witnesses.get(i).map(...).unwrap_or_default()`。相容層的 `Vec.as_slice` 共用原資料，缺值不執行回呼，`usize.saturating_sub` 會檢查非負安全整數。翻譯器追查宣告端的生命週期約束與方法簽名，在 `RustcPatCtxt` 上呼叫實際傳入的方法。這只覆蓋已觀察到的輸入介面，提供端本身和完整的借用檢查仍待處理。

原先重複建立相同的回呼使 Native AOT 無法確認 `map` 會呼叫哪個函式。`bind` 的候選有 4 個 causes。改為共用具名箭頭函式，保留呼叫鏈，整檔達 64.36%，實際呼叫也為 0 causes。ARM64 和 x64 目標各有 510 份完整檔案通過。

### 跨模組方法的參數綁定與預設型別

在 507 份整檔的掃描中，1,751 份未支援檔案有 1,497 份同時出現多個頂層問題。208 份觸及跨模組固有實作，47 份的頂層探測只有這一類。進入方法本體後，仍可能遇到屬性、傳入的型別、回呼和呼叫目標等缺口。

現在會在宣告所在模組解析具體的泛型預設值，驗證 `&'a self` 的生命週期名稱，並區分純量的 `mut` 綁定和輸入的可變借用。重新賦值須符合原型別。專門的輸入方法探測有 22 份從原本的錯誤推進到後續檢查，包含 `Item<K = ItemKind>`。用 `TraitDef` 在當地建立的物件仍須有實際可執行的 `expand` 實作，不能依靠傳入物件的型別宣告取代。這組變更單獨套用時雙目標的整樹產物均逐位元組相同，仍是 510 份。

### 補驗轉換前後的暫存器位寬

補上先前額外測量發現的 `Reg.i16()` 呼叫。直接在測試模組頂層讀取 `prefix.size.bits()`，以及經 `ArrayVec` 取出後讀取，各有 2 個 causes。將兩筆讀取交給同一個檢查函式，在呼叫前確認 `size instanceof Size`，兩條路徑都核對 16 位元並降至 0 causes。這項變更只擴充實際呼叫測試。

### 巨集展開後的靜態資料表

`rustc_lint_defs/src/builtin.rs` 的 `declare_lint!` 由巨集定義展開。翻譯器從實際宣告解析靜態記錄、欄位預設值、列舉資料、常數工廠、`..self` 更新與回傳向量。相依的 `Edition` 直接引用完整模組。額外產生的 `lib.Lint.statics.ts` 僅含本次用到的宣告和方法。

整檔原始分 69.91%，共用投影 66.54%。JIT、Native AOT 逐筆核對 153 個靜態值和 `hardwired.lint_vec()` 選取的 149 個有序項目。每次建立的向量互相獨立，元素保有原本的物件身分。兩個目標各有 511 份整檔通過，建置失敗與 causes 都是 0。其他模組中的 lint pass 方法仍需處理各自的 AST 或 HIR 依賴。

### 完整套件發現的兩處回歸

具名標準庫模組改為保留 `std.io.Error` 之後，含生命週期的型別別名也一度改從根目錄間接引入。現在只有需要根模組名稱時才建立上層出口。`std::borrow::Pair<'_, '_, Cow<'static, str>>` 的內嵌型別仍直接使用 `import("sysroot-std/borrow").Pair`，保留兩個外層生命週期和內層參數。兩個目標的現有編譯器譯文逐位元組不變。

另一處發生在 346 個目標工廠一起編譯時。共用 `assert_eq` 混合字串、數字與 `bigint`，單檔皆通過但聯合探針有 1 個 `lost-track`。現在先分別核對兩邊的原生型別再嚴格比較，含所有目標的測試及非零整數測試皆通過，0 causes。

### 共用呼叫慣例中的資料列舉與元組條件

`x86_win64.rs` 先依 `BackendRepr` 分支，再看 `Primitive::Int(Integer::I128, _)`。如果只比較數字，其他列舉中的相同數值也可能命中。現由來源列舉核對判別值、欄位以及元組元素型別，先辨別變體再檢查前綴。具名 `pub use` 保留 `CanonAbi`、`TyAbiInterface` 的原路徑，`HasTargetSpec` 與 `Target` 共用模組。實作方法仍呼叫 `self` 上的固有方法。

Win64 整檔原始分 60.99%，`rustc_abi` 共用投影 60.28%，先前 6 份呼叫慣例都上升。Win64 的 768 組輸入及 7 份呼叫慣例合併的 352 組輸入皆已比對。兩個目標各有 512 份整檔通過，建置失敗與 causes 都是 0。

### 泛型實作由另一個 trait 提供運算

`rustc_type_ir/src/upcast.rs` 的 `U::upcast_from(self, interner)` 由 `U: UpcastFrom<I, T>` 指定。翻譯器同時核對兩份 trait、實作的參數順序、回傳型別和提供方法的限制。輸出保留 `Upcast`、`UpcastFrom` 和 `upcast_from(self, interner)`。實作物件接收符合限制的提供者，恆等實作直接回傳傳入物件。

用閉包擷取提供者時，前兩個實作通過，第三個會讓 Native AOT 將多個目標混在同一個呼叫點。將提供者放在同一個接收者後，以 `this.U.upcast_from(self, interner)` 呼叫，恆等、查表和成員判斷放在一起也為 0 causes。整檔原始分 61.56%。兩個目標各 513 份通過，建置失敗及 causes 都是 0。

### 同一模組中的多個呼叫慣例與帶資料參數

`nvptx64.rs` 同時定義一般與 kernel 呼叫慣例。現在可在一個模組中保留多個 impl 及共用函式，從接收向量的建構子追溯 `ArrayVec` 元素和容量，核對 `super::` 匯入、元組欄位、複製限制和整數寬度。兩種呼叫慣例共用原來源的型別與方法。

9 個呼叫端一起編譯時，`PassMode::Pair` 的元組和 `BackendRepr::Scalar` 的物件一度因為共同的 `tag`、`data` 欄位出現 2 個 causes。對同時含單欄與多欄元組的列舉，判別欄使用原列舉名稱，資料欄使用變體名稱。兩個變更一起套用後，聯合測試的 352 組與一般及 kernel 的 1,620 組都能在 JIT 與 Native AOT 取得相同結果。原始分 63.93%，兩個共用投影為 63.10% 和 60.51%。兩個目標各有 514 份整檔通過，建置失敗及 causes 都是 0。

### 同名 derive、trait 及列舉符號

`rustc_attr_ir/src/lint.rs` 由巨集和型別兩個命名空間匯入 `PrintAttribute`。保留 trait 名稱，以 `$PrintAttribute` 指向對應的 derive。`LintCheckKind` 使用數字列舉，以 `sym(self)` 保留 5 個分支，從來源符號表解析各自的字串。把對應表放在列舉的命名空間或用動態索引會出現 computed-name。具名方法與 switch 在單獨與合併執行時皆為 0 causes。

原始分 60.69%。`encode_cross_crate.rs` 保持 66.63%，核對過欄位名稱與型別來源的 `LintCheck` 現在由完整檔案匯出，淘汰原本的局部宣告。兩個目標各有 515 份整檔通過，建置失敗與 causes 都是 0。

### 靜態資料的不可變性

靜態根物件、巢狀記錄、元組和變體資料都在建構完成後凍結。驗證 153 項靜態資料及 149 項清單，`lint_vec()` 的回傳向量仍可修改且指向相同的靜態值。`builtin.rs` 原始分 68.59%，共用投影 66.21%，直接入口和完整遍歷的測試為 0 causes。在額外實驗中，呼叫端串接可空值與自訂元組下標仍可能有 2 個 causes，往後新增此類呼叫須獨立驗證。

### 跨模組的接收者回傳本地資料

`rustc_middle/src/ty/intrinsic.rs` 在同檔宣告記錄、帶資料列舉及外部型別的固有方法。`self.intrinsic(def_id)` 由來源中的 `TyCtxt` 簽名核對，`impl IntoQueryKey<DefId>` 經 `impl<K> IntoQueryKey<K> for K` 確認。每個呼叫端只要求實際讀取的介面，`@intrinsic.d.ts` 參考完整的本地記錄。查詢本身由傳入的接收者執行。這一步沒有把整份 `TyCtxt` 或查詢引擎算進來。

新增 `let Some(...) = ... else { return ... }` 及單欄變體的 `matches!` 條件。先確認變體身分及參數型別，再執行相等或不等判斷。只有具名記錄能以真假值判斷 `None`，數字、布林或空字串仍要檢查 `null`。JIT 及 Native AOT 以 19 次查詢比較缺值、空字串、組合字元、emoji、內嵌零字元和不符變體，並核對每次只查一次。

第一次整樹測試讓 `misc.rs` 從 62.06% 降到 58.32%，連帶阻擋 `type_.rs`。匯入端曾把 `export type Intrinsic` 誤認為執行期建構器。現在核對實際匯出與 Rust 公開路徑，保留 `Instance, Intrinsic, Ty` 同組匯入，兩份分數均已恢復。新整檔原始分 60.05%。兩個目標各 516 份通過，建置失敗與 causes 都是 0。

### 共享原子儲存的配置

`AtomicU64::new` 使用 `new SharedArrayBuffer` 時，原生 AOT 在建構點回報 1 個 `property-read`。現在只在建立儲存區時用 `Reflect.construct` 呼叫固定的內建建構器，讀寫、加法與比較交換仍直接執行原生 `Atomics`。JIT 與 Native AOT 均已驗證加法、最大值、最小值與讀寫，0 causes。雙 Worker 各更新 10,000 次，初值與兩次本地操作一起核對後為 20,002。

### 可變整數和可變變體欄位

`xtensa.rs` 用 `&mut u64` 傳遞剩餘暫存器數量。局部借用和結構欄位都必須寫回同一個儲存位置。使用 `bigint` 保留整數精度，按來源設定選擇中間結果的溢位檢查或環繞行為。`div_ceil` 和 `saturating_sub` 包含 64 位元邊界測試。`ref mut` 綁定的列舉欄位則直接寫回所匹配的物件。

若先保存判別值再修改欄位，Native AOT 曾在指標模式的賦值出現 1 個 `unknown-object`。將變體檢查放在同一物件的寫入前，單獨執行 2,400 組案例及合併 10 個呼叫端皆為 0 causes。原始分 65.25%，關閉運算溢位檢查時為 64.06%。兩個目標各有 517 份整檔通過，建置失敗與 causes 都是 0。

### 固定字寬巨集、原子操作和同寬位元轉換

有些 GCC 測試讓同一個巨集依序接受不同字寬的參數。現在可依巨集定義產生一個具名函式，每次呼叫核對文字常值、參數型別與運算元，保留 `black_box` 與 `assert_eq` 等呼叫。固定寬度整數使用 `bigint`，原子儲存選取相應寬度與有號性的共享陣列。這一批只接受 `SeqCst`，比較與更新使用原生 `Atomics`。`transmute` 限於能核對的同寬整數和非零值，指標僅處理已知的空指標位元，沒有實作任意位址讀寫。

`atomic_extremum.rs`、`transmuted_unsigned_shift.rs` 和 `ptr_to_int_div.rs` 原始分分別為 80.17%、66.28% 和 60.87%。3 份皆經 JIT 和 Native AOT 執行成功。刻意傳入錯誤斷言或解開空值則兩路都會失敗。支援目前 64 位元目標、具原始模組索引的二進位入口。兩個目標各 520 份通過，建置失敗與 causes 都是 0。

### 在 C 入口保留 unsafe 區塊

將 `unsafe { … }` 轉為 TypeScript 的 `unsafe: { … }` 具名區塊，只有標籤作用，既有的型別、存取與範圍檢查不變。同名標籤不能巢狀重複，內層繼續使用註解。未命名的單參數函式指標以 `_` 表示。使用者若另設 `allowUnusedLabels: false`，該選項會拒絕未被跳轉引用的標籤，專案的嚴格檢查與 Bun 均可接受。

`assign.rs` 原始分從 57.17% 升至 61.19%，`fun_ptr.rs` 從 57.67% 升至 60.21%。13 份 C 入口的 JIT 和 Native AOT 行為一致，涵蓋引數數量跨越有號 8 位元範圍的情況。兩個目標各 522 份通過，建置失敗與 causes 都是 0，低於相似度門檻的檔案由 15 份降至 13 份。

### 泛型資料、標記 trait 與限定關聯型別

`derive_where` 等屬性先解析到實際巨集宣告，核對輔助屬性及條件。帶泛型的列舉用具名 class 提供變體建構方法，`Variant<PatternKind<I>>` 對應其值。保留 `Eq` 標記實作、`PartialEq` 前提、`Copy` 限制和 Interner 的關聯型別。`<I as Interner>::TraitAssocTyId` 對應 `As<I, Interner>["TraitAssocTyId"]`，從原 trait 限定可選的名稱，再取出實際 `I` 的欄位型別。僅核對並保留巨集的來源及型別資訊，未生成所有 derive 的執行期方法。

`rustc_type_ir/src/pattern.rs`、`solve/inspect.rs`、`ty/alias.rs` 原始分各為 60.29%、65.45%、61.37%，單獨與合併呼叫均為 0 causes。兩個目標各 525 份通過，建置失敗與 causes 都是 0。另有兩份從未支援進入相似度檢查，`generic_arg.rs` 為 54.68%，`ty/mod.rs` 為 6.55%。後者只有私有子模組及一個公開 glob，原本產生兩份具名清單，即使改為單行 `export * from "./alias"` 也只有 25.00%，未寫入這兩份。

### 遞迴巡訪欄位與 AMDGPU 呼叫慣例

`rustc_target/src/callconv/amdgpu.rs` 遞迴尋找單一欄位結構內的純量或固定寬度向量。方法與欄位都從原始接收者查證，`Option` 解包只求值一次。從元組結構的原始 `impl` 匯出已核實的數字常數，如 `AddressSpace::GPU_CONSTANT`。同一型別的轉匯同時保留值與型別，向量若含填充或外層有多個欄位，仍走原本的間接傳參。

本檔相似度 62.53%，兩個目標設定各 526 份整檔通過，建置失敗和 causes 都是 0。首次跑到一半更新相容層，有一份舊檔在讀取 `std-c.ts` 時出現缺少匯出的建置錯誤，固定程式版本後從頭重驗兩個目標。此處驗證呼叫慣例的分支與輸入契約，未執行 GPU 機器碼。

### 巨集中的整數內建函式與寬整數比對

宣告 `#[rustc_intrinsic]` 的計數函式與 `black_box` 匯入都先在原模組確認。區塊巨集共用一個函式，保留原有 40 次呼叫與順序，失敗時用 `??` 傳回外層，回傳碼 0 也會提前結束。Bun 端以 `BigInt` 保存 8 到 128 位元的無號值，`Math.clz32` 逐段處理前導零與尾端零。寬整數 `match` 以原寬度的 `switch` 比對，遇到同名 `let` 用巢狀區塊保留作用域。重複分支、可能溢位的計數器與無法確認的寬度仍拒絕翻譯。

`rustc_codegen_gcc/tests/run/int_intrinsics.rs` 與 `switchint_128bit.rs` 的原始分為 73.86%、60.04%。兩個目標設定各 528 份完整通過，建置失敗、causes 都是 0。

### 內嵌模組的 bitflags 寫入

`bitflags!` 的 `impl` 形式可在內嵌模組中核對來源套件及原始巨集。先確認沒有被同名定義遮蔽，再核對 `from_bits_retain`、儲存寬度和原始二進位常數。一般的按位或運算無法證明 `|=` 會修改原值，需要另核對 `BitOrAssign::bitor_assign` 及 `insert` 方法的寫入。這一批提供後續翻譯所需的資訊，沒有新整檔，ARM64 重譯後 528 份及原始分數皆不變。

### 函式內匯入及浮點轉整數

函式內具名 `use` 先查證來源與遮蔽。巨集的 `expr` 參數可以在兩處各自求值，`black_box` 仍作用在浮點值上。`f32`、`f64` 常數用凍結物件，明確的單精度字面值用 `Math.fround`。轉整數時朝零截斷、NaN 對應零、超出範圍飽和，最後以 `BigInt` 比對完整整數邊界。單精度字面值若需額外捨入，暫停該項翻譯。現階段只接受可確認的純常數運算，巨集內的 `const` 對應區域常數，未實作通用 Rust 編譯期求值器。

`rustc_codegen_gcc/tests/run/float.rs` 原始相似度 60.53%。兩個目標設定均 529 份通過，建置失敗和 causes 都是 0。

### 屬性解析的關聯函式、借用參數和問號

先在 trait 和實作各自的作用域查證簽名，再對實際接收者解析方法、欄位與泛型參數。`Arg::Output<'arg>` 從唯一匹配的實作求得，輸出引用須借用對應的生命週期。兩個 `'_` 不能憑名稱相同就視為同一個生命週期，會沿著欄位追到可證明存活關係的引用。`?` 對已確認的 `Option` 僅測試 `null`，空字串仍是有效值。混用多個 trait 的模組先蒐集全部契約，再產生具名匯入。

`template!` 沿著實際巨集規則展開，查證具名欄位與靜態字串、切片型別。`AttributeKind` 的具名欄位及雙參數變體使用原始宣告序號。輸入的外部方法只產生呼叫所需的型別契約，由提供者執行，沒有把整份 `context.rs` 或 `parser.rs` 計入完成。`SingleAttributeParser`、兩種 trait 共用的投影、`AttributeTemplate`、`AttributeKind` 分別為 60.35%、62.59%、60.43%、73.65%。

`rustc_attr_parsing/src/attributes/path.rs` 和 `rustc_allocator.rs` 檔案原始分 64.63%、60.05%。兩個目標各 531 份通過，建置失敗與 causes 都是 0。

### 泛型索引表、路徑壓縮與快照

從 `Idx`、`IndexVec`、`IndexSlice` 及 `Index`、`IndexMut`、`IntoSliceIdx`、`FromIterator` 的真實宣告確認讀寫與收集。`self.table[key]` 對應 `self.table.at(key)`，拒絕越界、負數及非整數。保留方法、回呼、比較分支與 `indices().map(...).collect()` 的順序。存放結構與收集純量的陣列分開建立，解決實際呼叫時 Bun AOT 無法確認元素形狀的問題。支援已核對的 `u32`、`usize` 鍵，表格長度受 JS 陣列上限約束。

`rustc_data_structures/src/union_find.rs` 及其 `tests.rs` 原始分為 60.18%、66.72%。兩個目標設定各有 533 份通過，建置失敗和 causes 都是 0。

### 借用列舉的 match 與提前結束

從輸入列舉查證每個變體和攜帶型別，拒絕重複、遺漏、不同來源或型別不合的分支。在具名欄位中碰到有 `return` 的 `match`，依原先順序先讀取前面的欄位，再用 `switch` 保留分支和提早回傳。外部提供者按型別契約給出 `tag` 名稱和原來的 `v0` 引用。巢狀診斷呼叫也逐層查證接收者及參數。`must_use.rs` 原始分 63.05%，兩個目標均 534 份通過，建置失敗和 causes 皆為 0。

短檔 `must_not_suspend.rs` 的 `let reason = match args` 中，`NameValue(reason)` 要遮蔽外層名稱。TS 以 `const $reason = args.v0` 保留內層綁定，再執行 `reason = cx.expect_string_literal($reason)`。整檔原始分 48.01%，現有對照表不適用。`loop_match.rs`、`pin_v2.rs` 分別為 45.54%、53.53%，三份隔離候選的單檔 AOT 都是 0 causes。試將共同轉匯放回 `prelude`，`loop_match.rs` 呼叫端可升至 61.65%，但該轉匯片段僅 37.92%。這些低分候選未寫入專案輸出，保留原始門檻。

### 共用政策列舉的無資料分支

核對 `PassPolicy::Required` 實際對應的單元變體後，產生 `PassPolicy.Required` 與使用同一成員的選擇器，必要政策不讀取開關覆寫。在 59 個 MIR pass 實作中，既有結構辨識接受 33 個，能翻譯的政策從其中 19 個增加到 31 個。共用片段相似度 60.10%。兩個目標重新翻譯後仍為 534 份，沒有把單獨翻出的政策當作整檔。

### 巢狀元組比對與暫存器轉換

以真實元組型別和變體查證忽略欄位及多個候選，保留 `checked_mul` 的失敗分支、旗標的原地更新和 `From` 的轉換選擇。移動所有權後再讀取會被拒絕。直接讀取未知形狀的元組下標讓合併入口出現 2 個 causes，改以解構參數和固定數量的候選比對，不在每次比對建立陣列。共用資料布局另從原始欄位提供 `endian`。

`rustc_target/src/callconv/sparc.rs` 相似度 63.69%，共用片段最低 60.16%，兩個目標設定各 535 份通過，建置失敗和 causes 均為 0。這是呼叫慣例演算法與輸入提供者的測試，尚未在 SPARC 硬體執行目標機器碼。

### 迭代器中的借用、let-else 和可變參照

[traits.rs](compiler/rustc_attr_parsing/src/attributes/traits.rs) 內的十個解析器現在可[整檔翻譯](output/rustc_attr_parsing/src/attributes/traits.ts)，原始分 64.60%。`args.mixed()` 只呼叫一次，`let Some(arg) = arg.meta_item() else …` 保留外層名稱給失敗分支。配對 `Some(key @ sym::array)` 時，原始鍵與被選中的可變位置一起解構。`mem::replace(skip, true)` 先讀取舊值，再改動同一個位置。輸入交錯重複時，兩個布林值各自保留狀態和診斷順序。

方法來自具體別名時，[解析器](src/input-alias.ts)會檢查泛型宣告、實作、可見性和 `std::borrow::Borrow<T>` 的身分。僅當底層型別就是 `T` 時採用標準庫的反身借用。其他使用者定義的轉換仍須翻譯。

以 535 份版本為基準，完整回歸 1,302 項通過，795 個含片段及合併測試的入口均為 0 causes。這一輪新增後，17 項相關測試、607 個斷言與 1,379 份檔案的型別檢查通過。ARM64 和 x64 目標設定各有 536 份整檔通過，既有檔案分數不變，16 份未達門檻，4 份由 `cfg` 停用，1,721 份仍缺語法或依賴。

### 查詢輸入、借用迭代與保留插入順序的集合

[rustc_metadata/src/foreign_modules.rs](compiler/rustc_metadata/src/foreign_modules.rs) 的[完整翻譯](output/rustc_metadata/src/foreign_modules.ts)保留 `hir_free_items()`、`def_kind`、`hir_item`、外層迴圈、`map` 與 `collect`。即使外部模組沒有項目也會插入。輸入契約檢查查詢宣告、實際的 `IntoQueryKey` 實作、列舉欄位、可見性和借用方式。這裡只翻譯收集函式，執行仍需要提供實際的查詢上下文。

[相容層](src/host-index.ts)以 Bun 的 `Map` 維持插入順序。當鍵是已確認有 `Copy` 和衍生相等比較的整數記錄，按欄位名與值比較，保存首次插入的鍵。覆寫相等的鍵不改變順序。自訂相等比較、巢狀物件與寬整數鍵仍不適用。

**已修復一次回歸**　直接複製借用陣列的 `Array.from(this.items)` 在既有 `cargo-clif.rs` 產生 1 個 `builtin-property`，兩種目標設定都重現。改用 `slice()` 後重跑整樹，兩組各有 537 份通過，0 建置錯誤、0 causes。新增整檔原始分 60.05%。1,384 份檔案通過型別檢查，37 項相關測試與 1,283 個斷言通過。

### 借用位置、衍生排序與元組列舉的閉包

[MIPS 的呼叫慣例](output/rustc_target/src/callconv/mips.ts) 保留 `classify_ret` 的閉包、分支、傳給其他函式的可變位移和實際對齊計算。原始分 61.05%，共用的 `rustc_abi` 接收者投影為 60.16%。`max` 與 `min` 目前只接受已核對 `derive(Ord)`、恰有一個 `u8` 欄位的包裝型別。大於 2⁵³ 的大小仍以 `bigint` 運算。對 `bug!` 會檢查展開結果、不返回的函式和預設回呼，目前只開放單一字串。

初版合併 13 種 ABI 時出現 11 個 causes。常數改回 getter，並分開處理單欄位排序與寬整數的比較後，合併入口回到 0。3,334 筆測試資料涵蓋複數元件、目標對齊、指標寬度、後續填補、失敗與超過 JS 安全整數的值，另有 352 筆合併測試。JIT 與 Native AOT 一致。整合測試 50 項、8,397 個斷言通過，1,389 份檔案通過型別檢查。ARM64 和 x64 設定各有 538 份整檔通過、16 份未達相似度、4 份停用、1,719 份仍需處理。

### 追蹤 Rust 呼叫位置與原始行列

Cranelift 和 GCC 的 `track-caller-attribute.rs` 同時通過，原始相似度分別為 65.60% 和 65.93%。[位置紀錄](src/host-location.ts)在分割運算式之前用 Rust token 的位置找出真正的呼叫點。連續的私有 `#[track_caller]` 函式傳遞 `$caller`，未標記的函式使用自己的呼叫位置。這個範圍也支援 `file!()`、`line!()`、`column!()`。檔名使用來源根目錄下的相對 `.rs` 路徑，不包含裝置的絕對位置。尚未支援的位置來源或無法確認的巨集展開會停止該份翻譯。

在兩份上游範例與替代路徑中驗證符號別名、巢狀傳遞、區域遮蔽、BOM、CRLF、組合字元與 emoji。57 項回歸、3,523 個斷言、1,393 份檔案的型別檢查通過。ARM64 和 x64 目標各有 540／2,277 份通過，建置失敗及 Native AOT causes 均為 0。其餘 1,717 份缺語法或依賴、16 份低於門檻、4 份停用。

### 原生 gen 區塊與迭代器終止

[Cranelift 的產生器範例](output/rustc_codegen_cranelift/example/gen_block_iterate.ts) 原始相似度 63.47%。`gen` 和 `gen move` 變成原生 `function*`，保留 `yield`、迴圈、條件與提前返回。上下界依原順序在到達迴圈時各計算一次。每次 `next()` 取出一筆，結束後持續回傳 `null`。

直接讀取 JS 產生器的 `.next()` 在不同試作出現 1 到 4 個 causes。[相容層](src/host-gen.ts)對新建且由它獨佔的迭代器實例設定自己的 `return` 屬性，讓單一元素解構不會在每次讀取後提前關閉產生器。原型保持原樣。目前限定 `u32` 項目和純量捕獲，不接收有 `Drop` 或其他清理需求的生成器。

67 項測試、3,749 個斷言與 1,396 份檔案的型別檢查通過。ARM64 和 x64 設定各有 541 份通過，0 建置失敗與 0 causes。其餘 16 份低分、4 份停用、1,716 份仍缺語法或依賴。

### 從 MIR 方法呼叫追蹤 Visitor 走訪

[debuginfo.rs](compiler/rustc_mir_dataflow/src/debuginfo.rs) 的[完整譯文](output/rustc_mir_dataflow/src/debuginfo.ts)相似度 60.38%。先解析走訪巨集和 trait 預設方法，再從呼叫點找出實際需要的 22 個方法，按來源順序翻譯 `let`、`if`、`for`、`match` 與方法呼叫。[MIR 欄位投影](output/rustc_middle/src/mir/mod.view.ts)為 61.06%，[Visitor 投影](output/rustc_middle/src/mir/visit.api.ts)為 60.52%。三個來源再匯出項目另行核對，這兩份投影不增加完整檔案數。

混合變體與向量的初版合併探針有 12 個 causes。保留變體名稱和各欄位的型別，讓接收者可以辨認實際分支後降到 0。`DenseBitSet` 的儲存層使用 [Uint32Array](src/bit_set.ts)，保留 `new_empty`、`insert` 和 `contains` 的呼叫與索引邊界。目前只支援集合操作，不提供 Rust 私有字組排列、雜湊或序列化格式。

25 項測試、9,217 個斷言和 1,413 份檔案的型別檢查通過。ARM64 初次同時執行多輪時出現 3 個建置失敗。用原快照降低並行量重跑後，兩個設定各 542／2,277 份通過，建置失敗和 Native AOT causes 均為 0。

### 既有整數型別上的旗標與共用輸入

[deduced_param_attrs.rs](compiler/rustc_middle/src/middle/deduced_param_attrs.rs) 的[完整譯文](output/rustc_middle/src/middle/deduced_param_attrs.ts)為 66.16%。解析在現有 `u8`、`u16` 或 `u32` 單欄位結構上實作的 `bitflags!`，檢查運算元與 `BitOr::Output`，保留 `contains`、短路運算及未知位元。class 合併 namespace 與唯讀靜態值的試作各有 4、2 個 causes，改用靜態 getter 後為 0。

第二個問題是同一個 Rust 輸入在一個模組只用作參數，在另一個模組需要讀取欄位。現在先檢查宣告身分與生命週期參數。當其中一邊只有該型別的名義宣告時，共用另一邊已核對的欄位介面。兩邊各有不同欄位契約時仍拒絕覆寫。

32 項測試、9,383 個斷言及 1,417 份檔案的型別檢查通過。ARM64 初次發生 5 個建置失敗，包含 `ECONNRESET`。同一快照降低並行量重跑後，兩個設定各通過 543 份，0 建置失敗與 0 causes。其餘 1,714 份缺語法或依賴、16 份低於門檻、4 份停用。

### 位元組切片比較與浮點向量

[GCC 的有號長度比較](output/rustc_codegen_gcc/tests/run/compare_bytes_signed_len.ts)為 61.69%，[Cranelift 的浮點向量極值](output/rustc_codegen_cranelift/example/float-minmax-pass.ts)為 69.18%。前者保留型別別名、`transmute`、`black_box`、長度斷言和 `compare_bytes`。Rust 位元組常值先按原始跳脫序列解碼，再用 `Uint8Array` 儲存。只允許來源可追蹤的切片指標，檢查左右長度後用 `Buffer.compare` 比較指定範圍，保留內嵌 NUL 和 `0xff`。

後者保留 `#[repr(simd)]` 所宣告的向量類別、方法和遮蔽作用域。檢查固定長度和元素型別，從向量轉同布局陣列會複製資料。逐元素計算 `minimum_number_nsz` 與 `maximum_number_nsz`，只有一端為 NaN 時保留另一端。本階段驗證這兩個 intrinsic 的語意，不保證 Bun 產生向量機器指令。若無法從標準庫來源核對萬用匯入，會拒絕該路徑。

73 項測試、3,953 個斷言及 1,426 份檔案的型別檢查通過。ARM64 和 x64 各 545 份通過，0 建置失敗、0 causes，原有通過檔案皆保留。其餘 1,712 份缺語法或依賴、16 份低於門檻、4 份停用。

### Option 閉包、異質元組和診斷靜態值

[測試屬性模組](output/rustc_attr_parsing/src/attributes/test_attrs.ts)的 8 份實作一起翻譯，原始分 66.47%。`and_then` 只在有值時進入閉包，`unwrap_or` 先計算備用參數。`.ok()?` 在閉包內提早返回時，外層仍會發出原本的診斷。從巨集展開確認 lint 靜態值的型別，再用 Bun 掃描提供者的實際匯出。`Display`、元組欄位的 `clone` 和 `str` 上的操作都要能追溯到原宣告。

`expect_name_value` 依輸入型別回傳單一借用或異質元組。第一次混合兩種結果時，原生探針有 7 個 causes。沿原本的 trait 委派給各參數處理，保留兩份呼叫簽章，並把異質元組的欄位寫成 `_0`、`_1`，合併探針降為 0。27 組 JIT 和 Native AOT 的值、短路順序、診斷與位置一致，包含全形空白、U+0085、U+FEFF 和 emoji。

[`cfi_encoding.rs`](compiler/rustc_attr_parsing/src/attributes/cfi_encoding.rs) 和 [`dummy.rs`](compiler/rustc_attr_parsing/src/attributes/dummy.rs) 已可產生候選譯文，只有 51.79% 和 51.10%，仍未輸出。把列舉建構式集中到宣告端的試作使原本 61.35% 的型別投影降至 60% 以下，保留現行寫法。

619 項測試、23,467 個斷言和 1,431 份檔案的型別檢查通過。兩個設定各有 546 份通過，0 建置失敗、0 causes。尚有 1,709 份語法或依賴問題、18 份原始分過低、4 份停用。

### 多種 black_box 輸入和動態位移

多份單獨合格的範例放在同一個入口，`Reflect.get` 使不同接收者的型別合併。現在以 `[value].at(0)` 做一次原生槽位讀取，再回傳原參數。測試保留物件身分、負零、NaN、無窮大及整數值。這和 Rust 的 `black_box` 一樣只能盡力阻止最佳化，不能依賴它作為屏障。

合併 6 個入口還揭露動態位移原有的 1 個 cause。翻譯器現在於執行期位移量已驗證為整數時明確轉成 `BigInt`，常數位移維持原寫法。[受影響的完整譯文](output/rustc_codegen_gcc/tests/run/transmuted_unsigned_shift.ts)從 66.28% 變為 65.42%，其他完整檔案分數不變。48 項測試、1,645 個斷言及 1,432 份檔案的型別檢查通過。合併探針和兩個目標設定的 546 份檔案均為 0 causes，0 建置失敗。

### 依選項移除 MIR 除錯資訊

[strip_debuginfo.rs](compiler/rustc_mir_transform/src/strip_debuginfo.rs) 的[完整譯文](output/rustc_mir_transform/src/strip_debuginfo.ts)達 60.76%。從兩條欄位路徑驗證同一份政策列舉，沿 `Deref` 找選項，保留 `match` 守衛、參數範圍與返回位置判斷。依 Rust 來源走訪基本區塊，先呼叫已翻譯的 `debuginfo_locals`，再依集合清理各陳述式及區塊尾端的資訊。

混合 `Vec`、`ThinVec` 和可選集合時，初版出現 14 個 causes，各自保有型別明確的 `retain` 操作後還有 5 個。改用具名欄位辨認變體，按元組位置解構所需型別後，同一份 MIR 依序執行三個 pass 的合併測試為 0。陳述式、MIR、Visitor 與終止符投影分別為 60.20%、60.61%、60.16%、73.32%。

23 項測試、15,220 個斷言與 1,441 份檔案的型別檢查通過。兩個設定各通過 547／2,277 份，建置失敗及 Native AOT causes 均為 0。其餘 1,708 份缺語法或依賴、18 份低分、4 份停用。

### 可攜式 SIMD 的飽和運算與遮罩讀寫

[simd.rs](compiler/rustc_codegen_gcc/tests/run/simd.rs) 的[完整譯文](output/rustc_codegen_gcc/tests/run/simd.ts)達 74.07%。從標準庫追蹤 `core::simd` 的別名和萬用引入，逐項核對元素型別、向量寬度和遮罩。Bun 相容層逐元素執行飽和算術，以 `Math.fround` 保留 `f32` 精度。指標限於可追溯的區域變數與空指標。停用的欄位不讀取指標，多次寫入同一位置時依來源順序更新。未驗證硬體 SIMD 加速。

52 項測試、1,776 個斷言與 1,445 份檔案的型別檢查通過。兩個目標設定各從 547 增至 548 份，原有檔案全數保留。單檔與合併入口的 Native AOT causes 均為 0。

### 共用旗標集合、序列化與目標設定

[旗標集合](compiler/rustc_structures/src/sanitizer_set.rs)與[上游測試](compiler/rustc_structures/src/tests.rs)都已整檔翻譯，原始相似度分別為 **60.20%** 和 **62.47%**。[SanitizerSet](output/rustc_structures/src/sanitizer_set.ts)、目標設定及屬性變體現在共用同一個類別。翻譯器核對 `bitflags`、`serde_core`、`serde_json` 與 `schemars` 的來源，依上游宣告取得旗標的名稱、順序與互斥關係。缺少套件或宣告不符時仍會停止該檔的翻譯。

原先用數字表示的局部型別會遮住完整實作。移除舊投影後，47 份目標設定以 `.union()` 合併集合，這些檔案的最低原始分為 69.50%。具名旗標改用 getter 重用同一個實例，保留跨模組的身分比較，合併測試的 Native AOT causes 從 14 降至 0。JIT 與原生入口逐一驗證 14 個旗標的 16,384 種組合，也檢查未知位元、UTF-8 與 emoji 錯誤訊息、格式化失敗及 JSON Schema。

在 Android ARM64 上以 ARM64、x64 目標設定各稽核 2,277 份。兩組各有 550 份通過，其中 549 份原始分達標，1 份沿用人工核准的對照分。建置失敗及 Native AOT causes 均為 0。另有 1,705 份缺語法或依賴、18 份低分、4 份由 `cfg` 停用。

1,454 份檔案通過型別檢查。全套測試初跑 1,350 項中的 1,349 項通過，唯一失敗出在兩個 `Align.from_bits` 測試入口存取巢狀 `Result` 時的型別推斷。兩個入口改以 `"error" in result` 區分欄位，並檢查 `ok` 的值是否一致。修正僅涉及測試入口，重跑相關 10 項測試、1,005 個斷言均通過，兩個入口皆為 0 causes，JIT 與原生輸出相同。另已執行翻譯後的 4 個上游測試。

### Apple 目標與版本解析

[上游模組](compiler/rustc_target/src/spec/base/apple/mod.rs)已由通用規則[整檔生成](output/rustc_target/src/spec/base/apple/mod.ts)，原始相似度 **60.0243%**。先前手改探針中的解析回呼已移回產生器。翻譯器核對標準庫的 `FromStr`、`ParseIntError`、`Display` 和 `from_fn`，按欄位推導無號整數寬度。欄位的求值順序取自 Rust 初始化式，同名區域變數依作用域分開。格式化會保留捕獲當下的值，寫入失敗時停止並傳回第一個錯誤。

原有 `mod.base.ts` 投影和對應路徑已由整樹翻譯移除。24 份呼叫端轉用完整模組，最低原始相似度 69.48%。[數值測試](tests/numeric-records.test.ts)用不同結構名稱、🦀 分隔符、邊界與溢位值驗證解析。合併入口核對 48 行 JIT 和 Native AOT 輸出，涵蓋部署版本、依賴架構的條件、寫入順序及錯誤分支。列舉除錯輸出會排除 TypeScript 數字列舉的反向鍵，依 Rust 規則處理控制字元及組合字元。曾用陣列過濾反向鍵，合併入口出現 4 個 causes。改依投影的連續編號取名稱後，24 個呼叫端、完整模組、合併入口及編譯器入口共 27 個均為 0 causes。1,461 份檔案通過型別檢查。

**仍受門檻攔截**　[上層模組](compiler/rustc_target/src/spec/base/mod.rs)的 47 個模組宣告已能解析。`pub(crate) mod aix;` 產生 `export * as aix from "./aix";`，原始分 35.51%。即使試算將可見性和 `mod` 一起對照為 `export * as`，也只有 52.85%。未新增核准規則，這個檔案和 Apple 的上游測試模組均未計入。

從交接備份還原快取後，原版兩組目標設定各通過 550 份，與先前逐檔分數一致。加入本批後 ARM64、x64 目標設定各通過 551 份，0 建置失敗、0 Native AOT causes，沒有損失原先的檔案。另有 1,703 份缺語法或依賴、19 份低分、4 份停用。兩次整樹稽核都在 ARM64 主機執行。整樹稽核啟動後補上的數字列舉反向鍵修正，另以受影響的 27 個入口重驗。

### 共用屬性解析器及 lint 回呼

| 上游檔案 | 原始相似度 | 這次接通的行為 |
| --- | ---: | --- |
| [no_link.rs](compiler/rustc_attr_parsing/src/attributes/no_link.rs) | 60.34% | 覆寫預設的檢查方法，傳入靜態 lint、診斷文字及來源位置 |
| [do_not_recommend.rs](compiler/rustc_attr_parsing/src/attributes/diagnostic/do_not_recommend.rs) | 61.03% | 比對無資料變體、展開模板並依引數決定是否發出診斷 |
| [dummy.rs](compiler/rustc_attr_parsing/src/attributes/dummy.rs) | 60.72% | 同一組模板和引入規則，依序略過引數與目標檢查 |
| [function_cast_as_integer.rs](compiler/rustc_lint/src/function_cast_as_integer.rs) | 61.04% | 展開跨 crate 的 lint 巨集，沿 HIR 型別查詢決定是否回報轉型 |

`do_not_recommend.rs` 第一版為 53.05%。現在由 `.imports.ts` 按使用端需要轉出具名項目，保留 `crate.diagnostics` 的路徑，以及由實際巨集展開取得的 `template.Word()`。同一條規則也讓先前低分的 `dummy.rs` 達標。型別宣告、引入輔助檔和局部投影不增加整檔計數。

`declare_lint!` 與 `declare_lint_pass!` 先在呼叫端解析，內層規則依 `$crate` 追到定義端。檢查通過後，共用基類保存靜態 lint 的身分，每次呼叫傳回新的清單。這批支援單一宣告和單一訪問方法，仍由呼叫者提供 HIR、型別資訊和診斷接收端。測試驗證資料傳遞，尚未涵蓋完整 rustc 診斷渲染。

ARM64 與 x64 目標設定均從 551 增為 555 份，原有整檔分數全數不變，建置失敗和 Native AOT causes 均為 0。另有 1,700 份語法或依賴未通過、18 份低分及 4 份停用。1,479 份型別檢查通過。合併測試初跑 51 項有 2 項在平行稽核期間超過 60 秒。維持原時限重跑所屬的兩份測試檔，5 項均通過。新模組、引入輔助檔、共用投影及主入口另測 9 份，均為 0 causes。

## 2026-12-28 · 項目 lint 回呼與迭代器計數

- [multiple_supertrait_upcastable.rs](compiler/rustc_lint/src/multiple_supertrait_upcastable.rs) 使用 `crate::LateLintPass`、`check_item` 與 `emit_span_lint`。現在沿來源驗證 trait、HIR 參數、診斷結構和列舉，產生[項目回呼](output/rustc_lint/src/multiple_supertrait_upcastable.ts)。兩個共用列舉投影不計入整檔數。
- 限定篩選後立即計數的形式。`Iterator.from` 試作有 4 個 AOT causes，手寫惰性鏈有 8 個。合併為一次陣列篩選再取長度後為 0。[測試](tests/lint-item.test.ts)在六組輸入比對查詢順序與診斷，HIR 和型別查詢由測試提供。一般惰性迭代器與完整型別查詢仍待支援。
- ARM64、x64 目標設定均由 555 增至 556 份。新增原始相似度 60.18%，既有分數不變，建置失敗和 Native AOT causes 均為 0。另有 1,699 份語法或依賴未通過、18 份相似度不足、4 份由 cfg 停用。兩次 Native AOT 均在 Linux ARM64 主機驗證。

## 2026-12-28 · 宣告式巨集轉錄與兩類 lint 回呼

- [型別與 token tree 重複](output/rustc_middle/src/macros.ts) 74.90%，[列舉 derive](output/rustc_codegen_llvm/src/macros.ts) 60.78%。[轉錄器](src/macro-transcribers.ts)從規則讀出捕獲、重複和插入點，產生以已解析片段為參數的 TS 函式。函式回傳巨集應產生的 Rust 文字，並未將展開後的每個 impl 算入翻譯。用實際 LLVM 列舉、型別清單和 Unicode 對照原始規則的逐 token 展開。合併呼叫端由陣列 map 和 join 改用順序迴圈後，AOT causes 從 6 降至 0。
- [private.rs](compiler/rustc_thread_pool/src/private.rs) 的兩個無參數方法巨集需要保留輸出中的 Rust 文件註解和屬性。改為箭頭函式後原始分由 55.71% 提升到 58.38%，合併執行 0 causes。尚未達標，維持阻擋。
- [早期 AST 回呼](output/rustc_lint/src/precedence.ts) 62.99%，從實際列舉宣告取得標籤，依序追蹤一元負號、方法接收者及數字種類。不同分支的物件使用相同欄位，未選中的載荷為 null。測試比較診斷與兩種修正建議的位置。[型別別名檢查](output/rustc_lint/src/unmarked_unchecked_type_aliases.ts) 60.57%，核對 find_attr! 展開、查詢短路、版本設定及縮排。保留具名 hir、crate 和診斷型別。各 pass 保留自己的靜態 lint_vec，跨子類共用版本曾有 1 cause。
- ARM64 與 x64 目標設定均為 560／2,277 份，原有 556 份分數不變。建置失敗與 Native AOT causes 均為 0。1,694 份語法或依賴未通過，19 份原始分不足，4 份 cfg 停用。主機為 Linux ARM64。36 項測試、1,592 個斷言通過，bun check 檢查 1,497 份檔案。

## 2026-12-28 · 查詢鍵、診斷、動態大小欄位與屬性解析器

- [查詢鍵轉換](output/rustc_middle/src/query/into_query_key.ts) 的七組實作共用方法名。物件表原始相似度 62.31%，單檔 0 causes，合併呼叫後有 11 個 unknown-callee。命名空間和匿名 class 各為 58.65% 和 59.28%。[具名 class 的靜態方法](src/body-module.ts) 達 62.71%，三種呼叫測試均為 0 causes。輸入由呼叫端傳入，欄位、方法、From 轉換、trait 參數和結果都依原始作用域核對。尚未支援所有語法樹節點。
- [AST 降階診斷](output/rustc_ast_lowering/src/diagnostics.ts) 及 [AST 檢查診斷](output/rustc_ast_passes/src/diagnostics.ts) 支援外部 trait 的列舉轉換與元組欄位轉送。測試比對來源位置、標籤、參數順序和物件身分。兩份後端範例的尾端動態大小欄位保留共用儲存及方法分派。需將動態分派改成固定呼叫的候選仍停用。
- [區域綁定 lint](output/rustc_lint/src/unit_bindings.ts) 檢查提前回傳及查詢次數。`loop_match`、`cfi_encoding`、`body`、`splat`、`must_not_suspend` 保留具名引入。只有來源本身經由單一 glob 提供的項目才可採用命名空間，並逐名確認來源和別名。屬性樣板巨集核對原展開與未填欄位的預設值。
- Linux ARM64 主機分別依 ARM64 和 x64 目標設定通過 571／2,277 份，新增 11 份原始分為 60.13% 至 63.06%，前 560 份分數不變。建置失敗與 Native AOT causes 都為 0。其餘 1,688 份語法或依賴未支援，14 份相似度不足，4 份 cfg 停用。35 項測試與 1,785 個斷言全過，bun check 通過 1,532 份檔案。

## 2026-12-28 · 關聯型別、字元診斷、屬性標籤及目標平台測試

- [elaborate_impl.rs](compiler/rustc_middle/src/ty/elaborate_impl.rs) 的四個實作由 [body-associated.ts](src/body-associated.ts) 核對跨 crate 的 Interner 關聯型別與多層別名。工廠回傳物件的相似度為 67.91%，實際呼叫有 29 個 causes。改採 [具名 class](output/rustc_middle/src/ty/elaborate_impl.ts) 並保留 usize 型別名稱後為 60.11%，實測接收者、父層 Span 與轉換次數皆正確，合併呼叫 0 causes。仍限制為可唯一解析的實作及其類型參數。
- [rustc_expand 診斷](output/rustc_expand/src/diagnostics.ts) 60.70%。[字元判斷](output/rustc_lexer/src/lib.ts) 的早期投影 對應整組四個公開的字元至布林述詞，原始相似度 63.10%。這份投影不計入整檔數。私有模組的 glob 轉出逐名核對兩條解析路徑。診斷保留 Unicode 字元走訪，所有分支採用相同欄位順序，消除稀疏物件造成的 AOT causes。
- [pin_v2](output/rustc_attr_parsing/src/attributes/pin_v2.ts) 60.38%，保留具名匯入和實際的穩定性巨集呼叫。[transparency](output/rustc_attr_parsing/src/attributes/transparency.ts) 63.01%，保留 Option 的 map、空值與編號為零的變體。外部 AttributeKind 沿用原來的序號。
- [Apple 目標設定測試](output/rustc_target/src/spec/base/apple/tests.ts) 62.37%，載入真實目標建構函式，支援借用陣列、走訪、版本解析與逐欄比較。只在測試類別提供端接受單純文字和識別字插值的回傳樣板。
- ARM64、x64 目標設定均通過 576／2,277，原有 571 份分數不變。1,684 份語法或依賴未支援，13 份相似度未通過，4 份 cfg 停用。兩組均在 Linux ARM64 上逐檔 Native AOT，建置失敗與 causes 均為 0。39 項測試、983 個斷言通過，bun check 通過 1,558 份檔案。

## 2026-12-28 · 整數運算巨集、結構模式與泛型方法

- [整數測試](output/rustc_codegen_gcc/tests/run/int.ts) 62.06%。區域巨集有自己的綁定與重複求值，須保留分支內的檢查次數、型別別名、列舉與作用域。[整數相容層](src/host-arithmetic.ts) 以 BigInt 在每個 Rust 運算邊界處理位寬，分別實作溢位旗標、環繞、飽和與可失敗運算，含帶符號除法及超出位寬的位移。
- [HIR 穩定雜湊實作](output/rustc_hir/src/stable_hash_impls.ts) 62.04%。以型別約束驗證方法參數，在宣告端解析鎖定相依套件的別名。忽略欄位保留獨立綁定，取出 opt_hash 後仍由輸入指紋執行 stable_hash。測試驗證三種接收者、原有參數、呼叫順序以及 None 的失敗行為。指紋與上下文本身尚須由呼叫端提供。
- ARM64、x64 目標設定各通過 578／2,277，原有 576 份分數不變。1,682 份語法或依賴未支援，13 份相似度不足，4 份 cfg 停用。兩組均在 Linux ARM64 上逐檔 Native AOT，建置失敗與 causes 均為 0。23 項測試、754 個斷言通過，bun check 通過 1,568 份檔案。

## 2026-12-28 · 跨 crate 分支、THIR 分類、UTF-8 掃描與屬性收集

- [Cranelift linkage](output/rustc_codegen_cranelift/src/linkage.ts) 61.39%。同名列舉從具名別名和 glob 各自解析。元組比對依來源順序處理有條件及無條件的重複鍵，保留數值為零的結果，僅在找不到匹配時格式化 panic。此表格只接受列舉常值及已綁定的布林值。查詢方法與欄位來自定義端，實際 TyCtxt 仍由外部傳入。
- [THIR 表達式分類](output/rustc_mir_build/src/builder/expr/category.ts) 61.90%。輸入 [ExprKind](output/rustc_middle/src/thir.variants.ExprKind.ts) 依原始宣告投影 51 種變體，保留 payload、泛型、私有別名和 Arc。檢查每個選項及元組項數，重複或不完整的分類會停止。測試執行所有分支，輸入投影不增加整檔數。
- [rustc_dump](output/rustc_attr_parsing/src/attributes/rustc_dump.ts) 65.97%、[debugger](output/rustc_attr_parsing/src/attributes/debugger.ts) 61.49%。支援收集多筆屬性的 trait 方法。薄向量要依原始名稱解析和鎖定套件身分確認。共用宣告要以整組實際使用者驗證。
- [來源掃描測試](output/rustc_span/src/analyze_source_file/tests.ts) 69.46%。[純量 UTF-8 掃描](output/rustc_span/src/analyze_source_file.scan.ts) 60.57%，SourceFile 合併片段 61.13%。換行和多位元組字元都按位元組位置記錄。實際編譯器與原始測試共用這條路徑，SIMD 與完整父模組仍未計入。另驗證整數索引圖的雙向鄰接表，鎖定套件下的 map 型別解析留待下一批。
- ARM64、x64 目標設定各通過 583／2,277，原有 578 份分數不變。1,677 份語法或依賴未支援，13 份相似度不足，4 份 cfg 停用。兩組均在 Linux ARM64 逐檔 Native AOT，建置失敗與 causes 均為 0。59 項測試、1,336 個斷言與 1,607 份檔案的 bun check 通過。另驗證編譯器、呼叫者及本批所有新增或變動的執行期檔案，共 24 個入口均為 0 causes。

## 2026-12-28 · 圖的鄰接表、Unicode 命名與匯入 lint

- [圖測試的 TestGraph](output/rustc_data_structures/src/graph/tests.ts) 60.02%。以分離的資料欄位和方法保留同名的 successors、predecessors。初次單獨驗證只解析到外部 FxHashMap 的名稱，實際鎖定套件後取得的是型別別名。兩者現均驗證來源身分，保留空桶、平行邊、迭代順序與整數鍵。
- [命名檢查測試](output/rustc_lint/src/nonstandard_style/tests.ts) 84.55%。[五個命名函式](output/rustc_lint/src/nonstandard_style.case.ts) 60.67%，不計父模組。大小寫與類別優先交給 Bun，titlecase 例外與 Rust core 的 Unicode 18 表比對。測試涵蓋多碼點、希臘 sigma、emoji 與空段落。連用 filter、map、reduce 的寫法有 5 個 causes，保留空值區別並以迭代實作 fold 後為 0。
- [匯入路徑 lint](output/rustc_lint/src/unqualified_local_imports.ts) 60.14%。核對可空值內兩欄的列舉變體、帶 guard 的 matches!、關鍵字替代模式與路徑前綴。保留原來的 HIR、關鍵字與診斷名稱空間。
- ARM64、x64 目標設定各通過 586／2,277，原有 583 份分數不變。1,674 份語法或依賴未支援，13 份相似度不足，4 份 cfg 停用。兩組均在 Linux ARM64 逐檔 Native AOT，建置失敗與 causes 均為 0。19 項測試、902 個斷言與 1,617 份檔案的 bun check 通過。編譯器、呼叫者及變更的執行期產物共 7 個入口均為 0 causes。

## 2026-12-28 · 圖走訪與跨模組 Debug 實作

- [圖走訪](output/rustc_data_structures/src/graph/iterate/mod.ts) 60.55%。保留帶標籤的迴圈、型別參數、可修改的堆疊頂端和訪問者。數值與物件用同一堆疊儲存時呼叫端曾出現 49 個 causes。將不同用途的儲存分開後，後序、深度優先、循環檢查及自訂訪問者皆可在 JIT 與 Native AOT 執行。限數字索引、布林標記、單位繼續值及可驗證順序的堆疊操作。
- [結構化 Debug](output/rustc_middle/src/traits/structural_impls.ts) 60.18%。直接轉 switch 僅 51.12%，改保留 match、write 與各個實作的泛型 fmt 方法。不同變體的欄位保留獨立位置，三個分支由列舉宣告決定解構方式。型別參數、其他 crate 的成員和 writer 都由輸入提供。巢狀實作與 ThinVec 直接傳遞首次寫入錯誤，在七個位置模擬失敗並檢查後續呼叫均未發生。
- ARM64、x64 目標設定各通過 588／2,277，原有 586 份分數不變。1,672 份語法或依賴未支援，13 份相似度不足，4 份 cfg 停用。兩組均在 Linux ARM64 逐檔 Native AOT，建置失敗與 causes 均為 0。22 項測試、556 個斷言和 1,632 份檔案的 bun check 通過。編譯器、格式化呼叫者及變更的產物共 5 個入口均為 0 causes。

## 2026-12-28 · 圖走訪測試、C 字串與屬性模式

- [走訪測試](output/rustc_data_structures/src/graph/iterate/tests.ts) 62.23%。[父模組的走訪入口](output/rustc_data_structures/src/graph/mod.traversal.ts) 只作為片段。[iterate](output/rustc_data_structures/src/graph/iterate/mod.ts) 補上跨模組消費者需要的 trait 型別匯出後為 60.11%。以翻譯的圖、迭代器與環路檢查共同執行測試。
- [C 字串](output/rustc_data_structures/src/small_c_str.ts) 60.30%，[測試](output/rustc_data_structures/src/small_c_str/tests.ts) 66.11%。以 UTF-8 位元組計算內嵌容量並包含結尾 NUL。保留內部 NUL 失敗與不可變借用語意，未推廣至一般 C 指標 ABI。預期 panic 的案例須由 Rust panic 觸發，其他 JS 錯誤直接向外傳遞。
- [non_exhaustive](output/rustc_attr_parsing/src/attributes/non_exhaustive.ts) 60.54%。檢查借用的替代模式是否共用同一綁定，保留兩層條件、any 短路及診斷標籤。另修正外部 crate 與葉節點同名時的路徑重複解析，分別測試有無 registry 的情況。
- ARM64、x64 目標設定各通過 592／2,277。1,668 份語法或依賴未支援，13 份相似度不足，4 份 cfg 停用。在 Linux ARM64 上逐檔進行 Native AOT，兩組的建置失敗與 causes 均為 0。1,653 份檔案的 bun check、13 個入口的 AOT 及 27 項相關測試通過。測試中的不可變 crate 索引改由同一組變異案例共用，保留每次獨立解析，已重跑先前超時的整份測試。

## 2026-12-28 · 設定檔、環境選項與診斷

- [建置設定檔](output/rustc_codegen_cranelift/build_system/config.ts) 61.95%。保留讀檔、逐行 map、filter、collect 與條件內的元組遮蔽。主機以 Bun.mmap 讀一般檔案並嚴格解碼 UTF-8，保留 BOM、尾端單獨 CR、空行與 Rust 空白字元規則。僅接受已驗證可完整消費的純轉換。
- [後端設定](output/rustc_codegen_cranelift/src/config.ts) 62.79%。同名介面與 namespace 承接欄位和關聯函式。保留環境變數的 Result 分支、空參數、內層迴圈及第一個錯誤。Bun.env 在 JS 讀取前可能已將無效的 OS 位元組換成 U+FFFD，因此目前支援範圍是 Unicode 環境字串。有效的替代字元與 emoji 照原樣保留。
- [profiling 測試](output/rustc_data_structures/src/profiling/tests.ts) 64.87%，[函式庫名稱測試](output/rustc_session/src/config/native_libs/tests.ts) 79.63%。Display 與連續 split_once 的私有來源分別以片段驗證。前者只在保證不失敗的字串目的地使用直接寫入，後者保留空段、缺值和內層綁定。
- [列舉內建函式 lint](output/rustc_lint/src/enum_intrinsics_non_enums.ts) 60.27%。使用固定位置解構參數，巨集展開的 lint_vec 方法由共用基底提供，原有六個呼叫端的相似度均提升。
- ARM64、x64 目標設定各通過 597／2,277。1,663 份語法或依賴未支援，13 份相似度不足，4 份 cfg 停用。在 Linux ARM64 上逐檔進行 Native AOT，兩組的建置失敗與 causes 均為 0。45 項測試、1,392 個斷言和 1,678 份檔案的 bun check 通過。19 個入口均為 0 causes。

## 2026-12-28 · 索引圖、集合鍵與跨模組參數

- [向量圖](output/rustc_data_structures/src/graph/vec_graph/mod.ts) 60.03%，[測試](output/rustc_data_structures/src/graph/vec_graph/tests.ts) 66.02%。常數泛型保留字面型別及執行期值。分開存放正、反向資料，以借用切片和 trait 呼叫驗證排序、平行邊與走訪順序。可能失敗的映射要依消費順序執行。
- [死碼分析狀態](output/rustc_middle/src/middle/dead_code.ts) 66.39%。從巨集展開解析 map、set 及其鍵，驗證單欄索引的 Copy、Eq、Hash，並核對底層查詢轉發。直接使用物件作為 JS Map 鍵會丟失值相等語意。改按索引值查詢，區分單值與向量儲存，並以具體的複製函式維持獨立游標和傳值。實際呼叫端從 14 個 AOT causes 降到 0。只接受已驗證的索引和唯讀查詢。
- [連結器測試](output/rustc_codegen_ssa/src/back/linker/tests.ts) 65.23%。參數緩衝與轉換器各自量測私有來源片段。涵蓋泛型 AsRef、OsStr 借用、條件與迴圈，目前限 Unicode 參數。整份連結器沒有列入完成數。
- [敘述檢查 lint](output/rustc_lint/src/map_unit_fn.ts) 61.54%。保留後置 helper、切片模式、TyKind 比對與 is_some_and。只將真正的缺值視為 None，合法的 0、false 和空字串仍會呼叫判定式。依 HIR 的欄位名稱選擇固定解構位置，實際呼叫端從 7 個 causes 降為 0。
- ARM64、x64 目標設定各通過 602／2,277，先前 597 份分數不變。1,658 份語法或依賴未支援，13 份相似度不足，4 份 cfg 停用。在 Linux ARM64 上逐檔進行 Native AOT，兩組的建置失敗與 causes 均為 0。33 項測試、1,247 個斷言及 1,702 份檔案的 bun check 通過。13 個入口均為 0 causes。

### 支配樹、無號整數進位與泛型配對

- [支配樹](output/rustc_data_structures/src/graph/dominators/mod.ts) 63.36%，[上游測試](output/rustc_data_structures/src/graph/dominators/tests.ts) 69.20%。保留可排序的索引及惰性走訪，另以移除節點後的可達性核對支配關係。首次改用實際類別時，有三個 MIR 模組仍在尋找舊的型別宣告。現在會核對來源、匯出及泛型界限後直接轉出同一個類別，三個模組已恢復。
- [進位轉換](output/rustc_data_structures/src/base_n.ts) 60.10%，[上游測試](output/rustc_data_structures/src/base_n/tests.ts) 60.35%。保留 trait 預設方法、ASCII 字母表及定長緩衝區。大整數以 bigint 運算，驗證各寬度最大值、2 到 64 進位輸出和標準庫支援的 2 到 36 進位解析。只在已驗證的陣列位置及長度轉為 JS number。
- [整數溢位](output/rustc_serialize/src/int_overflow.ts) 60.27%。逐一驗證巨集實作的有號、無號和指標寬度，依 debug_assertions 區分檢查與環繞算術。
- [泛型參數](output/rustc_type_ir/src/generic_arg.ts) 60.43%，[不透明型別鍵](output/rustc_type_ir/src/opaque_ty.ts) 60.52%。保留單欄建構子、Eq 與 zip 的惰性，確認兩側長度不同時的消費次序。驗證借用來源與實際 trait 關係。
- ARM64、x64 目標設定各通過 609／2,277，原有 602 份的分數未變。1,652 份尚未支援、12 份相似度不足、4 份 cfg 停用。Linux ARM64 主機兩組逐檔建置失敗與 AOT causes 均為 0。嚴格檢查 1,734 份，44 項測試共 15,477 個斷言，另測 15 個 Native 入口均為 0 causes。

### Unicode 編輯距離、符號索引與敘述 lint

- [編輯距離](output/rustc_span/src/edit_distance.ts) 61.84%，[原始測試](output/rustc_span/src/edit_distance/tests.ts) 74.49%。依 Unicode 純量逐字比較，保留相鄰位置交換、距離上限和同分選擇順序。用獨立矩陣核對三列滾動計算。符號表支援同步工作階段，作用域退出或丟出例外時都釋放，尚未涵蓋完整的巨集衛生機制。
- [標準符號索引](output/rustc_attr_ir/src/canonical_symbols.ts) 60.24%。按來源驗證型別與索引，以值相等的鍵存取 FxIndexMap，保留插入次序。
- [多餘分號](output/rustc_lint/src/redundant_semicolon.ts) 60.28%。保留 lint 宣告巨集呼叫及跨敘述的狀態，測試連續空敘述、虛擬位置和取走 Option 後重設的行為。
- ARM64、x64 目標設定各通過 613／2,277，原有 609 份分數未變。1,648 份尚未支援、12 份相似度不足、4 份 cfg 停用。Linux ARM64 主機兩組逐檔建置失敗和 AOT causes 均為 0。嚴格檢查 1,759 份，25 項測試共 2,476 個斷言，另測 13 個 Native 入口均為 0 causes。

### 連結圖、Unicode 註解與屬性回呼

- [連結圖](output/rustc_data_structures/src/graph/linked_graph/mod.ts) 60.09%，[原始測試](output/rustc_data_structures/src/graph/linked_graph/tests.ts) 78.76%。保留逐次讀取下一條邊的惰性及走訪先後順序。不同型別的回呼共用一個呼叫點曾造成 17 個 AOT causes，改用每次一項的原生陣列映射，實際呼叫端回到 0。
- [註解](output/rustc_ast/src/util/comments.ts) 63.73%，[原始測試](output/rustc_ast/src/util/comments/tests.ts) 67.70%。保留分行、縮排、UTF-8 與 emoji，使用同步 FnOnce 作用域，失敗時也釋放符號表。
- [屬性回呼](output/rustc_attr_parsing/src/attributes/confusables.ts) 60.99%。用父模組中已驗證的泛型包裝實作找出共用的 trait，支援初始化狀態、累加 ThinVec、第一次出現的位置與 finalize。只在純欄位讀取且型別可複製時將 get_or_insert 寫成空值指派。具名欄位的建構子和元組分開，實際呼叫端從 2 個 AOT causes 降為 0。
- [非同步閉包](output/rustc_lint/src/async_closures.ts) 60.65%。驗證 HIR 內的閉包模式、診斷與輔助診斷欄位。
- ARM64、x64 目標設定各通過 619／2,277，原有 613 份分數未變。1,642 份尚未支援、12 份相似度不足、4 份 cfg 停用。Linux ARM64 主機兩組逐檔建置失敗和 AOT causes 均為 0。嚴格檢查 1,793 份，44 項測試通過，含更新後的 trait 證明測試和獨立重跑的逾時測試，另測 20 個 Native 入口均為 0 causes。

### 外部 crate 參數、C 入口與 UTF-8 錯誤位置

- [外部 crate 參數](output/rustc_session/src/config/externs.ts) 62.92%，[原始測試](output/rustc_session/src/config/externs/tests.ts) 69.74%。保留分割順序、診斷取消和 Unicode 路徑，支援此解析函式不代表 CLI 已連上完整的 `--extern`。另完成[功能開關測試](output/rustc_feature/src/tests.ts) 74.51%，區分翻譯時的 option_env! 與執行時注入的環境讀取。
- 私有 C 入口在沒有其他呼叫者時可用 `extern("C", function main(...){...})`。依 extern crate、glob、實際函式和 ABI 宣告產生具名匯入。公開或被引用的入口保留可存取的函式。原有 5 份低於門檻的輸入現在達 60.67% 到 64.98%。兩種執行模式下，[slice](output/rustc_codegen_gcc/tests/run/slice.ts) 印 5，[tuple](output/rustc_codegen_gcc/tests/run/tuple.ts) 印 3，[custom_abort](output/rustc_codegen_gcc/tests/run/custom_abort.ts) 以 42 結束，兩個內建中止範例均收到 SIGABRT。三個極短入口仍未達標。
- [UTF-8 字面值檢查](output/rustc_lint/src/invalid_from_utf8.ts) 60.29%，[原始借用檢查](output/rustc_lint/src/raw_borrows_via_references.ts) 62.64%。正常解碼使用 TextDecoder，失敗時才查找正確的位元組位置，分辨截斷、錯誤接續碼和超出 Unicode 範圍的序列。檢查指標同一性及位置判定的短路次序。
- ARM64、x64 目標設定各通過 629／2,277，原有 619 份分數未變。1,637 份尚未支援、7 份相似度不足、4 份 cfg 停用。Linux ARM64 主機兩組逐檔建置失敗和 AOT causes 均為 0。嚴格檢查 1,830 份，47 項測試共 1,717 個斷言，另測 22 個 Native 入口均為 0 causes。

### 版本巨集、巢狀比對與多個 lint 回呼

- [版本巨集](output/rustc_macros/src/current_version.ts) 60.79%，[版本宣告](output/rustc_ast/src/attr/version.ts) 60.09%。檢查 CFG_RELEASE、巨集來源、轉送路徑和展開結果。當型別提供者改為已翻譯的類別時，曾有 21 份舊譯文失去連結。現在會核對欄位順序、位寬、可見性和實際匯出，再轉送同一個類別。只涵蓋已驗證的 token 與引號展開。
- [巢狀查表](output/rustc_codegen_gcc/src/intrinsic/old_archs.ts) 73.30%。測試 8 個架構分支的 1,353 項字串及找不到時的提早返回。長字串的 Myers 位元向量改用帶進位的 32 位元區塊，沿用 Unicode 純量、相同編輯距離與門檻。舊版與新版對此檔分數相同，另比對 1,200 組隨機字串與不同區塊邊界。
- [展開屬性](output/rustc_attr_parsing/src/attributes/unroll.ts) 60.25%。保留可失敗的整數轉換、後綴檢查和短路順序。原生錯誤類別繼承曾令實際呼叫端出現 1 個 unknown-callee，改用符合 Rust 錯誤介面的值後回到 0。另支援[多個 lint 回呼](output/rustc_lint/src/traits.ts) 65.23% 和[外部函式回傳檢查](output/rustc_lint/src/c_void_returns.ts) 60.40%。
- MIR 走訪測試在獨立環境通過，帶入鎖定的 thin-vec 後尚未連結，未列入這批成果。
- ARM64、x64 目標設定各通過 635／2,277，原有 629 份分數未變。1,631 份尚未支援、7 份相似度不足、4 份 cfg 停用。Linux ARM64 主機兩組逐檔建置失敗和 AOT causes 均為 0。嚴格檢查 1,867 份，44 項測試共 1,434 個斷言，另測 23 個 Native 入口均為 0 causes。

### MIR 走訪、位置索引與列舉巨集

- [蒐集區域變數的使用位置](output/rustc_borrowck/src/diagnostics/find_all_local_uses.ts) 61.37%。獨立解析時取得 thin_vec，帶入鎖定檔後取得帶有套件版本的 thin-vec。現在查核容器實際來源，兩種方式都能連結。沿用預設走訪與可覆寫的回呼，按 Rust 的次序記錄位置。走訪器與 MIR 型別仍屬投影，不另計完整檔案。
- [資料流索引](output/rustc_mir_dataflow/src/points.ts) 64.26%，[Polonius 索引](output/rustc_borrowck/src/polonius/legacy/location.ts) 61.17%。依實際 newtype_index! 展開驗證型別，測試空區塊、陳述式和終結點的雙向查詢，另檢查 tracing 開啟時的實際呼叫端。
- [列舉巨集](output/rustc_session/src/macros.ts) 62.56%。同一個名字可各自代表 trait 和派生巨集。使用 PrintKind、PrintCategory 的輸入檢查別名匯入、明確判別值與拒絕帶資料的變體。
- ARM64、x64 目標設定各通過 639／2,277，原有 635 份分數未變。1,627 份尚未支援、7 份相似度不足、4 份 cfg 停用。Linux ARM64 主機兩組逐檔建置失敗和 AOT causes 均為 0。嚴格檢查 1,888 份，26 項測試共 715 個斷言，另測 21 個 Native 入口均為 0 causes。

### 借用迭代器、索引範圍與清理順序

- [指令集屬性](output/rustc_attr_parsing/src/attributes/instruction_set.ts) 67.30%。保留輸入迭代器的 next 呼叫及巢狀比對，核對共享解參照後的欄位、實際錯誤型別、Display 參數與診斷位置。直接傳 JS 迭代器或產生器，實際呼叫端分別有 5、6 個 AOT causes。改用 Rust 的 Option 回傳契約後歸零。以含「測試🦀」的輸入檢查位置和讀取次數。
- [索引向量測試](output/rustc_index/src/vec/tests.ts) 62.73%。從 newtype_index! 的上限及實際展開檢查範圍與步進，巢狀 Option 先使用尚未分配的判別值，再計算明確標籤需要的空間。
- [展開期間的清理](output/rustc_codegen_gcc/tests/run/unwind_through_cleanups.ts) 60.61%。用 using 和 Symbol.dispose 處理離開作用域與例外展開的反向清理，核對正常返回及 panic 的順序。保留 inline 屬性提示，Bun 自行決定是否內聯。
- ARM64、x64 目標設定各通過 642／2,277，原有 639 份分數未變。1,624 份尚未支援、7 份相似度不足、4 份 cfg 停用。Linux ARM64 主機兩組逐檔建置失敗和 AOT causes 均為 0。嚴格檢查 1,902 份，另測 15 個 Native 入口均為 0 causes。
- 17 個測試檔的 40 項測試皆通過。其中借用參數的完整比對在整樹稽核期間逾時，保留原本 60 秒上限，單獨重跑約 25 秒通過。

### 完整 UTF-8 掃描、LEB128 與跨模組走訪

- [原始碼掃描](output/rustc_span/src/analyze_source_file.ts) 63.62%。現在 SourceFile 和上游掃描測試均可直接呼叫整檔的函式，整樹不再需要舊的 scan.ts 投影。孤立翻譯缺少父模組時仍能使用已驗證的純量片段。保留 cfg_select! 的選擇順序、純量尾段及所有行註解。以 Bun 型別化陣列實作 16 位元組的 SSE2、LSX 遮罩操作，未量測硬體 SIMD 效能。兩個 Rust 目標的產物只有[功能判斷](output/rustc_span/src/analyze_source_file.features.ts)不同。
- 實際解析器使用陣列解構回傳值時有 2 個 AOT causes。改用具名元組欄位 _0 和 _1，保留原來的迭代方式後歸零。測試 UTF-8 多位元組字元、emoji、混合換行以及不同區塊邊界。LSX 僅在測試中選擇該分支，CLI 的目標仍為 ARM64 和 x64。
- [LEB128](output/rustc_serialize/src/leb128.ts) 60.17%，[上游測試](output/rustc_serialize/src/leb128/tests.ts) 63.25%。覆蓋有號與無號整數、邊界、截斷和溢位，opaque 的位元組操作仍是投影。[區域變數使用鏈](output/rustc_borrowck/src/type_check/liveness/local_use_map.ts) 60.80%，連結 MIR 的走訪、位置索引與可暫停的後繼節點迭代。
- [執行緒池展開](output/rustc_thread_pool/src/unwind.ts) 60.14%。以 using 配合反向釋放，檢查成功回傳、失敗和預期的中止訊號。只驗證支援的 panic 載荷，跨 Worker 傳輸尚未涵蓋。
- ARM64、x64 目標設定各通過 647／2,277，原有 642 份全部保留，其中清理測試提高到 61.20%。1,619 份尚未支援、7 份相似度不足、4 份 cfg 停用。Linux ARM64 主機兩組逐檔建置失敗和 AOT causes 均為 0。嚴格檢查 1,926 份，54 項測試共 1,228 個斷言，另測 20 個 Native 入口均為 0 causes。11 個範例分別用 JIT 和單一執行檔產生 TS 和 LLVM IR，每個範例同格式均逐位元組一致。hello 的 IR 經 Clang 連結後與 TS 執行輸出均為「Hello, 測試🦀!」。

### 走訪、診斷與建置工具的跨模組驗證

- [覆蓋率計數](output/rustc_mir_transform/src/coverage/counters/node_flow.ts) 63.67%，[測試](output/rustc_mir_transform/src/coverage/counters/node_flow/tests.ts) 60.51%。保留圖上的優先順序、索引歸併、計數器溢位與發生錯誤時的中止點。索引資料的局部投影另計。
- [S390x](output/rustc_target/src/callconv/s390x.ts) 62.81%。支援可變的值接收者、複製參數、重複判斷判別值及巢狀模式。直接取出迴圈中被重新賦值的聯集資料會留下 1 個 AOT cause，改在對應分支解構欄位後歸零。
- [借用檢查的診斷](output/rustc_borrowck/src/session_diagnostics.ts) 60.11%。實作診斷回呼、多重位置標記及追蹤呼叫端的輸入合約。
- [Windows 資源](output/rustc_windows_rc/src/lib.ts) 74.65%，兩個建置程式 [driver](output/rustc_driver/build.ts) 74.73% 和 [rustc](output/rustc/build.ts) 80.88%。用 Bun 執行依序寫檔和呼叫外部程式，驗證連結參數、失敗時的停止點及含 emoji 的路徑。Android 的 llvm-rc 會把開頭的 `/data` 當成 `/D` 定義，測試改傳相對 OUT_DIR 後能驗證實際的 .res 位元組。相容層仍逐項傳遞原始引數。此處尚未在 Windows 主機驗證。
- [UTF-8 掃描器](output/rustc_span/src/analyze_source_file.ts) 的 x64 設定單獨稽核有 0 causes，接到保留行首陣列的 SourceFile 時出現 2 個。先計算位元組位置再呼叫原來的 push，原始分 62.56%，完整編譯器、解析器及包含 SSE2、LSX 的回歸測試均歸零。
- 純 Bun 以 Linux ARM64、x64 為 Rust 目標設定，分別通過 654／2,277 份，原有 647 份全數保留。尚有 1,612 份待支援、7 份相似度不足、4 份 cfg 未啟用。兩種設定的 AOT 都在 ARM64 主機上執行。

### 串流游標、巨集追蹤與連結器路徑

- [trace_macros](output/rustc_builtin_macros/src/trace_macros.ts) 60.33%。由權杖串流的實際游標讀取引數，沿用 Parser、Session 及展開環境。測試開關、空輸入、多餘及巢狀權杖、UTF-8 與 emoji。共享的空串流不得被其他游標改動。AST、權杖和展開環境的局部投影不列入整檔。
- [rpath](output/rustc_codegen_ssa/src/back/rpath.ts) 60.09%，[測試](output/rustc_codegen_ssa/src/back/rpath/tests.ts) 60.78%。保留映射順序、去重順序及 GNU、Darwin 旗標。實際檔案系統邊界使用 Bun 的 POSIX 主機能力，測試符號連結、缺失路徑中的 `..`、空白與 emoji。驗證旗標文字不代表已在所有目標平台執行連結。
- ARM64、x64 設定各有 657／2,277 份通過，原有 654 份分數未變。兩者的 1,609 份仍待支援，7 份相似度不足，4 份 cfg 未啟用。11 個範例的 JIT 和 Native CLI 都能輸出 TS 與 LLVM IR，逐檔比較相同格式的產物一致。透過 clang 執行 Hello World 與執行其 TS 的結果一致。

### 索引走訪、委派診斷、建置腳本與 PowerPC

- [常數求值計數器](output/rustc_mir_transform/src/ctfe_limit.ts) 62.42%。透過已解析的父模組讀取行內模組的型別別名，確認索引、後繼迭代器與支配關係。對同一批節點先篩選再借用可變儲存，保留呼叫、尾呼叫的短路判斷、迴圈回邊與原始位置。測試使用翻譯後的支配關係演算法和實際的陳述式建構函式，分析快取與後繼集合由輸入提供。僅限已核對所有參數的 skip 追蹤形式。
- 單檔 AOT 已歸零，接入實際呼叫者曾有 57 個 causes。由於鍵與節點型別不同，改成兩個回呼參數仍剩 1 個。保留原本元組解構，在查表時同時驗證鍵的範圍和無號整數表示，再以無號鍵存取，完整呼叫者歸零。尚未支援的存取路徑會拒絕翻譯。
- [委派目標檢查](output/rustc_passes/src/delegation.ts) 60.53%。保留查詢輸入合約、依插入順序彙整的群組、延遲建立的 entry 及第一個主要位置。
- [效能資料過濾](output/rustc_codegen_cranelift/scripts/filter_profile.ts) 70.83%，[掃描追蹤檔案](output/rustc_codegen_cranelift/build_system/todo.ts) 62.02%。以 Bun 和內建檔案 API 保留 UTF-8 位元組切片、逐行處理、截斷舊內容、寫入順序、關閉資源與失敗狀態。測試建立臨時 Git 儲存庫，涵蓋 emoji 檔名、未追蹤檔案、空檔及無效 UTF-8。系統錯誤的細部文字會隨主機變化。
- [PowerPC](output/rustc_target/src/callconv/powerpc.ts) 63.46%。驗證巢狀替代模式、可選值只讀一次，以及格式化失敗訊息。外部型別的 Debug 輸出保留變體、欄位和巢狀資料，尚未逐字重現自訂 Rust Debug。
- ARM64、x64 設定各通過 662／2,277，保留原有 657 份與分數。1,604 份待支援、7 份相似度不足、4 份 cfg 未啟用。原生 Termux 和 Linux PRoot 均已測試，主機 CPU 皆為 ARM64。

### Unicode 詞法表、資料流走訪與 WebAssembly 呼叫慣例

- [Unicode 近似字元](output/rustc_parse/src/lexer/unicode_chars.ts) 86.20%。靜態表保留 265 筆字元、替代 token 與診斷資料。用 UTF-8 位元組偏移檢查引號、重複字元、emoji 和非零來源起點。診斷資料投影 69.26%，仍需接入完整診斷輸出與主詞法器的未知字元分支。
- [資料流走訪](output/rustc_mir_dataflow/src/framework/visitor.ts) 68.73%。透過來源索引取得起始區塊，走訪迴圈遇到重複邊仍只計一次，並為每個區塊複製分析狀態。使用的前序走訪與可達性投影 60.05%，沒有把整份 traversal.rs 加進整檔數。
- [WebAssembly 呼叫慣例](output/rustc_target/src/callconv/wasm.ts) 60.22%。跨模組追蹤暫存器轉換與列舉別名，保留負載中的同名 tag 欄位。測試涵蓋遞迴 Option、索引和多層列舉，其他後端繼續使用來源宣告的 Reg。
- Linux ARM64、x64 設定各有 665／2,277 份通過，保留前批 662 份。1,601 份仍未支援，7 份相似度不足，4 份 cfg 未啟用。兩份逐檔稽核的建置失敗與 AOT causes 都是 0。原生 Termux 通過 83 項測試，PRoot 通過 40 項，嚴格檢查 2,018 份檔案，11 個範例的 JIT 與 Native 輸出一致。

### 同一作用域的 include! 與 MIR 資料流游標

- [GCC 指令對照](output/rustc_codegen_gcc/src/intrinsic/archs.ts) 原始 79.04%。巨集展開先確認 cfg 啟用的引入來源與同一作用域，保留舊對照函式的前置查詢。測試走過新舊表的 10,168 筆有效規則以及 52 筆停用規則。原始表內的註解不會變成可執行規則。舊表現在也保留回傳字串的靜態生命週期。這項進度未涵蓋整個 GCC 後端。
- [MIR 資料流游標](output/rustc_mir_dataflow/src/framework/cursor.ts) 原始 60.28%。按原始方向比較 effect 和位置的先後，再決定要重設狀態或只套用中間的步驟。Effect 與 EffectIndex 投影 70.59%，Analysis 的預設方法 67.39%。相同名稱的 enum 和 namespace 合併會產生 2 個 computed-name，改以獨立索引函式保留方法名。相容層的 Ordering 以常數物件和聯集型別共用原始三個比較值。
- 兩個 Linux 目標設定各 667／2,277 份通過，保留前批 665 份。另有 1,599 份待支援，7 份相似度不足，4 份 cfg 未啟用。建置失敗和 AOT causes 皆為 0。原生 Termux 和 PRoot 各通過 38 項測試、2,493 次斷言，PRoot 嚴格檢查 2,032 份檔案，11 個範例再次比對一致。

### Option 提早結束、屬性搜尋、資料流結果與 ARM 呼叫慣例

- [屬性剖析](output/rustc_attr_parsing/src/attributes/lint_helpers.ts) 原始 63.58%。`try` 內的 `?` 只結束當前區塊。固定長度的切片解構先確認長度，後續同名綁定保留作用域，`let Some((…)) … else` 走原本的錯誤路徑。辨識已驗證的 PartialEq 宣告後保留物件的 `eq` 呼叫。測試包含同名、來源偏移不同、巨集語境相同或不同的識別字，成功時仍回傳原始兩個值。
- `find_attr!` 先解析來源規則與具名列舉。沿用巨集原本的迴圈、判別和提早跳出，忽略未解析的種類。單檔 AOT 是 0，實際呼叫端最初出現 10 個 causes。拆開外層與內層負載、區別單元和資料變體、對多欄位記錄使用 fields 後歸零。全改為 fields 曾使共用 Target 投影降至 59.56%，因此保留單一純量欄位原寫法。
- [資料流結果](output/rustc_mir_dataflow/src/framework/results.ts) 61.67%。確認關聯型別和擁有資料的建構方法後，直接交給已翻譯的 ResultsCursor。
- [ARM 呼叫慣例](output/rustc_target/src/callconv/arm.ts) 60.69%。保留區域列舉、借用接收者、Result 與 Option 鏈。TyAndLayout 的投影保留原本的 where 限制，60.16%，錯誤接收者會被嚴格檢查拒絕。尚未翻譯的配置查詢仍由輸入合約提供，沒有把方法簽章算成額外整檔。
- Linux ARM64、x64 設定各 670／2,277，原有 667 份均保留且分數相同。1,596 份待支援，7 份相似度不足，4 份 cfg 未啟用。兩邊建置失敗和 AOT causes 都是 0。Termux 相關測試 72 項，PRoot 24 項，嚴格檢查 2,048 份，11 個範例 JIT 和 Native 輸出一致。

### 符號索引、雙向資料流與單檔執行

- [符號索引測試](output/rustc_span/src/symbol/tests.ts) 原始 61.32%。沿用已解析的程序巨集展開和索引上限，載入實際 CFG_RELEASE 下的 2,469 個預填項。驗證同一 session 內文字和原始位元組共用索引、跨 session 隔離、重複值、無效 UTF-8 和 emoji。Interner 投影 79.01%，session 投影 60.27%，兩個提供者的整檔仍待處理。
- [資料流方向](output/rustc_mir_dataflow/src/framework/direction.ts) 65.82%。同一個呼叫端交替使用正向和反向實作時，分別綁定的方法會讓 AOT 出現 many-functions。現在依來源 IS_FORWARD 決定分派，保留兩種方向的實作，實測五種邊、走訪順序、錯誤路徑及游標互通。SwitchTargetIndex 投影 62.50%。
- 獨立 TS 原先把 Option.ok_or_else 的回傳型別引到相對路徑 ./compat，檔案搬走就會無法建置。現在單檔內嵌的標準庫與相容層共用同一份 Result 聯集。測試在空目錄用 JIT 和 Native 重跑，另檢查成功值 0 和 None 的回呼次數。
- ARM64、x64 各 672／2,277 份通過，前批 670 份及分數全部保留。另有 1,594 份待支援，7 份相似度不足，4 份 cfg 未啟用，兩份稽核均無建置失敗或 AOT causes。原生 Termux 與 PRoot 各通過 29 項測試，PRoot 嚴格檢查 2,063 份檔案，11 個範例的輸出一致。

### 語言項目、Cranelift 建置工具與空方法

- [語言項目表](output/rustc_attr_ir/src/lang_items.ts) 原始 63.87%。從巨集宣告及展開取得 251 筆資料，保留數值列舉、依名稱反查、逐筆迭代、getter、目標和泛型數量。DefId 依兩個欄位比對。這裡使用的編解碼與穩定雜湊衍生標記仍只有型別資訊。
- [建置工具](output/rustc_codegen_cranelift/build_system/utils.ts) 60.53%，[後端建置](output/rustc_codegen_cranelift/build_system/build_backend.ts) 79.25%。用 Bun 執行原命令的參數與環境操作，作用域退出和錯誤路徑都釋放分組狀態。原子旗標的靜態實例限同一個 Bun 執行環境，尚無跨 Worker 共用或完整的 Rust panic 呼叫位置。
- Android 原生環境建立硬連結會回報 EACCES，上游此時改為複製。測試先在相同目錄嘗試連結，再檢查檔案內容和 inode。無效 UTF-8 檔名直接拒絕，避免把替代字元當成實際路徑。空方法的 trait 實作保留原本接收者型別，包含借用和元組。
- Linux arm64、x64 各 675／2,277 份通過，前批 672 份和分數全數保留。另有 1,591 份待支援、7 份低於相似度門檻、4 份 cfg 未啟用，整檔建置失敗和 causes 都是 0。獨立的 parser 片段呼叫端在完整測試出現 3 個 causes，另行追蹤，不列入整檔數。

### 診斷建構、詞法預期集合與 MIR 投影鏈

- [手寫診斷方法](output/rustc_passes/src/diagnostics.ts) 原始 63.64%。解析有條件的訊息賦值、借用迴圈和帶守衛的 Option。先確認來源巨集、方法簽章、錯誤碼和參數名稱，再由宣告翻譯器補齊欄位型別，包括空的具名結構和 crate 內部的列舉匯入。[診斷狀態](output/rustc_errors/src/diagnostic.state.ts) 保留方法間的委派與原始具名分組。測試驗證了 E0601 的訊息樣板、參數、順序、主要範圍和附註，尚未整合成 CLI 的完整診斷與文字排版。
- [預期詞元集合](output/rustc_parse/src/parser/token_type.ts) 63.59%。數字列舉有 114 個成員，依巨集規則順序建立 107 種配對。例子中 `exp!(Pin)` 第一條規則對應 `KwMut`，完整翻譯保留 `exp.Pin()` 呼叫並回傳新物件。上游的 `from_u32` 與 `is_keyword` 缺少 SymPin 和 SymBikeshed 分支，沿用原本的 panic。既有 parser 片段的 API 保持相容。
- [還原解參照鏈](output/rustc_mir_dataflow/src/un_derefer.ts) 61.28%。從 map 移出舊鏈並保留最後一個位置，迭代借用切片時區分記錄和元素兩種陣列。JIT 和 Native AOT 都測過多層投影、空切片及越界。
- arm64、x64 各 678／2,277 份通過，前批 675 份分數不變。另有 1,588 份待支援、7 份低於相似度門檻、4 份 cfg 未啟用。整檔建置失敗、AOT causes 都是 0。片段和其輔助模組不重複計數。

### 呼叫慣例名稱、詞元流測試和 parser 的 Native AOT

- [標準化 ABI](output/rustc_abi/src/canon_abi.ts) 原始 60.47%。逐一核對 23 種呼叫慣例，由宣告式巨集的展開產生名稱表，保留有資料的變體及格式化失敗傳遞。只涵蓋預設字串顯示，未增加欄寬或填補規則。`ExternAbi.as_str` 是輔助投影。
- [TokenStream 迭代測試](output/rustc_ast/src/tokenstream/tests.ts) 63.16%。沿用真正的 `token_alone`、`iter` 與 `size_hint`。單一私有測試在直接執行時啟動，匯入模組不會觸發測試。元組上下界用 Bun.deepEquals 比較，錯誤上界也會使斷言失敗。
- **已解決**　完整測試曾有 1,559／1,560 項通過。單獨編譯 parser 呼叫端時，Bun 無法辨識優先序上界的兩次讀取及詞元欄位，共 3 個 causes。現在遞迴呼叫共用同一個上界類別，進入比較前確認數值，並區分單欄位與其他形狀。巨集編譯與比對兩邊都先辨認 lexer 產生的 Triple，再比對 DocComment。只改其中一端，其他入口仍會出現 causes。
- 兩個 Linux 目標設定各通過 680／2,277 份，先前 678 份及分數均保留。另有 1,586 份待支援、7 份相似度不足、4 份 cfg 未啟用。建置失敗和整檔 AOT causes 皆為 0。原生 Termux 的 136 個編譯器與呼叫端入口也都為 0 causes。

### 跨 crate 測試委派、語言項目和 MIR 最佳化

- [測試入口](output/rustc_middle/src/tests.ts) 原始 60.87%。只有直接執行測試時才載入外部 crate。從上游擷取公開函式的實際內容，保留 Windows DLL 測試中原來的空函式。測試另以有輸出的函式核對載入順序，拒絕私有、帶參數及含額外運算的委派。
- [語言項目查詢](output/rustc_middle/src/middle/lang_items.ts) 60.49%。從原始列舉和查詢方法取得同步、非同步閉包對應的 trait。測試涵蓋缺項、反向查詢、panic 策略與發出致命診斷。
- [合併 return 終止區塊](output/rustc_mir_transform/src/multiple_return_terminators.ts) 60.55%。沿用真正的 DFS 走訪和移除死區塊的投影，對映舊索引並更新快取。[切片長度](output/rustc_mir_transform/src/lower_slice_len.ts) 60.23%。只有符合條件的呼叫才會改成一元運算。直接讀取混合 payload 時，Bun 曾無法判定節點型別。區分二元組與帶標記的列舉後，呼叫端讀取 tag 和資料都能達到 0 causes。
- 原生 Termux 重跑上一批完整測試，1,571 項全過，共 132,323 次斷言。這批 Linux arm64、x64 設定各 684／2,277 份通過，原有 680 份的分數不變。1,582 份待支援，7 份相似度不足，4 份 cfg 未啟用。測試函式、區塊簡化和 MIR 型別投影均不另計。

### ABI 字串、區間合併與字串程序巨集

- [ABI 名稱測試](output/rustc_abi/src/extern_abi/tests.ts) 原始 61.61%。沿用上游列舉展開和字串表，檢查 40 個變體、反向解析失敗及 UTF-8 位元組順序。查表方法的投影另查相似度。
- [區間集合](output/rustc_data_structures/src/range_set.ts) 60.45%。保留端點、延遲走訪、二分搜尋和合併順序。直接把不同 JS 類別混入同一個泛型呼叫端，Bun 曾報 28 個原因。交錯使用 Size 和帶位寬整數時，由 MetricFamily.of 提供同一組強型別操作，兩種端點無法互換。直接混入任意新類別尚無通用保證。
- [單字串程序巨集](output/rustc_macros/src/diagnostics/msg_macro.ts) 62.84%。核對鎖定的 syn 解析分支、引號巨集、原始字串和訊息驗證方法。保留允許大寫的詞彙、診斷順序與欄位資訊。完整翻譯器的詞法器在這個呼叫端原有 30 個原因。限制輸入為 syn 的單一字串、明確使用 Span 且在兩個回傳路徑都保留 TokenStream 轉換後達到 0。這個介面只提供字串詞元、來源欄和診斷，不含完整程序巨集衛生。
- 雙 cfg 各通過 687／2,277 份，前批 684 份皆保留原分。其餘 1,579 份待支援、7 份未過相似度、4 份未啟用。部分訊息方法、字串查表和其他投影未計入整檔。

### 依呼叫位置展開巨集、弱語言項目和覆蓋率

- [edition 分派](output/rustc_builtin_macros/src/edition_panic.ts) 原始 65.23%。巨集有內部不穩定特性許可時，回溯呼叫位置，依遇到的第一個有效 edition 選擇 panic 和 unreachable 的入口。由呼叫端的 ExtCtxt 提供衛生和路徑建構，沿用翻譯後的 TokenStream、表達式和 MacEager。
- **已解決**　把符號改成動態字典會讓編譯器多 3 個 AOT causes。從上游符號表選出成對的 edition 名稱，保留靜態常數、bool 和 Ident 的實例方法，符號片段為 60.03%。實測 2015、2018、2021、2024 和未來版本及巢狀呼叫，呼叫端和編譯器均為 0。
- [弱語言項目](output/rustc_resolve/src/late/weak_lang_items.ts) 61.48%。由實際匹配的規則展開 static，含引入的片段 61.90%。訊息、說明和附註用字串常值型別約束，呼叫端的診斷介面提供實際模板及發送方法。[覆蓋率](output/rustc_mir_transform/src/coverage/from_mir.ts) 60.62%，保留走訪順序、具名資料和 HirId 的兩個索引，輸入圖提供 iter_enumerated。
- [Apple 工具測試](output/rustc_codegen_ssa/src/back/apple/tests.ts) 63.44%。保留非 macOS 的四個 ignore，另用受控 PATH 驗證五項呼叫、Unix 位元組路徑與失敗分支。未預期錯誤的 Debug 內容用 JSON 顯示，尚未比對真實 macOS 上的工具輸出。
- 兩組設定各通過 691／2,277。687 份舊檔及分數全部保留，另有 1,575 份待支援、7 份相似度不足、4 份 cfg 未啟用。符號表、工具方法、弱項目 static 和輸入宣告均不另計。

### 連結符號、屬性建構、查詢與計時

- [Cranelift 的註冊表](output/rustc_codegen_cranelift/src/compiler_builtins.ts) 依 cfg 選出比較回傳值。arm64 用 I32，相似度 69.95%，x64 用 I64，相似度 70.01%。重播鎖定版本的純量型別表，核對 98 個 C 符號的參數、回傳值和順序，再向呼叫端提供的連結器註冊位址。只驗到符號註冊，尚未用這張表執行完整的 Cranelift JIT。
- [合成屬性](output/rustc_attr_parsing/src/synthetic.ts) 62.06%，[建構函式](output/rustc_attr_parsing/src/generated.ts) 60.53%。借用的 CfgEntry 先 clone 再改 span。穩定性等級與文件屬性預設值片段各為 61.82% 和 61.27%，均不計入整檔。
- [生命週期條件](output/rustc_hir_analysis/src/outlives/dump.ts) 61.80%，字串排序依 Unicode 純量值。[文件項目查詢](output/rustc_passes/src/fake_doc_items.ts) 66.87%。直接把預設函式與註冊回呼寫入同一欄位有 9 個 AOT causes。分開保存兩者並保留原註冊語句後歸零。
- [診斷計時](output/rustc_errors/src/timings.ts) 61.14%。用單調時鐘讀微秒，以 using 和 Symbol.dispose 在正常及例外出口釋放。Lock 對應單一 worker 內的同步借用，會拒絕重入，尚未支援跨 worker 共享。
- 雙設定各有 697／2,277 通過，舊的 691 份全部保留。另有 1,569 份待支援，7 份低於門檻，4 份由 cfg 停用。

### 從詞元流取出閉包、項目、lint 預期和搜尋路徑

- [閉包](output/rustc_builtin_macros/src/iter.ts) 62.39%，[約束項目](output/rustc_builtin_macros/src/test_binder_constraints.ts) 61.32%。解析器、項目建構及診斷由傳入的 ExtCtxt 提供，成功與失敗分別交給 MacEager 和 DummyResult。閉包覆寫 coroutine marker，記住原 span。空參數和多餘詞元依上游位置發出診斷。這兩個模組能獨立呼叫，CLI 尚未接入對應巨集的完整語法。
- **已解決**　同時使用兩種解析器結果會讓 Bun 混合表達式和項目的 payload。把閉包值與錯誤值放在獨立欄位，為兩種成功值建立各自的 class，保留原有 ok 和 value。混合呼叫從 40 個 causes 降至 0。[AST 片段](output/rustc_ast/src/ast.partial.ts) 61.36%，只接受函式的下游明確辨識 Fn。
- [lint 預期](output/rustc_lint/src/expect.ts) 62.87%。驗證穩定與不穩定 ID、已滿足項目的消重與篩選、實際診斷模板和缺失的索引。
- [搜尋路徑](output/rustc_session/src/search_paths.ts) 61.50%。保留 -L 前綴與順序、內建路徑、CFG_LIBDIR_RELATIVE 和 sysroot 的 lib64 探測，檔案系統用非同步主機 API。Unix 的非 UTF-8 位元組路徑另測。兩份路徑方法投影各為 60.90% 和 63.24%。尚未接上 CLI 搜尋流程。
- 兩組設定各有 701／2,277 整檔通過，原 697 份分數不變。1,565 份待支援，7 份低於門檻，4 份由 cfg 停用。

### 延後發出的診斷、函式庫修飾詞與診斷名稱索引

- [延後診斷](output/rustc_errors/src/decorate_diag.ts) 61.80%，[HIR 的 lint 儲存](output/rustc_hir/src/lints.ts) 60.10%。保留 LintId.of(lint) 與單欄位建構。三種 FnOnce 呼叫格式分別保存，進入回呼前即消耗所有權。混合呼叫從 9 個 causes 降至 0，含回呼拋錯與 swap_remove 後的移動索引。
- **仍有限制**　DynSend、DynSync 只檢查上游約束，目前在單一 Bun isolate 執行。同一角色的兩個閉包共用工廠時為 0，額外實驗若傳入兩個來自不同位置的任意函式，仍有 1 個 many-functions。改用 bind 或 reduce 無改善，未採用這些改寫。
- [原生函式庫選項](output/rustc_session/src/config/native_libs.ts) 62.64%。接入既有 NativeLibKind 列舉，依來源分支判斷參數、修飾詞、順序與診斷。NativeLib 的四欄是外部輸入型別，未計入翻譯，主 CLI 暫未接入這套選項。
- [診斷名稱查詢](output/rustc_passes/src/diagnostic_items.ts) 71.62%。[雙向索引](output/rustc_attr_ir/src/diagnostic_items.ts) 由介面升級成 class，原始分 60.06%。以兩個完整 u32 的內容比對 DefId。用既有 CRATE_OWNER_ID 常數與傳入的 tcx.owner 取得具備轉換方法的 owner，覆蓋本地和跨 crate 的重複訊息。
- 兩組配置各有 705／2,277 通過，沒有舊檔退出。剩餘 1,561 份待支援、7 份相似度不足、4 份未啟用。

### 可變屬性借用、區域變數借用與符號表

- [屬性展開](output/rustc_builtin_macros/src/define_opaque.ts) 60.17%。列舉分支和遞迴模式依 Rust 原序選擇，透過同一個借用位置寫回 AST 的別名列表。保留無值、重複與錯誤路徑。呼叫端傳入展開上下文，尚未把整套屬性巨集接入命令列。
- [借用分析](output/rustc_mir_dataflow/src/impls/borrowed_locals.ts) 60.16%。按變體名稱分開保存資料，驗證投影欄位與型別，保留間接借用、重新借用、drop 與 StorageDead 清除效果。預設方法與指令列舉分開驗證，投影不另計完整檔。
- [符號表](output/rustc_attr_ir/src/canonical_symbols.ts) 60.06%，升級成可建構的類別，保留索引鍵型別、查詢與迭代。這是原有完整檔的更新。
- 兩組配置各有 707／2,277 通過，沒有舊檔退出。剩餘 1,559 份待支援、7 份相似度不足、4 份未啟用。

### HIR 的位置投影、符號實例與型別大小統計

- [HIR place](output/rustc_middle/src/hir/place.ts) 60.34%。保留建構子、索引與惰性的 `iter().enumerate().rev().filter_map()`，反向走訪時回傳原索引。檢查自訂 derive 的真實來源，沒有呼叫到的編解碼、折疊與訪問方法尚未實作。
- [符號實例查詢](output/rustc_passes/src/canonical_symbols.ts) 76.74%。沿父項目組合泛型參數、查詢跨 crate 的符號，保留兩個斷言與重複診斷。泛型參數與實例的投影各為 60.56%、60.49%。目前上游呼叫者 Native 0 causes。額外從另一個函式位置傳入不同的 FnMut 給同一個 `for_item`，仍會出現 1 個 many-functions。
- [型別大小統計](output/rustc_session/src/code_stats.ts) 60.50%。沿用實際的 Size 與 Align，將 u64 保留為 bigint，集合中的記錄按值比對，文字依 UTF‑8 位元組排序。相同排序鍵保留本機迭代順序，沒有承諾重現 FxHashSet 的內部排列。單一執行緒的鎖拒絕重入。
- 兩種配置各通過 710／2,277。舊檔全部保留，剩餘 1,556 份待支援、7 份相似度不足、4 份未啟用。

### 完整的 rustc_lexer 詞法分析

- [詞法分析器](output/rustc_lexer/src/lib.ts) 63.77%，取代早期的 `lib.partial.ts`。游標處理原始字串、受保護字串、前言、雜湊符號、字尾與錯誤恢復。以原文的 UTF‑8 位元組計算長度，包含多位元字元與 emoji。
- 兩組配置各通過 711／2,277，舊檔分數不變。161 個整合入口的 Native AOT causes 均為 0。用既有產物移除舊 lexer 後可重建，完全空白的 output 當時還會受到符號表啟動依賴影響，下節已解決。
- 這次增加的是詞法辨識。後續的 rustc_parse、語意分析及程式碼產生仍各自有支援範圍。

### 從空目錄建立 lexer、上游詞法快照及 ABI 暫存器

- **已解決 lexer 啟動依賴**　翻譯器在對應的巨集匹配後才載入已產生的符號表與 ItemKind，OnceLock 獨立於依賴 HIR 的集合。只保留 src、rustc_lexer 與 rustc_unicode 的 Rust 來源，也能從空目錄重建同一份 lib.ts。其他 crate 的完整重建仍取決於各自的依賴。原本的四個字元述詞經比對後改從完整模組載入，移除重複的 lib.char.ts。
- [詞法快照](output/rustc_lexer/src/tests.ts) 63.03%。依鎖定來源解析 expect-test 巨集與原始字串，依 Rust 宣告順序格式化欄位。17 個上游測試在 JIT、Native 執行，另以錯誤快照確認比較會失敗。沒有自動更新期望值。
- [ABI 暫存器](output/rustc_abi/src/callconv/reg.ts) 60.07%。將 Size、Align 等同檔純量抽到共用投影，原有匯入路徑仍能使用相同的類別。建構器保留巨集給定的名稱。支援已驗證的單值及遞增且互不重疊的閉區間，巢狀 Size 的錯誤訊息使用原始數值，尚未翻譯自訂 Debug。
- arm64、x64 各通過 713／2,277，沒有舊檔退出。剩餘 1,553 份待支援、7 份相似度不足、4 份未啟用。

### 完整格式字串解析、MIR 清理與診斷上色

- [格式解析](output/rustc_parse_format/src/lib.ts) 60.58%。一般格式、行內組合語言和診斷三種模式共用 Unicode 純量掃描器。保留位元組位置、原始與跳脫字串的 snippet、建議和錯誤標記順序。巨集消費端已改用完整 Parser。位置類別用獨立欄位保存資料，以保留 `position.index()`。早期片段僅留作回歸比較。
- [借用檢查後的清理](output/rustc_mir_transform/src/cleanup_post_borrowck.ts) 61.20%。辨識 `ref mut x @ Pattern` 的原位指派。三元組分開存放，覆寫轉型種類時保留運算元與型別。照來源調用 make_nop，清理型別註記，僅在改寫假分支時撤銷 CFG 快取。輸入提供已驗證的 Statement、Coverage 等接收者。混合測試由 getter 讀取 real_target 時 Native 0 causes，直接改用不同形狀的普通物件仍出現 1 個 unknown-object。
- [診斷上色](output/rustc_driver_impl/src/highlighter.ts) 67.16%。用完整詞法分析器和已驗證的 anstyle 輸入對接 UTF‑8 寫入。這是底層的著色功能，命令列尚未加入完整的 `--explain`。
- arm64、x64 各 716／2,277，沒有原有檔案退出。整合測試 165 個原生入口均為 0 causes。較早的符號表匯入和 boxed pair 型別測試在擴大回歸時發現兩處不一致，已另外追蹤。

### 格式字串測試、診斷段落與 MIR 型別轉換

- [上游格式測試](output/rustc_parse_format/src/tests.ts) 65.43%。28 項原始測試直接用翻譯後的 Parser。迭代器 `by_ref()` 共用讀取位置，`collect()` 遇到第一個 None 就停止。測試資料的快照與比對使用 Bun 提供的結構化複製和深度相等檢查。
- [終端段落](output/rustc_errors/src/markdown/term.ts) 60.34%。保留遞迴串流、樣式、斷行與錯誤傳遞，使用 Rust 上游的換行快照和真實的程式碼上色回呼驗證。這裡接受已解析的 Markdown 串流，尚未涵蓋整個 Markdown 解析器。
- [型別轉換分類](output/rustc_middle/src/ty/cast.ts) 60.30%。同時比對來源及目的型別，保留數字、指標和推論型別的分支順序。沒有資料的 MIR 變體可直接建構，缺少必要欄位的變體會拒絕。
- 修正結構欄位對符號型別的匯入。只用於型別位置的 Symbol 使用 `import type`，Rust 公開欄位在 class 明列 public。資料變體的既有測試也改為核對實際的 Pair 和 EnumPair。
- arm64、x64 各 719／2,277，逐檔 AOT 均為 0 causes，無舊檔退出。尚有 1,547 份未支援、7 份相似度不足、4 份目前設定未啟用。

### 可變 MIR 走訪、參數檔案與控制流程圖

- [EraseDerefTemps](output/rustc_mir_transform/src/erase_deref_temps.ts) 60.19%。從上游 make_mir_visitor! 同時核對可變與唯讀走訪，展開所需方法。保留 as_mut_preserves_cfg 的快取，寫入 Rvalue 時清除舊的 CopyForDeref 值。尚未涵蓋完整的訪問器。
- [參數檔案](output/rustc_driver_impl/src/args.ts) 60.63%。普通檔案以 Bun.mmap 讀取，依原規則處理逐行及 shell 引號，沒有啟動 shell。Linux、Android 的 Bun.argv 含替代字元時，僅在 /proc/self/cmdline 的尾段完全對應時才使用原始位元組，其他環境保留 Bun.argv。目前驗證驅動模組，公開 CLI 尚未接入這組擴展。
- [generic_graph](output/rustc_middle/src/mir/generic_graph.ts) 62.33%、[graphviz](output/rustc_middle/src/mir/graphviz.ts) 60.21%。重用圖形資料及建構子，區分有索引的列與一般切片，保留 DOT 的過濾、跳脫與同步寫入。escape_html 取自 rustc_graphviz 的投影，未計為整個 crate。
- arm64、x64 各 723／2,277，既有 719 份全數保留。另有 1,543 份未支援、7 份低於門檻、4 份未啟用。

### 診斷屬性、型別推導與 lint 取值

- [diagnostic](output/rustc_attr_parsing/src/attributes/diagnostic) 的 on_const、on_move、on_unknown、on_unmatched_args 介於 60.29% 和 62.91%。沿用 rustc_parse_format 的 Parser，四個呼叫端共享從上游提取的 14 個函式與屬性記錄。這一步的父模組仍為部分投影。
- [projection](output/rustc_infer/src/infer/projection.ts) 60.91%。允許在其他模組宣告的型別上實作方法，翻譯建立推導變數、組合投影與保存 obligation 的步驟。Binder、Upcast 及 Obligation 依來源投影，InferCtxt 的查詢由呼叫者提供。分開提供 Ty 與 Const 類別的方法，兩路皆為 0 causes。額外實驗以異質物件字面值共用 into 呼叫點時仍有 2 個 unknown-callee。
- [lint utils](output/rustc_lint/src/utils.ts) 60.09%。依據 AttributeKind、LateContext 與 HIR 表達式宣告解析 Cast、Call、MethodCall、Path，沒有為個別呼叫者寫死結果。
- 兩個設定各通過 729／2,277。新增 6 份，舊檔全數保留，1,537 份未支援，7 份低於門檻，4 份未啟用。

### 衍生巨集、診斷設定與指標轉型（729 → 736）

- 從 Rust 的具名欄位、位置欄位、變體與泛型建立 synstructure 輸入，保留 filter、bind_with、bound_impl 與 gen_impl 的呼叫，依套件身分解析 quote 插值。type_visitable、type_foldable、lift、visitable 四份完整檔案皆通過。這裡產出 Rust token 文字，完整的巨集衛生與任意程序巨集仍未涵蓋。
- 診斷註冊共用六個回呼，驗證 unstable! 與泛型計數，新增 on_type_error、on_unimplemented。implicit_provenance_casts 共用 std_or_core 和 ExprPrecedence 的來源宣告，建議修正保留延遲的 span 查詢。
- 兩組 Linux cfg 皆通過 736 份，零 build 失敗、零 AOT causes。沒有新對照例外。

### 屬性列印、THIR 查詢與 lint 名稱（736 → 740）

- quote! 的重複展開與兩種泛型限制支援 print_attribute 的具名、位置與單元欄位。遇到 union 依原文回報錯誤，來源可用時保留 UTF-8 byte span。opaque 加入既有診斷回呼，保留狀態與註冊物件身分。
- 查詢傳回 Option 後的 tuple 變體比對與單欄更新支援 thir/util。從 Rust derive 驗證 Copy 後才複製欄位，避免誤改輸入。實際 TyCtxt、TypeckResults 與 HIR 仍由呼叫端提供。lint 測試透過 session、工具名稱與 Hexagon 暫存器檢查連回原函式。
- 兩組 Linux cfg 均為 740 份，無回退。查詢輸出的多餘結尾空行已在產生器消除，重新驗證兩平台輸出與 AOT。

### 衍生編解碼、對齊與 lint 模式（740 → 746）

- serialize 與 stable_hash 使用帶來源位置的欄位、屬性、泛型和巢狀 token。保留九種編解碼入口、忽略欄位、投影與判別值寬度，補上第 255 與 257 個變體附近的邊界測試。支援範圍是原巨集所需的 Rust token 產出，完整巨集衛生仍待實作。
- 對齊計算的 rev、take_while、filter_map、min_by_key 保留反向順序、平手選取與短路，layout 由外部提供。Cranelift ABI 註解保留 Cow、具名寬度、Unicode、實體格式，Ty 和 PassMode 仍從外部取得 Debug。
- let_underscore 支援 LocalSource、巢狀 pattern、MultiSpan 與實際走訪順序。診斷父模組與八個子模組共用具名匯出，先驗證來源實作等價，涵蓋建議文字及實際編輯距離。空目錄下的 JIT 和 Native AOT 都能載入。
- 兩組 Linux cfg 皆為 746 份。未增加相似度例外。

### AArch64、切片與診斷

- AArch64 的呼叫慣例會修改傳入的參數與回傳值。串接可變切片和單一元素時沿用物件身分，條件式只在前項成立後取值。追蹤屬性依 skip 清單記錄欄位，正常離開與拋錯都會關閉 span。浮點寬度表需證明分支完整、建構無副作用且除法可整除。
- 共用列舉投影與完整模組同時載入時，Bun 可能將兩者的建構函式視為多個呼叫目標。凍結共用表後，兩個入口可共同使用，RegKind 投影原始分 60.00%。保留外部整數的 BigInt 轉換。ASCII 判斷移入數值模組，避免連帶載入診斷物件。
- 切片支援不可變中段綁定和固定前後綴，常數與執行期使用同一套模式檢查。已通過 Cranelift 和 GCC 的兩個 subslice 範例。
- tuple 中的 enum 與 Option 逐一驗證分支覆蓋，支援 unsafety 的 E0199、E0200、E0569 診斷。token 遍歷保留 Edition、Span、MultiSpan 標籤和巢狀事件順序。函式主體屬性會檢查輸入種類，並更新借入的實際主體。
- 兩組 Linux cfg 各通過 752 份，新增 6 份，無退步或新增相似度例外。

### 配置器、文件註解與數值處理

- 內建屬性展開重用已驗證的屬性路徑和 AST 建構方法。cfg_accessible 保留逐項取值、重試和診斷，特定 symbol 的非警告分支須有來源證據。global_allocator 和 alloc_error_handler 直接使用翻譯的配置方法表。外部 ExtCtxt 仍由呼叫端提供。
- 文件註解保留位置、適用目標和診斷標籤。曾因共用 MultiSpan 及 Token 投影變動，讓原有的 lint 模組低於門檻。將私有建構子移到欄位後，整組重新產出並通過。無資料列舉的解析與帶資料列舉共用條件檢查，遇到未知值保留失敗路徑。
- f32 在運算邊界以 Math.fround 捨入，位元轉換保留負零。exp 使用 JS 數學函式，不承諾與每種原生數學函式庫末位相同。128 位元整數透過 Uint8Array 與 DataView 驗證 17 位元組 packed 配置、非對齊偏移和尾端填充。只處理相對位址及不逸出的讀寫，未保證主機緩衝區的實際位址對齊。
- 兩組 Linux cfg 各通過 760 份，新增 8 份，未增加相似度例外。

### 自動微分、巨集權杖和變異性查詢

- 自動微分屬性處理器的 `let … else` 與 `ThinVec` 迭代器需要保留先探看再取值的順序。從單欄元組包裝取出實際向量，短的 `FromStr` 分支沿用條件式，混合呼叫的 AOT 原因由 8 降為 0。自動微分屬性檔 61.85%，共用展開模組 60.04%。共用縮排保留空行且不加尾端空白。
- 合約巨集從實際 lexer 的權杖流建立識別字，保留原始識別字判定。展開結果的成功與失敗物件分開建模，讀取第一個權杖前先保存位置，整合呼叫從 64 個原因降為 0。輸入端仍需提供屬性巨集的展開器。合約檔 70.00%。
- offload 巨集的兩個函式共用 AST 建構路徑。`Extern` 的無資料分支保留穩定物件形狀，消除 14 個原因。外部提供複製與展開上下文，範圍限於巨集展開，未含 GPU 後端。檔案 66.73%。
- 變異性診斷共用 `GenericArgs::identity_for_item`、索引配對與格式化，外部提供查詢與顯示值。緩衝字串的 `pop` 移除一個 Unicode 純量。診斷檔 60.82%。兩組目標皆完整 764 份，保留前一輪全部通過檔。

### ABI 的單一欄位、變異性項和程序巨集屬性

- PowerPC64 的 ABI 依序查詢名稱、作業系統和欄位佈局。通用規則涵蓋本地 enum 的 glob、守衛分支、`Option::filter`、從索引零起短路的 `any`、受檢查的數字包裝。只有新方法簽章時，佈局投影僅 58.10%。補譯兩種非零欄位搜尋的實際方法，遇到第二個符合欄位立即停止，投影達 60.08%。遞迴時混用索引與欄位的陣列出現 AOT `other-value`，改用既有的 `Pair` 分別保存兩項，保留索引上限檢查。整檔 60.04%。
- 變異性項支援巢狀格式化的錯誤提早返回。保留原始 `fmt` 匯入、`Variance` 和實際的 Debug 實作，投影 60.31%。查詢、配置器由外部提供。整檔 60.74%。
- 程序巨集屬性保留共用常數、私有函式的可選 tuple 和引數驗證。沿用上游內建屬性查詢及解析器的 lint 介面。整檔 68.16%，共用符號片段 60.06%。兩組目標皆完整 767 份，未少任何已通過檔案。

### 變異性求解、屬性鍵值與非同步 trait 診斷

- `variance/solve.rs` 完整翻譯 60.24%。沿用前一輪 terms 的實際結果，逐一套用限制直到變數穩定，再按 ID 建表，不依賴 `UnordMap` 順序。共用 `xform` 投影 66.10%，terms 60.29%。目前由外部供應限制集合及型別查詢。
- `attributes/prototype.rs` 62.03%。選用的列舉與 span 配對保留兩項，檢查重複鍵、拼字、標籤和錯誤後是否繼續。
- `async_fn_in_trait.rs` 60.28%。跨模組的建議函式實際翻譯 61.77%，走訪 HIR、型別查詢與最後的 lint 接收端由呼叫者提供。未計入完整的建議模組或診斷後端。
- ARM64 和 x64 各 770 份，無退回。擴大的全套測試發現既有的簡單轉送函式可能先進入外部接收者規則，導致原本可解析的具名匯入被本地型別遮蔽，另行追蹤修復。

### 不穩定功能和工具 lint 的共用規則

- `allow_unstable.rs` 63.47%。共用多個屬性解析器、成對資料和惰性的 `zip(repeat(...))`，保留三種輸入的順序及重複值。交叉呼叫的 `check_macro_only` 片段 61.96%。分離代表數字及物件的 getter，混合使用變體的 AOT 原因由 1 降為 0。
- `disallowed_pass_by_ref.rs` 60.30%。支援具名工具 lint 靜態宣告、`concat!`、`stringify!` 和帶參數的型別路徑。解析結果共用欄位保留空值與索引零的差異。混合呼叫由 1 個原因降為 0。
- `interior_mutable_consts.rs` 60.03%。檢查函式與方法呼叫的 HIR 接收者，`VecSlice` 的 `into_iter().any()` 在第一個符合條件的值停止。
- 兩種目標各 773 份，無檔案回退。屬性建構式的索引測試依 Rust 原始宣告次序核對，補進 boxed 指令、自動微分和帶位置的配對。

### 變異性限制、巨集屬性和具名匯入

- `variance/constraints.rs` 61.48%，串起 `terms → constraints → solve`。依來源核對各種型別的欄位、變體與次序，保留展開中的引用與泛型索引。非空函式定義、相互依賴的變異性和查詢失敗都會走實際生成的程式碼。查詢環境由呼叫端提供，尚未計入 `variance/mod.rs`。
- 選用 tracing 監聽器改在首次註冊時建立集合，避免空集合的未知回呼。帶監聽器和不帶監聽器的完整呼叫各自驗證 AOT。
- `attributes/macro_attrs.rs` 69.51%。依原始分組、守衛和解析器狀態累積屬性，保留重複輸入診斷與混合 enum 的實際索引。補齊對 `MacroUseArgs`、`CollapseMacroDebuginfo` 的投影測試。
- 修正單純讀欄位、轉送參數時引入多餘本地型別的問題。原 Rust 有具名匯入時沿用解析得到的來源，找不到真正的子模組仍拒絕。

### 借用位置、屬性和迭代器

- `check_packed_ref.rs` 60.015%。共用 `MirLint`、`MirPass` 原始預設方法，讓訪客透過既有 `is_borrow`、`place_unalignment` 判斷實際位置。配對索引與基本區塊改以具名欄位解構，避免異質陣列造成 46 個 AOT 原因。錯誤路徑按值保留 UTF-8 位元組範圍與訊息。單獨的 `MirLint` 預設方法 57.84%，和相同來源、共用名稱計算的 `MirPass` 一起產生已核對的介面。尚未納入額外的 `Lint<T>` 包裝器，這些片段不計整檔。
- `gpukernel_abi.rs` 60.635%。區域型別摺疊器保留方法，驗證 `Ty.fold_with`、`super_fold_with`、借用切片的 `zip`、屬性模式和函式種類。
- `shadowed_into_iter.rs` 61.298%。保留 `.iter().copied().take_while(...).position(...)`，在第一個未通過的元素停止，位置 0 和 None 仍可區分。Bun 原生執行時由同一迭代來源依序呼叫兩個條件，避免疊加閉包產生未知呼叫。
- `attributes/inline.rs` 61.425%。依上游累積器保留重複屬性的跨度、目標限制與延後驗證，復用實際的跨 crate 編碼方法與 `InlineAttr` 的混合變體。新增 `AttributeKind::Inline` 也納入來源次序比對。

### MIR 強制內聯、指標 lint、泛型約束與型別查詢

- `check_inline.rs` 64.85%。共用 `MirLint` 與屬性、bitflags 的實際宣告，依原順序檢查函式、閉包、intrinsic 和冷路徑。保留 `and_then` 的短路行為，前一項成功才走訪基本區塊找尾端呼叫。將所有具名 payload 變成 class 會讓兩個舊入口出現 2 和 7 個 causes，改由混合 enum 在單一具名 payload 時共用欄位布局，三組入口均回到 0。
- `autorefs.rs` 60.06%，`ptr_nulls.rs` 61.16%。保留多種借用調整、剝除轉型、指標運算元索引、布局與零大小型別的檢查。限回傳布林、預設值無副作用的組合才把 `.map(...).unwrap_or(true)` 合成標準庫 `map_or`。
- `predicate_kind.rs` 61.57%，`error.rs` 65.27%。以原始變體順序產生具型別的靜態分派，檢查逐次寫入、失敗傳播、數值寬度和 `From` 轉換。動態索引和逐變體閉包在原型分別有 16 和 2 個 causes。外部格式化與型別仍透過介面傳入。
- `normalize.rs` 60.98%，`outlives.rs` 66.55%。保留五個已知型別及自訂實作的分派、遞迴和選用輸入的短路行為。依賴的 `trivial_dropck_outlives` 與 `DropckOutlivesResult` 仍為片段。`TypeOp` 的 `fully_perform_into` 預設方法尚未整合，額外增加帶私有計數器的接收者時仍可能出現多種物件形狀的 AOT 限制。

### LLVM 資源與查詢輸入

- `owned_mc_subtarget_info.rs` 60.41%、`owned_target_machine.rs` 76.89%。沿著 `NonNull` 的建立、使用和釋放解析 ABI、列舉序號、指標和解構次序。對照實際宣告產生具名外部介面，呼叫端在建構時傳入 LLVM 函式。以 `using` 管理生命期，在釋放前先取走控制權，避免巢狀釋放。原型共用多種回呼有 42 個 causes，改由各自的指標型別產生具體操作，保留原本的呼叫鏈。
- `reference_casting.rs` 61.05%、`drop_forget_useless.rs` 70.97%。檢查轉型、記憶體布局和所有權診斷。從 `define_helper!` 與 `thread_local!` 展開同步作用域的布林守衛，巢狀呼叫與例外都還原原值。`pretty.thread_flags.ts` 是片段，不涵蓋全部列印狀態。
- `ty_info.rs` 60.21%。依 trait bound 轉送原始欄位操作，排序和雜湊仍由實際輸入實作。`prove_predicate.rs` 63.04%。接上 `Obligation.new`、`with_depth`、呼叫端界限迭代與 `implicit_fast_path`。被引用的片段不另計整檔。

### 借用位置與符號列舉

- `prefixes.rs` 63.60%。依照 Rust 的 `next` 保存游標，JS 迭代和直接呼叫從同一狀態繼續，提早退出不會多讀一項。`place_ext.rs` 60.95%。檢查 extension 巨集的接收者與實際查詢，依投影順序處理不可變位置、位元集合、解參考與執行緒區域參照。
- `crate_type.rs` 60.43%。保留符號表、預設變體與完整列舉順序，診斷文字沿用 `&str`、`String`、`Cow<str>` 的轉換。`diagnostic_impls.String.ts` 是共用片段。完整供應端出現後，普通匯入一度使 `rustc_interface/src/diagnostics.rs` 掉到 53.07%。僅在 Bun 轉出的 JS 完全相同時，允許將實際只用於型別的名稱歸回原組，回到 60.14%。保留原始匯入順序後，`middle/dependency_format.rs` 也由 59.21% 回到 63.77%。
- 對齊 `Limit.value_within_limit` 的含端點比較及呼叫端深度，避免把多加的一層算入泛型遞迴限制。

### 跨語言位元組緩衝區、葉節點巨集與方法解析

- `rustc_llvm/src/lib.rs` 68.12%、`rustc_sanitizers/src/ignorelist/ffi.rs` 60.40%。共用同一套不透明借用轉換。逐次複製原始位元組，消耗緩衝區才以嚴格 UTF-8 解碼，保留 BOM、NUL 和分次寫入的 emoji。無效輸入保留原位元組。正常回傳或例外後都不再接受寫入。外部函式由呼叫端提供，沒有把 JS 數值當原生指標。依 `llvm_component` 的實際 cfg 展開初始化巨集，不從執行 Bun 的處理器推測。
- 最初混合入口有 33 個 causes。將目標選擇固定在產生時，採用原生型別陣列、共用解碼器與單一串流寫入函式後回到 0。若同一個泛型回呼位置另外混用兩個不同的函式本體，仍可能有一個 `many-functions`，後續擴充須整合驗證。
- `rustc_type_ir/src/macros.rs` 60.22%。對照巨集規則及具體展開，從型別清單產生可呼叫的摺疊、遍歷與 Lift 實作。外部訪客提供關聯結果的 `output`，不在執行期解讀 Rust 程式碼。
- `noop_method_call.rs` 65.38%。接上實際方法解析、型別長度快取與含端點的限制。訪客、未正規化型別建構子和 `Instance` 解析均是片段。呼叫端採同一個 Result 類別，混用分離的物件形狀曾使 Bun 在解構時失去型別資訊。

### 限制圖迭代、區域關係、型別正規化和容器遍歷

- `constraints/graph.rs` 60.070%。讓關聯迭代器共享游標和篩選狀態，保留提前退出與後續迭代。用實際的前向、反向圖接上既有 DFS，兩種順序分別為 `3021` 與 `1320`。`Index::index` 的借用輸入沿用原始索引和越界檢查。
- `free_regions.rs` 65.18%。沿著唯讀的 TransitiveRelation 和實際借用的 Region 驗證可達性。`normalize_erasing_regions.rs` 67.85%。接上 ObligationCause 的兩個建構方法與 InferCtxt，成功和失敗共用一個具型別的 Result。這些依賴片段不計整檔。
- `generic_visit.rs` 60.070%。以 20 種容器實作保留拜訪順序、雜湊器與提前中止。已驗證含中文、emoji 的巢狀 Option、Vec 和二元組。單一具體接收者的入口通過，另將不同具體型別同時放在同一個 ForVec 或 ForOption 位置的實驗仍有 5 和 1 個未知呼叫，需進一步處理。

### LLVM 型別生命期、區域反向索引和 AST 訪客

- `ffi/branded.rs` 60.86%、`value.rs` 60.078%。以不變的 PhantomData 函式型別與唯讀指標區分 Context、Module、Type 和 Value。沿著真實 `LLVMGetTypeKind` 宣告、RawEnum 和受檢查的整數轉換驗證 FunctionSignature，保留序號跳號並拒絕無效值。LLVM 的讀寫由呼叫端注入具型別的外部函式，本次沒有載入外部 LLVM 動態庫。
- Type 和 Value 的格式化共用字串緩衝區，各自具體化原本的 FnOnce。最初兩種回呼、繼承和不同結果結構合用時有 11 個 causes。改為結構化指標、統一的 Result 和兩個靜態呼叫位置，合併入口降到 0。Type 的 Debug 與兩個建構函式片段分別為 60% 和約 62.45%，均含原始匯入。檢查格式化錯誤、無效 UTF-8 和分段寫入的中文與 emoji。
- `reverse_sccs.rs` 62.78%、`indexed_edges.rs` 61.03%。接回已翻譯的 VecGraph、DFS 與反向區域投影，檢查正反方向、去重和暫停後續行。反向只改變外層遍歷次序，內層 flat_map 仍按需產生下一項。
- `rustc_ast_ir/src/visit.rs` 60.72%。核對原始巨集規則、可選重複和具體展開。三種訪客的提前中止及正常結果都經過實際呼叫驗證。此版 Break 的承載值不能是 null 或 undefined。

### 完整 AST IR 型別和 Polonius 活性索引

- `rustc_ast_ir/src/lib.rs` 60.316%。利用同一組 enum、match 和訪客巨集規則，從實際變體與派生屬性產生整個模組，包含整數、浮點數、可變性、固定性和可移動性。取代舊的 numeric-fragment 產生器、數字片段與三個重複的 enum。指標寬度沿用目標設定。冷啟動重建同時移除舊的 lib 和 visit，發現解析器啟動時會經由 AST 回頭讀取舊檔，已共用帶靜態和來源檢查的變體清單，並修正兩個 Movability 的匯入。
- 訪客若直接匯入完整主機模組會在 THIR 呼叫端出現 1,024 個 causes。改由較小的相容層具名提供 ControlFlow 和巨集參數，`visit.rs` 61.23%，THIR 回到 0。這組回歸同時測試數值轉換、literal 與 lint adjustment。
- `rustc_borrowck/src/polonius/liveness.rs` 63.72%。以延後計算的索引處理重複鍵、消耗型回呼及移除次序。保留追蹤訊息，ConstraintDirection 的投影不另計整檔。

### Polonius 存取、推論變數解析和 trait 選擇結果

- `rustc_borrowck/src/polonius/legacy/accesses.rs` 65.82%。從 MIR 訪客取得使用與定義類別，依 MovePathLookup、區塊和位置表填入 polonius-engine 對應的 tuple 欄位。涵蓋可變借用、Drop 和追蹤巨集展開。
- `rustc_infer/src/infer/resolve.rs` 60.35%。接回兩種 resolver 和巢狀的推論變數編號。TypeFoldable、TypeSuperFoldable、TypeFolder 與 FallibleTypeFolder 共用同一份受檢查的預設實作投影，60.20%。以實際型別和常數確認未綁定變數、已知結果和略過摺疊的分支。InferCtxt 和 Interner 仍由呼叫端提供。
- `rustc_middle/src/traits/select.rs` 62.33%。讓無資料變體以原生數字列舉搭配分派表，有資料變體保留各自欄位與巢狀錯誤的位置。測試比對宣告順序、或模式和包裝結果。WithDepNodeCache 僅核對外部輸入型別，`cache.rs` 試排 46% 到 49%，保留待處理。

### 指令比對、型別摺疊與借用追蹤

- [peephole.rs](compiler/rustc_codegen_cranelift/src/optimize/peephole.rs) 原先將每個 `if let` 拆開達 48.61%。用有型別的欄位接收模式綁定，保留 `&&` 的短路順序，達 61.29%。從連結的 Cranelift 產生器核對指令格式，覆蓋 10 種比較條件、編號 0、負的 64 位元立即數、`Some(false)` 和 `None`。父模組只有 `pub(crate) mod peephole;`，轉成具名空間匯出只有 35.29%，保留在未通過清單。
- [find_use.rs](compiler/rustc_borrowck/src/diagnostics/find_use.rs) 61.54%，[used_muts.rs](compiler/rustc_borrowck/src/used_muts.rs) 69.65%。逐個位置走訪 MIR 後繼邊，保留呼叫、清理路徑及 Drop。依 Rust 的索引集合語義處理移除時的交換，分辨暫存位置的寫入和使用。
- [target_impls.rs](compiler/rustc_hir/src/target_impls.rs) 60.13%。五組 `From` 實作共用帶資料模式及建構規則。相依的 `target.rs` 整檔試譯只有 59.59%，這次只產生所需的欄位與建構介面，未計入完成數。
- [erase_regions.rs](compiler/rustc_middle/src/ty/erase_regions.rs) 65.54%，[abstract_const.rs](compiler/rustc_middle/src/ty/abstract_const.rs) 61.05%。依賴順序展開 38 個 TypeFlags 旗標，保留區域擦除、匿名化與錯誤常數的建構。
- [check_unused.rs](compiler/rustc_hir_analysis/src/check_unused.rs) 66.04%。對 `LocalDefId` 做無序集合的聯集及去重，沿原診斷路徑送出未使用的匯入，測試包含空集合、重複值及 emoji。
- 隔離測試發現 AST IR 的子模組依賴整棵樹的路徑別名。改用模組相對位置。derive 提供者優先使用本地註冊，只有明確註冊指向同一份來源才共用別名。已重跑巨集展開和 Unicode 詞法表的獨立建置。

**仍待處理**　LLVM 的 TPDE 和 offload 動態載入試驗雖然個別模組超過 60%，與實際呼叫端合併後仍有 AOT causes。這批未採用，未計入進度。

### SSA 分類、區域診斷與延遲雜湊表

- [analyze.rs](compiler/rustc_codegen_cranelift/src/analyze.rs) 60.05%。`enum` 與同名 namespace 合併的版本有 2 個 computed-name causes。把方法放在獨立的 impl 物件，依 `Assign` 右側的 `Ref` 或 `RawPtr` 更新對應位置。從 MIR 借用的資料取得區塊與宣告，實際型別查詢由呼叫端提供。以受檢查的欄位存取、具體集合及有界寫入消除呼叫端的 7 個 causes。測試涵蓋兩個區塊、重複取址、越界與短路。
- [dump_mir.rs](compiler/rustc_borrowck/src/region_infer/dump_mir.rs) 60.71%。保留穩定排序及第一個格式寫入錯誤。18 行測試中有 15 行對照上游 MIR 輸出，另 3 行檢查排序及 Unicode。
- [delayed_map.rs](compiler/rustc_type_ir/src/data_structures/delayed_map.rs) 60.24%。依 hashbrown 0.17.1 對照預留空間、已滿時的重複鍵、清空後保留容量。原生儲存支援純量及駐留物件鍵，預設每列兩個 64 位元指標，小型資料需傳入實際列寬。涵蓋 ARM64 的 8 位元組與 x64 的 16 位元組控制群組。

### 借用約束、型別代換和執行緒區域儲存

- [constraints/mod.rs](compiler/rustc_borrowck/src/constraints/mod.rs) 60.75%。依兩次真實 `newtype_index!` 展開產生數值表示和固有轉換，含引入的巨集投影為 60.00%。約束和圖共用相同的數字型別。七個參數的建構函式在呼叫端產生 unknown-field，改用同名 interface 與 class 分別保留欄位和格式方法。呼叫者須在使用前提供完整欄位。
- [instantiate.rs](compiler/rustc_infer/src/infer/canonical/instantiate.rs) 60.33%。讓標準形式的型別、區域、常數代換共用訪客和延遲快取。測試涵蓋非標準形式、長度錯誤、前 32 次延遲及各種 clause 計算鍵時採用的參數前綴。鎖與快取由借用的 `TyCtxt` 提供。
- [tls.rs](compiler/rustc_middle/src/ty/context/tls.rs) 60.47%。常數初始化的 `thread_local!` 在每個 Bun worker 內保存，依 Drop 順序用 `using` 復原原先的上下文。測試實際 Session、巢狀呼叫、空值及例外復原。目前只驗證單一 worker 中的同步操作，尚未跨 Rayon worker 傳遞。每個泛型介面採一種具體回呼的組合是 0 causes，額外混用多種回呼仍曾觸發 unknown-callee。
- [structural_impls.rs](compiler/rustc_infer/src/traits/structural_impls.rs) 63.04%。格式化時取得目前的 Session，保留巢狀 Debug、最高位元為 1 的 64 位元遞迴深度、Unicode 與寫入失敗。外部欄位的 Debug 實作由使用者提供。

### LLVM 覆蓋率座標、相依圖與快照回滾

- [spans.rs](compiler/rustc_codegen_llvm/src/coverageinfo/mapgen/spans.rs) 60.47%。保留具名欄位、借用的方法、會回傳 `Option` 的閉包、`?` 提前回傳和二元組字典序比較。座標從 1 起算，欄位採 UTF-8 位元組。從真正的 SourceFile 讀取凍結的行首表，沿用已翻譯的 [ffi.ts](output/rustc_codegen_llvm/src/coverageinfo/ffi.ts)。初版在完整呼叫端有 5 個索引讀取 causes。改成複製一次行首表，在二分搜尋後用 `.at()` 取值，確保索引 0 不會誤判成 `None`。
- 直接刪除 `debug_assert!` 讓關閉斷言的譯文降到 58.49%。依照標準庫的巨集展開保留 `if (debug_assertions)`，兩種設定都過門檻。一般檔案與文件測試共用可帶偏移量的名稱型別，解決只傳入一般檔案時的 AOT 推斷問題。230 次斷言涵蓋中文、emoji、組合字元、BOM、CRLF、正負行偏移、空範圍、反向範圍以及結尾欄位的保留位元。目前只接入已載入的行首表，外部壓縮行表的還原仍未支援。
- [retained.rs](compiler/rustc_middle/src/dep_graph/retained.rs) 61.07%。沿用已翻譯的 LinkedGraph，以延遲求值的 `filter_map`、`map` 和 `collect` 處理稀疏節點、前向參照及環。索引鍵比較節點類別和兩個完整的 u64，分開建立的等值鍵仍能查到相同節點。
- [snapshot_map/mod.rs](compiler/rustc_data_structures/src/snapshot_map/mod.rs) 60.07%，[tests.rs](compiler/rustc_data_structures/src/snapshot_map/tests.rs) 61.44%。依鎖定的 ena 0.14.4 核對撤銷紀錄，以 Bun 的陣列及 Map 儲存。插入、覆寫、移除及反序還原仍由上游的實作決定。測試包含巢狀快照、提交、清空、替換借用紀錄及錯誤回滾。目前只支援可直接複製的純量鍵，結構鍵會明確拒絕。

**未納入**　`intern.rs` 和雜湊值包裝型別的試譯仍未達原始門檻。尚未完成整樹驗證的索引序列化和相依圖邊儲存也未列入。

### 相依圖邊表與公開索引序列化

- [edges.rs](compiler/rustc_middle/src/dep_graph/edges.rs) 60.07%。沿用短陣列的逐項去重與首次讀取順序。超過 16 筆後移到記錄表，以共用的 u8 索引列保持同一位置的可變參照。測試覆蓋容量擴張、世代回繞、記錄器池的上限及例外時釋放鎖。鎖由借入的呼叫端提供。
- [rustc_public 的測試](compiler/rustc_public/src/tests.rs) 62.43%。依實際巨集定義、元組欄位及 10 次呼叫產生具名索引型別，集中展開部分連同 import 為 62.67%。核對接收者身分、拒絕不精確的 number，序列化至 64 位元無號整數的上限仍保留全部數字。範圍限於這些索引的整數 JSON 表示。相關型別、巨集及轉送檔未列入整檔數。
- [型別容器的父模組](compiler/rustc_type_ir/src/data_structures/mod.rs) 使用多組 `pub use`、泛型別名及依 feature 選擇的子模組。直接具名重新匯出的試譯約 51%，還需要處理小型集合實作，暫未納入。

### 公開介面、搜尋快取與相依圖篩選

- [bridge.rs](compiler/rustc_public_bridge/src/bridge.rs) 60.78%。從實際巨集列出的 20 個名稱產生關聯型別對照，保留型別參數、約束與建構函式。外部傳入的編譯器環境只在宣告中引用，沒有建立假的物件。
- [global_cache.rs](compiler/rustc_type_ir/src/search_graph/global_cache.rs) 65.04%。依輸入及剩餘深度分開查詢，外層使用 `entry().or_default()`，內層以數值鍵的原生 Map 操作。已測試回溯、紀錄相依與並行寫入檢查。目前鍵值限可按值比較與複製的純量。
- [debug.rs](compiler/rustc_middle/src/dep_graph/debug.rs) 60.77%。支援相依圖節點的文字篩選，保留空欄、Unicode 空白及短路行為，重用既有鎖定與借用檢查。

### 查詢回呼與搜尋堆疊

- [query/system.rs](compiler/rustc_middle/src/query/system.rs) 65.33%。保留泛型關聯型別、具名和未具名的函式指標參數，以及檢查本機鍵值後才決定是否寫入磁碟的短路順序。外部傳入的查詢狀態與編譯器環境以型別契約表達。
- [search_graph/stack.rs](compiler/rustc_type_ir/src/search_graph/stack.rs) 60.16%。沿用搜尋快取的輸入與深度型別，檢查堆疊索引、循環中的步驟順序、反向搜尋和深度計算。與全域快取共用的鍵值仍限純量。斷言失敗的除錯輸出沿用宿主的 JSON 格式。

### 同步元件與求解器的共用型別

- [query/job.rs](compiler/rustc_middle/src/query/job.rs) 60.69%。查詢表接回實際的 `QueryState` 與 `QueryCycle`。依初始化模式建立 1 或 32 個分片，各自持有可獨立取得的鎖與資料表。宿主用 Atomics 控制狀態，JS 物件仍留在所屬 worker。
- [steal.rs](compiler/rustc_data_structures/src/steal.rs) 60.60%。借用與移出值時檢查讀寫鎖，轉移 guard 後由最後持有者釋放。值提供型別名稱與雜湊回呼，未計入雜湊演算法本身。
- [traits/cache.rs](compiler/rustc_middle/src/traits/cache.rs) 60.42%。依 `#[derive(Clone)]` 與已驗證欄位產生複製操作。現支援純量鍵，快取值必須提供 `clone()`。先前的型別投影只認識 class，導致相依的 `select.rs` 無法產生。現在同名 interface 與工廠須對上泛型、欄位及其巢狀型別才能重用。
- [delegate.rs](compiler/rustc_next_trait_solver/src/delegate.rs) 60.08%。保留必須實作的方法與預設方法，檢查清空或重建快取時的容量。CanonicalizerState、SsoHashMap 仍為片段，鍵限純量或已駐留的型別識別值。
- [internal_cx/mod.rs](compiler/rustc_public/src/unstable/internal_cx/mod.rs) 60.80%。保留關聯型別與借入的 TyCtxt 方法，新增以真實欄位建構型別參數的共用片段。尚未涵蓋完整 TyCtxt 實作。

**已修正**　把鎖與可變集合從一般相容層直接重匯出，曾讓三個 MIR 呼叫測試出現 AOT causes。改成由翻譯器追蹤使用者，按需產生 `@rc2ts/sync` 的具名引入，並驗證增量更新時保留與移除路徑。

**尚未納入**　單一字串參數的巨集解析可保留重試及診斷，但與實際解析器合併後仍有 AOT causes。這份實驗留在隔離環境，未替換現有巨集處理。

### LLVM 除錯資訊、查詢驗證和型別格式化

- [di_builder.rs](compiler/rustc_codegen_llvm/src/debuginfo/di_builder.rs) 60.18%。由非空擁有指標取得借用、呼叫外部方法及執行 Drop。先檢查 C 簽名、metadata 編號和參數順序。釋放前讓舊借用失效，避免外部函式拋錯後重複呼叫。
- [verify_ich.rs](compiler/rustc_middle/src/verify_ich.rs) 67.30%。結果驗證與查詢表共用指紋和穩定雜湊狀態，保留重入與錯誤路徑。只用到的環境查詢先取自 `rustc_session` 片段。
- [free_alias.rs](compiler/rustc_next_trait_solver/src/solve/project_goals/free_alias.rs) 60.39%。型別與常數別名求解沿用已有的 delegate、正規化建構子及目標來源。未完成的求解器與編譯器環境由呼叫者提供。
- [ir_print.rs](compiler/rustc_type_ir/src/ir_print.rs) 60.27%。由巨集讀出 Display 與診斷引數的實作。明確實作與巨集產生的實作分開保留，避免 AOT 合併過多方法。

### Session 工具、固有別名與型別轉換條件

- [utils.rs](compiler/rustc_session/src/utils.rs) 60.00%。可直接共用 `OnceLock` 環境查詢及 `NativeLib` 欄位，已移除兩個舊片段。為了保留 `lib.name` 的存取形式，具名建構函式回傳帶方法的物件。使用 class 宣告同名欄位時，原生 AOT 有兩個 causes。路徑建立後立刻啟動既有的 `try_canonicalize`，需用 `await path.canonicalized()` 取結果，等待期間不可切換工作目錄。失敗時回傳原始路徑。
- [inherent.rs](compiler/rustc_next_trait_solver/src/solve/project_goals/inherent.rs) 60.03%。固有型別與常數別名共用既有求解器入口，保留參數重設、常數求值及錯誤物件身分。從 `AliasTermKind` 的實際宣告確認可使用的建構子。
- [transmute.rs](compiler/rustc_type_ir/src/transmute.rs) 62.61%。對兩個 enum 同時做樣式比對，保留聯合樣式的左右綁定，檢查所有變體組合是否完備。已修正成對比對規則末端多輸出一個空行的問題。

### 命名空間、寬指標及流程分歧

- [namespace.rs](compiler/rustc_codegen_llvm/src/debuginfo/namespace.rs) 62.72%。先查共用快取，再遞迴建立父命名空間。名稱由 [type_names.rs](compiler/rustc_codegen_ssa/src/debuginfo/type_names.rs) 的五個函式產生，該片段另驗收，沒有計為整檔。記錄式外部介面檢查父 scope、UTF-8 位元組長度與 crate 間的區隔。
- [utils.rs](compiler/rustc_codegen_llvm/src/debuginfo/utils.rs) 66.15%。沿用借用中的 DIBuilder、metadata 與實際型別標籤。保留查詢環境、切片和 trait object 分支、外部型別薄指標斷言。型別標籤的數字 enum 與同名 namespace 合併時出現 30 個 AOT causes。現在從上游變體產生 `TyKind`，以 `ty` 別名使用同一個 enum，保留 `ty.Str` 等原始形式。
- [diverges.rs](compiler/rustc_hir_typeck/src/diverges.rs) 60.07%。綁定整個匹配值的 `x @ pattern` 保留原值的 span 及診斷附註。位元與、位元或和兩種複合賦值都由對應 trait 產生。

**未納入**　LLVM 覆蓋率的名稱、檔案表與區域表可以共用位元組緩衝區。試譯的兩個模組單獨為 0 causes，整合呼叫時仍有多個回呼及指標表的 AOT 問題，保留在實驗環境。

### 登記執行緒、預期型別與生命週期約束

- [worker_local.rs](compiler/rustc_data_structures/src/sync/worker_local.rs) 60.01%。先依序初始化所有槽位，每個 worker 登記取得唯一索引，再檢查登記身分及上限。主機端計數沿用 u32 範圍。一般 JS 物件限同一 worker 使用，跨 worker 傳遞的槽位須是 SharedArrayBuffer，避免結構化複製讓寫入遺失。
- [expectation.rs](compiler/rustc_hir_typeck/src/expectation.rs) 61.28%。沿用上游 enum 變體及型別環境的方法。依原順序解析預期型別、右值提示與 coercion 目標。這是完整模組的驗證，LLVM 範例仍由原有的型別處理路徑執行。
- [outlives_bounds.rs](compiler/rustc_trait_selection/src/traits/outlives_bounds.rs) 60.98%。沿用 ObligationCause 片段與推論環境。保留惰性迭代、失敗時的回傳與約束登記順序。由 `into_iter` 取得原生陣列的 Rust 迭代介面。

### 解參照、生命週期與區域約束

- [autoderef.rs](compiler/rustc_hir_typeck/src/autoderef.rs) 60.74%。沿用分析端建立的狀態，保留兩個惰性迭代器的 `skip`、`chain`、`zip_eq` 與收集順序，左右任一側長度不同都會拒絕。分析端的 `Autoderef::next` 仍待翻譯。
- [higher_ranked.rs](compiler/rustc_infer/src/infer/relate/higher_ranked.rs) 62.31%。保留 binder、placeholder、推論回呼與兩個 leak check 開關。區域、常數及型別的建構子取自各自的來源宣告，共用的一個空欄位讓 Native 能辨識不同的 bound kind。
- [outlives.rs](compiler/rustc_type_ir/src/outlives.rs) 60.20%。用現有的型別訪問器收集生命週期相關的組件，循環檢查依照 interned Ty 的物件身分。只有已驗證為純欄位讀取的 `skip_norm_wip` 會直接取值。
- [member_constraints.rs](compiler/rustc_borrowck/src/region_infer/opaque_types/member_constraints.rs) 62.04%。沿用反向強連通分量圖、深度優先搜尋和型別訪問器，依原本順序篩選候選區域並套用約束。運算中途停止時保留尚未處理的項目。

**已解決**　新增雙列迭代器後，透過集合總入口載入的巢狀 enum 比對，在實際 tuple 呼叫端出現 7 個 AOT causes。讓生成的型別輔助模組直接匯入 `@rc2ts/collections/match`，同時由路徑產生器記錄增量依賴，原呼叫端回到 0。

### 泛型參數、必要的生命週期與關聯型別查詢

- [constrained_generic_params.rs](compiler/rustc_hir_analysis/src/constrained_generic_params.rs) 61.94%。收集受約束的參數，以實際條件重排述詞，保留環狀依賴和 late-bound 參數的處理。外部型別環境提供別名展開與 trait 身分比較。
- [outlives/utils.rs](compiler/rustc_hir_analysis/src/outlives/utils.rs) 64.83%。沿用前一批組件收集器。依 rustc interner 的 GenericArg 和 Region 身分去重，保留第一次的 span 及插入順序。
- [project_goals/mod.rs](compiler/rustc_next_trait_solver/src/solve/project_goals/mod.rs) 60.06%。從別名種類及候選記錄的實際宣告取得標籤和建構式，再呼叫已翻譯的關聯型別、固有與自由別名實作。具體化的 opaque 別名求解仍由外部接收者提供，此處只驗證分派和回傳。

### 模式欄位與遞迴檢查

- [pat_column.rs](compiler/rustc_pattern_analysis/src/pat_column.rs) 61.11%、[checks.rs](compiler/rustc_pattern_analysis/src/checks.rs) 60.43%。共用匯入比對允許同一組具名項目重新排序，保留借用迭代、複製、展開及配對順序，依建構子欄位數處理特殊化，遞迴偵測混用的解參照。新增測試涵蓋自動補的萬用模式、opaque 及錯誤傳遞。
- `pat.wild.ts` 取自 `PatOrWild` 的五個方法，獨立相似度 60.22%，不計入完整檔。建構子集合的分割、`DeconstructedPat.specialize` 和模式環境仍由呼叫端提供。欄位範圍與 Option 回呼分開，讓 Native AOT 能辨識配對的迭代器。
- 查詢證明與 inherent 方法共用 `ObligationCause` 和有型別的 `ParamEnv.caller_bounds()`，呼叫端可直接傳入實際資料。

### 明確生命週期、型別走訪與推論回滾

- [explicit.rs](compiler/rustc_hir_analysis/src/outlives/explicit.rs) 60.29%。保留同一條約束第一次出現的 span，遇到壓縮子句或 rigid alias 時不把失敗結果寫入快取。兩個 u32 索引組合為一個 bigint 鍵。借用的 `EarlyBinder.bind_iter` 獨立檢查 60.61%。
- [rustc_ty_walk](compiler/rustc_ty_walk/src/lib.rs) 65.08%。以 `VisitorResult.branch` 與 `from_branch` 共用分支語意，保留 unit、ControlFlow、Result 的中斷和錯誤值。改動後的 [visit.rs](compiler/rustc_ast_ir/src/visit.rs) 仍有 60.55%。混合走訪器以有型別的回呼連接，直接把多個不同類別的方法交給同一個動態呼叫點仍可能出現 Native AOT 多重分派原因。
- [undo_log.rs](compiler/rustc_infer/src/infer/snapshot/undo_log.rs) 61.28%。支援十二個變體與九種 From 轉換，只在快照開啟時轉換一次。只有純粹建構變體且輸入型別身分吻合的 From 可以共用這條路徑。回滾儲存體和反向操作仍由推論環境提供，不把它們計為已翻譯。
- 一度把回滾相關項目併入共用匯出，三個既有入口新增七個 AOT causes。拆出 `@rc2ts/snapshot` 後，以原呼叫端重新驗證通過。

### 型別查詢、關係比較與可變枚舉

- [structural_match.rs](compiler/rustc_ty_utils/src/structural_match.rs) 64.62% 和 [common_traits.rs](compiler/rustc_ty_utils/src/common_traits.rs) 76.67%。共用的 Providers 解析器逐一核對具名查詢、語言項目及剩餘欄位，保留七個常用 trait 的查詢和結構匹配的獨立判斷。綁定求解器時沿用實際的 Obligation 建構子和 EvaluationResult 方法。可能成立的舊求解器結果須再執行 probe，分別檢查錯誤與推論前後的目標是否相同。
- [compare_types.rs](compiler/rustc_const_eval/src/util/compare_types.rs) 75.32%。相同的 interned 型別可提前回傳，其他輸入依序正規化後再依指定 variance 比較。共用的 TraitErrors、ObligationCtxt 和已知約束方法都單獨做相似度檢查，未計入整檔。型別環境、solver 建構、interning、關係計算和推論操作仍由呼叫端注入。
- [resolve_bound_vars.rs](compiler/rustc_middle/src/middle/resolve_bound_vars.rs) 60.19%。對持有資料的可變枚舉保留 payload 與 PartialEq 方法，插入相同值不覆蓋原物件，判斷中途拋錯也不會提前更新。SortedMap 與 LocalDefIdMap 只作借入欄位。

### 推論快照、引用解碼與固定寬度運算

- [snapshot/mod.rs](compiler/rustc_infer/src/infer/snapshot/mod.rs) 67.58% 與 [fudge.rs](compiler/rustc_infer/src/infer/snapshot/fudge.rs) 60.38%。先解析結果並記錄新變數的來源，回滾後依序重新建立五類變數。失敗結果原樣傳遞。從實際宣告驗證索引上限。ConstVidKey 唯一有資料的欄位是 vid，採用獨立數字型別並保留 `from_index`，僅在已驗證端點讀取的路徑使用。共用 [undo_log.rs](compiler/rustc_infer/src/infer/snapshot/undo_log.rs) 借用區域變數後為 60.67%。推論環境與外部操作仍透過已核對的型別介面傳入。
- [ref_decodable.rs](compiler/rustc_middle/src/ty/codec/ref_decodable.rs) 60.08%。先核對巨集實際展開，保留 `decode` 的接收者以及列表解碼順序，使用真正的 MemDecoder 和 LEB128 長度讀取。四組 arena 解碼、六種元素的解碼實作與 interner 由呼叫端提供。本批只涵蓋容器和委派。
- [llvm_siphash/mod.rs](compiler/rustc_middle/src/ptrauth/llvm_siphash/mod.rs) 60.14%、[tests.rs](compiler/rustc_middle/src/ptrauth/llvm_siphash/tests.rs) 60.92%。共用位元組區塊、u64 環繞運算、切片和測試巨集。以有界 Uint8Array 視圖作輸入，直接在同一入口混用 Buffer 和 Uint8Array 仍會產生 AOT causes。保留上游 LLVM 來源、SPDX 與例外說明，套件內容見 [NOTICE.md](NOTICE.md)。

### 內建 derive、整數雜湊、不透明型別與屬性索引

- [copy.rs](compiler/rustc_builtin_macros/src/deriving/copy.rs) 65.94%、[const_param_ty.rs](compiler/rustc_builtin_macros/src/deriving/const_param_ty.rs) 64.60%、[eq.rs](compiler/rustc_builtin_macros/src/deriving/eq.rs) 64.43%、[hash.rs](compiler/rustc_builtin_macros/src/deriving/hash.rs) 71.01%。按 TraitDef、MethodDef 和閉包形狀解析，從原作用域解析符號、路徑與串列巨集。保留簡單型別路徑去重、各種資料欄位與 discriminant 雜湊順序。通用 derive 引擎仍由呼叫端依上游介面提供，相關片段不算整檔。
- 混合執行一度有 20 個 AOT causes。分離直接產生方法與逐欄位回呼，並讓 derive 與 DummyResult 的實作各自匯入依賴，才降到 0。新增多種資料形狀與 UTF-8、emoji 路徑測試。
- [rustc_hashes](compiler/rustc_hashes/src/lib.rs) 60.10%。Hash64、Hash128 共用定寬整數記錄與經核對的 trait 方法，保留 StableHash 的輸入簽章，確認與既有 ABI 建構方式相容。
- [opaque_types/table.rs](compiler/rustc_infer/src/infer/opaque_types/table.rs) 60.80%。以 DefId 數值及 intern 後的 GenericArgs 身分區分鍵，驗證 swap_remove、取出順序及巢狀快照復原。
- [metadata/eii.rs](compiler/rustc_metadata/src/eii.rs) 63.40%。保留 find_attr! 的資料解構、filter_map 和有序索引。屬性由持有上下文的查詢介面提供。

### 雙字指紋與跨 crate 的宣告檢查

- [fingerprint.rs](compiler/rustc_data_structures/src/fingerprint.rs) 60.03% 和 [fingerprint/tests.rs](compiler/rustc_data_structures/src/fingerprint/tests.rs) 60.40%。從兩個定寬整數的順序推導合併、拆分與格式化，逐一核對位移與位元組。泛型實作與 Unhasher 專用實作分開派發，不能交錯使用。[stable_hash.rs](compiler/rustc_data_structures/src/stable_hash.rs) 僅翻譯巨集展開後的 u64 方法，該片段 61.64%，不計整檔。
- [passes/eii.rs](compiler/rustc_passes/src/eii.rs) 61.69%。依查詢順序讀取各 crate，保持首次宣告和後續重複實作的處理順序。診斷取自上游 derive。解析結果的 Macro、Known 與 Error 必須從 [metadata/eii.rs](compiler/rustc_metadata/src/eii.rs) 61.62% 穿透到檢查端，才能在同一個呼叫端正確區分。

### 投影快取和入口查詢

- [traits/project.rs](compiler/rustc_infer/src/traits/project.rs) 60.12%。快照鍵包含索引值及 intern 後的參數與環境串列。插入時複製並凍結鍵，保留參數及 caller_bounds 的物件身分。共用 undo log 只接受可驗證的鍵，沒有擴大任意物件的複製範圍。測試交錯操作投影、區域和不透明型別快照。Term 與 PredicateObligation 仍由外部上下文提供。
- [entry.rs](compiler/rustc_passes/src/entry.rs) 62.96%。透過查詢提供者呼叫已翻譯的 AST 入口分類、CrateType、sigpipe 與 NoMainErr 診斷。OnBrokenPipe 只對應目標規格中的局部列舉。涵蓋函式庫、no_main、四種訊號設定、重複入口、外部入口、空檔與非函式入口。完整 HIR 與名稱解析仍由 TyCtxt 的介面提供，CLI 尚未切換到這個提供者。

### 覆蓋率索引、常數函式與求解器快速路徑

- [mir/coverage.rs](compiler/rustc_middle/src/mir/coverage.rs) 60.50%。從三個 newtype_index! 取得索引與起點，保留攜帶資料的變體及其方法。最初把變體的方法表誤認為另一種列舉，產生不存在的 CoverageKindValue，連帶倒退 18 份。現在按值和型別分開解析，既有的型別引入仍指向實際 CoverageKind。兩種設定均已恢復全部舊檔。
- [const_eval/fn_queries.rs](compiler/rustc_const_eval/src/const_eval/fn_queries.rs) 60.29%。辨識六種 HIR 節點、trait 屬性、閉包錯誤與 debug_assertions，只有需要時才求值診斷內容。
- [eval_ctxt/fast_path.rs](compiler/rustc_next_trait_solver/src/solve/eval_ctxt/fast_path.rs) 63.10%。從上游抽取重跑判斷、型別種類與停滯原因，逐一核對變體所屬型別、名稱和參數個數。數字與物件共用迭代器及分開 push 各留下 1 個 AOT cause，以閉包分流仍有 8 個。採用既有有序 Vec<number> 表示數字索引，記錄保留 ThinVec，兩處呼叫仍是 iter()，混合呼叫端降至 0。這項表示方式只涵蓋已測試的集合操作。

### MIR 編輯、原始碼位置、診斷和查詢

- [patch.rs](compiler/rustc_mir_transform/src/patch.rs) 60.80%。核對 18 個方法、欄位與匯入。保留延遲編輯、同位置插入順序、依清理狀態區分快取、切換 terminator、原始位置及 CFG 失效。敘述的建構與 make_nop 使用先前的投影機制。測了 108 種插入組合，另驗證 Assign 中兩個物件的身分和 span。混合呼叫最初出現 48 個 AOT causes，改成具型別欄位、經檢查的索引、固定形狀的 payload 及 Map.forEach 後消除。大型探針額外讀取 .kind 仍曾觸發 1 個 cause，改為在 JIT 和 Native 比對整份有序敘述與 payload 的序列化資料，個別欄位和物件身分由測試直接核對。apply 依上游消耗 self 的約定只呼叫一次，TS 沒有靜態所有權檢查。
- [coverage/branch.rs](compiler/rustc_mir_transform/src/coverage/branch.rs) 60.46%。沿用實際的 CoverageKind 與 HIR 節點。索引鍵比較 owner 和 local_id，保留順序、peekable 和 let-else。[pp/ring.rs](compiler/rustc_ast_pretty/src/pp/ring.rs) 60.03%。保留泛型索引與可變元素存取，檢查環形佇列的界限和 Some(null)，含 UTF-8 與 emoji 測試。
- [caching_source_map_view.rs](compiler/rustc_span/src/caching_source_map_view.rs) 67.08%。按來源檔案凍結行首位置並重用快取。原先的 Range 類別令編譯器與四個探針各出現 39 個 AOT causes，改用唯讀的 start 和 end 記錄後恢復。個別入口通過仍須驗證整體呼叫路徑。[profiling.rs](compiler/rustc_span/src/profiling.rs) 60.45%。驗證 bitflags 的位元與旗標，透過呼叫端提供的事件記錄器及來源位置格式化介面寫入資料。
- [formatting.rs](compiler/rustc_errors/src/formatting.rs) 60.09%。保留格式化參數和函式註冊。Bun 相容層處理字串、i32、插值、STREQ、英文複數及巢狀選擇。尚未支援 StrListSepByAnd、跨訊息參照與多語系。
- [evaluate_obligation.rs](compiler/rustc_traits/src/evaluate_obligation.rs) 67.11%。沿用 Obligation、快速判斷和已翻譯的求解結果。保留 canonical 查詢模式、推論改變後的模糊結果，以及洩漏、不透明型別、區域約束的優先順序。以具名記錄傳遞建構結果後，混合呼叫從 21 個 AOT causes 降至 0。建立推論上下文、實例化、快照和遞迴求解仍依賴外部介面。另有反例驗證 DUMMY_SP 的完整匯入路徑。

### 具名診斷、索引與 MIR 走訪

- [const_eval/diagnostics.rs](compiler/rustc_const_eval/src/diagnostics.rs) 63.77%。FrameNote 接到 MultiSpan、Diag 和 eager Fluent 訊息產生器，Mutability 取自已翻譯的 AST IR，InternKind 從上游列舉核對。修正插值為空時遺失前置空白的情況。
- [codegen_llvm/diagnostics.rs](compiler/rustc_codegen_llvm/src/diagnostics.rs) 62.32%。二種包裝錯誤會用到派生的 into_diag，從已驗證的 derive 來源和診斷欄位產生輔助實作。核對 10 個 LlvmError 變體與兩種擁有資源的輸入，測試取消、換訊息、UTF-8 和非 UTF-8 路徑。其餘僅作為資料輸入的 derive 仍保留中繼資料，未計為完整巨集翻譯。共用的 [formatting.rs](compiler/rustc_errors/src/formatting.rs) 目前為 60.57%。
- [sorted_map/index_map.rs](compiler/rustc_data_structures/src/sorted_map/index_map.rs) 60.11%。保留 I::new(len) 的邊界檢查、二分搜尋、排序與迭代。由呼叫端提供具有具體型別的索引工廠與比較、雜湊實作。以具名記錄攜帶不同型別的成對資料，避免在 AOT 中混用數字與物件。
- [mir/traversal.rs](compiler/rustc_middle/src/mir/traversal.rs) 60.11%。保留懶迭代、迴圈回邊與重複走訪判斷，跨 130 個節點測試位元集合。Body、mono_successors 與快取由外部提供並核對簽名，先前較窄的消費端投影未計入整檔數。

### 反向圖、覆蓋率與診斷的輸入

- [reversed.rs](compiler/rustc_data_structures/src/graph/reversed.rs) 61.79%、[balanced_flow.rs](compiler/rustc_mir_transform/src/coverage/counters/balanced_flow.rs) 60.34%。反向走訪交換前驅、後繼和節點計數，保留自訂順序。平衡流量圖再由反向 DFS 找出無法抵達終點的環，測試含空後繼與額外邊。讓同一圖型別提供雙向介面後，混合呼叫的兩個 AOT causes 都消失。
- [builder/coverageinfo.rs](compiler/rustc_mir_build/src/builder/coverageinfo.rs) 77.14%。還原巢狀運算式的 HIR 識別、記錄覆蓋點及分支後的匯合。Statement::new 投影 60.30%。首次隔離驗證找不到另外產生的 terminator 片段，現在由 [MIR 介面](src/mir-inputs.ts) 連到既有的 if_ 和型別。自動產生的路徑同時帶入間接依賴的 flow 和衍生巨集型別。清空目的地後只提供已翻譯的 coverage 相依模組，也能建立 Native 入口。
- [matches/user_ty.rs](compiler/rustc_mir_build/src/builder/matches/user_ty.rs) 60.67%。由操作的宣告順序產生標籤與欄位，保留父鏈、惰性迭代及 u64 精度。空投影不會讀取 ADT。
- [packed.rs](compiler/rustc_data_structures/src/packed.rs) 60.44%。核對 u128 的 StableHash 展開（61.43%）和 direct_serialize_impls 的實際引數。單獨抽出兩個原始型別編解碼呼叫時會失去 trait 上下文且相似度不足，改在完整方法內展開 emit_u128 與 read_u128。以具名函式區分轉換、格式化與雜湊的派發。
- [內建巨集診斷](compiler/rustc_builtin_macros/src/diagnostics.rs) 60.48%、[中繼資料診斷](compiler/rustc_metadata/src/diagnostics.rs) 71.22%。依主要區間穩定排列標籤，區間型別的本地別名避開來源圖的 Range。CrateFlavor::full_string 投影 60.04%，沿用已翻譯的 was_invoked_from_cargo。型別化的環境變數區分未設定與空字串。讀值沿用 Bun.env 的字串介面，沒有驗證無效 UTF-8 的環境變數。核對 TargetTuple 兩個分支後讀取共同的 tuple 欄位，沒有將 tuple.rs 計為完整翻譯。
- **待解決**　兩份 implied_outlives_bounds 原型分別達 61.22% 與 60.74%，混合呼叫仍有 AOT causes。分離快速路徑後仍有 4 個，涉及 no_bound_vars、巢狀 key 和泛型回傳。改寫既有 outlives 的分支又會讓它跌破 60%。兩份原型均未納入。

### 衍生比較、繪圖與 MIR 運算元

- [ord.rs](compiler/rustc_builtin_macros/src/deriving/ord.rs) 67.45%、[partial_ord.rs](compiler/rustc_builtin_macros/src/deriving/partial_ord.rs) 65.37%、[partial_eq.rs](compiler/rustc_builtin_macros/src/deriving/partial_eq.rs) 67.23%。由實際的 MethodDef、TraitDef、FieldInfo 與 Substructure 核對回呼。保留 discriminant 和欄位的順序、右摺疊、末尾萬用分支的重用、不可變純量借用的簡化與短路。Ord 引用 PartialOrd 的共用判斷，在建立方法時傳入各自的比較回呼。統一 AST 欄位及標籤後，三者一起執行的 AOT causes 從 54 降為 0。展開環境與 trait 展開器由呼叫端提供。
- [graphviz](compiler/rustc_graphviz/src/lib.rs) 60.21%。沿用 LabelText、Style、GraphWalk 與 Labeller，覆蓋預設樣式、深色主題、字型和省略邊標籤。原有 escape_html 投影不重複計數。
- [as_operand.rs](compiler/rustc_mir_build/src/builder/expr/as_operand.rs) 62.54%。以共用的 BlockAnd、LocalPlace 和 FnOnce 傳遞結果，依實際 Category 和可變性選擇常量、暫存及作用域路徑。相依的 Builder 操作與 TyCtxt 仍由具型別的呼叫端提供。

### 繪圖測試、整數索引與 MIR 暫存

- [Graphviz 上游測試](compiler/rustc_graphviz/src/tests.rs) 60.31%。11 個繪圖案例直接使用翻譯後的繪圖器，在 JIT 和 Native 驗證 DOT 輸出與逸出。移除未提供選項時的動態屬性讀取後，[繪圖器](compiler/rustc_graphviz/src/lib.rs) 為 60.11%，合併呼叫無 AOT causes。
- [idx.rs](compiler/rustc_index/src/idx.rs) 60.04%。沿用泛型 Idx 與 IntoSliceIdx，以 bigint 表示上界。驗證範圍、切片及 64 位元 usize 的偵錯溢位與發行版迴繞。u32 轉換始終檢查界限，未驗證 32 位元目標。
- [as_temp.rs](compiler/rustc_mir_build/src/builder/expr/as_temp.rs) 63.87%。保留作用域、區域變數設定、StorageLive、寫入目的地與排程清理的順序。共用 BlockAnd、LocalDecl 與 SourceInfo 的建構，與 as_operand 串接，其他 Builder 操作和 TyCtxt 仍由呼叫端提供。

### 位元組編碼、定義查找與控制流程

- [def_path_hash_map.rs](compiler/rustc_hir_id/src/def_path_hash_map.rs) 60.11%。核對鎖定的 odht 0.3.1 Config、HashTableOwned 與 UnHashFn，使用既有 Hash64 和 DefIndex 上界，保留 4 個小端序編解碼方法。[相容層](src/host-odht.ts)以 Bun 的位元組檢視和集合支援碰撞、插入、查找及複製。後續已加入此 Config 的 raw_bytes 磁碟格式，驗證範圍見下方的定義雜湊表。
- [builder/cfg.rs](compiler/rustc_mir_build/src/builder/cfg.rs) 62.65%。和 coverageinfo 串接，處理陳述式順序、移出原值、迴圈展開提示及偵錯斷言。異常區塊的偵錯文字使用 JSON，未逐字重現 Rust Debug。CLI 原有的局部投影只處理子集，與完整模組分開。
- [opaque/mem_encoder.rs](compiler/rustc_serialize/src/opaque/mem_encoder.rs) 61.00%、固定寬度編碼投影 60.19%。使用實際 Encoder 所需方法，與 Pu128、LEB128、MemDecoder 交叉驗證。沒有因 trait 預設方法額外計數。
- **待解決**　上層 opaque.rs 原型為 59.92%，檔案 I/O 單獨測試 0 causes，但非同步回傳的位元組物件在 FileEncoder 與 MemDecoder 混合入口仍有 84 個 causes。保留原有局部投影，不計為整檔。

### 區塊、陳述式和生命週期占位符

- [thir/cx/block.rs](compiler/rustc_mir_build/src/thir/cx/block.rs) 61.51%。依 HIR 順序鏡映 let-else 和 unsafe 區塊。Item 雖不產生陳述式，仍消耗原始索引。核對相同語境的祖先區間、模式、運算式與偵錯回呼簽名，呼叫端提供外部資料。
- [builder/expr/stmt.rs](compiler/rustc_mir_build/src/builder/expr/stmt.rs) 63.98%。直接使用已譯的 as_temp、as_operand、CFG，保留呼叫、控制轉移和清理順序。CFG 加入新欄位後仍達 60.58%。實測 Scope、Assign、AssignOp、Return 和非法 Become。合法尾呼叫及需要 region::Scope 的跳轉仍需外部輸入，尚未實跑。
- [placeholder_relation.rs](compiler/rustc_trait_selection/src/error_reporting/infer/nice_region_error/placeholder_relation.rs) 60.13%。核對 derive 宣告、helper 的來源和可用性，從實際標註展開 diag、note、primary_span。診斷變體投影為 71.23%。以 5 個變體驗證具名、匿名和不適用的情況，保留現有 Diag 介面。TyCtxt 和相關查詢由呼叫端提供。

### UTF-8 游標、Shell 替換與生命週期參數

- [shell/mod.rs](compiler/rustc_builtin_macros/src/format_foreign/shell/mod.rs) 60.75%、[shell/tests.rs](compiler/rustc_builtin_macros/src/format_foreign/shell/tests.rs) 61.67%。保留借用字串、位置、替換與迭代器呼叫，翻譯上游 4 個測試。以 Bun 的 UTF-8 位元組檢視和 Unicode 純量讀取實作底層，區分同內容不同儲存區，檢查字元邊界，拒絕孤立代理字元。用膚色、組合 emoji、重音字母與非零起點驗證位移。InnerSpan 投影 60.43%。游標目前只計片段，父模組要等其餘子模組一起通過。
- [nice_region_error/util.rs](compiler/rustc_trait_selection/src/error_reporting/infer/nice_region_error/util.rs) 63.08%。核對上游 fold_regions、RegionFolder 與 DebruijnIndex，相關投影 60.00%、62.15%。透過具型別的 TyCtxt 和 TypeFoldable 介面測試實際摺疊回呼、巢狀繫結、匿名及具名區域、可變參數、閉包排除與非同步回傳型別。混合 AOT 只驗證已測的具體回呼組合。

### 區間集合、定義雜湊表與 MIR 常數分支

- [interval.rs](compiler/rustc_index/src/interval.rs) 60.73%、[interval/tests.rs](compiler/rustc_index/src/interval/tests.rs) 63.33%。原始 7 個測試、稠密參考集合、開閉區間、稀疏矩陣與既有活躍度查詢都會執行。把 RangeStorage 放在集合的共用入口會讓自動解參照多出 2 個 AOT causes。改用獨立路徑後，直接重新匯出類別仍令 3 個入口產生 14、20、11 個 causes。相容層內改用型別別名，Rust 呼叫端照舊具名匯入，6 個相關入口都回到 0。
- [rmeta/def_path_hash_map.rs](compiler/rustc_metadata/src/rmeta/def_path_hash_map.rs) 60.89%。串接借入的 DefPathToIndexMap、索引重映射、OwnedSlice 和實際編解碼。Bun 實作 odht 0.3.1 這組 UnHashFn、小端序 u64 鍵與 u32 值、16 個控制位元組一組及預設 87% 負載率的 raw_bytes。另用鎖定的上游實作比對 13 種規模，從空表到一萬筆含碰撞與覆寫的輸出全部相同。沒有驗證其他表格配置或所有錯誤字串。
- [builder/block.rs](compiler/rustc_mir_build/src/builder/block.rs) 71.69%。與已譯的陳述式、運算元、暫存值、CFG 和覆蓋率記錄整合。實測 let-else 的多區塊跳轉、失敗分支、作用域反向清理和區塊回傳值。外部的模式與型別查詢仍由呼叫端提供。
- [simplify_branches.rs](compiler/rustc_mir_transform/src/simplify_branches.rs) 60.86%。用具型別的 Body 讓既有 MirPass 和 MirPatch 共用延遲編輯佇列，核對求值輸入、SwitchTargets 和 interned list 的參照身份。實測布林、非數字、超過 64 位元的常數以及插入位置。patch.rs 60.57%、MirPass 相關投影 60.02%。

### 格式轉換、傳遞關係與依賴圖反向索引

- [format_foreign.rs](compiler/rustc_builtin_macros/src/format_foreign.rs) 60.21%，含 Shell 與 printf 子模組。先前只輸出游標片段。[printf/mod.rs](compiler/rustc_builtin_macros/src/format_foreign/printf/mod.rs) 60.72%、[printf/tests.rs](compiler/rustc_builtin_macros/src/format_foreign/printf/tests.rs) 79.96%。保留連續模式比對、move 捕獲和問號短路，逐一核對上游旗標與格式對應。測試涵蓋十進位溢位、非零起點、UTF-8 位移和不支援的 emoji 轉換，兩種解析器共跑過 8 項上游測試。
- [transitive_relation.rs](compiler/rustc_data_structures/src/transitive_relation.rs) 60.09%、[tests.rs](compiler/rustc_data_structures/src/transitive_relation/tests.rs) 80.52%。以 18 項上游測試驗證反身、循環、傳遞閉包和最小上界等行為。矩陣與迭代器只計片段。這組實例採純量鍵與陣列迭代，集合不保證順序，FnOnce 限於已驗證的靜態呼叫點。
- [serialized/tests.rs](compiler/rustc_middle/src/dep_graph/serialized/tests.rs) 62.23%。用實際的反向索引片段（61.92%）跑 3 項上游測試，另測同雜湊不同鍵、重複鍵、失敗重試與效能記錄。核對 hashbrown 0.17.2，依上游展開取得 DepKind 的 340 個序號。OnceLock 限單一執行緒，指紋顯示未接編譯器 TLS，父檔仍不計完成。

### 診斷參數、數值上限、JSON、ABI 與 MIR 呼叫邊

- [diagnostic_impls.rs](compiler/rustc_error_messages/src/diagnostic_impls.rs) 60.34%、[limit.rs](compiler/rustc_structures/src/limit.rs) 63.05%。具名匯入可共用公開元組結構的型別與建構子。核對來源與匯出後，才能把同一個定義的自動宣告換成實作。`rustc_privacy` 的診斷匯入恢復分組，從 57.84% 回到 60.71%。保留 i32 以外整數的十進位精度、C 字串的 UTF-8 替換、BOM、組合 emoji 與對齊。`Limit` 採 64 位元 release 行為，上層 `rustc_structures/src/lib.rs` 只有 28.14%，未計入。
- [attributes/util.rs](compiler/rustc_attr_parsing/src/attributes/util.rs) 63.14%。沿用版本解析、內建屬性表與字面值型別，核對 `usize` 的正號、位數、無效字元、溢位與實際診斷順序。屬性解析上下文由呼叫端提供。
- [json.rs](compiler/rustc_target/src/json.rs) 60.14%、[abi_map.rs](compiler/rustc_target/src/spec/abi_map.rs) 60.30%、[canon_abi.rs](compiler/rustc_abi/src/canon_abi.rs) 60.20%。Bun 相容層按 Rust 字串順序輸出 JSON 物件，保留有號與無號 64 位元整數。雙欄樣式保留守衛和原本的匹配順序，核對 40 個 ABI 名稱與實際目標的映射及顯示。`ExternAbi` 僅使用相關投影。
- [outlives/env.rs](compiler/rustc_infer/src/infer/outlives/env.rs) 64.04%、[universe.rs](compiler/rustc_type_ir/src/universe.rs) 60.25%。串接 FreeRegionMap、凍結關係的延遲迭代與訪問快取。以駐留物件識別區域及別名。`mod.explicit.ts` 只計片段，型別、常數和子句查詢由呼叫端提供。
- [add_subtyping_projections.rs](compiler/rustc_mir_transform/src/add_subtyping_projections.rs) 60.44%、[add_call_guards.rs](compiler/rustc_mir_transform/src/add_call_guards.rs) 60.49%。可變與唯讀訪問器共用 `lhs`、`rvalue` 欄位，解決異質陣列的 49 個 AOT causes。用 MirPatch 驗證延遲編輯、呼叫、帶標籤的 inline asm、cleanup 與 256 條前驅邊。型別擦除和外部 CFG 查詢仍借入。
- 擴大組合測試後，HIR 區塊入口曾有 3 個 AOT causes。`ScopeData.Remainder` 和 `BlockSafety.ExplicitUnsafe` 改用共用的泛型載荷類別，保留各自的標籤和資料，回到 0。

### 上限屬性、型別走訪與未對齊欄位的解構

- [limits.rs](compiler/rustc_interface/src/limits.rs) 61.84%。復用 64 位元 `Limit`，檢查屬性的篩選及順序、重複項取第一筆、命令列最小值與數字溢位。解析器的 `parse_limited_all` 投影 61.63%，完整 `parse_attribute_list` 仍須由呼叫端提供。以具型別的數字和明確的空值檢查消除原型中的 7 個 AOT causes。
- [walk.rs](compiler/rustc_type_ir/src/walk.rs) 61.23%。型別走訪器使用堆疊和已訪問集合保持上游順序，驗證陣列、函式參數、動態 trait、樣式和略過子樹。型別和常數查詢採借入的介面，`View` 沿用上游的 `unimplemented!()`。
- [add_moves_for_packed_drops.rs](compiler/rustc_mir_transform/src/add_moves_for_packed_drops.rs) 71.24%。以實際的對齊查詢、MirPatch 和基本區塊測試一次性搬移、cleanup、unwind 與 async 目標。非空投影的型別和反向迭代由呼叫端提供。五個 MIR 處理步驟共用佇列的入口為 0 causes。
- **額外壓測仍待處理**。在獨立實驗裡同時把 packed drop 和 `CheckPackedRef` 接到同一個欄位提供者，`alignment.ts` 的 `ty` 和 `iter_projections` 有 5 個 causes。將 `Place.from` 一律改成類別可以讓這一組歸零，卻使既有五個步驟的混合入口出現 253 個 causes。未採用這個改法，也未把這種額外組合列為已支援。

### 呼叫慣例、巨集診斷、trait 引擎與 MIR 走訪

- [callconv.rs](compiler/rustc_abi/src/callconv.rs) 60.08%、[riscv.rs](compiler/rustc_target/src/callconv/riscv.rs) 62.02%、[loongarch.rs](compiler/rustc_target/src/callconv/loongarch.rs) 62.21%。共用暫存器分類、遞迴結構判定及位移配對。用實際的 Reg、Size 和 CastTarget 組合測試，含可伸縮 SIMD 的拒絕路徑。版面和引數查詢仍由呼叫端提供，panic 的 Debug 字串未逐字重現。
- [log_syntax.rs](compiler/rustc_builtin_macros/src/log_syntax.rs) 61.48%、[compile_error.rs](compiler/rustc_builtin_macros/src/compile_error.rs) 60.15%。用已翻譯的 lexer 和 TokenStream 串接診斷、重試及作用域標記，驗證換行與 ZWJ emoji。透過成對與四欄的載荷類別區分成功和失敗結果，混合入口從 13 個 causes 降至 0。測試只借入識別字序列的列印和單字串解析介面。
- [engine.rs](compiler/rustc_infer/src/traits/engine.rs) 60.19%。沿用既有的 trait 引擎片段，另保留精簡求解器的介面，驗證兩者同時處理 TraitRef、義務和評估。
- [deref_separator.rs](compiler/rustc_mir_transform/src/deref_separator.rs) 60.58%、[mentioned_items.rs](compiler/rustc_mir_transform/src/mentioned_items.rs) 60.08%。串接可變走訪、Place 投影與 MirPatch，測試轉型、呼叫、尾呼叫、解構、行內組合語言及重複項來源。型別查詢及 Body 的讀寫仍由呼叫端提供。新增欄位後 cleanup 的替換位置出現 1 個 cause，在測試確認為 Place 再讀取投影後歸零。前述額外的未對齊混合壓測仍未列入。
- 增量匯入會核對原本的 `::` 別名、斜線路徑和公開性。舊型別宣告轉成具體重匯出前會檢查產生器標頭、擁有者和元組宣告，保留先前和新加入的讀取端。

### 就地向量展開、借用調整、必要常數與 MIPS64 呼叫慣例

- [flat_map_in_place.rs](compiler/rustc_data_structures/src/flat_map_in_place.rs) 60.31%。用 `using` 和 `Symbol.dispose` 表達作用域內的 guard，正常結束時保留重排後的資料，迭代中斷時清理未完成的搬移。以實際 ThinVec 驗證前後共用儲存空間、展開、縮短及拋錯。指標只覆蓋向量內的位置，未實作一般記憶體與 Rust 析構機制。三個靜態選擇的實作可共用入口。另試過把三者傳入同一個動態工廠，仍有 10 個 causes，未採用。
- [adjustment.rs](compiler/rustc_middle/src/ty/adjustment.rs) 60.02%。重用 MIR 的 PointerCoercion 和具名載荷分支，測試自動解參照、借用調整、轉型與 Into 對 From 的轉送。型別檢查的 Mutability 和 lint 使用的借入介面仍分開。
- [required_consts.rs](compiler/rustc_mir_transform/src/required_consts.rs) 60.53%。串接反向後序走訪、可達性、Visitor 和型別走訪器，略過不可達區塊與不需展開的子項，仍會走進有逸出繫結變數的別名。子句走訪和常數查詢由呼叫者提供。共用的 [traversal.rs](compiler/rustc_middle/src/mir/traversal.rs) 保留原有識別型別，相似度 60.07%。
- [mips64.rs](compiler/rustc_target/src/callconv/mips64.rs) 62.25%。用共用的減法、旗標轉換、`try_push` 與 `clamp` 支援傳入值及回傳值分類。測試使用借入的版面和 ArgAbi，在 arm64 裝置執行分類器，未執行 MIPS 機器碼。

### 區間運算、SPARC64、型別 IR、屬性和 MIR 分析

- [wrapping_range.rs](compiler/rustc_abi/src/wrapping_range.rs) 60.62%、[tests.rs](compiler/rustc_abi/src/tests.rs) 69.37%。以 `bigint` 保存完整 128 位元，測試有號延伸、跨界區間、等距時選取順序和格式化錯誤。`@rc2ts/compat/range` 按需匯入區間與迭代器操作。分離 `RangeFull` 和 `fmt.from_fn` 後，既有診斷、詞法及圖演算法入口恢復 0 causes。公開整數欄位的連結會驗證建構子順序、可見性及型別來源。
- [sparc64.rs](compiler/rustc_target/src/callconv/sparc64.rs) 60.14%。測試巢狀浮點欄位、聯合與暫存器前綴。以呼叫端傳入的版面配置資料驗證參數及回傳值的分類，未在 SPARC64 實機執行。
- [region_kind.rs](compiler/rustc_type_ir/src/region_kind.rs) 64.44%、[const_kind.rs](compiler/rustc_type_ir/src/const_kind.rs) 60.65%、[ty/consts/kind.rs](compiler/rustc_middle/src/ty/consts/kind.rs) 66.14%。依實際列舉順序、索引巨集與別名處理雜湊、格式化及建構。已驗證具型別的 `mk_args_from_iter`，接受陣列及固定前綴接惰性尾端。保留錯誤參數供檢查，避免錯誤訊息再次遞迴格式化輸入。
- [lint_and_remove_uninhabited.rs](compiler/rustc_mir_transform/src/lint_and_remove_uninhabited.rs) 64.05%、[check_mut_restriction.rs](compiler/rustc_mir_transform/src/check_mut_restriction.rs) 64.01%。走訪 MIR，移除不可能返回的呼叫邊、檢查受限制欄位的建構與可變借用。型別查詢與診斷仍由呼叫端提供，測試涵蓋不發出 lint 仍須移除目標的情形。
- [cmdline_attrs.rs](compiler/rustc_builtin_macros/src/cmdline_attrs.rs) 60.28%、[parser/cfg_select.rs](compiler/rustc_parse/src/parser/cfg_select.rs) 60.63%。保留注入順序、失敗診斷和分支右側的 token。以已翻譯的詞法分析器配合借入的屬性及擷取介面，測試單一路徑、群組與一般運算式。x64 SSE2 掃描改用具名欄位迭代，避免 AOT 混淆索引和位元組切片。這一階段只涵蓋 `cfg_select!` 的分支右側。

### 來源檔測試、位元遮罩、查詢與 MIR 轉換

- [cfg.rs](compiler/rustc_builtin_macros/src/cfg.rs) 60.28%。沿用 `MetaItemOrLitParser`、`AttributeParser` 和設定求值介面，保留 `MacEager`、錯誤回傳和診斷位置。以實際 token 流驗證 Unicode 識別字、emoji 註解、尾逗號、空參數和多餘參數。`cfg_select!` 完整展開仍有缺口。不同分支共用回呼時，合併測試會有 AOT causes。直接展開九種回傳方法雖能降至 0 causes，原始分只有 32.60%，保留待解。
- [temp_dir.rs](compiler/rustc_data_structures/src/temp_dir.rs) 61.28%。核對鎖定的 `tempfile` 介面，借入 `TempDir` 的 `path`、`keep` 與釋放操作，保留 `AsRef` 和 `Drop` 的分派。以真實暫存目錄驗證保留、清理與重複接管。
- [rustc_span 的 tests.rs](compiler/rustc_span/src/tests.rs) 78.08%。完整執行上游四項測試，涵蓋換行、行號、區間裁剪和正規化前的原始位元組長度。空輸出樹直接從 Rust 產生所需片段，專案內和外部輸出分別驗證相對路徑和 `@rc2ts/source`。BOM 與 CRLF 正規化之前先為原文計算摘要，測試 MD5、SHA-1、SHA-256、UTF-8 和 emoji。Blake3 及需間接儲存的 span 尚未支援。`lib.rs` 只有局部翻譯。
- [init_mask/tests.rs](compiler/rustc_middle/src/mir/interpret/allocation/init_mask/tests.rs) 65.71%。在測試設定執行八項上游測試，配合 `AllocRange` 和 `InitMask` 片段，以 `BigUint64Array` 驗證延後配置、成長、跨 64 位元邊界讀寫和部分覆寫。複製、序列化與雜湊尚未納入這份投影。
- [traits/query.rs](compiler/rustc_middle/src/traits/query.rs) 66.04%。保留 `type_op`、`NoSolution`、`DropckOutlivesResult`、錯誤位置與第一個溢位型別。接上實際宣告後，`method_autoderef.rs` 一度退到 35.65%。具名 `pub use` 改由原來的群組路徑轉送實際介面，讓省略生命週期的呼叫端仍能用相同的型別。只公開列出的三項，驗證同名執行期值不會誤用這條規則，原始分回到 81.74%。
- [mir/query.rs](compiler/rustc_middle/src/mir/query.rs) 69.64%。驗證索引巨集、協程欄位、`BitMatrix`、`ConstraintCategory` 和 `Debug`。多種欄位共用泛型 `iter_enumerated`，測試一般格式、替代格式及巢狀格式化的錯誤傳遞。
- [tail_copy_to_move.rs](compiler/rustc_mir_transform/src/tail_copy_to_move.rs) 61.35%、[unreachable_enum_branching.rs](compiler/rustc_mir_transform/src/unreachable_enum_branching.rs) 60.20%。沿用借用區域分析與 `MirPatch`，測試不同可達性、外部版面查詢失敗、超過 64 位元的判別值。擴充 `Rvalue` 後改用實際變體檢查，避免其他 MIR 呼叫端持有空的 `Discriminant` 欄位，混合 AOT 入口恢復 0 causes。

### 格式化、運算子、遞迴條件、檔案系統及 MIR 參數

- [format.rs](compiler/rustc_ast/src/format.rs) 60.96%。完整模組與原先 CLI 片段共用一份宣告，`format.partial.ts` 從正檔轉送，保留相同的類別、建構式及預設值。空輸出樹也能從 Rust 產生。
- [util/parser.rs](compiler/rustc_ast/src/util/parser.rs) 60.03%。保留運算子解析、優先順序和最外層結構字面量判斷。`ExprKind` 判別值來自實際宣告，和既有片段交叉核對 29 種運算子。舊輸出樹曾掩蓋 `kw`、`token` 的缺失，改為從符號與 token 來源產生所需片段。共用泛型列舉的 `tag` 曾讓兩個無關的索引入口各出現 5 個 AOT causes，改用獨立的 `discriminant`，兩個入口都回到 0。
- [attr/data_structures.rs](compiler/rustc_ast/src/attr/data_structures.rs) 60.10%。遞迴的 `CfgEntry` 支援複製、位置、比較和格式化。原本只辨識列舉宣告的匯入規則漏掉四個舊呼叫端，改由變體宣告核對名稱、次序和位置型別。以真實的 `All(Bool)` 驗證巢狀複製，保留來源實際具有的欄位。改由 `ThinSequence` 收集自己的元素，解決混用容器造成的 AOT 問題。
- [svh.rs](compiler/rustc_data_structures/src/svh.rs) 60.16%。沿用 `Fingerprint` 兩個字的順序，標準庫的十六進位格式化交給 Bun 的 `bigint` 與字串操作。測試零、最高位、最大值、大小寫和 `pad` 的錯誤傳遞。具名雜湊實作避免不同物件的 `hash` 回呼混用。
- [rustc_fs_util/src/lib.rs](compiler/rustc_fs_util/src/lib.rs) 60.04%。對照鎖定的 `tempfile` 版本，實作暫存目錄的一次性接管、保留與釋放。支援 UTF-8 路徑、硬連結、複製回退、覆寫和目錄撞名重試。Windows 條件與權限錯誤在這台 ARM64 裝置上模擬。尚未涵蓋 Unix 非 UTF-8 路徑及 Windows 實機。
- [deduce_param_attrs.rs](compiler/rustc_mir_transform/src/deduce_param_attrs.rs) 60.66%。保留泛型 `Visitor`，依實際 `Body`、`Place` 和走訪介面產生所需投影，相同介面共用實作及上游列舉。測試略過不適用的函式、借用、移動、解構及尾端預設值。混合欄位檢查和參數走訪時，原有 22 個 AOT causes 已消除。

### 條件分支、增量目錄測試、指標檢查與平台查詢

- [attributes/cfg_select.rs](compiler/rustc_attr_parsing/src/attributes/cfg_select.rs) 60.81%。先區分第一個萬用分支之前和之後的項目，再依求值結果移出選中的 token stream。執行已翻譯的右側解析器、實際 `CfgEntry` 和 lint 宣告，從解析器借入屬性解析和診斷服務。測試中文識別字、複製後的條件、重複分支、未選中的原因和解析錯誤。`rustc_builtin_macros` 內的展開仍單獨阻擋。用獨立的 `SmallVec` 儲存項目，簡化的解析器測試可同時處理運算式和項目並達到 0 causes。接上本次完整解析器後仍有 3 個 causes，原始分約 56%，未納入。
- [persist/fs/tests.rs](compiler/rustc_incremental/src/persist/fs/tests.rs) 60.46%。從父模組投影兩個常數和八個函式，`fs.rs` 本身未計數。測試時間戳記、基數轉換、溢位、UTF-8 路徑、替換硬連結和失敗後的清理。先在測試目錄實際建立硬連結探測權限。若系統拒絕，原始測試保留失敗結果，另驗證 JIT 與 Native 的錯誤和清理行為一致。
- [check_pointers.rs](compiler/rustc_mir_transform/src/check_pointers.rs) 66.76%。測試反向拆分區塊、借用投影、陣列排除、未定大小型別和 panic 處理器。只檢查終止指令的身分時未發現 AOT 問題，直接讀取跳轉目標才暴露動態欄位讀取。`std.mem.replace` 現在接收借用欄位的讀寫函式，保留替換順序和舊值。既有 `make_nop` 連帶降到 59.58%，保留原本的提早返回區塊並重用 `bug!` 後回到 60.22%。兩個混合測試仍各有 2 個 causes，改用既有 `BasicBlocks.at` 取得對應區塊後歸零，並驗證同一批新建區塊和原區塊的內容。
- [rustc_public 的 target.rs](compiler/rustc_public/src/target.rs) 60.03%。查詢機器資訊、大小端和指標寬度，編譯器上下文與資料表由呼叫端提供。巢狀借用或回呼失敗後原本的執行緒區域狀態會復原。`JSON.stringify` 自動呼叫 `toJSON` 曾出現 11 個 causes，改由私有 `bigint` 做運算，將可列舉的 `num_bits` 表成安全整數或 `JSON.rawJSON`。直接序列化整份機器資訊及最大 `u64` 都通過，無須呼叫端額外轉換。

### Trait 求值、屬性安全與範本、跨函式的 panic 處理

- [evaluate_obligation.rs](compiler/rustc_trait_selection/src/traits/query/evaluate_obligation.rs) 62.07%。求值端和查詢端共享同一套 `SelectionContext`，用實際來源驗證 `SolverDelegate` 的透明包裝、`From<&InferCtxt>` 和轉型內容，沿用借用物件的身分。驗證新舊求解器路徑、遞迴深度、溢位與錯誤回復。`Goal.new` 和原有格式化投影的原始分分別為 65.30% 和 61.77%。
- [safety.rs](compiler/rustc_attr_parsing/src/safety.rs) 61.95%。從解析器借用來源位置、診斷和屬性路徑服務。保留 lint 延後執行的時機、版本條件及多區段修正建議的順序，測試重複建議與不同巨集展開來源。診斷狀態投影為 62.35%。
- [template.rs](compiler/rustc_attr_parsing/src/template.rs) 60.83%。驗證巨集的建構規則與 17 個呼叫形式，執行預設值、複製、顯示、建議排序和真實屬性呼叫端。先產生部分型別時使用獨立的 `@AttributeTemplate` 匯入，避免完整模組和部分宣告同名。保留靜態切片的共享語意後，混合探針由 3 個 causes 降至 0。
- [abort_unwinding_calls.rs](compiler/rustc_mir_transform/src/abort_unwinding_calls.rs) 69.17%。從 40 種 ABI 的原始標記與資料建立查詢表，驗證 `fn_can_unwind` 的規則、清理區塊及不允許堆疊展開的呼叫。`span_bug!` 保留錯誤位置。與 `MultipleReturnTerminators` 連續改寫同一份 MIR，驗證不可達區塊整理和邊的變化。兩個測試各自建構不同區塊類別再併進同一個入口時另有 34 個 causes，留待共用資料結構後重測。

### MIR 圖快取、暫存值、FFI 查詢與穩定度屬性

- [basic_blocks.rs](compiler/rustc_middle/src/mir/basic_blocks.rs) 原始分 60.00%。將圖的 trait 方法傳給借用圖的檢視，直接使用已翻譯的支配關係演算法和後序走訪。保留共享及獨佔快取的不同失效行為。分開儲存區塊和前驅表，列舉時用具名索引與值。反向後序保留向量包裝，到切片借用處才呼叫 `deref`。這些修改讓混合入口由 39 個 causes 降到 0。原本圖介面反向匯入實作，單獨編譯還有 92 個 causes。傳入方法後兩個入口皆為 0。既有 `.api` 仍提供其他局部走訪所需的欄位，沒有重複計數。
- 為雙向走訪增加 `next_back` 時，新圖單獨通過，舊的支配關係測試、回傳合併和混合 FFI 測試各暴露 AOT 問題。逐項重測後以 JS 私有欄位 `#end` 儲存同一迭代器前後共用的結束位置，保留原型方法。測試涵蓋分支匯合、自迴圈、不可達區塊、保留或失效快取、過期的持有者和越界索引。
- [builder/misc.rs](compiler/rustc_mir_build/src/builder/misc.rs) 67.07%。暫存區、型別環境和整數常數構造沿用實際宣告。五個投影分數為 60.20%、60.18%、60.02%、66.09% 和 61.73%。測試非空位置投影、基本區塊的常數指派、`u64::MAX`、128 位整數及 UTF-8。`Scalar` 目前涵蓋整數，指標仍未納入。
- [ffi_unwind_calls.rs](compiler/rustc_mir_transform/src/ffi_unwind_calls.rs) 72.57%。保留兩個查詢的註冊及借用釋放，以現有 ABI 查表和呼叫端提供的函式簽名檢查跨語言堆疊展開。共用終止指令、工作階段和區塊索引後，上一輪兩個獨立測試合併時的 34 個 causes 已消除，加入實際 FFI 查詢仍為 0。
- [stability.rs](compiler/rustc_attr_ir/src/stability.rs) 原始分 60.00%。完整模組和已有的部分型別宣告共存，檢查不同產生順序。用 `Some`、`Version`、`Err` 具名資料欄位保留列舉意義，避免與其他屬性同名資料混用。涵蓋既有屬性、版本和跨 crate 編碼的混合測試由 34 個 causes 降至 0。衍生巨集的匯入按名稱解析，本次不包含其自動產生的所有方法。

### ABI、MIR 位置與解構、模式借用和特化關係

- [extern_abi.rs](compiler/rustc_abi/src/extern_abi.rs) 原始分 60.12%。以原有的列舉查表規則解析 40 筆 ABI 巨集資料，涵蓋順序、分類、錯誤、顯示及診斷參數。兩個雜湊入口按上游順序把資料交給呼叫端提供的 hasher。格式化和既有查表一起測試。`rustc_parse_format/src/lib.rs` 重新產生後原始分從 60.391% 變成 60.389%，仍通過門檻。
- [mir/tests.rs](compiler/rustc_middle/src/mir/tests.rs) 68.53%。翻譯上游對 `strictly_dominates` 的 13 次斷言，直接使用區塊及支配關係實作。另有位置、敘述及終止指令三段投影，原始分分別為 61.81%、60.96%、60.03%。測試中的指令是 `Nop` 和 `Goto`，沒有涵蓋所有控制流。額外比對唯讀和可變的後繼走訪以及指令名稱。一次從真正的列舉和比對分支建立名稱表，透過閉包讀取 `Map` 後，混合入口的 47 個 causes 降至 0。
- [matches/util.rs](compiler/rustc_mir_build/src/builder/matches/util.rs) 67.97%。涵蓋模式分支的控制流、巢狀 `Or`、去除重複位置和把淺借用提升為深借用。型別識別和投影由呼叫端提供。型別、模式和控制流的局部翻譯為 63.19%、91.18%、60.58%。
- [specialization_graph.rs](compiler/rustc_middle/src/traits/specialization_graph.rs) 60.58%。保留父節點查表、預設實作查詢和屬性判斷，使用 `DefIdMap` 和按 `SimplifiedType` 結構編碼的鍵。尚未整合的編譯器查詢由呼叫端提供。
- [remove_unneeded_drops.rs](compiler/rustc_mir_transform/src/remove_unneeded_drops.rs) 64.50%。`simplify_cfg` 局部翻譯 60.08%，涵蓋工作清單、合併區塊和除錯位置。模擬移出終止指令時需要按原型複製暫存物件。共用終止指令、工作階段與索引容器，依區塊索引讀取切片後，三個轉換與 FFI 查詢的混合入口從 43 個 causes 降至 0。

### 常數檢查、不可達分支、AST 列印和屬性繼承

- [post_drop_elaboration.rs](compiler/rustc_const_eval/src/check_consts/post_drop_elaboration.rs) 64.06%。解析 `find_attr!` 的條件分支，重用 MIR Visitor，在常數上下文裡略過清理區塊，依序判斷 `NeedsDrop` 和 `NeedsNonConstDrop`。測試區分區域變數與投影的 span，檢查查詢短路和同一資料流游標的重用。`ConstCx` 和 `Checker` 等投影為 62.24% 和 60.55%。資料流與診斷使用呼叫端提供的介面。MIR 轉換目錄下另兩個包裝檔還在 58.84% 和 56.13% 以下，繼續保留在未完成清單。
- [unreachable_prop.rs](compiler/rustc_mir_transform/src/unreachable_prop.rs) 68.67%。按後序更新不可達區塊與跳轉表，使用 `bigint` 保存 128 位元的 case。走訪與跳轉表投影分別為 60.04% 和 60.30%。中途逐檔檢查通過，但跨模組的呼叫邊、移動和子型別三個入口出現 18、26 和 2 個 causes。共用與 `MirPatch` 相同的終止指令建構方法，跳轉前檢查區塊索引後三者都回到 0。
- [significant_drop_order.rs](compiler/rustc_middle/src/ty/significant_drop_order.rs) 60.17%。保留兩層追蹤、錯誤傳遞、循環與重複型別處理。測試涵蓋含 Unicode 的模式、切片和巢狀分支。
- [fixup.rs](compiler/rustc_ast_pretty/src/pprust/state/fixup.rs) 60.12%。重用運算子和表達式的優先序介面，保留原旗標預設值和更新順序。判斷敘述結尾的投影達 60.21%，完整 `classify.rs` 仍只有 59.43%。
- [delegation/attributes.rs](compiler/rustc_ast_lowering/src/delegation/attributes.rs) 60.06%。重用屬性和區域索引型別，經由陣列的 `some`、`find` 找到第一個符合的理由，區分預設與繼承，並保留委派端已指定的屬性。
- [util.rs](compiler/rustc_monomorphize/src/util.rs) 69.29%。閉包報表使用 Bun 提供的 `node:fs` 追加開啟，在短寫時完成剩下的資料。驗證 UTF-8 追加與錯誤傳遞。型別與常數別名、繫結和正規化的局部翻譯都保留原始分檢查。

### 匯出符號、穩定性診斷和 Box 投影

- [exported_symbols.rs](compiler/rustc_middle/src/middle/exported_symbols.rs) 原始分 62.67%。保留匯出層級、種類和七個符號分支，將原有的 `Instance.new_raw` 建構、泛型引數和解析投影接到呼叫端。四段來源各 60.49%、60.56%、60.40%、61.56%。驗證逃逸參數、型別長度、錯誤傳遞及不同來源的符號名稱。
- [AST lowering](compiler/rustc_ast_lowering/src/stability.rs) 61.41% 和[屬性穩定性](compiler/rustc_attr_parsing/src/stability.rs) 64.36%。共用語言功能名稱、issue 查表和 `feature_err`，涵蓋外部 ABI、屬性路徑、略過診斷、標籤順序和移除 `staged_api` 建議。功能表取自上游 269 份宣告，這一步只計入兩個呼叫檔。API 保留首個主要位置的語意，尚未整合的衛生資訊、Session 和診斷接收器由呼叫端提供。
- [elaborate_box_derefs.rs](compiler/rustc_mir_transform/src/elaborate_box_derefs.rs) 68.39%。先跑 `Derefer` 再對同一個 MIR body 執行 `ElaborateBoxDerefs`。驗證新增區域變數、指標轉型、除錯資訊投影、沒有 `owned_box` 和包裝型別錯誤。依序完整消耗投影時先複製列舉結果，之後才修改 place。`deref_separator.rs` 重測 60.49%。
- 獨立執行兩個轉換已達 0 causes，混合三套測試資料後仍有 141 個。除錯資訊與編輯清單原本各用只含 `value` 的物件。改為具名的除錯資訊型別，並讓編輯清單的來源位置使用 JS 私有欄位。`patch.rs` 重測 60.31%。另有一組 packed drop 測試混用不同型別控制代碼時出現 202 個 causes。把測試共用的編輯流程改成由使用端傳入實際型別和位置後，兩組都回到 0。

### 快速排除型別、借用身分和動態接收器

- [型別比對](compiler/rustc_type_ir/src/fast_reject.rs) 60.49% 與 [TyCtxt 接合](compiler/rustc_middle/src/ty/fast_reject.rs) 61.33%。保留列舉分支、遞迴上限、提早返回和 `Ty.kind`。對泛型引數、常數和值提供各自的 `arg_kind`、`const_kind`、`value_kind`。同一組型別引數透過共用建構函式取得一致的結構，混合呼叫從 147 個 AOT causes 降至 0。數字和 `DefId` 分別存放，重測特化圖 `Children` 的查找。尚未接上的 interner 和查詢由呼叫端提供，衍生的編解碼及雜湊方法另計。
- [駐留物件的身分測試](compiler/rustc_data_structures/src/intern/tests.rs) 65.77%。核對 `ptr::eq` 解析來源、`new_unchecked` 和比較 trait 後，把借用轉交同一物件，以 JS 身分比較運算實作斷言。保留五個上游比較與會 panic 的 `S.eq`。不同物件即使資料相同也不能相等。直接用 `node:assert` 曾有 6 個 causes，改用原生比較後為 0。本輪只涵蓋借用控制代碼，尚未計入父模組或其他記憶體配置。
- [Cranelift](compiler/rustc_codegen_cranelift/example/arbitrary_self_types_pointers_and_wrappers.rs) 60.08% 和 [GCC](compiler/rustc_codegen_gcc/example/arbitrary_self_types_pointers_and_wrappers.rs) 60.90%。以 JS 方法的 `this` 保留 `pw.ptr_wrapper()` 和 `wp.wrapper_ptr()`。目前支援來源的一種 `i32` 實作，在不同呼叫點混合兩張方法表已達 0 causes。額外的純 TS 實驗把兩張方法表交給同一個動態呼叫點，JIT 正常，Native 仍有 2 個 unknown-object causes，這種擴充情境尚未支援。
- [程式結束碼](compiler/rustc_codegen_gcc/tests/run/exit.rs) 60.14%。依原始簽章排列具名匯入，在 C ABI 尾端省略可選的分號。一起回測 abort、自訂中止、slice 和 tuple 的標準輸出、訊號與結束碼。

### 功能開關、固有實作和記憶體配置讀取

- [功能開關主模組](compiler/rustc_feature/src/lib.rs) 原始分 60.01%，[未穩定功能](compiler/rustc_feature/src/unstable.rs) 71.80%。兩個整檔取代 `lib.issues.ts` 和 `unstable.features.ts`。共用原本就從宣告產生的 269 個功能判斷。子模組經同源的 `to_nonzero` 取得 issue 編號，避免載入時互相等待。保留 `GateIssue`、nightly、環境變數讀取和選定旗標解析，旗標解析器由上層傳入。此輪產生時未設 `CFG_DISABLE_UNSTABLE_FEATURES`，變更組態須重新量分。
- 寫入統計資料使用 Bun 內建的 `node:fs` 與 `JSON.rawJSON`，驗證 UTF-8、超過 JS 安全整數的 `2^53 + 1` 和 `u128::MAX`。時間以毫秒取得，轉為奈秒欄位。穩定雜湊依原欄位順序交給外部 hasher，跳過標示忽略的集合。`AtomicRef<fn(Symbol)>` 的交換與還原只接受主執行緒，拒絕在 Worker 建立或讀寫，未計入通用 `atomic_ref.rs`。
- [固有實作的收集](compiler/rustc_hir_analysis/src/coherence/inherent_impls.rs) 63.87%，`CrateInherentImpls` 投影 63.85%。依 `LocalDefId` 和簡化型別分開存放索引，沿用快速排除的型別鍵。從診斷宣告取得 E0390、E0116、E0785、E0118 與附帶的標籤、說明及建議。測試傳入 HIR、查詢、arena 和診斷接收器，確認處理順序與原始位置。
- [公開 MIR 配置讀取](compiler/rustc_public/src/mir/alloc.rs) 60.50%。與目標平台查詢共用同一個編譯器介面投影、上下文和索引物件，聚合投影 60.10%，原有 `target.rs` 和 `tests.rs` 重測 60.03% 及 62.43%。驗證大小端 128 位元、虛擬表與機器資訊。`Stable`、`RustcInternal`、`CompilerCtxt` 和 `Tables` 是由外部提供的輸入契約，未計入額外整檔。

### MIR 區域變數、型別重映射和函式庫功能收集

- [MIR 區域變數](compiler/rustc_codegen_ssa/src/mir/locals.rs) 原始分 60.15%。驗證唯讀 `Index` 與否定的 `IndexMut` 實作，保留四種位置狀態、初始化檢查和定義時的型別修正。使用端傳入實際區域變數查詢及 `monomorphize`。型別以駐留物件身分比較，警告與除錯訊息傳遞原控制代碼。格式化沿用印出路徑的執行緒旗標，測試例外和巢狀進入後還原。
- 混合呼叫最初有 11 個 AOT causes。物件向量改用內建 `Map` 分別儲存每個索引的值，檢查索引上限和範圍，支援可複製的雙向迭代。從輸入陣列建立索引需要線性時間，列舉走訪保持插入順序。用同一個 `debug` 函式處理兩次印出，區分一般欄位與一對預期值、實際值，最後混合入口回到 0。額外測試未依契約傳入的異形 JS 物件不納入編譯器支援範圍。
- [不透明型別](compiler/rustc_middle/src/ty/opaque_types.rs) 60.15%。沿用 `TypeFolder`，核對生命週期、型別、常數與父閉包引數的反向對應和錯誤分支。型別與常數兩個建構投影分別 71.08% 和 62.77%。借入的泛型引數沿用 interner 身分與一致的資料欄位，分散的 JS 物件形狀會讓 AOT 無法追蹤值。
- [函式庫功能收集](compiler/rustc_passes/src/lib_features.rs) 60.29%。透過傳入的 `TyCtxt` 讀取功能開關、走訪屬性和送出診斷。檢查 `staged_api`、版本字串、衝突 E0711 及保存首筆位置。`FeatureStability` 和預設集合為投影，尚未計入宣告它們的模組。第一次整樹執行發現 `RustcVersion` 型別別名和實作匯入重名，改用原有實作的相對路徑，保留方法核對。

### 區塊降階、型別更新、區域走訪和 MIR 轉換

- [block.rs](compiler/rustc_ast_lowering/src/block.rs) 67.91%。串接 `LoweringContext`、特徵開關和 arena，保留六種陳述式、區域宣告、初始化及遞迴 `let … else` 的求值順序。以空陳述式和末尾運算式對照既有的 `block.partial.ts`。原來的範例編譯路徑仍使用片段。
- [freshen.rs](compiler/rustc_infer/src/infer/freshen.rs) 60.07%。型別與常數的建構片段分別 61.79% 和 64.71%。依變體及變數索引快取，確認重複根節點、借用、提早釋放和三種一次性閉包。經實際 `fold_with` 呼叫並依結果類別判別後再用，AOT 為 0 causes。額外嘗試在 TS 直接把未判別的異質結果送回同個方法，仍有 `unknown-callee`。
- 第一次把新的對應表從 `@rc2ts/collections` 重新匯出後，原有的 `cleanup-pass`、`index-store`、`sorted-report` 混合入口出現 7、5、5 個 causes。以相同測試切換匯出重現，將新類別的路徑獨立成 `@rc2ts/collections/tagged` 並追蹤增量依賴，三者都回到 0，無須變更原測試。
- [hooks.rs](compiler/rustc_middle/src/hooks.rs) 60.36%，巨集展開 64.02%。翻譯 `declare_hooks!` 的函式欄位，核對 14 個欄位各有一處上游指派，測試預設錯誤、指派、複製及巢狀呼叫。同時核對查詢結果的欄位、順序與唯讀性，避免為同名資料結構重複產生型別。加入 `Providers` 後，既有的 `util/mod.rs` 曾降到 48.43%。沿原模組宣告解析到真實的函式表，恢復 60.10%。另試 JS 在同一個欄位交替安裝不同實作，JIT 結果正確，Native 出現 1 個 `many-functions`，這種額外用法仍未解決。
- [visit.rs](compiler/rustc_middle/src/ty/visit.rs) 60.18%。複用綁定層級與旗標，依 `ControlFlow` 保留提前停止，核對自由與後期綁定的生命週期、順序及去重。走訪控制流片段 60.04%。別名展開由編譯器提供，混合測試以實際回傳種類判斷是否繼續。
- [prettify.rs](compiler/rustc_mir_transform/src/prettify.rs) 60.25%。沿用逆排列、反向後序與基本區塊快取，覆蓋連續兩次轉換及投影寫入時複製。兩個可變走訪入口分別使用 `as_mut` 與 `as_mut_preserves_cfg`，前者更新後繼區塊，後者保留控制流程快取。兩種契約分開後由 30 降至 0 causes。逆排列與兩個走訪片段分別 60.22%、60.18%、60.28%。
- [cost_checker.rs](compiler/rustc_mir_transform/src/cost_checker.rs) 60.30%。保留訪問陳述式與終結指令、一般呼叫、尾端呼叫、內建函式、釋放及零大小常數的計分。以 `EarlyBinder` 和實際常數資料測試。位置型別與釋放需求由呼叫端提供。

這批未完整翻譯的上下文、查詢、走訪器與資料建構片段都未另計整檔。

### 記憶體配置、常數修改檢查、合約降階與 ABI 對應

- [contract.rs](compiler/rustc_ast_lowering/src/contract.rs) 75.98%。將函式的前置、後置條件與既有區塊降階串接，保留變數遮蔽、回傳型別、切片與 arena 的求值順序。涵蓋開關、缺少條件及明確回傳。沿用識別字與 `Arc`，其他建構方法及檢查開關由降階上下文提供。
- [offload_meta.rs](compiler/rustc_middle/src/ty/offload_meta.rs) 60.17%。依據 `bitflags!` 的底層整數寬度產生 64 位元 BigInt 旗標，核對型別變體、ABI 配置、切片與指標處理。篩選、轉換和收集按原來的順序一次走完。調整共用的 `TypingEnv` 時原有 `temporary-builder` 出現 6 個 causes。改在按值接收的 `PseudoCanonicalInput` 複製環境，兩個入口都回到 0。
- [check_const_item_mutation.rs](compiler/rustc_mir_transform/src/check_const_item_mutation.rs) 60.30%。接收者、位置與來源查詢共用同一個 MIR 主體片段，含欄位與方法達 61.81%，只取讀取方法為 47.43%。以兩種參數宣告和統一的 MIR 索引表示消除 173 個 causes，另試普通物件參數仍有 1 個 `unknown-callee`。測試涵蓋直接寫入、重新借用、釋放與泛型等診斷，型別環境由編譯器提供。
- [rustc_public_bridge 的 alloc.rs](compiler/rustc_public_bridge/src/alloc.rs) 67.32%。按初始化遮罩、目標位元組序和指標寬度讀取資料。遮罩和複製使用同一輪走訪，保留指標來源的邊界、相對位移與首個錯誤。值、配置與指標轉換由具型別的編譯器上下文提供。測試主體以實際回傳類別判別成功或失敗，22 個 causes 降為 0。
- [rustc_public 的 alloc.rs](compiler/rustc_public/src/alloc.rs) 仍待處理。外層原型雖達 60.91%，串接 `map`、`map_err` 和 `unwrap_or_else` 的轉換測試仍有 causes。這一份及上述各片段都未另計完整檔案。

### 型別樹、樣式列印、未涵蓋樣式與兩種 canonical 查詢

- [typetree.rs](compiler/rustc_middle/src/ty/typetree.rs) 68.81%。擴充 `derive(Clone)` 的共用規則，按欄位遞迴複製擁有的內容，對無資料的列舉保留序數。用修改複製後的子樹驗證原值不受影響。原有 [rustc_ast 版本](compiler/rustc_ast/src/expand/typetree.rs) 仍達 60.20%。
- [print.rs](compiler/rustc_pattern_analysis/src/rustc/print.rs) 60.16%，列印模式的 guard 片段 61.07%。用 `@rc2ts/fmt` 串接格式化、`Cell`、執行緒區域狀態及既有可變性前綴。測試聯集、參考、切片、UTF-8、emoji、寫入中斷及巢狀例外後的狀態還原。型別與 ADT 仍由編譯器上下文提供。
- [lints.rs](compiler/rustc_pattern_analysis/src/lints.rs) 60.47%，`WitnessPat` 片段 60.21%。將真實的樣式欄、遞迴見證樣式與診斷建構串接後，混合入口從 143 降到 0 causes。檢查被隱藏的欄位、沒有可用值的型別、最早錯誤及個別分支的警告。
- [implied_outlives_bounds.rs](compiler/rustc_traits/src/implied_outlives_bounds.rs) 60.03%。兩個查詢共用建立推論上下文與產生 canonical 回應的流程。`enter_canonical_trait_query` 與 `query_compute_implied_outlives_bounds` 片段分別 60.30%、73.13%。曾以 tuple 表示輸入達到 60.86%，與既有呼叫端用的具名鍵不一致，改用相同的具名鍵。串接 `implied_bounds_tys`，涵蓋兩種選項、正規化失敗、查詢失敗和 placeholder 過濾。採用具體鍵與回應類別後，混合入口從 4 降為 0。
- [dropck_outlives.rs](compiler/rustc_traits/src/dropck_outlives.rs) 67.14%。以 JS `Set` 和 `retain` 對編譯器駐留的型別和泛型引數保序去重，保留重複的 overflow。檢查 `ManuallyDrop`、`PhantomData`、所有欄位、析構條件和查詢錯誤。單獨解析 `FxHashSet` 時可見轉匯，載入依賴鎖定資訊後則解析到真正的型別定義。現在分別核對轉匯簽名和套件標記。混合入口從 2 降為 0。
- 兩項查詢尚須由外部提供實際的型別推論、條件求解、ADT 與 arena 操作。這次只計入上述五份完整來源，未把相關片段計入。

### 具名轉匯、簽章編碼及 MIR 指標檢查

- [discriminator.rs](compiler/rustc_middle/src/ptrauth/discriminator.rs) 60.51%。依列舉資料與實際 `Kind` 產生具名的欄位與建構函式，使用既有的 ABI 及雜湊實作。以 `null` 區分 `Option` 的空值，再比較有值的 BigInt，保留 0 與無值的差異。驗證向量、非 C 簽章、選項與 UTF-8 名稱。
- [ptrauth/mod.rs](compiler/rustc_middle/src/ptrauth/mod.rs) 65.90%。只宣告公開子模組、具名轉匯且沒有引用這些名稱的本地項目時，從直接子模組使用 `export { … } from`。保留純型別匯出與值匯出的差異。原先先引入再匯出，重複列出所有名稱，只有約 44%。
- [check_null.rs](compiler/rustc_mir_transform/src/check_null.rs) 69.42%、[check_alignment.rs](compiler/rustc_mir_transform/src/check_alignment.rs) 71.27%。依函式簽名建立共用的回呼欄位，保留 `check_pointers` 的泛型和 `on_finding` 呼叫。原有 [check_pointers.rs](compiler/rustc_mir_transform/src/check_pointers.rs) 由 66.76% 變為 64.61%，`Place` 片段 60.14%。用同一份 MIR 先後驗證空指標和對齊檢查，涵蓋反向走訪、重借用、欄位、零大小型別及檢查開關。
- 純轉匯規則要求已能解析到原始定義。指標查詢、型別、常數及 `projection_ty` 等仍需編譯器提供，未計入完整檔案。測試中 `PassCtx` 對 `Session` 的宣告含不透明標記，開關測試將有實際 `ub_checks` 方法的 session 接到此介面。

### 強連通分量、x86-64 傳參與型別查詢

- [graph/scc/mod.rs](compiler/rustc_data_structures/src/graph/scc/mod.rs) 60.24%。透過圖形的節點和後繼介面，保留迭代式深度優先搜尋和路徑壓縮。用實際的 `VecGraph` 驗證反向邊、重複邊、自循環、註記複製及 16,384 個節點的長鏈。
- [x86_64.rs](compiler/rustc_target/src/callconv/x86_64.rs) 60.12%。分類陣列用 `Uint8Array`，零值代表空位，五個非零值只在分類器內使用。`Result` 中的單位錯誤 `Memory` 和成功的 `void` 以 `null` 和 `undefined` 區分。驗證浮點、整數、布林、向量、聯集、暫存器耗盡及 Darwin 的差異。另一版儲存方式只有 57.14% 且有 1 cause，未採用。
- [type_op.rs](compiler/rustc_traits/src/type_op.rs) 68.41%。沿用 `Providers` 更新語法，保留其他欄位。混合四種正規化、使用者型別及述詞查詢時，以各查詢鍵的實際結構縮窄型別。將述詞的檢查留在 [prove_predicate.rs](compiler/rustc_trait_selection/src/traits/query/type_op/prove_predicate.rs) 解構前，避免在呼叫端重建同一個鍵。該檔由 63.04% 變為 60.47%。
- [normalize_projection_ty.rs](compiler/rustc_traits/src/normalize_projection_ty.rs) 70.99%。使用 `Obligation.new` 與 `Upcast`，在登記時依序迭代實例化結果。覆蓋關聯型別、固有項目、自由別名、值為零的常數，以及歧義、循環、一般錯誤和 rustdoc 的診斷差異。型別環境、推論及尚未翻譯的求解器操作由具名介面借入，未計入完整檔數。

### 版面建構、靜態項目診斷與 MIR 實例

- [layout/simple.rs](compiler/rustc_abi/src/layout/simple.rs) 65.29%。六種建構沿用 `Hash64`、`WrappingRange` 和純量的型別資訊。`Niche` 單獨投影僅 54.25%，改用同一份 [lib.rs](compiler/rustc_abi/src/lib.rs) 中的 `LayoutData`、`VariantLayout` 和實際連接的 `largest_niche` 欄位一起翻譯，片段 61.36%。保留值複製時有效範圍的獨立性。直接使用公開欄位的實驗為 59.84% 且有 6 causes，未採用。
- [statics.rs](compiler/rustc_monomorphize/src/graph_checks/statics.rs) 60.03%、[graph_checks/mod.rs](compiler/rustc_monomorphize/src/graph_checks/mod.rs) 62.74%。接上實際的強連通分量及 `Span.lo_hi`，以型別介面取得靜態項目的引用並送出上游診斷、說明和標籤。函式及全域組合語言的負載仍保留，依上游規則略過。驗證自循環、重複邊、缺少引用、位置排序及 Unicode。
- [builder.rs](compiler/rustc_public_bridge/src/builder.rs) 60.78%。在既有 `MutVisitor` 與 `BasicBlocks` 上翻譯實例本體存取和替換，`Instance.mir` 片段 60.01%。型別查詢、正規化、常數求值及 shim 仍由傳入的編譯器環境提供。
- 實例和可變走訪合用的正式入口為 0 causes。額外合併另一套私有測試環境時曾出現 30 causes，版面測試改用不具方法的普通物件時也曾有 2 causes。這些實驗不列入正式通過數，後續接到更多 MIR 消費端仍須重測。

### 強連通分量測試、MIR 比較順序與候選實作

- [graph/scc/tests.rs](compiler/rustc_data_structures/src/graph/scc/tests.rs) 60.84%。保留上游 15 個測試與 1 個 benchmark，驗證基準回呼能重跑。整數閉包保留分支順序及預設結果，以具體型別分派兩種註記的複製及合併，混合入口由 10 降至 0 causes。
- [canonicalization.rs](compiler/rustc_mir_transform/src/canonicalization.rs) 60.50%。比較運算元時保留投影順序和交換條件，以共用的整數及 tuple 比較和交換操作處理 `Ord` 及 `mem::swap`。直接解析原始 `BinOp` 定義後，可與 MIR 實例本體和走訪共用。若經由整個 MIR 相容模組載入相同列舉，該組曾出現 105 causes。`ty` 及 `is_integral` 由具名查詢提供，沒有把整個 GVN 計入。
- [codegen.rs](compiler/rustc_traits/src/codegen.rs) 60.10%。使用實際 `Obligation.new` 和 [ImplSource.map](compiler/rustc_middle/src/traits/mod.rs) 片段（63.24%）。三種候選保留 `into_iter().map(f).collect()`。`ThinVec` 將陣列所有權移給迭代器，收集時才逐個呼叫，拋錯後不會再次執行。巢狀負載使用獨立欄位，診斷依標籤與欄位縮窄。混合選擇、歧義、溢位、循環和未受約束參數由 11 降至 0 causes。
- 候選查詢的選擇器、推論、區域消除、配置及診斷仍借用編譯器介面。測試以不透明的 `DefId`、`BuiltinImplSource` 和 `ErrorGuaranteed` 檢查身分傳遞，未計入這些型別的實作。

### x86 呼叫慣例、零大小型別與反向存活分析

- [x86.rs](compiler/rustc_target/src/callconv/x86.rs) 60.04%、[x86_win32.rs](compiler/rustc_target/src/callconv/x86_win32.rs) 63.17%。兩個模組共用原始的目標設定及接收端，涵蓋 `regparm`、Fastcall、Vectorcall、x87、巢狀陣列回傳、直接傳遞和 `NoUndef`。接收端宣告在預覽和輸出階段必須讀到相同的 payload 資訊。混合呼叫由 27 降到 0 causes。測試借用實際布局與 `ArgAbi` 中用到的方法，未驗證所有 ABI 或實際 x86 機器碼。
- [remove_zsts.rs](compiler/rustc_mir_transform/src/remove_zsts.rs) 60.27%。透過可變走訪器改寫零大小值，保留既有常數和可觀察的定址操作，略過協程。已分別驗證實例本體、走訪和補丁。額外把數個測試各自使用的私有環境綁成單一入口，曾在位置與運算元處出現 2 causes，加入比較正規化後有 5 個。這個實驗組合尚未通過，不能據此推論整個 MIR 最佳化管線已可連用。
- [liveness.rs](compiler/rustc_mir_dataflow/src/impls/liveness.rs) 60.12%。保留反向資料流及一般與傳遞存活分析，測試直接位置、投影、呼叫、`Yield`、組合語言和除錯資訊。與指標檢查共用 [Place](compiler/rustc_middle/src/mir/statement.rs) 的轉換、間接性和型別投影，測試共用相同的投影型別後從 4 降到 0 causes。完整不動點迭代仍由框架提供。
- `unreachable!` 的 `{:?}` 沿用列舉名稱，尚未印出 `Pair` 的全部負載。把反向名稱查找直接放進共用錯誤入口會影響其他 MIR 呼叫，試過的寫法有 74 到 108 causes。將查表留在單獨的診斷函式，保留既有無參數和純訊息行為。

### 別名的項目種類與協程的區域約束

- [term_kind.rs](compiler/rustc_type_ir/src/term_kind.rs) 61.87%。同一套實作處理九種別名在型別、常數和項目之間的轉換。早期版本另外宣告 `AliasKind`，載入順序不同會讓三份舊檔失去型別身分。改用原有型別匯入後，先載入別名或列舉都通過。`TyKind`、`ConstKind` 與建立常數的片段單獨檢查，未當作整檔。
- [coroutine_witnesses.rs](compiler/rustc_traits/src/coroutine_witnesses.rs) 70.32%。重用 `fold_regions`、`DebruijnIndex`、`Obligation.new` 和 `Upcast`。檢查跨越兩層 binder、略過不參與 trait 的區域變數、替換已擦除區域、假設開關及保留輸出順序。
- 在 [query_response.rs](compiler/rustc_infer/src/infer/canonical/query_response.rs) 擷取 `make_query_region_constraints`，在 [traits/util.rs](compiler/rustc_trait_selection/src/traits/util.rs) 擷取 `with_replaced_escaping_bound_vars`。專用測試檢查子區域與相等關係、反向邊、型別約束及尚待驗證的條件。`RegionConstraint` 的列舉、轉換和展開原型只有 45–52%，故保留借入的子句轉換、`iter_outlives`、placeholder 替換及求解介面。以上來源未算作整檔。
- 直接混用不同種類的 JS 迭代器和陣列回呼曾產生 90 causes。沿用已驗證的陣列迭代器和型別化的 `filter`、`map`、`flat_map`，以 JS 陣列儲存並按需取值。空子序列、零值、提早停止與 UTF-8 輸出均有測試。

### Trait 查詢註冊與 MIR 清理路徑

- [rustc_traits/src/lib.rs](compiler/rustc_traits/src/lib.rs) 60.05%。從模組宣告解析 8 個子模組，按 Rust 陳述式順序把查詢裝入同一張表。`Providers` 具名型別取自各子模組實際的 `provide` 參數。測試兩輪註冊、16 個槽位、既有欄位與覆寫次序，並透過該表執行候選選取與協程隱藏型別查詢。`rustc_traits/src` 共 9 份來源已全數通過，仍須由呼叫端提供查詢上下文。
- 組合查詢後有 19 個 AOT causes。統一 `ClauseCast`、`Obligation.new`、`Upcast` 和追蹤回呼的表示，讓候選選取錯誤用 `kind` 區別於列舉的 `tag`，先降到 6 再歸零。受影響的 [codegen.rs](compiler/rustc_traits/src/codegen.rs) 原始分數 60.07%。
- [remove_noop_landing_pads.rs](compiler/rustc_mir_transform/src/remove_noop_landing_pads.rs) 69.42%。走訪 MIR 的後序，透過 `MirPatch` 移除無作用的 unwind 路徑，沿用已翻譯的 `Instance` 和 `instance_mir`。檢查連續替換、保留有效的 drop、沒有 resume 時不動，以及編輯前後的跳轉。這些結果只涵蓋型別相符的 MIR 呼叫者與正式測試，尚未涵蓋任意組合的外部上下文。

### 共用的索引、閉包和型別查詢

- [coverage/counters.rs](compiler/rustc_mir_transform/src/coverage/counters.rs) 60.97%。覆蓋率計數器接上支配關係、`BalancedFlowGraph`、`node_flow` 和轉錄流程，保留正負項、優先順序與表示式共用。索引巨集依實際 `Self::from_u32` 參數處理 `MAX` 及 `ZERO`，同時檢查三個現有索引的輸出。
- [expr/closure.rs](compiler/rustc_ast_lowering/src/expr/closure.rs) 73.99%。沿用具作用域的函式體轉換和呼叫者的配置介面，依 `find_attr!`、`Movability` 和診斷宣告處理一般閉包、協程、async 和 gen。測試真正的進入與離開順序、失敗後還原、錯誤代碼和訊息。此處借入的 HIR 表達式只含閉包、元組和無標籤的區塊，沒有把父模組算為整檔。
- [representability.rs](compiler/rustc_ty_utils/src/representability.rs) 65.68%。用 `DenseBitSet` 記錄型別引數，經查詢表處理巢狀型別、稀疏索引和循環。`TyCtxt` 提供型別及查詢結果。
- [cmse.rs](compiler/rustc_hir_analysis/src/hir_ty_lowering/cmse.rs) 60.81%。重用 `ExternAbi.as_str` 與型別環境，保留 `LayoutCx.new`、`LayoutCalculator.new` 呼叫。從上游錯誤宣告解析 E0781 和 E0798，測試輸入與傳回分類、無法確定的布局及診斷位置。布局查詢仍由呼叫端提供。

### 串接 HIR 生命週期走訪、表達式分類與覆蓋率查詢

- [layout/invariant.rs](compiler/rustc_ty_utils/src/layout/invariant.rs) 64.80%。透過 `TyAndLayout` 的建構、解參考和欄位查詢，驗證純量、向量、欄位與可用位元模式。測試涵蓋啟用和停用除錯斷言、錯誤內容與 UTF-8。
- [coverage/query.rs](compiler/rustc_mir_transform/src/coverage/query.rs) 64.60%。沿用 `CallKind`、支配關係、`BalancedFlowGraph`、`node_flow` 和計數器，核對 `coverage(off)` 繼承、常數函式、行內展開、提早返回及追蹤次序。
- [util/classify.rs](compiler/rustc_ast/src/util/classify.rs) 60.17%。解析 `ExprKind` 的別名與聯合樣式，依原宣告檢查各變體序號、參數數量與資料。`ExprKind` 和 `TyKind` 共用選擇分支所需的檢視，`YieldKind.expr()` 由呼叫端提供。原先的表達式與敘述介面仍各自驗證。
- [find_anon_type.rs](compiler/rustc_trait_selection/src/error_reporting/infer/nice_region_error/find_anon_type.rs) 60.27%。將 `walk_ty` 直接改成迴圈只有 46.52%。依上游 `try_visit!`、`walk_list!` 與 `visit_opt!` 接回 `VisitorResultForControlFlow` 後，走訪投影也通過原始相似度。保留 `rbv.ResolvedArg` 和 `DebruijnIndex`，延遲執行 `find_map`，找到第一筆就停止。其餘 HIR 走訪由具型別的呼叫端提供。
- 兩個訪客的混合入口起初有 31 個 AOT causes。統一變體欄位排列、依實際覆寫的方法分組並保留動態派送，最後為 0。測試檢查 18 種型別分支的次序與中斷、巢狀函式指標、trait object、路徑、參照、提早與延後繫結，以及進出 binder 前後的深度。

### 布局檢查、分隔符號、原子操作與 E0621

- [layout_test.rs](compiler/rustc_passes/src/layout_test.rs) 62.59%。沿用 `TypingEnv`、`WellFormed` 查詢和診斷收集器，測試兩種求解器的查詢次序、各種布局屬性和失敗路徑。布局計算與謂詞求解由呼叫端提供。
- [lexer/diagnostics.rs](compiler/rustc_parse/src/lexer/diagnostics.rs) 61.41%。由上游 `pprust` 的分支抽出 56 種固定 token 的文字，投影原始分數 64.09%。保留錯誤位置、標籤和巢狀分隔符號候選，測試 EOF、不可見分隔符號、`if let` 和中途失敗。這個投影只接受固定寫法，識別字與字面量由各自的格式化路徑處理。
- [intrinsics/atomic.rs](compiler/rustc_const_eval/src/interpret/intrinsics/atomic.rs) 70.18%。保留 17 種 intrinsic 的參數、讀改寫順序與回傳值，使用既有 MIR `BinOp`。`InterpCx` 和 `Machine` 由呼叫端提供，`InterpResult` 成功時傳值，失敗時傳遞原錯誤物件。測試以 `Atomics` 和 `Int32Array` 核對單一執行緒的讀寫與比較交換。`new SharedArrayBuffer` 在這版 Bun Native 另有 `unknown-callee`，本輪沒有驗證跨工作執行緒同步。
- [named_anon_conflict.rs](compiler/rustc_trait_selection/src/error_reporting/infer/nice_region_error/named_anon_conflict.rs) 68.48%。從宣告讀取 E0621 的標籤、替換、建議與說明，連接參數替換和匿名型別走訪。測試名稱對調、`self`、`'static` 與 impl 排除條件。`&'a mut Buffer<'a>` 可能造成別名衝突時，省略替換並保留拆分借用提示。選用完整註解模式時，巢狀區塊註解轉為安全的單行註解。
- `LateParamRegionKind` 的兩個名稱方法共用關鍵字表，使用局部的 `Kind` 別名後原始分數由 55.92% 到 60.49%。E0621 混合入口原有 90 個 AOT causes，分開 `take().enumerate()` 和 `find_map` 的迭代器型別、驗證參照資料與測試中的區域物件後降為 0。

### 詞法分析的 token tree、常數值走訪、ABI 查詢與 E0623

- [lexer/tokentrees.rs](compiler/rustc_parse/src/lexer/tokentrees.rs) 63.996%。接入現有 `Lexer.next_token_from_cursor`、分隔符號診斷與 token stream，保留可復原錯誤。九組 JIT 與 Native 案例從文字輸入檢查巢狀分組、錯配和 EOF。字串詞法分析不會製造巨集的不可見分隔符號。
- [interpret/visitor.rs](compiler/rustc_const_eval/src/interpret/visitor.rs) 60.43%。保留各種值的預設走訪與方法覆寫。固定變體欄位排列並核對不可用的取值方法，明確標註解譯器上下文參數。遞迴走訪和原子操作一起執行也通過 Native AOT。
- [abi_test.rs](compiler/rustc_passes/src/abi_test.rs) 67.21%。共用 `TypingEnv.post_analysis_no_rigid_aliases`、`as_query_input`、`GenericArgs` 與實例查詢，實際呼叫已翻譯的 `layout_test.ensure_wf`。環境投影為 61.83%，`layout_test.rs` 由 62.59% 變為 62.28%，兩者都守住原始分數門檻。
- [different_lifetimes.rs](compiler/rustc_trait_selection/src/error_reporting/infer/nice_region_error/different_lifetimes.rs) 63.71%。E0623 診斷同時找出兩個匿名生命週期的位置，接回 `is_return_type_anon`，依定義及區域索引比較 HIR ID。測試雙向回傳位置、參數相同或不同、借用檢查器是否加註，以及實際交給 `subdiagnostic` 的建議。建議的最終渲染仍屬下游。
- `ControlFlow` 必須區分帶有 `()` 的中斷與繼續。使用 `null` 代表這裡的單元值，`undefined` 保留給繼續。共用 `Anon` 變體建構器後，含其他診斷的混合入口通過 0 causes。`rustc_ast_ir/src/visit.rs` 的原始分數由 60.55% 變為 60.28%，原有訪客照常停止或繼續。
- 暫緩的嘗試包括 `coverage/graph.rs` 的混合入口仍有 65 個 causes，以及 `query/calls.rs` 的兩個查詢表一起呼叫時有 16 個 causes。後者改成條件分支後仍有 15 個，分數也降至 58.41%。`tokenstream` 的 `eq_unspanned` 與 `push_tree`、`CheckLiveDrops` 的外層包裝和 `literal.rs` 的完整試譯也未達門檻，未計入進度。

### 常數檢查入口、列印請求、生命週期說明與後端呼叫

- [check_consts/mod.rs](compiler/rustc_const_eval/src/check_consts/mod.rs) 63.76%。解析子模組與 `pub use`，核對 `Qualif` 的來源和可見性。保留既有的常數型別投影，`ConstCx` 內的同名資料欄位改用 `const_kind_`，呼叫端仍使用 `const_kind()`。子模組分開驗證和計數。
- [config/print_request.rs](compiler/rustc_session/src/config/print_request.rs) 60.82%。從來源取得 `Print` 的宣告順序，保留延遲組字及路徑分量的比較。原本合併列舉和命名空間會有 32 個動態屬性名稱相關的 causes，改用帶型別的序號後歸零。兩個夜間版選項判斷共 63.23%，既有設定投影 61.44%。這裡處理上游對選項的查詢，CLI 尚未接入所有 `--print` 項目。
- [note_and_explain.rs](compiler/rustc_trait_selection/src/diagnostics/note_and_explain.rs) 62.48%。由來源取得前後綴及 Fluent 訊息，接回已翻譯的 `find_anon_type`、`DiagMessageAddArg`、`Diag.note` 及 `span_note`。檢查 13 種前綴和 3 種後綴，包括中文與 emoji 的參數。混合測試在讀取主標記前確認 `MultiSpan` 實例，消除最後一個屬性讀取原因。
- [GCC atomics.rs](compiler/rustc_codegen_gcc/src/atomics.rs) 76.27%。保留 11 種讀改寫操作、載入、儲存和比較交換。把閉包搬離呼叫點的試譯只有 56.1%。保留原位置，依捕獲值建立有型別的 `FnOnce` 呼叫，檢查有號和無號的比較與記憶體順序。測試記錄傳給 gccjit 8.0.0 介面的操作，不需安裝 GCC 後端。
- [LLVM callee.rs](compiler/rustc_codegen_llvm/src/callee.rs) 69.59%。涵蓋跨 crate、泛型實例、Windows 符號修飾、快取及重用宣告。相關的名稱修飾、查找、屬性投影分別為 60.22%、62.50%、60.09%。測試使用可交給 clang 的 LLVM 宣告。完整的 `CodegenCx` 和其他後端查詢仍由呼叫環境提供。

### 組合語言、GCC 宣告、隱含靜態生命週期及 GDB 除錯資訊

- [intrinsic/amx.rs](compiler/rustc_codegen_gcc/src/intrinsic/amx.rs) 66.85%。核對共用的 Builder 和指令登錄表。驗證 31 種指令、兩種基底寬度及遇到未知名稱時的副作用。測試記錄傳往 gccjit 的呼叫，沒有在手機上執行 AMX 指令。
- [declare.rs](compiler/rustc_codegen_gcc/src/declare.rs) 68.38%。涵蓋符號連結、執行緒區域儲存、區段、重複宣告與定義、例外處理函式及 ABI 間接回傳。保留 `tcx` 和 gccjit 的型別介面，能和指令產生路徑合併執行。
- [mismatched_static_lifetime.rs](compiler/rustc_trait_selection/src/error_reporting/infer/nice_region_error/mismatched_static_lifetime.rs) 61.43%。接回 `RegionExplanation`、`MultiSpan` 和上游的兩個 trait object 訪問器，後兩段各 61.51%、60.44%。同時保留回傳單元和 `ControlFlow` 的訪問方法。分開辨識 crate 和索引、保留首次走訪的順序，測試本地與外部實作、兩種 where 子句、隱含及明確的巢狀界限、`+ '_` 和 Unicode 診斷。合併真實呼叫時曾出現 181 個 causes，沿用來源模組的列舉值、區分有型別的接收者及檢查生命週期欄位後歸零。
- [debuginfo/gdb.rs](compiler/rustc_codegen_llvm/src/debuginfo/gdb.rs) 71.24%。傳遞收集偵錯視覺化檔案和設定模組的投影分別為 61.25%、67.93%。依位元組排序路徑，保留 UTF-8 內容，把整數鍵與物件的篩選回呼分開。檢查冷啟動與增量翻譯的再匯出來源，使用 clang 驗證測試產生的 LLVM IR。

### 配置器、GCC 屬性、函式查找、除錯介面和區域生命週期

- [GCC allocator.rs](compiler/rustc_codegen_gcc/src/allocator.rs) 65.62%。依 `ALLOCATOR_METHODS` 的實際內容展開呼叫。地址寬度、符號可見性和 v0 名稱編碼分別走原始查詢，後兩段為 63.08%、61.93%。記錄 gccjit 宣告、呼叫與錯誤路徑。
- [Cranelift allocator.rs](compiler/rustc_codegen_cranelift/src/allocator.rs) 64.07%。使用同一份配置器方法和共用包裝函式投影（72.40%），從鎖定版 Cranelift 0.138.0 核對指令建構方法的產生來源。外部模組與建構器由呼叫者提供，逐項比對宣告、參數、呼叫、回傳、結束及失敗順序。兩個配置器測試都沒有直接呼叫原生後端產生二進位檔。
- GCC 的 [attributes.rs](compiler/rustc_codegen_gcc/src/attributes.rs) 61.25% 與 [callee.rs](compiler/rustc_codegen_gcc/src/callee.rs) 71.39%。接回已翻譯的符號宣告、特性轉換及連結規則，後兩段為 60.97%、63.26%。涵蓋中斷與一般 ABI、快取命中、弱連結、失敗及兩種目標架構。
- [GCC debuginfo.rs](compiler/rustc_codegen_gcc/src/debuginfo.rs) 60.07%。核對兩套 trait 及上游尚未實作的方法，保留原有空方法與 FIXME。分開表示無位置和有位置但指標為空，外部對應表和控制代碼由呼叫者借入。
- [region.rs](compiler/rustc_middle/src/ty/region.rs) 60.32%。保留區域建構、名稱及格式化。動態屬性名版本出現 21 個 causes，直接改用 switch 只有 58.5%。以固定欄位承載各分支，空欄位用 `null`，混合使用時歸零。首輪有 44 個原已通過的檔案失去 `Region` 投影，修正定義模組與生命週期參數後全部恢復。再匯出的具體型別仍與查詢資料中的不透明宣告不相容。現在只對來源、名稱、可見性及生命週期參數皆相符的公開型別別名共用具體定義。測試包含移除再匯出時恢復原始宣告、錯誤的泛型標頭與增量重建。

### 巢狀函式、診斷巨集、穩定符號雜湊與列舉除錯資訊

- [diagnostics/error.rs](compiler/rustc_macros/src/diagnostics/error.rs) 62.34%。區域 `macro_rules!` 的兩個運算式分支沿用原始 token 展開，保留傳給 `_throw_err` 的參數及呼叫端的提前回傳。比對四個既有展開分支、訊息巨集和 UTF-8 位置。
- [hashed.rs](compiler/rustc_symbol_mangling/src/hashed.rs) 60.27%。保留 `Instance`、`TyCtxt` 和文字、整數寫入的順序。穩定雜湊片段 60.34%，v0 的識別字與 62 進位編碼和配置器共用。`@rc2ts/hasher` 以 Bun 的 `bigint` 實作鎖定版 `rustc-stable-hash 0.1.2` 的 `StableSipHasher128`，兩個 64 位元結果均核對 64 組上游向量及 278 筆文字樣本。原版 Rust 只用來在暫存區產生比較資料。
- [nested_bodies.rs](compiler/rustc_ty_utils/src/nested_bodies.rs) 60.91%。依本地定義索引核對型別檢查根節點，依走訪後序收集巢狀函式，傳回共用的 `ty.List`。13 個 `walk_*` 各為 63.03% 至 82.99%，`Visitor` 預設方法 64.36%，連同引入為 63.99%。`walk_expr` 依原始分支處理 36 種運算式，驗證賦值先右後左、`let` 先初值後模式，以及巢狀篩選與缺少查詢環境時的錯誤。型別、模式及組合語言等仍需外部走訪介面，`intravisit.rs` 只計片段。測試混合不同分支時，縮成位置欄位仍有多種物件形狀。改以 `Expr`、`Stmt` 固定欄位、未使用的資料放 `null`，將運算式欄位減至 13 個，混合入口回到 0 causes。
- [debuginfo/mod.rs](compiler/rustc_codegen_ssa/src/debuginfo/mod.rs) 60.23%。`Variants` 沿用相同的資料欄位，借入的 primitive 由類別表示，整合時從 71 個 causes 降至 0。`IntegerExt` 依 Rust 的配對順序分派 `to_ty`，片段 62.38%。重建含 `Integer.from_size` 的 ABI 投影後為 60.08%。

### 診斷訊息、Cranelift 例外表及 LLVM 回呼

- [message.rs](compiler/rustc_macros/src/diagnostics/message.rs) 65.47%。走訪內嵌 Fluent 訊息的選擇器、未選分支與訊息屬性，保留原始識別字、變數缺漏的提示及 UTF-8 位置。函式引數裡間接出現的變數依原始規則略過。初版讓所有宿主使用者都引入語法樹，導致三個原已通過的混合入口共出現 7 個 AOT causes。改由 `@rc2ts/ftl` 只在需要語法樹的巨集入口建立節點，三個原入口與兩個訊息入口均回到 0。只驗證內嵌訊息，尚未涵蓋完整 FTL 檔案載入。
- [diagnostic_impls.rs](compiler/rustc_errors/src/diagnostic_impls.rs) 60.55%。將不同 trait 的同名方法分開保存在具名類別，接回 `FromIterator`、`Vec.into_iter`、符號格式化及多位置標籤。相容層在陣列串接前檢查標籤與資料形狀，混合入口從 22 個 causes 降至 0。位置文字分段驗證格式化錯誤、組合字元與 emoji，保留單複數提示及可選建議。直接合併的診斷狀態投影只有 59.30%，分開核對原始格式化方法和宿主的 `to_string` 呼叫。
- [dedup_hash.rs](compiler/rustc_errors/src/dedup_hash.rs) 60.32%。由 `Encoder` 和 `SpanEncoder` 的必需方法與區域巨集核對 20 個轉送方法。整數和位元組切片由相容層處理，外部資料沿用自身的 `Hash`。位置仍執行 `with_parent(None)` 後再計算，驗證僅略過父項。
- [toolchain.rs](compiler/rustc_codegen_cranelift/src/toolchain.rs) 66.26%。沿用實際的 `Target` 和連結器選項，`linker_and_flavor` 與 `LinkerFlavor` 片段各為 60.31% 和 60.89%。驗證命令列優先順序、Unix UTF-8 路徑和失敗診斷。此處只推導工具路徑，沒有啟動外部連結器，Windows 分支尚未驗證。
- [object.rs](compiler/rustc_codegen_cranelift/src/debuginfo/object.rs) 65.40%。核對鎖定版 Cranelift 0.138.0、`gimli` 0.33.0 和 `object` 0.40.0。保留 `WriteDebugInfo` 與 `ObjectProduct` 的區段、函式、資料和重定位操作。以記憶體中的外部寫入器驗證 ELF 與 Mach-O 名稱、對齊及位寬錯誤，沒有產生實體目的檔。
- [gcc_except_table.rs](compiler/rustc_codegen_cranelift/src/debuginfo/gcc_except_table.rs) 60.0126%。由長度計算與實際寫入核對位元組序、LEB128、反向動作偏移、型別表次序和填補位元組。分別測試寫入錯誤回傳及 `unwrap` 引起的失敗。相容層提供預設純量寫入與長度計算，自訂重定位仍由外部提供。
- [llvm_cov.rs](compiler/rustc_codegen_llvm/src/coverageinfo/llvm_cov.rs) 62.11%。五個不同的 `FnOnce` 共用同一動態呼叫點會使 AOT 無法判定目標。沿用緩衝區翻譯規則，從同一份方法產生各閉包的直接呼叫，計入引入後各片段均達 60%。驗證 UTF-8、內嵌 NUL、任意位元組和失敗時的釋放。LLVM C++ 寫入器仍透過有型別的外部介面呼叫。
- [profiling.rs](compiler/rustc_codegen_llvm/src/back/profiling.rs) 60.23%。`TimingGuard.start` 和執行緒識別碼投影合計 60.80%。使用獨立的 `@rc2ts/thread` 讀取 Bun 的執行緒編號，核對巢狀事件結束順序、空名稱、emoji 與無效 C 字串。`measureme` 和符號解碼仍由外部提供。額外的 `console.log` 實驗與執行緒模組一起載入時曾出現 2 個 causes，正式回呼入口與原查詢工作入口皆為 0。

### Cranelift 除錯資料、LLVM 診斷與封存檔、型別清單的穩定雜湊

- [archive.rs](compiler/rustc_codegen_llvm/src/back/archive.rs) 60.096%。保留靜態 `ObjectReader` 的個別回呼、物件讀取錯誤和 `link` 的泛型約束。由呼叫端提供已核對簽章的 LLVM、`ArArchiveBuilder` 和 `DEFAULT_OBJECT_READER`。測試涵蓋回呼的成功與失敗，沒有實際串接外部封存程式庫。
- [emit.rs](compiler/rustc_codegen_cranelift/src/debuginfo/emit.rs) 60.14%。接上已翻譯的 `WriterRelocate`、`WriteDebugInfo` 與 `GccExceptTable`，處理空區段的初始狀態、複製、重定位及寫入失敗。JIT 位址使用 `bigint`，外部的 DWARF 及模組介面由呼叫端提供。
- [impls_ty.rs](compiler/rustc_middle/src/ty/impls_ty.rs) 60.68%。`StableHash` 相關片段 60.08%。整合不可變清單的識別、每個工作執行緒的快取和雜湊上下文。`GenericArg.kind`、配置查詢和指標來源的拆解仍由實際輸入提供。
- [diagnostic.rs](compiler/rustc_codegen_llvm/src/llvm/diagnostic.rs) 60.25%。保留 crate 內重新匯出、兩組 C 列舉、七個外部入口及字串回呼。五處 `build_string` 和 `twine_to_string` 分別達標，串接 `InnerSpan` 及 `RustString`。仍需外部 LLVM 提供診斷資料。
- [line_info.rs](compiler/rustc_codegen_cranelift/src/debuginfo/line_info.rs) 72.70%。連同 `walk_chain_collapsed` 等來源位置片段核對，片段 60.16%。沿用 `SESSION_GLOBALS` 的展開上下文，缺少 hygiene 資料及重入時明確失敗。驗證 Unix 原始路徑位元組、UTF-8、位置折疊和逐行記錄，除錯資料來源與行號表的外部方法仍由呼叫端提供。

### 閉包捕捉、穩定雜湊測試、Cranelift 指標與虛擬方法表

- [upvars.rs](compiler/rustc_passes/src/upvars.rs) 60.10%。先收集區域綁定，再檢查路徑解析和內層閉包的查詢結果。以擁有者和區域編號共同識別 HIR 節點，按原順序保留首次使用的位置。共用 `Visitor` 的直接覆寫曾有 41 個 AOT causes。分開模式和運算式的覆寫介面，再由每個收集器持有的走訪器依實際類別分派，混合入口回到 0。模式、欄位、模式運算式、路徑及限定路徑都從原始走訪方法翻譯，相關片段各達 60%。包含 15 種模式、巢狀函式、跨擁有者的同一區域編號及同一捕捉的重複使用。名稱解析與巢狀閉包查詢仍由輸入提供。
- [tests.rs](compiler/rustc_data_structures/src/stable_hash/tests.rs) 61.38%。六個上游測試在 JIT 和 Native 執行。`stable_hash` 和位元集合相關片段各為 60.14%、64.25%。檢查 Linux 路徑元件、UTF-8、空路徑和不同前綴的雜湊區隔。Windows 前綴以已解析的值驗證，沒有在 Windows 執行。
- [pointer.rs](compiler/rustc_codegen_cranelift/src/pointer.rs) 60.18%。按鎖定版本校對 `Offset32` 及 Cranelift 指令。檢查位移縮窄、直接或加寬的位址運算及載入和寫入，涵蓋超出安全整數範圍的 64 位元值。外部指令建構器仍由呼叫端提供。
- [vtable.rs](compiler/rustc_codegen_cranelift/src/vtable.rs) 70.21%。串接上項指標、可變性及常數和虛擬方法表槽位片段，兩個片段各為 64.47% 與 75.18%。驗證間接呼叫所需的位置、型別配置、錯誤傳遞與大位址。實體配置及方法表資料由外部查詢提供。

### Cranelift 堆疊展開、增量產物與名稱解析

- [debuginfo/unwind.rs](compiler/rustc_codegen_cranelift/src/debuginfo/unwind.rs) 63.24%，[unwind_module.rs](compiler/rustc_codegen_cranelift/src/unwind_module.rs) 64.95%。依鎖定的 gimli、Cranelift、object 0.40.0 與 wasmtime-internal-jit-debug 51.0.0 來源核對寫入器和註冊介面。Linux JIT 在 arm64 停用、x64 啟用展開，驗證 LSDA、重定位、結尾的四個零位元組、註冊期間的緩衝區壽命和超過 JS 安全整數的位址。沿用上游的 `EM_X86_64` 與 `define_function_bytes` 未實作分支。實際寫入 ELF、GDB 和系統展開註冊仍由外部提供。
- [work_product.rs](compiler/rustc_incremental/src/persist/work_product.rs) 60.65%。沿用硬連結或複製及原生檔案系統介面。`WorkProductId` 與穩定次序片段 60.74%，`in_incr_comp_dir_sess` 65.26%。涵蓋排序、錯誤路徑、中文與 emoji。鎖定的目錄由呼叫端提供，沒有計入整個存檔流程。
- [resolve.rs](compiler/rustc_middle/src/middle/resolve.rs) 61.74%。連接部分名稱解析、區域 ID 與擁有者查詢。將既有 lowering 操作合在同一個物件時出現 2 處 AOT causes，沿用獨立的操作介面後歸零。清空輸出重建時還發現泛型預設值依賴舊的 `ast.partial`。現在從宣告所在的模組解析預設型別，支援有欄位的列舉和結構，僅供型別使用的 `Item` 以具名泛型宣告連接。不將 AST 片段計入整檔。

### HIR 模式、作用域與靜態連結

- [pat_util.rs](compiler/rustc_hir/src/pat_util.rs) 60.07%。保留略過剩餘欄位的索引修正、`size_hint`、綁定順序、第一個可能匹配的分支、必要變體與明確借用的判別。沿用上游的 `walk`、`walk_always` 和 `is_never_pattern`。十種 `BindingMode` 的類別靜態欄位及混合回呼曾分別產生 10 和 9 處 AOT causes。把常數放入具名空間，讓迭代位置和資料在映射前各自保有明確型別後歸零。
- [codegen_fn_attrs.rs](compiler/rustc_middle/src/middle/codegen_fn_attrs.rs) 64.32%。沿用位元旗標、借用值及查詢介面，重建引用後移除重複旗標片段。既有 `check_inline.rs` 仍有 64.71%。
- [region.rs](compiler/rustc_middle/src/middle/region.rs) 60.43%。以結構內容比對作用域，區分一般節點、餘下敘述與保留的高位索引，檢查格式輸出失敗和最近相容作用域。首次整檔輸出讓 `category.rs` 和四個相依的 MIR 檔案無法取得原有型別。現在從原宣告檢查唯讀建構欄位的可見性、型別、次序及模組身分，通過才沿用完整類別。五份都已恢復。HIR 和執行緒查詢仍由呼叫端提供。
- [GCC 執行測試](compiler/rustc_codegen_gcc/tests/run) 的 `same_symbol_statics`、`verbatim_symbol_names`、`import_linkage`、`static_linkage`、`weak_function_linkage` 依序為 62.29%、60.54%、65.63%、61.95%、67.79%。驗證同一靜態值的別名、保留名稱的前導字元、外部和弱連結的預設及覆寫。只接受能核對的 ELF 別名與返回指令，C 端符號由具型別的介面提供。JIT 和 Native 的返回值與 C 對照測試一致，未實作任意組合語言或 ELF 連結器。

### Cranelift 數值轉換、對齊、組合語言測試與 lint 名稱

- [cast.rs](compiler/rustc_codegen_cranelift/src/cast.rs) 60.72%、[codegen_f16_f128.rs](compiler/rustc_codegen_cranelift/src/codegen_f16_f128.rs) 66.81%。依鎖定的 Cranelift 0.138 宣告核對整數、浮點與輔助函式的指令。軟體浮點單獨建置曾有 17 處無法判定呼叫端的 AOT causes，以具名匯入連回 `codegen_cast` 後歸零。JIT 與 Native 的 158 組指令圖一致。函式上下文和外部函式呼叫的實際建構器仍由輸入提供。
- [overaligned_byval_abi.rs](compiler/rustc_codegen_gcc/tests/run/overaligned_byval_abi.rs) 60.40%。核對 C 端的欄位配置、對齊、填補、整數縮窄和雙向呼叫。以 256 位元組的獨立副本保留傳值隔離。這裡驗證邏輯位移與寫入結果，沒有對 JS 物件的實體位址作對齊保證。
- [asm-tester/src/main.rs](compiler/rustc_codegen_gcc/build_system/asm-tester/src/main.rs) 60.28%。以獨立工作區的鎖定檔查證 `compiletest_rs` 0.11.2，依上游次序建立預設組態、選擇組合語言模式、連接依賴、清理 rmeta 和執行測試。參數用 `Bun.argv` 讀取，支援 Unicode。實際執行器由輸入提供，未模擬非 UTF-8 作業系統參數。
- [lint_name.rs](compiler/rustc_lint_defs/src/lint_name.rs) 60.22%。整檔與既有片段共用符號建構。保留片段的記錄包裝，避免兩處缺少欄位的 AOT causes。依原分段轉小寫，驗證希臘文結尾 sigma、中文、emoji、內嵌 NUL、格式寫入中止和診斷引數轉換。

### 拼接來源的展開測試、穩定 crate 與定義雜湊

- [prelude.rs](compiler/rustc_codegen_gcc/build_system/src/unwinding_difftest/program/prelude.rs) 60.30%、[main.rs](compiler/rustc_codegen_gcc/build_system/src/unwinding_difftest/program/main.rs) 62.64%。沿用上游拼接順序解析跨片段的名稱，兩份實體檔案都完整輸出。共用同一組靜態狀態，依序處理 panic 回呼、欄位與反向釋放、記錄容量和展開期間再次 panic。八組對照包含巢狀 panic 的退出狀態 134。執行測試須提供另外生成的 `body`，產生器和跨 Worker 的全域回呼不在這兩份內。
- [rustc_hir_id 的測試](compiler/rustc_hir_id/src/tests.rs) 72.04%。`StableCrateId` 與 `DefPathHash` 的片段為 60.84%，`DefKey` 與 `DefPathData` 的片段為 60.62%。接上既有 64 位元雜湊、指紋和工作階段，驗證兩部分的雜湊都受 crate 身分影響。輸入用 UTF-8 位元組排序與去重，相同環境變數亦可覆寫版本。分開有資料和無資料的分支，並使用原生環境查詢後，混合入口由 22 處 AOT causes 降為 0。以原始 Rust 方法和 rustc-stable-hash 0.1.2 對照，未設定版本覆寫和使用 `覆蓋🦀` 時共八組結果一致。非 UTF-8 環境變數仍未涵蓋。

### 型別檢查上下文、模式列印與符號診斷

- [typeck_root_ctxt.rs](compiler/rustc_hir_typeck/src/typeck_root_ctxt.rs) 原始分 61.72%。保留函式與巢狀閉包共用的推導上下文、延遲檢查佇列、求解器選擇及註冊前的逸出變數檢查。多種 `RefCell` 混用時原先有 63 處 AOT causes。各容器共用借用狀態的規則，依所裝型別分開存取，所有 `Vec` 沿用同一種容器後降為 0。測試覆蓋重入、借用衝突、提早離開及釋放後取值。型別查詢和兩種求解器仍由呼叫端提供。
- [pattern.rs](compiler/rustc_middle/src/ty/pattern.rs) 原始分 60.30%。串接 `FlagComputation` 的常數片段，處理巢狀選項、非空指標、字元和有號、無號範圍及格式器失敗。第一次在專案外稽核時，固定的相對路徑找不到 `ScalarInt`。改用生成的 `@rc2ts/scalar-int`，另讓匯入追蹤涵蓋未寫分號的語句。純整數操作只需要位元寬度，無須載入整個 MIR 執行環境。原有入口重新匯出同一個類別。
- [符號名稱與定義路徑診斷](compiler/rustc_symbol_mangling/src/test.rs) 原始分 64.73%。保留 `find_attr!` 的屬性及 span 配對、建立通用參數和實例、暫停縮短路徑及診斷順序。統一擁有者 ID 的轉換並用唯讀屬性保存位置，混合入口降至 0 causes。驗證正常和例外返回都恢復原本的路徑設定。查詢、診斷輸出和 `rustc-demangle` 的工作由具型別的呼叫端提供，尚未移植完整的符號還原演算法。

### 同步 panic 的標記與可搬移的格式字串解析器

- [fatal_error.rs](compiler/rustc_span/src/fatal_error.rs) 原始分 61.51%。分別解析單元結構、`impl !Send`、公開再匯出、方法、格式化和 `FnOnce` 的捕捉函式。交叉檢查實際宣告及標記身分，接受調換宣告順序、改名、相依套件別名和多個捕捉函式。標記本身的單元結構投影為 60.00%，未重複算入整檔。改名及搬移套件的測試起初只有 59.08%。把 `Box.new` 的封裝與重拋留在共用的 `@rc2ts/panic`，呼叫端保留 `panic.resume_unwind(value)`，改名後也有 60.16%。所有匯入照常計分。
- `FatalError` 的類別實例帶有自己的方法，無法滿足相容層的 `Send` 資料約束。`thread.Result.map_err` 只在失敗時執行，僅將原始標記轉成錯誤。外形相同的物件、複製出的標記、`null`、`undefined` 和其他例外都原樣重拋。混合數值和物件時，跨層讀取不同形狀的巢狀結果曾產生 AOT causes。測試在內層驗證錯誤，再於外層驗證傳回物件身分，保留數值、物件、巢狀結果及外來例外，混合入口通過 0 causes。範圍限同步呼叫。CLI 的非同步錯誤處理仍由 [driver-interface.ts](src/driver-interface.ts) 提供。
- [格式字串解析器](compiler/rustc_parse_format/src/lib.rs) 在獨立輸出時曾把路徑深度寫入匯入字串。64 層測試由 59.89% 回到 60.50%。改用共用的 `runtimePath` 和生成的 `@rc2ts/scanner-runtime`，深淺兩個獨立目錄得到相同的 TS。相鄰專案沿用相對路徑，原始分 60.48%。單獨建置又揭露了間接用到的相容層和控制流程匯入。解析器和 token stream 現在共用相依追蹤，增量更新會保留仍在使用的路徑，最後一個使用者移除時才清掉。

## 2026-12-30 · 單檔工具的整數除法

含陣列等結構的檔案原先由 `SourceProgram` 直接輸出 JS 除法。同一個 `half(-7)` 在普通純量程式得到 `-3`，加入陣列後卻得到 `-3.5`。已讓兩條路徑共用[整數除法](src/scalar-block.ts)，在每一次除法後向零截斷，保持乘除順序、括號及左右運算元的單次求值。已知非零的常數除數用 `Math.trunc`，動態整數除數用 `BigInt` 做除法並拒絕零。既有浮點和 C 入口各自保留原有表示。此處未擴充整數溢位檢查。

[回歸測試](tests/integer-division.test.ts) 的兩份完整輸入原始相似度為 61.99% 與 67.76%，Native AOT 都是 0 causes。原版 rustc、TS JIT、TS Native AOT 和 LLVM IR 經 Clang 執行的輸出一致。

## 2026-12-30 · Rust Book 的 minigrep 與文字檔

- 來源為 [Rust Book 第 12 章 Listing 12-24](tests/fixtures/minigrep/)。保留上游兩份 `.rs`、詩文和 `Cargo.toml`，來源及授權見 [NOTICE](NOTICE.md)。測試不需要外部 Rust 原始碼、套件登錄或 Cargo。
- 原先入口停在 `unsupported import`，函式庫停在 `無法解析型別 Vec`。現在用 [Rust 詞法分組](src/source-groups.ts)、[use 解析](src/use.ts) 和 [SourceItems](src/source-items.ts) 解析文字工具的宣告。只讓已驗證的標準庫路徑和同一套件的公開函式參與解析。目錄模式按來源樹輸出具名匯入。單檔模式將同套件函式庫保留在獨立的命名空間，可移動 TS 後直接執行。
- `--emit=ts` 的讀檔與 TS rustc 自己的 `File.open` 共用 [Bun 檔案讀取和嚴格解碼](src/std-file-bytes.ts)。資料保留 BOM 和合法的 U+FFFD，遇到無效 UTF-8 回報錯誤。既有同步主機呼叫仍使用 `Bun.mmap`，共用解碼器及 [lines 分行器](src/std-lines.ts)。一行沒有固定長度上限，只有 CRLF 的 CR 會被移除。
- [文字運算式](src/text-expressions.ts) 保留迴圈、向量、條件、閉包、同名遮蔽和靜態方法。[呼叫圖](src/text-program.ts) 只對能到達檔案操作的函式傳遞 `await`。`?` 和 `if let Err` 先求值一次，再決定是否走原本的錯誤分支。標準庫檔案結果和使用者記錄共用一種結果 API，分別建立儲存類別，避免 AOT 將字串與記錄的欄位合併。
- [測試](tests/minigrep.test.ts) 的目錄輸出 `main.rs` 為 62.88%，`lib.rs` 為 63.47%，兩份原始檔依嵌入順序與單一 TS 比較為 64.05%。三份產物均為 Native AOT 0 causes。直接執行函式庫 TS 會驗證原有兩個測試函式。匯入函式庫或執行主程式不啟動測試。相似度包含具名匯入和完整函式，只扣除既有正規化項目和精確辨認的原生標準庫實作。

## 2026-12-30 · 四個文字工具的兩條路徑

- [grep](examples/grep.rs)、[bat](examples/bat.rs)、[tokei](examples/tokei.rs) 與 [wc](examples/wc.rs) 同時走保留原始結構的 TS 翻譯和 TS rustc 的 LLVM 路徑。呼叫端整檔相似度依序為 65.48%、69.77%、64.54%、64.39%。標準庫以外的具名匯入、函式、方法和迴圈都計分。
- [LLVM 端的轉換](src/file-program.ts) 在共用的詞法分組與 `use` 解析之後，將檔案字串、命令列參數和迭代操作對應到 [目標端執行期](src/file-llvm.ts)。控制流程、算術、格式化和函式呼叫仍進入編譯器的 HIR、THIR 和 MIR。檔案與行以指標和位元組長度表示，保留內嵌 NUL，容量可擴充。8 KiB 是起始緩衝區大小，長行不會切段。現階段讀取整個檔案，於主程式結束時才回收。
- 共用匯入解析器時，分組解析回呼與路徑展開會令 Bun 的 AOT 型別分析波及整個編譯器。分出直接讀取 token 陣列的可見性解析、用 `slice()` 複製匯入前綴、讓目標端函式描述和型別檢查用的 `Signature` 分別配置後，`src/rustc.ts` 和 `tests/aot.ts` 均恢復 0 causes。
- [四個工具的回歸測試](tests/file-tools.test.ts) 涵蓋空檔、長行、無尾換行、CRLF、單獨的 CR、Unicode 空白、BOM、NUL、中文、emoji 和非法 UTF-8。以 Bun `1.5.0-canary.1+086e1593d` 重測，四份產物的 `--explain=text` 和 `--explain=guards` 分別為 `Nothing to fix` 與 `No type guard can fail`。手動使用 rustc 對照輸出，另在 LF 純文字上對照 `grep -n`。自動測試不需 rustc。
- `--demo-list` 和 `--demo-check` 直接掃描範例目錄，[尾端註解](DEVELOPMENT.md#新增可執行範例) 可指定獨立預期值。新增檔案無須登記。原生 Termux 的 bunproot Android 容器以離線 npm 套件和獨立編譯器重跑 15 份範例，四象限及逐位元組比對通過，15 份 TS 產物均為 AOT 0 causes。

## 2026-12-30 · 讓原始 minigrep 經由 MIR 產生 LLVM IR

- **同套件匯入已解決**　原先 LLVM 路徑只能處理單檔文字工具。現在兩條路徑共用 [use 解析](src/file-imports.ts) 與[套件讀取器](src/package-library.ts)。[函式宣告與型別](src/file-items.ts) 先解析同套件的公開函式與別名，再處理函式本體。更換套件名稱、函式別名或函式庫路徑仍能編譯。拒絕非公開函式、越界的符號連結及覆寫輸入依賴。
- **錯誤傳遞已接通**　[LLVM 路徑](src/file-program.ts) 將結構、字串向量和 `Result` 對應到[目標端儲存](src/file-values-llvm.ts)，函式呼叫和控制流程繼續經過 HIR、THIR、MIR。`?`、`if let Err`、以 `process::exit` 結束的 `unwrap_or_else` 都只求值一次。讀檔失敗保留目標平台的 OS 錯誤碼，讓 Rust 程式自行決定如何顯示及退出。Linux、Android 和 macOS 依目標選擇取得 errno 的函式，本輪實跑 Linux 和 Android。
- **大小寫與 UTF-8**　使用 `to_lowercase` 時才由 Bun 產生 [Unicode 對照資料](src/file-unicode-llvm.ts)，由目標端處理會展開的 `İ` 與依前後文判斷的希臘字母 `Σ`。測試涵蓋空的環境變數、中文與 emoji 檔名、內嵌 NUL、長行、超過千筆結果及損壞的 UTF-8。向量保留指向原文的切片，忽略大小寫時仍印出原文。
- **Native AOT 已恢復 0 causes**　把解析 TOML 的動態物件直接帶入編譯器會影響整個呼叫圖。改由 CLI 提供型別明確的來源讀取函式，並在 Unicode 對照表建置處固定 `TextEncoder` 的呼叫型別。編譯器核心和[自行提供函式庫的測試入口](tests/file-library-aot.ts) 均通過。相似度仍按上方原始兩份 Rust 與 TS 計算，沒有排除使用者的匯入或函式。
- **驗證**　[minigrep 測試](tests/minigrep.test.ts) 比對 JIT 與獨立編譯器產生的 TS、MIR、LLVM IR，並用 LLVM 19 的 `llvm-as`、`opt -passes=verify` 和 Clang 檢查。另用官方 rustc 作參考，18 組輸入在四象限與 QEMU x86-64 共 90 次比對，stdout、stderr 和結束碼相同。[Android 隔離驗收](tests/release-android.sh) 另行核對兩個容器的套件依賴及實際輸出。
- **範圍**　目前只處理文字工具需要的同套件公開函式和部分型別，仍缺一般跨 crate 型別解析、完整標準庫和所有權檢查。LLVM 端讀取整個檔案，借用的文字與暫存配置保留到程式結束，大檔案和大量大小寫轉換會增加記憶體用量。

## 2026-12-31 · CLI 工具的參數和無換行輸出

- **入口判斷已修正**　原先只有讀全檔的程式才進入文字工具的解析路徑，單獨使用 `env::args().collect()` 或 `process::exit` 會在 `use` 或名稱解析時失敗。現在[兩條路徑共用詞法判斷](src/file-imports.ts)，保留舊的 `nth` 純量最佳化。缺少方法或索引型別不合會指出操作。
- **參數和迭代**　[TS](src/text-expressions.ts) 與 [LLVM](src/file-slices-llvm.ts) 支援參數向量、取值、半開區間切片、`join`、`iter().enumerate()` 和數值範圍。LLVM 以字串切片共享原始位元組，拼接前先計算總長度。TS 以 `$iter(...).enumerate()` 保留呼叫順序，這個 echo 的原始相似度從 58.29% 升至 64.29%。
- **同步輸出**　未等候的 `Bun.write` 遇到隨後的 `exit` 可能丟失大筆輸出。改用 Bun 內建 [writeSync](src/std-write.ts) 按 UTF-8 位元組補完部分寫入，標準輸出與錯誤輸出分流。LLVM 沿用 `write_slice`。以包含 NUL、CRLF、emoji 的大檔驗證，保留末行無換行的原文。
- [四象限測試](tests/cli-tools.test.ts) 比對三種 echo、參數迴圈、yes、直接呼叫 `std::process::exit(0/1)` 和 cat。原始分數達 60%，TS 產物及編譯器核心均為 AOT 0 causes。另測 `use std::process; fn main(){ process::exit(1); }` 可正確退出，原始 55.17%，未列入達標清單，未變更計分規則。

## 2026-12-31 · 全域 process、Result 入口和串流讀檔

- 經確認後，無別名的 `use std::process;` 改成 `void std.process;` 保留原始 use 的位置。呼叫處使用 Bun 的全域 `process.exit`。`as` 重新命名時仍建立明確的區域綁定。上方的短例原始相似度由 55.17% 提升到 61.82%，沒有開啟對照評分，兩路和兩種入口的結束碼皆通過。
- [TS 型別和運算式](src/text-expressions.ts) 與 [LLVM 端](src/file-program.ts) 支援文字工具的 `Result<(), Box<dyn std::error::Error>>` 入口、`?`、`File::open` 和 `BufReader`。TS 在入口以 `$main` 接住傳遞的錯誤字串，保留一般 JS 例外。LLVM 以帶標籤的 Result 交給目標端處理。保留一般錯誤的 Display 文字與未處理錯誤的 Debug 顯示差異。
- [Bun 讀取器](src/std-reader.ts) 以內建檔案 API 讀取分段資料，重用緩衝區，遇到跨段的行才擴充。換行和未完成的 UTF-8 字元可落在不同讀取區塊。[LLVM 讀取器](src/file-reader-llvm.ts) 使用 libc 的 `fgetc` 與 `getline`，在結束或提前退出時回收資源。`bytes()` 不做 UTF-8 解碼，`lines()` 逐行嚴格驗證。
- 未修改的 [Voctl/rat](https://github.com/Voctl/rat/tree/7bf6d79d05efca6ba3bb242080462389312b076a) 用 `byte as char` 將每個位元組分別視為 Unicode 碼位。TS 與 LLVM 輸出已和原版 rustc 比對。TS 原始相似度 60.51%，Native AOT 0 causes。建置時將非同步開檔方法放在 File 命名空間，結果進入呼叫端前檢查具體儲存類別，避免未知的物件形狀。
- [獨立回歸測試](tests/stream-tools.test.ts) 包含全部 256 種位元組、NUL、長行、UTF-8、BOM、無尾換行、無效資料、缺檔及空檔。兩份輸入原始分數為 64.78%、61.89%。其餘 `Result` 型別、錯誤轉換及任意位置的 `?` 尚非完整 Rust 實作。

## 2026-12-31 · 逐行保留尾端資料

- [VecDeque 相容層](src/std-deque.ts) 用兩個堆疊做攤銷 O(1) 的 `push_back` 和 `pop_front`，避開陣列逐項搬移和 AOT 回報的 6 個索引問題。[目標端佇列](src/file-queue-llvm.ts) 以環狀緩衝區重用每格的位元組，保留的文字不會被下一次 `getline` 蓋掉。取出後仍使用的值會另外複製。
- 兩路支援文字佇列、簡單 tuple 回傳和解構、`usize` 解析，以及字串和參數切片的 `{:?}`。為了讓數值一致，目前解析上限採 JS 的安全整數範圍。Debug 跳脫使用 Bun 提供的 Unicode 屬性，Unicode 版本仍可能與不同版本 rustc 有差異。
- 未修改的 [Luquor/pintail](https://github.com/Luquor/pintail/tree/abd22db68becba533f4d51c2505d00ba403076b6) 原始相似度 72.82%，Native AOT 0 causes。用長行、CRLF、NUL、特殊檔名和 8 萬行輸入與官方 rustc 逐位元組核對，TS、TS AOT 及兩種 LLVM 最佳化共 96 次通過。原作的限制值 0 會保留所有行，譯後也維持此行為。
- [回歸測試](tests/stream-tools.test.ts) 額外驗證佇列成長、取出後再放入、空佇列與 emoji 連接符。`std::process` 以 use 解析器提供的 `as` 位置區分顯式別名，包含重新指定相同名稱。

## 2026-12-31 · 工具使用的向量

- [宣告及運算式](src/text-expressions.ts) 讀取 `Vec<T>`、`Vec::<T>::new()`、`vec![...]`，空向量亦可從同一作用域第一次 push 的簡單運算元取得元素型別。未指定回傳型別的函式會保留完整主體。[共用解析](src/item-syntax.ts) 會跳過 turbofish，避免把型別引數當成比較式。
- [LLVM](src/file-slices-llvm.ts) 讓整數與布林向量共用既有向量的容量、索引檢查和切片，依元素寬度載入與儲存。此階段支援文字、字元、布林、i32、u32、usize 和部分 u8 操作。任意巢狀容器、型別參數的完整統一及借用檢查仍待實作。
- [CLI 測試](tests/cli-tools.test.ts) 包含泛型向量、推導負整數、切片、迴圈、函式參數和型別不符。連同檔案、串流及 minigrep 共 11 項 840 次斷言通過，編譯器核心和產物均為 AOT 0 causes。

## 2026-12-31 · 多檔工具、路徑及可重用的文字緩衝區

- **已解決**　[共同模組讀取器](src/tool-modules.ts) 從二進位入口載入 `mod x;`，辨認 `x.rs` 和 `x/mod.rs`，處理巢狀檔案、`crate`、`self`、`super`、具名別名和直接函式路徑。單檔 TS 內嵌相依項目，目錄輸出保留檔案樹。LLVM 使用同一份相依圖，將讀到的檔案列入 `dep-info`。遇到找不到檔案、重複來源、私有項目或越界符號連結時回報錯誤。尚未涵蓋循環匯入、跨套件重匯出和任意模組可見性。
- [Bun 讀取器](src/std-reader.ts) 和 [LLVM 緩衝區](src/file-buffer-llvm.ts) 支援 `while let Ok(n) = reader.read_line(&mut buf) && n > 0`，保留原始換行，以位元組計數。`chars()` 則逐個 Unicode 純量計數，單次索引可省去暫存向量。`PathBuf` 在跨模組邊界保留路徑文字，LLVM 的 `stat` 以目標架構選擇欄位偏移。
- 直接呼叫 Bun 的同步檔案函式曾讓 AOT 無法判斷呼叫目標。現在以只傳入一個路徑的同步回呼執行，每次操作獨立，不快取檔案狀態。可變 tuple 使用固定欄位，跨函式時回到一般 tuple。這些改動也讓 [rat](https://github.com/Voctl/rat/tree/7bf6d79d05efca6ba3bb242080462389312b076a) 和 [pintail](https://github.com/Luquor/pintail/tree/abd22db68becba533f4d51c2505d00ba403076b6) 原始分數提升到 63.66%、74.53%。
- 未修改的 [wc-clone-rust](https://github.com/b14nk-dev/wc-clone-rust/tree/5bfa480ecc6dcea374f624c1b9626af853ab27e8) 五檔通過。`error`、`file`、`path`、`scanner`、`main` 原始分數依序為 79.92%、66.22%、62.78%、61.81%、69.00%，合併輸出為 63.96%。每檔和合併版均為 AOT 0 causes。26 組輸入分別比對兩種 TS 入口、各自的 AOT 執行檔和 LLVM 的 `-O0`、`-O2`，156 次的 stdout、stderr、結束碼皆與官方 rustc 編出的程式一致。另以 LLVM 驗證 x86-64 Linux IR 並產生物件檔。
- [獨立測試](tests/tool-modules.test.ts) 涵蓋具名函式和結構別名、私有匯入、巢狀 `mod.rs`、可變 tuple、檔案類型、符號連結、無效 UTF-8 和跨緩衝區的 emoji。工具、串流、檔案和 minigrep 共 13 項 1,026 次斷言通過。

## 2026-12-31 · alloc、core 與二進位十六進位輸出

- **已解決**　[工具匯入解析](src/file-imports.ts) 接受只會影響 `no_std` 的 `cfg_attr`、`extern crate alloc` 和 `extern crate core`，解析 `String`、`Vec`、`fmt::Write`、具名別名和 `as _`。處理範圍是使用這些路徑的主機程式。仍需要 Bun 或目標端的系統函式庫，尚無裸機執行環境。其他未知屬性仍會報錯。
- [Bun 位元組操作](src/std-bytes.ts) 用 `Uint8Array.subarray` 保留原始資料，切塊不用複製。[LLVM](src/file-bytes-llvm.ts) 也沿用檔案讀取及切片，`fs::read` 跳過文字解碼，`read_to_string` 照常驗證 UTF-8。[格式解析](src/file-format.ts) 由兩路共用，涵蓋補零、欄寬、大小寫十六進位、ASCII 判斷和寫入字串。另支援簡單的 `impl Default` 和同模組的測試函式。
- 未修改的 [rune-hexdump](https://github.com/alexile/runes/tree/2f4dd839b1784697bd26ec04df729ca1989c5daf/crates/common/rune-hexdump) 函式庫原始相似度 66.78%，以 `env::args` 寫的預設入口 64.52%，合併 66.88%。每份 TS 均為 AOT 0 causes。函式庫內的 10 個測試通過。外部 CLI 依賴 clap，驗證時用兩個獨立入口分別呼叫 `hexdump_default` 和 `hexdump`。
- 以官方 rustc 編譯相同入口，逐位元組比對單檔及目錄版的 Bun、兩個 TS AOT 執行檔和 LLVM `-O0`、`-O2`。預設格式 66 次、自訂格式 270 次，輸出及結束碼皆相符。含 0 到 255、無效 UTF-8、空檔、檔案錯誤、0/3/8/16/23 欄及側欄開關。JIT 與 AOT 編譯器輸出的 TS、MIR、IR 相同。
- [獨立回歸測試](tests/byte-tools.test.ts) 和工具、檔案、串流及 minigrep 共 15 項、1,225 次斷言通過。測試資料在暫存目錄自建。

## 2026-12-31 · 直接迭代參數及獨立測試函式

- **已解決**　[標準庫](src/std-file.ts) 讓 `env::args()` 直接提供迭代器，也保留明確呼叫 `collect()` 的形式。Bun AOT 把入口掛載在 `/$bunfs/`，因此遇到這類虛擬入口時第一個參數改取真正的 `argv0`。後續參數即使有相同前綴也照原樣傳遞。單一模組可生成 `const env = std.env;`，顯式 `as` 仍建立具名綁定。`use std::process;` 仍為 `void std.process;`。
- [共同語法](src/file-imports.ts) 讓普通執行檔略過獨立的 `#[test]` 函式。TS 保留能翻譯的函式，呼叫 `main` 時不執行測試。若測試主體需要額外的巨集或測試框架，產物會以註解標示略過，原始分母仍含該段程式碼。函式內的固定陣列和 `for &item in &[...]` 兩路共用向量的元素型別。
- [Rust Rosetta](https://github.com/rust-rosetta/rust-rosetta/tree/34542ed573c4e8d02fa8ca06732b75fbec1a9cb8/tasks) 未修改的 `command-line-arguments`、`leap-year`、`towers-of-hanoi` 原始分數 60.00%、83.87%、75.00%，TS 產物 0 causes。逐一指定相同的第一個參數給官方 rustc 編出的對照程式，30 次執行全數相符。另有[自建測試](tests/cli-tools.test.ts) 驗證空字串、emoji、不同入口名稱、失敗斷言不自動執行及一般函式的錯誤不會被忽略。

## 2026-12-31 · 巢狀函式與 Unicode 字元映射

- **已解決**　[函式作用域](src/item-syntax.ts) 把區塊內的函式登記在該區塊，TS 保留巢狀宣告。LLVM 為函式配置獨立名稱，兩路都拒絕跨作用域存取及捕捉外層區域變數。範圍限於函式本體中直接宣告的普通函式。
- [TS](src/text-program.ts) 和 [LLVM](src/file-program.ts) 以 Unicode 純量比較字元區間、開閉端點及 `|` 替代模式。`char as u8` 取碼位的低 8 位元。[UTF-8 走訪](src/file-chars-llvm.ts) 逐次前進目前字元的位元組數，`chars().map(f).collect()` 回傳字串時不必建立字元向量。Bun 側以 `for...of` 走訪字元。在 TS 測試函式內亦可用數字區間的 `map`、`all` 及完整字串切片。
- [rot-13](https://github.com/rust-rosetta/rust-rosetta/blob/34542ed573c4e8d02fa8ca06732b75fbec1a9cb8/tasks/rot-13/src/main.rs) 保留兩個測試函式，原始分數 66.50%，核心與產物均為 AOT 0 causes。兩版 CLI 的三種輸出相同，LLVM 驗證後印出 `Encoded: Qb lbh ybir nccyrf?`。一開始為驗證單一字元用 `Array.from` 建立陣列，整合版本出現大量 AOT 警告。改以碼位判斷 UTF-16 長度，釘住輸入陣列型別，警告歸零。
- [自建案例](tests/char-tools.test.ts) 按官方 rustc 驗證第一個字母位移後仍保留組合記號。額外將命令列可傳入的 1,112,063 個非 NUL 純量分成 54 批，Bun、TS AOT、LLVM `-O0`、`-O2` 共 216 次比對無差異。

## 2026-12-31 · 沒有資料的 enum 成員和混合模式

- **已解決**　[octet 的 InputKind](https://github.com/oddurs/octet/blob/04ef02b09247de6382554565b8b36979cd18f161/src/main.rs#L819-L830) 全部四個成員都沒有附帶資料。原本的[布局讀取器](src/source-groups.ts) 硬性要求每個成員都有括號。現在區分 `A`、`B()` 和 `C {}`，單態化也保留這個區別。兩路在所有分支共用模式檢查，能發現錯誤的欄位、重複綁定、參數個數及缺漏分支。
- [來源輸出](src/source-program.ts) 對單純的無資料列舉保留 `enum`。有資料的成員採用具名聯合型別，依成員解構。把 tuple 直接傳入解構參數，消除了選中該分支才出現的 AOT `builtin-property`。[LLVM](src/aggregate.ts) 沿用已知建構式的欄位投影，仍未處理任意執行期變動的 discriminant。
- 原始 `InputKind` 宣告相似度 82.00%，搭配獨立的四路匹配入口為 64.56%，兩者均 0 causes。原 `octet` 入口已通過該宣告，仍有其他未支援的項目，未計為完整 CLI。[自建案例](tests/enum-tools.test.ts) 逐一測試四種成員，分數 60.96% 至 63.58%，AOT 0 causes。含布局、Phase 4、Phase 5 的 20 項測試，262 次斷言通過。

## 2026-12-31 · Path 和檔案中繼資料

- **已解決**　[check-that-file-exists](https://github.com/rust-rosetta/rust-rosetta/blob/34542ed573c4e8d02fa8ca06732b75fbec1a9cb8/tasks/check-that-file-exists/src/main.rs) 的實際用法是 `Path::new`、`exists` 和 `display`。這次也補了 `std::fs::metadata`、`path.metadata()`、`is_file`、`is_dir` 以及具名與別名匯入。Bun 以 [statSync](src/std-path.ts) 跟隨符號連結，LLVM 沿用[各目標的 stat](src/file-path-llvm.ts)。中繼資料保存讀取當下的種類，每次路徑查詢則重新取得。尚未涵蓋權限、時間戳及所有檔案屬性。
- [map 閉包](src/iterator-map.ts) 接受單一運算式與 `|&x|` 參數。切片迭代按需套用，提早離開不再執行後續副作用。[獨立測試](tests/path-tools.test.ts) 包含跨模組查詢、目錄、失效連結、NUL、空字串、Unicode 和錯誤型別。
- 未修改的 Rosetta 入口相似度 73.00%，AOT 0 causes。兩個版本的 TS、MIR、IR 一致，六種檔案狀態共 30 次執行和官方 rustc 一致。與字元、模組整合後 4 項測試、357 次斷言通過。

## 2026-12-31 · 命令列浮點數及連續的問號運算子

- **已解決**　[temperature-conversion](https://github.com/rust-rosetta/rust-rosetta/blob/34542ed573c4e8d02fa8ca06732b75fbec1a9cb8/tasks/temperature-conversion/src/main.rs) 的 `env::args().nth(1).ok_or(...)?.parse()?` 可讀取 `f64`。在失敗時立即傳遞原本的錯誤，缺少、空白和格式無效的參數會產生不同訊息。主機解析用 [Number](src/std-parse-float.ts)，[LLVM](src/file-float-llvm.ts) 使用受字元集合和結尾檢查約束的 `strtod`，防止自動接受空白與十六進位格式。
- [固定精度](src/std-fixed.ts) 和原有 fmt 相容層共用十進位捨入。保留負零、無窮大及 NaN，精確中點取最接近的偶數。工具路徑的 `f64` 支援欄寬和小數位數，尚未涵蓋全部格式指令或任意型別的 `FromStr`。
- 未更動上游程式，相似度 69.59%，AOT 0 causes，JIT 和 AOT 編譯器輸出的 TS、MIR、LLVM IR 逐位元組一致。含邊界值及隨機樣本的 1,245 次比對都與官方 rustc 相符。[獨立測試](tests/float-tools.test.ts) 含 `.125` 類中點及錯誤訊息的跳脫，和字元及路徑功能合併驗證共 3 項測試、406 次斷言通過。

## 2026-12-31 · 數值 Ord 及可變切片

- **已解決**　[泛型宣告](src/ordered-slices.ts) 接受單一 `T: Ord` 或 `where T: Ord`。TS 保留泛型函式，使用 [切片檢查](src/text-slices.ts) 和以原陣列為底的檢視。[LLVM 編譯路徑](src/file-items.ts) 在定義函式的模組按引數實例化，[交換](src/file-slices-llvm.ts) 直接寫回原來的元素。`clone` 仍複製陣列。範圍限 `i32`、`u32`、`u8`、`usize`，TS 整數需在安全範圍內。
- [TheAlgorithms 的 bubble_sort.rs](https://github.com/TheAlgorithms/Rust/blob/976f1cdcdab3fab85301c38b28c28e6c5c503e9a/src/sorting/bubble_sort.rs) 保留 3 個測試。測試模組引用的兩個外部判斷函式由[測試環境傳入](src/text-test-imports.ts)，正式入口不會執行測試。原始檔 66.02%、另寫的呼叫入口 75.69%、合併檔 69.50%。兩個編譯器入口產出的 TS、MIR 與 LLVM IR 相同。24 組陣列測資與官方 rustc 比對無差異，超出範圍的交換結束碼為 101。
- [獨立測試](tests/sort-tools.test.ts) 用選擇排序測試重複數字、子切片、空陣列、別名及型別錯誤。極短的呼叫範例起初為 58.21%，把數值陣列的 `{:?}` 交給[共用格式掃描器](src/std-print.ts) 後為 60.94%。與字元映射、模組匯入整合時，Bun 對函式表取值的型別產生疑問，分別在讀取點用 `instanceof FileFunction` 檢查。主編譯器和外部載入器兩種入口均為 0 causes。

## 2026-12-31 · 共同的宣告、型別和模式語法

- **解析已接通，尚未計入整檔**　以 1,140 份產物為基準，現有 [BodyReader](src/body-syntax.ts) 已能讀取大部分受阻函式的本體。對照完整匯入及逐項聚焦匯入，許多檔案仍同時需要跨模組方法、泛型、閉包和模式判斷。單獨修第一條錯誤通常無法解除整個檔案的阻擋。
- [項目](src/body-declarations.ts) 將函式和方法的簽章與本體放在一起，保留獨立的 `impl`、關聯項目、實作目標和可見性。[型別](src/body-type.ts) 區分泛型參數、生命週期、關聯型別與 `where` 條件。[模式](src/body-pattern.ts) 保存 `ref`、`mut`、結構、切片和替代式，單一名稱等解析作用域時才決定是綁定還是單元變體。
- 對 1,137 個尚未通過的輸入做獨立語法預篩，Linux ARM64 可完整讀取 1,091 份項目列表，x64 可讀取 1,100 份。此診斷可先拆出尚不支援的 crate 屬性，巨集仍可保留 token tree。這些數字只表示可繼續做語意檢查。實際翻譯仍須驗證屬性、巨集、依賴、型別、呼叫和產物。
- `bun test tests/body-{declarations,type,pattern}.test.ts` 通過 15 項測試和 236 次斷言。專案嚴格檢查 5,182 檔通過。尚未改變輸出或相似度算法。

## 2026-12-31 · 文字巨集與同模組的輸出函式

- **已解決**　[共用路徑](src/macro-functions.ts) 在同一作用域內核對整段 `macro_rules!` 與後續獨立函式，保留具名轉錄器。已宣告的本地巨集若在後續函式內被使用，仍需先展開才可採用。格式化輸出沿用[同步寫入](src/std-write.ts)，[標準串流](src/host-stdio.ts) 按需取得格式化片段，寫入失敗時關閉產生器。格式化函式本身拋出的例外原樣傳出。
- [print.rs](compiler/rustc_driver_impl/src/print.rs) [完整產物](output/rustc_driver_impl/src/print.ts) 60.72%。透過重新匯出找到既有 `FatalError.raise`。兩種目標設定均為 1,141／2,277（50.11%），新增一份，前 1,140 份均保留原始分數。另有一份互斥 `cfg` 的巨集試作若保留停用的分支才會達標，未採用。
- [測試](tests/macro-functions.test.ts) 在暫存目錄自建最小的標準庫名稱索引，使用實際編譯器來源及錯誤處理。驗證 UTF-8、emoji、NUL、嵌套巨集、寫入唯讀描述符及格式化例外。ARM64 和 x64 設定的產物和混合入口皆為 AOT 0 causes。整合時另修復無效 `#[test]` 診斷，七個測試檔共 37 項、1,050 次斷言通過，編譯器入口 0 causes。

## 2026-12-31 · 模式比對的求值順序

- [模式轉換器](src/body-match.ts) 接收由作用域解析的變體、型別、欄位與常數，將每個分支的檢查和綁定交給呼叫端。只對有需要的運算式建立暫存，避免重複求值。`|` 各支的綁定必須相容。若有 guard，不可合併不同來源或省略下一次 guard 判斷。
- 在混合呼叫環境把 tuple 變體表示成帶數字鍵的物件，使用 `v[0]` 會出現 3 個 AOT causes，改成 `v._0` 後歸零。一般 tuple 仍保留 `v[0]`。安全時將欄位和固定 tuple 合併成解構宣告，`let Some(x) = ... else` 可共用同一個變數做空值判斷。
- [模式測試](tests/body-match.test.ts)與[解析測試](tests/body-pattern.test.ts)共 15 項、208 次斷言通過。涵蓋跨 BMP 的字元區間、巢狀變體、綁定重名、一次求值及守衛副作用。所生成的測試入口在 JIT 和 Native AOT 一致且 0 causes。尚未單獨增加整檔數。

## 2026-12-31 · 完整輸出與平行驗證

- **已解決**　重新產生 `output/` 時，舊的清理程序會暫時刪除正在使用的輔助檔。一次平行 x64 檢查在讀取 `Integer.enum.ts` 時失敗。現在先寫出路徑、保留有效投影，再清除過時項目。重複輸出相同的宣告投影時，檔案時間不變。重測該模組的兩份 x64 與一份 ARM64 輸出皆為 0 causes。
- 修正排序共用語法的判定，避免 `&mut [u8; 8]` 和關聯陣列型別誤入切片工具的翻譯路徑，保留原本的項目巨集診斷。模組、排序、樹狀輸出與相關測試共 28 項，419 次斷言通過。

## 2026-12-31 · 依來源作用域解析方法簽章

- [宣告索引](src/body-catalog.ts) 區分同名重匯出、別名、固定型別或重複參數的特化 `impl`、trait 預設實作和關聯型別。透過 [模組索引](src/modules.ts) 查找兄弟模組的方法與已展開的宣告。每個型別保留原始解析作用域。
- 在兩個目標設定預篩，原 ARM64 候選集的 958 份檔案共有 20,566 次已知的具名跨檔匯入，均能讀取對應宣告。另以 ARM64 檢查 1,060 個實際方法和生成的查詢簽章。這些結果尚未驗證每個呼叫的 trait 約束或可執行性。簽章查詢也不會把提供端計為已翻譯。
- [測試](tests/body-catalog.test.ts) 直接使用專案內的 `compiler/`，無須相鄰的標準庫來源。連同型別、模式和宣告共 30 項、415 次斷言及嚴格型別檢查通過。

## 2026-12-31 · 混合宣告中的 lint 巨集

- [巨集處理](src/lint-macros.ts) 在呼叫端展開原始規則，用定義端的 `$crate` 核對 `Lint`、`LintVec` 和 `LintPass`，保留靜態值、借用、宣告順序與多個 pass。跨模組引用的靜態值須能確認實際匯出。已有的訪問器翻譯共用同一套邏輯。
- 預篩 22 份受阻檔案，辨識 85 個靜態值和 63 個 pass。原本 27 份相關輸出不變。未處理完訪問器本體的檔案繼續列為未完成。[兩個架構的測試](tests/lint-macros.test.ts) 和既有測試共 4 項、176 次斷言通過，含實際靜態物件、失敗案例及原生執行。

## 2026-12-31 · 資料宣告與可呼叫的變體

- [資料宣告](src/body-data.ts) 保留具名欄位和泛型，tuple struct 以類別的 `_0` 等欄位共用建構與解構。單元枚舉優先使用原生數字 enum，負數判別值或靜態方法則改用具名常數與數字聯合，避開 AOT 的反向索引。帶資料變體用具名工廠建立具標籤的聯合型別，含方法時共享原型。
- [測試](tests/body-data.test.ts) 驗證九種宣告和跨檔呼叫，在 JIT、Native 上比對逐值結果，0 causes。連同型別、宣告和模式解析總計 21 項、300 次斷言。單獨取出的短混合枚舉會因建構器膨脹而低於門檻，暫只用於開發測試。未新增人工審核，整檔必須另行計分。

## 2026-12-31 · 依宣告與表達式翻譯完整函式

- [整檔轉換](src/body-emitter.ts) 先登記所有函式和同模組方法，再以[表達式](src/body-expressions.ts)和[純量規則](src/body-operators.ts)逐段檢查並產生 TS。既有語法拒絕的索引模組可以從相同來源重新嘗試，不能沿用半份輸出。保留 `cfg`、可見性、泛型、借用物件、呼叫位置與巢狀作用域。無法確認的函式、純量可變參照和跨運算式的提前返回仍會阻擋整檔。
- [測試](tests/body-emitter.test.ts) 涵蓋可變 receiver、泛型 enum、tuple 解構、Option、迴圈、閉包、UTF-8 長度、非 BMP 比較、重名變數及錯誤拒絕。索引樹中的切片範例原始相似度 76.13%，JIT、AOT 實際結果一致，0 causes。六個測試檔共 40 項、537 次斷言通過。
- 短範例 `my_func` 的 `for i in a..b` 可用 `for (let i = a; i < b; i++)`，完整具名 `i32` 匯入版本只有 41.80%。即使用檔內 `type i32 = number` 也只有 51.96%。兩者都沒採用，不會略掉型別或更改分母。

## 2026-12-31 · 呼叫端型別推導

- [型別推導](src/body-inference.ts) 保留 receiver 及每個量詞的來源模組，檢查特化、欄位權限、輸入型別和借用。參數位置的 `impl Trait<K>` 只有在核對單一轉換方法和無條件同型轉換實作後，才可在外部呼叫端採用實際的 `K`。不改寫提供端的泛型宣告。
- 兩個架構各抽查 1,060 個方法，能具體表示的簽章從 775 增至 945。這是供後續呼叫檢查的階段數據。[跨檔測試](tests/body-inference.test.ts) 和型別、索引共 17 項、268 次斷言通過。

## 2026-12-31 · 避免誤選特化 impl

- [補強項目](src/body-inference.ts) 已用反例驗證同名量詞不能冒充同名的具體型別。重複參數須能證明為同一個型別，保留預設型別和生命週期，拒絕遞迴的預設參數、未驗證的外部呼叫慣例，以及缺少安全上下文的操作。兩個架構的可解析樣本數都維持 945／1,060。索引、推導、型別和整檔轉換測試共 23 項、338 次斷言通過。

## 2026-12-31 · 借用物件與實際的跨檔呼叫

- [輸入與匯入](src/body-bindings.ts) 共用原始模組索引，依引用的欄位及方法建立泛型物件的輸入介面。保留具名 `use` 的原始名稱與別名。跨檔自由函式必須能載入實際模組，且 Bun 可在 TS 中找到值匯出。只找到簽章、空模組或同名型別均不足以建立連結。
- [測試](tests/body-bindings.test.ts) 在兩個架構套用同一組跨檔讀值、條件判斷、可變方法及具名函式別名。JIT、Native 實際輸出一致，單檔和呼叫端各為 0 causes。另驗證不可存取的欄位、尚未證明的 impl 約束和錯誤引數會被拒絕。共 13 項測試、199 次斷言以及嚴格型別檢查通過。

## 2026-12-31 · 集合別名、具名再匯出與建構器

- [集合模組](src/collection-aliases.ts) 核對鎖定的 rustc-hash 和 indexmap 來源、具名再匯出、泛型別名、行內模組與建構器。[巨集](src/macro-transcribers.ts) 保留固定 `ident`、`ty` 參數和 `$crate`。[主機端集合](src/host-hash.ts) 以 Bun 的 Map、Set 儲存鍵值，實作所選 64 位元版本的 FxHasher。使用方仍須核對 Rust 鍵的相等性和 JS 身分相等是否相容。可變值與 Entry 族只提供這份來源需要的介面。直接繼承 Map／Set 的試作有 34 個 AOT causes，採組合後歸零。
- **已解決**　專供符號鍵及複製語意的投影和新公開別名重名，改用 `::@FxIndexMap` 區分。一般型別投影須核對實際匯出的泛型參數，不能把同名的值或巨集字串當成型別。保留 [canonical_symbols.rs](compiler/rustc_attr_ir/src/canonical_symbols.rs) 60.00%、[resolve.rs](compiler/rustc_middle/src/middle/resolve.rs) 61.74%。
- [fx.rs](compiler/rustc_data_structures/src/fx.rs) [整檔輸出](output/rustc_data_structures/src/fx.ts) 65.75%。兩個架構各 1,142／2,277，新增一份，既有零流失，1,141 份原始分達標，另有先前核准的一份。新增與有差異的整檔均為 0 causes，跨檔集合呼叫及編譯器核心各為 0。已重新產生 `output/`。[測試](tests/collection-aliases.test.ts) 自建最小標準庫索引及依賴來源，另用實際本機 registry 重測，兩者各 3 項、62 次斷言通過。

## 2026-12-31 · 跨模組 enum 與模式

- [匯入解析](src/body-bindings.ts) 透過原始作用域比對變體的定義模組和 enum 身分。具名別名與萬用匯入仍須能找到可見來源。帶資料的輸入只投影被讀取的欄位和完整標籤集合，借用的值在模式內保留參照層級。數字枚舉須連到實際的數值定義。
- [反例](tests/body-bindings.test.ts) 包含另一 enum 的同名變體、錯誤欄位、錯誤 arity、缺少可見性和缺少實際函式。4 項、72 次斷言與專案嚴格型別檢查通過，JIT 與 Native 逐值比對一致、0 causes。沒有將單一模式或可讀取的欄位計為整檔。

## 2026-12-31 · 分支結果與外層控制流程

- [運算式翻譯](src/body-expressions.ts) 將 `let` 的 `if`、`match` 與區塊賦值放在原有作用域中。各分支共用推導型別，直接返回和迴圈跳轉仍屬於外層函式或迴圈。閉包另有自己的返回型別。[正反例](tests/body-emitter.test.ts) 和跨檔測試共 8 項、132 次斷言，嚴格型別檢查通過。
- 全套舊快照重現跨檔單元結構的型別投影誤充建構器。已在跨模組 enum 階段要求實際建構器，重跑 `--keep-going` 的過期檔案案例確認會回報未翻譯的依賴，保留獨立成功模組。

## 2026-12-31 · 有條件的輸入方法

- [約束檢查](src/body-obligations.ts) 在引數推導後比對實際 receiver 和公開泛型介面。以原始模組判斷 trait、impl、where 條件及生命週期，檢查必要成員的存在與形狀。未支援的高階量詞、未驗證的關聯型別、循環或有歧義的實作會阻擋這條翻譯路徑。此處僅驗證呼叫所需的證據，沒有替上游做完整 trait 型別檢查。
- 雙架構抽樣 880 個已解析的非靜態方法，提供確實實作對應 trait 的 `Ty` 時，可投影數由 859 增至 873。[測試](tests/body-obligations.test.ts) 含實際 rustc 型別、同名不同來源、遺漏方法及壽期不符。整組函式本體測試 69 項、1,067 次斷言通過，嚴格型別檢查通過。可投影方法單獨統計。

## 2026-12-31 · 標準 trait、關聯常數與原子計數器

- [標準 trait](src/body-trait-impls.ts) 先核對來源、必要方法與簽章，再由原有函式本體翻譯器產生方法。保留方法文件、`Self::Target`、`impl Fn`、按次取值的關聯常數、可變區域副本及可證明的純量衍生實作。僅在有正確寬度及原子操作能力的目標與標準庫宣告下採用 64 位元原子字。一般 `usize` 的翻譯不受影響。
- [原子操作](src/atomics.ts) 由 SharedArrayBuffer 和 Atomics 執行。保留失敗時觀察到的值、重試、溢位、無效排序和除錯斷言。格式化沿用 [Rust 字串轉義](src/host-numbers.ts)。[正反例](tests/body-standard.test.ts) 包含兩個共享同一記憶體的物件、一次可重現的交換失敗、回呼條件、中文及 emoji。單檔及整合呼叫端 0 causes，JIT 與 Native 一致。額外試驗將多個不同函式送到同一動態回呼位置仍可能觸發 `many-functions`，未宣稱任意外部呼叫端皆為零。
- 雙架構各新增 [counters.rs](compiler/rustc_thread_pool/src/sleep/counters.rs) [整檔](output/rustc_thread_pool/src/sleep/counters.ts) 61.89%。1,143／2,277，原始分達標 1,142，既有人工核准 1，無流失。兩棵輸出各 2,522 檔通過嚴格型別檢查。已重新產生 `output/`，重測實際產物及編譯核心各 0 causes。

## 2026-12-31 · 集合、短路與 Unicode 迭代

- [方法解析](src/body-iter.ts) 只對確認的標準型別選用 [Bun 相容實作](src/std-iter.ts)。保留回呼執行時機、短路和游標前後方向。`peekable`、`windows`、`chunks`、切片、`Option`、`Result` 及 `collect` 依實際引數檢查可用操作。`bytes` 按需讀取，暫存多位元組碼點尚未消耗的部分。`find` 回傳 UTF‑8 位移，空模式不會切開代理對。
- 函式本體與相容層測試 79 項、1,379 次斷言通過。另加入由分支選擇迭代器的型別與反例，[迭代器測試](tests/body-iter.test.ts) 共 7 項、244 次斷言通過，包含雙架構的 JIT、AOT 及 0 causes 檢查。混合呼叫測試用於功能驗證，未增加整檔數。
- **尚待改善**　獨立擷取的上游 `valid_ui_error_pattern_test` 與 `is_libstdcxx_cxx11_abi_flag` 各達 79.90%、69.86%。很短的 `get_repo_name`、`trailing_zeros`、`is_number` 受具名匯入與字串包裝影響，分別為 41.94%、41.45%、38.01%。五段各自及呼叫端都為 0 causes。建議繼續在原檔處理共用匯入和型別，保留迭代呼叫及 UTF‑8 語意，這些探測均未算入整檔。

## 2026-12-31 · 具名與模組別名共存

- [模組匯入](src/body-namespaces.ts) 同時核對原始路徑與區域別名。`use crate::model::{self as readings, Counter}` 保留 `model as readings, Counter` 和 `readings.Reading<T>`。投影僅包含經核對的成員。`use crate::common as math` 的 `math::in_range(...)` 經實際模組的值匯出確認後保留為 `math.in_range(...)`。同一別名若需要拼湊不同來源提供的值，仍會拒絕。
- **已解決**　全套測試發現已有的 TS 提供端遺漏生命週期參數時，後備路徑可能改用輸入宣告而掩蓋錯誤。現在核對實際型別、介面或類別的泛型標頭，拒絕少參數與樣板文字偽造的宣告。[具名、別名與反例](tests/body-bindings.test.ts)、原泛型測試及約束檢查共 24 項、369 次斷言通過。雙架構各自驗證 JIT 和 Native、整檔與呼叫端 0 causes，嚴格型別檢查通過。

## 2026-12-31 · 分檔定義固有方法

- [跨檔 impl](src/body-extensions.ts) 限定同 crate 且實際索引可核對的結構或列舉。方法留在原實作模組，以明確的 `this` 接收者保留欄位、型別及內部方法呼叫。不同 impl 的泛型和壽期分開處理，拒絕錯誤歸屬、未支援的特化、私有欄位或重複方法。
- [混合驗證](tests/body-bindings.test.ts) 使用 `Object.assign` 在呼叫端建構接收者時出現 2 個 causes，改成建構物件時直接展開方法後歸零，無須改原型。兩個目標設定的單檔、實際呼叫端與可變狀態檢查均通過。相關 19 項、357 次斷言通過。這一步尚未提高整檔數。

## 2026-12-31 · 匯入錯誤與備用翻譯路徑

- 全套回歸發現 7 種原本會被攔下的匯入衝突，遇到備用函式本體路徑時可能產生錯誤的匯出。以 [BindingConflict](src/use.ts) 傳遞已確立的語意衝突，保留一般尚待解析語法的重試。核對目前使用的 glob、實際轉匯出鏈、可執行函式及名稱遮蔽，避免誤用過期或同名來源。
- 逐一重現後，重跑模組及相關 5 個測試檔共 624 項、21,070 次斷言通過。專案嚴格型別檢查通過。

## 2026-12-31 · 解參照與欄位查詢

- [跨模組 Deref](src/body-deref.ts) 從標準 trait 身分、可見性、關聯型別、實際 accessor 和泛型約束驗證來源。可變操作另驗證同一儲存位置的 `DerefMut`，包含集合的可變迭代。相容介面只要求可呼叫的實際方法，私有欄位保持私有。動態計算、循環或特殊化而無法證實的路徑仍會拒絕。
- 對照 231 份來源，原有 761 次失敗欄位查詢解決 550 次，分布於 168 檔。715 次失敗方法查詢解決 79 次，分布於 41 檔。該批可獨立產生的函式本體由 1,879 增至 1,976，既有成功項無流失。整檔仍須通過其餘項目、型別與採收檢查。
- [正反例](tests/body-deref.test.ts) 8 項、120 次斷言通過，包含實際上游的型別鏈、JIT、Native AOT、唯讀與可變存取。專案嚴格型別檢查通過。

## 2026-12-31 · 可失敗的集合收集

- [集合推導](src/body-iter.ts) 依迭代項目及 `?` 的返回型別補上 `Vec<_>`、`Result<Vec<_>, _>` 中的空缺。`collect` 遇到 `Err` 立刻停止，不讀取後續輸入。`ok_or`、`ok_or_else`、`map_err` 和 `and_then` 保留急切與惰性運算差異。重複可空、錯誤型別不符與同名使用者型別不會直接套用標準庫實作。
- [測試](tests/body-iter.test.ts) 加入游標與錯誤傳遞、回呼執行次數及混合呼叫。迭代、解參照、函式本體、標準 trait 和匯入共 31 項、694 次斷言通過，專案嚴格型別檢查、編譯核心和混合案例 Native AOT 皆通過。合成混合案例相似度 49.24%，只用來檢查行為。

## 2026-12-31 · 欄位與標準衍生實作

- [標準衍生](src/body-derives.ts) 依原始型別、欄位順序、泛型與可見性生成 `Clone`、`Debug`、`PartialEq`、`Default` 等操作。枚舉保留變體資料與預設項目，泛型以實際呼叫端證明的型別操作傳入。缺少必要 trait、錯誤預設項和無法確認的欄位拒絕翻譯。動態欄位描述實驗產生 22、28 或 35 個 AOT causes，沒有採用。
- [衍生與相關測試](tests/body-derives.test.ts) 共 15 項、242 次斷言通過。兩架構各保留 1,143／2,277，原始達標 1,142、人工核准 1。`counters.rs` 只改變衍生方法排列，61.89% → 61.92%，兩邊實際產物均 0 causes。兩棵產物各 2,522 檔及重生後專案 5,225 檔嚴格型別檢查通過。
- **未通過**　`Frozen<T>` 已可生成整個型別、`freeze` 和 `deref`，加上兩個衍生方法後原始分只有 23.36%。尚未納入已翻譯整檔，保留原始相似度檢查。

## 2026-12-31 · let 鏈與 match guard

- [條件控制流程](src/body-expressions.ts) 依序處理頂層 `&&` 的模式綁定，匹配後才執行後續測試。同一條件的名稱可供右側和成功分支使用，失敗分支保持外層作用域。`while let` 每次重讀輸入，帶 guard 的 `match` 成功後離開本次匹配，仍能跳出或繼續外層迴圈。
- [正反例](tests/body-emitter.test.ts) 包含連續取值、短路、陰影名稱、失敗路徑、迴圈內的跳轉及不完整覆蓋。函式本體系列 20 檔 96 項、1,703 次斷言通過，專案嚴格型別檢查與編譯核心 AOT 通過。

## 2026-12-31 · 外部建構器與關聯函式

- [提供端核對](src/body-providers.ts) 比對原模組、具名別名、轉匯出鏈、實際 TS 宣告、欄位順序及方法引數數量。結構保留 `new` 或具名欄位，enum 保留原變體呼叫。`use ... as data` 的型別與實際建構器經核對可共用 `data`，同名無關投影不得補足值端。未知或只提供型別的建構器仍會拒絕。
- [跨檔測試](tests/body-providers.test.ts) 3 項、66 次斷言通過，包含真實模組與混合呼叫、欄位可見性、泛型、錯誤順序及缺少方法。模組、入口 0 causes，JIT、Native 行為一致。舊全套快照的 CLI、泛型與模組 11 個失敗案例重跑均已通過。

## 2026-12-31 · 集合與字串建構

- [建構器](src/body-construct.ts) 核對標準型別來源，由宣告、尾端回傳和實際的 `push`、`extend` 引數推導空向量。`Box` 保留取值及可變位置，`vec![x; n]` 只求值一次，巢狀向量複製與共用參照分開處理。無法證實元素可複製時保留錯誤。
- [原生集合操作](src/std-construct.ts) 沿用既有可變字串，檢查 UTF‑8 位元組邊界、補充平面碼點、空模式與替換字串。向量使用陣列並在插入、移除、交換、截斷及分割前檢查 Rust 範圍限制。
- [建構器測試](tests/body-construct.test.ts) 及相關 8 個檔案共 42 項、941 次斷言通過，兩目標混合入口、產物和編譯核心 0 causes。44 函式合成測試的原始分 52.88%，只用於功能與錯誤路徑驗證。

## 2026-12-31 · 隨機程式產生器與 AOT 回歸

- 沿用索引讀取 `include_str!`，檢查 UTF‑8、實際相依路徑和檔案存在性。[字串模板](src/body-template.ts) 保留原字面值、具名擷取、位置及跳脫。[範圍迭代器](src/std-iter.ts) 保留惰性 `map().collect()` 和已消耗的位置。只在能證明精度時把 `u64` 餘數縮回索引。
- 原本將所有游標類別從共用相容層轉匯出，舊的配置器、解析器與巨集混合入口出現 `unknown-object`。隔離逐版比對後改成由 `@rc2ts/std-iter` 按需載入，原始測試恢復 0 causes。批次大整數引數另重現 `lost-track`，讓 `u64.wrapping_add`、`u64.wrapping_mul` 使用原生 BigInt 固定寬度後歸零。
- 新增 [generator.rs](compiler/rustc_codegen_gcc/build_system/src/unwinding_difftest/generator.rs) [整檔](output/rustc_codegen_gcc/build_system/src/unwinding_difftest/generator.ts) 62.58%，[測試](tests/body-generator.test.ts) 涵蓋寬種子、跳脫和非 ASCII。用原版 rustc 1.96.0 編譯原始模組，0 到 2,047 及 4 個邊界種子合計 2,052 個。兩目標設定的 JIT 和 Native 各 11,328,658 位元組完全一致，模組、混合入口、編譯核心皆為 0 causes。
- 兩架構各 1,144／2,277，原始門檻 1,143、既有人工核准 1，無流失。各 2,527 個輸出檔通過嚴格型別檢查，重新產生 `output/`。架構指翻譯時的 cfg，實際執行主機為 ARM64。

## 2026-12-31 · 函式模組與子模組

- [模組連結](src/body-modules.ts) 對照原始 `mod` 宣告、可見性、子模組與已產生的實作。保留呼叫端原來的模組路徑，命名空間的型別也由同一實際來源提供。`pub use` 的重新命名沿用原有解析器。尚待處理行內模組及需要額外本地宣告的複合轉匯出。
- [正反例](tests/body-modules.test.ts) 兩項共 26 次斷言，包含公開與私有子模組、實際混合執行、缺失提供端及錯誤的重新命名。兩目標模組及實際呼叫端 0 causes。

## 2026-12-31 · 呼叫 trait 與泛型回傳

- [回呼解析](src/body-callables.ts) 驗證 `Fn`、`FnMut`、`FnOnce` 的來源、參數與回傳。處理 `impl`、具名型別參數、`where` 與借用的 trait object。當返回型別只出現在回呼約束時，在參數上同時給出可推導的函式型別，避免 TS 推成 `unknown`。`move` 對可變純量複製建立時的值，各次建立的閉包持有各自狀態。
- [測試](tests/body-callables.test.ts) 2 項、30 次斷言及原有函式本體相關 30 項、536 次斷言通過，含錯誤類型、重複呼叫與不當借用。合成測試 52.80%，只驗證行為，模組及雙架構混合執行 0 causes。循環內可能重複消耗的回呼、未支援的捕捉型別與高階壽期量詞尚未支援。

## 2026-12-31 · 容器、共享所有權與可變借用

- [型別識別](src/body-containers.ts) 從已配置的標準庫與套件宣告取得型別身分，逐一核對 `Cell`、`RefCell`、`Arc`、`Rc`、`ThinVec` 所需的方法與簽章。標準庫與私有 registry 來源未提供時保留錯誤。沒有將所有同名型別當成標準庫。
- [操作](src/body-container-calls.ts) 沿用既有相容層。`using` 依所在的運算式或區塊釋放 handle 與借用，保留相同物件的身份。拒絕借用逃逸、無證據的複製及可變性衝突。
- 上游 29 份 API 簽章驗證通過。[測試](tests/body-containers.test.ts) 及相關 7 檔 28 項、499 次斷言、嚴格型別及編譯核心 AOT 通過。當次隔離取樣有 21 份清除第一個阻礙，整檔數不變。

## 2026-12-31 · 路徑與 OS 字串

- [路徑呼叫](src/body-path.ts) 依標準庫身分處理 `Path`、`PathBuf`、`OsStr` 與 `OsString` 的別名、欄位及泛型容器。`rustc_ast::Path` 等同名型別沿用其自身宣告。[原生實作](src/std-path-values.ts) 重用 `$Path`、`join_path`、`BuildPath` 等，處理 Unix 上由有效 UTF‑8 建構的路徑，保留內部斜線、相對元件和 emoji。未支援 Windows 路徑語意或含非 UTF‑8 位元組的 OS 字串。
- 91 份候選中 390 個路徑阻礙已轉變，76 處可單獨輸出，分布 34 檔。[路徑測試](tests/body-path.test.ts) 及相關 7 個檔案共 31 項、595 次斷言通過，25 函式合成組 66.23%，雙架構模組與入口皆為 0 causes，編譯核心和專案型別檢查通過。

## 2026-12-31 · 直接用作敘述的問號

- [運算式翻譯](src/body-expressions.ts) 中 `work()?;` 和 `let value = work()?;` 共用成功值與錯誤分支檢查。支援 `Result<(), E>`、`Option`，失敗時離開原函式，不執行後續副作用。未驗證的殘值轉換和跨運算式邊界返回仍會拒絕。
- [迭代與錯誤傳遞](tests/body-iter.test.ts) 等 6 個檔案共 31 項、743 次斷言，雙架構 JIT、AOT，專案嚴格型別與編譯核心皆通過。

## 2026-12-31 · 迭代器參數與不透明回傳值

- [迭代器約束](src/body-iterator-bounds.ts) 核對標準庫來源、關聯型別 `Item`、引用層次和公開的方向與長度能力。支援具體項目的 `impl Iterator`、`impl IntoIterator`、`DoubleEndedIterator`、`ExactSizeIterator` 與命名泛型的 `where` 子句。對可能與 `None` 混淆的 payload、無法驗證的額外 bounds、隱藏游標能力與改變原有 `I` 回傳型別的轉換仍會拒絕。
- 一個 `IntoIterator` 參數交替收到陣列與惰性游標時，先在函式內判斷來源的版本單檔 0 causes，混合入口 115 causes。改為呼叫端依已知型別用 `IntoIterator.from` 或 `IntoIterator.cursor`，共用 [原生游標](src/std-iter.ts)，保留 `.into_iter()`，不預讀後續元素。僅出現在跨檔 `.d.ts` 的 `import(...)` 也會產生 tsconfig 別名。
- [雙架構邊界測試](tests/body-iterator-bounds.test.ts) 同時驗證模組、混合入口、部分消耗與重複呼叫。含相關測試兩輪 28 項／654 次斷言、17 項／305 次斷言，JIT 與 Native AOT 輸出相同且 0 causes，5,248 檔通過嚴格型別檢查。合成的短函式組原始相似度只有 42.84%，不列入整檔成果。

## 2026-12-31 · 標準庫 I/O 和作業系統錯誤

- [呼叫端](src/body-io.ts) 驗證 std 各路徑和別名，沿用 [路徑型別](src/std-path-values.ts)、`$pathCall`、`$Metadata` 和 `$decodeUTF8`。[Bun 同步 I/O](src/std-io-values.ts) 以具名介面承接 `io::Result`、`ErrorKind`、`env::{var,var_os,current_dir,temp_dir}`、檔案與目錄操作。`try_exists` 區分找不到和其他系統錯誤，保留原始 errno。文字解碼遇到無效 UTF‑8 會回報 `InvalidData`，位元組讀取保留原始內容。只支援 Unix 上可表示為 UTF‑8 的路徑與環境字串。
- 118 個候選中 90 個初始阻擋降到 58 個，7 檔共 18 處可以單獨輸出。17 個短函式合成組相似度 58.51%，未列入完成率。[測試](tests/body-io.test.ts) 連同路徑、既有主機 API、迭代器等共 24 項、570 次斷言，原生編譯的模組、入口和核心均 0 causes，5,252 檔嚴格型別通過。

## 2026-12-31 · tracing 事件與函式追蹤

- [事件與屬性](src/body-tracing.ts) 確認登錄來源、實際展開及欄位格式證據。沿用 [flow](src/flow.ts) 和 [span](src/host-spans.ts) 的訂閱介面，無訂閱者時不執行事件參數。函式記錄可選擇跳過參數、記錄回傳值，在提早返回、拋錯或訂閱端失敗時關閉追蹤。未支援的 span 選項、同名本地巨集、未證實的 Debug 或 Display 都拒絕。
- 將不同回傳閉包送入同一處理函式的測試出現 2 個 unknown-callee。改用原位置的區域函式與 `finally`，合併後 [追蹤測試](tests/body-tracing.test.ts) 與 5 個相關檔案共 21 項、311 次斷言，雙目標 JIT 與 Native AOT 通過，編譯核心 0 causes，5,254 檔無型別錯誤。隔離篩選有 28 個項目新增成功，尚未增加整檔數。

## 2026-12-31 · fmt::Write、Debug 與 Display

- [寫入](src/body-write.ts) 解析 `std::fmt` 和 `Write as _` 的真實來源，支援 `write!`、`writeln!`、`write_str`、`write_char`、debug tuple / struct 及明確的 trait 委派。[格式化實作](src/std-write-fmt.ts) 保留 UTF‑8 內容、具名與重複位置引數、指定範圍的補零和十六進位。引數先各自求值一次，寫入時依序呼叫被選中的方法，第一個 `fmt::Error` 終止之後的寫入。
- [混合格式化測試](tests/body-write.test.ts) 與兩輪相關回歸共 26 項、457 次斷言，5,257 檔無型別錯誤。編譯核心、兩種目標下的格式化入口和寫入失敗情境均 0 causes。生成器 2,052 組種子以雙目標 JIT 及 Native AOT 重跑，與原始 Rust 輸出逐位元組相同。

## 2026-12-31 · 不含函式的資料模組

- 純型別、常數、靜態值、結構和列舉可以使用同一套結構化語法檢查。仍逐項拒絕未解的型別、未核實的常數初始化、可寫全域及不完整的模組。沒有有效宣告或只有停用的 `cfg` 不會取得整檔通過。
- [測試](tests/body-emitter.test.ts) 核對常數順序、泛型別名、衍生方法、UTF‑8、錯誤案例以及雙目標的呼叫入口。4 個相關檔案共 16 項、241 次斷言通過。兩種設定重跑 2,277 檔，既有 1,144 檔輸出逐位元組不變，尚未增加整檔。

## 2026-12-31 · 失敗分支、帶訊息的斷言與輸出

- [標準巨集](src/body-assertions.ts) 支援已解析的 `panic!`、`unreachable!`、`todo!`、`unimplemented!`、斷言與 stdout／stderr。斷言訊息只在失敗時求值，具名、重複及位置引數保留求值順序。無換行寫入沿用 [同步位元組寫入](src/std-write.ts)，避免結束程序前遺失 UTF‑8 資料。未知型別的比較、未驗證的外部格式化及被遮蔽的巨集仍會拒絕。
- 初版混合入口 6 causes，包含測試捕獲錯誤後讀取未知欄位、直接操作 stream 及展開參數。改用共用同步寫入、直接傳入引數陣列並由測試觀察完整錯誤字串。雙目標[測試](tests/body-assertions.test.ts) 34 次斷言，JIT、Native AOT、模組和核心通過。用原版 Rust 的 panic hook 核對相同的訊息與輸出順序，不包含呼叫位置和回溯文字。隔離掃描 1,088 份可解析來源，可獨立產生的項目由 5,530 增至 5,658，分布於 62 檔，整檔另計。

## 2026-12-31 · Command、Stdio 和 Output

- 將既有 [Command](src/host-command.ts) 拆成共用的 `Bun.spawnSync` 主機邊界，保留原有匯出。標準庫的 [程序介面](src/std-process-values.ts) 使用明確的參數陣列、獨立環境變數與工作目錄，不經過 shell。`output()` 保留原始位元組；`status()` 分辨無法啟動、非零退出和訊號終止。尚未處理非同步子程序或可由使用者持有的 pipe。
- [驗證](tests/body-process.test.ts) 涵蓋參數含空格、`$HOME`、emoji、NUL、工作目錄與無效 UTF‑8 輸出。含上游建構函式的混合樣本 70.55%，雙 cfg 下入口與模組皆 0 causes。加入工作目錄 NUL 案例後與 I/O 及舊主機共 9 項、164 次斷言通過。全專案 5,262 檔型別與編譯核心通過。

## 2026-12-31 · 多方法 trait 與關聯型別

- [契約解析](src/body-traits.ts) 核對真正的宣告和實作，逐一驗證必備方法、關聯型別的相依順序、參數、借用、生命週期與方法可見性。相同名稱的本地 trait 也須依其實際定義判斷。以明確的 `Self` 泛型表達具體實作者，避免 TS 的多型 `this` 對子類別強加不同的回傳契約。
- 原先將本地同名 `Clone` 一律視為錯誤的測試，現在同時涵蓋合法契約與錯誤回傳型別，並實際執行本檔及匯入的兩種版本。[trait 測試](tests/body-traits.test.ts) 也驗證 compiler 的 canonicalizer 四組實作各三個必備方法。8 個相關測試檔案共 30 項、634 次斷言通過，5,264 檔嚴格型別正確，編譯核心與被測入口 0 causes。未驗證的預設方法、supertrait 或額外泛型 bounds 仍拒絕。

## 2026-12-31 · 區塊內函式與常數

- [區塊項目](src/body-block-items.ts) 先建立整個區塊的函式簽章，再於原位置輸出函式。支援前向呼叫、互遞迴、泛型、內層遮蔽及已知初始化順序的純量常數。巢狀函式建立獨立的參數與型別環境，禁止捕獲外層區域變數。需要提前求值的常數仍會拒絕。
- [測試](tests/body-block-items.test.ts) 同時通過樹狀翻譯、63.24% 原始相似度、兩個目標設定的 JIT 與 Native AOT，並涵蓋作用域、循環初始化與不可寫常數的反例。6 個相關測試檔案共 19 項、341 次斷言通過，全專案 5,266 檔型別與核心 0 causes。僅含 trait 的模組也能進入契約檢查。

## 2026-12-31 · 借用與擁有的字串和位元組

- [型別與建構式](src/body-cow.ts) 核實標準庫的 `Cow<str>` 和 `Cow<[u8]>`，保留別名、`Borrowed`／`Owned`、分支、解參照與取得所有權的行為。[執行期](src/std-cow-values.ts) 以 `Buffer.byteLength` 取得 UTF‑8 長度，借用位元組只在取得所有權時複製，轉移已擁有的緩衝區無須複製。未實作 `to_mut`、其他目標，或消耗借用的 `Cow`。
- [測試](tests/body-cow.test.ts) 與相關模組共 23 項、482 次斷言，雙設定下混合入口及模組 0 causes，JIT 與 Native 行為一致。嚴格型別 5,269 檔通過，核心 0 causes。短函式組合原始相似度 44.13%，僅驗證行為，沒有通過整檔門檻。

## 2026-12-31 · 跨模組函式的呼叫契約

- 整批回歸在 graph cycles 的替換案例發現，既有具體提供者使用 `Items` 並消去區域參數，一般呼叫端卻使用唯讀陣列和顯式泛型。兩者即使匯出名稱相同也不能直接互用。[提供者檢查](src/body-providers.ts) 現在核對自由函式宣告、泛型參數列、具型別的參數數量、回傳標註與函式本體。既有 Rust 名稱與簽章驗證仍保留。
- [測試](tests/body-bindings.test.ts) 增加同名常數、數量或泛型錯誤及無回傳本體的反例。原失敗案例及相關 6 個檔案 20 項、502 次斷言通過，嚴格型別通過，核心 0 causes。

## 2026-12-31 · 追蹤回傳值的混合入口回歸

- 整批驗證發現包含 outlives 及推論快照的兩個入口分別有 11、2 個 causes。隔離替換追蹤器、事件與回傳邏輯，確認 `instrument_ret` 經由可選的回傳物件和閉包傳遞泛型值，會使推論失去具體型別。改在原函式中直接通知回傳值，`finally` 關閉 span。包含提前回傳的獨立區塊繼續使用既有 span 介面。
- 兩個入口重新量測 0 causes，與 [tracing 測試](tests/body-tracing.test.ts) 共 11 項、320 次斷言通過。嚴格型別與核心通過。

## 2026-12-31 · 具名索引與 IndexVec、IndexSlice

- [原始宣告核實](src/body-index-source.ts) 解析 `Index`、`Deref` 與 `IntoSliceIdx` 的實際轉送。[索引操作](src/body-indexed.ts) 支援獨立的鍵型別、別名、`Idx` 參數、讀寫、轉切片以及取得鍵值的 push。沿用現有的索引提供者與受檢讀取，先求 RHS 再寫入，先檢查最大索引再擴大向量。不具 `orderable` 的索引僅支援相等性。
- [測試](tests/body-indexed.test.ts) 以 22 個函式組合驗證兩套設定的模組和混合入口 0 causes，JIT 與 Native 執行均通過。與相關 11 個測試檔案共 33 項、780 次斷言，嚴格型別 5,274 檔及核心通過。先前 49 份索引相關輸出重驗無退步，個別方法不計整檔。

## 2026-12-31 · 區塊內的列舉成員匯入

- [區塊匯入](src/body-block-imports.ts) 解析 `use Enum::*`、`self::Enum::{Variant as Alias, ...}` 和跨模組具名成員。逐一查核宣告來源。明確名稱優先，同層衝突的 glob 在實際使用時報錯。值和建構式以具名解構保留別名，借用的承載資料列舉在 match 直接核對真實標籤與欄位。使用區域不能越過區塊，整體仍要求完整 match。
- [區塊](tests/body-block-items.test.ts)與[外部列舉](tests/body-bindings.test.ts)包含前向引用、別名、巢狀函式、tuple／record 變體、錯誤來源與未覆蓋分支。雙目標的 JIT／Native 輸出相同且 0 causes。5 個測試檔共 27 項、490 次斷言，嚴格型別與核心通過。短列舉樣本含所有建構式的原始相似度只有 38.98%，僅作語意測試。

## 2026-12-31 · MirLint 委派與執行端核實

- [委派](src/delegate-lint.ts) 核對原 MirLint 名稱、生命週期、兩個實參和可執行的跨模組實作，再由共用抽象類別和實際的參數型別接合。型別宣告、空函式、錯誤順序或缺少本體的輸入均拒絕。`sanity_check.rs` 尚缺被呼叫端，繼續列為未通過。
- [測試](tests/delegate-lint.test.ts) 在兩個 cfg 實作直接呼叫和經過 lint 入口的比較。停用得到 0 診斷、0 次分析，啟用得到 3 診斷、1 次分析，JIT 與 Native 相同。兩個相關檔案共 5 項、165 次斷言。單檔和混合入口 0 causes。
- 前一批兩個設定全樹各 1,144 檔 AOT 通過。重新掃描各 2,277 檔，既有產物無變化，新增 `rustc_mir_transform/src/post_drop_elaboration.rs` 60.4046%，0 causes。兩邊均為 1,145 檔，含一份先前人工核准的對照。兩個輸出各 2,531 個 TS 型別檢查通過，ARM64 由 `--keep-going` 重建。

## 2026-12-31 · UTF‑8 與原始位元組之間的轉換

- [轉換](src/body-utf8.ts) 及[執行期](src/std-utf8-values.ts) 重用標準 UTF‑8 解碼器與錯誤位置計算，提供 `str::from_utf8`、`String::from_utf8`、兩種 lossy 轉換與 `into_bytes`。校驗失敗可取回原向量，合法的 lossy 轉換保留借用，替代字元只用於明確要求 lossy 的呼叫。位元組字面值經由原有 Rust escape 解析。
- [測試](tests/body-utf8.test.ts) 涵蓋 11 種不合法編碼、UTF‑8 錯誤邊界、emoji、BOM、NUL，以及子程序輸出。短測試片段為 59.32%，僅作行為驗證。整合後 10 個測試檔案共 29 項、918 次斷言，雙設定模組及混合入口、核心 0 causes。全專案 5,280 檔嚴格型別通過。

## 2026-12-31 · 資料宣告與模組解析的回歸

- 重新產生輔助宣告的測試暴露了未使用的結構生命週期參數。現在先檢查欄位對參數的使用，避免把不合法的 Rust 型別輸出為無約束的 TS 參數。空的固有實作也須與索引一致。
- 遇到字串原生型別被遮蔽、子模組簽章或關聯函式來源不符，將既有的失敗保留至最外層。函式呼叫的 `&mut` 實參須為明確的可變借用，不能套用方法接收者的自動借用。
- [模組測試](tests/modules.test.ts) 的 5 個失敗案例共 56 次斷言重新通過。結構化翻譯 38 個測試檔共 155 項、3,034 次斷言通過，嚴格型別檢查通過。

## 2026-12-31 · 運算式內的 `?` 和先後順序

- [求值順序](src/body-evaluation.ts) 先找出會從目前函式提前回傳的運算元，保留在它之前應該已完成的讀取與呼叫，並讓 `&&` 和 `||` 右側的 `?` 留在真正執行的分支。可用於呼叫參數、方法接收者、運算式、match 和集合。遇到不支援的錯誤型別轉換、生命週期、延遲巨集或複雜賦值位置仍拒絕。
- 混合測試原有 1 個 lost-track。比較 7 種成功值取法，保留原本 Rust 數值型別標註即可歸零。兩個目標下核對成功、失敗、短路以及帶副作用參數的執行順序。短樣本 38.93% 僅驗證語意。[迭代器與控制流程](tests/body-iter.test.ts)等 9 個檔案共 43 項、1,001 次斷言通過。全專案嚴格型別及核心通過。

## 2026-12-31 · 延遲診斷及 Session 回呼

- [回呼接合](src/deferred-diagnostics.ts) 先核對 Rust 的 `Diagnostic`、`DynSend`、`Any` 及緩衝區所使用的 `FnOnce` 宣告，再由真正的 `DecorateDiagCompat` 取出型別。傳遞同一份 session、診斷上下文與層級，呼叫成功或拋錯後皆不得再用。
- [測試](tests/diagnostic-session.test.ts) 包含直接執行、trait 方法、提升後的回呼與錯誤輸入。3 個檔案共 5 項、134 次斷言，嚴格型別 5,283 檔及核心通過。模組和混合入口 AOT 0，JIT 與 Native 輸出一致。
- 兩套設定重掃各 2,277 檔，原先 1,145 份完整輸出沒有變動，新增 `rustc_lint/src/early/diagnostics.rs` 60.7296%，0 causes。各 1,146 份，兩樹嚴格型別通過。已重建 ARM64 產物。

## 2026-12-31 · 已載入的列舉類別

- [列舉匯入測試](tests/records-enum.test.ts) 發現既有的列舉方法提供者若遺失實例類別匯出，另一條型別投影仍可能接受。現在只要已載入的提供者與該列舉的標籤、類別匯出不符，會保留解析錯誤。4 項、81 次斷言及嚴格型別通過。

## 2026-12-31 · 同時具有自訂方法的索引鍵

- 一開始把所有確認過的 newtype 索引直接轉為數字，會讓具有額外固有方法的鍵失去原來的接收型別。保留這一類鍵的宣告與方法，只有進入索引位置或數值比較時才取已驗證的序號。讀取 `raw` 時也保留底層切片的檢查。
- 以先前 1,088 個可解析模組進行相同的逐項篩選，39 項退步均消失。相較初始 5,664 項，現在 5,879 項，分布於 88 份有新增的來源檔。這些數字包含部分方法和宣告，並非完整產物。與第一版索引的新增項目相比仍有 6 個待查。6 個檔案共 33 項測試、799 次斷言，混合入口、嚴格型別與核心通過。

## 2026-12-31 · 主機路徑比較與 map_err

- 同型的 `OsStr`、`OsString`、`Path` 與 `PathBuf` 支援相等及不相等。保留路徑元件與原始作業系統字串的比較差別。原生 I/O 轉換錯誤時保留成功值，只有 `?` 的成功型別與呼叫端不相容時才為錯誤分支重建 `Err`。
- [程序測試](tests/body-process.test.ts) 以隔離命令驗證 `todo.rs` 的副檔名及 Git 追蹤檔案查詢。兩種設定下測試正常、子程序出錯和命令不存在的情形。混合入口 12 causes 降至 0，片段 55.10% 仍低於整檔門檻。8 份相關測試共 37 項、1,003 次斷言，嚴格型別與核心通過。

### 共用的 Symbol 與關鍵字查詢

* `symbols!` 的名稱、字串、別名與 `env!` 來自已解析的定義。呼叫端保留 `sym.main`、`kw.SelfLower`、具名匯入和 match 常數。值以字串表示，保留空字串、UTF-8 與 emoji。僅在確認上游實作後處理 `Symbol::intern`、`as_str` 與比較式組成的布林方法。依賴內部數字序號或未驗證的方法仍會阻擋。
* `tests/body-symbols.test.ts` 在 arm64、x64 都檢查來源、改名、錯誤輸入與實際輸出，使用 JIT 與 Native AOT，模組和呼叫端皆為 0 causes。對 1,088 份待解決來源逐項探測，47 份來源多通過 87 項，先前成功的項目都保留。這些探測不納入整檔完成率。

### 索引常數、具名索引容器與本 crate 的別名

* 補上 `use crate as ty` 的根模組核對。比較具有自訂方法的索引時，兩邊透過同一索引型別的已驗證 `index()` 或原本的序號來比較。`ZERO`、`MAX` 可以參與比較，不能直接當成帶有自訂方法的物件回傳。具名索引容器與純型別投影可以共存。`NodeId::placeholder_to_expn_id` 要等 `LocalExpnId` 具備真實方法實作。
* `tests/body-indexed.test.ts` 涵蓋別名、雙向比較、邊界與錯誤型別。對同批 1,088 份來源重跑，10 份共新增 22 個項目，無項目退步。連同先前整批測試中出錯的 5 份檔案重跑共 611 項全過，strict 檢查及編譯核心 AOT 也通過。

### 遞迴移除目錄的連結邊界

* 同機參考實驗發現 `lstat("link/")` 會跟隨符號連結，`remove_dir_all("link/")` 甚至可清掉目標內容。`dir/.` 也可能先刪檔才回報錯誤。主機介面及標準庫對這些危險的尾端採保守行為，先檢查原路徑以保留 `ENOENT`、`ENOTDIR`，再拒絕尾端的 `.`、`..`、根目錄與帶尾斜線的符號連結。裸連結只移除連結，普通目錄接受尾斜線。這是呼叫前的路徑檢查，無法阻止並行替換目錄項目。
* `tests/host-tree.test.ts` 以隔離目錄在 JIT、AOT 驗證拒絕前未刪除任何內容，也重測原有 Cranelift 建置呼叫。

### 同步的標準庫檔案操作

* `std::fs` 的寫檔、改名、複製、硬連結、建立與遞迴移除目錄、`canonicalize`、`read_link`、`Metadata::file_type` 共用 Bun 的同步檔案 API 與原有 Result、路徑、UTF-8 處理。在本機原生 AOT 需分開讀取 `Promise.try` 的同步完成狀態和結果，避免把拒絕的錯誤值當成功。無效 UTF-8 路徑回傳 InvalidData。複製只接受普通來源檔，成功時從目的檔 metadata 取得 u64 位元組數。
* 原生 Termux 在自己的暫存目錄直接呼叫 `linkSync` 也收到 `EACCES`，PRoot 可成功。測試以同一目錄的原生操作為基準，對照成功後的內容共享或失敗時的錯誤碼。禁止把失敗的硬連結改為複製檔案。兩平台 cfg 的產物與呼叫端均通過 JIT、AOT 和 0 causes。原生 Termux 6 檔 21 項測試及 PRoot 兩檔 7 項測試通過。

### 透過型別別名比對 enum 的欄位

* 函式簽名保留別名。`match` 與 `if let` 會回到別名定義的模組，逐層代入原本的泛型，確認重新匯出的 variant 和實際 enum 來自同一宣告。保留具名欄位、tuple 順序與借用，拒絕循環、外觀相同的其他 enum 或不相容的參數。無資料的數字 enum 若只有型別別名，仍須找到實際值供應端。
* `tests/body-bindings.test.ts` 使用兩層別名及不同匯入路徑驗證 JIT 與 AOT，相關 35 項測試通過。待處理集合增加 37 個可翻譯項目，原有項目無退步。`ty::Bool` 可透過 `rustc_middle` 的 `TyKind` 解析到 `rustc_type_ir` 的原始 variant，帶有 `I::Ty` 等關聯型別的欄位需要進一步代入 trait impl。

### 雜湊集合的方法與原生儲存

* `FxHashMap`、`FxHashSet` 及其別名沿用已核實的建構器和 Map、Set 儲存。查找、插入、刪除、索引及借用都先核對鍵與值的型別。空集合可由後續插入推斷元素。保留先前的值、缺值和 `0`、`false` 的區別。未知比較規則、巢狀空值、索引寫入和錯誤借用仍拒絕。
* `tests/body-hash.test.ts` 的精簡來源與選配 registry 共用同一 fixture，兩種 cfg 的執行結果、模組和呼叫端 AOT 皆通過。合併後 6 份測試檔共 24 項通過，編譯核心 0 causes。以含型別別名支援的版本為基準，在 31 份待處理檔案多翻譯 51 個項目，無退步。

### enum 欄位的關聯型別與同名的區域變數

* 把欄位中的 `I::Data` 連回 enum 所宣告的 trait bound，核對當前型別選中的 impl、必要成員和代入條件，最後用該 impl 的來源作用域解析右側。遇到未驗證、重複、缺失或泛型的關聯型別時仍阻擋。`_` 在 variant 只核對位置或欄位名稱，不讀取被忽略的 payload。
* Rust 的值與模組名稱可相同。`ty::Ref(_, ty, _)` 的 `ty` 變數會取得獨立 JS 名稱，避免遮蔽 `ty` 模組。`tests/body-associated-fields.test.ts` 用 compiler 的 Interner 及其實作驗證 `Adt`、`Ref`、`FnDef` 等情境，並檢查同名 trait、缺漏 impl、回傳型別錯誤。兩種 cfg、模組及混合呼叫端 0 causes，相關 59 項測試通過。逐項探測先新增 38 項，再增加 44 項，兩批無退步。

### AsRef 與路徑參數

* `&dyn AsRef<OsStr>`、`&dyn AsRef<Path>`、函式輸入位置的 `impl AsRef` 以及明確 cast，均先核對標準庫宣告和目標型別。沿用 Bun 路徑與命令列參數表示，支援混合字串、Path、OsStr 的陣列，避免逐項配置包裝物件。命令列參數與檔案 API 的 trait 要求分開檢查，不將任意同名自訂 trait 當作標準庫。
* `tests/body-path.test.ts` 含跨模組的函式及呼叫端，arm64 和 x64 設定下的 JIT、AOT、錯誤輸入與編譯核心均通過。相關 6 份測試共 28 項通過，同一批探測在 11 份來源新增 99 個可翻譯項目，未減少既有項目。

### 標準 HashMap、HashSet 和集合的迭代

* 透過實際定義辨識 `std::collections` 與原有 Fx 別名。標準集合使用 Bun 的 Map、Set，不提供未實作的 RandomState 或雜湊輸出。支援 `iter`、`keys`、`values`、`into_iter`、`from`、`from_iter`、`collect`、`extend`，保留 tuple 中各自的借用型別。建立迭代器時會取得條目快照，後續回呼按需執行，順序採 Rust 雜湊集合允許的任意順序。
* `tests/body-std-hash.test.ts` 與相鄰 6 份測試檔共 30 項通過，兩種 cfg 的主檔及混合呼叫端均為 0 causes。

### 動態回呼和借用中的 Iterator

* 透過 `Box<dyn Fn…>` 的實際簽章傳遞回呼，檢查參數、回傳、借用和 Fn 類別。支援呼叫區域變數與括號中的回呼欄位。`&mut dyn Iterator<Item = T>` 沿用原迭代器，回呼與呼叫端交錯取值時不會重頭開始。
* `tests/body-callables.test.ts` 涵蓋正反例、兩種 cfg、JIT 與 AOT。相關 11 份測試檔共 46 項通過，嚴格型別檢查及編譯核心 0 causes 通過。

### Diagnostic 派生與手寫方法共用輸出

* 讀取 Diagnostic、Subdiagnostic 的欄位和屬性，檢查 Fluent 訊息引用與建議格式，為各子診斷保留獨立引數及呼叫順序。跨模組輸入依原宣告決定，派生程式放在相鄰檔案。未實作的屬性和無法核對的名稱繼續阻擋。
* `rustc_mir_transform/src/diagnostics.rs` 的 24 個派生項目和 5 個手寫實作一起通過，相似度 63.64%。`tests/diagnostic-derive.test.ts` 實際呼叫兩種路徑，相關 9 份測試檔共 24 項通過。重新轉換 arm64、x64 各 1,147 / 2,277，原有 1,146 個主檔內容不變，新增模組 0 causes。

### 同 crate 的跨檔函式呼叫

* 先尋找已產生的模組。若沒有完整模組，允許在原作用域編譯被使用的函式、實際相依的私有函式與具名匯入，產生獨立的 `.fn.<name>.ts`。原模組必須仍有未被選取的項目。現有模組缺少符號、函式循環、選擇不明確或含 import 相似度低於 60% 時拒絕。
* `tests/body-function-provider.test.ts` 覆蓋 cfg、別名、順序、權限、巢狀呼叫和缺漏。相關 4 份測試共 15 項及嚴格型別檢查通過。獨立的依賴程式不增加原模組的完成數。

### 有序鍵值對、整批收集與已消耗的游標

* 辨識 alloc 中真正的 `BTreeMap`，與既有有序鍵共用 Bun Map 及 UTF-8 位元組比較。保留插入時舊值、刪除、借用、依序遍歷及反向走訪。只對已確認可排序的純量鍵啟用，不因 Idx 或 Hash 推定有 Ord。
* 直接接在 `Vec::into_iter` 或有序集合條目後的收集可交給原生陣列。繫結成變數、已消耗或經過 adapter 的迭代器按目前位置繼續。混合程式一開始有 5 個 AOT causes，分清 bigint、bool 的比較及兩種輸入後歸零，不用額外複製原陣列。
* `tests/body-ordered.test.ts` 以私用區、漢字與非 BMP 字元檢查順序，含游標交錯使用的兩種 cfg、JIT 及 Native AOT。相關 10 份測試共 32 項通過。三份集合測試使用本地建立的最小宣告樹，不依賴相鄰的 Rust checkout。

### 排序、極值和具名 tuple 解構

* `for` 和回呼的簡單 tuple 可在參數位置解構。複合模式保留原本的暫存與檢查。`sort_by`、`sort_unstable_by` 及 `min/max` 系列保留 Rust 的同值選擇和空集合行為，字串沿用 UTF-8 比較。
* `tests/body-sort.test.ts` 實際從 GCC 建置工具的 `utils.rs` 取得 `show_help_with_indent`，具名匯入一併計算為 60.33%。原檔未改動，獨立依賴不計入整檔成功。相關 8 份測試共 34 項通過，混合入口和編譯核心 AOT 均為 0 causes。另以 `.unwrap().1` 直接索引極值 tuple 的探測仍有 checked-element，未列為通過。

### Hash 的純量身分

* 標準和 Fx 雜湊集合可使用已確認來源的 NonZero、索引新型別以及單欄衍生鍵。先查 Eq、Hash、Copy 等實作及欄位權限，才能取出底層純量。表內保存原始物件，兩個不同物件若在 Rust 中相等，更新值時保留第一次插入的鍵。計算鍵的運算式只求值一次。
* `tests/body-hash-key.test.ts` 包含 u64、重複鍵、空值及自訂相等語意等正反例。兩種 cfg、混合 JIT、Native AOT、相鄰 7 份測試檔共 10 項、型別檢查及編譯核心均通過。未把這個推論延伸到要求 Ord 的有序集合。

### 單獨成句的呼叫與產生器重測

* 對已知 Rust 回傳 `()` 且獨立成句的呼叫省去多餘的 `void`，回傳值真的被使用時保留轉換。GCC 的 `unwinding_difftest/generator.rs` 從 62.58% 升至 63.08%。用原始 Rust 產生的 2,052 個 seed 結果對比，arm64 和 x64 設定的 Bun 與 Native AOT 都與原版 11,328,658 bytes 完全相同，兩次 AOT 均為 0 causes。

### 模式診斷的子診斷、型別與建議

* `rustc_mir_build/src/diagnostics.rs` 中 96 個派生診斷、2 個 Debug、4 條手寫方法通過，`rustc_pattern_analysis` 的 Uncovered 子診斷由來源模組另產生方法。保留 span、型別查詢、項目順序、建議與 i128、u128 極值，測試依相同來源的宣告合併型別身分。新增整數支援後，舊 i128 反例改成未支援的 f64。
* 兩種 cfg 的整樹結果各 1,148 / 2,277，新檔相似度 66.76%。相關 `.api.ts`、`.derive.ts`、主檔和混合呼叫端皆 AOT 0 causes，`tests/diagnostic-patterns.test.ts` 的 64 個斷言、既有派生測試與嚴格型別檢查通過。無退步，額外方法不增加整檔數。

### 泛型預設值與借用的泛型迭代器

* 驗證 `Default` 的來源，透過對應的型別參數提供產生值的函式，衍生且不需要其他參數的建構器直接傳 `Data.default`。普通純量、借用限制、`'static` 及遺失的實作分開檢查。`&mut I` 的方法查找保留 `I: Iterator<Item = …>` 的能力；具名結構字面值從欄位依序推斷省略的泛型。保留 `String` 與 `&str` 的等值比較。
* `tests/body-bound-default.test.ts` 混合純量和物件，直接使用建構器後消除 other-value。相關 9 份測試共 34 項及嚴格型別檢查、核心 AOT 均通過。
* **待改善**：GCC 建置工具的 `cli.rs` 已能生成初稿，單獨 AOT 0 causes，但整檔僅 38.91%。將方法移回較接近原本 impl 的位置只能改善一部分，仍有 enum 建構器、match 和錯誤傳遞造成的差距。維持原門檻，不輸出也不計入完成數。

### 切片長度與解構

* 只用根切片且沒有額外限制或 guard 的分支推算長度覆蓋。第一臂一定離開、另一臂依原順序轉交全部欄位時，可用解構 let 直接接收切片首部和剩餘參數。保留元素借用和 tuple 回傳型別。擁有所有權的呼叫結果可以暫時借給可變方法。
* `tests/body-slice.test.ts` 包含固定長度、缺口、巢狀和 guard 等反例，相關 11 份測試共 47 項及核心 AOT 通過。整批逐項探測連同有序集合、純量鍵及泛型改進，共增加 56 項，分布 24 份檔案，沒有減少。逐項探測不計作整檔。

### Command 的引數與環境迭代器

* `Command.args`、`envs` 可直接使用已檢查的陣列、迭代器和集合。沿用既有 Command 與 OsStr 實作，逐項消費、保留順序和覆寫。BTreeMap 依鍵順序原生走訪，不誤用雜湊集合的 `.iter()`。
* `tests/body-command.test.ts` 載入原版 `get_command_inner` 的函式本文，啟動本機 Bun 子程式並驗證中文和 emoji 的環境值。僅用本地最小宣告樹，無外部 Rust 路徑依賴。兩種 cfg 的 JIT、AOT、相關 5 份測試共 21 項以及編譯核心通過。這次驗證的是方法與執行能力，函式片段相似度仍未達 60%，不交付該片段或計入整檔。

### 輸入路徑明寫的匿名生命週期

* 函式參數裡每個 `Item<'_>` 各自引入新的生命週期，連同跨模組投影一起處理。方法原本綁在接收器的具名生命週期仍要相符。回傳位置包含佔位符或函式另有型別與常數參數時，維持較保守的檢查。
* 同一批資料多通過 35 個函式，分布在 29 份檔案，沒有函式退步。`tests/body-elision.test.ts` 實測 arm64、x64 設定的兩個模組與呼叫端，另含四種錯配。相關 5 份測試共 29 項、嚴格型別檢查與核心 Native AOT 通過。

### 從空目錄建立 lexer

* 診斷 derive 只需要解析 Fluent 語法。原本共用的模組也匯出巨集引述工具，間接載入還沒生成的 `rustc_abi`，使乾淨環境無法啟動。分離語法讀取與執行期匯出，保留既有生成碼的 API。
* `tests/lexer-bootstrap.test.ts` 僅複製 src 及所需兩個 Rust crate 後可建立 lexer。連同 Fluent 與診斷共 9 項測試、嚴格型別檢查和核心 AOT 通過。

### 巨集展開產生的結構方法

* 宣告和 `impl` 可分別來自模組本文與 `macro_rules!`。透過結構的實際 owner 索引已展開的區塊，同一個展開若包含兩者只讀一次。保留 cfg、可見性、重名歧義和可變借用檢查。
* `Features` 與 `LanguageItems` 的 84 處呼叫中，79 處不再卡在此步，新增 8 個可翻譯函式。`tests/body-expanded-impl.test.ts` 等 4 份測試共 15 項、嚴格型別檢查及核心 AOT 通過。

### 實作接收器的匿名生命週期

* `impl<'q,T> Window<'_, 'q,T>` 的首個參數獨立綁定，本地方法使用類別對應參數，外部方法為其單獨宣告參數。保留後面的具名綁定。特化的 `'static`、重複參數、具體型別及借用參數都不能冒充一般實作。
* `tests/body-bindings.test.ts` 同時測本地與跨模組位置。相關 6 份測試共 29 項、嚴格型別檢查與核心 AOT 通過。連同輸入生命週期及巨集索引改進，1,129 份未完成檔的逐項診斷多通過 82 項，整檔仍須通過既有門檻。

### 跨模組的 trait 實作

* 型別宣告、trait 與實作可以分在三個模組。沿用既有的 trait 簽章和原始 impl 索引檢查，驗證型別或 trait 屬於目前 crate，產生含明確 `this` 型別的方法物件。保留別名、泛型和關聯型別，不修改其他模組的 prototype。
* `tests/body-traits.test.ts` 在 arm64 與 x64 設定執行本地及匯入 trait 兩組案例，另測缺項、簽章、錯誤本文與重複實作。關聯測試 5 份共 24 項通過。另對 4 份測試內的生成模組和混合入口做嚴格型別、JIT 和 Native AOT 複核，均通過。

### 巢狀回呼的獨立生命週期

* 擴大掃描發現 `peel_parent_while` 的 `impl FnMut(TyCtxt<'_>, …)` 有獨立綁定範圍。若回呼或 trait 邊界內仍有匿名生命週期，暫時沿用原簽章，避免外層輸入錯綁。`tests/body-elision.test.ts` 補入混合回呼，連同相關 5 份測試共 22 項、產物嚴格型別檢查及核心 AOT 通過。

### 回呼的匿名輸入參數

* `Fn`、`FnMut`、`FnOnce` 的 `'_` 現在另行綁定，回呼每次執行時重新驗證參數，外層仍能使用自己的匿名範圍。方法有型別泛型時也保留這項能力；一般函式的顯式泛型、常數和函式指標維持保守處理。
* 擴大探測後找出的 `consume_all` 和三個 HIR 顯示方法已恢復。`peel_parent_while` 也仍可翻譯。相關 7 份測試共 35 項、混合回呼的嚴格型別檢查及核心 AOT 皆通過。

### 原生 Debug、選項縮窄和命令執行

* 對 `D: Debug` 在綁定、實際呼叫兩處核對可用的純量、OS 路徑與 I/O 錯誤，原生 Debug 接受一層 Option 和串列，維持字串引述規則。借用切片的 map/collect 保留惰性。`if let Some(x) = x` 只在不可變且可直接縮窄時重用名稱，副作用仍只求值一次。手寫 fmt 的呼叫另走原實作。
* `tests/body-debug-values.test.ts` 實跑原版 `run_command` 及 4 個相依函式，含匯入的片段 60.53%。工作目錄、雙輸出流、非零狀態和檔案不存在等案例在兩種 cfg 的 JIT / AOT 通過。回歸檢查將簡單擷取字串的舊語法預期改為目前實際產生的模板，保留所有錯誤輸出驗證。相關 8 份測試共 32 項、嚴格型別及核心 AOT 通過。`rustc_info.rs` 的整檔初稿仍低於 60%，不輸出也不算完成。

### Hash 派生與原生位元組讀取

* 依型別呼叫寫入函式，保留欄位順序、負值、字元碼點與字串結尾。多變體 enum 先寫入 discriminant，只有一個變體則省略。整數切片整批依原生位元組順序寫入。泛型透過 Typed Hash 參數使用指定寬度，在同一個函式接收多種純量時不需展開泛型。
* 一般陣列、Buffer、Uint8Array 及兩個泛型實例混用時最初有 7 個 causes。改為保留偏移的 DataView 和共用的純量寫入方法後降至 0。用原版 rustc 的自訂 Hasher 核對逐次寫入，`tests/body-derives.test.ts` 與 `tests/collection-aliases.test.ts` 測試含空陣列、子切片、中文及 emoji，相關 7 份共 12 項、型別檢查和核心 AOT 通過。
* 仍拒絕未確認的泛型 `hash_slice`、特殊表示法、浮點數及缺少實作的輸入。對整個 compiler 的每個型別單獨探測時，之前即使 Hash 屬性檢查失敗仍可試譯欄位。現在進入方法本身後會繼續檢查每個欄位的 Hash 實作。這些試譯不計入完成數。

### 外部欄位的 derive 證明

* 讀取外部型別時，按使用的操作獨立核對標準 trait 和 derive 的來源。Hash 可以逐欄處理公開結構及純數字 enum，保留輸入別名。Copy 額外驗證 Clone 和欄位型別，拒絕遞迴資料、可變借用和遮蔽。翻譯宣告所在檔案本身時，仍檢查全部 derive。
* `tests/body-derives.test.ts` 新增跨模組泛型欄位及 6 種反例，5 項共 84 個斷言以及生成碼嚴格型別檢查、兩種 cfg 的 JIT 和 AOT 通過。

### 可見 trait 的方法查找與呼叫引數推斷

* 固有方法優先，然後在原始作用域找有對應實作的 trait。驗證所有必要簽章及 receiver，保留別名與 `as _`，歧義或不完整實作均拒絕。`#[extension]` 產生的 trait 和 impl 使用同一份展開證據，方法呼叫仍放在原處。
* 回呼的輸入若為 tuple 建構器或生命週期只出現在回傳型別的函式，由回呼提供預期型別。需要由實參推斷的生命週期保持獨立。兩種 Remapper 和 `with_positive` 重新通過個別探測。
* `tests/body-trait-input.test.ts` 包含實際 `TyCtxtInferExt` 查找。相關 10 份測試共 39 項、嚴格型別檢查及核心 AOT 通過。

### Sized、PointeeSized 與生命週期超 trait

* 用原始作用域確認標記的身分，`Sized` 沿結構尾欄位檢查動態長度，`'static` 核對參數是否含非靜態借用。`PointeeSized` 只接受已確認的資料宣告。定義端和呼叫端使用同一份檢查，陰影、可選邊界及未知的其他超 trait 均不通過。
* `tests/body-traits.test.ts` 加入一般接收器、未定長尾欄位、具名生命週期及假冒標記等情況，共 15 個斷言，以及生成碼嚴格型別、JIT 和 Native AOT 通過。

### UTF-8 字元索引、範圍與命令列拆分

* `char_indices` 正反走訪都傳回原始 UTF-8 位元組位置。`str` 的範圍、`get` 和 `split_at` 複用現有位元組邊界檢查。`while let Some((…))` 保留逐次取值、break、continue 和 peek。無後綴整數可由首次取用決定支援的整數寬度，讀取後不得重新解釋。
* `tests/body-text-indices.test.ts` 透過真實模組投影執行上游 `split_args`，含匯入 61.38%。兩種 cfg 的 JIT、Native AOT、嚴格型別及相關 17 份共 68 項通過。另逐一驗證全部 1,112,064 個 Unicode 純量共 4,382,592 個位元組，包含 NUL、正向及反向偏移、交錯取值與耗盡。

### 呼叫端的關聯型別

* 定義和呼叫共用 trait 項目核對及關聯型別解析。依方法簽章需要遞迴讀取 `Self::Output = Self::Input` 等依賴，先核對宣告定義，再代入具體接收器。拒絕循環、重複定義、缺項及錯誤參數，無關的泛型關聯型別保持原限制。
* `tests/body-trait-input.test.ts` 驗證兩個模組、借用輸出與寫入順序，相關 8 份共 47 項、嚴格型別和 AOT 通過。

### 查詢參數的轉換實作

* 對已核實恆等轉換的 `impl Trait<K>` 參數，另查實際接收者、同一個 trait 與目標 `K`。只有實作原文恰為 `self.field` 或 `self.method()` 才將該取值放回原本呼叫位置，保留求值次數與順序。拒絕未核實的來源、借用移出、額外副作用及一般參數的隱式轉型。
* `tests/body-conversion.test.ts` 包含真實查詢與衍生查詢的 `LocalDefId`，兩種 cfg 的執行及 AOT 通過。相關 8 份共 48 項通過。抽查 17 份檔案有 19 個項目進一步通過，不計入整檔完成率。

### Trait 的預設方法與覆寫

* 有預設方法的本地 trait 產生 `abstract class`，必要方法宣告為 `abstract`，已實作的方法只翻譯一次。缺少預設方法的接收器用 `extends` 繼承，覆寫和預設方法內的呼叫仍經由 `this`。保留宣告順序依賴，並為記錄、tuple 建構子加入 `super()`。只提供簽章的輸入仍按使用範圍投影。
* 跨模組呼叫重新選出原始實作，分別套用 trait 與 impl 的參數和關聯型別。核對提供端完整泛型與繼承的來源。尚未支援同一接收器繼承多個基底、從其他模組直接繼承預設實作，以及預設方法簽章的獨立 `Self` 返回值。
* `tests/body-trait-input.test.ts` 驗證可變接收器、別名、覆寫和無效簽章。雙架構生成碼嚴格型別、JIT 和 Native AOT 通過，相關 10 份共 57 項測試通過。

### 型別參數自身的 where 子句

* 同一個泛型參數旁的限制和 `where T: ...` 在驗證前合併處理，原始宣告、索引與方法身分不變。不同參數、關聯投影、等式或高階生命週期保留待驗證，不因其他參數已通過就略過。
* `tests/body-bound-default.test.ts` 核對 `Default + 'static`、迭代器和多條 `where` 的生成結果與行內寫法逐字相同。未證明的 Copy、複合子句和未知型別拒絕。相關 8 份共 29 項、嚴格型別與核心 AOT 通過。

### SmallVec 陣列儲存與切片

* 依實際套件、cfg、`Array for [T; N]`、元素型別和每個方法簽章選取相容實作。`SmallVec<[T, N]>` 保留型別和容量參數，`new` 及 `default` 都配置獨立陣列，`from_vec` 和 `into_vec` 保留已轉移的序列。編輯、借用切片、索引和反轉共用既有向量與切片操作。
* 不支援容量查詢、reserve、溢出狀態或自訂 Array。直接配置 JS 陣列消除經由其他向量建構器轉呼叫時的 6 項 AOT 診斷。`tests/body-smallvec.test.ts` 驗證兩種 cfg、欄位投影、方法簽章與變更權限，相關 4 份共 19 項、嚴格型別、混合入口 JIT 和 AOT 通過。

### 解析器診斷與 token 顯示

* [解析器診斷](compiler/rustc_parse/src/diagnostics.rs)的[整檔輸出](output/rustc_parse/src/diagnostics.ts)原始分 62.09%。綁定實際的 Diagnostic 和 Subdiagnostic 宣告、321 份衍生方法、手寫診斷方法、符號、標點及 payload。保留 doc comment、raw identifier、生命週期、UTF-8、多段建議與失敗後的寫入順序。
* 將識別字顯示交給實際接收器，標點重用已檢查的對照，payload 依原始 match 判別。檢查輔助來源與 TS，含匯入的識別字顯示模組 60.34%，`fmt` 60.97%，payload 62.82%，doc comment 61.45%，Fluent list 60.42%。這些支援片段不增加完整檔案數。
* `tests/diagnostic-parser.test.ts` 和相關 14 份共 34 項通過。雙架構全樹各 1,149／2,277，保留既有 1,148 份，原始達標 1,148 份，既有人工審核 1 份。九個新增或變更的執行模組分別 AOT 0 causes。

### 具名 trait 限制下的泛型方法

* `T: Container<i32, Item = i32>` 和 `where` 寫法產生受介面約束的泛型，保留 `state.get()`、`state.put(n)` 等呼叫。查找簽章時以 trait 所在作用域為準。呼叫泛型函式時，核對已驗證的本地 impl 或外層泛型限制的來源、參數及關聯型別，僅有同名方法不能通過。
* 先涵蓋單一具名限制與明確關聯綁定。跨模組直接傳入其他模組實作的具體接收器仍需要實作證據。`tests/body-traits.test.ts` 的本地與引入介面、二層泛型及拒絕測試共 49 個斷言，兩種 cfg 的生成碼通過嚴格型別、JIT 和 AOT。相關 14 份共 55 項通過。

### 檔案所有權、緩衝逐行讀取及 enumerate

* 綁定 Unix 上的 `File::open`、`BufReader::new` 和 `BufRead::lines`，沿用現有同步檔案操作、8 KiB 緩衝與 UTF-8 解碼。以 `using` 對應 drop，拒絕重複移動、逃逸和不完整的 Result 處理。`?`、`map_err` 及 `unwrap`、字面值 `expect` 都保留結果與錯誤分支。
* 保留 `BufRead` 的具名或匿名引入、原來的 `.lines().enumerate()` 呼叫和 for 迴圈。異型陣列解構在混合入口有 72 個 AOT 原因，類別數字欄位 9 個，具名欄位 4 個。改讓原有迭代器直接產生 `{ index, line }`，兩種 cfg 的生成模組與混合入口都為 0。
* `tests/body-readers.test.ts` 涵蓋 CRLF、空行、分段 UTF-8、錯誤、continue、提早結束和檔案描述符釋放。相關 13 份共 66 項通過，包含 minigrep 和既有檔案 API。

### 跨模組泛型接收器

* 泛型引數來自其他模組時，查出真正的 trait 及 impl，檢查條件與關聯型別，按原本型別投影機制提供該限制需要的方法。若有同名固有方法、缺少必要成員或關聯型別不符，拒絕將結構上的相似視為實作。
* `tests/body-trait-input.test.ts` 的跨模組測試含預設方法、重新命名及錯誤的成員與型別。兩種 cfg 的混合入口嚴格型別、JIT 和 Native AOT 通過，相關 7 份共 41 項通過。

### SmallVec 的 IntoIterator 與巢狀 flat_map

* 依 `IntoIterator` 的實際實作分別查驗所有權、借用、元素與游標能力，保留 `for`、`into_iter`、`chain` 及 `flat_map`。既有陣列與迭代器各自維持延遲取值，空列繼續往後走。未核對的接收器、元素或反向迭代實作拒絕。
* 用各自的游標保存外層陣列和內層元素，避免 AOT 把不同資料布局混用。`tests/body-smallvec.test.ts` 和相關 6 份共 35 項通過，另驗證兩種 cfg 生成碼的嚴格型別、JIT 與混合入口 0 causes。

### 外部 trait 的抽象關聯型別

* 對另一模組定義的泛型輸入，按實際 trait 宣告及使用的方法建立型別投影。`I::Ty` 對應 `I["Ty"]`。只有輸入介面的型別成員為尚未指定的 `unknown`，實際值由實作者決定，生成的函式仍綁定 `I` 並保留方法呼叫。不會從物件讀取不存在的型別欄位。這類投影僅接受同一限制下的泛型轉交，不能作為具體型別已實作整個 trait 的證明。
* `tests/body-associated-fields.test.ts` 用 rustc_type_ir 的 `Interner` 查核方法與槽位。兩種 cfg 各驗證物件方法呼叫次數、轉交、錯誤引數及不同關聯型別的拒絕，生成碼嚴格型別、JIT、AOT 通過。相關 14 份共 71 項通過。

### smallvec! 清單

* 讀取實際的巨集擁有者、空值、清單計數與兩條建構分支，確認 `SmallVec` 型別來源與 API。保留導入別名，依序求值每個元素一次。`smallvec![x; n]` 需要額外的 Clone 證明，這一階段還不接受。
* `tests/body-smallvec.test.ts` 核對兩架構的空清單、超過行內容量、多位元組文字、回呼次數和拒絕案例。六項測試皆通過，含混合入口 JIT 和 AOT 0 causes。

### 跨模組 impl 的泛型限制

* `impl<T> Input<T> where T:Source` 中的限制會跟著每個方法的 `this` 參數和回傳型別。關聯槽位分別在宣告端與本地方法解析，保留泛型和 `self.inner.read()` 的動態方法呼叫。未宣告的槽位、額外限制、錯誤借用或泛型不匹配都會被攔截。
* `tests/body-bindings.test.ts` 驗證兩種 cfg 的簽章和 JIT／AOT 呼叫，相關 9 份 49 項通過。診斷掃描可再通過一批獨立項目，仍需通過整檔與 AOT 門檻才納入統計。

### cfg 移除陳述式後保留尾值

- 已解決。未啟用的區塊、`if` 與巨集陳述式連同自己的第一個可選分號一起移除。保留外層的終止符及額外空陳述式，避免把前方有效的區塊尾值誤丟棄。
- `tests/cfg-tail.test.ts` 在 arm64、x64 分別取得 41 與 42，兩邊都執行 JIT 和 Native AOT，檢查模組與呼叫端皆為 0 causes。整檔都未啟用仍屬 inactive。

### 公開型別介面裡的私有別名

- 已解決可驗證的透明路徑別名。公開成員在自己的定義作用域展開私有別名後，接收端只看到原本可存取的目標及實際型別、生命週期參數。
- `tests/private-alias.test.ts` 在 arm64、x64 透過真實成員呼叫驗證。直接匯入私有別名、外洩私有實體、私有欄位、參照和遞迴別名仍拒絕。

### 多層巨集、查詢預設診斷及 Markdown 解析

- 已解決 `macro_rules!` 的分組欄位、重複中繼變數、具名分支與型別後備分支。保留 token tree 片段的聯合標點、生命週期及屬性順序。不同來源的重複欄位不能任意配對。`tests/macro-nested.test.ts` 用目前索引中的 332 個查詢驗證 401,660 個展開 token，也檢查註解裡的 Unicode 行分隔符。
- 已接上 `bug!` 的延後格式化、原始行列及診斷回呼。只接受可驗證的匯入、來源位置與格式參數。Bun worker 無法跨執行緒共享函式指標，讀取及置換主執行緒診斷回呼均明確報錯。
- 已接上位元組切片、UTF-8 邊界、遞迴分派、換行正規化及 Markdown 樹。以宣告、簽章與呼叫關係核對角色，調換函式順序、改名後重跑 19 組上游解析案例。`mod.trees.ts` 僅承接已驗證的樹型別建構及衍生操作，本批未計入 `mod.rs`。
- arm64 和 x64 全樹皆從 1,149 增至 1,152／2,277，既有通過者未減少。`rustc_middle/src/query/query_api.rs` 原始相似度 64.19%，`rustc_errors/src/markdown/parse.rs` 61.60%，`rustc_errors/src/markdown/tests/parse.rs` 63.09%。兩架構各 2,552 個型別檢查輸入通過，三個新增模組和樹的輔助程式各為 0 causes，JIT 與 Native AOT 皆驗證實際呼叫。

### 泛型資料與多層父 trait 的關聯型別

- 已解決具名 trait 的父項查找。每一層都在宣告端解析路徑及型別實參。多條繼承路徑若到達同一項，需核對實參與已指定的關聯型別。循環、同名多義、錯誤的限定 trait、未驗證的具體實作者仍拒絕。
- `struct`、有資料的 `enum`、`impl` 方法、靜態建構子及衍生方法共用宣告的型別限制。每次使用都重新檢查引數。`where T: Reader<i32>` 對應 `T extends Reader<i32>`，`T::Value` 依該實作者保留為 `T["Value"]`。
- `tests/body-supertraits.test.ts` 在真實的 `BuilderMethods`、`SolverDelegate` 作用域檢查 `Bx::Value`、`get_param` 與 `<D as SolverDelegate>::Interner`，也用帶中文與 emoji 的資料驗證讀值、預設建構和複製。兩架構的 JIT、Native AOT、嚴格型別檢查均通過，模組及呼叫端各 0 causes。這些作用域探針不計整檔。

### 跨模組常數的來源與真值

- 已解決可存取的單一純量字面常數。具名匯入及別名沿用函式的依賴解析。若提供端已有完整產物，需核實匯出的字面值、型別和來源。提供端整檔仍受阻時，只能從已驗證的宣告另產生有實際值的常數片段，片段單獨比對 60%。
- `tests/body-constant-input.test.ts` 覆蓋兩種目標的 `cfg`、UTF-8、布林、負數、十六進位、超過 JS 安全整數上限的 `u64` 及不一致的提供端。JIT 和 Native AOT 一致，模組和混合呼叫端皆為 0 causes。

### 索引常數共用上游展開

- 已解決從 `newtype_index!` 與其同模組公開常數引用已核對的索引值。限定名稱與具名別名共用既有索引提供端，查核宣告、原始展開、同一名義型別和語意一致的 `index()` 比較，避免把一般數字當成帶方法的物件。
- `tests/body-indexed.test.ts` 覆蓋完整呼叫與負例。雙架構 JIT、Native AOT 和 14 個相關測試檔共 32 個案例通過。仍需實際物件的返回值不以純量取代。

### 診斷巨集改接完整的宣告端

- 已解決公開巨集的非空 token tree 重複、空參數分支與表達式引數。`rustc_span/src/macros.rs` 自己持有預設函式、診斷指標、`bug_impl` 及錯誤標記。查詢端具名引入相同的 `bug_impl`、延後格式化與行列資訊。原生層只保留格式、位元儲存、執行緒限制等操作。缺少真實提供端或初始化行為遭替換時拒絕。
- arm64、x64 保留全部舊產物，各新增一份至 1,153／2,277。該檔原始相似度 60.19%，`query_api.rs` 63.35%。兩個模組各 0 causes，混合入口在 JIT、Native AOT 核對完整展開、無 span／有 span、已處理及未處理的診斷與回呼復原。舊產物仍匯入前一版函式時曾觸發型別錯誤，重建後嚴格檢查及核心 AOT 已通過。

### 指定關聯型別與省略的尾端參數

- 已解決具名宣告的 `D: SolverDelegate<Interner=I>`。在 TS 型別限制保留 `readonly Interner: I`，從宣告端查核每個欄位、限定 trait 與實參，呼叫 `d.cx()` 時帶回相同的 `I`。若 TypeScript 呼叫端直接傳入字串常值，可能需要指定完整泛型實參，避免常值型別比 `string` 更窄。
- 先驗證預設型別來源，再在使用點代入先前參數。`I = <D as SolverDelegate>::Interner` 可保留為 `I = D["Interner"]`。具體實參已明寫的 `impl` 不需提早求所有預設值。循環、錯誤限定、未知關聯欄位及矛盾的型別仍拒絕。
- `tests/body-supertraits.test.ts` 在兩種架構驗證完整呼叫端、型別檢查、JIT、Native AOT 0 causes 與負例。

### Registry 來源的借用接收端

- 已解決鎖定 registry 原始碼內公開結構的部分實例方法。只讀取正確套件、正確模組裡的實際宣告及同檔固有實作。由呼叫端提供已存在的物件，未核實的屬性、非公開成員、靜態建構及未解析的 glob 仍阻擋。
- 在獨立快取補上 GCC 鎖定的 `gccjit_sys` 後可核對 `gccjit::Context` 的方法來源。隔離探針核對 `set_debug_info` 和 `set_output_ident` 的傳入參數及事件，沒有呼叫 GCC FFI。`tests/body-registry.test.ts` 自建來源與負例，雙架構模組及入口各 0 causes，JIT 與 Native AOT 一致。

### 借用字串的 AsRef 參數

- 已解決受 `AsRef<str>` 限制的方法參數。先核對真正的標準 trait 與每次傳入的 Rust 型別，在 TS 呼叫介面共用 `string`。保留回傳型別及原本的借用模式。未解析的 glob、遮蔽的 trait 或其他引數仍拒絕。
- `tests/body-registry.test.ts` 以本地套件來源重現多次傳入 `String`、`&String`、`&str`。補充以真實 gccjit 的兩個方法簽章對照呼叫順序，雙目標 JIT 和 Native AOT 0 causes。

### 關聯型別的接收者與可見方法

- 已解決。`I::Ty` 的宣告可能只寫 `Ty<Self>`，`kind` 卻來自另一層 `IntoKind<Kind=ty::TyKind<I>>`。沿著宣告處的父 trait 追溯型別參數與等式，再以呼叫端可見的 trait 篩選方法。分別支援具名、別名、`as _` 及原有的 glob。缺少提供方法的 trait、同名歧義、型別不合或接收者不可變時拒絕。
- 投影保留 `ty.kind()`、`idx.row().get()` 等呼叫。只有巢狀約束引用外層實作者時才加入 `I extends Interner<I>`，讓方法回傳的泛型跟著呼叫端。多個方法可共用同一個經過核對的型別欄位。
- 以 `rustc_type_ir` 的真實 `ParamLike`、`IntoKind`、`Interner` 宣告及獨立模型驗證，兩個目標生成的 TS 和混合入口通過嚴格檢查、JIT、Native AOT 與 0 causes。21 項關聯測試通過。僅驗證方法與宣告，未把 `fast_reject.rs` 的探針算作完整翻譯。

### 泛型 Builder 的方法自動解參照

- 已解決一層共享借用。只有接收者的 bound 指向真實 `std::ops::Deref<Target=Self::欄位>` 且目標 trait 的方法可見，才沿用呼叫位置產生 `bx.deref().const_bool(value)`。直接寫的 `bx.cx().const_bool(value)` 原樣保留，兩個接收者可有不同副作用。
- `BuilderMethods` 的 `CodegenCx` 經 trait 別名與 `ConstCodegenMethods` 取得 `BackendTypes::Value`，必須與 `Bx::Value` 一致。真實宣告的雙架構測試核對結果與存取次數，並拒絕冒名 trait、錯誤目標、遺漏匯入、同名衝突、可變與消耗式接收者。29 項測試、嚴格檢查與 0 causes 通過。仍不從泛型共享借用推斷 `DerefMut`。

### 跨模組的單元 enum 與 Debug

- 已解決。宣告來自巨集時保留 derive 附近的外層屬性，對照宣告處 cfg 展開後的列舉、原始綁定與各個變體。只有確認標準 `Debug` 派生、沒有資料或自訂判別值，才透過現有 `debug` 顯示該目標的變體名稱。傳入原始成員數，避免 namespace 補入的靜態方法干擾數字 enum 查表。
- 真實 `RelocModel` 輸入和別名、跨平台 cfg、未知屬性、冒名 trait 皆已測試。56 項測試 1,300 次斷言通過，混合入口 JIT、AOT 正確，0 causes。雙架構整樹保留 1,153 份，無原有輸出差異。`add_pic_option` 等單獨驗證的函式未列入整檔統計。

### 不同實參的跨模組固有 impl

- 已解決具體型別、重複型別參數與改序。`impl<T> Pair<T,i32>`、`impl<T> Pair<T,T>` 和 `impl<X,Y> Pair<Y,X>` 各自保留原方法與精確的 `this` 型別，檢查每個參數都受接收者約束。頂層不同借用區域、無法反推的關聯型別及未參與綁定的參數仍拒絕。
- 只允許適用的接收者取得該組方法。將整組方法同時放到數字和字串接收者會讓 `+=` 出現 1 個 lost-track，且會把不適用的方法暴露給 JS。現在依 impl 分開提供限定的那組方法，兩個目標保留寫入與 UTF-8 結果，JIT／Native AOT 均通過。原有的匿名生命週期負例也已重跑。

### 正向與反向 iterator 同時搜尋

- 在同一個 Native AOT 入口組合正向查找、`rev().find_map(...)` 與 `filter_map(...).next()`，原本會產生 26–31 個 causes。將反向搜尋直接接至原游標的 `next_back()`，保留惰性、半途停止及同一游標的剩餘元素。`0`、`false` 是有效結果，只有 `null` 表示沒有值。
- 8 種混用與包含巨集 enum 的五個真實函式皆保留輸出，後者的混合建置由 27 降到 0。相容層本體採用原生迴圈，沒有改變 Rust 呼叫端的結構。

### 具資料的巨集列舉與普通選項比對

- 已解決一組混合列舉。既有巨集產物的無資料分支是連續數值，末項 `Other(StaticCow<str>)` 才是具有數字 `tag` 的物件。由來源與展開後的宣告核對變體數、順序、派生相等性及真實 provider，選用同一個匯入與 `Variant<typeof ...>`。一般輸入列舉仍用各自的字串標籤。
- 支援單元變體的對稱相等比較、借用、`matches!`、多選與完整 `match`。實驗 `Arch` 的 30 個單元和末項、雙架構 cfg 不同的變體、改名及錯誤提供者。34 項關聯測試與嚴格型別檢查通過，JIT、Native AOT 一致並為 0 causes。僅轉出的 `from_arch` 沒有當成整檔。

### 只屬於 trait 的 impl 生命週期

- `impl<'ctx> Render<'ctx> for Visitor` 並沒有把 `Visitor` 本身變成泛型。現在先分辨由接收者和 trait 約束的參數，將後者帶到每一個方法與 `this: Visitor & Render<$ctx>`，一般呼叫仍是 `v.display(cx)`。跨模組 impl 也核對原有實作和方法簽章。
- 本地與外部接收者共用同一個 trait 的測試，可輪流使用不同區域的值。遺漏、重複、未綁定、錯誤參數和錯誤欄位均拒絕。44 項測試、嚴格型別檢查與 Native AOT 0 causes 通過。先限定具備完整方法定義的實作，仍須額外處理含關聯輸出與預設方法的情況。

### trait 的輸入借用可比宣告更通用

- 已解決輸入生命週期省略。實作可接受 `&Frame<'_>`，而宣告限定 `&'x Frame<'x>`。依每個 `'_` 書寫位置各自建立輸入變數，再對照原 trait，只有省略的位置可由該輸入約束填入。不能藉此放寬結果、可變性、明示的實作生命週期或回呼內的獨立作用域。
- 原版 rustc 對相同範例接受各自省略的兩個輸入，拒絕改成 `'static` 及將任意借用綁死在外層的實作。TS 測試同時核對改錯輸出、共享／可變借用和兩個輸入，32 項測試與 Native AOT 0 causes 通過。

### Markdown 與 lint callback 的實際接收者

- `rustc_errors/src/markdown/mod.rs` 讓 `MdStream<$a> extends Stream<MdTree<$a>>` 直接接收 `ast.write_anstream_buf(...)`，保留 Vec 與巢狀 tree 的語意。`parse.rs` 的 `once(true).chain_slice(to_keep)` 逐個取值，parse 仍有 61.57%。主檔 60.16%，`tests/term.rs` 71.58%。兩個 stdout handle 共用 UTF-8 行緩衝、終端色彩與結束時 flush。空輸出保留換行。
- 上游 Markdown 快照的寫回只由明確的 `RUSTC_BLESS` 觸發。JIT 從模組目錄、AOT 從執行檔旁的 checkout 核對來源和 Cargo.toml 摘要。測試移動後的 checkout、缺少來源、符號連結、歧義與寫入失敗。套件無須內嵌主機絕對路徑。獨立的快照測試在缺少來源時拒絕寫回。
- `rustc_lint/src/passes.rs` 60.29%。六個 callback 巨集共用有型別的實作，核對 4,704 個展開 token 及 Early/Late 的預設方法與覆寫。額外實驗若在同一個手寫 TS 消費端展開兩個物件後立即覆寫同名方法，Bun AOT 報 2 個 `many-functions`。實際輸出與有明確接收型別的混用測試均為 0，該實驗寫法不納入。
- ARM64 和 x64 分別 1,156 / 2,277，新增三檔，無原有整檔退出。兩邊變動的六個可執行 TS 均為 0 causes，核心、嚴格檢查與改名測試通過。`.api.ts`、輸入宣告、測試資料與局部展開不另計。

### 可解開的 panic 與 FnOnce

- 由 tuple struct、`FnOnce<()>`、關聯型別 `Output`、`extern "rust-call"` 和實際呼叫點驗證一次性閉包。保留一次性取用、作用域、hook、`Result::is_err` 與原控制流程。只接受已解析的標準庫入口、無捕獲閉包。runtime 以私有訊號辨認 panic，同值的 JS 例外仍向外傳遞。
- `rustc_codegen_gcc/tests/run/catch_unwind.rs` 在 ARM64、x64 都為 60.11%，JIT 與 AOT 均印出 `Caught` 並成功結束。整樹兩邊 1,157 / 2,277，新增一檔，無退出，該檔與編譯核心 0 causes。相關 11 測試 287 斷言通過。
- `isize` 依目標寬度和 cfg 決定溢位檢查或回繞。`int_overflow.rs` 的 release 候選 60.48%、預設 debug 候選 45.45%，在預設整樹中仍由門檻擋下。沒有把不同 cfg 的通過數相加。

### 帶資料 enum 和 trait 的接收者

- 含資料的 enum 共用接收者 class。`impl SizedValue for Choice` 驗證同名 trait、可見性與整份簽名後，TS 保留 `class $Choice implements SizedValue` 與原位置的 `x.value()`。跨模組的 impl 由獨立的方法物件接收已檢查的 variant。純數字 enum 仍不接受這種接收者。
- `impl<'a> Show<'a> for Choice` 的 `Self::Text` 按實際 impl 解出，將該 lifetime 限在方法本身。泛型呼叫端先從 trait 實參繫結該 lifetime，再核對每一次引用和關聯結果。錯誤的 receiver、variant、型別、同名欄位與方法均會被拒絕。
- 兩架構的小型案例核對原版 Rust、JIT 和 AOT，包含單元、tuple 與具名 payload，UTF-8 和 emoji。35 個相關測試、690 個斷言、嚴格檢查與核心 AOT 通過。批次診斷減少 46 個 impl 宣告錯誤，方法仍需各自檢查，沒有依此增加整檔數。

### 函式內定義的單條巨集規則

- `macro_rules!` 從定義點起沿 block 作用域解析。沿用既有 matcher 與轉錄器，先分別驗證 expr、pat 和尾端 tt，再由呼叫端翻譯展開後的單一表達式。補上必要的括號，讓 `!$b` 仍否定整個條件。含 `return` 的錯誤分支會離開原函式，參數只在進入分支時求值。
- definition site 讀取的區域變數必須仍是同一個繫結。遇到遮蔽、遞迴、未使用、多條規則及未能核對的輔助名稱先拒絕。兩架構皆驗 JIT、AOT、嚴格檢查和反例，相關 9 測試 165 斷言通過，核心 0 causes。整檔仍按未展開的 Rust 原文計分。

### 讓一般函式翻譯器接收宣告式 lint

- 在既有 visitor 路徑以外，`declare_lint!`、`declare_lint_pass!` 與 `impl_lint_pass!` 可交給一般的資料宣告與函式翻譯器。核對原本巨集提供者、靜態值、LintPass 父 trait 和回呼簽名。每個接收者保留自己的方法與狀態，與診斷呼叫共用同一份靜態值。
- 用真實巨集來源搭配兩個獨立接收者，含完整 import 的測試樣本為 60.09%，ARM64、x64 混用 JIT 與 AOT 通過，沒有把測試樣本計入整樹。19 個相關測試 676 斷言、嚴格檢查與核心 AOT 通過。連同前兩次變動重掃 2,277 檔，兩邊仍為 1,157 檔，主檔零退出、零差異。

### 原始位元組指標與公開 Diagnostic 宣告

- `*mut u8` 在型別位置寫成 `Pmut<u8>`。由 tsconfig 解析 `@ptr`，該 import 完整計分。用同一份 Uint8Array 的索引 `s.i < end.i` 比較，保留 `s.add(n)` 和迴圈內逐位元組 `s.v = c`。只接受可證明相同配置的比較，呼叫者可以別名讀寫，越界與溢位會報錯，尾後位置僅可比較。直接比較物件為 60.15% 但 AOT 有一個 `lost-track`，改用 `.lt` 加原先的長匯入為 57.66%。獨立指標模組與顯式索引同時通過。
- `no_builtins.rs`、`with_builtins.rs` 兩份皆 60.15%，兩者皆保留迴圈。這裡驗證 TS 的行為，GCC 是否在物件檔使用 memset 仍屬其原生後端測試。原版 rustc 編譯兩個未修改的 lib，以 16 種偏移和 257 種長度核對各 1,126,688 bytes。JIT、AOT 在兩個 cfg 完全相同。最初的測試程式在迴圈內另建陣列又呼叫 `data.set` 產生 1 個 `call-result`，改為預先配置一塊陣列並直接寫對應位置後，整合測試為 0。
- 只有 derive 的 struct 模組保留所有原始宣告、欄位及屬性，沿用已驗證的 `DiagnosticSchema`、`deriveBodies`。產生的 `.derive.ts` 提供實際診斷方法，`.rt.ts` 連結輸入，兩者不另計整檔。`rustc_codegen_gcc/src/diagnostics.rs` 60.10%，`rustc_infer` 和 `rustc_mir_dataflow` 的對應檔案從只有宣告升級為可用方法，分別為 63.16%、64.22%。
- ARM64 與 x64 分別 **1,160 / 2,277**，新增三檔，原本的兩檔改善，零退出。兩邊所有 11 個變動的可執行檔案和整合核心 0 causes，嚴格檢查通過。測試包含移動、改名、負例、輸入及診斷訊息。

### 接收者與 impl 的 lifetime 名稱重疊

- `struct Entry<'a>`、`impl<'a, 'b> Render<'a> for Entry<'b>` 在不同作用域中都能宣告 `'a`。將方法移入 class 時，方法自行繫結的區域以 `$impl$a` 區分，資料接收者仍用 `$a`。顯式、匿名接收者及錯誤結果均有測試。診斷掃描中 14 個命名衝突已能繼續檢查簽名，未將其列為整檔。
- 嚴格型別、JIT、混用 AOT 及 33 個接收者相關測試通過。沒有改變 Rust 原始作用域或把 lifetime 當成任意字串替換。

### 具名標準庫匯入、比較借用與 Cow 字串

- `use core::result::Result` 或對應的 Option 匯入在來源指向同一個標準庫定義時重用既有執行期。具名綁定、型別和名稱衝突仍驗證。相同名字的本地型別與非對應來源不能共用。
- 比較運算自動借用左右運算元，無繫結的 `matches!` 也能從 Deref 取得唯讀欄位。一般移出、寫入、guard 生命週期仍受檢查。僅在來源確定為 `Cow<'static, str>` 的欄位別名上使用對應表示，保留文字內容與 Cow 的變體身分。
- 17 個測試 240 斷言、雙架構樣本、嚴格型別和 AOT 檢查通過。反例包含假 Cow、byte slice、錯誤繫結及非法 move。這些規則只涵蓋已檢查的關係，未替其他使用者型別實作自動相等。

### 具體化接收者上的條件式方法

- 外部輸入若只對特定泛型實例實作方法，產生的 TypeScript 型別按實際參數開放對應方法。來源擁有者、方法和 impl 內容都要吻合。先對實參證明 trait 約束，再檢查與外層 lifetime 一起受限的實例。獨立、無法證明的約束仍報錯。
- 跨模組輸入在需要區別同形型別時保留 nominal 型別識別，含巢狀 lifetime。驗證 rustc 的 EarlyBinder 與 List，涵蓋參數錯誤、錯誤的型別身分、缺少 impl、同形輸入等反例。合併後 19 個測試、282 斷言通過，嚴格型別與整合核心 0 causes。條件式輸入宣告不算完整模組。

### 從空輸出樹啟動與未支援巨集的診斷

- 全套測試在 `adbd22bc` 快照找到兩個回歸。`body-utf8` 共用 byte string 解碼時從格式化模組載入了需要生成後 lexer 的程式碼。把 cooked 和 raw byte string 的解碼放回 `unescape.ts`，保留既有匯出，讓啟動流程只需要 `src/` 和兩個 Rust crate。
- 公開巨集的 tt 轉錄器只在有 tt 片段時接手。未支援的 `pub macro make() {}` 繼續由項目層指出巨集定義。原來的正反例、UTF-8、空樹重建及輸出逐字比對合計 24 測試 523 斷言，嚴格檢查和編譯核心 0 causes。

### 格式化參數和空集合的借用

- 索引式翻譯在 `write!`、`format!` 與 `matches!` 的讀取位置保留隱式借用。沒有引數、也沒有大括號的 `format!` 直接產生相同字串。混合 enum 比較會解開路徑及借用兩側的括號，仍核對實際 variant、借用型別與 PartialEq。
- 空 map 或 set 先以 `&str` 做查詢時，延後確定儲存鍵是 `String` 或 `&str`。僅在已有其他型別約束時採用相同的原生文字鍵，沒有後續證據、數字鍵及多重參照皆拒絕。原有雜湊、格式與 enum 反例一併檢查。索引式本體測試共 255 項 5,091 斷言，嚴格型別與核心 0 causes。

### 讀入已翻譯的整數結構與泛型宣告

- 以實際輸出的型別再次驗證 `u128` 欄位簡寫解構。先對來源逐欄核對 constructor、公開性、型別與實際匯入，缺欄、調序、偽造匯入仍拒絕。這也讓 `WrappingRange` 的解構能沿用已生成的類別。
- 對具有 lifetime 的結構，以原作用域、參數順序及匯出身分確認 interface、class 和記錄型別，接受原名及帶 `$` 的 lifetime。內聯模組要在正確的匯出 namespace 內。這個查核僅證明型別參數，欄位及可執行方法仍另行查核。
- 以 1,117 份未完成來源比較有無真實相依輸出的首個錯誤，差異由 40 份降至 31 份，沒有新增整檔。雙架構 60 個新斷言及嚴格型別通過。相關測試 598 通過，仍有一項借用 `Target` 的 `Cow` 表示問題，另案追蹤。

### 同一個欄位保持相同的字串表示

- 全量測試發現 `&Target` 和 `&mut Target` 會在同一個 `Cow<'static, str>` alias 上選用不同表示。查詢同一份公開欄位及來源型別證據後，兩條路都讀取已投影的唯讀字串。普通 `Cow` 的 Owned/Borrowed 標籤與 `.as_ref()` 保持可用。缺少來源、錯誤欄位、對唯讀欄位寫入各有反例。
- 兩種借用都實際執行 UTF-8、emoji 及架構字串。604 項測試 20,778 斷言、嚴格型別和核心 0 causes 通過。原始方法 60.59%，另造的短 `&mut` 對照 49.11% 僅測行為，不計入成果。兩架構全樹各維持 1,160 份，既有主檔逐字相同。

### 套件結構的預設型別引數

- 依定義所在作用域識別先前引數、原生型別、已解析的具名型別與別名。只有省略時才代入預設，拒絕自指、未宣告型別、非尾端預設與錯誤實參。傳入 `IndexMap`、`IndexSet` 時保留明確指定的 `FxBuildHasher` 或原本的 `RandomState` 身分。後者僅用於辨識型別，不能藉此建構或呼叫實作。
- 以本地合成套件驗證兩架構、JIT 和原生 AOT。相關 28 項測試 559 斷言通過，嚴格檢查、核心 0 causes。逐項檢查從 6,685 增至 6,693 項，涉及七個模組，解除 137 處 IndexMap 和 53 處 IndexSet 首個錯誤。主檔仍為 1,160 份，雙架構無差異。後續待檢查 `no_std` 與 BuildHasher 約束。

### no_std 的 core 預設匯入

- `#![no_std]` 切換到 `core::prelude`。有標準庫來源時追到編輯版實際公開的型別、trait 或 variant，再比對同一份 core 定義。無來源時只在已知 core 名單中按 edition 解析。子模組繼承設定，同名項目、無法確定來源的 glob、顯式 prelude、`no_core` 及 `no_implicit_prelude` 仍各自檢查。Vec、String、Box 和 println 不會憑空出現。
- 2018 與 2024 edition 的正反例合計 112 個斷言，JIT、原生 AOT 與嚴格型別檢查通過。逐項重跑消除 55 個無法辨識 Option 的首個錯誤，接續遇到的 BuildHasher 另行驗證。首個錯誤改變不當作整檔通過。

### 泛型關聯型別與有序欄位的實際提供端

- 具體的輸入要先驗證來源 impl，再把同一組關聯型別、常數和方法投影到帶泛型的接收者。這兩次必須選到同一個實作，也要核對上層約束、生命週期、型別參數、方法簽章和 Debug、Copy 等證據。具體化證據解除 39 處 Provenance 首個錯誤。常數目前只接受已驗證的 bool 與 Option 的 None，沒有一般 GAT 支援。
- 含 BTreeMap 的記錄欄位共用同一組 enum 值和建構子，檢查有序鍵本身與每個巢狀 enum 的實作。只有符合記錄表示的唯讀 Cow 才沿用字串或 slice。跨檔複查發現，接收者另有包含 map 的未支援欄位時會妨礙獨立的欄位讀取。若未建立完整的記錄關係，回到原欄位的型別查核，不使用任何局部推測。相似度失敗仍原樣阻擋。
- 重現後修正，先前退步的七項全數恢復，包括 borrowck 和 codegen 所用的 Options。合併前後各跑 59 項 1,257 斷言、20 項 508 斷言，JIT、嚴格型別及核心 0 causes。雙架構基準 1,160 份，部分方法不計完整檔。

### 保留插入順序的集合別名

- 從型別別名本身檢查泛型的順序與實際對應的 `indexmap` 套件宣告、方法和 `FxBuildHasher`。使用端可以任意改名。通過檢查後重用原生 Map 或 Set、既有雜湊鍵與迭代器，保留覆寫時的索引、`shift_remove` 後的相對順序、`get_index` 的界限與重複鍵。按序號讀取目前沿迭代順序尋找，仍有優化空間。
- `IndexMap::remove` 採用末項補位，不能轉成普通 Map 刪除。當前拒絕 `remove`、`swap_remove`、錯配的 builder、參數或鍵型別。隔離套件及鎖定原始套件各跑 32 個斷言，雙架構的單檔、混合入口、JIT 和原生 AOT 均通過。逐項診斷 6,691 → 6,718，新增 27 項橫跨 21 個模組，沒有遺失，整檔另算。

### 從呼叫點推回區域閉包參數

- 未註明參數型別的局部閉包，延後到第一個直接呼叫取得各參數型別。宣告本身、可見變數和局部巨集保持在定義位置，後續直接呼叫仍核對參數與借用層級。沒有直接呼叫、無法證明參數、提早逸出、借用不符時拒絕。未開放可變閉包與 move 閉包的延後推論。
- 兩架構完整生成和既有閉包、呼叫端與巨集測試一同驗證。原始測試快照共 749 個檔案 3,078 項，原先失敗的三份已在修正快照中合跑 611 項、20,801 斷言，全部通過。

### 由診斷 derive 生成的引數轉換

- 已宣告的 `driver_impl`、`incremental`、`precise_captures` 補上 19、32、8 個實際衍生實作。從原始欄位與 IntoDiagArg 規則確認字元、借用資料、路徑、非零整數及目標列舉的 Display。這三個主檔的相似度為 61.71%、60.67%、67.39%。`session` 另有 70 個 payload 通過衍生測試，沒有計為整檔。不能以整段固定 TS 取代未翻譯的方法。
- Linux arm64、x64 各生成 1,160 份，其中原始分達標 1,159 份及已核准的 1 份。變更的十份 TS 在每種架構分別核對，均為 0 causes，主檔由產生器重建。相關 49 個測試 1,634 斷言、嚴格檢查與核心 0 causes。
- 逐檔 Native AOT 全量基準 `570f91a6` 的 2,277 份來源，在兩種架構各為通過 1,160、未支援 1,101、未啟用 4、相似度不足 12、建置失敗 0、causes 阻擋 0。這是翻譯的可建置覆蓋率，並未證明所有 rustc 執行行為。

### 由同一 crate 的巨集配對 trait 與實作

- 讀取空參數的 macro_rules 定義、項目順序與實際展開結果。若宣告和實作共同指向同一個單位結構，保留巨集名稱並透過具私有欄位的 class 表示其身分。手寫同形物件無法通過型別檢查。沒有找到正確宣告、名稱被遮蔽、回傳不同型別、重複成員或實作端缺少對應方法都拒絕。
- `rustc_thread_pool/src/private.rs` 60.66%，兩個 Linux 目標各 1,161 / 2,277，零回退。47 個測試 831 個斷言、嚴格檢查、核心與新產物 AOT 0 causes。`registry.rs` 的三處使用可驗證配對，完整檔案尚有其他相依，未計入。
- 合成測試分別呼叫兩個型別，都在 JIT 和 Native 執行成功，混合入口 0 causes。另把兩種接收者集中到同一個手寫的 `run(o: Counting)` 動態呼叫點會出現 4 causes。這種動態分派仍需改善。

### Entry 的插入順序和可寫入位置

- `HashMap`、`FxHashMap` 和核對過 entry 簽名的 `IndexMap` 別名支援 `or_insert`、`or_insert_with` 與 `or_default` 的常用組合。直接傳值即使已有鍵也會求值，延遲初始化只在空位執行，未成功前不插入。保留純量的可寫入位置、向量的身分與有序表中的原位置。BTreeMap 沿用已有的向量預設入口。
- 函式指標和內嵌閉包採不同的原生呼叫點，數字欄位用有型別檢查的 getter、setter。混用數字、向量及布林值的測試與生成模組在雙目標均為 0 causes。額外的手寫 JS 若直接接 `vectors.index(key).join(",")`，在混合使用不同值型別後會有 1 個 call-result。先以 `Array.isArray` 驗證外部值後為 0，此限制尚在。
- 合成依賴下 34 項 1,233 個斷言及原版鎖定的 indexmap 再跑 32 個斷言。分項掃描的 40 個 `entry` 首錯解除，3 份檔案多通過各一段，仍有其他缺口。兩架構整樹 1,161 份不變，舊產物無差異。

### 測試入口和動態整數除法

- 33 個待處理模組含 303 個測試。結構化入口核對 cfg、函式宣告、屬性與遮蔽，保留普通輔助函式和忽略測試的函式本體。直接執行才呼叫測試，沿用既有 WeakMap 記錄 Rust panic 的方法，普通 JS Error、RangeError、TypeError 均不視為成功。多個測試共用回呼曾有 1 個 many-functions，分開直接呼叫後為 0。全樹分項驗證多通過 64 個項目，未把部分測試折算為檔案。
- 動態整數 `/`、`%` 核對零與最小帶符號整數對 -1 的溢位，固定正除數保留可直接使用的運算，JS 數字路徑去除負零。比較常值先保留寬度限制，後續呼叫可決定區域整數的型別。數字和 bigint 的選用由來源型別決定。混用不同寬度的入口曾因選用參數出現 1 cause，核對 min 的 JS 型別後為 0。
- `tests/body-tests.test.ts` 的歐幾里得演算法與迴圈通過兩關。短測試組和各寬度單運算探針僅用於驗證語意，在測試中另確認相似度閘門會阻擋。完整 arm64、x64 各 1,161 份，只有 `generator.rs` 改變，62.95% 且 0 causes。以原版 Rust 的 2,052 個種子為基準，JIT、Native AOT 兩個目標各 11,328,658 bytes 一致。結構化回歸 270 項 5,417 個斷言、嚴格型別檢查與核心 AOT 通過。

### 字元模式、進位和常值分支

- `&[char]`、字元陣列和空陣列在 split、搜尋、前後綴、trim 等操作中按單一 Unicode scalar 比對。索引結果仍是 UTF-8 位元組位置。進位 2 至 36 的 `to_digit` 保留 0 與 None 的差別，`is_digit` 在真正呼叫時才檢查基數。純常值 match 只在所有鍵與值皆無副作用且最後 default 分支為 return 時共用比對函式，保留先出現的分支。
- 由 `session` 抽出的兩個局部函式和改名、改基數與條件的版本皆可依原 AST 翻譯。片段單列含匯入的實驗只有 45.79%，尚未計入整檔或發布為獨立的輔助模組。主檔用原始結構繼續處理。
- 53 項、1,196 個斷言完畢，嚴格檢查與核心 AOT 皆過。額外以原版 Rust 對照 13 種文字和 13 種 pattern，共 169 組，含結合字、NUL、CRLF、膚色與 ZWJ emoji。11,236 bytes 的 JIT、AOT 結果相同，0 causes。兩種 Linux 目標仍為 1,161 份。

### 獨立檔的 checked prelude 與 panic

- 全量 Native AOT 稽核發現 `nonzero_div_ceil.rs` 和 `rpath/tests.rs` 各新增 1 個 cause。直接拋出帶有 Rust 標記的錯誤，保留 `should_panic` 對 JS 例外的區分，同時讓 Native AOT 可確認該路徑結束。兩檔重測均回到 0 causes。
- `--emit ts` 的單檔模式會將 checked prelude 以文字嵌入，將共用錯誤標記放到該段內，除法和餘數搬到獨立的原生整數 API。增加禁止引入專案檔的回歸檢查。將同一份 nonzero 程式複製到專案外後，單檔 strict、JIT、Native AOT 皆通過，0 causes。

### 目標規格的一致性檢查

- 保留私有 unit enum 的真實成員、Display 格式和整數轉換，檢查 match 的分支、可用性與呼叫端，避免未匯入的 enum 攔截既有解析。允許接收者的純中繼屬性和已證實不溢位的 u64 常值轉換。BTreeMap 迭代由原生儲存逐鍵取值，解決混合 enum、tuple 和非空內容造成的 AOT causes。
- `rustc_target/src/spec/consistency.rs` 完整生成，原始相似度 62.11%。共用的 Integer 大小轉換為 63.64%，所屬 scalar 模組 60.05%，私有 TargetKind 82.86%，Target 輸入投影 60.61%。兩個目標各增 1 檔到 1,162 / 2,277，既有完整檔沒有退出。
- 新測試以 x86_64 Linux 規格的輸入值執行翻譯後的檢查，含空和非空連結參數、ABI、衝突的 feature、Unicode 名稱和錯誤訊息。arm64 與 x64 輸出各執行三組 JIT 和 AOT，結果一致。四個新增或變更的執行模組逐個 AOT 皆 0 causes，兩棵樹各 2,583 檔通過 strict。

### StableHasher 輸入與位元組寫入

- 沿用本機 SipHash-1-3 實作。透過解析到的 `rustc-stable-hash 0.1.2` 別名與其實際方法核對建構、finish、整數端序和 `isize` 編碼。支援改名匯入、借用寫入和原始位元組，未驗證的同名型別繼續阻擋。
- 舊雜湊快取若直接把一般陣列和 Uint8Array 傳給同一個 write，混合呼叫會出現 9 個 AOT causes。改在相容層統一位元組輸入，原快取和新呼叫端均回到 0。合成依賴及本機鎖定版各通過 27 個斷言，81 份 body 測試共 299 項、6,700 個斷言通過。
- 整體探測中原本 91 處相關阻擋有 89 處往下推進，仍有依賴 StableHash 或 HIR 方法的程式未完成。兩目標整檔維持 1,162 份。

### 混合診斷模組與呼叫位置

- 手寫函式與巢狀輔助函式由原始 AST 逐個交給 BodyEmitter，保留原順序與作用域。輸入投影依實際呼叫核對診斷介面、變體、lint、錯誤碼與 feature，程序巨集依啟用的 derive 產生分派。對照測試更動函式和型別名稱、演算法、方法鏈、生命週期與宣告順序，確認 TS 和執行結果會隨原文改變。
- `#[track_caller]` 追蹤直接及繼承自 trait 的呼叫位置，未標示的函式改從原始 token 保留行列，拒絕位置不唯一、重複移動已消耗的診斷和沒有驗證的輸入。`report_lit_error` 與 `create_lit_error` 含兩個區域函式原始相似度 60.16%。
- `rustc_session/src/diagnostics.rs` 原始 60.54%。Linux arm64、x64 各增加 1 檔到 1,163 / 2,277。兩棵樹 strict 各 2,590 檔，六個新增模組逐個 Native AOT 皆為 0 causes。原始與改寫的呼叫端通過 132 個斷言，包括兩種架構的 JIT 與 AOT 行為。

### 容器型別別名與建構子路徑

- 已核對定義端的單層 `type` 別名可沿用既有 ThinVec 容器，外層保留呼叫端的型別參數和具名、改名或模組限定的路徑，驗證內部對應的元素型別。預期回傳 `ast::AttrVec`、實際使用 `AttrVec::new()` 時，分別解析型別和建構子的路徑，並要求指向同一宣告。
- 方法探測中 43 處 ThinVec 宣告阻擋有 42 處可以往下處理，包含 `Autoderef::new`。其餘方法和整檔仍須另外驗證。兩目標各跑實際 JIT 及 AOT，含 u32 與 Unicode 字元陣列、可變及唯讀參照、不同 backing 型別及錯誤建構子簽名。新版測試 24 個斷言、strict 各 93 檔、模組和呼叫端 0 causes。兩種架構整檔相較前批均無變動。

### 圖的借用轉送和 SSA 產生器的預設方法

- `rustc_data_structures/src/graph/reference.rs` 原始 60.03%。從外層 trait 和實作取得關聯型別、生命週期與參數，借用只轉送到原圖，傳回原本的迭代器。混合測試包含節點窄型別及已消耗一項的迭代器。父模組整體的候選為 40.24% 與 47.71%，保留阻擋。
- `rustc_codegen_ssa/src/traits/builder.rs` 原始 63.23%。使用真正的上下文、trait、借用與形參契約檢查預設方法，保留型別樹建構、靜態方法、同名區域變數遮蔽、兩個儲存位置及交換分支。相依的 `PlaceRef::alloca` 等方法片段 61.11%，單獨計算。沒有把該片段所在的檔案納入完成數。
- 原始標準庫 `Ordering` 帶負判別值，TS 數字 enum 和 const enum 在此版本的 Bun 單獨編譯均有 3 個 computed-name causes。核對 core 的比較 lang item、i8 布局及 Less、Equal、Greater 三個實際值後，沿用 `@rc2ts/collections` 已有的原生比較 API。普通同名宣告不套用。呼叫端依然計算整份比對。小型呼叫端若因第二行純型別 import 只得 58.08%，可將相同來源再匯出的純量型別放進既有具名匯入，須驗證 Bun 移除型別後 JS 相同及整檔達標。
- 兩個 Linux 設定各新增 2 檔，達 1,165 / 2,277（原始達標 1,164、既有人工審核 1）。每棵樹 strict 2,599 份，9 個執行模組單獨 Native AOT 皆為 0 causes。額外用無型別 JS 直接讀取未辨識的樹節點 child 曾有 2 個 unknown-object，驗證 Type 身分後的混合呼叫端 JIT 和 Native AOT 相同且 0 causes。前一份 1,162 的雙架構全量稽核皆無 build errors 與 causes。

### 保留 PhantomData 的泛型與常值

- 從設定的標準庫解析實際的 `core::marker::PhantomData`，核對單元結構和單一型別參數，沿用 `@rc2ts/host` 的共用標記。呼叫端保留別名、函式型別、泛型參數及原始欄位，不會執行被標記型別的建構子。支援含該欄位的 Clone、Copy、Default、比較。Debug 仍需要 Rust 型別名稱，暫時拒絕。
- 20 份檔案的 55 處同類型別阻擋均已推進，`binder.rs` 和 `unnormalized.rs` 各多 6 個成功的方法探測。其餘阻擋照常計入；方法不加到整檔數。
- 兩個 Linux 目標都測過別名、錯誤泛型和宣告、企鵝 emoji、單模組及混合呼叫端。18 項、352 個斷言、嚴格型別檢查及 Native AOT 均通過。

### 跨模組回傳本地型別與延後 Debug 格式化

- 上游的泛型函式可以接收或回傳呼叫端所在模組的型別。重新檢查宣告位置、型別參數與可見性後，輸入宣告用 `import("./…").Type` 指回同一個匯出，沒有反向執行期依賴。驗證外部 `Debug::fmt` 的來源、簽名和實作約束，格式化參數只求值一次，每次要求顯示才呼叫。
- 部分函式探測在 58 份檔案增加成功項，4 處舊探測改為拒絕。其中 2 處是私有型別外洩，另 2 處為本地 Ty 在另一個模組實作的方法，仍缺完整連接。整檔與所有已輸出內容均無減少。
- 測試 47 項、966 個斷言。雙架構各保留 1,165 份，嚴格檢查通過，格式化的混合呼叫端和編譯器入口 Native AOT 皆 0 causes。

### 具名索引的列舉及不同上限

- `IndexSlice::indices` 和 `iter_enumerated` 從實際宣告確認方法及索引型別。建立時驗證長度是否可表示，維持同一段尚未消耗的範圍，用到元素時才取值。
- 不同上限的 `newtype_index!` 一起使用時，MAX 和 ZERO 初始化曾分別產生 unknown-object，單模組 2、混合 4。保留兩者原本的 `from_u32` 呼叫，集中在檢查通過後才將回傳值轉成無號數。14 組不同上下限組合 0 causes。極小上限 5 的短宣告若只有 59.54%，仍按原門檻拒絕。
- 兩架構整檔比對無流失或輸出異動。索引、迭代器及容器回歸共 30 項、706 個斷言。編譯器入口及具名索引混合程式 Native AOT 皆 0 causes。

### 有界整數 Range 的兩端和游標

- 核對 `core::ops::Range` 實際的公開欄位和型別參數。保留同名別名及 `start`、`end`、`contains`、`is_empty`、`clone`。延遲迭代、正反向取值都更新同一個範圍。不同所有權契約的 `core::range::Range` 不套用。無法精確表示的數值及長度拒絕。
- 42 處 Range 型別阻擋中，21 處需要額外的紀錄或索引語意。其餘探測讓 7 份檔案增加 13 個成功項，未減少既有項。雙架構整檔仍是 1,165。28 項、658 個斷言及嚴格檢查通過，AOT 編譯器、單模組及混合呼叫端 0 causes。索引測試改由專案內測試材料提供所需的最小標準庫宣告。

### Range 的索引及結構端點

- 有序的具名索引須從實際展開核對 `Idx`、`Ord`、`Step` 與同一個最大值，才使用逐一遞進的游標。保留 `Range<RowId>` 且不賦予僅有整數範圍才保證的 `ExactSizeIterator`。普通結構只保留兩個端點，沒有自動加入步進能力。
- 接續的 21 處整數端點限制還有 4 處未提供所需契約。另有 3 份各增 1 個成功的方法或資料探測。23 項測試、600 個斷言、strict、Native AOT 通過，雙架構均無整檔變動。1,165 份基線的雙架構全量稽核已完成，皆為 0 build errors 及 0 causes。

### 從預期型別取得 Default

- 標準庫 Default 可以從回傳值、結構欄位、帶型別的區域變數和元組得知實際型別。向量與標記共用既有 API。`SmallVec` 和 `ThinVec` 必須從來源核對 Default 方法，保留別名、容量與元素型別。每次取得新集合，沒有共用可變空值。明示的同名宣告不享有這個行為。
- 23 處無法解析 Default 的阻擋已推進。10 份檔案有更多項通過，其他例子還需要確認 RefCell 等容器的初值或型別。21 項、470 個斷言，包含 emoji、別名、不同長度與無效簽名。雙架構整檔比對無變動，嚴格檢查、AOT 與 JIT 測試通過。

### 高階生命週期、函式表更新與行內別名

- 保留 `for<'r> fn(...)` 的區域參數及其遮蔽關係，呼叫時由實參推導同一個回傳生命週期。普通及巨集產生的行內模組，從當前配置真正建立該模組的記錄核對公開型別別名。拒絕不明屬性、其他來源、未綁定參數、extern 及 unsafe 指標。
- `*table = Table { slot, ..*table }` 需要讓原來的所有借用觀察到同一次更新。限制同一可變借用、全公開安全函式欄位、無自訂 Drop、參數僅為穩定函式路徑。`Object.assign` 在先呼叫舊回呼再換新回呼時有 3 個 unknown-callee，保持表物件並對原欄位賦值後為 0。
- 52 處函式指標阻擋推進，17 份檔案的部分探測有增無減。仍需要 QueryKey 投影及真實的回呼函式提供端。55 項、1,055 個斷言，含同一別名更換前後在 JIT、Native AOT 的結果。雙架構整棵樹仍為 1,165 份，無輸出變動。

### 跨型別上下文、關聯型別與可失敗的收集

- [interner.rs](compiler/rustc_type_ir/src/interner.rs) 原始 64.8997%。從 trait、impl、巨集與方法 AST 產生上下文契約、帶參數的關聯型別、LiftInto 重複項、兩組 `CollectAndApply`、`Cx` 轉送及末尾的 enum。免除對僅有 enum 的舊片段依賴，`multiple_supertrait_upcastable.rs` 直接引用整檔後為 60.69%。普通泛型迭代器使用 JS IteratorResult 以區別項目中的 null、undefined 和結束，Result 迭代器沿用已有的游標。
- 從上游直接取出兩個 impl，用官方 rustc 編譯對照長度 0 到 159，逐一測每個失敗位置及全數成功，觀察回呼次數、未消耗項目以及結果。每個目標的 JIT 與 Native AOT 均與 12,880 行、373,975 bytes 逐位元相同。兩個目標各 1,166 / 2,277，1,165 份原始達標、1 份既有人工審核。兩份實作程式、混合輸入和所有 2,600 份的 strict 檢查通過。
- 外加手寫程式若未辨識 next 回傳值並直接取陣列長度，有 2 個 causes。檢查實際 slice、元素及有無下一項後為 0。壓力實驗若在同一組呼叫端混用多個不同函式及動態 map，每個泛型呼叫點都可能出現 many-functions，合計曾見 21 個 causes。這種組合尚未通過。通過的測試保持一個明確的回呼，同時檢查不同長度、不同錯誤位置及成功、失敗的回呼次數，沒有改寫原本泛型函式。5 項、106 個斷言。

### 從後續使用推導 None

- `let mut previous = None` 原本沒有目標型別，改用單一區域變數的待定型別，由實際賦值、傳參、預設值或回傳型別推導。TS 已知初值是 null 時會將帶註記的變數窄化，改成 `None as Option<char>` 才能保留後續泛型呼叫的實參。無使用證據、型別衝突、自我包含、無法分辨的巢狀 Option 和無法證明不為 null 的泛型仍然阻擋。
- 74 處缺少 Option 目標的阻擋推進，4 份共增加 5 個成功項。正反案例包括 🦀 及 🗺。建構與容器測試 5 項、136 個斷言，混合 JIT 和 Native AOT 通過，雙架構輸出維持 1,166 份。

### 函式指標的完整關聯型別路徑

- `<Key<'tcx> as QueryKey>::LocalQueryKey` 與欄位投影共用同一套來源和 impl 檢查。驗證具體接收者、trait 宣告和實作條件，拒絕未宣告或帶未知屬性的關聯型別、遞迴、歧義及欠缺實作。4 份 provide 函式通過額外探測，其他內容仍待完成。整合驗證 54 項、1,248 個斷言，雙架構 1,166 份沒有流失或輸出異動。

### 同模組型別回傳與 lint pass 的身分

- 已修正。`declare_lint_pass!` 會補 `#[derive(Copy, Clone)]`，索引記錄的是 unit struct。若把實作接收者直接還原成呼叫端本地類別，再去查 trait 的原始實作，會遇到展開前後的宣告差異，也失去原本需要的 nominal binding。
- 在驗證 lint callback 時直接使用來源索引的接收者、實際 trait 引數與完整 impl 原文。普通帶欄位的 struct 仍核對宣告。發射給 TS 的類別維持本地型別。原有測試中的 early、late、前向引用及拒絕案例通過，同批 26 個檔案 102 項測試全部通過。

### 保留帶位置的診斷巨集與格式參數

- 已修正 `bug!()`、顯式位置參數與 `span_bug!(span, …)`。先核對展開式、實際 `bug_impl`、`Span(u64)` 宣告與具名匯入，再把來源檔名綁一次。呼叫點保留原別名、行號、Unicode 純量欄號、原本的 Span 與參數求值次序。位置不唯一、格式引數有缺漏、偽造來源或傳入借用 Span 均拒絕。
- 初稿逐次展開位置和格式呼叫，混合測例 55.48%。改用共用位置綁定後 63.46%，原單一診斷測例 62.98%。回呼要求格式化時才建立位置到參數的 Map，同一個實參只求值一次，重複的 Debug 格式欄仍分別呼叫原實作。這也消除了異質陣列索引的 `checked-result`、`checked-element`。另外 3 項來自手寫測試呼叫端在迴圈中以展開語法建立不同形狀的物件，測例改為更新已有欄位。
- 兩架構設定的 JIT、Native AOT 實測包含跳過輸出、組合別名、CRLF、emoji、回呼失敗及未處理時展開。`rustc_middle/src/query/query_api.rs` 使用同一路徑，原始分 63.35% → 64.09%，兩邊均 0 causes。1,072 份來源的單項試譯解除 100 處語法阻擋，淨多 3 個可翻譯的完整函式或方法，其餘仍有格式型別、方法等缺口，未增列整檔。

### 由 ParseStream 和 quote! 產生程序巨集

- 已支援由 `syn::Parse` 實作的單欄 TokenStream 包裝型別、具名處理函式與 `#[proc_macro]` 入口。翻譯器從實際 syn、quote 和 proc_macro2 來源核對介面，先收集結構、impl 和子模組，再逐個走函式與控制流程。更換名稱、宣告順序、分支與引用都從原始 AST 得出。原生相容層提供游標、屬性解析、可見度、字面值和已驗證的常數運算子集。
- [newtype.rs](compiler/rustc_index_macros/src/newtype.rs) [輸出](output/rustc_index_macros/src/newtype.ts) 64.06%，[lib.rs](compiler/rustc_index_macros/src/lib.rs) [輸出](output/rustc_index_macros/src/lib.ts) 60.48%。ARM64、x64 設定均從 1,166 升至 1,168 / 2,277，1,167 原始達標與 1 份既有人工核准。新增兩份與混合呼叫端各自 AOT 0 causes，strict 通過。
- 另外以官方 rustc 和本地相依版本編譯未改動的 `newtype.rs` 作測試對照。70 個直接呼叫與上層巨集帶出的 5 個輸入逐一讀回 Rust TokenTree，保留分組與標點接合，字串依內容比較。最初 47 組的 `>::` 漏掉兩個運算子間的界線。依 quote 的複合運算子斷開，`..=`、`<<`、`<=` 等仍維持原狀。75 / 75 組共 98,106 個詞元與群組邊界相同，兩目標設定、JIT 與 Native AOT 序列化結果 650,950 bytes 相同。
- 邊界仍是來源文字的 token stream、目前涵蓋的語法和位置資訊。未涵蓋完整 syn 表達式文法、rustc 所有 Span 及巨集衛生語意。`tests/syn-parser.test.ts` 使用本專案中的 Rust 程式和獨立 API fixture，不把官方編譯器或外部 checkout 引入翻譯流程。

### find_attr! 的存在判斷與跨 crate trait 實作

- 已支援對屬性切片、crate、`HasAttrs` 接收者的存在判斷。核對實際展開、`Attribute::Parsed` 的 payload 以及目前目標下 `AttributeKind` 的順序，保留別名和參數求值順序。只讀取真正的 Parsed 變體。具名的判別值與匯入都計入翻譯結果。
- trait 的型別引數可能來自第三個 crate，實作也可能在該 crate。擴大候選來源，仍逐一驗證 impl、實際引數、存取權與方法。欄位擷取和更一般的綁定模式仍獨立阻擋。
- 45 個候選檔按項目對照，6 個檔案多通過 7 個函式，無原成功項目退步。雙目標全樹均 1,168 / 2,277，已輸出的原文不變。對應的 37 項測試及 strict 通過，兩目標的空值、混合變體與非空執行入口均 0 causes。

### 從 PartialEq 決定 == 與 != 的語意

- 已修正借用資料的相等比較。沿用 derive 的型別檢查，原生非空純量的 Option 可直接比較。對 struct、tuple、slice、Vec 和複合 Option，依欄位、長度與元素值比較。方法回傳值和其他帶副作用的運算元由左到右各執行一次，`None` 不會讀 payload。
- 跨模組公開欄位須能實際投影。含私有欄位且具標準 `derive(PartialEq)` 的非泛型或僅有 lifetime 的輸入由資料提供者實作 `eq`，僅向呼叫者公開方法。拒絕偽造 derive、重名、錯誤參照及未證明的泛型。`Span` 仍由原定義核對 packed、u64 與 derive，再比較既有位置相容層的完整 bits。索引欄位沿用已確認的 Idx ordinal。
- 1,070 份未完成但可解析的候選，逐項對照 6,915 → 6,969 → 6,982，多通過 67 個項目，原成功項目無退步。ARM64、x64 全樹各 1,168 / 2,277，既有輸出無異動。14 檔 46 項測試、strict、編譯器核心及非空混合 AOT 入口通過。

### 提供者函式旁的私有函式

- 整套測試仍有一項假定「查詢註冊函式後多一個合法 `fn hidden() {}` 就必須拒絕」。通用函式欄位翻譯已經能完整保留該私有函式。更新為檢查函式未消失、模組僅匯出 `provide`、原有註冊仍在，並保留含未知呼叫的私有函式必須拒絕。
- 這是對 `translate` 低階結果的測試。額外函式的人工變體在此路徑原始分 59.70%，仍不能寫入發行樹。未更改 `body_is_nounwind.rs` 或其已通過門檻的正式產物。

### ThinVec 的迭代與 Option 攤平

- 已補上依實際接收者驗證的 `IntoIterator`。對 ThinVec 分別核對取得所有權、共享借用、可變借用的 Item、IntoIter、方法簽章和生命週期。取得所有權時檢查自訂游標的雙向與長度能力，共享借用保留原容器，可變借用須能原地修改紀錄。
- `Option::into_flat_iter` 由既有迭代器處理有值、空容器及 None。缺少來源證據、借用型別不符或傳入不可變更的純量仍會拒絕。
- 28 份相關來源逐項多通過 5 項，整檔尚有其他缺口。ARM64、x64 兩次全樹各 1,168 / 2,277，輸出未變。11 檔 44 項測試、strict、編譯器核心及實際呼叫容器的 AOT 入口通過，0 causes。

### 被呼叫方法的 impl Into<T> 輸入

- 已在原本的方法查找中核實標準庫的 `Into`、`From`、反身實作及 blanket impl。若實際引數和目的型別不同，對輸入方法另查目的型別上唯一可用且實作簽章相符的 `From<S>`，支援 `Span` 給 `impl Into<MultiSpan>` 等情形。`&'static str` 可由字面值證明，一般借用不能自行延長。
- 保留原呼叫和求值次序。實作端可以決定何時呼叫 `into()`，也可以完全不用。呼叫端只增加來源已核實的輸入簽章，同名自訂 trait、缺少轉換、重複實作、參數或回傳型別不符都拒絕。
- 雙架構全樹各 1,168 / 2,277，輸出未變。逐項排查先解除 251 個標準 trait 查找阻擋，後續核對實作與字面值再多通過 23 項，包含這一步的容器改動。15 檔 62 項測試、strict、編譯器核心與混合 AOT 實測均通過，0 causes。

### ThinVec 常值及有狀態的 Deref

- `thin_vec!` 從已配置 registry 的宣告核對五條匹配規則、容量計算、建構與 push 方法，重用 `@rc2ts/collections`。支援空清單、尾逗號、別名與有副作用的元素。要求 Clone 的重複式仍拒絕。逐項多通過 5 個函式。
- 讀取外部接收者的私有儲存型別時，支援 `self.field.as_ref().unwrap()` 及 `as_mut` 這一對 Option 存取路徑。公開介面保留 `deref()` 和 `deref_mut()`，不暴露私有欄位，兩者必須指向相同位置並核對目標與可變性。解除 136 個存取路徑阻擋，許多呼叫仍需展開方法巨集。
- 混合測試最初在測試端讀取捕捉到的 Error.message 產生 2 個 unknown-object，改成核對拋出的物件身分及讀寫次數，JIT、原生執行和 0 causes 均通過。8 檔 49 項測試、strict 及核心 AOT 通過，兩架構全樹各 1,168 / 2,277，既有輸出未變。

### impl 內的宣告巨集與同來源索引鍵

- 已依每個 impl 在模組中的位置保存先前可見的 `macro_rules!` 定義，沿用既有 matcher 和 transcriber 取得實際方法簽章。只接納可從輸入識別的方法，仍檢查接收者、可見性、重複、屬性及輸入型別。後方再宣告同名巨集不會改寫前面的使用。上游 19 個 `with_fn!` 都能展開兩個方法，呼叫時仍透過提供者執行。
- 上游 `newtype_index!` 產生的品牌序號常數可以放入相同來源的欄位和參數。以實際型別擁有者核對品牌，若同一個輸入要求自訂物件方法或其他不相容能力就拒絕，避免用數字替代物件。
- 1,070 檔的逐項篩選從 7,015 增至 7,036，再增至 7,047，沒有原通過項目退步。節點及 crate 索引解除了 67 處同名型別錯誤，部分仍缺可執行的轉匯出。兩架構整檔維持各 1,168 / 2,277。15 檔 56 項測試、strict、核心與非空入口 AOT 0 causes。

### 文字引數對應 impl ToString

- 已從配置的 `alloc::string` 驗證 `ToString::to_string`、`fmt::Display` 和 blanket impl。外部方法的原參數可直接接受 String、&String、&str，保留原呼叫和 UTF-8 內容。其他物件、同名 trait、改變過的標準庫簽章或實作仍會拒絕。
- 1,070 份未完成來源中解除 26 個輸入型別阻擋，12 個模組多通過 15 個項目，沒有舊項目退步。雙架構全樹各 1,168 / 2,277，輸出無變更。獨立標準庫測試夾具新增可選 alloc，3 項測試、58 個斷言、strict、核心與多種文字輸入 AOT 0 causes。

### 指定位寬的整數位移

- 先檢查動態位移量，再用左運算元的位寬決定帶符號延伸、無符號右移或左移後截斷。支援不同位寬及 number / bigint 混合位移。先前 JS 會自行遮掉 number 位移量的高位，BigInt 負位移會改變方向。現在依 Rust checked 模式報錯，已知越界的常數提前拒絕。
- 官方 rustc 以 overflow checks 開啟，測試 i8 到 i128 與 u8 到 u128，含符號邊界、完整合法位移區間和兩端非法值。269,152 筆共 5,414,612 bytes，兩架構設定的 JIT 和 Native 四份結果均與 rustc 完全相同。初版外部測試驅動的 `process.stdout.write` 產生 2 causes，改用 console.log 並扣掉其自帶換行後，驅動和模組都為 0。
- ARM64、x64 全樹各 1,168 / 2,277，既有輸出無變更。12 檔 66 測、strict、編譯器核心 AOT 通過。

### syn::Parse 的宣告、程序巨集及原始測試

- 已依實際 syn、quote、proc_macro2 和 indexmap 宣告解析自訂關鍵字、分隔輸入、Punctuated、結構與 Parse 實作、匹配、quote! 插值和錯誤處理。由呼叫端登錄程序巨集使用的環境，測試可以從完整 `include_str!` 原文辨識巨集項目，檢查時以原始 UTF-8 byte offset 定位。模板只在已核實的測試匯出查找中處理。
- 具異質回傳值的二元組做逐項綁定，改用具名的兩欄保存 TokenStream 及錯誤列表，避免 AOT 將兩個分量合併為同一組可能值。保留呼叫和各分量的求值次序。仍只支援實測的 Parse、項目和巨集子集，未涵蓋任意 syn::File 文法或全部 hygiene。
- `rustc_macros/src/symbols.rs` 原始 60.45864%，`symbols/tests.rs` 67.85311%。ARM64、x64 各 1,170 / 2,277，原始門檻 1,169 份，既有核准 1 份，原有 TS 未變。`rustc_span/src/symbol.rs` 的 90,498 bytes 輸入檔逐位元組核對，沒有把輸入資料算成另一份翻譯。
- 原始四項測試、真實 symbols! 及錯誤輸入對官方 Rust 共 35/35、48,940 筆正規化 token 與分隔資訊相同。合併後兩架構的非空 JIT 和 AOT 驅動各 409,999 bytes，與上述比對輸入完全一致。9 檔 30 測，5,546 檔 strict 通過，核心、兩份新檔、資料及混合入口 AOT 均為 0 causes。

### 索引集合的順序與重複鍵

- 以 indexmap 的真實介面辨認 `insert_full`，包含重新命名的型別別名。回傳插入順序和這次是否新增。重複鍵保留第一個物件，投影鍵亦同。
- 第一次按位置存取時才建立對照表，後續新增同步追加，刪除或篩選會失效並按現有順序重建。單純作為 HashSet 使用時不需要對照表。
- 測試涵蓋一般值和投影鍵、插入前後查詢、移除、retain 和清空。本機夾具與實際 registry 都通過，5,546 檔 strict、核心 AOT 0 causes，雙架構整樹各 1,170 / 2,277，既有輸出未變。

### 同時保留單一 Parsed 與混合屬性查詢的 AOT 推論

- 全套回歸發現 `has_list_attr` 對只傳入 Parsed 類別的 entry query 出現 1 個 unknown-object。先檢查 `v0` 再讀取 `tag` 會遺失類別資訊，直接移除欄位檢查又使混合清單出現 1 個 cause。
- 現在先由 `tag` 拒絕非 Parsed，再確認 `v0` 欄位並比對變體。原本兩種混合入口降為 0，12 個測試檔共 29 測、981 個斷言通過，strict 和核心 AOT 通過。

### 同模組的 const fn、關聯常數與匿名檢查

- 先收集所有簽章，保留 `Self::FIELD.next(n)` 的呼叫及型別，從實際選到的函式和關聯常數追蹤依賴。在模組初始化時還要確定用到的類別都已建立。拒絕循環、一般函式、無法確認的外部呼叫及可觀察副作用。
- 關聯常數的 getter 每次產生自己的值。對完整實作了 Copy 與 Clone 的本地結構，讀取具名常數取得一份副本。匿名 `const _: ()` 可重複保留原呼叫。這是封閉的初始化子集，值與斷言仍在執行輸出時求值，尚無一般 Rust CTFE 或完整的編譯期錯誤判定。
- 兩架構的正反例含相依順序、Option unwrap、重複初始化和修改副本。11 檔 25 測、671 個斷言、strict 和核心 AOT 通過，模組及非空測試入口 0 causes。雙架構完整掃描沒有既有產物改變。

### 只放寬真正的 ?Sized

- 解析已核對的跨模組宣告時，`T: ?Sized` 與 `where T: ?Sized` 移除該型別參數的隱含 Sized 要求。其他條件仍單獨驗證，也不能反過來當作 Sized 的證據。拒絕同名自訂 trait、錯誤的條件位置與重複放寬。原始語法和重複限制以本機 rustc 對照。
- 消除 59 處原先遇到的放寬條件阻擋，5 個模組的 6 個項目多通過下一輪探測，既有成功項目沒有退步。`path_utils.rs` 的剩餘工作包括 ControlFlow 與自訂索引。兩種架構測試、strict 及雙架構掃描通過，片段沒有計入整檔完成率。

### ControlFlow 的單位延續分支與別名

- 查核標準庫 ControlFlow 宣告的泛型預設、兩個變體及其欄位順序，沿用 VisitorResult 的相容表示。`Continue(())` 使用 undefined，`Break(())` 明確使用 null，`Break(0)` 保留 0。支援具名引入、別名、回呼、matches! 和完整的 match。尚不支援帶值的 Continue 或可能與 undefined 混淆的殘值。
- 雙架構合計 29 個正反例斷言，JIT 與 Native 順序和呼叫次數相同。42 測、strict、核心及混合入口 AOT 0 causes。雙架構既有輸出沒有改變。27 個非本地 ControlFlow 宣告錯誤已往後推進，包含部分改由更精確的 payload 檢查拒絕。新解析出的 impl 方法也會加入類別完整性檢查，四份先前只驗過欄位的宣告現在會報出方法內的缺口，均未計入整檔。

### 表格的切片、巢狀迭代及區域巨集

- 保留 `dst.extend(items.iter().copied())` 的操作次序。在已確認新建切片且直接消耗時使用 `Vec.extend(dst, Vec.iter(items).copied())`，原生陣列先保存來源再追加，避免來源和目的重疊時無限迴圈。已經消耗過的游標仍從目前位置繼續。嘗試直接省略兩層呼叫的草稿未採用。
- `flatten` 透過既有的 flat_map 逐列讀取，不提前拉取下一列。收集切片到向量與雜湊容器共用檢查。局部巨集保留解構閉包的實際綁定與遮蔽規則。
- 原先取用 Iter.slice 的另一個混合方案有 2 causes，保留 Vec.iter 呼叫後通過。兩架構非空入口、19 測 496 個斷言、strict 與核心 AOT 通過，既有整檔產物無變。

### 解析 impl 並產生 extension trait

- 支援 `syn` 的具名 impl、泛型約束、可見性、receiver、引數樣式、關聯常數、型別和巨集項目。方法本體保持 token stream，擷取簽名與屬性後由翻譯過的 Rust 巨集決定如何重寫。這個子集沒有宣稱涵蓋任意錯誤復原或完整巨集衛生規則。
- 以原版 rustc 展開結果逐 token 及相鄰標點比對 67 組輸入，共 17,487 筆，兩架構的 JIT 與 Native 都一致。strict、核心與實際入口 AOT 0 causes。`rustc_macros/src/extension.rs` 原始相似度 61.29%，兩架構整檔達 1,171 / 2,277。使用這個屬性的模組仍需各自通過整檔檢查。

### 混合呼叫時屬性標記的判別順序

- 將另外四個屬性查找入口也改為先讀取 `tag` 再檢查 `v0`。原先先做欄位存在檢查時，部分混合查詢和閉包入口會讓 Native 無法縮小接收者型別。保留沒有 `v0` 時不取值、第一筆命中即返回的規則。
- 重新檢查原先失敗的六組入口，涵蓋查詢、實例、建議、表格和閉包。相關 31 測 1,024 個斷言、strict 與核心 AOT 0 causes，整檔產物不變。

### 關聯型別與共用預設方法

- 從泛型 trait 的關聯型別、界限和實際方法產生具名型別及抽象類別。保留接收者、呼叫順序、傳入的建構器、匹配分支和迭代器消耗位置。混用空值與單位值時以帶標記的 Option 區分。只有已驗證的物件結果才在 expect 後檢查參照，保留同一物件。
- `rustc_type_ir/src/inherent.rs` 原始分 60.003474%，`interner.rs` 為 64.99%。兩架構整檔 1,172 / 2,277，1,171 份原始分達標，1 份沿用既有人工核准。沒有遺失先前通過的檔案。正式產物與獨立目錄的 `std-pull` 依既有規則分別使用相對路徑及別名，已驗證兩者指向同一個執行庫。
- 雙架構新增與變動的四個執行模組、核心及實際混合呼叫均為 AOT 0 causes。相同收集器的 12,880 組成功與失敗位置產生 373,975 bytes，JIT、Native 與原版 rustc 基準一致。較早的連續 `expect_const().into()` 及再包裝測試分別有 3、5 個 causes，修正後皆為 0。
- 限制仍包括外部 JS 自行混入兩套不同 Term 子類別的壓測，該組有 14 個 causes，第二套缺少已核實的 Ty 方法。這未列入支援範圍。目前上游的 Interner 只有一個對應實作，已測過同一實作混用不同輸入。

### 關聯建構器的來源核對

- 在使用 `into_iter().map(...)` 的建構器前，核對實際收集方法的項目、結果關聯型別、適用的泛型實作與下一個建構器的引數。沒有對應建構器的輸入不再產生額外的 `Into.into` 和 `IntoIterator` 匯出。
- 以簽章變動、關聯結果不一致和省略建構器等正反例重測。原有兩架構的建構器和呼叫端產物不變。

### 泛型輸入的唯讀索引與同名模組

- `pair[key]` 對使用者自訂容器會查核標準庫 `Index` 宣告、實際接收者、泛型實作、鍵值、`Output` 及借用簽章，再呼叫原接收者的 `index(key)`。衝突的方法、特化實作、移出未複製的值或需要 `IndexMut` 的寫入仍會拒絕。取回具名物件時保留參照並檢查型別，同一容器交錯讀取數字與物件的測試從 2 causes 降為 0。
- `use crate::model as data` 可以同時保留 `data.Mode.Fast` 和 `data.scale(5)`。即使父模組另有同名函式，路徑前綴也按 Rust 模組命名空間解析。逐項核對成員、判別值、函式和可見性。如需投影非完整模組的函式，會翻譯真正的函式本體和相依函式。不同來源不能合併為同一個執行期命名空間。
- 兩架構的泛型容器、別名、函式、重匯出與變造來源案例通過，索引相關 24 測 487 個斷言，提供端相關 9 測 205 個斷言。`borrowck` 的 `path_utils.rs` 仍缺帶約束的泛型提供端和實際衝突判斷函式，未列為完成。

### 接收者借用與 tuple 轉送的回歸

- 舊測試將父模組的私有方法及方法呼叫後的 `panic!()` 一併列為錯誤。用原版 rustc 確認子模組能呼叫該方法，輸出 `6 9 範圍📍` 後才 panic。現在實際執行一般翻譯路徑，核對迭代器的消耗順序、文字與 panic。JIT 和 Native 均通過。
- `&self` 不能直接轉送為借自同一個接收者的 `&mut Self`。輸入方法的簽章檢查新增此限制，保留顯式不同生命週期的回傳值。這是保守的借用檢查，尚未實作完整的生命週期推導。
- 舊快照的 787 個測試檔中有 7 檔失敗，包含上述測試與六組屬性查詢入口。修正後針對這 7 檔和相關的 5 檔複驗，40 測、957 個斷言通過。5,574 檔 strict 與核心 AOT 0 causes 通過。尚未在最後一版重跑全部 787 檔。
