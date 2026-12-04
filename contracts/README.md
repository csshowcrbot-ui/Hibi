# Hibi 凍結契約目錄（Contracts — `v1.0.0-frozen`）

> **契約版本**：`v1.0.0-frozen`  
> **凍結日期**：2026-12-04  
> **維護角色**：System Architect（`sys-architect`）  
> **上游規格**：[`PRD.md`](../PRD.md)、[`docs/SDD_UI.md`](../docs/SDD_UI.md)、[`docs/SDD_SYSTEM.md`](../docs/SDD_SYSTEM.md)、[`docs/SDD_SECURITY.md`](../docs/SDD_SECURITY.md)、[`ADR.md`](../ADR.md)

---

## 1. 契約檔案清單

| 檔案路徑 | 格式 | 用途與權威範圍 |
| :--- | :--- | :--- |
| [`contracts/schema.sql`](./schema.sql) | PostgreSQL 16 DDL | 全系統 16 張核心資料表、主鍵/外鍵、CHECK 約束（含 `account_last5 ~ '^[0-9]{5}$'`）、多租戶隔離欄位 `tenant_id`、索引與 Append-Only 帳本/審計防護規則。作為 Prisma Schema 與 Migration 之唯一資料模型基準。 |
| [`contracts/openapi.yaml`](./openapi.yaml) | OpenAPI 3.1.0 YAML | 全系統 Group A–H 共 33 條路徑、36 支核心 RESTful API 操作端點之完整規格，包含 Security Schemes（Bearer JWT / Refresh Cookie / Webhook Signature）、`Idempotency-Key` 標頭、分頁結構、Request/Response Schema 與全域錯誤碼。 |
| [`contracts/types/api.ts`](./types/api.ts) | TypeScript 5.x | 前後端共用之強型別 Interfaces、Enums、Request/Response DTO、統一回應封包與 `ApiErrorCode` 聯集型別（嚴禁 `any`），與 `openapi.yaml` 及 `schema.sql` 100% 同步。 |

---

## 2. 使用與變更治理原則（嚴格遵守 `AGENTS.md §2 & §3.2`）

1. **契約優先（Contract-First）**：所有 `Frontend Coder`、`Backend Coder` 與 `QA` 任務均必須直接參照本目錄檔案進行實作與測試，不得自行發明未定義的欄位名稱、端點路徑或錯誤碼。
2. **只讀邊界**：本目錄僅 `Architect` 具備寫入權限；`Coder`、`QA`、`Reviewer` 皆為**唯讀**。
3. **契約升級流程（Contract Escalation）**：若開發過程中發現契約缺漏或欄位衝突，嚴禁私自修改本目錄任何檔案，必須發起 `ESCALATE_TO_ARCHITECT` 請求，由 `PM` 退回 `DESIGNING` 階段並由 `Architect` 更新 `ADR.md` 與遞增契約版本號。
4. **資安與合規紅線**：
   - 任何 DTO 與資料表皆嚴禁新增完整銀行帳號、信用卡號或未加密買家敏感個資回傳欄位。
   - 所有認證後 API 嚴禁從 Request Body / Query 讀取 `tenantId`，一律由後端自 JWT Claim 注入。
   - 所有金額欄位統一以新台幣正整數（`Twd` 後綴，例如 `reportedAmountTwd`）傳遞，詳見 `ADR-005`。
