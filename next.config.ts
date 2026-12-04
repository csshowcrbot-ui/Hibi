import type { NextConfig } from 'next';

/**
 * 全站 HTTP 安全標頭設定（對齊 docs/SDD_SECURITY.md §7.2）
 * 兼顧 LINE / IG 內建瀏覽器（WebView）相容性，並強化防點擊劫持、防 MIME 嗅探與隱私保護。
 */
const globalSecurityHeaders = [
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  {
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    key: 'X-Frame-Options',
    value: 'DENY',
  },
  {
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=()',
  },
];

/**
 * 公開訂單查詢頁（/o/:orderToken）與 API 專屬標頭
 * 強制 no-referrer 與 no-store，防止高熵 orderToken 透過 Referer 或代理快取外洩。
 */
const orderTokenPrivacyHeaders = [
  {
    key: 'Referrer-Policy',
    value: 'no-referrer',
  },
  {
    key: 'Cache-Control',
    value: 'no-store, private',
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['@node-rs/argon2', 'pino'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: globalSecurityHeaders,
      },
      {
        source: '/o/:path*',
        headers: orderTokenPrivacyHeaders,
      },
      {
        source: '/api/v1/public/orders/:path*',
        headers: orderTokenPrivacyHeaders,
      },
    ];
  },
};

export default nextConfig;
