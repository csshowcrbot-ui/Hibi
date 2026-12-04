import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Link2,
  MessageSquareText,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

export default function LandingPage() {
  return (
    <div className="min-h-[100dvh] bg-[#F8F9FA] text-[#1E293B]">
      {/* 頂部導覽列 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E85D2A] text-base font-extrabold text-white shadow-xs">
              日
            </span>
            <div>
              <p className="text-base font-extrabold tracking-tight text-slate-900">
                Hibi 日々商務助手
              </p>
              <p className="hidden text-xs text-slate-500 sm:block">
                台灣團購主與微商專用開團對帳工具
              </p>
            </div>
          </Link>

          <div className="flex items-center gap-2 sm:gap-3">
            <Link
              href="/auth/login"
              className="inline-flex min-h-[44px] items-center rounded-lg px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              登入
            </Link>
            <Link
              href="/auth/register"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#E85D2A] px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#C94A1C]"
            >
              <span>免費開始</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero 區 */}
      <section className="relative overflow-hidden border-b border-slate-200 bg-gradient-to-b from-[#FFF3EE] via-white to-[#F8F9FA] px-4 py-14 sm:px-6 lg:py-20">
        <div className="mx-auto max-w-5xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E85D2A]/30 bg-white px-3.5 py-1.5 text-xs font-bold text-[#8F2D0B] shadow-2xs">
            <Sparkles className="h-3.5 w-3.5 text-[#E85D2A]" aria-hidden="true" />
            專為台灣 LINE 群組團購・IG 代購・社團微商打造
          </span>

          <h1 className="mx-auto mt-5 max-w-3xl text-3xl font-extrabold leading-tight tracking-tight text-slate-900 sm:text-5xl sm:leading-[1.15]">
            告別漏單與對帳地獄，
            <span className="text-[#E85D2A]">30 秒開啟</span>
            免登入自動對帳開團
          </h1>

          <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-slate-600 sm:text-lg">
            買家免下載、免登入即可在 LINE 內建瀏覽器完成下單與末五碼回報；
            賣家一鍵 AI 寫多通路團購文、解析群組 +1 喊單、比對網銀末五碼並一鍵複製催款文案。
          </p>

          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/auth/register?utm_source=landing_hero"
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#E85D2A] px-7 py-3 text-base font-bold text-white shadow-sm transition hover:bg-[#C94A1C] sm:w-auto"
            >
              <span>免費註冊（贈 10 次 AI 體驗）</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href="/auth/login"
              className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-6 py-3 text-base font-semibold text-slate-800 transition hover:bg-slate-50 sm:w-auto"
            >
              已有帳號？前往工作台
            </Link>
          </div>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs font-medium text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              零二清合規・貨款 100% 直入賣家帳戶
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              僅收帳號末五碼・網銀明細純記憶體比對零留存
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              LINE / IG 內建瀏覽器極速優化
            </span>
          </div>
        </div>
      </section>

      {/* 四大核心工作流 */}
      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-slate-900 sm:text-3xl">
            從發團文案到收款核銷，一站省下 80% 人工時間
          </h2>
          <p className="mt-2 text-sm text-slate-600 sm:text-base">
            每個環節都堅持「先預覽、後入帳」，零漏單也零誤算。
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: Link2,
              title: '免登入開團下單頁',
              desc: '買家在 LINE 點開連結即可選規格、看免運進度條、送出訂單並取得專屬高熵查詢連結。',
            },
            {
              icon: Sparkles,
              title: 'AI 多通路文案＆客服',
              desc: '輸入商品賣點，10 秒產生 LINE 喊單文、IG/FB 貼文與蝦皮詳情，一鍵帶入建立開團。',
            },
            {
              icon: MessageSquareText,
              title: 'LINE +1 喊單解析',
              desc: '貼上群組聊天紀錄（上限 4,000 字），AI 結構化對應品項並標註低信心度，人工確認再批次入單。',
            },
            {
              icon: ClipboardCheck,
              title: '末五碼智慧對帳＆催款',
              desc: '貼上網銀明細或 CSV 純記憶體自動比對，分類精準吻合／異常待查／尚未匯款，一鍵複製催款文案。',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs transition hover:border-[#E85D2A]/40"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF3EE] text-[#E85D2A]">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <h3 className="mt-4 text-base font-bold text-slate-900">{item.title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">{item.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* 方案價格區 */}
      <section className="border-t border-slate-200 bg-white px-4 py-14 sm:px-6">
        <div className="mx-auto max-w-5xl">
          <div className="rounded-2xl border-2 border-[#E85D2A] bg-gradient-to-r from-[#FFF3EE] via-white to-[#FFF3EE] p-6 sm:p-8">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <span className="inline-block rounded-full bg-[#E85D2A] px-3 py-1 text-xs font-bold text-white">
                  創始早鳥限時 30 名
                </span>
                <h3 className="mt-2 text-xl font-extrabold text-slate-900 sm:text-2xl">
                  創始早鳥年繳方案 — NT$ 3,990 / 年
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  享完整 Starter 權限（150 次 AI／月、10 檔同時開團、300 筆月訂單），平均每月僅 NT$ 333。
                </p>
              </div>
              <Link
                href="/auth/register?utm_source=landing_early_bird"
                className="inline-flex min-h-[48px] shrink-0 items-center justify-center rounded-xl bg-[#E85D2A] px-6 py-3 text-sm font-bold text-white transition hover:bg-[#C94A1C]"
              >
                搶先註冊鎖定名額
              </Link>
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
            {[
              {
                name: 'Free 體驗版',
                price: 'NT$ 0',
                period: '永久免費',
                features: ['驗證 Email 贈 10 次 AI 體驗', '1 檔進行中開團活動', '每月 30 筆訂單', '完整末五碼手動對帳'],
              },
              {
                name: 'Starter 團購主力',
                price: 'NT$ 590',
                period: '/ 月（年繳省 2 個月）',
                highlight: true,
                features: ['每月 150 次 AI 生成與解析', '最多 10 檔同時進行中開團', '每月 300 筆訂單', '可隨時加購 NT$ 290 (+200 次 AI)'],
              },
              {
                name: 'Pro 專業代購',
                price: 'NT$ 1,490',
                period: '/ 月（年繳省 2 個月）',
                features: ['每月 500 次 AI 生成與解析', '無上限開團檔數', '每月 3,000 筆訂單', '可隱藏公開頁 Powered by Hibi 浮水印'],
              },
            ].map((plan) => (
              <div
                key={plan.name}
                className={`flex flex-col rounded-2xl border p-6 ${
                  plan.highlight
                    ? 'border-[#E85D2A] bg-[#FFF3EE]/40 shadow-sm'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <p className="text-base font-bold text-slate-900">{plan.name}</p>
                <p className="mt-2 text-3xl font-extrabold text-slate-900 tabular-nums">
                  {plan.price}
                  <span className="ml-1 text-xs font-normal text-slate-600">{plan.period}</span>
                </p>
                <ul className="mt-5 flex-1 space-y-2.5 text-sm text-slate-700">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
                <Link
                  href="/auth/register"
                  className={`mt-6 inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                    plan.highlight
                      ? 'bg-[#E85D2A] text-white hover:bg-[#C94A1C]'
                      : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  開始使用
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-200 bg-[#F8F9FA] px-4 py-8 text-center text-xs text-slate-500">
        <p>
          Hibi 日々商務助手為純軟體 SaaS 工具，絕不經手、託管或代收任何買家貨款（零二清合規架構）。
        </p>
      </footer>
    </div>
  );
}
