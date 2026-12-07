"use client";
// 안건 하나의 결정(id = agendaId). 담당: B3. 명세: docs/spec/screens.md "결정" (DACI, rfcbot, MADR)
// 화면 규칙: 상자 없이 안건별 섹션(위 구분선). 결정권자에게는 NextAction → 결정 양식 → 승인, 승인된 결정은 문서처럼 읽기.
import { Lock } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { refKey } from "@/domain/ids";
import { coveredByLive, isContentDecision, uncoveredTargets } from "@/domain/decision-basis";
import type { AgendaItem, Decision, Divergence } from "@/domain/types";
import type { AiRunView, MeetingView, PrecedentListItem } from "@/domain/view-types";
import { casebookPath, latestRun } from "../../format";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { CitationChip, CitationList } from "../../kit/CitationChip";
import { Collapsible } from "../../kit/Collapsible";
import { Label } from "../../kit/Label";
import { Meta } from "../../kit/Meta";
import { NextAction } from "../../kit/NextAction";
import { ApprovalStatus } from "../../kit/StatusLozenge";
import { CATEGORY_LABEL, REVERSIBILITY_LABEL, ROUTE_LABEL } from "../../labels";
import { ConcernThread } from "../brief/ConcernThread";
import type { People } from "../brief/shared";
import type { TabProps } from "../types";
import { agendaLabel } from "../cases/model";
import { ActionList } from "./ActionList";
import { DecisionEditor } from "./DecisionEditor";
import { DecisionRead } from "./DecisionRead";
import { blockingConcerns, decisionsOfAgenda, precedentCodeOf } from "./model";
import styles from "./decisions.module.css";

export interface AgendaDecisionProps {
  agenda: AgendaItem;
  view: MeetingView;
  send: TabProps["send"];
  navigate: TabProps["navigate"];
  people: People;
  precedents: PrecedentListItem[] | null;
  precedentsError: string | null;
}

export function AgendaDecision({ agenda, view, send, navigate, people, precedents, precedentsError }: AgendaDecisionProps) {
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
  const titleId = `${agenda.id}-title`;

  return (
    <article id={agenda.id} tabIndex={-1} className={styles.agenda} aria-labelledby={titleId}>
      <div className={styles.agendaHead}>
        <div className={styles.agendaTitles}>
          <p className={styles.agendaNo}>{agendaLabel(view, agenda.id)}</p>
          <h3 id={titleId} className={styles.agendaTitle}>{agenda.question}</h3>
        </div>
        {singleDecision ? decisionLabel(singleDecision, view, precedents, isOwner) : decisions.length === 0 && !isOwner && ownerPresent ? <Label>결정문 없음</Label> : null}
      </div>
      <Meta
        items={[
          ownerPresent ? `결정권자 ${people.short(agenda.ownerId)}${isOwner ? " · 나" : ""}` : null,
          REVERSIBILITY_LABEL[agenda.reversibility],
          decisions.length > 1 ? `결정 ${decisions.length}건 · 승인 ${approvedCount}건${draftCount > 0 ? ` · 작성 중 ${draftCount}건` : ""}` : null,
          decisions.length > 0 && left.length > 0 ? `아직 결정에 연결되지 않은 내용 결정 항목 ${left.length}개` : null,
        ]}
      />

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
              />
            </section>
          ) : null}

          {decisions.length === 0 && !isOwner ? (
            <>
              <p className={styles.muted}>결정권자가 쓰고 승인하면 여기에 결정문이 나옵니다.</p>
              {divergences.length > 0 ? (
                <Collapsible title="갈린 지점" summary={`${divergences.length}개`}>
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

/** 결정의 상태 라벨. 승인되면 판례 코드, 결정권자가 아니면 상태 글자. */
function decisionLabel(decision: Decision, view: MeetingView, precedents: PrecedentListItem[] | null, isOwner: boolean, fallbackCode: string | null = null) {
  const editable = isOwner && decision.status !== "approved";
  const code = decision.status === "approved" ? precedentCodeOf(decision, view.timeline, precedents) ?? fallbackCode : null;
  if (decision.status === "approved" && code) {
    return (
      <Label tone="success" title="결정승인">
        <span className="sr-only">결정승인: </span>승인됨 <Link href={casebookPath(code)} className={styles.code}>{code}</Link>
        {decision.evidenceChanged ? " · 근거 변경됨" : null}
      </Label>
    );
  }
  return editable ? null : <ApprovalStatus status={decision.status} evidenceChanged={decision.evidenceChanged} code={code} />;
}

interface DecisionBlockProps {
  decision: Decision;
  index: number;
  agenda: AgendaItem;
  view: MeetingView;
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
}

/** 결정 한 건: 작성(결정권자)·읽기, 이의, 후속 작업. 결정마다 따로 승인한다. */
function DecisionBlock({ decision, index, agenda, view, send, navigate, people, precedents, precedentsError, isOwner, divergences, decisions, multiple, run }: DecisionBlockProps) {
  const [approved, setApproved] = useState<string | null>(null);
  const readHeading = useRef<HTMLHeadingElement>(null);
  const approvedDecision = decision.status === "approved" ? decision : null;
  const code = approvedDecision ? precedentCodeOf(approvedDecision, view.timeline, precedents) ?? approved : null;
  const supersedesCode = decision.supersedes
    ? precedents?.find((p) => p.id === decision.supersedes)?.code ?? view.precedentLinks.find((l) => l.precedentId === decision.supersedes)?.code ?? null
    : null;
  const editable = isOwner && decision.status !== "approved";
  // 승인 뒤 읽기 화면의 결정문 제목으로 포커스를 옮긴다(승인 버튼과 대화상자가 사라지므로). 읽기 화면이 실제로 붙은 커밋의 효과에서
  // 옮긴다: 다음 프레임에 옮기면 뷰가 아직 바뀌지 않아 제목이 없을 때 포커스가 body로 떨어진다.
  const focusReadPending = useRef(false);
  useEffect(() => {
    if (!focusReadPending.current || editable || !readHeading.current) return;
    focusReadPending.current = false;
    readHeading.current.focus();
  });
  // 이 결정에 연결할 수 있는 항목: 이 결정의 항목 + 다른 결정에 연결되지 않은 항목
  const others = coveredByLive(decisions.filter((d) => d.id !== decision.id));
  const available = divergences.filter((d) => decision.divergenceIds.includes(d.id) || (!others.all && !others.ids.has(d.id)));
  const linked = divergences.filter((d) => decision.divergenceIds.includes(d.id));
  const label = multiple ? decisionLabel(decision, view, precedents, isOwner, approved) : null;
  // 남은 것: 반영되지 않은 후속 작업, 이 결정에 걸린 열린 이의(있을 때만)
  const actions = view.actions.filter((x) => x.decisionId === decision.id);
  const unreflected = actions.filter((x) => x.status !== "reflected").length;
  const openConcerns = view.concerns.filter((c) => c.status === "open" && c.targetType === "decision" && c.targetId === decision.id).length;
  const remaining = [
    unreflected > 0 ? `후속 작업 반영 ${actions.length - unreflected}/${actions.length}` : null,
    openConcerns > 0 ? `열린 이의 ${openConcerns}` : null,
  ].filter((x): x is string => !!x);

  return (
    <section className={index > 0 ? styles.newBlock : styles.block} aria-label={multiple ? `결정 ${index + 1}: ${decision.statement || "작성 중"}` : undefined}>
      {multiple ? (
        <div className={styles.blockHead}>
          {multiple ? <h4 className={styles.blockTitle}>{`결정 ${index + 1}`}{decision.statement ? ` · ${decision.statement.length > 60 ? `${decision.statement.slice(0, 60)}…` : decision.statement}` : ""}</h4> : null}
          {label}
        </div>
      ) : null}
      {approved && approvedDecision ? (
        <Alert tone="success" title="승인했습니다" onDismiss={() => setApproved(null)}>
          판례 <Link href={casebookPath(code ?? approved)}>{code ?? approved}</Link>가 판례집에 올라갔습니다.
        </Alert>
      ) : null}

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
        />
      ) : (
        <DecisionRead
          decision={decision}
          divergences={divergences}
          people={people}
          supersedesCode={supersedesCode}
          headingRef={readHeading}
          remaining={remaining}
          evidence={<DivergenceList divergences={linked} view={view} />}
        />
      )}

      <DecisionConcerns decision={decision} view={view} send={send} navigate={navigate} people={people} isOwner={isOwner} />
      <ActionList decision={decision} view={view} send={send} people={people} isOwner={isOwner} />
    </section>
  );
}

/** 갈린 지점 목록(상자 없음): 분류·경로 글자, 요지, 인용 칩. */
export function DivergenceList({ divergences, view }: { divergences: Divergence[]; view: MeetingView }) {
  if (divergences.length === 0) return null;
  return (
    <ul className={styles.divList}>
      {divergences.map((d) => (
        <li key={d.id} className={styles.divItem}>
          <Meta items={[CATEGORY_LABEL[d.category], ROUTE_LABEL[d.route], d.evidenceChanged ? "근거 변경됨" : null]} />
          <p className={styles.body}>{d.summary}</p>
          {d.citations.length > 0 ? (
            <CitationList label={`${d.summary} 근거`}>
              {d.citations.map((r) => <CitationChip key={refKey(r)} citation={view.refIndex[refKey(r)]} />)}
            </CitationList>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function DecisionConcerns({ decision, view, send, navigate, people, isOwner }: {
  decision: Decision; view: MeetingView; send: TabProps["send"]; navigate: TabProps["navigate"]; people: People; isOwner: boolean;
}) {
  const own = view.concerns.filter((c) => c.targetType === "decision" && c.targetId === decision.id);
  const agendaAlnIds = view.alignments.filter((a) => a.agendaId === decision.agendaId).map((a) => a.id);
  const blocking = blockingConcerns(view.concerns, decision, agendaAlnIds);
  const elsewhere = blocking.divergence.length + blocking.briefItem.length;
  const approved = decision.status === "approved";
  // 승인된 결정에는 이의를 걸 수 없다. 남은 기록이 없으면 이 영역을 그리지 않는다.
  if (approved && own.length === 0) return null;
  return (
    <section className={styles.concerns} aria-label={`이의: ${decision.statement || "결정문 없음"}`}>
      <ConcernThread
        concerns={own}
        target={{ type: "decision", id: decision.id }}
        meId={view.me.participantId}
        canDismiss={() => isOwner}
        people={people}
        send={send}
        raiseBlocked={approved}
        targetLabel={`결정: ${decision.statement || "결정문 없음"}`}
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
