import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '../..');
const SRC_DIR = path.join(ROOT_DIR, 'src');

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

describe('TASK-302：前端四態互動、LINE 內建瀏覽器 RWD 規範與前端資安紅線驗證', () => {
  it('P02–P11 所有業務資料頁面皆應實作 Normal / Loading / Empty / Error 四態互動', () => {
    const pagesUsingStateContainer = [
      'src/app/app/dashboard/page.tsx',
      'src/app/app/campaigns/page.tsx',
      'src/app/app/campaigns/[id]/page.tsx',
      'src/app/app/ai-studio/page.tsx',
      'src/app/app/campaigns/[id]/parse/page.tsx',
      'src/app/app/campaigns/[id]/reconcile/page.tsx',
      'src/app/app/billing/page.tsx',
      'src/app/app/billing/result/page.tsx',
      'src/app/app/settings/page.tsx',
      'src/app/admin/finops/page.tsx',
    ];

    for (const relPath of pagesUsingStateContainer) {
      const content = readSrc(relPath);
      expect(content, `${relPath} 應使用 StateContainer 統一管理四態`).toContain('StateContainer');
      expect(content, `${relPath} 應明確傳遞四態 state 屬性`).toMatch(/state=\{/);
    }

    // P03 / P04 買家公開頁應具備完整 loading / notFound(empty) / loadError(error) / normal 四態
    for (const publicPage of ['src/app/c/[campaignSlug]/page.tsx', 'src/app/o/[orderToken]/page.tsx']) {
      const content = readSrc(publicPage);
      expect(content, `${publicPage} 應具備 loading 載入態`).toContain('setLoading');
      expect(content, `${publicPage} 應具備 notFound / 404 狀態`).toContain('setNotFound');
      expect(content, `${publicPage} 應具備 loadError 錯誤重試態`).toContain('setLoadError');
    }
  });

  it('LINE 內建瀏覽器 RWD 規範：公開買家頁（P03/P04）應具備 100dvh、max-w-[600px]、零二清免責聲明與 PLG Powered by Hibi 標籤', () => {
    const layout = readSrc('src/components/layout/buyer-public-layout.tsx');
    expect(layout).toContain('min-h-[100dvh]');
    expect(layout).toContain('max-w-[600px]');
    expect(layout).toContain('不經手買家貨款');
    expect(layout).toContain('Powered by Hibi');
    expect(layout).toContain('min-h-[44px]');
    expect(layout).toContain('rel="noopener noreferrer"');

    // P03 公開下單頁應有行動端觸控尺寸、tabular-nums、iOS >=16px (text-base) 與個資同意勾選
    const p03 = readSrc('src/app/c/[campaignSlug]/page.tsx');
    expect(p03).toContain('BuyerPublicLayout');
    expect(p03).toContain('tabular-nums');
    expect(p03).toContain('min-h-[44px]');
    expect(p03).toContain('text-base');
    expect(p03).toContain('acceptedPrivacy');

    // P04 公開查單回報頁應強制末五碼 maxLength={5}、numeric 鍵盤與禁止完整帳號提醒
    const p04 = readSrc('src/app/o/[orderToken]/page.tsx');
    expect(p04).toContain('BuyerPublicLayout');
    expect(p04).toContain('maxLength={5}');
    expect(p04).toContain('inputMode="numeric"');
    expect(p04).toContain('完整銀行帳號');
    expect(p04).toContain('tabular-nums');
  });

  it('P06–P11 核心互動防呆與業務規範應全部落實', () => {
    // P06 AI 工作室：1,500 字上限、法規免責、PaywallModal、AiErrorPanel、CopyButton
    const p06 = readSrc('src/app/app/ai-studio/page.tsx');
    expect(p06).toContain('1500');
    expect(p06).toContain('PaywallModal');
    expect(p06).toContain('AiErrorPanel');
    expect(p06).toContain('CopyButton');
    expect(p06).toMatch(/食安法|藥事法|消保法|廣告/);

    // P07 LINE +1 喊單解析：4,000 字上限、兩步驟防呆（預覽修正 → ConfirmModal 批次入單）
    const p07 = readSrc('src/app/app/campaigns/[id]/parse/page.tsx');
    expect(p07).toContain('4000');
    expect(p07).toContain('ConfirmModal');
    expect(p07).toContain('PaywallModal');
    expect(p07).toContain('AiErrorPanel');
    expect(p07).toContain('batchCreateOrders');

    // P08 末五碼對帳面板：三頁籤、純記憶體解析提醒、ConfirmModal 批次核銷、CopyButton 催款
    const p08 = readSrc('src/app/app/campaigns/[id]/reconcile/page.tsx');
    expect(p08).toContain('ConfirmModal');
    expect(p08).toContain('CopyButton');
    expect(p08).toContain('matchText');
    expect(p08).toContain('matchCsvFile');
    expect(p08).toContain('confirm');

    // P09a / P09b 計費訂閱與結帳輪詢：Suspense 包覆 useSearchParams、輪詢 15 次
    const p09a = readSrc('src/app/app/billing/page.tsx');
    expect(p09a).toContain('createCheckout');
    expect(p09a).toContain('EARLY_BIRD_YEARLY');
    expect(p09a).toContain('ADDON_200');
    expect(p09a).toContain('QuotaBar');

    const p09b = readSrc('src/app/app/billing/result/page.tsx');
    expect(p09b).toContain('Suspense');
    expect(p09b).toContain('useSearchParams');
    expect(p09b).toContain('getCheckoutStatus');

    // P10 商家設定：Pro 浮水印 Paywall、手動匿名化強制 CONFIRM ConfirmModal
    const p10 = readSrc('src/app/app/settings/page.tsx');
    expect(p10).toContain('PaywallModal');
    expect(p10).toContain('ConfirmModal');
    expect(p10).toContain('CONFIRM');
    expect(p10).toContain('anonymizeCampaignPii');

    // P11 SYS_ADMIN FinOps 監控台：SYS_ADMIN 角色檢查、ConfirmModal + CONFIRM + 稽核原因
    const p11 = readSrc('src/app/admin/finops/page.tsx');
    expect(p11).toContain('SYS_ADMIN');
    expect(p11).toContain('ConfirmModal');
    expect(p11).toContain('CONFIRM');
    expect(p11).toContain('updateConfig');
    expect(p11).toContain('throttleTenant');
  });

  it('前端資安紅線掃描（SEC-03 / SEC-05 / SEC-12）：全前端零 dangerouslySetInnerHTML、零 window.confirm/prompt、零 javascript:、零 localStorage Token、零 any', () => {
    const frontendFiles = collectTsFiles(SRC_DIR).filter(
      (f) => !f.includes(`${path.sep}api${path.sep}`),
    );
    expect(frontendFiles.length).toBeGreaterThan(20);

    const violations: string[] = [];

    for (const file of frontendFiles) {
      const rel = path.relative(ROOT_DIR, file);
      const content = fs.readFileSync(file, 'utf8');

      // 去除純註解行以降低誤報（但仍嚴格檢查所有實際程式碼行）
      const codeLines = content
        .split(/\r?\n/)
        .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
      const code = codeLines.join('\n');

      if (/dangerouslySetInnerHTML/.test(code)) {
        violations.push(`${rel}: 禁止使用 dangerouslySetInnerHTML`);
      }
      if (/\binnerHTML\b|\bdocument\.write\s*\(/.test(code)) {
        violations.push(`${rel}: 禁止使用 innerHTML / document.write`);
      }
      if (/\beval\s*\(|new\s+Function\s*\(/.test(code)) {
        violations.push(`${rel}: 禁止使用 eval / new Function`);
      }
      if (/\bwindow\.(confirm|prompt)\s*\(/.test(code)) {
        violations.push(`${rel}: 禁止使用 window.confirm / window.prompt（須改用 ConfirmModal）`);
      }
      if (/localStorage\.|sessionStorage\./.test(code)) {
        violations.push(`${rel}: 禁止將 Token 或狀態寫入 localStorage / sessionStorage`);
      }
      if (/href\s*=\s*["']\s*javascript:/i.test(code)) {
        violations.push(`${rel}: 禁止使用 javascript: 協議連結`);
      }
      if (/\bconsole\.(log|debug|info|warn|error)\s*\(/.test(code)) {
        violations.push(`${rel}: 前端禁止使用 console.* 避免外洩 PII 或 Token`);
      }
      if (/:\s*any\b|\bas\s+any\b|<any>/.test(code)) {
        violations.push(`${rel}: 嚴禁使用 TypeScript any 型別`);
      }
    }

    expect(violations).toEqual([]);
  });
});
