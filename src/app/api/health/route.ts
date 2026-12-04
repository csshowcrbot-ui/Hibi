import { NextResponse } from 'next/server';
import { generateRequestId } from '@/lib/errors';

/**
 * GET /api/health
 * 系統最小健康檢查端點（免登入，供部署平台探針與存活檢查使用）
 */
export async function GET(request: Request): Promise<NextResponse> {
  const requestId = generateRequestId(request.headers.get('x-request-id'));

  return NextResponse.json(
    {
      ok: true,
      data: {
        status: 'ok',
        version: '1.0.0',
      },
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId,
      },
    },
  );
}
