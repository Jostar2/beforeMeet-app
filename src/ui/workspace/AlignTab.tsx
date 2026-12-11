"use client";
// 정렬 탭. 명세: 재설계/설계/화면설계.md "정렬 탭", 아키텍처.md 4.1.
// 수집 현황(참여율·미제출자) → 세 덩어리 목록(이미 맞음 / 정보 공유로 풀림 / 회의에서 정할 것) → 처리됨.
// 여는 사람만 수락·기각한다. 참석자는 accepted만 본다(뷰가 이미 거른다).
import { useState, type FormEvent } from "react";
import { AlertTriangle, ArrowRight, Check, ChevronDown, GitCompareArrows, Info } from "lucide-react";
import type { Alignment } from "@/domain/types";
import type { CollectionAgendaProgress } from "@/domain/view-types";
import { latestRun } from "../format";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { TextArea } from "../kit/Field";
import { List } from "../kit/List";
import { Meta } from "../kit/Meta";
import { NextAction } from "../kit/NextAction";
import { OriginTag } from "../kit/OriginTag";
import { RoleToken } from "../kit/RoleToken";
import { RunStatus } from "../kit/RunStatus";
import { StageLead } from "../kit/StageLead";
import { ALIGN_LEAD_TEXT } from "../labels";
import { roleAvatarSrc, rolePerson } from "../role";
import { CardCitation } from "./CardCitation";
import { useAction } from "./cases/hooks";
import { useFocusTarget } from "./overview/hooks";
import { SubmitLock } from "./SubmitLock";
import type { TabProps } from "./types";
import styles from "./Align.module.css";

type Bucket = Alignment["bucket"];

const BUCKET_TITLE: Record<Bucket, string> = {
  agreed: "이미 맞는 것",
  share: "정보 공유로 풀리는 것",
  decide: "회의에서 정할 것",
};

/** 회의에서 정할 것을 먼저 보여 준다(화면설계.md 순서). */
const BUCKET_ORDER: readonly Bucket[] = ["decide", "share", "agreed"];

function collectionNotice(p: CollectionAgendaProgress): string | null {
  return p.mode === "full" ? null : p.message;
}

export function AlignTab(props: TabProps) {
  if (!props.view.me.submitted) return <SubmitLock view={props.view} tab="align" navigate={props.navigate} />;
  return <Align {...props} />;
}

function Align({ view, send, navigate, focusId }: TabProps) {
  useFocusTarget(focusId);
  const { pending, error, clearError, run } = useAction();
  const [openId, setOpenId] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState<string | null>(null);
  // "정렬 실행"을 누른 안건(돌아가는 표시는 그 안건의 버튼에만. E4 4차, 일반 회의 비평 6번)
  const [runningAgenda, setRunningAgenda] = useState<string | null>(null);
  // 수락·기각을 누른 항목(돌아가는 표시는 클릭한 항목의 버튼에만 격리)
  const [actingId, setActingId] = useState<string | null>(null);

  const isOrganizer = view.me.isOrganizer;
  const byAgenda = new Map<string, (Alignment & { agendaQuestion: string })[]>();
  for (const a of view.alignments) {
    const list = byAgenda.get(a.agendaId) ?? [];
    list.push(a);
    byAgenda.set(a.agendaId, list);
  }
  const cardComparison = view.readiness.submitted > 0 && view.collection.agendas.some((p) => p.submitterCount < view.readiness.submitted);
  // 카드 제출만 있는 안건에 직접 답변 부족 경고를 반복하지 않는다. 직접 답변·결과가 있으면 계속 보여 준다.
  const visibleAgendas = view.collection.agendas.filter((p) => !cardComparison || p.submitterCount > 0 || (byAgenda.get(p.agendaId)?.length ?? 0) > 0);
  // 안건마다 "정렬 실행"을 둘지. 주 버튼(코랄)은 그중 첫 안건 하나, 나머지는 보조(화면에 주 버튼 하나).
  const runState = (progress: CollectionAgendaProgress) => {
    const items = byAgenda.get(progress.agendaId) ?? [];
    const changed = items.some((a) => a.evidenceChanged);
    const lowRate = progress.mode === "insufficient";
    const canForce = lowRate && progress.submitterCount >= 2;
    const showRun = isOrganizer && (progress.canRunAlign || canForce) && (items.length === 0 || changed);
    return { items, changed, lowRate, canForce, showRun };
  };
  const runnable = visibleAgendas.filter((p) => runState(p).showRun);
  const firstRunAgenda = runnable[0]?.agendaId ?? null;
  // 브리프 보기: 수락한 항목이 있을 때. 참석자에게는 게시된 브리프가 있을 때만(게시 전에 누르면 빈 화면. 비평 A5).
  const showBrief = view.alignments.some((a) => a.status === "accepted") && (isOrganizer || view.brief.published);
  // 입장 카드로만 진행해 직접 답변이 없는 회의: 머리 한 문장과 "사례 진행 보기"만 둔다(아래 NextAction과 겹치지 않게. #47 검토 낮음 4).
  const cardsOnly = cardComparison && visibleAgendas.length === 0;
  const totalCases = view.cases.length;
  const revealedCases = view.cases.filter((c) => c.status === "revealed").length;
  const splitCount = view.divergences.filter((d) => d.status === "accepted" || d.status === "candidate" || d.status === "snoozed").length;
  // 머리 큰 문장은 상태, 설명은 그 상태에서 할 일(E4 4차, #47 검토 낮음 4). 역할마다 사실인 문장만.
  const lead = cardsOnly ? { title: ALIGN_LEAD_TEXT.cardsOnly, description: undefined }
    : view.alignments.length > 0 ? { title: ALIGN_LEAD_TEXT.found(view.alignments.length), description: isOrganizer ? ALIGN_LEAD_TEXT.afterOrganizer : ALIGN_LEAD_TEXT.afterParticipant }
    : isOrganizer ? { title: runnable.length > 0 ? ALIGN_LEAD_TEXT.toRun(runnable.length) : ALIGN_LEAD_TEXT.waitAnswers, description: ALIGN_LEAD_TEXT.beforeOrganizer }
    : { title: ALIGN_LEAD_TEXT.waitOrganizer, description: ALIGN_LEAD_TEXT.beforeParticipant };
  const leadAction = cardsOnly ? <Button onClick={() => navigate("cases")}>사례 진행 보기</Button>
    : showBrief ? <Button icon={<ArrowRight size={16} aria-hidden="true" />} onClick={() => navigate("brief")}>브리프 보기</Button> : undefined;
  // "정렬 실행"을 누른 안건의 돌아가는 표시: 보내기가 끝나면(성공·실패·AI 실행 확인 창 취소) 비운다(#47 검토 낮음 2).
  const startAlign = async (agendaId: string, force: boolean) => {
    setRunningAgenda(agendaId);
    await run(() => send({ type: "run-align", agendaId, ...(force ? { force: true } : {}) })); // 실패는 run이 받아 error로 둔다
    setRunningAgenda(null);
  };
  const runForItem = async (itemId: string, fn: () => Promise<unknown>) => {
    setActingId(itemId);
    try {
      return await run(fn);
    } finally {
      setActingId(null);
    }
  };

  return (
    <div className={styles.tab}>
      {error && <Alert tone="error" onDismiss={clearError}>{error}</Alert>}

      {/* 탭 머리는 다른 탭과 같은 틀(StageLead: 큰 문장 + 한 줄 설명 + 행동 하나). 단계 번호("02 · 입장 비교")는 두지 않는다: 회의 단계는 작업공간 머리의 상태 칩 하나가 말한다(E4 4차). */}
      <StageLead id="align-lead" title={lead.title} description={lead.description} action={leadAction} />

      {view.collection.agendas.length === 0 && (
        <EmptyState
          message="아직 안건이 없습니다."
          action={isOrganizer ? <Button variant="secondary" onClick={() => navigate("overview")}>개요에서 안건 추가</Button> : undefined}
        />
      )}
      {cardsOnly && view.collection.agendas.length > 0 ? (
        <section className={styles.cardsSummary} aria-labelledby="align-cards-summary-title">
          <div className={styles.cardsSummaryHead}>
            <h3 id="align-cards-summary-title">사례 비교 진행 현황</h3>
            <p className={styles.cardsSummaryDesc}>이 회의는 입장 카드와 사례 답변으로 관점 차이를 확인하고 있습니다. 안건에 직접 답변을 제출한 경우에만 이 탭에서 정렬을 실행합니다.</p>
          </div>
          <dl className={styles.summaryStats}>
            <div className={styles.summaryStat}>
              <dt>사례</dt>
              <dd className="num">{totalCases}개</dd>
            </div>
            <div className={styles.summaryStat}>
              <dt>답변 공개</dt>
              <dd className="num">{revealedCases}개</dd>
            </div>
            <div className={styles.summaryStat}>
              <dt>갈린 지점</dt>
              <dd className="num">{splitCount}개</dd>
            </div>
          </dl>
          <Meta items={[
            `안건 ${view.agenda.length}개`,
            `입장 제출 ${view.readiness.submitted} / ${view.participants.length}명`,
          ]} />
        </section>
      ) : null}
      {cardComparison && !cardsOnly ? <NextAction
        status={ALIGN_LEAD_TEXT.cardsOnly}
        detail="아래 숫자는 직접 답변만 집계하며, 카드 제출은 포함하지 않습니다."
        action={<Button onClick={() => navigate("cases")}>사례 진행 보기</Button>}
      /> : null}

      {visibleAgendas.map((progress) => {
        const { items, changed, lowRate, canForce, showRun } = runState(progress);
        const question = view.agenda.find((a) => a.id === progress.agendaId)?.question ?? "";
        const notice = collectionNotice(progress);
        const legacyInput = view.readiness.submitted > progress.submitterCount;
        const alignRun = latestRun(view.runs, "align", progress.agendaId);
        const alignActive = !!alignRun && (alignRun.status === "queued" || alignRun.status === "running");
        const alignLoading = (pending && runningAgenda === progress.agendaId) || alignActive;

        return (
          <section className={styles.agenda} key={progress.agendaId} id={progress.agendaId} tabIndex={-1}>
            <h3>{question}</h3>
            <Meta items={[
              `직접 답변 제출 ${progress.submitterCount} / ${progress.participantCount}명`,
              progress.missingNames.length > 0 ? `직접 답변 미제출: ${progress.missingNames.join(", ")}` : null,
            ]} />

            {alignRun ? (
              <RunStatus
                run={alignRun}
                onRetry={isOrganizer && (progress.canRunAlign || canForce) ? () => void startAlign(progress.agendaId, canForce) : undefined}
                retrying={alignLoading}
              />
            ) : null}

            {notice ? legacyInput
              ? (
                <div className={styles.directNotice} role="note">
                  <Info size={15} className={styles.directNoticeIcon} aria-hidden="true" />
                  <span>직접 답변 기준: {notice}</span>
                </div>
              )
              : <Alert tone={lowRate ? "warn" : "info"} announce={false}>{notice}</Alert>
              : null}

            {changed ? (
              <Alert tone="warn" announce={false}>
                {isOrganizer
                  ? "공유한 근거가 바뀌어 이전 정렬 결과가 잠겼습니다. 아래에서 다시 정렬한 뒤 항목을 확인하세요."
                  : "공유한 근거가 바뀌었습니다. 여는 사람이 다시 정렬하면 최신 근거로 갱신됩니다."}
              </Alert>
            ) : null}

            {showRun && (
              <div className={styles.runPrompt} data-tour="align-run">
                {/* 정렬 전 기본 상태("아직 정렬하지 않았습니다")는 탭 머리 "정렬할 안건 n개"가 말한다(E4 6차: 안건마다 같은 회색 문장을 되풀이하지 않는다).
                    다시 정렬·참여율 주의처럼 그 안건에만 있는 사실은 남긴다. */}
                {changed || lowRate ? (
                  <>
                    <GitCompareArrows size={24} aria-hidden="true" />
                    <p>
                      {changed
                        ? "바뀐 카드·답변 기준으로 다시 정렬해 최신 공통점과 갈린 지점을 확인하세요."
                        : "참여율이 낮아 자동 정렬을 멈췄습니다. 강제로 실행하면 결과에 참여율 주의 표시가 함께 남습니다."}
                    </p>
                  </>
                ) : null}
                <Button
                  variant={progress.agendaId === firstRunAgenda ? "primary" : "secondary"}
                  loading={alignLoading}
                  disabled={alignActive}
                  onClick={() => void startAlign(progress.agendaId, canForce)}
                >
                  {changed ? "다시 정렬" : lowRate ? "그래도 정렬 실행" : "정렬 실행"}
                </Button>
              </div>
            )}

            {items.length === 0 && !showRun && !alignActive && alignRun?.status !== "failed" && (
              <EmptyState
                message={isOrganizer
                  ? "아직 정렬할 직접 답변이 충분하지 않습니다. 참석자 답변이 모이면 정렬을 실행할 수 있습니다."
                  : "직접 답변 정렬 결과가 아직 없습니다. 여는 사람이 정렬을 실행하고 수락하면 여기에 표시됩니다."}
              />
            )}

            {items.length > 0 ? (
              <div className={styles.buckets} data-tour="align-buckets">
                {BUCKET_ORDER.map((bucket) => {
                  const group = items.filter((a) => a.bucket === bucket);
                  if (group.length === 0) return null;
                  return (
                    <section className={styles.bucket} key={bucket}>
                      <h4><span className={styles.bucketDot} data-bucket={bucket} />{BUCKET_TITLE[bucket]}<span className={styles.count}>{group.length}</span></h4>
                      <List label={`${BUCKET_TITLE[bucket]} 항목`}>
                        {group.map((a) => {
                          const itemActing = pending && actingId === a.id;
                          const otherActing = pending && actingId !== null && actingId !== a.id;
                          const isOpen = openId === a.id;
                          const detailId = `align-detail-${a.id}`;
                          return (
                            <li className={styles.item} key={a.id} id={a.id} tabIndex={-1}>
                              <button
                                className={styles.itemTitle}
                                type="button"
                                aria-expanded={isOpen}
                                aria-controls={detailId}
                                onClick={() => setOpenId(isOpen ? null : a.id)}
                              >
                                <span className={styles.itemTitleText}>{a.summary}</span>
                                <span className={styles.itemToggle}>
                                  {a.status === "accepted" ? <Check size={15} className={styles.acceptedIcon} aria-label="수락됨" /> : <span className={styles.detailsHint}>근거 보기</span>}
                                  <ChevronDown size={15} className={[styles.chevron, isOpen ? styles.chevronOpen : ""].filter(Boolean).join(" ")} aria-hidden="true" />
                                </span>
                              </button>
                              <Meta items={[
                                a.evidenceChanged ? "근거 변경됨" : a.status === "accepted" ? "수락됨" : "제안",
                                <OriginTag key="origin" origin={a.origin} />,
                                a.note,
                              ]} />
                              {a.confidence === "low" ? (
                                <div className={styles.lowConfidence} role="note">
                                  <AlertTriangle size={14} className={styles.lowConfidenceIcon} aria-hidden="true" />
                                  <p className={styles.lowConfidenceText}>
                                    <strong>참여율 낮음</strong> · 일부 참석자 답변만으로 정리한 제안입니다. 근거를 확인한 뒤 결정하세요.
                                  </p>
                                </div>
                              ) : null}
                              {isOpen && <AlignmentDetail id={detailId} alignment={a} view={view} />}
                              {isOrganizer && a.status === "proposed" && !a.evidenceChanged && (
                                <div className={styles.itemActions}>
                                  {/* 수락·기각은 분류함과 같은 기본 크기(누름 높이 44. E4 4차) */}
                                  <Button
                                    variant="primary"
                                    loading={itemActing}
                                    disabled={otherActing}
                                    onClick={() => void runForItem(a.id, () => send({ type: "accept-alignment", alignmentId: a.id }))}
                                  >
                                    수락
                                  </Button>
                                  <Button
                                    id={`align-dismiss-${a.id}`}
                                    variant="ghost"
                                    disabled={itemActing || otherActing}
                                    onClick={() => setDismissing(dismissing === a.id ? null : a.id)}
                                  >
                                    기각
                                  </Button>
                                  {dismissing === a.id && (
                                    <DismissForm
                                      pending={itemActing}
                                      onCancel={() => {
                                        setDismissing(null);
                                        requestAnimationFrame(() => document.getElementById(`align-dismiss-${a.id}`)?.focus());
                                      }}
                                      onSubmit={async (reason) => {
                                        const ok = await runForItem(a.id, () => send({ type: "dismiss-alignment", alignmentId: a.id, reason }));
                                        if (ok) setDismissing(null);
                                      }}
                                    />
                                  )}
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </List>
                    </section>
                  );
                })}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

function AlignmentDetail({ id, alignment, view }: { id: string; alignment: Alignment & { agendaQuestion: string }; view: TabProps["view"] }) {
  const name = (pid: string) => view.participants.find((p) => p.id === pid)?.name ?? "참석자";
  const informFrom = alignment.inform ? rolePerson(view, alignment.inform.fromId) : null;
  return (
    <div id={id} className={styles.detail}>
      <Meta items={[
        alignment.participantIds.map(name).join(" · "),
        `근거 ${alignment.citations.length}개`,
      ]} />
      <div className={styles.citations}>{alignment.citations.map((ref) => <CardCitation key={`${ref.type}:${ref.id}`} view={view} target={ref} defaultOpen />)}</div>
      {alignment.inform && informFrom && (
        <div className={styles.informBlock}>
          <div className={styles.informFlow}>
            <span className={styles.personInline}>
              <RoleToken size="sm" tone={informFrom.tone} initial={informFrom.initial} avatarSrc={roleAvatarSrc(informFrom.tone)} />
              <span className={styles.personName}>{name(alignment.inform.fromId)}</span>
            </span>
            <ArrowRight size={14} className={styles.flowArrow} aria-hidden="true" />
            <span className="sr-only">에게서</span>
            <span className={styles.recipientGroup}>
              {alignment.inform.toIds.map((toId) => {
                const to = rolePerson(view, toId);
                return (
                  <span key={toId} className={styles.personInline}>
                    <RoleToken size="sm" tone={to.tone} initial={to.initial} avatarSrc={roleAvatarSrc(to.tone)} />
                    <span className={styles.personName}>{name(toId)}</span>
                  </span>
                );
              })}
            </span>
          </div>
          <p className={styles.informWhat}>{alignment.inform.what}</p>
        </div>
      )}
    </div>
  );
}

/** 기각 사유 입력. 사유가 있어야 한다(서버도 요구한다). */
function DismissForm({ pending, onCancel, onSubmit }: {
  pending: boolean;
  onCancel: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim() || pending) return;
    void onSubmit(reason.trim());
  }
  return (
    <form
      className={styles.dismissForm}
      onSubmit={handleSubmit}
      aria-label="정렬 항목 기각"
      onKeyDown={(e) => { if (e.key === "Escape" && !pending) { e.stopPropagation(); onCancel(); } }}
    >
      <TextArea
        label="기각 사유"
        hint="나중에 왜 뺐는지 남습니다. 회의에서 다시 꺼낼 근거가 됩니다."
        value={reason}
        maxLength={500}
        rows={2}
        autoFocus
        disabled={pending}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className={styles.dismissActions}>
        <Button
          type="submit"
          size="sm"
          variant="danger"
          loading={pending}
          disabled={reason.trim() === ""}
        >
          기각
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={onCancel}>취소</Button>
      </div>
    </form>
  );
}
