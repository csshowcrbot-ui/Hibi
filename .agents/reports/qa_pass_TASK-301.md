# TASK-301 後端 QA 與資安驗收通過報告

- **任務編號**：TASK-301
- **執行角色**：`qa-backend`（後端 QA 與資安測試工程師）
- **驗收結果**：**PASS（通過）**
- **測試時間**：2026-12-04 21:31:46 (+08:00)
- **測試統計**：**8 / 8 測試檔通過、44 / 44 測試案例通過、0 失敗、0 略過**；全專案 `tsc --noEmit` 退出碼 `0`（零型別錯誤）

---

## 一、資安控制項（SEC-01 至 SEC-12）與測試覆蓋矩陣

| 測試檔案 | 對應控制項 | 涵蓋模組與 API 端點 | 案例數 | 結果 |
| --- | --- | --- | :---: | :---: |
| `tests/backend/auth.test.ts` | SEC-01, SEC-02 | `src/lib/auth.ts`（密碼強度 >=12 碼含大小寫數字特殊符號、JWT 簽發／驗證／零 PII、RBAC 角色與多租戶隔離、Refresh Token Cookie 安全屬性） | 8 | PASS |
| `tests/backend/crypto.test.ts` | SEC-03, SEC-06 | `src/lib/crypto.ts`（AES-256-GCM 欄位級 PII 加密、獨立 96-bit IV、AAD 跨列防竄改、v1/v2 金鑰輪替相容、>=144-bit 高熵 `orderToken` + SHA-256、Argon2id 雜湊、常數時間比對、PII 遮罩） | 7 | PASS |
| `tests/backend/reconcile.test.ts` | SEC-04, SEC-05 | `src/lib/reconcile.ts`、`POST /api/v1/public/orders/[orderToken]/payment-report`、`POST /api/v1/campaigns/[id]/reconcile/match`（嚴格 `^\d{5}$` 拒絕完整銀行帳號、魔數／Null Byte 防禦、三態對帳 `MATCHED`/`DISCREPANCY`/`PENDING_PAYMENT`、零磁碟落地 Spy 驗證） | 6 | PASS |
| `tests/backend/llm.test.ts` | SEC-07, SEC-08 | `src/lib/llm.ts`（64-bit XML Nonce 邊界隔離與尖括號中和、1500/4000 字元上限攔截、Zod 輸出白名單驗證、LINE 喊單商品 UUID 白名單與 DB 權威計價） | 5 | PASS |
| `tests/backend/finops.test.ts` | SEC-09, SEC-10 | `src/lib/finops.ts`、`POST /api/v1/ai/copywriting`、`PATCH /api/v1/admin/finops/config`、`POST /api/v1/admin/finops/tenants/[tenantId]/throttle`、`GET /api/v1/admin/finops/overview`（三層熔斷 `NORMAL`/`PAUSE_FREE`/`GLOBAL_PAUSE`、日成本自動熔斷、併發鎖、AI 失敗 504 零扣點、`SYS_ADMIN` 權限與 `CONFIRM` 關鍵字驗證） | 9 | PASS |
| `tests/backend/billing.test.ts` | SEC-11 | `src/lib/billing.ts`、`POST /api/v1/webhooks/payments/[provider]`（後端權威定價常數表、Stripe Raw Body HMAC-SHA256 驗簽、300 秒防重放、驗簽失敗審計日誌、`webhook_events` 冪等去重） | 5 | PASS |
| `tests/backend/cron-anonymize.test.ts` | SEC-12 | `POST /api/v1/cron/anonymize`（強制 `Authorization: Bearer <CRON_SECRET>` 常數時間比對，缺失或錯誤一律回 401 且不執行匿名化） | 2 | PASS |
| `tests/backend/logger.test.ts` | SEC-12 | `src/lib/logger.ts`（Pino Redaction 驗證：頂層／巢狀／HTTP Header 之密碼、JWT、Cookie、買家 PII、完整帳號、原始對帳與聊天內容全面遮罩為 `[REDACTED]`） | 2 | PASS |
| **合計** | **SEC-01 ~ SEC-12** | **後端核心函式庫與關鍵資安 API 端點** | **44** | **PASS** |

---

## 二、QA 期間發現並完成修復回歸之缺陷

於靜態檢核與 `tsc --noEmit` 階段發現 `src/app/api/v1/admin/finops/overview/route.ts` 兩項後端缺陷，已依規範於公佈欄 `#6` 回報 `@coordinator`，並由 `be-fixer` 於 `#8` 完成修復，本套件已補入回歸測試驗證通過：

1. **Prisma Model 名稱錯誤（L48）**：原程式碼呼叫不存在的 `prisma.paymentTransaction.aggregate(...)`，已修正為對齊 `prisma/schema.prisma` 的 `prisma.billingTransaction.aggregate(...)`。
2. **早鳥計費週期常數不一致（L98）**：原程式碼比對 `sub.billingCycle === 'ANNUAL_EARLY_BIRD'`，與 `src/lib/billing.ts` 及契約的 `'EARLY_BIRD'` 不符，已修正為 `'EARLY_BIRD'` 並通過回歸測試驗證 MRR 與早鳥數統計正確。

---

## 三、真實終端機執行輸出

### 1. TypeScript 全專案型別檢查
```text
> node .\node_modules\typescript\bin\tsc --noEmit
Command exited with code 0.
(No output from the command.)
```

### 2. Vitest 後端資安與整合自動化測試（44/44 PASS）
```text
> node .\node_modules\vitest\vitest.mjs run --config tests/backend/vitest.config.ts --reporter=verbose

Created At: 2026-12-04T21:31:39+08:00
Completed At: 2026-12-04T21:31:46+08:00
Command exited with code 0.

 RUN  v3.2.7 C:/AI TOOLS/Hibi

 ✓ tests/backend/crypto.test.ts > SEC-03 / SEC-06：AES-256-GCM 欄位級加密、金鑰輪替與高熵 Token（src/lib/crypto.ts） > 應使用 AES-256-GCM 加密 PII 並產出 v1:<iv>:<tag>:<cipher> 格式且每次產生獨立隨機 IV 16ms
 ✓ tests/backend/crypto.test.ts > SEC-03 / SEC-06：AES-256-GCM 欄位級加密、金鑰輪替與高熵 Token（src/lib/crypto.ts） > AAD 不符、跨列密文置換或 Auth Tag／密文遭竄改時，解密必須失敗 6ms
 ✓ tests/backend/crypto.test.ts > SEC-03 / SEC-06：AES-256-GCM 欄位級加密、金鑰輪替與高熵 Token（src/lib/crypto.ts） > 金鑰輪替至 v2 後，應以 v2 加密新資料並向下相容解密舊 v1 密文 3ms
 ✓ tests/backend/crypto.test.ts > SEC-03 / SEC-06：AES-256-GCM 欄位級加密、金鑰輪替與高熵 Token（src/lib/crypto.ts） > 高熵 orderToken 應達 >=144-bit（24 字元 base64url）且 SHA-256 雜湊為 64 碼十六進位 15ms
 ✓ tests/backend/crypto.test.ts > SEC-03 / SEC-06：AES-256-GCM 欄位級加密、金鑰輪替與高熵 Token（src/lib/crypto.ts） > timingSafeCompare 應正確比對相等與不相等字串（含不同長度） 1ms
 ✓ tests/backend/logger.test.ts > SEC-12：Pino 日誌敏感欄位遮罩（Redaction）防外洩 PII／Token（src/lib/logger.ts） > LOGGER_REDACT_PATHS 應涵蓋所有核心 PII、密碼、Token、帳號與原始明細／對話欄位 8ms
 ✓ tests/backend/logger.test.ts > SEC-12：Pino 日誌敏感欄位遮罩（Redaction）防外洩 PII／Token（src/lib/logger.ts） > 實際寫入含 PII、密碼、JWT、Cookie 與網銀明細之日誌時，輸出絕不可外洩任何明文 9ms
 ✓ tests/backend/crypto.test.ts > SEC-03 / SEC-06：AES-256-GCM 欄位級加密、金鑰輪替與高熵 Token（src/lib/crypto.ts） > Argon2id 密碼雜湊應產出 $argon2id$ 並正確驗證真偽密碼 543ms
 ✓ tests/backend/crypto.test.ts > SEC-03 / SEC-06：AES-256-GCM 欄位級加密、金鑰輪替與高熵 Token（src/lib/crypto.ts） > PII 遮罩函式應正確遮蔽姓名、台灣手機與 Email 7ms
 ✓ tests/backend/llm.test.ts > SEC-07 / SEC-08：XML Nonce Prompt 隔離、字元上限與 Zod 輸出白名單驗證（src/lib/llm.ts） > generatePromptNonce 與 wrapUntrustedInput 應產生 64-bit Nonce 並中和所有尖括號防標籤逃逸 3ms
 ✓ tests/backend/llm.test.ts > SEC-07 / SEC-08：XML Nonce Prompt 隔離、字元上限與 Zod 輸出白名單驗證（src/lib/llm.ts） > 三種 AI 服務皆應強制攔截超過字元上限之輸入並拋出 400 VALIDATION_ERROR 6ms
 ✓ tests/backend/llm.test.ts > SEC-07 / SEC-08：XML Nonce Prompt 隔離、字元上限與 Zod 輸出白名單驗證（src/lib/llm.ts） > 實際呼叫 LLM 時應將不可信輸入包裹於隨機 Nonce 標籤，並過濾未請求之輸出通路 3ms
 ✓ tests/backend/llm.test.ts > SEC-07 / SEC-08：XML Nonce Prompt 隔離、字元上限與 Zod 輸出白名單驗證（src/lib/llm.ts） > LLM 回傳不符合 Zod 白名單 Schema 時應拋出 LlmExecutionError(SCHEMA_ERROR) 3ms
 ✓ tests/backend/llm.test.ts > SEC-07 / SEC-08：XML Nonce Prompt 隔離、字元上限與 Zod 輸出白名單驗證（src/lib/llm.ts） > LINE 喊單解析應實施後端商品白名單與權威計價，防範 LLM 幻覺 UUID 與金額竄改 4ms
 ✓ tests/backend/auth.test.ts > SEC-01 / SEC-02：密碼強度、JWT 簽發驗證與 RBAC／跨租戶權限檢查（src/lib/auth.ts） > 密碼強度政策（>=12 碼且含大小寫、數字與特殊符號） > 合法強密碼應通過驗證 4ms
 ✓ tests/backend/auth.test.ts > SEC-01 / SEC-02：密碼強度、JWT 簽發驗證與 RBAC／跨租戶權限檢查（src/lib/auth.ts） > 密碼強度政策（>=12 碼且含大小寫、數字與特殊符號） > 不符合強度要求之弱密碼應一律拒絕並拋出 400 WEAK_PASSWORD 2ms
 ✓ tests/backend/auth.test.ts > SEC-01 / SEC-02：密碼強度、JWT 簽發驗證與 RBAC／跨租戶權限檢查（src/lib/auth.ts） > JWT Access Token 簽發、驗證與零 PII 規範 > 簽發之 JWT Payload 應僅含最小權限欄位且嚴禁夾帶任何 PII 15ms
 ✓ tests/backend/auth.test.ts > SEC-01 / SEC-02：密碼強度、JWT 簽發驗證與 RBAC／跨租戶權限檢查（src/lib/auth.ts） > JWT Access Token 簽發、驗證與零 PII 規範 > 遭竄改、錯誤密鑰、過期或缺少 Bearer 標頭之請求應回拋 401 UNAUTHORIZED 10ms
 ✓ tests/backend/auth.test.ts > SEC-01 / SEC-02：密碼強度、JWT 簽發驗證與 RBAC／跨租戶權限檢查（src/lib/auth.ts） > RBAC 角色、Email 驗證與租戶邊界隔離檢查 > 非允許角色（如 MERCHANT_OWNER 存取 SYS_ADMIN）應拋出 403 FORBIDDEN 2ms
 ✓ tests/backend/auth.test.ts > SEC-01 / SEC-02：密碼強度、JWT 簽發驗證與 RBAC／跨租戶權限檢查（src/lib/auth.ts） > RBAC 角色、Email 驗證與租戶邊界隔離檢查 > 未完成 Email 驗證者呼叫 requireEmailVerified 應拋出 403 EMAIL_NOT_VERIFIED 1ms
 ✓ tests/backend/auth.test.ts > SEC-01 / SEC-02：密碼強度、JWT 簽發驗證與 RBAC／跨租戶權限檢查（src/lib/auth.ts） > RBAC 角色、Email 驗證與租戶邊界隔離檢查 > 無綁定租戶 ID 之系統管理員呼叫 requireTenantId 應拋出 403 FORBIDDEN 1ms
 ✓ tests/backend/auth.test.ts > SEC-01 / SEC-02：密碼強度、JWT 簽發驗證與 RBAC／跨租戶權限檢查（src/lib/auth.ts） > Refresh Token Cookie 安全性屬性 > 應設定 HttpOnly、SameSite=Strict 與 Path=/api/v1/auth 並正確擷取 Cookie 1ms
 ✓ tests/backend/cron-anonymize.test.ts > SEC-12：Cron 180 天匿名化端點 CRON_SECRET 強制驗證（src/app/api/v1/cron/anonymize/route.ts） > 缺失 Authorization 標頭、格式非 Bearer 或密鑰錯誤時，一律回傳 401 UNAUTHORIZED 且不執行匿名化 22ms
 ✓ tests/backend/cron-anonymize.test.ts > SEC-12：Cron 180 天匿名化端點 CRON_SECRET 強制驗證（src/app/api/v1/cron/anonymize/route.ts） > 提供正確 Authorization: Bearer <CRON_SECRET> 時，應回傳 200 並執行匿名化排程 3ms
 ✓ tests/backend/reconcile.test.ts > SEC-04 / SEC-05：末五碼嚴格正則、網銀明細純記憶體對帳分類與零磁碟落地 > 買家末五碼回報端點：嚴格 ^\d{5}$ 拒絕完整帳號與非法格式 > 應拒絕完整銀行帳號（10-16 碼）、非 5 碼、英文字母與全形數字並回傳 400 INVALID_LAST5 26ms
 ✓ tests/backend/reconcile.test.ts > SEC-04 / SEC-05：末五碼嚴格正則、網銀明細純記憶體對帳分類與零磁碟落地 > 買家末五碼回報端點：嚴格 ^\d{5}$ 拒絕完整帳號與非法格式 > 合法 5 位半形數字末五碼應通過驗證並回傳 REPORTED 狀態 3ms
 ✓ tests/backend/reconcile.test.ts > SEC-04 / SEC-05：末五碼嚴格正則、網銀明細純記憶體對帳分類與零磁碟落地 > 網銀明細純記憶體解析與檔案魔數防禦（src/lib/reconcile.ts） > 解析含完整銀行帳號之明細時，輸出僅保留 5 位末五碼且絕不殘留完整帳號 4ms
 ✓ tests/backend/reconcile.test.ts > SEC-04 / SEC-05：末五碼嚴格正則、網銀明細純記憶體對帳分類與零磁碟落地 > 網銀明細純記憶體解析與檔案魔數防禦（src/lib/reconcile.ts） > 應拒絕二進位檔案魔數（PDF / ZIP / EXE / PNG）與含 Null Byte 緩衝區 1ms
 ✓ tests/backend/reconcile.test.ts > SEC-04 / SEC-05：末五碼嚴格正則、網銀明細純記憶體對帳分類與零磁碟落地 > 三態智慧比對分類（MATCHED / DISCREPANCY / PENDING_PAYMENT） > 應精準分類吻合、查無明細、金額不符、撞末五碼與尚未匯款（含 48 小時逾時） 25ms
 ✓ tests/backend/reconcile.test.ts > SEC-04 / SEC-05：末五碼嚴格正則、網銀明細純記憶體對帳分類與零磁碟落地 > 對帳 API 端點零磁碟落地驗證（POST /api/v1/campaigns/[id]/reconcile/match） > 處理純文字與 CSV 上傳時，絕不呼叫任何檔案系統寫入 API 並設定 no-store 標頭 16ms
 ✓ tests/backend/finops.test.ts > SEC-09 / SEC-10：FinOps 三層熔斷、AI 失敗零扣點與 Admin 權限／CONFIRM 保護 > FinOps 三層熔斷模式（NORMAL / PAUSE_FREE / GLOBAL_PAUSE） > NORMAL 模式放行並取得併發互斥鎖，同一租戶併發重入應拋出 429 AI_CONCURRENT_LIMIT 4ms
 ✓ tests/backend/finops.test.ts > SEC-09 / SEC-10：FinOps 三層熔斷、AI 失敗零扣點與 Admin 權限／CONFIRM 保護 > FinOps 三層熔斷模式（NORMAL / PAUSE_FREE / GLOBAL_PAUSE） > PAUSE_FREE 模式應阻擋 FREE 租戶（503 FINOPS_FREE_PAUSED），但放行付費 STARTER／PRO 租戶 1ms
 ✓ tests/backend/finops.test.ts > SEC-09 / SEC-10：FinOps 三層熔斷、AI 失敗零扣點與 Admin 權限／CONFIRM 保護 > FinOps 三層熔斷模式（NORMAL / PAUSE_FREE / GLOBAL_PAUSE） > GLOBAL_PAUSE 模式應阻擋所有方案（包含 PRO）並回傳 503 FINOPS_GLOBAL_PAUSED 1ms
 ✓ tests/backend/finops.test.ts > SEC-09 / SEC-10：FinOps 三層熔斷、AI 失敗零扣點與 Admin 權限／CONFIRM 保護 > FinOps 三層熔斷模式（NORMAL / PAUSE_FREE / GLOBAL_PAUSE） > 每日 AI 成本達到警戒上限與緊急上限時，應自動升級至 PAUSE_FREE 與 GLOBAL_PAUSE 並寫入 CRITICAL 審計 2ms
 ✓ tests/backend/finops.test.ts > SEC-09 / SEC-10：FinOps 三層熔斷、AI 失敗零扣點與 Admin 權限／CONFIRM 保護 > AI 失敗／逾時零扣點設計（POST /api/v1/ai/copywriting） > 當 LLM 發生 TIMEOUT 或 SCHEMA_ERROR 時，應回傳 504 AI_TIMEOUT_NO_CHARGE 且絕不扣除點數或寫入 quota_ledger 25ms
 ✓ tests/backend/finops.test.ts > SEC-09 / SEC-10：FinOps 三層熔斷、AI 失敗零扣點與 Admin 權限／CONFIRM 保護 > Admin FinOps 端點強制 SYS_ADMIN 與 CONFIRM 關鍵字驗證 > 一般商家角色（MERCHANT_OWNER / MERCHANT_STAFF）存取 Admin FinOps 端點一律回 403 FORBIDDEN 10ms
 ✓ tests/backend/finops.test.ts > SEC-09 / SEC-10：FinOps 三層熔斷、AI 失敗零扣點與 Admin 權限／CONFIRM 保護 > Admin FinOps 端點強制 SYS_ADMIN 與 CONFIRM 關鍵字驗證 > SYS_ADMIN 修改設定或限流租戶時，若 confirmKeyword 非嚴格大寫 CONFIRM，必須回 400 CONFIRM_KEYWORD_INVALID 12ms
 ✓ tests/backend/finops.test.ts > SEC-09 / SEC-10：FinOps 三層熔斷、AI 失敗零扣點與 Admin 權限／CONFIRM 保護 > Admin FinOps 端點強制 SYS_ADMIN 與 CONFIRM 關鍵字驗證 > SYS_ADMIN 提供正確 CONFIRM 關鍵字時，應成功更新設定並寫入 CRITICAL 審計日誌 4ms
 ✓ tests/backend/finops.test.ts > SEC-09 / SEC-10：FinOps 三層熔斷、AI 失敗零扣點與 Admin 權限／CONFIRM 保護 > Admin FinOps 端點強制 SYS_ADMIN 與 CONFIRM 關鍵字驗證 > SYS_ADMIN 查詢 /api/v1/admin/finops/overview 應使用 billingTransaction 並正確統計 EARLY_BIRD 早鳥方案（回歸測試 #6/#8） 2ms
 ✓ tests/backend/billing.test.ts > SEC-11：Stripe Webhook HMAC-SHA256 驗簽、300 秒防重放與後端權威定價（src/lib/billing.ts） > BILLING_CATALOG 應嚴格鎖定後端權威定價（絕不信任前端金額） 3ms
 ✓ tests/backend/billing.test.ts > SEC-11：Stripe Webhook HMAC-SHA256 驗簽、300 秒防重放與後端權威定價（src/lib/billing.ts） > 合法 HMAC-SHA256 簽章且於 300 秒視窗內之 Stripe Webhook 應通過驗簽並解析事件 4ms
 ✓ tests/backend/billing.test.ts > SEC-11：Stripe Webhook HMAC-SHA256 驗簽、300 秒防重放與後端權威定價（src/lib/billing.ts） > Raw Body 遭竄改、簽章無效或時間戳超過 300 秒（重放攻擊）時，必須拋出 400 INVALID_SIGNATURE 3ms
 ✓ tests/backend/billing.test.ts > SEC-11：Stripe Webhook HMAC-SHA256 驗簽、300 秒防重放與後端權威定價（src/lib/billing.ts） > Webhook 端點遇無效簽章應回 400 INVALID_SIGNATURE 並寫入 WEBHOOK_SIGNATURE_INVALID 審計日誌 18ms
 ✓ tests/backend/billing.test.ts > SEC-11：Stripe Webhook HMAC-SHA256 驗簽、300 秒防重放與後端權威定價（src/lib/billing.ts） > 相同 providerEventId 重複推送應透過 webhook_events 唯一鍵冪等去重且不重複入帳 1ms

 Test Files  8 passed (8)
      Tests  44 passed (44)
   Start at  21:31:43
   Duration  2.80s (transform 1.35s, setup 0ms, collect 8.65s, tests 872ms, environment 3ms, prepare 3.19s)
```
