// 참석자 API: 내 회의 보기
import { NextRequest, NextResponse } from 'next/server';
import { getRuntime } from '@/server/runtime';
import { get } from '@/server/repo';

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token');
  if (!token) {
    return NextResponse.json({ error: 'Missing token' }, { status: 400 });
  }

  try {
    const ctx = getRuntime();
    const participantId = token.split('.')[0];
    if (!participantId) {
      return NextResponse.json({ error: 'Invalid token format' }, { status: 400 });
    }

    const participant = get(ctx.db, 'participants', { id: participantId });
    if (!participant) {
      return NextResponse.json({ error: 'Participant not found' }, { status: 404 });
    }

    const meeting = get(ctx.db, 'meetings', { id: participant.meetingId });
    if (!meeting) {
      return NextResponse.json({ error: 'Meeting not found' }, { status: 404 });
    }

    return NextResponse.json({
      meetingId: meeting.id,
      title: meeting.title,
      participantId,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
