# Hibi 架構決策紀錄（ADR）

> **文件狀態**：凍結（`v1.0.0-frozen`）  
> **負責人**：System Architect（`sys-architect`）  
> **最後更新**：2026-12-04  
> **上游基準**：[`PRD.md`](./PRD.md)、[`docs/SDD_UI.md`](./docs/SDD_UI.md)、[`docs/SDD_SYSTEM.md`](./docs/SDD_SYSTEM.md)、[`docs/SDD_SECURITY.md`](./docs/SDD_SECURITY.md)  
> **關聯凍結契約**：[`contracts/`](./contracts/README.md)

本文件記錄 Hibi（日々商務助手）在 `DESIGNING` 階段之關鍵架構決策、技術折衷與跨規格文件補漏定案。後續 `Backend Coder`、`Frontend Coder`、`QA` 與 `Reviewer` 均須嚴格遵循本文件與 `contracts/`。

---

## ADR-001：低成本全端模組單體技術選型（Lean Modular Monolith）

- **狀態**：已核准（Accepted）
- **日期**：2026-12-04
- **背景與驅動力**：
  專案擁有者目前背負 NT$1,000,000 負債，初期無開發資本或固定雲端預算，要求 0–50 戶階段月固定成本維持於 **NT$0–NT$600**，且穩態平台毛利率須 **> 85%**，同時需在 30 天內完成 P0 MVP 上線收款，並確保公開開團下單頁在 LINE / IG 內建瀏覽器 FCP ≤ 1.5s。
- **決策**：
  採用 **TypeScript 全端一體化模組單體（Modular Monolith）**：
  1. **前端與 BFF / API**：**Next.js 15 (App Router, React 19, TypeScript, Tailwind CSS)**，部署於 **Vercel Hobby (Free)**（商業擴張期升級 Pro $20/mo）。所有後端邏輯嚴格封裝於獨立領域模組 `src/modules/<domain>/`，與 Next.js Route Handler 解耦，保留未來無痛抽離至 Hono/Fastify (Fly.io/Railway) 之彈性。
  2. **主資料庫與 ORM**：**PostgreSQL 16（Supabase Managed Free Tier → Pro $25/mo）** 搭配 **Prisma ORM**（100% 參數化查詢防 SQLi）與 **Zod**（嚴格白名單輸入/輸出驗證）。
  3. **分散式限流與 FinOps 計數**：**Upstash Redis (Serverless Free Tier)**，支撐暴力破解鎖定、IP/租戶限流、AI 併發互斥鎖（`ai_inflight`）與每日 LLM 成本原子累加。
  4. **交易型 Email**：**Resend (Free Tier 3,000 封/月)**。
  5. **LLM 與金流抽象層**：分別以 `ILlmProvider`（主力 Gemini 2.5 Flash-Lite / 2.0 Flash，備援 GPT-4o-mini）與 `IPaymentProvider`（MVP 主力 Stripe，預留綠界 ECPay / 藍新 NewebPay Adapter 及早鳥人工轉帳開通）隔離外部供應商耦合。
- **取捨與後果**：
  - **正面**：初期零固定主機費；前後端共享 TypeScript 契約（`contracts/types/api.ts`）消除介面飄移；公開下單頁享有 Edge ISR 極速載入。
  - **風險緩解**：Vercel Serverless 連線數限制透過 Supabase Supavisor Transaction Pooler 緩解；LLM 單次逾時嚴格鎖定 25 秒以符合 Serverless Function 執行時限。

---

## ADR-002：零二清合規架構與網銀明細純記憶體解析零落地設計

- **狀態**：已核准（Accepted）
- **日期**：2026-12-04
- **背景與驅動力**：
  台灣《第三方支付服務業防制洗錢及打擊資恐辦法》與金管會規範嚴格管制代收轉付（二清）行為；此外，收集完整銀行帳號或留存賣家網銀明細檔案將帶來極高之金融資安與個資外洩法律風險。
- **決策**：
  1. **零二清產品邊界**：Hibi 僅收取自身 SaaS 訂閱費與加值點數費，**絕對不經手、託管或結算買家支付給賣家之商品貨款**。公開下單頁（P03）與查詢頁（P04）強制呈現不可關閉之合規聲明。
  2. **三層強制末五碼約束**：買家匯款回報僅允許收集 5 位半形數字 `accountLast5`：
     - 前端 UI：`maxLength={5}` + `inputMode="numeric"` + 紅框安全警語。
     - 後端驗證：Zod `z.string().regex(/^\d{5}$/)`。
     - 資料庫 DDL：`payment_reports.account_last5 CHAR(5) NOT NULL CHECK (account_last5 ~ '^[0-9]{5}$')`。
  3. **網銀明細純記憶體解析零落地（Zero Disk Persistence）**：
     - `POST /api/v1/campaigns/:id/reconcile/match` 接收之網銀純文字（≤ 20,000 字）或 CSV（≤ 2MB），僅於單次 HTTP 請求的 Node.js 記憶體內串流解析，比對「末五碼＋金額」並回傳三態分類（`MATCHED` / `DISCREPANCY` / `PENDING_PAYMENT`）後立即釋放。
     - 嚴禁寫入 PostgreSQL、Redis、`/tmp` 磁碟、物件儲存或 Pino 日誌。
- **取捨與後果**：
  - **正面**：徹底消除非法二清風險與網銀個資外洩風險；無須保存龐大歷史網銀檔，節省資料庫儲存空間。
  - **取捨**：賣家重新進入對帳頁若需再次自動比對，須重新貼上/匯入網銀明細（已核銷之 `PAID` 狀態與異常備註均已持久化於 `orders` 表，不受影響）。

---

## ADR-003：買家 PII 欄位級加密、高熵 `orderToken` 與 180 天匿名化策略

- **狀態**：已核准（Accepted）
- **日期**：2026-12-04
- **背景與驅動力**：
  買家於免登入公開頁下單並憑連結查詢訂單，面臨兩大資安威脅：(1) 公開 URL 遭遞增 ID 枚舉竊取他人個資；(2) 資料庫快照或日誌外洩導致違反台灣《個人資料保護法》。
- **決策**：
  1. **高熵 `orderToken`（144-bit CSPRNG + SHA-256 雜湊索引）**：
     - 建單時以 `crypto.randomBytes(18).toString('base64url')` 生成 24 字元高熵 Token，僅於建單回應回傳買家一次（並供賣家複製催款連結使用）。
     - 資料庫 `orders` 表僅儲存 `order_token_hash = SHA-256(orderToken)`（`CHAR(64) UNIQUE`），無效或不存在一律回傳統一 `404 ORDER_NOT_FOUND`。
     - 公開查詢頁強制回傳 `Referrer-Policy: no-referrer` 與 `Cache-Control: no-store, private`。
  2. **買家 PII AES-256-GCM 欄位級加密與動態遮罩**：
     - `orders.buyer_name_enc`、`buyer_phone_enc`、`delivery_info_enc` 採用 AES-256-GCM 加密，每筆獨立 96-bit IV + 128-bit Auth Tag，AAD 綁定 `tenant_id:order_id`，密文前綴含金鑰版本（`v1:iv:tag:cipher`）以支援 180 天金鑰輪替。
     - 公開查詢頁僅回傳遮罩值（如 `0912-***-678`、`王*明`），嚴禁回傳完整解密個資。
  3. **手動與 180 天自動匿名化**：
     - 賣家擁有者（`MERCHANT_OWNER`）可於 P10 手動對 `CLOSED` 活動執行匿名化（須二次確認 `confirmKeyword: "CONFIRM"`）。
     - 每日 UTC 18:00 Cron 自動匿名化結案逾 180 天之活動：將買家 PII 欄位覆寫為 `NULL`、`buyer_nickname` 覆寫為 `"已匿名買家"`、寫入 `pii_anonymized_at` 與審計日誌，保留去識別化金額與品項報表供報稅。
- **取捨與後果**：
  - **正面**：即使資料庫外洩亦無法反推公開查詢連結或讀取買家手機與地址；完整滿足個資法最小化與刪除權。
  - **取捨**：因加密欄位不可直接 `LIKE` 搜尋，賣家後台搜尋訂單以 `order_number`、`buyer_nickname`、`buyer_phone_masked` 與 `payment_reports.account_last5` 為主。

---

## ADR-004：三層 FinOps AI 成本熔斷與逾時零扣點原子帳本設計

- **狀態**：已核准（Accepted）
- **日期**：2026-12-04
- **背景與驅動力**：
  AI API 為按量計費之變動成本，若遭惡意刷量、免洗帳號薅羊毛或併發競態繞過餘額，將直接擊穿主人財務底線；反之，若 LLM 逾時或失敗仍扣除用戶點數，將引發嚴重客訴。
- **決策**：
  1. **L1 / L2 / L3 三層熔斷架構**：
     - **L1 Request 層**：文案/客服輸入 ≤ 1,500 字（`maxOutputTokens ≤ 1,200`）、LINE `+1` 解析輸入 ≤ 4,000 字（`maxOutputTokens ≤ 2,048`）、單次逾時 25,000ms、XML Nonce 隔離防 Prompt Injection、Zod 輸出驗證。
     - **L2 User 層**：Free 帳號須完成 Email 驗證、一次性 10 次額度、分級速率限制、Redis 併發鎖 `ai_inflight:{tenantId}`（Free/Starter 同時 1 筆，Pro 最多 2 筆，違反回 `429 AI_CONCURRENT_LIMIT`）及 `SYS_ADMIN` 單戶暫時限流。
     - **L3 Global 層**：`finops_config` 全域單例控制 `NORMAL` / `PAUSE_FREE` / `GLOBAL_PAUSE`，Redis 原子累加每日 USD 成本，達 US$5 自動切 `PAUSE_FREE`（回 `503 FINOPS_FREE_PAUSED`）、達 US$15 自動切 `GLOBAL_PAUSE`（回 `503 FINOPS_GLOBAL_PAUSED`）；非 AI 核心功能（開團下單、查詢、手動對帳）100% 維持可用。
  2. **逾時零扣點與不可變原子帳本**：
     - 流程固定為：**取得 `ai_inflight` 鎖 → 唯讀預檢餘額 → 呼叫 LLM → Zod 驗證通過 → PostgreSQL 交易內 `SELECT ... FOR UPDATE quota_balances`（優先扣 `plan_ai_remaining`，再扣 `addon_ai_remaining`）→ `INSERT quota_ledger`（Append-Only）→ 釋放鎖**。
     - 若 LLM 逾時（504）、5xx 或 Zod 驗證失敗，直接寫入失敗紀錄並釋放鎖，**絕不扣點**，回傳 `504 AI_TIMEOUT_NO_CHARGE`。
- **取捨與後果**：
  - **正面**：兼顧財務零墊付安全與優良用戶體驗；點數異動全程可稽核對帳。

---

## ADR-005：規格補漏與介面契約統一決策（`v1.0.0-frozen` 定案）

- **狀態**：已核准（Accepted）
- **日期**：2026-12-04
- **背景與驅動力**：
  於 `SPEC_DRAFTING` 階段跨文件驗證（佈告欄 #11）時，辨識出兩項須於 `DESIGNING` 契約凍結前統一之細節，另需將 `docs/SDD_SECURITY.md` 新增之安全錯誤碼與操作欄位完整納入凍結契約。
- **決策與定案內容**：
  1. **統一買家匯款回報金額欄位命名為 `reportedAmountTwd`**：
     - **原因**：全系統所有新台幣金額欄位皆明確帶有 `Twd` 後綴（`priceTwd`、`shippingFeeTwd`、`subtotalTwd`、`totalAmountTwd`、`amountTwd`、`feeTwd`、`diffTwd`），避免未來多語系/多幣別擴充（P2）產生幣別歧義。
     - **定案**：`POST /api/v1/public/orders/:orderToken/payment-report` Request DTO 與 `PaymentReportDto` Response 統一採用 `reportedAmountTwd: number`（正整數新台幣元），取代 `SDD_UI.md P04` 草案簡寫之 `reportedAmount`。`Frontend Coder` 實作 P04 表單送出時須對齊 `contracts/types/api.ts`。
  2. **統一 `SYS_ADMIN` 高風險操作之二次確認欄位（`confirmKeyword` + `reason`）**：
     - **原因**：對齊 `docs/SDD_SECURITY.md §2.4`，避免管理員誤觸對正常付費租戶實施限流或切換全站熔斷。
     - **定案**：以下兩支 `SYS_ADMIN` 寫入端點**一律強制**要求 Request Body 包含 `confirmKeyword: "CONFIRM"`（大小寫精確比對）與 `reason`（5–200 字元），驗證失敗一律回傳 `400 CONFIRM_KEYWORD_INVALID`，且更新與 `CRITICAL` 審計日誌寫入須在同一 ACID 交易內完成：
       - `PATCH /api/v1/admin/finops/config`
       - `POST /api/v1/admin/finops/tenants/:tenantId/throttle`
  3. **補齊安全錯誤碼與開團訂單取消歸還庫存支援**：
     - 將 `429 AI_CONCURRENT_LIMIT`（防併發競態繞過 AI 額度）正式納入全域錯誤碼枚舉 `ApiErrorCode`。
     - 於 `contracts/types/api.ts` 與 `contracts/openapi.yaml` 明確標註公開查詢端點須附帶 `Referrer-Policy: no-referrer` 與 `Cache-Control: no-store, private` 回應標頭。
     - 於 Group C 開團訂單查詢與 Group F 對帳流程支援賣家核銷狀態與 `CANCELLED` 狀態（解除惡意鎖庫存時於交易內原子歸還 `campaign_items.stock_used`）。
- **影響範圍**：
  - `contracts/schema.sql`、`contracts/openapi.yaml`、`contracts/types/api.ts` 全數依上述定案凍結為 `v1.0.0-frozen`，作為後續所有 `Coder`、`QA` 與 `Reviewer` 任務之唯一契約基準。
