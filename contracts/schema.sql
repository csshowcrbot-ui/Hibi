-- ============================================================================
-- Hibi 資料庫凍結契約 DDL（PostgreSQL 16）
-- 契約版本：v1.0.1（全資料表統一加上 hibi_ 前綴）
-- 最後更新：2026-12-04
-- 上游基準：docs/SDD_SYSTEM.md §4、docs/SDD_SECURITY.md §2-§6、ADR.md
-- 說明：本檔案為 Prisma Schema 與 Migration 之唯一資料庫結構事實來源（SSOT）。
--       全系統共 16 張核心資料表，強制多租戶隔離、零二清末五碼約束、
--       買家 PII 欄位級加密（AES-256-GCM）與 Append-Only 帳本／審計防竄改。
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 共用 Trigger 函式：自動更新 updated_at
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION hibi_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- 共用 Trigger 函式：Append-Only 不可竄改防護（供 hibi_quota_ledger、hibi_audit_logs 使用）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION hibi_prevent_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION '資料表 % 為不可竄改（Append-Only）帳本或審計表，禁止執行 % 操作', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. hibi_tenants（租戶／商家主檔）
-- ============================================================================
CREATE TABLE hibi_tenants (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_name               VARCHAR(60) NOT NULL,
    contact_handle              VARCHAR(100) NULL,
    payment_instructions        TEXT NULL CHECK (payment_instructions IS NULL OR char_length(payment_instructions) <= 1000),
    default_shipping_fee_twd    INTEGER NOT NULL DEFAULT 60 CHECK (default_shipping_fee_twd >= 0),
    default_free_shipping_twd   INTEGER NULL CHECK (default_free_shipping_twd IS NULL OR default_free_shipping_twd >= 0),
    hide_branding               BOOLEAN NOT NULL DEFAULT FALSE,
    ai_throttled_until          TIMESTAMPTZ NULL,
    referral_source             VARCHAR(100) NULL,
    onboarding_completed_at     TIMESTAMPTZ NULL,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_hibi_tenants_updated_at
    BEFORE UPDATE ON hibi_tenants
    FOR EACH ROW EXECUTE FUNCTION hibi_set_updated_at();

-- ============================================================================
-- 2. hibi_users（使用者帳號表）
-- ============================================================================
CREATE TABLE hibi_users (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NULL REFERENCES hibi_tenants(id) ON DELETE RESTRICT,
    email                       VARCHAR(254) NOT NULL,
    password_hash               TEXT NOT NULL,
    role                        VARCHAR(24) NOT NULL CHECK (role IN ('MERCHANT_OWNER', 'MERCHANT_STAFF', 'SYS_ADMIN')),
    email_verified_at           TIMESTAMPTZ NULL,
    email_verify_token_hash     CHAR(64) NULL,
    email_verify_expires_at     TIMESTAMPTZ NULL,
    accepted_terms_at           TIMESTAMPTZ NOT NULL,
    is_suspended                BOOLEAN NOT NULL DEFAULT FALSE,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_hibi_users_email_lowercase CHECK (email = LOWER(email)),
    CONSTRAINT chk_hibi_users_tenant_role CHECK (
        (role = 'SYS_ADMIN') OR (tenant_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX idx_hibi_users_email ON hibi_users(email);
CREATE INDEX idx_hibi_users_tenant ON hibi_users(tenant_id);

CREATE TRIGGER trg_hibi_users_updated_at
    BEFORE UPDATE ON hibi_users
    FOR EACH ROW EXECUTE FUNCTION hibi_set_updated_at();

-- ============================================================================
-- 3. hibi_refresh_tokens（Refresh Token Rotation 與重放偵測追蹤表）
-- ============================================================================
CREATE TABLE hibi_refresh_tokens (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                     UUID NOT NULL REFERENCES hibi_users(id) ON DELETE CASCADE,
    family_id                   UUID NOT NULL,
    token_hash                  CHAR(64) NOT NULL,
    expires_at                  TIMESTAMPTZ NOT NULL,
    revoked_at                  TIMESTAMPTZ NULL,
    replaced_by_id              UUID NULL REFERENCES hibi_refresh_tokens(id) ON DELETE SET NULL,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_hibi_rt_hash ON hibi_refresh_tokens(token_hash);
CREATE INDEX idx_hibi_rt_user_active ON hibi_refresh_tokens(user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_hibi_rt_family ON hibi_refresh_tokens(family_id);

-- ============================================================================
-- 4. hibi_campaigns（開團活動表）
-- ============================================================================
CREATE TABLE hibi_campaigns (
    id                              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                       UUID NOT NULL REFERENCES hibi_tenants(id) ON DELETE RESTRICT,
    slug                            VARCHAR(32) NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,30}[a-z0-9]$'),
    title                           VARCHAR(80) NOT NULL,
    description                     TEXT NULL CHECK (description IS NULL OR char_length(description) <= 2000),
    status                          VARCHAR(16) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('DRAFT', 'OPEN', 'CLOSED')),
    closes_at                       TIMESTAMPTZ NULL,
    shipping_fee_twd                INTEGER NOT NULL DEFAULT 60 CHECK (shipping_fee_twd >= 0),
    free_shipping_threshold_twd     INTEGER NULL CHECK (free_shipping_threshold_twd IS NULL OR free_shipping_threshold_twd >= 0),
    payment_instructions_override   TEXT NULL CHECK (payment_instructions_override IS NULL OR char_length(payment_instructions_override) <= 1000),
    pii_anonymized_at               TIMESTAMPTZ NULL,
    created_at                      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_hibi_campaigns_slug ON hibi_campaigns(slug);
CREATE INDEX idx_hibi_campaigns_tenant_status ON hibi_campaigns(tenant_id, status, created_at DESC);

CREATE TRIGGER trg_hibi_campaigns_updated_at
    BEFORE UPDATE ON hibi_campaigns
    FOR EACH ROW EXECUTE FUNCTION hibi_set_updated_at();

-- ============================================================================
-- 5. hibi_campaign_items（開團商品品項與原子庫存表）
-- ============================================================================
CREATE TABLE hibi_campaign_items (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NOT NULL REFERENCES hibi_tenants(id) ON DELETE RESTRICT,
    campaign_id                 UUID NOT NULL REFERENCES hibi_campaigns(id) ON DELETE CASCADE,
    name                        VARCHAR(60) NOT NULL,
    price_twd                   INTEGER NOT NULL CHECK (price_twd >= 1 AND price_twd <= 999999),
    variants_json               JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(variants_json) = 'array'),
    stock_limit                 INTEGER NULL CHECK (stock_limit IS NULL OR stock_limit > 0),
    stock_used                  INTEGER NOT NULL DEFAULT 0 CHECK (stock_used >= 0),
    sort_order                  SMALLINT NOT NULL DEFAULT 0,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_hibi_citems_stock_bounds CHECK (stock_limit IS NULL OR stock_used <= stock_limit)
);

CREATE INDEX idx_hibi_citems_campaign ON hibi_campaign_items(campaign_id, sort_order);
CREATE INDEX idx_hibi_citems_tenant ON hibi_campaign_items(tenant_id, campaign_id);

CREATE TRIGGER trg_hibi_campaign_items_updated_at
    BEFORE UPDATE ON hibi_campaign_items
    FOR EACH ROW EXECUTE FUNCTION hibi_set_updated_at();

-- ============================================================================
-- 6. hibi_orders（訂單主表 — 含高熵 Token 雜湊與 L3 買家 PII AES-256-GCM 欄位加密）
-- ============================================================================
CREATE TABLE hibi_orders (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NOT NULL REFERENCES hibi_tenants(id) ON DELETE RESTRICT,
    campaign_id                 UUID NOT NULL REFERENCES hibi_campaigns(id) ON DELETE RESTRICT,
    order_number                VARCHAR(24) NOT NULL,
    order_token_hash            CHAR(64) NOT NULL,
    source                      VARCHAR(16) NOT NULL CHECK (source IN ('ORDER_LINK', 'LINE_AI_PARSE', 'MANUAL')),
    status                      VARCHAR(20) NOT NULL DEFAULT 'PENDING_PAYMENT'
                                    CHECK (status IN ('PENDING_PAYMENT', 'REPORTED', 'DISCREPANCY', 'PAID', 'CANCELLED')),
    subtotal_twd                INTEGER NOT NULL CHECK (subtotal_twd >= 0),
    shipping_fee_twd            INTEGER NOT NULL CHECK (shipping_fee_twd >= 0),
    total_amount_twd            INTEGER NOT NULL CHECK (total_amount_twd >= 0),
    buyer_nickname              VARCHAR(40) NOT NULL,
    buyer_name_enc              TEXT NULL,         -- [L3] AES-256-GCM 密文 (v1:iv:tag:cipher)
    buyer_phone_enc             TEXT NULL,         -- [L3] AES-256-GCM 密文
    buyer_phone_masked          VARCHAR(16) NULL,  -- 遮罩顯示值 (例: 0912-***-678)
    delivery_info_enc           TEXT NULL,         -- [L3] AES-256-GCM 密文
    buyer_note                  VARCHAR(300) NULL,
    discrepancy_note            VARCHAR(300) NULL,
    reconciled_at               TIMESTAMPTZ NULL,
    reconciled_by               UUID NULL REFERENCES hibi_users(id) ON DELETE SET NULL,
    pii_anonymized_at           TIMESTAMPTZ NULL,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_hibi_orders_total_calc CHECK (total_amount_twd = subtotal_twd + shipping_fee_twd)
);

CREATE UNIQUE INDEX idx_hibi_orders_token_hash ON hibi_orders(order_token_hash);
CREATE UNIQUE INDEX idx_hibi_orders_tenant_num ON hibi_orders(tenant_id, order_number);
CREATE INDEX idx_hibi_orders_campaign_status ON hibi_orders(tenant_id, campaign_id, status, created_at DESC);
CREATE INDEX idx_hibi_orders_tenant_month ON hibi_orders(tenant_id, created_at);

CREATE TRIGGER trg_hibi_orders_updated_at
    BEFORE UPDATE ON hibi_orders
    FOR EACH ROW EXECUTE FUNCTION hibi_set_updated_at();

-- ============================================================================
-- 7. hibi_order_items（訂單品項明細快照表）
-- ============================================================================
CREATE TABLE hibi_order_items (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id                    UUID NOT NULL REFERENCES hibi_orders(id) ON DELETE CASCADE,
    campaign_item_id            UUID NOT NULL REFERENCES hibi_campaign_items(id) ON DELETE RESTRICT,
    item_name_snapshot          VARCHAR(60) NOT NULL,
    variant                     VARCHAR(60) NULL,
    unit_price_twd              INTEGER NOT NULL CHECK (unit_price_twd > 0),
    quantity                    INTEGER NOT NULL CHECK (quantity >= 1 AND quantity <= 99),
    line_total_twd              INTEGER NOT NULL CHECK (line_total_twd > 0),
    CONSTRAINT chk_hibi_oitems_line_total CHECK (line_total_twd = unit_price_twd * quantity)
);

CREATE INDEX idx_hibi_oitems_order ON hibi_order_items(order_id);

-- ============================================================================
-- 8. hibi_payment_reports（買家匯款末五碼回報表 — 嚴格禁止完整銀行帳號／信用卡號）
-- ============================================================================
CREATE TABLE hibi_payment_reports (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NOT NULL REFERENCES hibi_tenants(id) ON DELETE RESTRICT,
    order_id                    UUID NOT NULL UNIQUE REFERENCES hibi_orders(id) ON DELETE CASCADE,
    account_last5               CHAR(5) NOT NULL CHECK (account_last5 ~ '^[0-9]{5}$'),
    reported_amount_twd         INTEGER NOT NULL CHECK (reported_amount_twd > 0),
    transfer_date               DATE NOT NULL,
    revision_count              SMALLINT NOT NULL DEFAULT 0 CHECK (revision_count >= 0 AND revision_count <= 1),
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_hibi_payrep_tenant_last5 ON hibi_payment_reports(tenant_id, account_last5);

CREATE TRIGGER trg_hibi_payment_reports_updated_at
    BEFORE UPDATE ON hibi_payment_reports
    FOR EACH ROW EXECUTE FUNCTION hibi_set_updated_at();

-- ============================================================================
-- 9. hibi_ai_generations（AI 文案／客服／喊單解析歷史與 Token 成本追蹤表）
-- ============================================================================
CREATE TABLE hibi_ai_generations (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NOT NULL REFERENCES hibi_tenants(id) ON DELETE RESTRICT,
    user_id                     UUID NOT NULL REFERENCES hibi_users(id) ON DELETE RESTRICT,
    campaign_id                 UUID NULL REFERENCES hibi_campaigns(id) ON DELETE SET NULL,
    feature_type                VARCHAR(24) NOT NULL CHECK (feature_type IN ('COPYWRITING', 'CS_REPLY', 'LINE_PARSE')),
    model_name                  VARCHAR(64) NOT NULL,
    status                      VARCHAR(16) NOT NULL CHECK (status IN ('SUCCESS', 'TIMEOUT', 'FAILED', 'SCHEMA_ERROR')),
    input_summary               VARCHAR(200) NOT NULL,
    output_json                 JSONB NULL,
    prompt_tokens               INTEGER NOT NULL DEFAULT 0 CHECK (prompt_tokens >= 0),
    completion_tokens           INTEGER NOT NULL DEFAULT 0 CHECK (completion_tokens >= 0),
    estimated_cost_usd          NUMERIC(10, 6) NOT NULL DEFAULT 0 CHECK (estimated_cost_usd >= 0),
    latency_ms                  INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_hibi_aigen_tenant_recent ON hibi_ai_generations(tenant_id, feature_type, created_at DESC);
CREATE INDEX idx_hibi_aigen_cost_day ON hibi_ai_generations(created_at, tenant_id);

-- ============================================================================
-- 10. hibi_subscriptions（租戶訂閱狀態與寬限期表）
-- ============================================================================
CREATE TABLE hibi_subscriptions (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NOT NULL UNIQUE REFERENCES hibi_tenants(id) ON DELETE RESTRICT,
    plan_tier                   VARCHAR(16) NOT NULL DEFAULT 'FREE' CHECK (plan_tier IN ('FREE', 'STARTER', 'PRO')),
    billing_cycle               VARCHAR(16) NOT NULL DEFAULT 'NONE' CHECK (billing_cycle IN ('NONE', 'MONTHLY', 'YEARLY', 'EARLY_BIRD')),
    status                      VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAST_DUE', 'CANCELLED')),
    provider                    VARCHAR(24) NULL CHECK (provider IS NULL OR provider IN ('STRIPE', 'ECPAY', 'NEWEBPAY', 'MANUAL_TRANSFER')),
    provider_customer_id        VARCHAR(128) NULL,
    provider_subscription_id    VARCHAR(128) NULL UNIQUE,
    current_period_start        TIMESTAMPTZ NULL,
    current_period_end          TIMESTAMPTZ NULL,
    grace_period_ends_at        TIMESTAMPTZ NULL,
    cancel_at_period_end        BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_hibi_subs_grace_due ON hibi_subscriptions(status, grace_period_ends_at) WHERE status = 'PAST_DUE';

CREATE TRIGGER trg_hibi_subscriptions_updated_at
    BEFORE UPDATE ON hibi_subscriptions
    FOR EACH ROW EXECUTE FUNCTION hibi_set_updated_at();

-- ============================================================================
-- 11. hibi_quota_balances（租戶即時配額餘額表 — 扣點交易行級鎖目標）
-- ============================================================================
CREATE TABLE hibi_quota_balances (
    tenant_id                   UUID PRIMARY KEY REFERENCES hibi_tenants(id) ON DELETE RESTRICT,
    plan_ai_limit               INTEGER NOT NULL DEFAULT 10 CHECK (plan_ai_limit >= 0),
    plan_ai_remaining           INTEGER NOT NULL DEFAULT 10 CHECK (plan_ai_remaining >= 0),
    addon_ai_remaining          INTEGER NOT NULL DEFAULT 0 CHECK (addon_ai_remaining >= 0),
    active_campaign_limit       INTEGER NOT NULL DEFAULT 1 CHECK (active_campaign_limit >= 1),
    monthly_order_limit         INTEGER NOT NULL DEFAULT 30 CHECK (monthly_order_limit >= 1),
    period_reset_at             TIMESTAMPTZ NULL,
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_hibi_quota_balances_updated_at
    BEFORE UPDATE ON hibi_quota_balances
    FOR EACH ROW EXECUTE FUNCTION hibi_set_updated_at();

-- ============================================================================
-- 12. hibi_quota_ledger（不可變點數與配額異動帳本 — Append-Only）
-- ============================================================================
CREATE TABLE hibi_quota_ledger (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NOT NULL REFERENCES hibi_tenants(id) ON DELETE RESTRICT,
    pool_type                   VARCHAR(16) NOT NULL CHECK (pool_type IN ('PLAN', 'ADDON')),
    entry_type                  VARCHAR(24) NOT NULL CHECK (
                                    entry_type IN ('SIGNUP_GRANT', 'PLAN_RESET', 'ADDON_PURCHASE', 'AI_CONSUME', 'ADMIN_ADJUST')
                                ),
    delta                       INTEGER NOT NULL CHECK (delta <> 0),
    balance_after               INTEGER NOT NULL CHECK (balance_after >= 0),
    ref_id                      UUID NULL,
    idempotency_key             VARCHAR(128) NULL UNIQUE,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_hibi_qledger_tenant_time ON hibi_quota_ledger(tenant_id, created_at DESC);

CREATE TRIGGER trg_hibi_quota_ledger_immutable
    BEFORE UPDATE OR DELETE ON hibi_quota_ledger
    FOR EACH ROW EXECUTE FUNCTION hibi_prevent_mutation();

-- ============================================================================
-- 13. hibi_billing_transactions（金流收款與報稅收據表）
-- ============================================================================
CREATE TABLE hibi_billing_transactions (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NOT NULL REFERENCES hibi_tenants(id) ON DELETE RESTRICT,
    receipt_number              VARCHAR(32) NOT NULL UNIQUE,
    item_type                   VARCHAR(24) NOT NULL CHECK (
                                    item_type IN (
                                        'STARTER_MONTHLY', 'STARTER_YEARLY',
                                        'PRO_MONTHLY', 'PRO_YEARLY',
                                        'EARLY_BIRD_YEARLY', 'ADDON_200'
                                    )
                                ),
    amount_twd                  INTEGER NOT NULL CHECK (amount_twd > 0),
    fee_twd                     INTEGER NOT NULL DEFAULT 0 CHECK (fee_twd >= 0),
    status                      VARCHAR(16) NOT NULL CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'REFUNDED')),
    provider                    VARCHAR(24) NOT NULL CHECK (provider IN ('STRIPE', 'ECPAY', 'NEWEBPAY', 'MANUAL_TRANSFER')),
    provider_tx_id              VARCHAR(128) NULL UNIQUE,
    paid_at                     TIMESTAMPTZ NULL,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_hibi_btx_tenant_time ON hibi_billing_transactions(tenant_id, created_at DESC);
CREATE INDEX idx_hibi_btx_paid_status ON hibi_billing_transactions(status, paid_at);
CREATE INDEX idx_hibi_btx_early_bird ON hibi_billing_transactions(item_type, status) WHERE item_type = 'EARLY_BIRD_YEARLY';

-- ============================================================================
-- 14. hibi_webhook_events（金流 Webhook 冪等去重表）
-- ============================================================================
CREATE TABLE hibi_webhook_events (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider                    VARCHAR(24) NOT NULL CHECK (provider IN ('STRIPE', 'ECPAY', 'NEWEBPAY')),
    provider_event_id           VARCHAR(128) NOT NULL,
    event_type                  VARCHAR(64) NOT NULL,
    processing_status           VARCHAR(16) NOT NULL CHECK (processing_status IN ('PROCESSING', 'PROCESSED', 'FAILED')),
    processed_at                TIMESTAMPTZ NULL,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_hibi_webhook_dedup ON hibi_webhook_events(provider, provider_event_id);

-- ============================================================================
-- 15. hibi_finops_config（全域 FinOps 熔斷配置單例表）
-- ============================================================================
CREATE TABLE hibi_finops_config (
    id                          SMALLINT PRIMARY KEY CHECK (id = 1),
    kill_switch_mode            VARCHAR(16) NOT NULL DEFAULT 'NORMAL'
                                    CHECK (kill_switch_mode IN ('NORMAL', 'PAUSE_FREE', 'GLOBAL_PAUSE')),
    daily_warn_cap_usd          NUMERIC(8, 2) NOT NULL DEFAULT 5.00 CHECK (daily_warn_cap_usd > 0),
    daily_emergency_cap_usd     NUMERIC(8, 2) NOT NULL DEFAULT 15.00,
    debt_target_twd             INTEGER NOT NULL DEFAULT 1000000 CHECK (debt_target_twd > 0),
    usd_to_twd_rate             NUMERIC(6, 2) NOT NULL DEFAULT 32.00 CHECK (usd_to_twd_rate > 0),
    early_bird_cap              INTEGER NOT NULL DEFAULT 30 CHECK (early_bird_cap >= 0),
    updated_by                  UUID NULL REFERENCES hibi_users(id) ON DELETE SET NULL,
    updated_reason              VARCHAR(200) NULL,
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_hibi_finops_caps CHECK (daily_emergency_cap_usd >= daily_warn_cap_usd)
);

CREATE TRIGGER trg_hibi_finops_config_updated_at
    BEFORE UPDATE ON hibi_finops_config
    FOR EACH ROW EXECUTE FUNCTION hibi_set_updated_at();

-- 預設單例初始化
INSERT INTO hibi_finops_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 16. hibi_audit_logs（不可竄改系統與資安審計日誌表 — Append-Only）
--     嚴格對齊 docs/SDD_SECURITY.md §4.2，嚴禁寫入明文 PII 或 Token
-- ============================================================================
CREATE TABLE hibi_audit_logs (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NULL,
    actor_user_id               UUID NULL,
    actor_role                  VARCHAR(24) NOT NULL CHECK (
                                    actor_role IN ('MERCHANT_OWNER', 'MERCHANT_STAFF', 'SYS_ADMIN', 'SYSTEM', 'PUBLIC_BUYER')
                                ),
    severity                    VARCHAR(16) NOT NULL CHECK (severity IN ('INFO', 'WARN', 'CRITICAL')),
    action                      VARCHAR(64) NOT NULL,
    status                      VARCHAR(16) NOT NULL CHECK (status IN ('SUCCESS', 'FAILURE', 'DENIED')),
    resource_type               VARCHAR(32) NOT NULL,
    resource_id                 VARCHAR(64) NULL,
    context_json                JSONB NOT NULL,
    details_json                JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_hibi_audit_time ON hibi_audit_logs(created_at DESC);
CREATE INDEX idx_hibi_audit_action ON hibi_audit_logs(action, created_at DESC);
CREATE INDEX idx_hibi_audit_tenant ON hibi_audit_logs(tenant_id, created_at DESC) WHERE tenant_id IS NOT NULL;

CREATE TRIGGER trg_hibi_audit_logs_immutable
    BEFORE UPDATE OR DELETE ON hibi_audit_logs
    FOR EACH ROW EXECUTE FUNCTION hibi_prevent_mutation();
