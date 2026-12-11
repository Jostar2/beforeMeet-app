// 타임라인 이벤트 → 사람이 읽는 문장. 순수 함수. 이벤트 type 목록은 src/server/commands/*, src/ai/jobs.ts의 emit.
import type { AiStage, DomainEvent } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { AI_TIMELINE_TEXT, STAGE_LABEL } from "../../labels";

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const quote = (s: string | null | undefined, max = 60) => (s ? `“${s.length > max ? `${s.slice(0, max - 1)}…` : s}”` : "");

export interface TimelineLine {
  id: string;
  actor: string;
  text: string;
  at: string;
  private: boolean;
  /** 행위자가 체험 회의의 합성 참석자인지(화면이 "합성 예시"를 붙인다) */
  synthetic: boolean;
}

/**
 * 사람이 아닌 행위자(actorId null)의 이름. AI 작업(ai.*)은 "AI", 자동 공개는 이유와 함께, 그 밖은 "시스템".
 * case.revealed의 payload.reason이 participant-removed면 답할 사람이 빠져서, 아니면 모두 답해서 공개된 것이다.
 */
export function systemActorName(e: Pick<DomainEvent, "type" | "payload">): string {
  if (e.type.startsWith("ai.")) return "AI";
  if (e.type === "case.revealed") return e.payload?.reason === "participant-removed" ? "자동 공개(답할 사람이 빠짐)" : "자동 공개(모두 답함)";
  return "시스템";
}

/** 행위자 이름. 지운 참석자는 이 뷰에 없으므로 "빠진 참석자". actorId null은 systemActorName. */
export function actorName(view: Pick<MeetingView, "participants" | "me">, actorId: string | null, event?: Pick<DomainEvent, "type" | "payload">): string {
  if (actorId === null) return event ? systemActorName(event) : "시스템";
  if (actorId === view.me.participantId) return `${view.me.name}(나)`;
  const p = view.participants.find((x) => x.id === actorId);
  return p ? `${p.name} · ${p.roleLabel}` : "빠진 참석자";
}

/**
 * 이벤트 한 줄의 문장. byPerson: 행위자 자리가 사람(끝난 AI 실행을 요청 줄과 묶어 요청한 사람을 쓴 경우)이면 AI 실행 문장을 "AI로 …"로 쓴다.
 */
export function describeEvent(e: DomainEvent, view: Pick<MeetingView, "participants" | "agenda" | "cases" | "me">, byPerson = false): string {
  const p = e.payload ?? {};
  const agenda = view.agenda.find((a) => a.id === e.targetId);
  const person = view.participants.find((x) => x.id === e.targetId);
  const caseQ = view.cases.find((c) => c.id === e.targetId)?.question;
  const raw = str(p.stage);
  const stage = raw && raw in STAGE_LABEL ? (raw as AiStage) : null;
  const code = str(p.code);

  switch (e.type) {
    case "meeting.created": return "회의를 만들었습니다";
    case "meeting.updated": return "회의 정보를 고쳤습니다";
    case "meeting.invite_rotated": return "회의 초대코드를 재발급했습니다";
    case "meeting.invite_toggled": return p.open === false ? "초대코드 합류를 닫았습니다" : "초대코드 합류를 열었습니다";
    case "meeting.github_updated": return p.repo ? `GitHub 저장소를 연결했습니다: ${str(p.repo)}` : "GitHub 저장소 연결을 해제했습니다";
    case "agenda.added": return `안건을 추가했습니다 ${quote(agenda?.question)}`.trim();
    case "agenda.updated": return p.ownerChanged ? `안건의 결정권자를 바꿨습니다 ${quote(agenda?.question)}`.trim() : `안건을 고쳤습니다 ${quote(agenda?.question)}`.trim();
    case "agenda.removed": return `안건을 지웠습니다 ${quote(str(p.question))}`.trim();
    case "agenda.reordered": return "안건 순서를 바꿨습니다";
    case "participant.added": return person ? `참석자를 추가했습니다: ${person.name} · ${person.roleLabel}` : "참석자를 추가했습니다";
    case "participant.joined": return person ? `초대코드로 합류했습니다: ${person.name} · ${person.roleLabel}` : "초대코드로 참석자가 합류했습니다";
    case "participant.updated": return person ? `참석자 정보를 고쳤습니다: ${person.name}` : "참석자 정보를 고쳤습니다";
    case "participant.removed": return "참석자를 뺐습니다";
    case "participant.link-rotated": return person ? `참석자 링크를 재발급했습니다: ${person.name}` : "참석자 링크를 재발급했습니다";
    case "participant.link-claimed": return "자기 링크를 새로 받았습니다(이전 링크는 열리지 않음)";
    case "artifact.added": return `작업물을 올렸습니다 ${quote(str(p.name))}`.trim();
    case "artifact.removed": return `작업물을 지웠습니다 ${quote(str(p.name))}`.trim();
    case "ai.queued": return AI_TIMELINE_TEXT.queued(stage);
    // 만든 수(후보·초안 수)는 뷰가 여는 사람에게만 준다. 이벤트는 공유되므로 참석자 화면에서는 수를 빼고 쓴다(내 비공개 실행은 내 것이라 쓴다).
    case "ai.succeeded": {
      const showCount = view.me.isOrganizer || (e.privateTo !== null && e.privateTo === view.me.participantId);
      return AI_TIMELINE_TEXT.succeeded(stage, showCount && typeof p.created === "number" ? p.created : null, byPerson);
    }
    case "ai.failed": return AI_TIMELINE_TEXT.failed(stage, byPerson);
    case "candidate.included": return "입장 후보를 포함했습니다";
    case "candidate.excluded": return "입장 후보를 제외했습니다";
    case "candidate.deferred": return "입장 후보를 보류했습니다";
    case "card.created": return "입장 카드를 만들었습니다";
    case "card.shared": return "입장 카드를 공유했습니다";
    case "card.updated": return "입장 카드를 고쳤습니다";
    case "card.withdrawn": return "입장 카드를 철회했습니다";
    case "stance.submitted": return typeof p.sharedCards === "number" ? `입장을 제출했습니다 (카드 ${p.sharedCards}개)` : "입장을 제출했습니다";
    case "paraphrase.created": return "다른 사람의 카드를 바꿔 말했습니다";
    case "paraphrase.confirmed": return "바꿔 말한 문장이 맞다고 확인했습니다";
    case "paraphrase.rejected": return "바꿔 말한 문장을 거절했습니다";
    case "case.created": return `사례를 만들었습니다 ${quote(caseQ)}`.trim();
    case "case.updated": return `사례를 고쳤습니다 ${quote(caseQ)}`.trim();
    case "case.deleted": return "사례를 지웠습니다";
    case "case.opened": return `사례를 열었습니다 ${quote(caseQ)}`.trim();
    case "case.answered": return `사례에 답했습니다 ${quote(caseQ)}`.trim();
    case "case.revealed": return p.forced ? `사례를 강제 공개했습니다 ${quote(caseQ)}`.trim() : `사례 답이 공개됐습니다 ${quote(caseQ)}`.trim();
    case "case.marked": return p.outcome === "aligned" ? `사례를 "이미 맞음"으로 표시했습니다 ${quote(caseQ)}`.trim() : `사례 표시를 지웠습니다 ${quote(caseQ)}`.trim();
    case "divergence.created": return "갈린 지점을 직접 추가했습니다";
    case "divergence.accepted": return "갈린 지점을 수락했습니다";
    case "divergence.edited": return "수락한 갈린 지점을 고쳤습니다";
    case "divergence.declined": return "갈린 지점 후보를 기각했습니다";
    case "divergence.merged": return "갈린 지점을 병합했습니다";
    case "divergence.snoozed": return "갈린 지점 후보를 보류했습니다";
    case "divergence.reopened": return "갈린 지점을 다시 후보로 돌렸습니다";
    case "brief.published": return typeof p.version === "number" ? `사전 브리프를 게시했습니다: v${p.version}` : "사전 브리프를 게시했습니다";
    case "precedent.linked": return code ? `결정 노트를 연결했습니다: ${code}` : "결정 노트를 연결했습니다";
    case "precedent.unlinked": return code ? `결정 노트 연결을 풀었습니다: ${code}` : "결정 노트 연결을 풀었습니다";
    case "concern.raised": return "이의를 걸었습니다";
    case "concern.resolved": return "이의를 해결했습니다";
    case "concern.dismissed": return "이의를 기각했습니다";
    case "decision.saved": return "결정문을 저장했습니다";
    case "decision.status-changed": return "결정 상태를 바꿨습니다";
    case "decision.approved": return code ? `결정을 승인했습니다 → 결정 노트 ${code}` : "결정을 승인했습니다";
    case "precedent.created": return code ? `결정 노트를 남겼습니다: ${code}` : "결정 노트를 남겼습니다";
    case "precedent.superseded": return code ? `결정 노트를 대체했습니다: ${code} → ${str(p.supersededByCode) ?? "새 결정 노트"}` : "결정 노트를 대체했습니다";
    case "action.added": return "후속 작업을 제안했습니다";
    case "action.removed": return "후속 작업을 지웠습니다";
    case "action.accepted": return "후속 작업을 수락했습니다";
    case "action.reflected": return "후속 작업을 반영하고 링크를 남겼습니다";
    case "response.created": return "직접 답변을 저장했습니다";
    case "response.updated": return "직접 답변을 고쳤습니다";
    case "response.submitted": return "직접 답변을 제출했습니다";
    case "paste.added": return "참고 자료를 붙여 넣었습니다";
    case "paste.deleted": return "붙여 넣은 참고 자료를 지웠습니다";
    case "summary.updated": return "답변 요약을 고쳤습니다";
    case "alignment.accepted": return "정렬 항목을 수락했습니다";
    case "alignment.dismissed": return "정렬 항목을 기각했습니다";
    case "collection.closed": return "직접 답변 수집을 마감했습니다";
    case "divergence.unaccepted": return "갈린 지점 수락을 되돌렸습니다";
    case "meeting.imported": return "백업에서 회의를 복원했습니다";
    // 새 이벤트 종류에 문장을 아직 안 붙였어도 내부 이름(점 찍힌 이름)을 화면에 내지 않는다(tests/ui-format.test.ts가 종류마다 본다)
    default: return "기록을 남겼습니다";
  }
}

/** 최신 n개. 서버가 최신순으로 준다. */
/**
 * 줄 목록. AI 작업은 요청(ai.queued)과 끝(ai.succeeded·ai.failed)이 따로 오는데, 끝난 실행은 끝 줄 하나로 묶는다:
 * 요청 줄을 빼고 끝 줄의 행위자를 요청한 사람으로 쓴다("가람(나) · AI로 사례 초안 2개를 만들었습니다"). 끝나지 않은 실행은 요청 줄을 그대로.
 * 이 뷰에 보이는 이벤트끼리만 묶으므로 볼 수 없는 것이 드러나지 않는다.
 */
export function timelineLines(view: MeetingView, max = 20): TimelineLine[] {
  const events = view.timeline.slice(0, max);
  const isEnd = (e: DomainEvent) => e.type === "ai.succeeded" || e.type === "ai.failed";
  const ended = new Set(events.filter(isEnd).map((e) => e.targetId));
  const requester = new Map(events.filter((e) => e.type === "ai.queued" && ended.has(e.targetId)).map((e) => [e.targetId, e.actorId]));
  const synthetic = new Set(view.demo?.syntheticParticipantIds ?? []);
  return events.filter((e) => !(e.type === "ai.queued" && ended.has(e.targetId))).map((e) => {
    const by = isEnd(e) && requester.get(e.targetId) ? requester.get(e.targetId)! : null;
    const actorId = by ?? e.actorId;
    return {
      id: e.id,
      actor: by ? actorName(view, by) : actorName(view, e.actorId, e),
      text: describeEvent(e, view, by !== null),
      at: e.at,
      private: e.privateTo !== null,
      synthetic: actorId !== null && synthetic.has(actorId),
    };
  });
}
