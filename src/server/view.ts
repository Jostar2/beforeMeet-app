// 행위자 기준 뷰. 원문(작업물), 입장 후보, 근거 인용, 남의 비공개 실행·이벤트는 여기서 걸러진다.
// UI에서 숨기는 것으로 대신하지 않는다. 규칙: docs/spec/domain.md "엔티티", "상태 전이와 권한", "불변 조건".
import type { Actor, Ctx } from "./context";
import { get, query, type BriefRow, type CaseRow, type EventRow, type ParticipantRow } from "./repo";
import { computeDraftBrief } from "./brief-input";
import { AI_LIMITS } from "./limits";
import { planView } from "./usage";
import { demoView } from "./demo/marker";
import { forbidden, notFound } from "@/domain/errors";
import { alignMode, missingSubmitters } from "@/domain/align-mode";
import { uncoveredTargets, type BasisLike } from "@/domain/decision-basis";
import { refKey } from "@/domain/ids";
import type {
  ActionItem, AgendaItem, AiRun, Alignment, CaseAnswer, Concern, Decision, Divergence, DomainEvent, Id, Paraphrase, Ref, StanceCard, Summary,
} from "@/domain/types";
import type {
  AiRunView, BriefContent, BriefVersionView, CaseView, MeetingView, MyPasteView, MyResponseView, ParticipantView, Phase, Readiness, RefView, Todo,
} from "@/domain/view-types";

const RECENT_RUNS = 20;
const TIMELINE_MAX = 100;
const STALE_RUN_ERROR = "실행 시간이 초과되어 중단되었습니다. 다시 시도하세요.";

export interface GetMeetingViewOptions {
  /** 홈 목록 등 요약 조회: 작업물 원문(content)을 DB에서 읽지 않고 빈 문자열로 생략한다. */
  summary?: boolean;
}

export function getMeetingView(ctx: Ctx, actor: Actor, options: GetMeetingViewOptions = {}): MeetingView {
  const db = ctx.db;
  const meRow = get(db, "participants", { id: actor.participantId });
  if (!meRow || meRow.removedAt || meRow.meetingId !== actor.meetingId) throw forbidden("이 링크는 더 이상 유효하지 않습니다.");
  const meeting = get(db, "meetings", { id: actor.meetingId });
  if (!meeting) throw notFound("회의");

  const meId = meRow.id;
  const isOrganizer = meRow.isOrganizer; // 토큰 해석 뒤 바뀌었을 수 있으니 DB 값을 쓴다
  const mid = meeting.id;
  const nowIso = ctx.now();

  // ---- 원자료 (이 블록 밖으로 걸러지지 않은 값이 나가지 않게 한다) ----
  const allParticipants = query(db, "participants", "meetingId = ?", [mid], "ORDER BY rowid");
  const activeParticipants = allParticipants.filter((p) => !p.removedAt);
  const participantById = new Map(allParticipants.map((p) => [p.id, p]));
  const activeIds = new Set(activeParticipants.map((p) => p.id));
  const submittedAt = new Map(
    query(db, "submissions", "participantId IN (SELECT id FROM participants WHERE meetingId = ?)", [mid]).map((s) => [s.participantId, s.submittedAt]),
  );
  const isSubmitted = (pid: Id) => Boolean(submittedAt.get(pid));
  const iSubmitted = isSubmitted(meId);

  // ---- 제출 전 차단 (domain.md "제출 전 열람 금지") ----
  // 남의 입장을 바탕으로 만든 것(사례, 갈린 지점, 브리프, 결정, 공유 실행·이벤트)은 내가 제출한 뒤에만 본다.
  // 여는 사람도 예외가 아니다. 미제출(!gate)이면 공유 테이블 풀 조회 자체를 건너뛴다.
  const gate = iSubmitted;

  const agenda = query(db, "agenda", "meetingId = ?", [mid], "ORDER BY position, rowid");
  const allCards = gate
    ? query(db, "cards", "meetingId = ?", [mid], "ORDER BY rowid")
    : query(db, "cards", "meetingId = ? AND participantId = ?", [mid, meId], "ORDER BY rowid");
  const allCases = gate ? query(db, "cases", "meetingId = ?", [mid], "ORDER BY rowid") : [];
  const allAnswers = gate ? query(db, "answers", "caseId IN (SELECT id FROM cases WHERE meetingId = ?)", [mid], "ORDER BY rowid") : [];
  const allParaphrases = gate
    ? query(db, "paraphrases", "meetingId = ?", [mid], "ORDER BY rowid")
    : query(
      db,
      "paraphrases",
      "meetingId = ? AND (authorId = ? OR cardId IN (SELECT id FROM cards WHERE meetingId = ? AND participantId = ?))",
      [mid, meId, mid, meId],
      "ORDER BY rowid",
    );
  const allDivergences = gate ? query(db, "divergences", "meetingId = ?", [mid], "ORDER BY rowid") : [];
  const allConcerns = gate
    ? query(db, "concerns", "meetingId = ?", [mid], "ORDER BY rowid")
    : query(db, "concerns", "meetingId = ? AND raiserId = ?", [mid, meId], "ORDER BY rowid");
  const decisions = gate ? query(db, "decisions", "meetingId = ?", [mid], "ORDER BY rowid") : [];
  const actions = gate ? query(db, "actions", "meetingId = ?", [mid], "ORDER BY rowid") : [];
  const latestBrief = gate ? (query(db, "briefs", "meetingId = ?", [mid], "ORDER BY version DESC LIMIT 1")[0] ?? null) : null;
  const allResponses = query(db, "responses", "meetingId = ?", [mid], "ORDER BY rowid");
  const mySummaries = query(
    db,
    "summaries",
    "responseId IN (SELECT id FROM responses WHERE meetingId = ? AND participantId = ?)",
    [mid, meId],
    "ORDER BY rowid",
  );
  const allAlignments = gate ? query(db, "alignments", "meetingId = ?", [mid], "ORDER BY rowid") : [];

  // ---- 본인만 ----
  const artifacts = options.summary
    ? (db.prepare(
      "SELECT id, participantId, kind, name, '' AS content, sha256, lineCount, createdAt, purgedAt FROM artifacts WHERE participantId = ? ORDER BY rowid",
    ).all(meId) as unknown as MeetingView["artifacts"])
    : query(db, "artifacts", "participantId = ?", [meId], "ORDER BY rowid");
  const candidates = query(db, "candidates", "participantId = ?", [meId], "ORDER BY rowid");
  const myCards = gate ? allCards.filter((c) => c.participantId === meId) : allCards;

  // ---- 남의 카드: 내가 제출한 뒤에만, shared만 ----
  const sharedCards = iSubmitted ? allCards.filter((c) => c.participantId !== meId && c.status === "shared") : [];
  /** 인용 해석용: 내 카드 전부, 내가 제출했으면 남의 draft 아닌 카드(철회 포함, 문장은 [철회됨]). */
  const canSeeCard = (card: StanceCard) => card.participantId === meId || (iSubmitted && card.status !== "draft");

  // ---- 바꿔 말하기 ----
  const paraphrases: Paraphrase[] = allParaphrases
    .filter((p) => iSubmitted || p.authorId === meId)
    .map(toParaphrase);

  // ---- 수집 현황(게이트 밖, 항상 노출) ----
  // 참여율과 미제출자 이름만 내보낸다. 응답 내용·붙여넣은 자료 원문은 절대 넣지 않는다(domain.md "제출 전 열람 금지").
  const collection: MeetingView["collection"] = {
    alignState: meeting.alignState ?? "manual",
    opensAt: meeting.collectionOpensAt ?? null,
    closesAt: meeting.collectionClosesAt ?? null,
    agendas: agenda.map((a) => {
      const respondedIds = new Set(
        allResponses.filter((r) => r.agendaId === a.id && r.state === "submitted" && activeIds.has(r.participantId)).map((r) => r.participantId),
      );
      const result = alignMode({ participantCount: activeParticipants.length, submitterCount: respondedIds.size });
      return {
        agendaId: a.id,
        submitterCount: respondedIds.size,
        participantCount: activeParticipants.length,
        missingNames: missingSubmitters(activeParticipants, respondedIds).map((p) => p.name),
        mode: result.mode,
        canRunAlign: result.canRun,
        message: result.message,
      };
    }),
  };

  // ---- 내 답변·압축문(본인만) ----
  const latestSummaryByResponse = new Map<Id, Summary>();
  for (const s of mySummaries) {
    const prev = latestSummaryByResponse.get(s.responseId);
    if (!prev || s.revision > prev.revision) latestSummaryByResponse.set(s.responseId, s);
  }
  const myResponses: MyResponseView[] = allResponses.filter((r) => r.participantId === meId).map((r) => {
    const summary = latestSummaryByResponse.get(r.id);
    return {
      agendaId: r.agendaId,
      responseId: r.id,
      thought: r.thought,
      blocker: r.blocker,
      state: r.state,
      submittedAt: r.submittedAt,
      revision: r.revision,
      summary: summary ? { text: summary.text, origin: summary.origin, revision: summary.revision } : null,
    };
  });

  // ---- 내 붙여넣은 자료 목록(본인만, 원문 본문을 DB에서 읽지 않음) ----
  const myPastes: MyPasteView[] = (
    db.prepare(
      "SELECT id, agendaId, label, charCount, content IS NULL AS purged FROM pastes WHERE meetingId = ? AND participantId = ? ORDER BY rowid",
    ).all(mid, meId) as { id: string; agendaId: string; label: string; charCount: number; purged: number }[]
  ).map((p) => ({
    pasteId: p.id,
    agendaId: p.agendaId,
    label: p.label,
    charCount: p.charCount,
    purged: p.purged === 1,
  }));

  // ---- 정렬 결과(게이트 안) ----
  const agendaQuestionById = new Map(agenda.map((a) => [a.id, a.question]));
  const alignments = gate
    ? allAlignments
      .filter((a) => (isOrganizer ? a.status !== "dismissed" : a.status === "accepted"))
      .map((a) => ({ ...a, agendaQuestion: agendaQuestionById.get(a.agendaId) ?? "" }))
    : [];

  // ---- 사례와 답 ----
  const visibleCases = gate ? allCases.filter((c) => isOrganizer || c.status !== "draft") : [];
  const answersByCase = groupBy(allAnswers, (a) => a.caseId);
  const participantOrder = new Map(allParticipants.map((p, i) => [p.id, i]));
  const submittedIds = activeParticipants.filter((p) => isSubmitted(p.id)).map((p) => p.id);
  const targetsOf = (c: CaseRow) => (c.answerTargets.length > 0 ? c.answerTargets : submittedIds);
  const cases: CaseView[] = visibleCases.map((c) => {
    const answers = answersByCase.get(c.id) ?? [];
    return toCaseView(c, {
      predicted: isOrganizer ? c.predicted : null,
      answerTargets: targetsOf(c),
      answeredIds: answers.map((a) => a.participantId),
      myAnswer: answers.find((a) => a.participantId === meId) ?? null,
      answers: c.status === "revealed"
        ? [...answers].sort((a, b) => (participantOrder.get(a.participantId) ?? 0) - (participantOrder.get(b.participantId) ?? 0))
        : null,
    });
  });
  /** 이 뷰에 내용이 나가는 답: 내 답, 공개된 사례의 답. */
  const visibleCaseIds = new Set(visibleCases.map((c) => c.id));
  const revealedCaseIds = new Set(visibleCases.filter((c) => c.status === "revealed").map((c) => c.id));
  const visibleAnswers = allAnswers.filter((a) => visibleCaseIds.has(a.caseId) && (a.participantId === meId || revealedCaseIds.has(a.caseId)));

  // ---- 갈린 지점·이의 ----
  const divergences: Divergence[] = gate ? allDivergences.filter((d) => isOrganizer || d.status === "accepted") : [];
  const visibleDivergenceIds = new Set(divergences.map((d) => d.id));
  const hiddenDivergenceIds = new Set(allDivergences.filter((d) => !visibleDivergenceIds.has(d.id)).map((d) => d.id));
  // 보이지 않는 갈린 지점에 걸린 이의는 건 사람에게만 보인다.
  const concerns: Concern[] = allConcerns.filter((c) => c.raiserId === meId || (gate && !(c.targetType === "divergence" && hiddenDivergenceIds.has(c.targetId))));

  // ---- 브리프 ----
  const published = gate && latestBrief ? toBriefVersion(latestBrief) : null;
  // 실패를 삼키지 않는다: 초안 계산 오류는 그대로 올라간다.
  const draft = gate && isOrganizer ? computeDraftBrief(db, mid) : null;
  const draftDiffersFromPublished = isOrganizer && draft !== null && draft.inputHash !== (published?.content.inputHash ?? null);

  // ---- 참석자 ----
  // 링크는 뷰로 내려주지 않는다(발급 응답에서 한 번만). 제출 전에는 남의 입장에서 나온 개수도 0으로 보낸다.
  const participants: ParticipantView[] = activeParticipants.map((p) => ({
    ...toParticipant(p),
    submittedAt: submittedAt.get(p.id) ?? null,
    sharedCardCount: gate ? allCards.filter((c) => c.participantId === p.id && c.status === "shared").length : 0,
    answeredCaseCount: gate ? allAnswers.filter((a) => a.participantId === p.id && visibleCaseIds.has(a.caseId)).length : 0,
  }));
  // ---- 판례 연결·결정 판례 코드(일괄 조회로 N+1 제거) ----
  const rawPrecedentLinks = gate ? query(db, "precedentLinks", "meetingId = ?", [mid], "ORDER BY linkedAt, rowid") : [];
  const neededPrecedentIds = [...new Set([
    ...rawPrecedentLinks.map((l) => l.precedentId),
    ...(gate ? decisions.map((d) => d.precedentId).filter((id): id is Id => id !== null) : []),
  ])];
  const precedentById = new Map(
    neededPrecedentIds.length === 0
      ? []
      : query(db, "precedents", `id IN (${neededPrecedentIds.map(() => "?").join(", ")})`, neededPrecedentIds).map((p) => [p.id, p] as const),
  );
  const precedentLinks = rawPrecedentLinks.flatMap((link) => {
    const p = precedentById.get(link.precedentId);
    return p ? [{ precedentId: p.id, code: p.code, statement: p.snapshot.decision.statement, status: p.status }] : [];
  });

  // ---- AI 실행·타임라인: privateTo가 없거나 나인 것만 ----
  // 20분(AI_LIMITS.activeRunMaxAgeMs)을 넘긴 고아 queued/running 행은 active로 내리지 않고 failed로 정규화한다.
  const runScope = gate ? "(privateTo IS NULL OR privateTo = ?)" : "privateTo = ?";
  const activeCutoff = new Date(Date.parse(nowIso) - AI_LIMITS.activeRunMaxAgeMs).toISOString();
  const recentRuns = query(db, "aiRuns", `meetingId = ? AND ${runScope}`, [mid, meId], `ORDER BY startedAt DESC, rowid DESC LIMIT ${RECENT_RUNS}`);
  const activeRuns = query(db, "aiRuns", `meetingId = ? AND ${runScope} AND status IN ('queued', 'running') AND startedAt > ?`, [mid, meId, activeCutoff], "ORDER BY startedAt DESC, rowid DESC");
  const runIds = new Set(recentRuns.map((r) => r.id));
  // request(실행기 내부용 요청 기록)는 내보내지 않는다.
  const visibleRuns: AiRun[] = [...recentRuns, ...activeRuns.filter((r) => !runIds.has(r.id))]
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
    .map(({ request: _request, ...run }) => {
      void _request;
      if ((run.status === "queued" || run.status === "running") && run.startedAt <= activeCutoff) {
        return { ...run, status: "failed", error: run.error ?? STALE_RUN_ERROR, finishedAt: run.finishedAt ?? nowIso };
      }
      return run;
    });
  // 다시 시도 가능 여부는 그 실행의 ai.failed 이벤트(실행과 같은 privateTo)에 남는다. 이미 보이는 실행만 찾는다.
  // 기록이 없는 과거 실패 행, 이벤트 없이 닫힌 행(서버 재시작 등)은 다시 시도 가능으로 본다.
  const failedIds = visibleRuns.filter((r) => r.status === "failed").map((r) => r.id);
  const notRetryable = new Set(failedIds.length === 0 ? [] : query(db, "events",
    `meetingId = ? AND type = 'ai.failed' AND targetId IN (${failedIds.map(() => "?").join(", ")})`, [mid, ...failedIds])
    .filter((e) => e.payload.retryable === false).map((e) => e.targetId));
  const runs: AiRunView[] = visibleRuns.map((r) => ({ ...r, retryable: !notRetryable.has(r.id) }));
  // 제출 전: 내 이벤트, 회의 구성 이벤트, 남의 제출 사실만.
  const timelineScope = gate
    ? "(privateTo IS NULL OR privateTo = ?)"
    : "(privateTo = ? OR (privateTo IS NULL AND (type LIKE 'meeting.%' OR type LIKE 'agenda.%' OR type LIKE 'participant.%' OR type = 'stance.submitted')))";
  // 제출 이벤트의 payload(카드 수)는 남의 입장에서 나온 개수라 제출 전에는 비운다. 누가 제출했는지는 남긴다.
  const timeline: DomainEvent[] = query(db, "events", `meetingId = ? AND ${timelineScope}`, [mid, meId], `ORDER BY seq DESC LIMIT ${TIMELINE_MAX}`)
    .map(toEvent)
    .map((e) => (!gate && e.type === "stance.submitted" ? { ...e, payload: {} } : e));

  // ---- 인용 해석 ----
  const refs: Ref[] = [];
  for (const d of divergences) refs.push(...d.citations);
  for (const content of [published?.content, draft]) {
    if (!content) continue;
    for (const items of Object.values(content.sections ?? {})) for (const item of items ?? []) refs.push(...item.refs);
  }
  const cardById = new Map(allCards.map((c) => [c.id, c]));
  // 볼 수 있는 카드는 인용되지 않았어도 넣는다(화면이 카드 라벨 #n을 일관되게 보이도록).
  for (const card of [...myCards, ...sharedCards]) refs.push({ type: "card", id: card.id, revision: card.revision });
  for (const a of visibleAnswers) {
    for (const cardId of a.cardIds) {
      const card = cardById.get(cardId);
      if (card) refs.push({ type: "card", id: card.id, revision: card.revision });
    }
  }
  // 카드 번호는 이 행위자가 볼 수 있는 카드 안에서 매긴다(숨은 카드 수가 번호 틈으로 드러나지 않게).
  const visibleCardNumber = new Map(allCards.filter(canSeeCard).map((c, i) => [c.id, i + 1]));
  const refIndex = buildRefIndex(refs, {
    cardById,
    cardNumber: visibleCardNumber,
    canSeeCard,
    answerById: new Map(visibleAnswers.map((a) => [a.id, a])),
    paraphraseById: new Map(paraphrases.map((p) => [p.id, p])),
    participantById,
  });

  // ---- 준비도·할 일 ----
  const hasActiveOwner = (a: AgendaItem) => a.ownerId !== null && activeIds.has(a.ownerId);
  const readiness: Readiness = {
    // 제출 전에는 뒤 단계(공개·분류·게시·결정)를 세지 않는다: 남의 진행 정도가 드러나지 않게.
    phase: !gate ? (submittedIds.length > 0 ? "collecting" : "setup") : computePhase({
      submitted: submittedIds.length,
      participants: activeParticipants.length,
      revealedCases: allCases.filter((c) => c.status === "revealed").length,
      candidateDivergences: allDivergences.filter((d) => d.status === "candidate").length,
      published: latestBrief !== null,
      decisions: decisions.length,
      allOwnedApproved: agenda.some(hasActiveOwner)
        && agenda.filter(hasActiveOwner).every((a) => decisions.some((d) => d.agendaId === a.id && d.status === "approved")),
    }),
    submitted: submittedIds.length,
    participants: activeParticipants.length,
    agendas: agenda.map((a) => {
      const agendaCases = allCases.filter((c) => c.agendaId === a.id);
      const agendaDecisions = decisions.filter((d) => d.agendaId === a.id);
      // 제출 전에는 남의 입장에서 나온 개수를 0으로 보낸다(제출 전 열람 금지). 초안 사례·후보 개수는 여는 사람에게만.
      return {
        agendaId: a.id,
        sharedCards: gate ? allCards.filter((c) => c.agendaId === a.id && c.status === "shared").length : 0,
        casesDraft: gate && isOrganizer ? agendaCases.filter((c) => c.status === "draft").length : 0,
        casesOpen: gate ? agendaCases.filter((c) => c.status === "open").length : 0,
        casesRevealed: gate ? agendaCases.filter((c) => c.status === "revealed").length : 0,
        accepted: gate ? allDivergences.filter((d) => d.agendaId === a.id && d.status === "accepted").length : 0,
        candidates: gate && isOrganizer ? allDivergences.filter((d) => d.agendaId === a.id && d.status === "candidate").length : 0,
        hasOwner: hasActiveOwner(a),
        decision: agendaDecisions.some((d) => d.status === "approved") ? "approved" : agendaDecisions.some((d) => d.status === "draft") ? "draft" : "none",
      };
    }),
  };

  const todos = computeTodos({
    meId, isOrganizer, iSubmitted, agenda, candidates, myCards, allParaphrases, visibleCases, targetsOf, answersByCase,
    submittedCount: submittedIds.length, sharedCards: gate ? allCards.filter((c) => c.status === "shared") : [],
    allDivergences: gate ? allDivergences : [], published, draft, draftDiffersFromPublished,
    decisions: gate ? decisions : [], actions: gate ? actions : [], concerns, hasActiveOwner,
    collection, alignments,
  });

  return {
    me: { participantId: meId, name: meRow.name, roleLabel: meRow.roleLabel, isOrganizer, submitted: iSubmitted },
    meeting: {
      ...meeting,
      inviteCode: isOrganizer ? (meeting.inviteCode ?? null) : null,
      inviteOpen: meeting.inviteOpen !== false,
      githubRepo: meeting.githubRepo ?? null,
      githubBaseBranch: meeting.githubBaseBranch ?? null,
      githubDocsPath: meeting.githubDocsPath ?? null,
    },
    participants,
    agenda,
    artifacts,
    candidates,
    myCards,
    sharedCards,
    sharedCardsHidden: !iSubmitted,
    paraphrases,
    cases,
    divergences,
    concerns,
    decisions: gate
      ? decisions.map((d) => ({ ...d, precedentCode: d.precedentId ? precedentById.get(d.precedentId)?.code ?? null : null }))
      : [],
    actions: gate ? actions.map(toAction) : [],
    brief: { published, draft, draftDiffersFromPublished },
    precedentLinks,
    runs,
    refIndex,
    timeline,
    readiness,
    todos,
    collection,
    myResponses,
    myPastes,
    alignments,
    testMode: ctx.testMode,
    demo: demoView(db, mid),
    plan: planView(db, mid, nowIso),
  };
}

// ---------------------------------------------------------------------------
// 단계(표시용). 나중 규칙이 앞 규칙을 이긴다.

export interface PhaseInput {
  submitted: number;
  participants: number;
  revealedCases: number;
  candidateDivergences: number;
  published: boolean;
  decisions: number;
  allOwnedApproved: boolean; // 결정권자 있는 안건이 1개 이상이고 모두 approved 결정이 있음
}

export function computePhase(s: PhaseInput): Phase {
  let phase: Phase = "setup";
  if (s.submitted > 0) phase = "collecting";
  // 전원 제출 뒤 비교 단계. 강제 공개로 미제출자가 남아도 공개된 사례가 있으면 비교 단계로 본다.
  if ((s.participants > 0 && s.submitted === s.participants) || s.revealedCases > 0) phase = "comparing";
  if (s.candidateDivergences > 0) phase = "triage";
  if (s.published) phase = "briefed";
  if (s.decisions > 0) phase = "deciding";
  if (s.allOwnedApproved) phase = "done";
  return phase;
}

// ---------------------------------------------------------------------------
// 인용 해석. 원문 근거(작업물·후보)는 넣지 않는다. 볼 수 없는 대상은 키를 만들지 않는다.

interface RefSources {
  cardById: Map<Id, StanceCard>;
  cardNumber: Map<Id, number>;
  canSeeCard(card: StanceCard): boolean;
  answerById: Map<Id, CaseAnswer>; // 이 뷰에 내용이 나가는 답만
  paraphraseById: Map<Id, Paraphrase>; // 이 뷰에 나가는 바꿔 말하기만
  participantById: Map<Id, ParticipantRow>;
}

/** 바꿔 말하기는 고쳐지지 않으므로 revision이 늘 1이다. */
const PARAPHRASE_REVISION = 1;

function buildRefIndex(refs: Ref[], src: RefSources): Record<string, RefView> {
  const index: Record<string, RefView> = {};
  for (const ref of refs) {
    const key = refKey(ref);
    const view = resolveRef(ref, src);
    if (!view) continue;
    // 같은 대상을 여러 revision으로 인용했으면 오래된 쪽(stale)을 남겨 "바뀜"이 가려지지 않게 한다.
    if (!index[key] || (view.stale && !index[key].stale)) index[key] = view;
  }
  return index;
}

function resolveRef(ref: Ref, src: RefSources): RefView | null {
  const author = (id: Id) => {
    const p = src.participantById.get(id);
    return { authorId: id, authorName: p?.name ?? "알 수 없음", roleLabel: p?.roleLabel ?? "" };
  };
  if (ref.type === "card") {
    const card = src.cardById.get(ref.id);
    if (!card || !src.canSeeCard(card)) return null;
    const withdrawn = card.status === "withdrawn";
    return {
      ref, currentRevision: card.revision, stale: ref.revision !== card.revision, withdrawn, ...author(card.participantId),
      label: `#${src.cardNumber.get(card.id) ?? "?"}`, text: withdrawn ? "[철회됨]" : card.text, kind: card.kind,
    };
  }
  if (ref.type === "answer") {
    const answer = src.answerById.get(ref.id);
    if (!answer) return null;
    return {
      ref, currentRevision: answer.revision, stale: ref.revision !== answer.revision, withdrawn: false, ...author(answer.participantId),
      label: "답", text: answer.stance === "not-mine" ? "내 소관 아님" : answer.answer, kind: "answer",
    };
  }
  const paraphrase = src.paraphraseById.get(ref.id);
  if (!paraphrase) return null;
  return {
    ref, currentRevision: PARAPHRASE_REVISION, stale: ref.revision !== PARAPHRASE_REVISION, withdrawn: false, ...author(paraphrase.authorId),
    label: "바꿔 말하기", text: paraphrase.text, kind: "paraphrase",
  };
}

// ---------------------------------------------------------------------------
// 할 일: 이 행위자가 지금 할 수 있는 것만.

interface TodoInput {
  meId: Id;
  isOrganizer: boolean;
  iSubmitted: boolean;
  agenda: AgendaItem[];
  candidates: { status: string }[];
  myCards: StanceCard[];
  allParaphrases: Paraphrase[];
  visibleCases: CaseRow[];
  targetsOf(c: CaseRow): Id[];
  answersByCase: Map<Id, CaseAnswer[]>;
  submittedCount: number; // 제출한 활성 참석자 수
  sharedCards: StanceCard[]; // 회의의 shared 카드(제출 전이면 빈 배열)
  allDivergences: Divergence[];
  published: BriefVersionView | null;
  draft: BriefContent | null;
  draftDiffersFromPublished: boolean;
  decisions: Decision[];
  actions: ActionItem[];
  concerns: Concern[];
  hasActiveOwner(a: AgendaItem): boolean;
  collection: MeetingView["collection"];
  alignments: Alignment[]; // 게이트 안(제출 전이면 빈 배열)
}

function computeTodos(t: TodoInput): Todo[] {
  const todos: Todo[] = [];
  const pendingCandidates = t.candidates.filter((c) => c.status === "pending").length;
  if (pendingCandidates > 0) todos.push({ kind: "review-candidates", label: `확인할 입장 후보 ${pendingCandidates}개`, tab: "stance", targetId: null });
  if (!t.iSubmitted) todos.push({ kind: "submit-stance", label: "내 입장을 제출하세요", tab: "stance", targetId: null });

  for (const c of t.visibleCases) {
    if (c.status !== "open" || !t.targetsOf(c).includes(t.meId)) continue;
    if ((t.answersByCase.get(c.id) ?? []).some((a) => a.participantId === t.meId)) continue;
    todos.push({ kind: "answer-case", label: `사례에 답하기: ${c.question}`, tab: "cases", targetId: c.id });
  }

  const myCardIds = new Set(t.myCards.map((c) => c.id));
  for (const p of t.allParaphrases) {
    if (p.status === "pending" && myCardIds.has(p.cardId)) {
      todos.push({ kind: "respond-paraphrase", label: "내 카드를 바꿔 말한 문장 확인", tab: "stance", targetId: p.id });
    }
  }

  if (t.isOrganizer) {
    const candidates = t.allDivergences.filter((d) => d.status === "candidate").length;
    if (candidates > 0) todos.push({ kind: "triage", label: `분류할 갈린 지점 후보 ${candidates}개`, tab: "triage", targetId: null });
    const hasAccepted = t.allDivergences.some((d) => d.status === "accepted")
      || t.alignments.some((a) => a.status === "accepted" && !a.evidenceChanged);
    if (t.draft && (t.published ? t.draftDiffersFromPublished : hasAccepted)) {
      todos.push({ kind: "publish-brief", label: t.published ? "게시 뒤 바뀐 브리프를 다시 게시" : "사전 브리프 게시", tab: "brief", targetId: null });
    }
    // 여는 사람이 돌려야 다음 단계로 가는 AI 작업. 제출 전에는 visibleCases·sharedCards·allDivergences가 비어 있어 나오지 않는다.
    for (const a of t.agenda) {
      const agendaCases = t.visibleCases.filter((c) => c.agendaId === a.id);
      // 사례는 서로 다른 두 사람 이상의 입장을 비교하므로, 이 안건에 카드를 공유한 사람이 2명 이상일 때만 권한다.
      const hasShared = new Set(t.sharedCards.filter((c) => c.agendaId === a.id).map((c) => c.participantId)).size >= 2;
      if (t.submittedCount >= 2 && hasShared && agendaCases.length === 0) {
        todos.push({ kind: "generate-cases", label: `사례 만들기: ${a.question}`, tab: "cases", targetId: a.id });
      }
      const hasRevealed = agendaCases.some((c) => c.status === "revealed");
      if (hasRevealed && !t.allDivergences.some((d) => d.agendaId === a.id)) {
        todos.push({ kind: "run-comparison", label: `갈린 지점 찾기: ${a.question}`, tab: "cases", targetId: a.id });
      }
    }
    // 정렬: 참여율이 충분한데 아직 유효한 정렬 결과가 없는 안건, 또는 근거가 바뀌어 다시 정렬해야 하는 안건.
    if (t.iSubmitted) {
      for (const p of t.collection.agendas) {
        const a = t.agenda.find((x) => x.id === p.agendaId);
        if (!a) continue;
        const agendaAlns = t.alignments.filter((x) => x.agendaId === p.agendaId && x.status !== "dismissed");
        const hasStale = agendaAlns.some((x) => x.evidenceChanged);
        const canRealign = p.canRunAlign || (p.mode === "insufficient" && p.submitterCount >= 2);
        if (hasStale && canRealign) {
          todos.push({ kind: "run-align", label: `다시 정렬: ${a.question}`, tab: "align", targetId: a.id });
          continue;
        }
        if (!p.canRunAlign) continue;
        if (agendaAlns.some((x) => (x.status === "proposed" || x.status === "accepted") && !x.evidenceChanged)) continue;
        todos.push({ kind: "run-align", label: `정렬을 실행하세요: ${a.question}`, tab: "align", targetId: a.id });
      }
    }
  }

  // 결정권자: 수락된 갈린 지점이나 수락된 decide 정렬 항목이 있는데 결정문(초안·승인)이 없는 안건.
  for (const a of t.agenda) {
    if (a.ownerId !== t.meId || !t.hasActiveOwner(a)) continue;
    const hasBasis = t.allDivergences.some((d) => d.agendaId === a.id && d.status === "accepted")
      || t.alignments.some((aln) => aln.agendaId === a.id && aln.bucket === "decide" && aln.status === "accepted" && !aln.evidenceChanged);
    if (!hasBasis) continue;
    const live = t.decisions.filter((d) => d.agendaId === a.id && (d.status === "draft" || d.status === "approved"));
    if (live.length > 0) {
      // 한 안건에 결정을 여러 건 둘 수 있다. 아직 어떤 결정에도 연결되지 않은 내용 결정 항목이 남아 있으면 이어서 쓰게 한다.
      const items: BasisLike[] = [
        ...t.allDivergences.filter((d) => d.agendaId === a.id && d.status === "accepted"),
        ...t.alignments.filter((aln) => aln.agendaId === a.id && aln.bucket === "decide" && aln.status === "accepted" && !aln.evidenceChanged),
      ].map((x) => ({ id: x.id, category: x.category, route: x.route }));
      const left = uncoveredTargets(items, live).length;
      if (left > 0) todos.push({ kind: "write-decision", label: `남은 결정 쓰기(${left}개): ${a.question}`, tab: "decisions", targetId: a.id });
      continue;
    }
    todos.push({ kind: "write-decision", label: `결정문 쓰기: ${a.question}`, tab: "decisions", targetId: a.id });
  }

  for (const d of t.decisions) {
    if (d.ownerId === t.meId && d.status === "draft") {
      todos.push({ kind: "approve-decision", label: "승인을 기다리는 결정", tab: "decisions", targetId: d.id });
    }
  }
  for (const a of t.actions) {
    if (a.assigneeId !== t.meId) continue;
    if (a.status === "proposed") todos.push({ kind: "accept-action", label: `후속 작업 수락: ${a.text}`, tab: "decisions", targetId: a.id });
    if (a.status === "accepted") todos.push({ kind: "reflect-action", label: `후속 작업 반영 링크 남기기: ${a.text}`, tab: "decisions", targetId: a.id });
  }

  // 이의: 내가 건 열린 이의(해결할 수 있음), 내가 기각할 수 있는 열린 이의.
  const decisionOwner = new Map(t.decisions.map((d) => [d.id, d.ownerId]));
  for (const c of t.concerns) {
    if (c.status !== "open") continue;
    const canDismiss = c.targetType === "decision" ? decisionOwner.get(c.targetId) === t.meId : t.isOrganizer;
    if (c.raiserId !== t.meId && !canDismiss) continue;
    // 갈린 지점 이의 스레드(ConcernThread)는 브리프 탭에만 있으므로 여는 사람도 brief로 보낸다.
    const tab = c.targetType === "decision" ? "decisions" : "brief";
    todos.push({ kind: "resolve-concern", label: c.raiserId === t.meId ? "내가 건 이의" : "처리할 이의", tab, targetId: c.id });
  }

  if (t.isOrganizer) {
    for (const a of t.agenda) {
      if (!t.hasActiveOwner(a)) todos.push({ kind: "assign-owner", label: `결정권자 지정: ${a.question}`, tab: "overview", targetId: a.id });
    }
  }
  return todos;
}

// ---------------------------------------------------------------------------
// 행 → 뷰 타입. 저장용 열(seq, removedAt, meetingId 등)은 내보내지 않는다.

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const bucket = out.get(k);
    if (bucket) bucket.push(item);
    else out.set(k, [item]);
  }
  return out;
}

function toParticipant(p: ParticipantRow) {
  return { id: p.id, meetingId: p.meetingId, name: p.name, roleLabel: p.roleLabel, isOrganizer: p.isOrganizer, tokenVersion: p.tokenVersion, createdAt: p.createdAt };
}

function toParaphrase(p: Paraphrase): Paraphrase {
  return { id: p.id, cardId: p.cardId, cardRevision: p.cardRevision, authorId: p.authorId, text: p.text, status: p.status, reason: p.reason, createdAt: p.createdAt, respondedAt: p.respondedAt };
}

function toCaseView(c: CaseRow, extra: Pick<CaseView, "predicted" | "answerTargets" | "answeredIds" | "myAnswer" | "answers">): CaseView {
  return {
    id: c.id, meetingId: c.meetingId, agendaId: c.agendaId, scenario: c.scenario, question: c.question, rationale: c.rationale,
    discriminating: c.discriminating, origin: c.origin, aiRunId: c.aiRunId, revision: c.revision, status: c.status, outcome: c.outcome,
    revealedAt: c.revealedAt, missingAtReveal: c.missingAtReveal, createdAt: c.createdAt,
    ...extra,
  };
}

function toBriefVersion(b: BriefRow): BriefVersionView {
  return { id: b.id, version: b.version, content: b.content, organizerNote: b.organizerNote, publishedBy: b.publishedBy, publishedAt: b.publishedAt };
}

function toEvent(e: EventRow): DomainEvent {
  return { id: e.id, meetingId: e.meetingId, actorId: e.actorId, type: e.type, targetType: e.targetType, targetId: e.targetId, revision: e.revision, payload: e.payload, privateTo: e.privateTo, at: e.at };
}

function toAction(a: ActionItem): ActionItem {
  return { id: a.id, decisionId: a.decisionId, assigneeId: a.assigneeId, text: a.text, status: a.status, link: a.link, updatedAt: a.updatedAt };
}
