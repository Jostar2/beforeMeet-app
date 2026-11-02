// 브리프 조회 API
import { NextRequest, NextResponse } from 'next/server';
import { getRuntime } from '@/server/runtime';
import { getMeetingView } from '@/server/view';
import { get } from '@/server/repo';

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token');
  if (!token) {
    return NextResponse.json({ error: 'Missing token' }, { status: 400 });
  }

  try {
    const participantId = token.split('.')[0];
    if (!participantId) {
      return NextResponse.json({ error: 'Invalid token format' }, { status: 400 });
    }

    const ctx = getRuntime();
    const participant = get(ctx.db, 'participants', { id: participantId });
    if (!participant) {
      return NextResponse.json({ error: 'Participant not found' }, { status: 404 });
    }

    const actor = {
      participantId,
      meetingId: participant.meetingId,
      isOrganizer: participant.isOrganizer
    };
    const view = getMeetingView(ctx, actor);

    if (!view.brief) {
      return NextResponse.json(
        { error: 'Brief not ready yet' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      brief: view.brief,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
