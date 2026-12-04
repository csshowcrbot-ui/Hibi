# Hibi 系統架構與後端技術規格書（SDD_SYSTEM）

> **文件狀態**：定稿草案（Spec Drafting 階段產出，待人類開發者於 `AWAITING_SPEC_APPROVAL` 簽核）  
> **負責人**：System Architect（`sys-architect`）  
> **最後更新**：2026-12-04  
> **上游基準**：[`PRD.md`](../PRD.md)、[`docs/SDD_UI.md`](./SDD_UI.md)、[`AGENTS.md`](../AGENTS.md)、[`docs/SDD_SECURITY.md`](./SDD_SECURITY.md)  
> **下游遵循對象**：`Architect`（凍結 `contracts/` 與 `ADR.md`）、`Backend Coder`、`QA`、`Reviewer`

---

## 1. 文件定位與核心架構設計原則

本文件為 **Hibi（日々商務助手）** P0 MVP 階段之唯一系統架構、資料模型與 API 規格事實來源（Single Source of Truth）。所有技術選型與模組設計均嚴格圍繞四大剛性約束：

1. **極低啟動成本（Near-Zero Capex & 毛利率 > 85%）**：0–50 戶階段全面採用高免費額度之 Serverless / Managed Free Tier 服務，月固定成本壓縮於 **NT$0–NT$600** 內；成長至 300 戶時透過平滑升級（非重寫架構）維持平台整體毛利率 ≥ 88%。
2. **零墊付 FinOps 硬性防線**：AI 推論全面採用高性價比輕量模型＋強制三層成本熔斷（Request / User / Global Kill-Switch），確保系統絕不會因異常流量或惡意刷量產生超額帳單，且 AI 請求失敗／逾時**嚴格零扣點**。
3. **100% 合法合規與零二清邊界**：系統絕不經手買家支付給賣家之商品貨款；匯款核銷嚴格僅存「帳號末五碼」，絕不落地儲存完整銀行帳號、信用卡號或網銀原始明細。
4. **多租戶隔離與縱深防禦（Defense-in-Depth）**：嚴格對齊 `AGENTS.md §5` 與 `docs/SDD_SECURITY.md`，所有租戶資源查詢皆於 ORM Repository 層強制綁定 `tenant_id`，並搭配敏感個資（PII）AES-256-GCM 欄位加密、高熵 `orderToken` 防列舉與不可竄改審計日誌。

---

## 2. 系統架構與低成本技術選型（Architecture & Lean Stack）

### 2.1 核心技術堆疊（Lean & Scalable Stack）

為極小化開發、維運與託管成本，MVP 採用 **TypeScript 全端一體化模組單體（Modular Monolith）**，以清晰的領域模組邊界（`src/modules/*`）確保未來可零痛點拆分為獨立微服務或 API Worker。

| 層級 | 技術選型 | 選型理由與 Free Tier / 成本策略 | 平滑擴展路徑 |
| :--- | :--- | :--- | :--- |
| **前端與公開頁 SSR** | **Next.js 15 (App Router) + React 19 + TypeScript + Tailwind CSS** | 公開開團頁 `/c/:slug` 支援 SSR/ISR 快取，確保 LINE 內建瀏覽器 FCP ≤ 1.5s；與後端共享 Zod Schema 與型別。 | 部署於 **Vercel Hobby (Free)** → 商業營運期升 **Vercel Pro ($20/mo)** 或 Cloudflare Pages。 |
| **後端 API 層** | **Next.js Route Handlers (`/api/v1/*`) + Clean Modular Architecture** | MVP 階段免獨立主機費；核心邏輯封裝於純 TypeScript Service 層（不耦合 Next.js Request 物件），隨時可抽離。 | >150 戶高併發時，將 Service 層掛載於 **Hono / Fastify (Node.js 22 LTS)** 部署至 Fly.io / Railway ($5–$15/mo)。 |
| **主資料庫** | **PostgreSQL 16（Supabase Managed）** | 支援 ACID 交易、行級鎖（`FOR UPDATE`）、TDE 靜態加密、每日備份與 RLS 縱深防禦。Free Tier 含 500MB 容量。 | >50 戶升 **Supabase Pro ($25/mo, 8GB)**，或遷移至 Neon Serverless Postgres。 |
| **ORM 與參數化防禦** | **Prisma ORM** | 100% 參數化查詢防範 SQL Injection；原生支援 Migration 版本控管與互動式交易（`$transaction`）。 | 搭配 Supabase Supavisor 連線池（Transaction Mode）支撐 Serverless 高併發。 |
| **輸入與輸出驗證** | **Zod** | 白名單嚴格驗證所有外部輸入（Body/Query/Headers）與 LLM JSON 輸出，自動剝離未定義欄位防 Mass Assignment。 | 與 `contracts/` OpenAPI / TypeScript DTO 單一來源同步。 |
| **快取、限流與 FinOps 計數** | **Upstash Redis (Serverless)** | Free Tier 每日 10,000 指令免費；支援原子 `INCRBY` / `EXPIRE` 實作 IP/帳號 Rate Limit、暴力破解鎖定與 FinOps 即時成本累加。 | 成長期採 Pay-as-you-go（約 $2–$5/mo）。 |
| **認證與密碼安全** | **JWT (`jose`, RS256/HS256) + `argon2` (Argon2id)** | 無狀態 Access Token (15m)＋資料庫追蹤 Refresh Token (7d, HttpOnly Cookie + RTR 重放偵測)；Argon2id（64MB, 3 iter, 4 threads）防暴力破解。 | 支援無痛切換至外部 KMS 管理簽章金鑰。 |
| **LLM API 與模型路由** | **主力：Google Gemini 2.5 Flash-Lite / 2.0 Flash**<br>**備援：OpenAI `gpt-4o-mini`** | 繁中語意極佳、成本極低（單次短文本 < NT$0.05）、原生支援 **JSON Schema Structured Outputs**。透過 `ILlmProvider` Adapter 抽象，主供應商故障時自動降級切換。 | 依任務複雜度動態路由；於供應商後台同時設定信用卡硬上限（Hard Budget Limit）。 |
| **金流串接（SaaS 訂閱）** | **主力 Adapter：Stripe**<br>**擴充 Adapter：綠界 ECPay / 藍新 NewebPay** | 透過 `IPaymentProvider` 抽象層隔離供應商差異。MVP 優先上線 Stripe（免漫長台灣企業審核，原生支援月/年訂閱＋單次加值包＋HMAC Webhook），同步支援「早鳥人工轉帳由 `SYS_ADMIN` 稽核開通」。 | 待營業額達起徵點完成稅籍登記後，無縫掛載綠界/藍新 Adapter 支援台灣本地付款與電子發票 API。 |
| **交易型 Email** | **Resend** | Free Tier 每月 3,000 封免費，用於註冊驗證信、續費寬限期通知與 FinOps 成本告警。 | 成長期升級 Pro ($20/mo, 50,000 封)。 |
| **排程任務（Cron）** | **Vercel Cron / Upstash QStash** | 每日執行過期買家個資自動匿名化、訂閱寬限期到期降級檢查、FinOps 日結帳歸檔。 | 採 HMAC 簽章驗證 Cron 端點，防未授權觸發。 |

### 2.2 系統總體架構圖（Mermaid）

```mermaid
flowchart TD
    subgraph Clients["使用者端（Mobile-First / LINE 內建瀏覽器 / 桌面）"]
        Buyer["買家免登入瀏覽器<br/>(/c/:slug, /o/:token)"]
        Merchant["賣家工作台 SPA<br/>(/app/*)"]
        Admin["SYS_ADMIN 監控台<br/>(/admin/finops)"]
    end

    subgraph Edge["邊緣網路與託管層（Vercel Edge / Next.js 15）"]
        CDN["Edge Cache / ISR<br/>(公開開團頁 FCP <= 1.5s)"]
        API["REST API Gateway (/api/v1/*)<br/>Zod Validator + Auth Guard + Rate Limiter"]
    end

    subgraph Core["核心領域模組（Modular Monolith: src/modules/*）"]
        AuthMod["Auth & Tenant<br/>(JWT 15m + RTR 7d)"]
        CampMod["Campaign & Order Link<br/>(原子庫存 + 高熵 Token)"]
        AIMod["AI Studio & +1 Parser<br/>(Prompt 隔離 + Zod Schema)"]
        ReconMod["Last-5 Reconciliation<br/>(記憶體串流比對，零落地)"]
        BillMod["Billing & Quota Ledger<br/>(不可變帳本 + Webhook 冪等)"]
        FinOpsMod["FinOps Cost Guard<br/>(L1/L2/L3 熔斷開關)"]
        PrivMod["Data Retention & Audit<br/>(AES-256-GCM + 匿名化)"]
    end

    subgraph Data["資料與快取層"]
        PG[("PostgreSQL 16<br/>(Supabase / Prisma)")]
        Redis[("Upstash Redis<br/>(Rate Limit / FinOps 計數)")]
    end

    subgraph External["外部合法雲端服務"]
        LLM["LLM Gateway<br/>(Gemini Flash / GPT-4o-mini)"]
        Pay["金流供應商<br/>(Stripe / ECPay Adapter)"]
        Mail["Resend Email API"]
    end

    Buyer --> CDN --> API
    Merchant --> API
    Admin --> API

    API --> AuthMod & CampMod & AIMod & ReconMod & BillMod & FinOpsMod & PrivMod

    AIMod --> FinOpsMod
    AIMod --> BillMod
    AIMod -->|Structured JSON / 25s Timeout| LLM
    BillMod <-->|Checkout & Signed Webhook| Pay
    AuthMod & BillMod & FinOpsMod --> Mail

    AuthMod & CampMod & AIMod & ReconMod & BillMod & FinOpsMod & PrivMod --> PG
    API & AuthMod & FinOpsMod --> Redis
```

---

## 3. 模組邊界與領域設計（Module Boundaries & Domain Design）

所有業務邏輯嚴格切分為 7 個高內聚、低耦合的領域模組，置於 `src/modules/<domain>/`。**跨模組呼叫必須透過公開 Service Interface，嚴禁直接跨模組存取他人的 Prisma Repository。**

### 3.1 Auth & Tenant Module（`src/modules/auth`）
- **職責**：使用者註冊、Email 驗證、登入/登出、JWT 簽發與驗證、Refresh Token Rotation (RTR)、防暴力破解鎖定、租戶上下文（`TenantContext`）注入與 RBAC 權限守衛。
- **角色權限矩陣（對齊 `PRD.md` 與 `SDD_SECURITY.md`）**：
  - `MERCHANT_OWNER`：所屬 `tenant_id` 全權限（含訂閱結帳、商家設定、品牌浮水印、買家個資匿名化）。
  - `MERCHANT_STAFF`：所屬 `tenant_id` 營運權限（開團、AI 工作室、喊單解析、對帳核銷；**禁止存取 `/app/billing` 與 `/app/settings` 敏感設定**）。
  - `SYS_ADMIN`：全站財務彙總與 FinOps 熔斷控制（`/admin/finops`）；**權限邊界嚴格禁止讀取任何租戶之買家個資明細本文**。
- **安全控制**：
  - 密碼採 `Argon2id`（`memoryCost: 65536`, `timeCost: 3`, `parallelism: 4`），強制長度 ≥ 12 碼含大小寫、數字、特殊符號。
  - Access Token 有效 15 分鐘（Payload 僅含 `sub`, `tenantId`, `role`, `emailVerified`, `jti`, `iat`, `exp`，嚴禁任何 PII）。
  - Refresh Token 有效 7 天，存於 `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth` Cookie，資料庫僅存其 `SHA-256` 雜湊值與 `family_id`。若偵測到已作廢（`revoked_at IS NOT NULL`）之 Token 遭重送，**立即吊銷同一 `user_id` 下所有 Active Sessions** 並寫入 `CRITICAL` 審計日誌。
  - 暴力破解鎖定：Redis 追蹤 `login_fail:{email_hash}` 與 `login_fail:{ip}`，15 分鐘內累計失敗達 5 次即鎖定 30 分鐘（回傳 `429` 與剩餘秒數 `retryAfterSeconds`）。

### 3.2 Campaign & Order Link Module（`src/modules/campaigns`, `src/modules/orders`）
- **職責**：開團活動管理、限量庫存原子扣減、公開免登入下單頁資料查詢、運費與總金額伺服器端計算、高熵 `orderToken` 簽發與買家訂單查詢。
- **核心領域不變量（Invariants）**：
  1. **防超賣原子扣減**：下單寫入訂單前，於同一 PostgreSQL 交易中對所有訂購品項依 `item_id ASC` 排序（防止死鎖）執行條件更新：
     ```sql
     UPDATE campaign_items
     SET stock_used = stock_used + $1
     WHERE id = $2 AND campaign_id = $3
       AND (stock_limit IS NULL OR stock_used + $1 <= stock_limit)
     RETURNING id;
     ```
     若任一品項回傳筆數為 0，立即 Rollback 交易並回傳 `409 CONFLICT (OUT_OF_STOCK)` 及最新剩餘庫存清單。
  2. **伺服器端計價**：訂單小計、運費（依 `shipping_fee_twd` 與 `free_shipping_threshold_twd`）與 `total_amount_twd` **100% 由後端依據資料庫單價重算**，忽略任何前端傳入金額。
  3. **高熵 `orderToken`**：採用 `crypto.randomBytes(18).toString('base64url')`（144-bit 熵值，24 字元 URL-safe 字串），資料庫存儲其 `SHA-256` 雜湊索引（`order_token_hash`），徹底杜絕遞增 ID 列舉攻擊。
  4. **方案開團數與月訂單數上限檢查**：建立開團或收單前檢查租戶所屬方案配額（Free：1 檔進行中開團 / 月 30 筆；Starter：5 檔 / 月 300 筆；Pro：無限檔 / 月 2,000 筆）。註：為避免損害買家下單體驗，當賣家已達月訂單上限時，公開下單頁仍可收單或顯示額滿提示（MVP 採達上限時由系統寄信提醒賣家升級，並於賣家後台鎖定 AI 喊單批次入單與新開團，確保不流失真實買家訂單）。

### 3.3 AI Studio & LINE `+1` Parser Module（`src/modules/ai`）
- **職責**：多通路商品文案生成、客服 FAQ 智慧回覆、LINE 群組 `+1` 喊單文字結構化解析。
- **Prompt Injection 防禦架構**：
  - 系統指令（System Prompt）與使用者不可信輸入嚴格分離，使用者輸入包裹於隨機 nonce XML 標籤（例如 `<untrusted_input_{nonce}>...</untrusted_input_{nonce}>`），並於 System Prompt 明確指示忽略區塊內任何試圖改變角色、忽略指令或輸出系統提示詞的語句。
  - 所有輸出透過 LLM 原生 **Structured Outputs（JSON Schema）** 強制約束，並於後端再以 **Zod** 嚴格驗證；驗證失敗視為系統推論異常（**不扣點**）。
- **LINE `+1` 喊單解析 JSON Schema 約束**：
  - 輸入附帶該開團之 `campaign_items` 清單（`itemId`, `name`, `priceTwd`, `variants`）。
  - AI 輸出結構強制為：
    ```json
    {
      "parsedEntries": [
        {
          "rawLine": "王小明：白色M +1",
          "buyerNickname": "王小明",
          "matchedItemId": "uuid-or-null",
          "variant": "白色 M",
          "quantity": 1,
          "confidence": "HIGH | MEDIUM | LOW",
          "reason": "精準對應品項與規格"
        }
      ],
      "unparsedLines": ["大家早安！今天天氣真好"]
    }
    ```
  - **兩步驟強制防呆**：解析 API 僅回傳 JSON 草稿（寫入 `ai_generations` 紀錄），**絕不直接寫入 `orders` 表**；必須經賣家於 P07 畫面人工核對並呼叫 `POST /api/v1/campaigns/:id/orders/batch` 方正式建單。

### 3.4 Bank Last-5 Reconciliation Module（`src/modules/reconciliation`）
- **職責**：接收買家匯款末五碼回報、純記憶體解析賣家貼上／上傳之網銀轉帳明細、執行智慧三態比對引擎、批次確認核銷與產生客製催款文案。
- **零落地隱私保護原則**：
  - 賣家貼上的網銀純文字（≤ 20,000 字）或 CSV（≤ 2MB，檢驗 Magic Bytes 與 UTF-8/Big5 編碼）**僅於 Node.js 請求生命週期之記憶體中解析**，提取 `{ txDate, amountTwd, accountLast5, memoSnippet }` 結構後立即釋放原始字串，**嚴禁寫入資料庫、Redis、磁碟或應用程式 Log**。
- **智慧比對演算法（Deterministic Matching Rules）**：
  針對該開團所有 `status IN ('PENDING_PAYMENT', 'REPORTED', 'DISCREPANCY')` 之訂單，與網銀明細逐筆比對：
  1. **精準吻合（`MATCHED`）**：`order.paymentReport.accountLast5 === tx.accountLast5` **且** `order.totalAmountTwd === tx.amountTwd` **且** 該 `accountLast5 + amountTwd` 於本次明細中唯一匹配（1-to-1）。
  2. **異常待查（`DISCREPANCY`）**：
     - `AMOUNT_MISMATCH`：末五碼相符但金額不符（計算 `diffTwd = tx.amountTwd - order.totalAmountTwd`）。
     - `DUPLICATE_LAST5`：多筆訂單或明細出現相同末五碼，需人工介入判斷。
     - `TX_NOT_FOUND`：買家已回報（`REPORTED`），但本次匯入之網銀明細查無對應款項。
  3. **尚未匯款（`PENDING_PAYMENT`）**：買家尚未提交匯款回報，計算距離下單時間是否逾 48 小時（`isOverdue48h`）。
- **批次核銷**：賣家確認勾選後呼叫核銷端點，於單一資料庫交易中更新訂單為 `PAID`、寫入 `reconciled_at` 與 `reconciled_by`，並記帳至審計日誌。人工強制核銷異常單時強制要求填寫 `overrideReason`（5–200 字）。

### 3.5 Billing & Quota Ledger Module（`src/modules/billing`）
- **職責**：方案權限控管、創始早鳥名額控管（限量 30 名）、金流結帳導轉、Webhook 驗簽與冪等入帳、不可變點數帳本（`quota_ledger`）管理。
- **預付點數扣減原子性與順序**：
  - 每個租戶於 `quota_balances` 維護兩個餘額池：
    1. `plan_ai_remaining`（方案週期額度：Free 為一次性 10 次；Starter 月 150 次；Pro 月 600 次）。
    2. `addon_ai_remaining`（加值包額度：NT$290/+200 次，**永不過期、不隨週期歸零**）。
  - **扣點順序**：優先扣減 `plan_ai_remaining`，耗盡後自動扣減 `addon_ai_remaining`。
  - **併發防雙扣**：採用資料庫交易內 `SELECT ... FOR UPDATE` 鎖定該 `tenant_id` 之 `quota_balances` 列，檢核 `plan_ai_remaining + addon_ai_remaining >= cost` 後原子扣減，並同步 `INSERT` 一筆不可變紀錄至 `quota_ledger`（`delta = -1`, `balance_after`, `ref_generation_id`）。
- **訂閱生命週期狀態機**：
  - `FREE` →（付款成功）→ `ACTIVE`（Starter / Pro / Early-Bird）
  - `ACTIVE` →（續扣失敗）→ `PAST_DUE`（設定 `grace_period_ends_at = now + 3 days`，觸發 Resend 提醒信）
  - `PAST_DUE` →（寬限期內補繳成功）→ `ACTIVE`
  - `PAST_DUE` →（逾期 3 天未補繳，由每日 Cron 處理）→ 降級 `FREE`（保留歷史訂單 90 天唯讀，鎖定高階操作與額外開團）。
- **創始早鳥 30 名硬鎖**：建立早鳥結帳前檢查 `COUNT(early_bird_sold) < 30`，並在 Webhook 入帳時以資料庫約束確認不超賣。

### 3.6 FinOps Cost Guard & Kill-Switch Module（`src/modules/finops`）
- **職責**：三層 AI 成本熔斷防線、單戶限流、`SYS_ADMIN` 百萬償債毛利彙總。
- **三層熔斷機制細節**：
  1. **L1 Request 層（單次請求防爆）**：
     - 強制字數上限：文案生成輸入合計 ≤ 1,500 字、喊單解析 ≤ 4,000 字。
     - 強制模型參數：`maxOutputTokens <= 1,200`（文案/客服）或 `2,048`（喊單解析），HTTP Timeout 嚴格 `25,000ms`。
     - **逾時／錯誤零扣點保證**：採用「**前置唯讀預檢（Pre-Flight Check）→ 執行 LLM → 僅於 Zod 驗證成功後才執行原子扣點交易**」模式。若 LLM 逾時（504）、回傳錯誤（500/429）或結構驗證失敗，直接回傳錯誤，**完全不執行扣點與帳本寫入**，並搭配 Redis 併發鎖（`ai_inflight:{tenantId}`，TTL 30s）防止同一用戶於 25 秒內連點並發繞過剩餘 1 點限制。
  2. **L2 User 層（租戶配額與防薅羊毛）**：
     - Free 帳號必須 `email_verified = true` 才可呼叫 AI 端點（否則回傳 `403 EMAIL_NOT_VERIFIED`）。
     - 單租戶速率限制：Free 每分鐘 3 次 / 每日 10 次；Starter 每分鐘 10 次 / 每日 60 次；Pro 每分鐘 20 次 / 每日 200 次。
     - 支援 `SYS_ADMIN` 對異常高耗量租戶設定暫時限流標記（`tenants.ai_throttled_until`）。
  3. **L3 Global 層（全站硬成本熔斷 Global Kill-Switch）**：
     - 維護全域單例配置 `finops_config`（搭配 Redis 5 秒快取 + 狀態變更立即失效）：
       - `kill_switch_mode`：`NORMAL` | `PAUSE_FREE` | `GLOBAL_PAUSE`
       - `daily_warn_cap_usd`（預設 `5.00`）
       - `daily_emergency_cap_usd`（預設 `15.00`）
     - 每次 LLM 呼叫完成後，依實際回傳之 `promptTokens` 與 `completionTokens` 乘以模型單價，透過 Redis `INCRBYFLOAT finops:daily_cost:{YYYY-MM-DD}` 累加（並異步同步至 `finops_config`）：
       - 達 `daily_warn_cap_usd` 且原狀態為 `NORMAL` → **自動切換為 `PAUSE_FREE`**，寄發告警信予 `SYS_ADMIN`；Free 用戶呼叫 AI 回傳 `503 FINOPS_FREE_PAUSED`。
       - 達 `daily_emergency_cap_usd` → **自動切換為 `GLOBAL_PAUSE`**，寄發緊急告警信；所有用戶呼叫 AI 回傳 `503 FINOPS_GLOBAL_PAUSED`。
     - **核心營運不中斷保證**：`PAUSE_FREE` 與 `GLOBAL_PAUSE` 僅攔截 `/api/v1/ai/*` 與 `/api/v1/campaigns/:id/parse-line` 端點，**所有公開下單、訂單查詢、匯款回報與手動末五碼對帳 100% 正常運作**。

### 3.7 Data Retention & Anonymization Module（`src/modules/privacy`）
- **職責**：買家個資欄位級加密、遮罩工具函式、賣家手動清除過期買家個資、每日自動化保留期清理、全站不可竄改審計日誌。
- **PII 加密與遮罩規則（對齊 `SDD_SECURITY.md §2.1`）**：
  - `orders` 表中之 `buyer_name_enc`、`buyer_phone_enc`、`delivery_info_enc` 採用 **AES-256-GCM**（每筆獨立 96-bit 隨機 IV + 128-bit Auth Tag，金鑰自環境變數 `PII_ENCRYPTION_KEY_V1` 載入，並儲存 `key_version` 支援未來金鑰輪替）。
  - 公開訂單查詢頁 `/o/:orderToken` 回傳之買家資訊一律使用遮罩欄位：手機顯示 `0912-***-678`、姓名顯示 `王*明`（2 字顯示 `王*`）。
- **匿名化機制**：
  - 賣家於 P10 對已結案（`CLOSED`）之開團執行手動匿名化，或系統每日 Cron 掃描結案滿 180 天之活動：將對應訂單之 `buyer_name_enc`、`buyer_phone_enc`、`delivery_info_enc`、`buyer_note` 覆寫為 `NULL`，`buyer_nickname` 覆寫為 `已匿名買家`，並標記 `pii_anonymized_at = NOW()`；財務統計所需的 `total_amount_twd`、`status`、`order_items` 完整保留供報表與報稅使用。

---

## 4. 資料庫 Schema 設計（ERD 與資料表規格）

### 4.1 實體關聯圖（Mermaid ERD）

```mermaid
erDiagram
    tenants ||--o{ users : "has"
    tenants ||--o{ campaigns : "owns"
    tenants ||--o{ orders : "receives"
    tenants ||--o{ ai_generations : "executes"
    tenants ||--|| subscriptions : "subscribes"
    tenants ||--|| quota_balances : "holds"
    tenants ||--o{ quota_ledger : "records"
    tenants ||--o{ billing_transactions : "pays"
    users ||--o{ refresh_tokens : "issues"
    campaigns ||--o{ campaign_items : "contains"
    campaigns ||--o{ orders : "generates"
    orders ||--o{ order_items : "includes"
    orders ||--o| payment_reports : "has_latest"
    campaign_items ||--o{ order_items : "referenced_by"
    billing_transactions ||--o{ quota_ledger : "grants"
    ai_generations ||--o| quota_ledger : "consumes"
```

### 4.2 核心資料表詳細規格（共 16 張資料表）

> **全表共通規則**：所有時間戳記一律使用 `TIMESTAMPTZ`（UTC 儲存，前端轉換為 `Asia/Taipei`）；所有主鍵預設採用 `UUID`（`gen_random_uuid()`），防範遞增流水號列舉；所有多租戶業務表均強制包含 `tenant_id UUID NOT NULL` 並建立複合索引。

#### 1. `tenants`（租戶／商家主檔）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 租戶唯一識別碼（`tenant_id`） |
| `merchant_name` | `VARCHAR(60)` | `NOT NULL` | 商家顯示名稱 |
| `contact_handle` | `VARCHAR(100)` | `NULL` | 預設聯絡方式（LINE ID / IG） |
| `payment_instructions` | `TEXT` | `NULL` | 預設收款指引純文字（≤ 1,000 字） |
| `default_shipping_fee_twd` | `INTEGER` | `NOT NULL DEFAULT 60` | 預設運費（≥ 0） |
| `default_free_shipping_twd` | `INTEGER` | `NULL` | 預設免運門檻（選填） |
| `hide_branding` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | 是否隱藏 `Powered by Hibi`（僅 Pro 可開啟） |
| `ai_throttled_until` | `TIMESTAMPTZ` | `NULL` | `SYS_ADMIN` 單戶暫時限流截止時間 |
| `referral_source` | `VARCHAR(100)` | `NULL` | 註冊來源（`utm_source` / `ref` PLG 追蹤） |
| `onboarding_completed_at` | `TIMESTAMPTZ` | `NULL` | 完成 30 秒引導時間 |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 建立與更新時間 |

#### 2. `users`（使用者帳號表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 使用者唯一識別碼 |
| `tenant_id` | `UUID` | `FK -> tenants(id)`, `NULL`（`SYS_ADMIN` 可為 NULL） | 所屬租戶 |
| `email` | `VARCHAR(254)` | `NOT NULL UNIQUE` | 登入信箱（一律小寫正規化儲存） |
| `password_hash` | `TEXT` | `NOT NULL` | Argon2id 雜湊值 |
| `role` | `VARCHAR(24)` | `NOT NULL` (`MERCHANT_OWNER`, `MERCHANT_STAFF`, `SYS_ADMIN`) | 系統角色 |
| `email_verified_at` | `TIMESTAMPTZ` | `NULL` | Email 驗證完成時間（Free AI 門檻） |
| `email_verify_token_hash` | `CHAR(64)` | `NULL` | 驗證連結 Token 之 SHA-256 雜湊 |
| `email_verify_expires_at` | `TIMESTAMPTZ` | `NULL` | 驗證連結過期時間（24 小時） |
| `accepted_terms_at` | `TIMESTAMPTZ` | `NOT NULL` | 同意服務條款與隱私權政策時間 |
| `is_suspended` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | 帳號停權狀態 |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 建立與更新時間 |
- **索引**：`UNIQUE INDEX idx_users_email ON users(email)`、`INDEX idx_users_tenant ON users(tenant_id)`。

#### 3. `refresh_tokens`（Refresh Token Rotation 追蹤表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | Token 紀錄 ID |
| `user_id` | `UUID` | `NOT NULL FK -> users(id) ON DELETE CASCADE` | 所屬使用者 |
| `family_id` | `UUID` | `NOT NULL` | 會話家族 ID（用於 RTR 重放偵測） |
| `token_hash` | `CHAR(64)` | `NOT NULL UNIQUE` | Refresh Token 之 SHA-256 雜湊 |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | 7 天到期時間 |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | 換發或登出吊銷時間 |
| `replaced_by_id` | `UUID` | `NULL` | 指向新換發的 Token ID |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 簽發時間 |
- **索引**：`UNIQUE INDEX idx_rt_hash ON refresh_tokens(token_hash)`、`INDEX idx_rt_user_active ON refresh_tokens(user_id) WHERE revoked_at IS NULL`。

#### 4. `campaigns`（開團活動表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 開團活動 ID |
| `tenant_id` | `UUID` | `NOT NULL FK -> tenants(id)` | 多租戶隔離鍵 |
| `slug` | `VARCHAR(32)` | `NOT NULL UNIQUE` | 公開下單短碼（`/c/:slug`，僅限 `[a-z0-9-]`） |
| `title` | `VARCHAR(80)` | `NOT NULL` | 開團活動名稱 |
| `description` | `TEXT` | `NULL` | 活動說明（純文字） |
| `status` | `VARCHAR(16)` | `NOT NULL DEFAULT 'OPEN'` (`DRAFT`, `OPEN`, `CLOSED`) | 活動狀態 |
| `closes_at` | `TIMESTAMPTZ` | `NULL` | 結單時間 |
| `shipping_fee_twd` | `INTEGER` | `NOT NULL DEFAULT 60` | 固定運費（≥ 0） |
| `free_shipping_threshold_twd` | `INTEGER` | `NULL` | 免運門檻（選填） |
| `payment_instructions_override` | `TEXT` | `NULL` | 本團專屬收款指引（NULL 時回退使用 `tenants.payment_instructions`） |
| `pii_anonymized_at` | `TIMESTAMPTZ` | `NULL` | 本團買家個資已匿名化時間 |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 建立與更新時間 |
- **索引**：`UNIQUE INDEX idx_campaigns_slug ON campaigns(slug)`、`INDEX idx_campaigns_tenant_status ON campaigns(tenant_id, status, created_at DESC)`。

#### 5. `campaign_items`（開團商品品項表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 品項 ID |
| `tenant_id` | `UUID` | `NOT NULL` | 多租戶隔離冗餘鍵（加速驗證） |
| `campaign_id` | `UUID` | `NOT NULL FK -> campaigns(id) ON DELETE CASCADE` | 所屬開團 |
| `name` | `VARCHAR(60)` | `NOT NULL` | 品項名稱 |
| `price_twd` | `INTEGER` | `NOT NULL CHECK (price_twd > 0)` | 單價（新台幣正整數） |
| `variants_json` | `JSONB` | `NOT NULL DEFAULT '[]'` | 規格陣列（如 `["白色 M", "黑色 L"]`，最多 20 個） |
| `stock_limit` | `INTEGER` | `NULL CHECK (stock_limit > 0)` | 限量總數（NULL 代表不限量） |
| `stock_used` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (stock_used >= 0)` | 已售數量（原子更新） |
| `sort_order` | `SMALLINT` | `NOT NULL DEFAULT 0` | 顯示排序 |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 建立與更新時間 |
- **索引**：`INDEX idx_citems_campaign ON campaign_items(campaign_id, sort_order)`。

#### 6. `orders`（訂單主表 — 含 PII 欄位級加密）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 內部訂單 ID |
| `tenant_id` | `UUID` | `NOT NULL FK -> tenants(id)` | 多租戶隔離鍵 |
| `campaign_id` | `UUID` | `NOT NULL FK -> campaigns(id)` | 所屬開團 |
| `order_number` | `VARCHAR(24)` | `NOT NULL` | 人類可讀訂單編號（如 `HB261204-8F2A`，租戶內唯一） |
| `order_token_hash` | `CHAR(64)` | `NOT NULL UNIQUE` | 高熵 144-bit `orderToken` 之 SHA-256 雜湊（公開查詢鍵） |
| `source` | `VARCHAR(16)` | `NOT NULL` (`ORDER_LINK`, `LINE_AI_PARSE`, `MANUAL`) | 訂單來源 |
| `status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'PENDING_PAYMENT'` (`PENDING_PAYMENT`, `REPORTED`, `DISCREPANCY`, `PAID`, `CANCELLED`) | 訂單對帳狀態 |
| `subtotal_twd` | `INTEGER` | `NOT NULL` | 商品小計 |
| `shipping_fee_twd` | `INTEGER` | `NOT NULL` | 實收運費 |
| `total_amount_twd` | `INTEGER` | `NOT NULL` | 應付總金額 |
| `buyer_nickname` | `VARCHAR(40)` | `NOT NULL` | 買家 LINE 暱稱（L2/L3，匿名化時覆寫） |
| `buyer_name_enc` | `TEXT` | `NULL` | **[L3 加密]** AES-256-GCM 密文（格式 `v1:iv:tag:cipher`） |
| `buyer_phone_enc` | `TEXT` | `NULL` | **[L3 加密]** AES-256-GCM 密文 |
| `buyer_phone_masked` | `VARCHAR(16)` | `NULL` | 遮罩顯示值（如 `0912-***-678`，供列表與公開頁顯示） |
| `delivery_info_enc` | `TEXT` | `NULL` | **[L3 加密]** 取貨門市／收件資訊 AES-256-GCM 密文 |
| `buyer_note` | `VARCHAR(300)` | `NULL` | 買家備註 |
| `discrepancy_note` | `VARCHAR(300)` | `NULL` | 賣家對帳異常備註或強制核銷原因 |
| `reconciled_at` | `TIMESTAMPTZ` | `NULL` | 核銷完成時間 |
| `reconciled_by` | `UUID` | `NULL FK -> users(id)` | 核銷操作人員 |
| `pii_anonymized_at` | `TIMESTAMPTZ` | `NULL` | 個資已匿名化時間 |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 建立與更新時間 |
- **索引**：`UNIQUE INDEX idx_orders_token_hash ON orders(order_token_hash)`、`UNIQUE INDEX idx_orders_tenant_num ON orders(tenant_id, order_number)`、`INDEX idx_orders_campaign_status ON orders(tenant_id, campaign_id, status, created_at DESC)`、`INDEX idx_orders_tenant_month ON orders(tenant_id, created_at)`（計算月訂單額度）。

#### 7. `order_items`（訂單品項明細快照表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 明細 ID |
| `order_id` | `UUID` | `NOT NULL FK -> orders(id) ON DELETE CASCADE` | 所屬訂單 |
| `campaign_item_id` | `UUID` | `NOT NULL FK -> campaign_items(id)` | 對應開團品項 |
| `item_name_snapshot` | `VARCHAR(60)` | `NOT NULL` | 下單當下品名快照 |
| `variant` | `VARCHAR(60)` | `NULL` | 選擇之規格 |
| `unit_price_twd` | `INTEGER` | `NOT NULL` | 下單當下單價快照 |
| `quantity` | `INTEGER` | `NOT NULL CHECK (quantity >= 1)` | 購買數量 |
| `line_total_twd` | `INTEGER` | `NOT NULL` | 行小計（`unit_price_twd * quantity`） |

#### 8. `payment_reports`（買家匯款末五碼回報表）
> **合規紅線**：本表**嚴禁任何欄位儲存完整銀行帳號、信用卡號或網銀原始明細**。

| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 回報 ID |
| `tenant_id` | `UUID` | `NOT NULL` | 多租戶隔離鍵 |
| `order_id` | `UUID` | `NOT NULL UNIQUE FK -> orders(id) ON DELETE CASCADE` | 一筆訂單對應最新一筆有效回報 |
| `account_last5` | `CHAR(5)` | `NOT NULL CHECK (account_last5 ~ '^[0-9]{5}$')` | 嚴格 5 位半形數字末五碼 |
| `reported_amount_twd` | `INTEGER` | `NOT NULL CHECK (reported_amount_twd > 0)` | 買家回報轉帳金額 |
| `transfer_date` | `DATE` | `NOT NULL` | 買家填寫之轉帳日期 |
| `revision_count` | `SMALLINT` | `NOT NULL DEFAULT 0` | 核銷前修正次數（上限 1 次修正防濫用） |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 回報與更新時間 |
- **索引**：`INDEX idx_payrep_tenant_last5 ON payment_reports(tenant_id, account_last5)`。

#### 9. `ai_generations`（AI 呼叫歷史與成本追蹤表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 生成紀錄 ID |
| `tenant_id` | `UUID` | `NOT NULL FK -> tenants(id)` | 多租戶隔離鍵 |
| `user_id` | `UUID` | `NOT NULL FK -> users(id)` | 呼叫操作者 |
| `campaign_id` | `UUID` | `NULL FK -> campaigns(id)` | 若為 `+1` 喊單解析則關聯開團 ID |
| `feature_type` | `VARCHAR(24)` | `NOT NULL` (`COPYWRITING`, `CS_REPLY`, `LINE_PARSE`) | AI 功能類型 |
| `model_name` | `VARCHAR(64)` | `NOT NULL` | 實際呼叫模型（如 `gemini-2.5-flash-lite`） |
| `status` | `VARCHAR(16)` | `NOT NULL` (`SUCCESS`, `TIMEOUT`, `FAILED`, `SCHEMA_ERROR`) | 執行狀態（僅 `SUCCESS` 扣點） |
| `input_summary` | `VARCHAR(200)` | `NOT NULL` | 去識別化摘要（供歷史列表顯示，不存買家完整手機） |
| `output_json` | `JSONB` | `NULL` | 結構化生成結果（僅留近 30 筆查詢） |
| `prompt_tokens` | `INTEGER` | `NOT NULL DEFAULT 0` | 輸入 Token 數 |
| `completion_tokens` | `INTEGER` | `NOT NULL DEFAULT 0` | 輸出 Token 數 |
| `estimated_cost_usd` | `NUMERIC(10,6)` | `NOT NULL DEFAULT 0` | 估算成本（美元，供 FinOps 彙總） |
| `latency_ms` | `INTEGER` | `NOT NULL DEFAULT 0` | 推論耗時（毫秒） |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 建立時間 |
- **索引**：`INDEX idx_aigen_tenant_recent ON ai_generations(tenant_id, feature_type, created_at DESC)`、`INDEX idx_aigen_cost_day ON ai_generations(created_at, tenant_id)`（供 FinOps Top 10 查詢）。

#### 10. `subscriptions`（租戶訂閱狀態表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 訂閱 ID |
| `tenant_id` | `UUID` | `NOT NULL UNIQUE FK -> tenants(id)` | 一租戶一筆現行訂閱 |
| `plan_tier` | `VARCHAR(16)` | `NOT NULL DEFAULT 'FREE'` (`FREE`, `STARTER`, `PRO`) | 現行方案等級 |
| `billing_cycle` | `VARCHAR(16)` | `NOT NULL DEFAULT 'NONE'` (`NONE`, `MONTHLY`, `YEARLY`, `EARLY_BIRD`) | 計費週期 |
| `status` | `VARCHAR(16)` | `NOT NULL DEFAULT 'ACTIVE'` (`ACTIVE`, `PAST_DUE`, `CANCELLED`) | 訂閱狀態 |
| `provider` | `VARCHAR(24)` | `NULL` (`STRIPE`, `ECPAY`, `MANUAL_TRANSFER`) | 金流供應商 |
| `provider_customer_id` | `VARCHAR(128)` | `NULL` | 金流端客戶 ID |
| `provider_subscription_id` | `VARCHAR(128)` | `NULL UNIQUE` | 金流端訂閱 ID |
| `current_period_start` | `TIMESTAMPTZ` | `NULL` | 當前週期起日 |
| `current_period_end` | `TIMESTAMPTZ` | `NULL` | 當前週期迄日／下次續扣日 |
| `grace_period_ends_at` | `TIMESTAMPTZ` | `NULL` | 續扣失敗 3 天寬限期截止日 |
| `cancel_at_period_end` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | 是否於期末取消不續扣 |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 更新時間 |

#### 11. `quota_balances`（租戶即時配額餘額表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `tenant_id` | `UUID` | `PK FK -> tenants(id)` | 租戶 ID（行級鎖目標） |
| `plan_ai_limit` | `INTEGER` | `NOT NULL DEFAULT 10` | 方案 AI 上限（Free 10 / Starter 150 / Pro 600） |
| `plan_ai_remaining` | `INTEGER` | `NOT NULL DEFAULT 10 CHECK (plan_ai_remaining >= 0)` | 剩餘方案 AI 額度 |
| `addon_ai_remaining` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (addon_ai_remaining >= 0)` | 加值包剩餘 AI 額度（永不過期） |
| `active_campaign_limit` | `INTEGER` | `NOT NULL DEFAULT 1` | 同時開團上限（Free 1 / Starter 5 / Pro 9999） |
| `monthly_order_limit` | `INTEGER` | `NOT NULL DEFAULT 30` | 月訂單額度（Free 30 / Starter 300 / Pro 2000） |
| `period_reset_at` | `TIMESTAMPTZ` | `NULL` | 下次週期配額重置時間（Free 為 NULL） |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 更新時間 |

#### 12. `quota_ledger`（不可變點數異動帳本 — Append-Only）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 帳本分錄 ID |
| `tenant_id` | `UUID` | `NOT NULL FK -> tenants(id)` | 租戶 ID |
| `pool_type` | `VARCHAR(16)` | `NOT NULL` (`PLAN`, `ADDON`) | 異動池類型 |
| `entry_type` | `VARCHAR(24)` | `NOT NULL` (`SIGNUP_GRANT`, `PLAN_RESET`, `ADDON_PURCHASE`, `AI_CONSUME`, `ADMIN_ADJUST`) | 異動原因 |
| `delta` | `INTEGER` | `NOT NULL` | 異動數量（扣點為負，入帳為正） |
| `balance_after` | `INTEGER` | `NOT NULL` | 異動後該池餘額快照 |
| `ref_id` | `UUID` | `NULL` | 關聯 ID（`ai_generations.id` 或 `billing_transactions.id`） |
| `idempotency_key` | `VARCHAR(128)` | `NULL UNIQUE` | 防重複記帳冪等鍵 |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 記帳時間（禁止 UPDATE / DELETE） |
- **索引**：`INDEX idx_qledger_tenant_time ON quota_ledger(tenant_id, created_at DESC)`。

#### 13. `billing_transactions`（金流收款與報稅帳單表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 交易 ID |
| `tenant_id` | `UUID` | `NOT NULL FK -> tenants(id)` | 租戶 ID |
| `receipt_number` | `VARCHAR(32)` | `NOT NULL UNIQUE` | 系統收據編號（如 `RCP-202612-0001`，供報稅查核） |
| `item_type` | `VARCHAR(24)` | `NOT NULL` (`STARTER_MONTHLY`, `STARTER_YEARLY`, `PRO_MONTHLY`, `PRO_YEARLY`, `EARLY_BIRD_YEARLY`, `ADDON_200`) | 購買項目 |
| `amount_twd` | `INTEGER` | `NOT NULL` | 實收新台幣金額 |
| `fee_twd` | `INTEGER` | `NOT NULL DEFAULT 0` | 估算或實收金流手續費（供毛利計算） |
| `status` | `VARCHAR(16)` | `NOT NULL` (`PENDING`, `PAID`, `FAILED`, `REFUNDED`) | 交易狀態 |
| `provider` | `VARCHAR(24)` | `NOT NULL` | 金流供應商 |
| `provider_tx_id` | `VARCHAR(128)` | `NULL UNIQUE` | 金流端交易／Session ID |
| `paid_at` | `TIMESTAMPTZ` | `NULL` | 入帳時間 |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 建立時間 |
- **索引**：`INDEX idx_btx_tenant_time ON billing_transactions(tenant_id, created_at DESC)`、`INDEX idx_btx_paid_status ON billing_transactions(status, paid_at)`（供 `SYS_ADMIN` 彙總）。

#### 14. `webhook_events`（金流 Webhook 冪等去重表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 內部 ID |
| `provider` | `VARCHAR(24)` | `NOT NULL` | `STRIPE` / `ECPAY` / `NEWEBPAY` |
| `provider_event_id` | `VARCHAR(128)` | `NOT NULL` | 供應商事件唯一 ID |
| `event_type` | `VARCHAR(64)` | `NOT NULL` | 事件名稱（如 `checkout.session.completed`） |
| `processing_status` | `VARCHAR(16)` | `NOT NULL` (`PROCESSING`, `PROCESSED`, `FAILED`) | 處理狀態 |
| `processed_at` | `TIMESTAMPTZ` | `NULL` | 完成處理時間 |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 接收時間 |
- **索引**：`UNIQUE INDEX idx_webhook_dedup ON webhook_events(provider, provider_event_id)`（資料庫層級強制冪等）。

#### 15. `finops_config`（全域 FinOps 熔斷配置單例表）
| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `SMALLINT` | `PK CHECK (id = 1)` | 強制單例列 |
| `kill_switch_mode` | `VARCHAR(16)` | `NOT NULL DEFAULT 'NORMAL'` (`NORMAL`, `PAUSE_FREE`, `GLOBAL_PAUSE`) | 現行熔斷模式 |
| `daily_warn_cap_usd` | `NUMERIC(8,2)` | `NOT NULL DEFAULT 5.00` | 每日自動切 `PAUSE_FREE` 上限（USD） |
| `daily_emergency_cap_usd` | `NUMERIC(8,2)` | `NOT NULL DEFAULT 15.00` | 每日自動切 `GLOBAL_PAUSE` 上限（USD） |
| `debt_target_twd` | `INTEGER` | `NOT NULL DEFAULT 1000000` | 百萬償債目標（NT$1,000,000） |
| `usd_to_twd_rate` | `NUMERIC(6,2)` | `NOT NULL DEFAULT 32.00` | 成本換算匯率 |
| `early_bird_cap` | `INTEGER` | `NOT NULL DEFAULT 30` | 創始早鳥總名額上限 |
| `updated_by` | `UUID` | `NULL FK -> users(id)` | 最後變更管理員 |
| `updated_reason` | `VARCHAR(200)` | `NULL` | 最後變更稽核原因 |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 最後更新時間 |

#### 16. `audit_logs`（不可竄改系統與資安審計日誌表 — Append-Only）
> 嚴格對齊 `docs/SDD_SECURITY.md §4.2` JSON 結構；禁止應用程式帳號擁有 `UPDATE` / `DELETE` 權限，並嚴禁寫入明文 PII 或 Token。

| 欄位名稱 | 型別 | 約束 / 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | 事件唯一識別碼（`event_id`） |
| `tenant_id` | `UUID` | `NULL` | 相關租戶（系統級事件為 NULL） |
| `actor_user_id` | `UUID` | `NULL` | 操作者 ID |
| `actor_role` | `VARCHAR(24)` | `NOT NULL` | 操作者角色（`MERCHANT_OWNER` / `SYS_ADMIN` / `SYSTEM` / `PUBLIC`） |
| `severity` | `VARCHAR(16)` | `NOT NULL` (`INFO`, `WARN`, `CRITICAL`) | 嚴重等級 |
| `action` | `VARCHAR(64)` | `NOT NULL` | 動作代碼（如 `FINOPS_KILL_SWITCH_CHANGED`, `PII_ANONYMIZED`, `RTR_REPLAY_DETECTED`, `ORDER_BATCH_RECONCILED`） |
| `status` | `VARCHAR(16)` | `NOT NULL` (`SUCCESS`, `FAILURE`, `DENIED`) | 執行結果 |
| `resource_type` | `VARCHAR(32)` | `NOT NULL` | 資源類型（`CAMPAIGN`, `ORDER`, `FINOPS_CONFIG`, `SUBSCRIPTION`） |
| `resource_id` | `VARCHAR(64)` | `NULL` | 目標資源 ID |
| `context_json` | `JSONB` | `NOT NULL` | `{ sourceIp, userAgent, requestId, httpMethod, endpoint }` |
| `details_json` | `JSONB` | `NOT NULL DEFAULT '{}'` | 去識別化補充資訊（如變更前後狀態、稽核原因 `reason`、筆數） |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 事件時間 |
- **索引**：`INDEX idx_audit_time ON audit_logs(created_at DESC)`、`INDEX idx_audit_action ON audit_logs(action, created_at DESC)`。

---

## 5. RESTful API 規格清單（對齊 `SDD_UI.md` P01–P11）

### 5.1 統一 API 規範與錯誤封包
- **Base Path**：`/api/v1`
- **成功回應格式**：
  ```json
  { "data": { ... }, "meta": { "requestId": "req_...", "pagination": { "page": 1, "pageSize": 20, "total": 128 } } }
  ```
- **錯誤回應格式**（嚴禁包含 Stack Trace 或內部 SQL 訊息）：
  ```json
  { "error": { "code": "QUOTA_EXCEEDED", "message": "您的 AI 額度已用完，請升級方案或加購點數包", "requestId": "req_...", "details": { "savedHoursEstimate": 4.5 } } }
  ```
- **冪等性標頭（`Idempotency-Key`）**：凡涉及建單、AI 扣點呼叫、批次入單、批次核銷、建立結帳工作階段之 `POST` 請求，客戶端須於 Header 攜帶 UUIDv4 格式之 `Idempotency-Key`（Redis 快取 10 分鐘，重複請求直接回傳前次結果或 `409 IDEMPOTENCY_IN_PROGRESS`）。

### 5.2 Group A：認證與引導（對應 P01a–P01e）

| Method | Path | Auth / Role | Rate Limit | Request / Response DTO 摘要 | 關鍵錯誤碼 / Status |
| :---: | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | Public | 5 / 15m / IP | **Req**: `{ email, password, acceptedTerms: true, utmSource?, ref? }`<br>**Res (201)**: `{ userId, tenantId, email, emailVerified: false }`（同步寄送驗證信） | `400 VALIDATION_ERROR`, `409 EMAIL_EXISTS`, `429 RATE_LIMITED` |
| `POST` | `/api/v1/auth/login` | Public | 5 失敗鎖 30m | **Req**: `{ email, password }`<br>**Res (200)**: `{ accessToken, expiresIn: 900, user: { id, role, tenantId, emailVerified, onboardingCompleted } }` + Set `HttpOnly` Refresh Cookie | `401 INVALID_CREDENTIALS`, `429 ACCOUNT_LOCKED` (含 `retryAfterSeconds`) |
| `POST` | `/api/v1/auth/refresh` | Refresh Cookie | 20 / m / IP | **Req**: Cookie `hibi_rt`<br>**Res (200)**: `{ accessToken, expiresIn: 900 }` + 輪替新 `hibi_rt` Cookie | `401 TOKEN_INVALID_OR_REPLAYED`（重放時全會話吊銷） |
| `POST` | `/api/v1/auth/logout` | Auth | 30 / m | **Res (204)**: 吊銷當前 Refresh Token Family 並清除 Cookie | `401 UNAUTHORIZED` |
| `POST` | `/api/v1/auth/verify-email` | Public | 10 / m / IP | **Req**: `{ token }`<br>**Res (200)**: `{ emailVerified: true }` | `400 VERIFY_TOKEN_EXPIRED` |
| `POST` | `/api/v1/auth/resend-verification` | Auth | 1 / 60s / User | **Res (200)**: `{ cooldownSeconds: 60 }` | `429 COOLDOWN_ACTIVE` |
| `POST` | `/api/v1/onboarding` | `MERCHANT_OWNER` | 10 / m | **Req**: `{ merchantName, contactHandle?, paymentInstructions?, defaultShippingFeeTwd?, defaultFreeShippingTwd? }`<br>**Res (200)**: `{ tenant }` | `400 VALIDATION_ERROR` |

### 5.3 Group B：工作台總覽與商家設定（對應 P02, P10）

| Method | Path | Auth / Role | Rate Limit | Request / Response DTO 摘要 | 關鍵錯誤碼 / Status |
| :---: | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/dashboard/summary` | `MERCHANT_*` | 60 / m | **Res (200)**: `{ summary: { totalOrders, estimatedRevenueTwd, reconciledRevenueTwd, pendingCollectionTwd }, quota: { planTier, aiUsed, aiLimit, addonCredits, activeCampaigns, campaignLimit, monthlyOrders, monthlyOrderLimit }, subscriptionStatus, gracePeriodEndsAt?, finopsMode, activeCampaignList[] }` | `401 UNAUTHORIZED` |
| `GET` | `/api/v1/settings` | `MERCHANT_OWNER` | 60 / m | **Res (200)**: `{ merchantName, contactHandle, paymentInstructions, defaultShippingFeeTwd, defaultFreeShippingTwd, hideBranding, canHideBranding, closedCampaignsForCleanup[] }` | `403 FORBIDDEN` |
| `PATCH` | `/api/v1/settings` | `MERCHANT_OWNER` | 20 / m | **Req**: `{ merchantName?, contactHandle?, paymentInstructions?, defaultShippingFeeTwd?, defaultFreeShippingTwd?, hideBranding? }`<br>**Res (200)**: `{ tenant }` | `403 PLAN_UPGRADE_REQUIRED`（非 Pro 啟用 `hideBranding`） |
| `POST` | `/api/v1/settings/change-password` | `MERCHANT_*` | 5 / 15m | **Req**: `{ currentPassword, newPassword }`<br>**Res (200)**: `{ changed: true }`（同步吊銷其他裝置 Refresh Tokens） | `400 INVALID_CURRENT_PASSWORD`, `400 WEAK_PASSWORD` |
| `POST` | `/api/v1/privacy/campaigns/:id/anonymize` | `MERCHANT_OWNER` | 10 / m | **Req**: `{ confirmKeyword: "CONFIRM" }`<br>**Res (200)**: `{ campaignId, anonymizedOrderCount, anonymizedAt }` | `400 CAMPAIGN_NOT_CLOSED`, `403 FORBIDDEN` |

### 5.4 Group C：開團活動管理（對應 P05a–P05c）

| Method | Path | Auth / Role | Rate Limit | Request / Response DTO 摘要 | 關鍵錯誤碼 / Status |
| :---: | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/campaigns` | `MERCHANT_*` | 60 / m | **Query**: `?status=OPEN\|CLOSED\|DRAFT&page=1&pageSize=20`<br>**Res (200)**: `{ items: [{ id, slug, title, status, closesAt, orderCount, pendingReconcileCount }], meta }` | `401 UNAUTHORIZED` |
| `POST` | `/api/v1/campaigns` | `MERCHANT_*` | 20 / m | **Header**: `Idempotency-Key`<br>**Req**: `{ title, slug?, description?, closesAt?, shippingFeeTwd, freeShippingThresholdTwd?, paymentInstructionsOverride?, items: [{ name, priceTwd, variants[], stockLimit? }] }`<br>**Res (201)**: `{ campaign }` | `402 CAMPAIGN_LIMIT_EXCEEDED`, `409 SLUG_TAKEN` |
| `GET` | `/api/v1/campaigns/:id` | `MERCHANT_*` | 60 / m | **Res (200)**: `{ campaign, items[], stats: { totalOrders, paidCount, pendingCount, discrepancyCount } }` | `403 FORBIDDEN` / `404 NOT_FOUND` |
| `PATCH` | `/api/v1/campaigns/:id` | `MERCHANT_*` | 30 / m | **Req**: 更新標題、結單狀態（`OPEN`/`CLOSED`）、運費與品項<br>**Res (200)**: `{ campaign }` | `409 SLUG_TAKEN`, `404 NOT_FOUND` |
| `GET` | `/api/v1/campaigns/:id/orders` | `MERCHANT_*` | 60 / m | **Query**: `?status=&q=&page=1&pageSize=50`<br>**Res (200)**: `{ items: [{ id, orderNumber, buyerNickname, buyerPhoneMasked, totalAmountTwd, status, accountLast5?, createdAt }] }` | `404 NOT_FOUND` |

### 5.5 Group D：公開免登入開團下單與匯款回報（對應 P03, P04）

| Method | Path | Auth / Role | Rate Limit | Request / Response DTO 摘要 | 關鍵錯誤碼 / Status |
| :---: | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/public/campaigns/:slug` | Public | 120 / m / IP | **Res (200)**: `{ merchantName, contactHandle, showBranding, campaign: { title, status, closesAt, shippingFeeTwd, freeShippingThresholdTwd, items: [{ id, name, priceTwd, variants, remainingStock }] } }` | `404 CAMPAIGN_NOT_FOUND` |
| `POST` | `/api/v1/public/campaigns/:slug/orders` | Public | 10 / m / IP | **Header**: `Idempotency-Key`<br>**Req**: `{ items: [{ campaignItemId, variant?, quantity }], buyerNickname, buyerName?, buyerPhone, deliveryInfo, buyerNote?, acceptedPrivacy: true }`<br>**Res (201)**: `{ orderNumber, orderToken, totalAmountTwd, subtotalTwd, shippingFeeTwd }` | `400 CAMPAIGN_CLOSED`, `409 OUT_OF_STOCK`（含最新 `remainingStock`）, `404 CAMPAIGN_NOT_FOUND` |
| `GET` | `/api/v1/public/orders/:orderToken` | Public (Token) | 60 / m / IP | **Res (200)**: `{ orderNumber, campaignTitle, merchantName, showBranding, status, items[], subtotalTwd, shippingFeeTwd, totalAmountTwd, buyerNickname, buyerPhoneMasked, paymentInstructions, paymentReport?, discrepancyNote? }` | `404 ORDER_NOT_FOUND`（統一 404 防列舉） |
| `POST` | `/api/v1/public/orders/:orderToken/payment-report` | Public (Token) | 10 / m / IP | **Header**: `Idempotency-Key`<br>**Req**: `{ transferDate, reportedAmountTwd, accountLast5 }`（`accountLast5` 嚴格 `^\d{5}$`）<br>**Res (200)**: `{ status: "REPORTED", paymentReport }` | `400 INVALID_LAST5`, `409 ORDER_ALREADY_PAID`, `409 REVISION_LIMIT_EXCEEDED`, `404 ORDER_NOT_FOUND` |

### 5.6 Group E：AI 工作室與 LINE `+1` 喊單解析（對應 P06, P07）

| Method | Path | Auth / Role | Rate Limit | Request / Response DTO 摘要 | 關鍵錯誤碼 / Status |
| :---: | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/ai/copywriting` | `MERCHANT_*` | 依方案 L2 | **Header**: `Idempotency-Key`<br>**Req**: `{ productName, priceAndSpecs, sellingPoints, channels: ("LINE"\|"IG_FB"\|"SHOPEE")[], tone: "FRIENDLY"\|"PROFESSIONAL"\|"CONCISE" }`（總字數 ≤ 1,500）<br>**Res (200)**: `{ generationId, outputs: { LINE?, IG_FB?, SHOPEE? }, remainingQuota: { plan, addon } }` | `402 QUOTA_EXCEEDED`, `403 EMAIL_NOT_VERIFIED`, `503 FINOPS_FREE_PAUSED`, `503 FINOPS_GLOBAL_PAUSED`, `504 AI_TIMEOUT_NO_CHARGE` |
| `POST` | `/api/v1/ai/cs-reply` | `MERCHANT_*` | 依方案 L2 | **Header**: `Idempotency-Key`<br>**Req**: `{ buyerQuestion, storeRules?, tone }`（總字數 ≤ 1,500）<br>**Res (200)**: `{ generationId, replyText, remainingQuota }` | 同上 |
| `GET` | `/api/v1/ai/history` | `MERCHANT_*` | 60 / m | **Query**: `?limit=30`<br>**Res (200)**: `{ items: [{ id, featureType, inputSummary, outputJson, createdAt }] }` | `401 UNAUTHORIZED` |
| `POST` | `/api/v1/campaigns/:id/parse-line` | `MERCHANT_*` | 依方案 L2 | **Header**: `Idempotency-Key`<br>**Req**: `{ rawChatText }`（≤ 4,000 字）<br>**Res (200)**: `{ generationId, parsedEntries: [{ rawLine, buyerNickname, matchedItemId, variant, quantity, unitPriceTwd, subtotalTwd, confidence, reason }], unparsedLines[], remainingQuota }` | 同上（**逾時或失敗零扣點**） |
| `POST` | `/api/v1/campaigns/:id/orders/batch` | `MERCHANT_*` | 20 / m | **Header**: `Idempotency-Key`<br>**Req**: `{ generationId?, entries: [{ buyerNickname, campaignItemId, variant?, quantity }] }`<br>**Res (201)**: `{ createdCount, orders: [{ id, orderNumber, orderToken, totalAmountTwd }] }` | `409 OUT_OF_STOCK`, `400 VALIDATION_ERROR` |

### 5.7 Group F：末五碼智慧對帳與催款（對應 P08）

| Method | Path | Auth / Role | Rate Limit | Request / Response DTO 摘要 | 關鍵錯誤碼 / Status |
| :---: | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/campaigns/:id/reconcile/match` | `MERCHANT_*` | 20 / m | **Req**: `multipart/form-data`（CSV ≤ 2MB）或 JSON `{ rawStatementText }`（≤ 20,000 字）；**純記憶體解析不落地**<br>**Res (200)**: `{ matched: [...], discrepancy: [{ orderId, reasonCode, diffTwd?, ... }], pendingPayment: [{ orderId, isOverdue48h, reminderText, ... }] }` | `400 INVALID_STATEMENT_FORMAT`, `413 PAYLOAD_TOO_LARGE` |
| `POST` | `/api/v1/campaigns/:id/reconcile/confirm` | `MERCHANT_*` | 20 / m | **Header**: `Idempotency-Key`<br>**Req**: `{ orderIds: UUID[], forceOverride?: boolean, overrideReason?: string }`<br>**Res (200)**: `{ reconciledCount, totalReconciledTwd }` | `400 OVERRIDE_REASON_REQUIRED`, `409 ORDER_STATUS_CONFLICT` |
| `PATCH` | `/api/v1/campaigns/:id/orders/:orderId/discrepancy` | `MERCHANT_*` | 30 / m | **Req**: `{ discrepancyNote }`<br>**Res (200)**: `{ orderId, status: "DISCREPANCY", discrepancyNote }` | `404 NOT_FOUND` |

### 5.8 Group G：訂閱計費、加值包與金流 Webhook（對應 P09a–P09b）

| Method | Path | Auth / Role | Rate Limit | Request / Response DTO 摘要 | 關鍵錯誤碼 / Status |
| :---: | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/billing/overview` | `MERCHANT_OWNER` | 60 / m | **Res (200)**: `{ subscription, quota, earlyBirdRemaining, transactions[] }` | `403 FORBIDDEN` |
| `POST` | `/api/v1/billing/checkout` | `MERCHANT_OWNER` | 10 / m | **Header**: `Idempotency-Key`<br>**Req**: `{ itemType: "STARTER_MONTHLY"\|"STARTER_YEARLY"\|"PRO_MONTHLY"\|"PRO_YEARLY"\|"EARLY_BIRD_YEARLY"\|"ADDON_200" }`<br>**Res (200)**: `{ checkoutUrl, transactionId }` | `409 EARLY_BIRD_SOLD_OUT`, `502 PAYMENT_PROVIDER_ERROR` |
| `GET` | `/api/v1/billing/checkout/:transactionId/status` | `MERCHANT_OWNER` | 60 / m | **Res (200)**: `{ status: "PENDING"\|"PAID"\|"FAILED", updatedQuota?, subscription? }`（供 P09b 最長 15 秒輪詢） | `404 NOT_FOUND` |
| `POST` | `/api/v1/webhooks/payments/:provider` | Signature Auth | 無（金流 IP） | **Req**: Raw Body + 供應商簽章 Header（如 `Stripe-Signature`）<br>**Res (200)**: `{ received: true, deduplicated: boolean }` | `400 INVALID_SIGNATURE` |

### 5.9 Group H：`SYS_ADMIN` 百萬償債毛利與 FinOps 熔斷監控台（對應 P11）

| Method | Path | Auth / Role | Rate Limit | Request / Response DTO 摘要 | 關鍵錯誤碼 / Status |
| :---: | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/finops/overview` | `SYS_ADMIN` | 60 / m | **Res (200)**: `{ debtProgress: { targetTwd, cumulativeNetProfitTwd, percent }, financial: { mrrTwd, paidTenants: { starter, pro, earlyBird }, grossMarginPercent }, aiCostToday: { usd, twd, dailyWarnCapUsd, dailyEmergencyCapUsd }, killSwitchMode, topTenantsToday: [{ tenantId, planTier, callCount, costUsd, isThrottled }] }`（**零買家/賣家 PII**） | `403 FORBIDDEN` |
| `PATCH` | `/api/v1/admin/finops/config` | `SYS_ADMIN` | 10 / m | **Req**: `{ killSwitchMode?, dailyWarnCapUsd?, dailyEmergencyCapUsd?, confirmKeyword: "CONFIRM", reason }`（`reason` 必填 5–200 字）<br>**Res (200)**: `{ config, auditEventId }`（立即失效 Redis 快取） | `400 CONFIRM_KEYWORD_INVALID`, `403 FORBIDDEN` |
| `POST` | `/api/v1/admin/finops/tenants/:tenantId/throttle` | `SYS_ADMIN` | 20 / m | **Req**: `{ durationMinutes, reason }`<br>**Res (200)**: `{ tenantId, aiThrottledUntil }` | `403 FORBIDDEN`, `404 NOT_FOUND` |

---

## 6. 關鍵業務流程時序圖（Sequence Diagrams）

### 6.1 流程一：公開免登入下單＋原子扣庫存＋高熵 `orderToken` 產生（P03 → P04）

```mermaid
sequenceDiagram
    actor Buyer as 買家 (LINE 瀏覽器)
    participant API as Order API (/public/campaigns/:slug/orders)
    participant PG as PostgreSQL (Prisma Transaction)
    participant Crypto as AES-256-GCM / CSPRNG

    Buyer->>API: POST 下單請求 (含 Idempotency-Key, items, buyerPhone, acceptedPrivacy=true)
    API->>API: Zod 嚴格驗證格式 (台灣手機 ^09\d{8}$)
    API->>PG: BEGIN TRANSACTION
    PG-->>API: 讀取 Campaign 與最新單價 (確認 status=OPEN 且未過期)
    API->>PG: 依 item_id ASC 執行原子條件更新 stock_used + qty <= stock_limit
    alt 任一品項庫存不足
        PG-->>API: 影響 0 列
        API->>PG: ROLLBACK
        API-->>Buyer: 409 OUT_OF_STOCK (回傳最新 remainingStock)
    else 庫存扣減成功
        API->>API: 後端重算 subtotal, shippingFee, totalAmountTwd
        API->>Crypto: 產生 144-bit 高熵 orderToken 與 SHA-256 hash
        API->>Crypto: AES-256-GCM 加密 buyerName / buyerPhone / deliveryInfo + 產生手機遮罩
        API->>PG: INSERT orders + order_items
        API->>PG: COMMIT
        API-->>Buyer: 201 Created { orderNumber, orderToken, totalAmountTwd }
        Buyer->>Buyer: 導向 /o/{orderToken} 檢視訂單與收款指引
    end
```

### 6.2 流程二：AI 喊單解析／文案生成＋FinOps 三層預檢＋逾時零扣點（P06 / P07）

```mermaid
sequenceDiagram
    actor Merchant as 賣家
    participant API as AI Controller
    participant FinOps as FinOps Guard (Redis + Config)
    participant Quota as Quota Ledger (PG)
    participant LLM as LLM Adapter (Gemini Flash / Fallback)

    Merchant->>API: POST /api/v1/campaigns/:id/parse-line (Idempotency-Key)
    API->>API: L1 預檢：Zod 驗證輸入 <= 4,000 字
    API->>FinOps: L3 預檢：檢查 killSwitchMode (NORMAL / PAUSE_FREE / GLOBAL_PAUSE)
    alt 觸發全域或免費版熔斷
        FinOps-->>API: 拒絕 (503 FINOPS_FREE_PAUSED / FINOPS_GLOBAL_PAUSED)
        API-->>Merchant: 503 友善降級提示 (開團與手動對帳不受影響)
    end
    API->>FinOps: L2 預檢：檢查 Email 已驗證、Rate Limit、單戶未限流、Redis 併發鎖 (ai_inflight)
    API->>Quota: 唯讀預檢 plan_ai_remaining + addon_ai_remaining >= 1
    alt 配額歸零
        Quota-->>API: 402 QUOTA_EXCEEDED
        API-->>Merchant: 402 彈出 PaywallModal
    end
    API->>LLM: 組合 XML Nonce 隔離 Prompt + JSON Schema (Timeout 25s)
    alt LLM 逾時 (>25s) / 5xx / Zod 輸出驗證失敗
        LLM-->>API: Error / Timeout
        API->>PG: 記錄 ai_generations (status=TIMEOUT/FAILED)
        API->>FinOps: 釋放 ai_inflight 鎖 (不扣任何配額!)
        API-->>Merchant: 504 AI_TIMEOUT_NO_CHARGE (提示未扣點，保留原輸入)
    else LLM 回傳合法結構化 JSON
        LLM-->>API: Parsed JSON + Token Usage
        API->>Quota: BEGIN TX: SELECT FOR UPDATE quota_balances -> 優先扣 plan 再扣 addon -> INSERT quota_ledger (-1) + INSERT ai_generations (SUCCESS) -> COMMIT
        API->>FinOps: Redis INCRBYFLOAT 今日累計成本 USD (若達閾值自動切換 Kill-Switch 並寄告警信)
        API->>FinOps: 釋放 ai_inflight 鎖
        API-->>Merchant: 200 OK { parsedEntries[], remainingQuota }
    end
```

### 6.3 流程三：金流 Webhook 驗簽＋冪等性入帳（P09）

```mermaid
sequenceDiagram
    participant Provider as 金流供應商 (Stripe / ECPay)
    participant WH as Webhook Endpoint (/webhooks/payments/:provider)
    participant PG as PostgreSQL (ACID Transaction)
    participant Mail as Resend Email

    Provider->>WH: POST Signed Webhook Event (Raw Body + Signature)
    WH->>WH: 驗證 HMAC-SHA256 / CheckMacValue 簽章
    alt 簽章無效
        WH-->>Provider: 400 INVALID_SIGNATURE (記錄 WARN 審計日誌)
    else 簽章通過
        WH->>PG: BEGIN TRANSACTION
        WH->>PG: INSERT INTO webhook_events (provider, provider_event_id) ON CONFLICT DO NOTHING
        alt 事件已存在 (重送)
            PG-->>WH: 影響 0 列
            WH->>PG: ROLLBACK
            WH-->>Provider: 200 OK { received: true, deduplicated: true }
        else 首次處理事件
            WH->>PG: 更新 billing_transactions (PAID + 收據編號)
            WH->>PG: 更新 subscriptions (ACTIVE + 週期) 或增加 quota_balances.addon_ai_remaining
            WH->>PG: INSERT quota_ledger (+額度, idempotency_key=event_id)
            WH->>PG: UPDATE webhook_events SET processing_status='PROCESSED'
            WH->>PG: INSERT audit_logs (SUBSCRIPTION_ACTIVATED)
            WH->>PG: COMMIT
            WH-->>Mail: 非同步寄送收據確認信
            WH-->>Provider: 200 OK { received: true, deduplicated: false }
        end
    end
```

### 6.4 流程四：`SYS_ADMIN` 熔斷開關切換＋稽核寫入（P11）

```mermaid
sequenceDiagram
    actor Admin as SYS_ADMIN
    participant API as Admin FinOps API
    participant PG as PostgreSQL
    participant Redis as Upstash Redis

    Admin->>API: PATCH /api/v1/admin/finops/config { killSwitchMode: "PAUSE_FREE", confirmKeyword: "CONFIRM", reason: "..." }
    API->>API: 驗證 role === 'SYS_ADMIN' + confirmKeyword === 'CONFIRM' + reason 長度 5-200
    API->>PG: BEGIN TRANSACTION
    API->>PG: UPDATE finops_config SET kill_switch_mode='PAUSE_FREE', updated_by=adminId, updated_reason=reason WHERE id=1
    API->>PG: INSERT audit_logs (severity='CRITICAL', action='FINOPS_KILL_SWITCH_CHANGED', details={ before, after, reason })
    API->>PG: COMMIT
    API->>Redis: DEL finops:config:cache (全站 1 秒內即時生效)
    API-->>Admin: 200 OK { config, auditEventId }
```

---

## 7. 非功能性設計、可觀測性與雲端成本控管

### 7.1 結構化日誌與零 PII 外洩策略
- **日誌框架**：採用 **Pino** 輸出單行結構化 JSON 日誌，所有 HTTP 請求於 Middleware 層注入 `X-Request-Id`（UUIDv4）貫穿全鏈路。
- **強制 Redaction 清單**：Pino `redact` 規則全域遮蔽 `*.password`、`*.passwordHash`、`*.token`、`*.accessToken`、`*.refreshToken`、`*.buyerPhone`、`*.buyerName`、`*.deliveryInfo`、`*.rawStatementText`、`req.headers.authorization`、`req.headers.cookie`。
- **錯誤處理邊界**：全域 Error Handler 捕捉未知例外後，僅將詳細 Stack Trace 寫入內部日誌（含 `requestId`），回傳前端統一為 `500 INTERNAL_SERVER_ERROR` 與 `requestId`，**嚴禁暴露內部堆疊、ORM 訊息或資料庫結構**。

### 7.2 全域錯誤代碼體系（對齊 `SDD_UI.md §5.1`）

| HTTP Status | 錯誤代碼（`error.code`） | 觸發情境與前端對應處理 |
| :---: | :--- | :--- |
| `400` | `VALIDATION_ERROR` / `INVALID_LAST5` / `CAMPAIGN_CLOSED` | Zod 欄位檢核失敗、末五碼格式不符、已結單活動嘗試下單 |
| `401` | `UNAUTHORIZED` / `TOKEN_INVALID_OR_REPLAYED` | Access Token 過期或 RTR 重放吊銷；前端靜默 Refresh 一次失敗即導登入 |
| `402` | `QUOTA_EXCEEDED` / `CAMPAIGN_LIMIT_EXCEEDED` | 用戶 AI 額度歸零或開團達上限；觸發 `PaywallModal` |
| `403` | `FORBIDDEN` / `EMAIL_NOT_VERIFIED` / `PLAN_UPGRADE_REQUIRED` | 角色無權限、越權存取（不透露資源存在與否）、未驗證信箱呼叫 AI |
| `404` | `NOT_FOUND` / `CAMPAIGN_NOT_FOUND` / `ORDER_NOT_FOUND` | 查無資源或無效高熵 Token（統一 404 防列舉） |
| `409` | `OUT_OF_STOCK` / `SLUG_TAKEN` / `EARLY_BIRD_SOLD_OUT` | 庫存原子扣減失敗、開團短碼重複、早鳥名額額滿 |
| `429` | `RATE_LIMITED` / `ACCOUNT_LOCKED` | 觸發 IP/帳號限流或 5 次登入失敗鎖定 30 分鐘 |
| `503` | `FINOPS_FREE_PAUSED` / `FINOPS_GLOBAL_PAUSED` | FinOps L3 熔斷啟動，僅降級 AI 端點，核心下單與對帳維持可用 |
| `504` | `AI_TIMEOUT_NO_CHARGE` | LLM 超過 25 秒逾時或結構驗證失敗，保證未扣除任何配額 |

### 7.3 備份、災難復原與資料留存
- **資料庫備份**：Supabase 每日自動快照備份（RPO ≤ 24 小時，成長期升級 Pro 啟用 Point-in-Time Recovery 使 RPO ≤ 5 分鐘）；RTO 目標 ≤ 2 小時。
- **審計日誌留存**：`audit_logs` 每日排程增量匯出至啟用 Object Lock（WORM）之低成本物件儲存（Cloudflare R2 Free Tier 10GB 免費），滿足熱儲存 6 個月、冷儲存 3 年合規要求。
- **過期買家個資自動清理**：每日 UTC 18:00（台北時間 02:00）Cron 掃描 `status = 'CLOSED' AND updated_at < NOW() - INTERVAL '180 days' AND pii_anonymized_at IS NULL` 之活動自動執行匿名化。

### 7.4 月度雲端與 AI 成本上限估算（驗證毛利率 > 85%）

| 成長階段 | 付費用戶數 | 預估月營收（MRR） | 雲端固定成本（Vercel + Supabase + Redis + Email） | AI API 變動成本（估 3.5% MRR） | 金流手續費（3.2% MRR） | 預估平台毛利率 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **MVP 啟動期** | 0–50 戶 | NT$0–NT$47,500 | **NT$0–NT$600**（全 Free Tier + 網域） | NT$0–NT$1,660 | NT$0–NT$1,520 | **> 92%** |
| **PMF 成長期** | 51–150 戶 | NT$48,450–NT$142,500 | **NT$2,100**（Vercel Pro + Supabase Pro + Upstash） | NT$1,700–NT$4,990 | NT$1,550–NT$4,560 | **> 91%** |
| **百萬達標期** | 151–300 戶 | NT$143,450–NT$285,000 | **NT$3,800**（含 Resend Pro + 擴充運算） | NT$5,020–NT$9,975 | NT$4,590–NT$9,120 | **> 91%** |

> 即使將備援與稅務準備金計入，全階段平台毛利率皆遠高於 `PRD.md` 設定之 **85% 底線**，且 0 付費用戶時月固定帳單近乎 NT$0，完全符合主人零初期資本的剛性前提。

---

## 8. 跨文件一致性自檢表（Spec Alignment Checklist）

- [x] **對齊 `PRD.md`**：涵蓋 M1–M5 全部 P0 模組、定價方案（Free / Starter / Pro / 早鳥 30 名 / NT$290 加值包）、零二清合規、三層 FinOps 硬上限、毛利率 > 85%。
- [x] **對齊 `docs/SDD_UI.md`**：完整覆蓋 P01–P11 所有 11 個核心頁面所需之 API 端點、表單欄位、四態錯誤碼（`QUOTA_EXCEEDED`, `FINOPS_FREE_PAUSED`, `FINOPS_GLOBAL_PAUSED`, `AI_TIMEOUT_NO_CHARGE`）、`SYS_ADMIN` 二次確認詞 `CONFIRM` 與稽核原因。
- [x] **對齊 `AGENTS.md §5` 與 `docs/SDD_SECURITY.md`**：JWT 15m + Refresh 7d (HttpOnly/Secure/SameSite=Strict + RTR)、Argon2id + ≥12 碼密碼、5 次失敗鎖 30m、全表 `tenant_id` 隔離防 IDOR、高熵 144-bit `orderToken`、買家 PII AES-256-GCM 欄位加密與遮罩、嚴禁儲存完整銀行帳號、Append-Only 審計日誌。
