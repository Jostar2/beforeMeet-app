// 입장 제출 API
import { NextRequest, NextResponse } from 'next/server';
import { getRuntime } from '@/server/runtime';
import { dispatch, parseCommand } from '@/server/commands/dispatch';
import { get } from '@/server/repo';

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { token, artifacts, message } = body;

    if (!token || !artifacts || !Array.isArray(artifacts)) {
      return NextResponse.json(
        { error: 'Missing or invalid token/artifacts' },
        { status: 400 }
      );
    }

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

    // 각 artifact를 add-artifact command로 추가
    for (const art of artifacts) {
      const addCmd = parseCommand({
        type: 'add-artifact',
        name: art.name || 'artifact',
        kind: art.kind || 'other',
        content: art.content || '',
      });
      dispatch(ctx, actor, addCmd);
    }

    // submit-stance command 실행
    const submitCmd = parseCommand({ type: 'submit-stance' });
    const { result } = dispatch(ctx, actor, submitCmd);

    return NextResponse.json({
      success: true,
      result,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
