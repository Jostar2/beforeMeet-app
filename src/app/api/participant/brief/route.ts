// 브리프 조회 API  
// TODO: 완성 필요

import { NextRequest, NextResponse } from 'next/server';

export async function GET(request: NextRequest) {
  return NextResponse.json(
    { error: 'Not implemented yet. Use /api/view with token.' },
    { status: 501 }
  );
}
