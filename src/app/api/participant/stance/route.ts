// 입장 제출 API
// TODO: command 기반으로 구현 필요
// 현재는 UI에서 add-artifact + submit-stance command를 /api/command로 보냄
// MCP 서버에서 사용하려면 이 API를 완성하거나, command API를 직접 호출

import { NextRequest, NextResponse } from 'next/server';

export async function POST(request: NextRequest) {
  return NextResponse.json(
    { error: 'Not implemented yet. Use /api/command with add-artifact and submit-stance commands.' },
    { status: 501 }
  );
}
