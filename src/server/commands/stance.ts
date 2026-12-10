// 작업물·입장 후보·입장 카드·제출·바꿔 말하기 명령. 담당: A1. 명세: docs/spec/domain.md
import { DomainError, conflict, forbidden, invalid, notFound } from "@/domain/errors";
import type { Artifact, CardKind, Id, StanceCard } from "@/domain/types";
import { get, insert, list, query, remove, update } from "../repo";
import { emit, type Actor, type Ctx, type HandlerMap } from "../context";
import { AI_LIMITS, checkArtifact, type ExistingArtifacts } from "../limits";
import { purgeVacuum } from "../db";
import { createRun } from "@/ai/jobs";

function requireAgenda(ctx: Ctx, meetingId: Id, agendaId: Id): void {
  const agenda = get(ctx.db, "agenda", { id: agendaId });
  if (!agenda || agenda.meetingId !== meetingId) throw invalid("이 회의의 안건이 아닙니다.");
}

/** 목적 이해 카드(kind goal)만 안건 없이 둔다. */
function checkKindAgenda(kind: CardKind, agendaId: Id | null): void {
  if (kind === "goal" && agendaId !== null) throw invalid("목적 이해 카드는 안건에 붙일 수 없습니다.");
  if (kind !== "goal" && agendaId === null) throw invalid("목적 이해 카드가 아니면 안건을 골라야 합니다.");
}

function isSubmitted(ctx: Ctx, participantId: Id): boolean {
  return Boolean(get(ctx.db, "submissions", { participantId })?.submittedAt);
}

/**
 * 진행 중(최근 20분 이내 시작)인 extract 실행이 있으면 제출·원문 파기를 막는다.
 * submit-stance와 submit-response(모든 안건 제출) 양쪽에서 공용으로 부른다.
 */
export function assertNoExtractionInFlight(ctx: Ctx, participantId: Id, now: string): void {
  const since = new Date(Date.parse(now) - AI_LIMITS.activeRunMaxAgeMs).toISOString();
  const extracting = query(
    ctx.db,
    "aiRuns",
    "actorId = ? AND stage = 'extract' AND status IN ('queued', 'running') AND startedAt > ?",
    [participantId, since],
  );
  if (extracting.length > 0) {
    throw invalid("입장 후보를 뽑는 중입니다. 끝난 뒤에 제출하세요. 제출하면 작업물 원문을 서버에서 지웁니다.");
  }
}

/**
 * 원문이 사라질 때 제외(excluded)한 후보의 근거 인용(evidence[].quote)도 비운다. 위치(artifactId·startLine·endLine)는 남긴다.
 * 제외한 후보는 카드가 되지 않고 다시 포함할 수도 없어(resolve-candidate는 pending·deferred만) 인용을 쓸 곳이 없다.
 * 포함·보류·확인 전 후보의 인용은 카드 근거로 소유자에게 남긴다(docs/spec/domain.md "제출과 원문 파기").
 * artifactIds를 주면 그 작업물을 가리키는 근거만 비운다. 인용을 비운 후보 수를 돌려준다. 같은 트랜잭션에서 부른다.
 */
export function clearExcludedQuotes(ctx: Ctx, participantId: Id, artifactIds?: ReadonlySet<Id>): number {
  let changed = 0;
  for (const c of list(ctx.db, "candidates", { participantId, status: "excluded" })) {
    let touched = false;
    const evidence = c.evidence.map((e) => {
      if (e.quote === "" || (artifactIds && !artifactIds.has(e.artifactId))) return e;
      touched = true;
      return { ...e, quote: "" };
    });
    if (!touched) continue;
    update(ctx.db, "candidates", { id: c.id }, { evidence });
    changed++;
  }
  return changed;
}

/** 본인 카드. 남의 카드면 forbidden, 고칠 수 없는 상태면 invalid. */
function requireOwnEditableCard(ctx: Ctx, actor: Actor, cardId: Id): StanceCard {
  const card = get(ctx.db, "cards", { id: cardId });
  if (!card || card.meetingId !== actor.meetingId) throw notFound("입장 카드");
  if (card.participantId !== actor.participantId) throw forbidden("자기 입장 카드만 고칠 수 있습니다.");
  if (card.status === "withdrawn") throw invalid("철회한 입장 카드는 고칠 수 없습니다.");
  return card;
}

function emitCard(ctx: Ctx, actor: Actor, type: string, card: StanceCard, payload: Record<string, unknown> = {}): void {
  emit(ctx, {
    meetingId: actor.meetingId, actorId: actor.participantId, type, targetType: "card", targetId: card.id,
    revision: card.revision, payload,
    // draft 카드는 본인만 본다.
    privateTo: card.status === "draft" ? actor.participantId : null,
  });
}

/**
 * shared 카드가 바뀌거나 철회됐을 때의 연쇄. 같은 트랜잭션에서 부른다.
 * 바꿔 말하기 pending/confirmed → stale, 그 카드나 그 카드의 바꿔 말하기를 인용한 분류 항목
 * (candidate/accepted/snoozed/declined. 보류·기각은 다시 수락될 수 있다) → evidenceChanged,
 * 그 분류 항목을 묶은 draft 결정 → evidenceChanged, approved 결정의 판례 → evidenceChanged(snapshot은 그대로).
 */
function cascadeCardChange(ctx: Ctx, card: StanceCard) {
  const paraphrases = query(ctx.db, "paraphrases", "cardId = ? AND status IN ('pending', 'confirmed')", [card.id]);
  // 상태를 바꾸기 전에 이 카드의 바꿔 말하기 id를 모두 모은다(거절된 것도 인용될 수 있다).
  const paraphraseIds = new Set(list(ctx.db, "paraphrases", { cardId: card.id }).map((p) => p.id));
  for (const p of paraphrases) update(ctx.db, "paraphrases", { id: p.id }, { status: "stale" });

  const divergences = query(ctx.db, "divergences", "meetingId = ? AND status IN ('candidate', 'accepted', 'snoozed', 'declined')", [card.meetingId])
    .filter((d) => d.citations.some((ref) => (ref.type === "card" && ref.id === card.id) || (ref.type === "paraphrase" && paraphraseIds.has(ref.id))));
  const divergenceIds = new Set(divergences.map((d) => d.id));
  for (const d of divergences) {
    if (!d.evidenceChanged) update(ctx.db, "divergences", { id: d.id }, { evidenceChanged: true });
  }

  const alignments = list(ctx.db, "alignments", { meetingId: card.meetingId })
    .filter((a) => a.status !== "dismissed" && a.citations.some((ref) => (ref.type === "card" && ref.id === card.id) || (ref.type === "paraphrase" && paraphraseIds.has(ref.id))));
  const alignmentIds = new Set(alignments.map((a) => a.id));
  const changedDecideAgendas = new Set(alignments.filter((a) => a.bucket === "decide" && a.status === "accepted").map((a) => a.agendaId));
  for (const a of alignments) update(ctx.db, "alignments", { id: a.id }, { evidenceChanged: true });

  let decisions = 0;
  let precedents = 0;
  const basisIds = new Set([...divergenceIds, ...alignmentIds]);
  if (basisIds.size > 0 || changedDecideAgendas.size > 0) {
    const linked = query(ctx.db, "decisions", "meetingId = ? AND status IN ('draft', 'approved')", [card.meetingId])
      .filter((d) => d.divergenceIds.some((id) => basisIds.has(id)) || (d.divergenceIds.length === 0 && changedDecideAgendas.has(d.agendaId)));
    for (const decision of linked) {
      if (decision.status === "draft") {
        decisions++;
        if (!decision.evidenceChanged) update(ctx.db, "decisions", { id: decision.id }, { evidenceChanged: true });
        continue;
      }
      // 승인된 결정은 고치지 않는다. 판례에 "근거 변경됨" 표시만 남긴다.
      const precedent = get(ctx.db, "precedents", { decisionId: decision.id });
      if (precedent) {
        precedents++;
        if (!precedent.evidenceChanged) update(ctx.db, "precedents", { id: precedent.id }, { evidenceChanged: true });
      }
    }
  }
  return { staleParaphrases: paraphrases.length, divergences: divergences.length, decisions, precedents };
}

/** 작업물 한 행을 검사해 넣는다. 같은 이름·내용이 이미 있으면 기존 행을 duplicate로 돌려준다. */
function addArtifactRow(
  ctx: Ctx,
  actor: Actor,
  item: { name: string; kind: Artifact["kind"]; content: string },
  existing: ExistingArtifacts,
  mine: Artifact[],
): { added: Artifact | null; duplicate: Artifact | null } {
  const checked = checkArtifact({ name: item.name, content: item.content }, existing);
  const dup = mine.find((a) => a.name === item.name && a.sha256 === checked.sha256);
  if (dup) return { added: null, duplicate: dup };
  const artifact: Artifact = {
    id: ctx.newId("artifact"), participantId: actor.participantId, kind: item.kind, name: item.name, content: item.content,
    sha256: checked.sha256, lineCount: checked.lineCount, createdAt: ctx.now(), purgedAt: null,
  };
  insert(ctx.db, "artifacts", artifact);
  emit(ctx, {
    meetingId: actor.meetingId, actorId: actor.participantId, type: "artifact.added", targetType: "artifact", targetId: artifact.id,
    payload: { name: artifact.name, kind: artifact.kind, lineCount: artifact.lineCount }, privateTo: actor.participantId,
  });
  return { added: artifact, duplicate: null };
}

export const stanceHandlers: HandlerMap = {
  "add-artifact": (ctx, actor, cmd) => {
    // 제출 뒤에는 원문을 두지 않는다(submit-stance가 지운다). 그 뒤에 올리면 지워지지 않은 채 남으므로 막는다.
    if (isSubmitted(ctx, actor.participantId)) {
      throw invalid("입장을 제출한 뒤에는 작업물 원문을 올릴 수 없습니다. 제출 전에만 올릴 수 있습니다.");
    }
    const mine = list(ctx.db, "artifacts", { participantId: actor.participantId });
    const totalBytes = mine.reduce((sum, a) => sum + Buffer.byteLength(a.content, "utf8"), 0);
    const { added, duplicate } = addArtifactRow(ctx, actor, cmd, { count: mine.length, totalBytes }, mine);
    // 같은 이름·같은 내용(sha256)이 이미 있으면 올린 것으로 친다(제출 실패 뒤 재시도 허용).
    if (duplicate) return { result: { artifactId: duplicate.id } };
    return { result: { artifactId: added!.id } };
  },

  "add-artifacts": (ctx, actor, cmd) => {
    if (isSubmitted(ctx, actor.participantId)) {
      throw invalid("입장을 제출한 뒤에는 작업물 원문을 올릴 수 없습니다. 제출 전에만 올릴 수 있습니다.");
    }
    // 한 트랜잭션: 하나라도 거부되면 묶음 전체를 올리지 않고 그 파일 이름을 알린다.
    const mine = list(ctx.db, "artifacts", { participantId: actor.participantId });
    const existing = { count: mine.length, totalBytes: mine.reduce((sum, a) => sum + Buffer.byteLength(a.content, "utf8"), 0) };
    const artifactIds: string[] = [];
    const skipped: string[] = [];
    for (const item of cmd.items) {
      let added: Artifact | null;
      try {
        ({ added } = addArtifactRow(ctx, actor, item, existing, mine));
      } catch (error) {
        if (error instanceof DomainError) throw invalid(`${item.name}: ${error.message}`);
        throw error;
      }
      if (!added) { skipped.push(item.name); continue; }
      mine.push(added);
      existing.count++;
      existing.totalBytes += Buffer.byteLength(added.content, "utf8");
      artifactIds.push(added.id);
    }
    return { result: { artifactIds, skipped } };
  },

  "remove-artifact": (ctx, actor, cmd) => {
    const artifact = get(ctx.db, "artifacts", { id: cmd.artifactId });
    // 남의 작업물은 있는지조차 알리지 않는다.
    if (!artifact || artifact.participantId !== actor.participantId) throw notFound("작업물");
    // 확인 전·포함·보류 후보의 evidence에는 quote 사본이 남는다(소유자만 본다). 제외한 후보의 인용은 원문과 함께 비운다.
    remove(ctx.db, "artifacts", { id: artifact.id });
    clearExcludedQuotes(ctx, actor.participantId, new Set([artifact.id]));
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "artifact.removed", targetType: "artifact", targetId: artifact.id,
      payload: { name: artifact.name }, privateTo: actor.participantId,
    });
    return { result: { artifactId: artifact.id } };
  },

  "run-extraction": (ctx, actor, cmd) => {
    const artifactIds = [...new Set(cmd.artifactIds)];
    for (const artifactId of artifactIds) {
      const artifact = get(ctx.db, "artifacts", { id: artifactId });
      if (!artifact || artifact.participantId !== actor.participantId) throw notFound("작업물");
      if (artifact.purgedAt !== null) {
        throw invalid(`"${artifact.name}"의 원문은 제출할 때 지웠습니다. 다시 뽑으려면 파일을 다시 올리세요.`);
      }
    }
    // 요청 이벤트는 createRun이 남긴다(ai.queued, 본인에게만).
    const runId = createRun(ctx, actor, { stage: "extract", artifactIds });
    return { result: { runId }, afterCommit: [() => ctx.ai.start(runId)] };
  },

  "run-compress": (ctx, actor, cmd) => {
    const runId = createRun(ctx, actor, { stage: "compress", agendaId: cmd.agendaId });
    return { result: { runId }, afterCommit: [() => ctx.ai.start(runId)] };
  },

  "run-align": (ctx, actor, cmd) => {
    const runId = createRun(ctx, actor, { stage: "align", agendaId: cmd.agendaId, force: cmd.force });
    return { result: { runId }, afterCommit: [() => ctx.ai.start(runId)] };
  },
  "resolve-candidate": (ctx, actor, cmd) => {
    const candidate = get(ctx.db, "candidates", { id: cmd.candidateId });
    if (!candidate || candidate.participantId !== actor.participantId) throw notFound("입장 후보");
    if (candidate.status !== "pending" && candidate.status !== "deferred") throw invalid("이미 처리한 입장 후보입니다.");

    if (cmd.action !== "include") {
      const status = cmd.action === "exclude" ? "excluded" : "deferred";
      update(ctx.db, "candidates", { id: candidate.id }, { status });
      emit(ctx, {
        meetingId: actor.meetingId, actorId: actor.participantId, type: `candidate.${status}`, targetType: "candidate", targetId: candidate.id,
        privateTo: actor.participantId,
      });
      return { result: { candidateId: candidate.id, status } };
    }

    const kind = cmd.kind ?? candidate.kind;
    // 타입상 후보 종류에는 goal이 없지만 저장된 값이 어긋났을 때를 막는다.
    if ((kind as CardKind) === "goal") throw invalid("목적 이해 카드는 후보에서 만들 수 없습니다. 직접 작성하세요.");
    const agendaId = cmd.agendaId ?? candidate.agendaId;
    if (agendaId === null) throw invalid("이 후보를 붙일 안건을 골라야 합니다.");
    requireAgenda(ctx, actor.meetingId, agendaId);

    if (cmd.text === "") throw invalid("고친 문장이 비어 있습니다.");
    // 후보 문장과 똑같이 보내면 고친 것으로 보지 않는다.
    const edited = cmd.text !== null && cmd.text !== candidate.text;
    const now = ctx.now();
    const card: StanceCard = {
      id: ctx.newId("card"),
      participantId: actor.participantId,
      meetingId: actor.meetingId,
      agendaId,
      kind,
      text: edited ? (cmd.text as string) : candidate.text,
      origin: edited ? "ai-edited" : "ai-verbatim",
      candidateId: candidate.id,
      revision: 1,
      status: isSubmitted(ctx, actor.participantId) ? "shared" : "draft",
      createdAt: now,
      updatedAt: now,
    };
    insert(ctx.db, "cards", card);
    update(ctx.db, "candidates", { id: candidate.id }, { status: "included" });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "candidate.included", targetType: "candidate", targetId: candidate.id,
      payload: { cardId: card.id }, privateTo: actor.participantId,
    });
    if (card.status === "shared") emitCard(ctx, actor, "card.shared", card);
    return { result: { candidateId: candidate.id, status: "included", cardId: card.id } };
  },

  "create-card": (ctx, actor, cmd) => {
    checkKindAgenda(cmd.kind, cmd.agendaId);
    if (cmd.agendaId !== null) requireAgenda(ctx, actor.meetingId, cmd.agendaId);
    const now = ctx.now();
    const card: StanceCard = {
      id: ctx.newId("card"),
      participantId: actor.participantId,
      meetingId: actor.meetingId,
      agendaId: cmd.agendaId,
      kind: cmd.kind,
      text: cmd.text,
      origin: "manual",
      candidateId: null,
      revision: 1,
      status: isSubmitted(ctx, actor.participantId) ? "shared" : "draft",
      createdAt: now,
      updatedAt: now,
    };
    insert(ctx.db, "cards", card);
    emitCard(ctx, actor, card.status === "shared" ? "card.shared" : "card.created", card);
    return { result: { cardId: card.id } };
  },

  "update-card": (ctx, actor, cmd) => {
    const card = requireOwnEditableCard(ctx, actor, cmd.cardId);
    if (card.revision !== cmd.expectedRevision) throw conflict();
    checkKindAgenda(cmd.kind, card.agendaId);
    if (card.text === cmd.text && card.kind === cmd.kind) return { result: { cardId: card.id, revision: card.revision } };

    const next: StanceCard = {
      ...card,
      text: cmd.text,
      kind: cmd.kind,
      revision: card.revision + 1,
      // AI 문장을 고치면 출처 표시를 "AI 제안 → 본인 수정"으로 바꾼다.
      origin: card.origin === "ai-verbatim" && card.text !== cmd.text ? "ai-edited" : card.origin,
      updatedAt: ctx.now(),
    };
    update(ctx.db, "cards", { id: card.id }, { text: next.text, kind: next.kind, revision: next.revision, origin: next.origin, updatedAt: next.updatedAt });
    const effects = card.status === "shared" ? cascadeCardChange(ctx, next) : null;
    emitCard(ctx, actor, "card.updated", next, effects ? { effects } : {});
    return { result: { cardId: card.id, revision: next.revision } };
  },

  "withdraw-card": (ctx, actor, cmd) => {
    const card = requireOwnEditableCard(ctx, actor, cmd.cardId);
    const wasShared = card.status === "shared";
    const next: StanceCard = { ...card, status: "withdrawn", updatedAt: ctx.now() };
    update(ctx.db, "cards", { id: card.id }, { status: next.status, updatedAt: next.updatedAt });
    const effects = wasShared ? cascadeCardChange(ctx, next) : null;
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "card.withdrawn", targetType: "card", targetId: card.id,
      revision: card.revision, payload: effects ? { effects } : {},
      privateTo: wasShared ? null : actor.participantId,
    });
    return { result: { cardId: card.id } };
  },

  "submit-stance": (ctx, actor) => {
    const submission = get(ctx.db, "submissions", { participantId: actor.participantId });
    if (submission?.submittedAt) throw invalid("이미 입장을 제출했습니다.");
    const pending = list(ctx.db, "candidates", { participantId: actor.participantId, status: "pending" });
    if (pending.length > 0) throw invalid(`확인하지 않은 입장 후보가 ${pending.length}개 남아 있습니다. 포함·제외·보류 중 하나를 고르세요.`);
    const cards = query(ctx.db, "cards", "participantId = ? AND status IN ('draft', 'shared')", [actor.participantId]);
    if (!cards.some((c) => c.kind === "goal")) throw invalid("이 회의의 목적을 내 말로 적은 목적 이해 카드가 1개 이상 있어야 제출할 수 있습니다.");
    const now = ctx.now();
    // 원문을 지운 뒤에는 후보를 다시 뽑을 수 없다. 돌고 있는 추출이 있으면 파기 전에 끝내도록 거부한다.
    assertNoExtractionInFlight(ctx, actor.participantId, now);
    const drafts = cards.filter((c) => c.status === "draft");
    for (const c of drafts) update(ctx.db, "cards", { id: c.id }, { status: "shared", updatedAt: now });
    // 원칙: 제출하면 작업물·붙여넣기 원문은 서버에 두지 않는다(docs/spec/domain.md Artifact).
    // 카드 근거인 후보의 evidence.quote는 남고, 제외한 후보의 인용은 비운다(clearExcludedQuotes).
    let purged = 0;
    for (const a of list(ctx.db, "artifacts", { participantId: actor.participantId })) {
      if (a.purgedAt === null && a.content !== "") {
        update(ctx.db, "artifacts", { id: a.id }, { content: "", purgedAt: now });
        purged++;
      }
    }
    for (const p of list(ctx.db, "pastes", { participantId: actor.participantId })) {
      if (p.content !== null) {
        update(ctx.db, "pastes", { id: p.id }, { content: null, purgedAt: now });
        purged++;
      }
    }
    purged += clearExcludedQuotes(ctx, actor.participantId);
    if (submission) update(ctx.db, "submissions", { participantId: actor.participantId }, { submittedAt: now });
    else insert(ctx.db, "submissions", { participantId: actor.participantId, submittedAt: now });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "stance.submitted", targetType: "participant", targetId: actor.participantId,
      payload: { sharedCards: cards.length },
    });
    // 실제로 지운 행이 있을 때만 VACUUM(동기, DB 전체 재작성)한다. 지울 것이 없으면 제출 응답을 늦추지 않는다.
    return {
      result: { submittedAt: now, sharedCards: cards.length },
      ...(purged > 0 ? { afterCommit: [() => purgeVacuum(ctx.db)] } : {}),
    };
  },

  "paraphrase-card": (ctx, actor, cmd) => {
    if (!isSubmitted(ctx, actor.participantId)) throw forbidden("입장을 제출한 뒤에 다른 사람의 카드를 바꿔 말할 수 있습니다.");
    const card = get(ctx.db, "cards", { id: cmd.cardId });
    // 남의 draft 카드는 있는지조차 알리지 않는다.
    if (!card || card.meetingId !== actor.meetingId || (card.status === "draft" && card.participantId !== actor.participantId)) {
      throw notFound("입장 카드");
    }
    if (card.participantId === actor.participantId) throw invalid("자기 카드는 바꿔 말할 수 없습니다.");
    if (card.status !== "shared") throw invalid("철회된 카드는 바꿔 말할 수 없습니다.");
    if (card.revision !== cmd.cardRevision) throw conflict("카드가 그사이 고쳐졌습니다. 새로 불러와 바뀐 문장을 보고 다시 쓰세요.");

    const previous = list(ctx.db, "paraphrases", { cardId: card.id, authorId: actor.participantId, status: "pending" });
    for (const p of previous) update(ctx.db, "paraphrases", { id: p.id }, { status: "stale" });
    const paraphraseId = ctx.newId("paraphrase");
    insert(ctx.db, "paraphrases", {
      id: paraphraseId,
      meetingId: actor.meetingId,
      cardId: card.id,
      cardRevision: card.revision,
      authorId: actor.participantId,
      text: cmd.text,
      status: "pending",
      reason: null,
      createdAt: ctx.now(),
      respondedAt: null,
    });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "paraphrase.created", targetType: "paraphrase", targetId: paraphraseId,
      revision: card.revision, payload: { cardId: card.id, replaced: previous.map((p) => p.id) },
    });
    return { result: { paraphraseId } };
  },

  "respond-paraphrase": (ctx, actor, cmd) => {
    const paraphrase = get(ctx.db, "paraphrases", { id: cmd.paraphraseId });
    if (!paraphrase || paraphrase.meetingId !== actor.meetingId) throw notFound("바꿔 말하기");
    const card = get(ctx.db, "cards", { id: paraphrase.cardId });
    if (!card) throw notFound("입장 카드");
    if (card.participantId !== actor.participantId) throw forbidden("카드 주인만 바꿔 말하기에 답할 수 있습니다.");
    if (paraphrase.status !== "pending") throw invalid("이미 답했거나 더 이상 유효하지 않은 바꿔 말하기입니다.");
    if (card.revision !== paraphrase.cardRevision || card.status !== "shared") {
      // 오류를 던지면 트랜잭션이 되돌려지므로 stale 기록은 남지 않는다. 정상 흐름에서는 카드 수정·철회가 이미 stale로 바꿔 둔다.
      throw invalid("카드가 바뀐 뒤에 쓴 바꿔 말하기가 아니라서 답할 수 없습니다. 상대가 바뀐 카드를 보고 다시 써야 합니다.");
    }
    const reason = cmd.reason === null || cmd.reason === "" ? null : cmd.reason;
    if (cmd.verdict === "rejected" && reason === null) throw invalid("거절하려면 사유를 적어야 합니다.");
    const respondedAt = ctx.now();
    update(ctx.db, "paraphrases", { id: paraphrase.id }, { status: cmd.verdict, reason, respondedAt });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: `paraphrase.${cmd.verdict}`, targetType: "paraphrase", targetId: paraphrase.id,
      revision: paraphrase.cardRevision, payload: { cardId: card.id },
    });
    return { result: { paraphraseId: paraphrase.id, status: cmd.verdict } };
  },
};
