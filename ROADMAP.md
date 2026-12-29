# rc2ts 開發路線圖

[使用方式](README.md) · [開發指南](DEVELOPMENT.md) · [翻譯問題紀錄](TRANSPILE.md)

最終目標是讓 TypeScript 版 rustc 直接編譯官方 Rust 編譯器，再讓產生的原生 rustc 重新編譯自己。從上游原始碼開始的這條路徑，最終應能在沒有預裝官方 rustc 的環境完成。

```text
上游 compiler/ → 純 Bun 翻譯器 → output/ + 手寫相容層
                                      ↓ Bun Native AOT
                                 TS 版 rustc（Stage 0）
                                      ↓ 編譯上游 Rust 原始碼
                                 原生 rustc（Stage 1）
                                      ↓ 重新編譯與驗證
                                 Stage 2 → Stage 3
```

## 里程碑

| 階段 | 可驗收的成果 | 狀態 |
|---|---|---|
| [0](#phase-0) | Hello World 經 LLVM IR 產生可執行檔 | ✅ 已完成最小路徑 |
| [1](#phase-1) | 上游入口和 driver 接管編譯流程 | ✅ 已完成最小路徑 |
| [2](#phase-2) | 區域變數、基本運算與數值輸出 | ✅ 已完成最小路徑 |
| [3](#phase-3) | 多函式、控制流程與遞迴 | ✅ 已完成最小路徑 |
| [4](#phase-4) | 資料結構、參照與記憶體 | ✅ 已完成最小路徑 |
| [5](#phase-5) | 型別推導、泛型、trait 與單態化 | ✅ 已完成最小路徑 |
| [6](#phase-6) | 跨檔案與跨 crate 編譯 | ⌛️ 下一階段 |
| [7](#phase-7) | 巨集、程序巨集與編譯期求值 | ⬜ 規劃中 |
| [8](#phase-8) | 建立 Rust 標準庫與 sysroot | ⬜ 規劃中 |
| [9](#phase-9) | LLVM 後端、ABI 與多目標連結 | ⬜ 規劃中 |
| [10](#phase-10) | Query 系統、語意檢查與診斷 | ⬜ 規劃中 |
| [11](#phase-11) | 建置 rustc 的相依套件 | ⬜ 規劃中 |
| [12](#phase-12) | 完成自舉與重現性驗證 | ⬜ 規劃中 |

階段依驗收成果排列。各階段可先實作後續項目的必要子集，例如 Phase 1 就需要 Query 基礎，Phase 4 需要正確的資料布局，標準庫與程序巨集也要交替擴充。翻譯器已能解析的語法，不代表 TS 版 rustc 已能把同一語法編譯成機器碼。

## 實作策略

先確認程式碼負責哪一種行為。同一個 crate 可以同時包含編譯器演算法、資料結構與系統介面，應按職責分開處理。

| 策略 | 適用範圍 | 實作方式 |
|---|---|---|
| A · 忠實翻譯 | 改變 Rust 程式如何被解析、判型、檢查或產生程式碼的規則 | 從上游 Rust 產生對稱的 `output/` 模組。盡量保留名稱、呼叫位置、型別與控制流程 |
| B · API 相容層 | 翻譯後的呼叫端需要 Rust API 的行為 | 在 `src/` 保留呼叫契約，以 Bun 或 JS 原生能力實作，補齊語意差異 |
| C · Bun 原生實作 | 主機 I/O、工具調度、快取、建置與 CLI 擴充 | 直接使用 Bun 內建 API，按正確性、可攜性和實測效能選擇 |
| D · 直接編譯 Rust | 目標程式要連結的標準庫、第三方 crate，以及自舉時的 rustc 原始碼 | 讓 TS 版 rustc 讀取原始 `.rs`，產生目標平台所需的 metadata、函式庫或執行檔 |

### 哪些邏輯要忠實翻譯

- **前端**保留 `rustc_lexer`、`rustc_parse`、`rustc_ast`、`rustc_expand`、`rustc_resolve` 的分詞、語法、巨集衛生、名稱解析和可見性規則。
- **中間表示與型別**保留 AST lowering、HIR、THIR、MIR、型別推導、trait 選擇、借用檢查、常數求值與單態化。Query 的依賴、失效和循環處理也屬於這一類。
- **後端**保留 `rustc_abi`、`rustc_target`、`rustc_codegen_ssa` 和 `rustc_codegen_llvm` 對布局、呼叫慣例、指令與控制流程的決策。寫出 IR、呼叫 LLVM 或啟動連結器可以抽到主機介面。
- **Driver** 保留上游對參數、編譯階段、診斷與退出碼的決策。頂層 `rustc.ts` 處理專案特有的 `--emit=ts`、`--build-aot`、`--readme` 等選項。

### 何時優先使用 Bun

下列是實作候選。先用最小相容層保留可觀察行為，再比較代表性輸入、記憶體用量及 AOT 報告。原生 API 的效能要用實測確認。

| 主機端用途 | 優先考慮的 API | 需要驗證的差異 |
|---|---|---|
| `Vec`、slice、bitset、arena 與 interner | `Array`、`TypedArray`、`subarray()`、`Map`、數字 ID | 越界、別名、穩定 ID、共享與複製 |
| `HashMap`、`HashSet`、`SmallVec` | `Map`、`Set`、小型陣列 | Rust 的 `Eq`、`Hash`、鍵值語意與可重現順序。物件身分不等於結構相等 |
| `String`、`&str`、`char` | `Uint8Array`、`TextEncoder`、`TextDecoder`、JS 字串 | UTF-8 位元組位置、純量值、切片邊界、無效輸入、NUL、中文與 emoji。JS 字串索引採 UTF-16 |
| `Box`、`Rc`、`Arc`、迭代器 | 物件參照、GC、迴圈、JS iterator | 保留可見的釋放時機、共享與所有權語意。檔案等資源要明確關閉 |
| `Option`、`Result` | 有標籤的聯合型別，必要時特化 | 保留巢狀狀態、錯誤資訊及提前回傳，確認無歧義才用 `undefined` |
| 檔案、路徑與環境 | `Bun.file`、`Bun.write`、`Bun.Glob`、`Bun.env`、`node:fs`、`node:path` | 同步 API 不能悄悄改成 Promise。核對權限、錯誤碼、平台路徑和位元組內容 |
| 執行緒、計時與網路 | `Worker`、`SharedArrayBuffer`、`Atomics`、`Bun.nanoseconds()`、`fetch`、`Bun.connect` | 先跑單執行緒，再核對跨 Worker 的資料傳遞、原子順序與決定性 |
| 建置與快取 | `Bun.TOML.parse`、`JSON.parse`、`Bun.CryptoHasher`、`Bun.spawn` | 保留鎖定版本、完整性、feature 和 host/target 規則。隔離外部建置程序 |
| LLVM 與連結 | TypeScript IR 文字介面、`Bun.spawn`，必要時評估原生繫結 | 比對 ABI、符號、診斷和回傳碼，驗證單檔 AOT 與多架構可用性 |

### 標準庫有兩種用途

**標準庫 API 本身可用 Bun 或 JS 原生實作（B、C），翻譯成 TS 的 Rust 呼叫端仍須達到 60% 相似度（A）及 AOT 0 causes。** 這項規則同時適用於 rustc 與使用者程式的 `--emit=ts` 產物。若原生實作內嵌在同一檔案，只排除該實作，保留呼叫運算式、參數、預設值和周邊控制流程，依原定整檔或片段範圍比對。例如 `std::env::args()` 可由 `Bun.argv` 提供資料，呼叫端的 `.nth(...).and_then(...).unwrap_or(...)` 仍計入相似度。

1. **編譯器自己執行時使用的 API（B、C）**。例如翻譯後的名稱解析器需要一張表，可由 [相容層](src/compat.ts) 用 `Map` 實作。名稱衝突時該選哪個宣告仍依上游演算法（A）。
2. **被編譯的 Rust 程式使用的標準庫（D）**。例如使用者寫的 `Vec<u8>` 需要目標平台的 Rust 布局、配置器與 Drop 語意。由 TS 版 rustc 編譯 `library/core`、`alloc`、`std`，讓產物可脫離 Bun 執行。無需為此先把整個 `library/` 轉成 TS。

初期可從外部路徑提供 `library/` 與相依套件。已經使用的標準庫巨集原文與型別投影只提供編譯器所需資料，完整 sysroot 仍待建立。

以 [minigrep](README.md#rust-book-的-minigrep) 為例，TS 產物使用 Bun 檔案 API。LLVM 產物在目標機器上用 libc 讀檔，搭配暫時的 UTF-8、字串切片、向量及結果型別支援，執行時無須 Bun。這個案例驗證了同套件公開函式的解析和兩條輸出路徑。完整的跨 crate 型別、Rust ABI、配置器與 Drop 仍按後續階段驗收。

## 品質門檻

### TS 翻譯必須保留原始結構

`--emit=ts` 做原始碼對原始碼的翻譯。適用範圍包括 rustc 本身、使用者程式與所有 `examples/**/*.rs`。TS 和 LLVM 可以共用詞法解析、語法樹、名稱解析及型別資訊。TS 必須從保留原始宣告與運算式的表示產生，不得取用編譯器降階後的程式來輸出 TS。

- **只改 TS 無法表達的語法。** 保留型別、變體、函式、泛型、方法、呼叫位置、資料關係和控制流程。例如 `Tree::Branch(&left, &middle)` 可對應 `Tree.Branch(left, middle)`，`root.sum()` 應保留為方法呼叫。參照有可觀察的修改行為時須保留共用關係。
- **保留原始匯入的寫法。** Rust 的具名 `use` 優先對應 TS 具名 `import`，保留來源順序與別名。原本透過模組限定的使用才對應命名空間。型別投影若完整承接一組具名匯入，要先依原始作用域核對所有綁定，並將來源 `use` 和產物 `import` 一併納入同一片段計分。不得順帶納入無關的宣告。
- **禁止為了 TS 輸出而降階。** 不可將結構拆成純量、展開方法或迴圈、預算使用者運算結果、把泛型單態化、把閉包改成環境參數，或將動態分派改成直接呼叫。這些轉換可用於目標機器碼編譯。翻譯 rustc 自己的降階演算法時，須忠實保留實作該演算法的 Rust 程式碼。
- **每份範例獨立驗收整檔。** 比對原始 Rust 與實際輸出的完整 TS，排除註解、空白、Rust 屬性與可精確辨識的原生標準庫實作。其餘型別、輔助函式、方法、呼叫端及入口全部計分。每檔須 ≥ 60% 且產物須 AOT 0 causes。禁止以平均分、只測 `main`、事後改列片段或移入相容層補分。
- **結構、分數及執行結果各自驗收。** 任一項未過即阻擋發佈。找不到合格寫法時記錄差異、列出候選方案，停下該項等待選擇，不得退回降階輸出充數。

### 低分時逐案人工審核

預設一律使用原始相似度。先嘗試語意正確、貼近原文的通用寫法。若仍低於 60%，列出 Rust 與 TS 對照、原始分、字典對照分、行為差異和 AOT 結果，停下該項等專案維護者人工審核。其他檔案可用 `--keep-going` 繼續。

只有明確核准的翻譯單位可採用對照分，對照分也須達到 60%。核准綁定相對路徑、來源、翻譯產物和對照規則，任一變更即須重審。保留原始分，分開統計原始達標與人工核准的數量。不得自動套用到其他相同語法。既有結構、語意、嚴格型別、AOT 0 causes 及發佈驗收要求照舊。詳見[審核與重審流程](DEVELOPMENT.md#相似度的人工審核與重審)。

### 發佈前的四象限驗收

所有公開宣稱支援的 Rust 功能都要對稱驗收。從待發佈的 npm tarball 安裝 CLI，以同一份 `.rs` 和相同輸入測試以下四個組合。

| 編譯器 | `--emit=ts` | `--emit=llvm-ir` |
|---|---|---|
| JIT | 用 Bun 執行產出的 TS | 驗證 IR，連結並執行 |
| Native AOT | 用 Bun 執行產出的 TS | 驗證 IR，連結並執行 |

1. 在 [bunproot 隔離環境](DEVELOPMENT.md#在-android-容器驗證)建置獨立 AOT 編譯器。將它移到沒有專案與套件的第二個容器，遮蔽 Bun 和 Node，再產生 TS 與 IR。執行 TS 時另提供 Bun，連結 IR 時另提供 Clang。
2. 每格都要實際產生並執行產物。比對預期的 stdout、stderr、結束碼和 UTF-8 位元組。相同設定下再逐位元組比對 JIT 和 AOT 的同類產物。固定涵蓋 Hello World、算術、遞迴 Fibonacci、迴圈 GCD、借用樹、切片、區域指標、釋放順序、中文和 emoji，新增功能同步補測資。
3. 新功能任一格未通過或未驗證，只能列為部分支援。已宣稱支援的項目任一格失敗就阻擋發佈。產出的 TS 另做 Native AOT 檢查，不能取代獨立編譯器的測試。

### 翻譯品質

| 驗證對象 | 原始碼相似度 | Bun Native AOT | 主要驗收 |
|---|---|---|---|
| A · 忠實翻譯整檔（含每份範例） | 每檔 ≥ 60% | 每個翻譯產物要求 0 causes | 上游行為、型別及差異測試 |
| A · 忠實翻譯片段 | 對應片段 ≥ 60% | 每個翻譯產物要求 0 causes | 標明範圍，分開記錄整檔覆蓋 |
| B · 手寫相容層 | 不計 | 目標 0 causes | 呼叫契約、邊界條件及熱路徑 |
| C · 主機端基礎設施 | 不計 | 優先最佳化熱路徑 | 功能、效能與跨平台測試 |
| 翻譯器與含翻譯器的完整 CLI | 不計 | 分開記錄，無零 causes 要求 | 可重建、輸出正確、啟動與執行成本 |
| D · 直接編譯的 Rust 來源 | 不適用 | 不適用 | ABI、連結、執行結果與官方測試 |

**相容層可以替換儲存和系統介面，不能用來繞過核心演算法的翻譯門檻。** 同一模組混用 A 和 B 時，翻譯出的呼叫端仍按 A 驗收。若演算法尚未能翻譯，保留未完成標記。整合的 TS rustc 編譯核心仍獨立檢查 0 causes。

各類都要驗證語意。相似度計算、候選比較和停止條件見[開發指南](DEVELOPMENT.md#翻譯遇到阻礙時)。歷次實驗與未解問題見 [TRANSPILE.md](TRANSPILE.md)。

## Phase 0

**最小 Hello World 編譯器 · A、B、C**

- [x] 以純 Bun 翻譯 rustc 模組與片段，建立 import 解析基礎。
- [x] 串接 lexer、parser、輸出巨集、AST、HIR、THIR、MIR 與 LLVM IR 的最小路徑。
- [x] 支援 CLI、Native AOT 與 Android 極簡容器中的獨立 IR 輸出。

**驗收**　[hello.rs](examples/hello.rs) 經 TS rustc 產生 LLVM IR，交給 Clang 後執行，stdout 為 `Hello, world!` 加換行。此階段仍由手寫程式串接模組。

## Phase 1

**讓上游入口和 driver 接管編譯 · A、B、C**

- [x] 從 `compiler/rustc/src/main.rs` 追到 `rustc_driver` 和 `rustc_driver_impl::main`，處理重新匯出、啟動與退出狀態。
- [x] 翻譯 `rustc_session` 的選項與設定、`rustc_interface` 的 callbacks 和階段控制，逐步接替 [driver.ts](src/driver.ts) 與 [rustc.ts 核心](src/rustc.ts)。
- [x] 建立最小 Query provider、快取及循環診斷。保留頂層 CLI 的專案擴充，支援的標準參數逐步交給上游。
- [x] 加入可重跑的成功及失敗案例，記錄實際經過的上游入口，避免手寫捷徑掩蓋未完成部分。

**驗收**　從頂層執行 `rustc hello.rs --emit=llvm-ir` 時會進入翻譯後的上游 driver。比對 IR、錯誤選項、退出碼與原有 Hello World 結果。

**完成範圍**　[入口測試](tests/driver-entry.test.ts) 經翻譯後的 main、driver 和 run_compiler，驗證成功、提前停止、錯誤診斷及編譯間隔離。支援的編譯選項包含 `--edition`、`--crate-name` 和 `--emit`。參數切分、資訊查詢、檔案寫入和 Clang 仍由主機端處理。Query 只在單次編譯內快取，完整語意檢查與增量編譯留到 [Phase 10](#phase-10)。[重跑驗收](DEVELOPMENT.md#驗證上游入口) · [翻譯紀錄](TRANSPILE.md#phase-1--上游入口與-driver-接管-hello-world)

## Phase 2

**區域變數與基本運算 · A**

- [x] 支援 `let`、`let mut`、型別註記、基本推導、賦值、整數、浮點數、布林與比較。
- [x] 建立 MIR locals、LLVM load/store，驗證整數寬度、正負號、溢位及基本格式化。

**驗收**　`let a = 10; let b = 20; println!("{}", a + b);` 放入 main 後印出 30。錯誤的型別組合能得到診斷。

**完成範圍**　[加法範例](examples/arithmetic.rs) 經翻譯後的 driver、HIR 型別檢查、THIR、MIR 和 LLVM 後端，連結後印出 `30`。將 `b` 改成 `false` 會在產生 MIR 前回報 `E0277`。支援 8 到 128 位元整數、64 位元指標寬度、`f32`、`f64`、布林、短路求值與基本格式化。已加入編譯期算術診斷及執行期溢位檢查。格式化和輸出暫由目標端相容層提供，通用 trait 和完整標準庫留到後續階段。`--emit=ts` 的語法範圍獨立計算。[重跑驗收](DEVELOPMENT.md#區域變數與基本運算) · [測試](tests/phase2.test.ts) · [翻譯紀錄](TRANSPILE.md#phase-2--驗收結果)

## Phase 3

**控制流程與函式 · A**

- [x] 翻譯多函式、參數、回傳值、遞迴、`if`、`match`、`while`、`loop`、`break` 與 `continue`。
- [x] 擴充 MIR 基本區塊、分支、函式呼叫及回傳 ABI。

**驗收**　[遞迴 Fibonacci](tests/fixtures/control_flow.rs) 的 `fib(20)` 回傳 6765。以迴圈實作最大公因數，和官方 rustc 的執行結果比對。

**完成範圍**　[控制流程範例](examples/control_flow.rs) 已經由 JIT 和獨立 AOT 入口編譯，兩者產生相同的 TS、MIR 和 LLVM IR。執行結果與官方 rustc 一致，`fib(20) = 6765`、`gcd(1071, 462) = 21`。目前涵蓋同一檔案內的純量函式、無標籤迴圈，以及常值、或模式與萬用模式的 `match` 子集。[重跑驗收](DEVELOPMENT.md#控制流程與函式) · [測試](tests/phase3.test.ts) · [翻譯紀錄](TRANSPILE.md#phase-3--控制流程)

## Phase 4

- [x] TS 保留資料結構、方法、參照與釋放語意，通過範例整檔與結構驗收。

**資料結構與記憶體 · A、B，主機快取用 C**

- [x] 支援 struct、tuple、array、帶資料的 enum、impl、方法和解構模式。
- [x] 處理參照、slice、指標、基本 unsafe、Move、Copy、Drop 及 UTF-8 邊界。
- [x] 由 `rustc_abi`、`rustc_middle`、`rustc_ty_utils` 和後端決定目標布局。主機端節點儲存可採 arena 或數字 ID。

**驗收**　編譯簡單樹狀結構與切片遍歷程式，比對欄位偏移、對齊、解構結果、釋放順序和 Unicode 輸出。

**完成範圍**　[借用樹](examples/tree.rs) 遞迴求和得到 `🌳 42`。64 位元目標的 Header 大小 12、對齊 4、第二欄偏移 4，Tree 大小 24、對齊 8。[切片](examples/slices.rs) 走訪得到 42，從 UTF-8 第 3 到第 7 位元組的半開區間取出 🌱。[指標](examples/pointers.rs) 更新同一個區域變數，[搬移與解構](examples/drops.rs) 驗證析構順序 2、3、1。四象限輸出與官方 rustc 相符。

**邊界**　TS 保留借用樹的建構及遞迴方法，LLVM 透過區域值純量替換、靜態已知變體和常值範圍完成最小路徑。完整聚合型別 MIR、動態分派、配置器、借用檢查、unwind 與完整 ABI 仍待實作。主機 Map、陣列與 UTF-8 API 不計入上游演算法的翻譯相似度。[重跑驗收與分工](DEVELOPMENT.md#資料結構與記憶體) · [測試](tests/phase4.test.ts) · [翻譯紀錄](TRANSPILE.md#phase-4--借用樹enum-與解構)

## Phase 5

- [x] TS 保留泛型、迭代器、閉包與動態方法呼叫，通過範例整檔與結構驗收。

**型別系統與泛型 · A**

- [x] 翻譯 `rustc_infer`、`rustc_hir_analysis`、`rustc_hir_typeck` 和 `rustc_type_ir` 所需邏輯。
- [x] 處理 trait bounds、關聯型別、泛型 impl、const generics、closure、動態分派和 vtable。
- [x] 串接 `rustc_trait_selection`、`rustc_next_trait_solver` 與 `rustc_monomorphize`。

**驗收**　自行定義的 `Option<T>`、`Result<T, E>`、容器與 Iterator 可實例化，缺少 trait 實作時正確報錯。

**完成範圍**　[泛型容器](examples/generics.rs) 在 TS 保留一個 `id<T>`，LLVM 產生兩個具體型別的實例，輸出 🦀 42 2。[Iterator](examples/iterator.rs) 使用 `Self::Item` 走訪 1 到 6。[closure](examples/closures.rs) 比較快照與借用。[動態分派](examples/dispatch.rs) 共用一個函式，TS 保留 `input.score()`，LLVM 透過兩個 vtable 表列取得 42 與 10。缺少 trait 實作時兩條路徑都回報 `E0277`。

**邊界**　A 類翻譯以 11 個局部片段驗收。TS 直接翻譯和 LLVM 編譯仍限於單檔子集，純量替換僅用於 LLVM，尚未翻譯完整泛型 HIR、借用檢查、trait solver、任意泛型 ABI 或跨 crate 單態化。B 類的型別與配置介面、C 類的 Map、Set 和陣列儲存均不計上游翻譯率。[重跑與分工](DEVELOPMENT.md#泛型與單態化) · [端到端測試](tests/phase5.test.ts) · [翻譯紀錄](TRANSPILE.md#phase-5--泛型與實例收集)

## Phase 6

**多檔案與 crate · A、B**

- [ ] 讓編譯路徑使用 `rustc_resolve`、`rustc_expand`、`rustc_span` 的模組、可見性、glob、重新匯出和 extern 規則。
- [ ] 以 `rustc_metadata` 建立及讀取 `.rmeta`、`.rlib`，支援 `--extern` 與 `-L`。檔案存取交給 Bun。

**驗收**　分別編譯多檔案 library crate 和依賴它的 binary crate，移走 library 原始碼後仍能讀取 metadata 並連結。

## Phase 7

**巨集與編譯期求值 · A、B**

- [ ] 擴充 `macro_rules!`、hygiene、內建巨集、derive、attribute 與程序巨集，涵蓋 `rustc_builtin_macros`、`rustc_macros` 和 `rustc_proc_macro`。
- [ ] 支援 `include!`、`env!`、`cfg!`、`const fn` 及 `rustc_const_eval` 的解譯與診斷。由主機介面提供檔案與環境。

**驗收**　編譯由巨集產生函式、由常數決定陣列大小的 crate，再使用主機端程序巨集驗證展開內容和錯誤位置。

## Phase 8

**建立目標標準庫 · B、D**

- [ ] 8A　從官方 `library/core` 開始，補齊 compiler builtins 和 `#![no_std]` 必要能力。
- [ ] 8B　編譯 `alloc`，驗證配置器、`Box`、`Vec`、`String` 和資源釋放。
- [ ] 8C　編譯 `std`、`proc_macro` 與所需的 panic runtime，區分 host 和 target 的 sysroot。

**驗收**　指定新建的 sysroot 後，能編譯並執行使用檔案、集合及執行緒的程式。目標執行檔無需安裝 Bun。

## Phase 9

**完整 LLVM 後端 · A、B、C**

- [ ] 完成目標 data layout、enum niche、Rust ABI、符號修飾、intrinsics、SIMD 與 atomic。
- [ ] 串接 panic、unwind、除錯資訊、LLVM 最佳化與連結器。保留必要的 `rustc_llvm` 原生介面。
- [ ] 覆蓋 Linux、Android 及 ARM64、x64 的受支援組合，分開驗證主機與目標。

**驗收**　同一組程式對照官方 rustc 的布局、ABI、執行結果與效能。檢查 IR 語意，另列版本、符號和 metadata 差異。

## Phase 10

**Query 系統與完整檢查 · A、B**

- [ ] 補齊 `rustc_query_impl`、依賴圖、失效規則和 `rustc_incremental`。快取儲存可用 Bun，判斷何時重算依上游規則。
- [ ] 完成借用、生命週期、region、模式完備性、隱私、MIR 驗證、lint、span、診斷與錯誤恢復。

**驗收**　持續執行上游成功與失敗測試，追蹤錯誤碼和位置。修改單一來源後，增量及乾淨建置的結果一致。

## Phase 11

**建置 rustc 的相依套件 · C、D**

- [ ] 用 Bun 讀取 Cargo.toml、Cargo.lock，處理依賴版本、feature、建置順序、快取與平行排程。
- [ ] 編譯主機端 build script 和程序巨集，分開處理目標函式庫、原生相依及 LLVM C++ wrapper。
- [ ] 依鎖檔逐步驗證 `rustc-hash`、`smallvec`、`indexmap`、`object`、`tracing`、`serde`、`syn`、`quote` 和 `proc-macro2` 等依賴。

**驗收**　從固定版本的來源重建 rustc 需要的相依圖，記錄各產物的工具、版本、授權和目標，無需透過 Cargo 執行翻譯。

## Phase 12

**自舉與重現性 · A、B、C、D**

- [ ] Stage 0　用純 Bun 重新產生翻譯結果，以 Native AOT 建置獨立 TS rustc。先前階段可以借用官方工具做差異測試，最終自舉不得暗中回退至官方 rustc。
- [ ] Stage 1　由 Stage 0 編譯上游 `compiler/`、所需標準庫與第三方 Rust 來源，配合 LLVM 與原生工具產生第一份原生 rustc。
- [ ] Stage 2　由 Stage 1 使用相同來源、設定和目標重建編譯器及其配套函式庫。
- [ ] Stage 3　由 Stage 2 再建一次，比對 Stage 2 與 Stage 3。逐項解釋路徑、時間戳與其他非決定性差異。

**驗收**　在沒有預裝官方 rustc 的乾淨環境重現完整流程。Stage 2 與 Stage 3 通過相同測試集，任何未解釋的程式碼或行為差異均需追查。

## 持續驗證

- 優先修正通用翻譯規則，避免逐檔特判。上游更新後重建 `output/` 並核對完整模組、片段、相依資訊和錯誤碼文件。
- 維持純 Bun 的 Rust → TypeScript 翻譯路徑。Clang、LLVM 和目標函式庫用於機器碼、連結或驗證階段。
- 把 UTF-8、emoji、錯誤處理和跨平台行為納入回歸測試。分開記錄原生 ARM64、x64、模擬環境與尚未驗證的平台。
- 用相同輸入比較 Bun 預設執行、Native AOT 和原版 rustc。分開報告啟動、編譯、連結與執行時間，標明功能差距。
- 每個小階段完成後更新勾選項、驗收證據和授權清單，將阻礙及候選方案寫入 [TRANSPILE.md](TRANSPILE.md)。
