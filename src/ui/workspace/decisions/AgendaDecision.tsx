"use client";
// 안건 하나의 결정(id = agendaId). 명세: docs/spec/screens.md "결정" (DACI, rfcbot, MADR)
// 화면 규칙(ui-rules 12절): 안건마다 한 장(1px 테두리 카드). 머리(한 줄 "결정 · 안건 n · 결정권자 · 되돌림" + 질문) → 승인 전이면 초안 없음·초안 있음·고치는 중,
// 승인 뒤면 세 덩어리(결정 문장 / 이유 / 결정자·근거 한 줄) → 그 아래 조용한 접힘(결정 기록 · 후속 작업 · 이의).
import { Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { coveredByLive, isContentDecision, uncoveredTargets } from "@/domain/decision-basis";
import type { AgendaItem, Decision, Divergence } from "@/domain/types";
import type { AiRunView, MeetingView, PrecedentListItem } from "@/domain/view-types";
import { cleanDisplayProse, latestRun } from "../../format";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { Label } from "../../kit/Label";
import { Meta } from "../../kit/Meta";
import { NextAction } from "../../kit/NextAction";
import { ApprovalStatus } from "../../kit/StatusLozenge";
import { DECISION_TEXT, REVERSIBILITY_LABEL } from "../../labels";
import { ConcernThread, type ConcernThreadProps } from "../brief/ConcernThread";
import type { People } from "../brief/shared";
import type { TabProps } from "../types";
import { agendaLabel } from "../cases/model";
import { startScrollWatch, type ScrollWatchHandle } from "../navFocus";
import { ActionList } from "./ActionList";
import { basisSummary, DivergenceList } from "./DecisionBasis";
import { DecisionEditor, type DraftArrival } from "./DecisionEditor";
import { DecisionFacts, DecisionRead, RecordRows, recordSummary, type AgendaFact } from "./DecisionRead";
import { GithubPrDialog } from "./GithubPrDialog";
import { blockingConcerns, decisionsOfAgenda, precedentCodeOf } from "./model";
import styles from "./decisions.module.css";

/** 결정 한 건의 이의 영역 id. 이의 동작으로 누른 버튼이 사라지면 DecisionsTab이 이 영역으로 포커스를 옮긴다. */
export const concernsId = (decisionId: string) => `decision-concerns-${decisionId}`;

/** 결정 대상(결정 id)마다 이의 성공 알림 한 줄을 그릴 글자와 바꾸는 함수(결정 탭 전체에 하나, DecisionsTab이 든다). */
export type ConcernNoticeFor = (key: string) => NonNullable<ConcernThreadProps["notice"]>;

export interface AgendaDecisionProps {
  agenda: AgendaItem;
  concernNotice: ConcernNoticeFor;
  view: MeetingView;
  token?: string;
  send: TabProps["send"];
  navigate: TabProps["navigate"];
  people: People;
  precedents: PrecedentListItem[] | null;
  precedentsError: string | null;
}

export function AgendaDecision({ agenda, view, token, send, navigate, people, precedents, precedentsError, concernNotice }: AgendaDecisionProps) {
  const meId = view.me.participantId;
  const ownerPresent = !!agenda.ownerId && view.participants.some((p) => p.id === agenda.ownerId);
  const isOwner = ownerPresent && agenda.ownerId === meId;
  const decisions = decisionsOfAgenda(view.decisions, agenda.id);
  const decideAlnsAsDivs: Divergence[] = view.alignments
    .filter((a) => a.agendaId === agenda.id && a.bucket === "decide" && a.status === "accepted" && !a.evidenceChanged)
    .map((a) => ({
      id: a.id,
      meetingId: a.meetingId,
      agendaId: a.agendaId,
      caseIds: [],
      category: a.category,
      summary: a.summary,
      participantIds: a.participantIds,
      citations: a.citations,
      route: a.route ?? "decide",
      inform: a.inform,
      origin: a.origin,
      aiRunId: a.aiRunId,
      status: "accepted",
      declineReason: null,
      mergedInto: null,
      evidenceChanged: a.evidenceChanged,
      createdAt: a.createdAt,
      triagedBy: a.acceptedBy,
      triagedAt: a.acceptedAt,
    }));
  const divergences = [
    ...view.divergences.filter((d) => d.agendaId === agenda.id && d.status === "accepted"),
    ...decideAlnsAsDivs,
  ];
  // 한 안건에 결정을 여러 건 둘 수 있다. 어떤 결정에도 연결되지 않은 "결정할 내용 항목"이 남아 있는지 본다.
  const left = uncoveredTargets(divergences, decisions);
  const covered = coveredByLive(decisions);
  const newChoices = covered.all ? [] : divergences.filter((d) => !covered.ids.has(d.id));
  const newDefaults = newChoices.filter((d) => isContentDecision(d)).map((d) => d.id);
  const run = latestRun(view.runs, "decision-draft", agenda.id);
  const runActive = !!run && (run.status === "queued" || run.status === "running" || run.status === "failed");
  const showNew = isOwner && (decisions.length === 0 || left.length > 0 || runActive);
  const approvedCount = decisions.filter((d) => d.status === "approved").length;
  const draftCount = decisions.filter((d) => d.status === "draft").length;
  // 결정이 한 건뿐이면 라벨을 안건 제목 줄에 둔다(여럿이면 건마다 자기 제목 줄에).
  const singleDecision = decisions.length === 1 && !showNew ? decisions[0] : null;
  // 초안 없음 양식에서 AI 초안을 받으면 초안이 온 뒤 새 결정 카드가 양식을 대신한다(누른 버튼이 사라진다).
  // 요청 때 있던 결정을 기억해 두고, 그 뒤 처음 그려지는 결정 카드는 결정 문장으로 포커스를 옮긴다(포커스를 잃었을 때만).
  // 요청 때부터 사람의 스크롤을 듣는다: 기다리는 동안 스크롤했으면 도착해도 옮기지 않는다(읽던 자리를 빼앗지 않는다).
  // 도착을 처리하면(새 카드의 done) 비운다: 뒤에 직접 쓴 결정 카드가 포커스를 가져가지 않게.
  const [draftWait, setDraftWait] = useState<{ from: string[]; watch: ScrollWatchHandle } | null>(null);
  useEffect(() => () => draftWait?.watch.stop(), [draftWait]);
  const arrival = (decisionId: string): DraftArrival | null => (draftWait && !draftWait.from.includes(decisionId) ? {
    userScrolled: draftWait.watch.moved,
    done: () => setDraftWait((w) => (w === draftWait ? null : w)),
  } : null);
  const onDraftRequested = () => setDraftWait({ from: decisions.map((d) => d.id), watch: startScrollWatch() });
  const titleId = `${agenda.id}-title`;
  const label = agendaLabel(view, agenda.id);
  // 결정 기록 맨 앞의 안건 사실(카드 머리에서 내린 것). 결정권자는 결정 경로가 말한다.
  const facts: AgendaFact[] = [["안건", label], ...(agenda.reversibility === "unknown" ? [] : [["되돌림", REVERSIBILITY_LABEL[agenda.reversibility]] as AgendaFact])];
  // 이 화면(결정 탭)에 보이는 승인된 결정 수: 하나일 때만 결정 문장 28/700(한 화면에 28/700 하나)
  const approvedOnScreen = view.decisions.filter((d) => d.status === "approved").length;

  return (
    <article id={agenda.id} tabIndex={-1} className={styles.agenda} aria-labelledby={titleId}>
      {/* 머리: 안건 질문 한 줄(E4 6차). 안건 n·되돌림은 결정 기록 안(facts), 결정권자는 결정 경로("확정 이름(역할)")와 결정 없을 때의 안내가 말한다.
          결정이 여러 건이거나 연결되지 않은 항목이 남았을 때만 메타 한 줄. */}
      <div className={styles.agendaHead}>
        <div className={styles.agendaTitles}>
          <Meta
            items={[
              decisions.length > 1 ? `결정 ${decisions.length}건 · 승인 ${approvedCount}건${draftCount > 0 ? ` · 작성 중 ${draftCount}건` : ""}` : null,
              decisions.length > 0 && left.length > 0 ? `아직 결정에 연결되지 않은 내용 결정 항목 ${left.length}개` : null,
            ]}
          />
          <h3 id={titleId} className={styles.agendaTitle}>{agenda.question}</h3>
        </div>
        {singleDecision ? decisionLabel(singleDecision, isOwner) : decisions.length === 0 && !isOwner && ownerPresent ? <Label>{DECISION_TEXT.none}</Label> : null}
      </div>

      {!ownerPresent ? (
        <NextAction
          tone="human"
          icon={<Lock size={14} />}
          status="결정을 쓸 수 없습니다"
          detail="여는 사람이 결정권자를 지정해야 합니다."
          action={view.me.isOrganizer ? <Button size="sm" onClick={() => navigate("overview", agenda.id)}>결정권자 지정하러 가기</Button> : undefined}
        />
      ) : (
        <>
          {decisions.map((decision, index) => (
            <DecisionBlock
              key={decision.id}
              decision={decision}
              index={index}
              agenda={agenda}
              view={view}
              token={token}
              send={send}
              navigate={navigate}
              people={people}
              precedents={precedents}
              precedentsError={precedentsError}
              isOwner={isOwner}
              divergences={divergences}
              decisions={decisions}
              multiple={decisions.length > 1 || showNew}
              run={run && decision.aiRunId === run.id && decision.status === "draft" ? run : null}
              approvedOnScreen={approvedOnScreen}
              label={label}
              concernNotice={concernNotice}
              facts={facts}
              focusStatement={arrival(decision.id)}
              onDraftRequested={onDraftRequested}
            />
          ))}

          {showNew ? (
            <section className={decisions.length > 0 ? styles.newBlock : styles.block} aria-label={decisions.length > 0 ? `새 결정: ${agenda.question}` : undefined}>
              {decisions.length > 0 ? <h4 className={styles.blockTitle}>남은 항목의 결정</h4> : null}
              <DecisionEditor
                agenda={agenda}
                decision={null}
                divergences={newChoices}
                defaultIds={newDefaults}
                draftTargetIds={left.map((d) => d.id)}
                view={view}
                send={send}
                precedents={precedents}
                precedentsError={precedentsError}
                run={runActive ? run : null}
                onApproved={() => undefined}
                people={people}
                label={label}
                onDraftRequested={onDraftRequested}
              />
            </section>
          ) : null}

          {decisions.length === 0 && !isOwner ? (
            <>
              <p className={styles.muted}>{DECISION_TEXT.waitingOwner(people.short(agenda.ownerId))}</p>
              {/* 결정이 아직 없으니 근거라고 부르지 않는다: 이 안건에서 수락된 갈린 지점 */}
              {divergences.length > 0 ? (
                <Collapsible title={DECISION_TEXT.divergencesTitle} summary={basisSummary(divergences, view.refIndex)}>
                  <DivergenceList divergences={divergences} view={view} />
                </Collapsible>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </article>
  );
}

/**
 * 카드 머리 오른쪽 상태. 승인 표시("승인됨 · BM-xxxx")와 "AI 초안 · 아직 확정 아님"은 본문의 결정 문장 바로 위에 있어
 * 머리에 두 번 두지 않는다. 결정권자가 아닌 사람에게 승인 전 결정의 근거가 바뀌었을 때만 머리에서 따로 알린다.
 */
function decisionLabel(decision: Decision, isOwner: boolean) {
  if (decision.status === "approved" || isOwner || !decision.evidenceChanged) return null;
  return <ApprovalStatus status={decision.status} evidenceChanged />;
}

interface DecisionBlockProps {
  decision: Decision & { precedentCode?: string | null };
  index: number;
  agenda: AgendaItem;
  view: MeetingView;
  token?: string;
  send: TabProps["send"];
  navigate: TabProps["navigate"];
  people: People;
  precedents: PrecedentListItem[] | null;
  precedentsError: string | null;
  isOwner: boolean;
  /** 이 안건의 수락된 갈린 지점·정렬 항목 전부 */
  divergences: Divergence[];
  /** 이 안건의 결정 전부 */
  decisions: Decision[];
  /** 결정이 여러 건이면 건마다 제목을 붙인다 */
  multiple: boolean;
  /** 이 결정을 만든 AI 초안 실행(작성 중인 AI 초안일 때만) */
  run: AiRunView | null;
  /** 결정 탭에 보이는 승인된 결정 수(결정 문장 크기) */
  approvedOnScreen: number;
  /** 버튼 이름의 안건 구분(예: "안건 1") */
  label: string;
  concernNotice: ConcernNoticeFor;
  /** AI 초안을 받아 새로 생긴 결정이면 처음 그릴 때 결정 문장으로 포커스(DecisionEditor focusStatement) */
  focusStatement: DraftArrival | null;
  /** 결정 기록 맨 앞의 안건 사실 */
  facts: readonly AgendaFact[];
  /** AI 초안을 요청했다(이 결정이 미룸·반려라 다시 받을 때) */
  onDraftRequested: () => void;
}

/** 결정 한 건: 작성(결정권자)·읽기, 이의, 후속 작업. 결정마다 따로 승인한다. */
function DecisionBlock({ decision, index, agenda, view, token, send, navigate, people, precedents, precedentsError, isOwner, divergences, decisions, multiple, run, approvedOnScreen, label: agendaName, concernNotice, focusStatement, onDraftRequested, facts }: DecisionBlockProps) {
  const [approved, setApproved] = useState<string | null>(null);
  const [prOpen, setPrOpen] = useState(false);
  const readHeading = useRef<HTMLHeadingElement>(null);
  const approvedDecision = decision.status === "approved" ? decision : null;
  const code = approvedDecision ? precedentCodeOf(approvedDecision, view.timeline, precedents) ?? approved : null;
  const canOpenDecisionPr = Boolean(approvedDecision) && !view.demo && Boolean(code) && Boolean(token) && (view.me.isOrganizer || isOwner);
  const supersedesCode = decision.supersedes
    ? precedents?.find((p) => p.id === decision.supersedes)?.code ?? view.precedentLinks.find((l) => l.precedentId === decision.supersedes)?.code ?? null
    : null;
  const editable = isOwner && decision.status !== "approved";
  // 승인 뒤 읽기 화면의 결정문 제목으로 포커스를 옮긴다(승인 버튼과 대화상자가 사라지므로). 읽기 화면이 실제로 붙은 커밋의 효과에서
  // 옮긴다: 다음 프레임에 옮기면 뷰가 아직 바뀌지 않아 제목이 없을 때 포커스가 body로 떨어진다.
  const focusReadPending = useRef(false);
  // 그 사이 사람이 다른 곳으로 옮겼으면 빼앗지 않는다(포커스가 body일 때만).
  useEffect(() => {
    if (!focusReadPending.current || editable || !readHeading.current) return;
    focusReadPending.current = false;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    readHeading.current.focus();
  });
  // 이 결정에 연결할 수 있는 항목: 이 결정의 항목 + 다른 결정에 연결되지 않은 항목
  const others = coveredByLive(decisions.filter((d) => d.id !== decision.id));
  const available = divergences.filter((d) => decision.divergenceIds.includes(d.id) || (!others.all && !others.ids.has(d.id)));
  const label = multiple ? decisionLabel(decision, isOwner) : null;
  const name = multiple ? `${agendaName} 결정 ${index + 1}` : agendaName;
  const record = recordSummary(decision, supersedesCode, facts);

  return (
    <section className={index > 0 ? styles.newBlock : styles.block} aria-label={multiple ? `결정 ${index + 1}: ${decision.statement || "작성 중"}` : undefined}>
      {multiple ? (
        <div className={styles.blockHead}>
          {multiple ? <h4 className={styles.blockTitle}>{`결정 ${index + 1}`}{decision.statement ? ` · ${decision.statement.length > 60 ? `${decision.statement.slice(0, 60)}…` : decision.statement}` : ""}</h4> : null}
          {label}
        </div>
      ) : null}
      {/* 승인 직후의 알림은 승인 표시 한 줄("승인했습니다 · BM-xxxx", role="status")이 맡는다. 완료 줄을 따로 두지 않는다. */}

      {editable ? (
        <DecisionEditor
          agenda={agenda}
          decision={decision}
          divergences={available}
          view={view}
          send={send}
          precedents={precedents}
          precedentsError={precedentsError}
          run={run}
          onApproved={(r) => {
            focusReadPending.current = true;
            setApproved(r.code ?? "");
          }}
          people={people}
          supersedesCode={supersedesCode}
          label={name}
          focusStatement={focusStatement}
          onDraftRequested={onDraftRequested}
          facts={facts}
        />
      ) : (
        <DecisionRead
          facts={facts}
          decision={decision}
          divergences={divergences}
          people={people}
          view={view}
          token={token}
          agendaQuestion={agenda.question}
          code={code || null}
          supersedesCode={supersedesCode}
          headingRef={readHeading}
          approvedOnScreen={approvedOnScreen}
          label={name}
          justApproved={approved !== null && !!approvedDecision}
          onOpenPr={canOpenDecisionPr ? () => setPrOpen(true) : undefined}
        />
      )}

      {approvedDecision ? (
        // 승인 뒤: 세 덩어리 아래 조용한 접힘(결정 기록 · 후속 작업 · 이의)
        <div className={styles.quiet}>
          {/* 결정 기록: 결정 경로(작성 → 확정 이름(역할) 승인 · 시각 · 판 n)·근거, 안건 사실, 기록 칸 */}
          <Collapsible title={DECISION_TEXT.record} summary={record} level={4}>
            <DecisionFacts decision={decision} linked={divergences.filter((x) => decision.divergenceIds.includes(x.id))} people={people} view={view} />
            <RecordRows decision={decision} supersedesCode={supersedesCode} facts={facts} />
          </Collapsible>
          <ActionList decision={decision} view={view} token={token} precedentCode={code} send={send} people={people} isOwner={isOwner} folded />
          <DecisionConcerns decision={decision} view={view} send={send} navigate={navigate} people={people} isOwner={isOwner} concernNotice={concernNotice} />
          {canOpenDecisionPr && code && token ? (
            <GithubPrDialog
              open={prOpen}
              onClose={() => setPrOpen(false)}
              token={token}
              precedentCode={code}
              defaultRepo={view.meeting.githubRepo ?? null}
              defaultBaseBranch={view.meeting.githubBaseBranch ?? "main"}
              defaultDocsPath={view.meeting.githubDocsPath ?? "docs/decisions"}
              defaultTitle={`[${code}] ${cleanDisplayProse(agenda.question)}`}
            />
          ) : null}
        </div>
      ) : (
        <>
          <DecisionConcerns decision={decision} view={view} send={send} navigate={navigate} people={people} isOwner={isOwner} concernNotice={concernNotice} />
          <ActionList decision={decision} view={view} token={token} send={send} people={people} isOwner={isOwner} />
        </>
      )}
    </section>
  );
}

function DecisionConcerns({ decision, view, send, navigate, people, isOwner, concernNotice }: {
  decision: Decision; view: MeetingView; send: TabProps["send"]; navigate: TabProps["navigate"]; people: People; isOwner: boolean; concernNotice: ConcernNoticeFor;
}) {
  const own = view.concerns.filter((c) => c.targetType === "decision" && c.targetId === decision.id);
  const agendaAlnIds = view.alignments.filter((a) => a.agendaId === decision.agendaId).map((a) => a.id);
  const blocking = blockingConcerns(view.concerns, decision, agendaAlnIds);
  const elsewhere = blocking.divergence.length + blocking.briefItem.length;
  const approved = decision.status === "approved";
  // 승인된 결정에는 이의를 걸 수 없다. 남은 기록이 없으면 이 영역을 그리지 않는다.
  if (approved && own.length === 0) return null;
  return (
    <section id={concernsId(decision.id)} className={styles.concerns} aria-label={`이의: ${decision.statement || "결정문 없음"}`}>
      <ConcernThread
        concerns={own}
        target={{ type: "decision", id: decision.id }}
        meId={view.me.participantId}
        canDismiss={() => isOwner}
        people={people}
        send={send}
        raiseBlocked={approved}
        targetLabel={`결정: ${decision.statement || "결정문 없음"}`}
        notice={concernNotice(decision.id)}
      />
      {elsewhere > 0 && !approved ? (
        <p className={styles.muted}>
          브리프 항목·갈린 지점에 열린 이의 {elsewhere}개가 더 있습니다.{" "}
          <button type="button" className={styles.textLink} onClick={() => navigate("brief", `decide:${decision.agendaId}`)}>브리프에서 보기</button>
        </p>
      ) : null}
    </section>
  );
}
