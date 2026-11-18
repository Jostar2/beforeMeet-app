"use client";
// 안건 하나의 결정(id = agendaId). 담당: B3. 명세: docs/spec/screens.md "결정" (DACI, rfcbot, MADR)
// 화면 규칙: 상자 없이 안건별 섹션(위 구분선). 결정권자에게는 NextAction → 결정 양식 → 승인, 승인된 결정은 문서처럼 읽기.
import { Lock } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { refKey } from "@/domain/ids";
import type { AgendaItem, Divergence } from "@/domain/types";
import type { MeetingView, PrecedentListItem } from "@/domain/view-types";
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
import { ActionList } from "./ActionList";
import { DecisionEditor } from "./DecisionEditor";
import { DecisionRead } from "./DecisionRead";
import { blockingConcerns, currentDecision, precedentCodeOf } from "./model";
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
  const decision = currentDecision(view.decisions, agenda.id);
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
  const run = latestRun(view.runs, "decision-draft", agenda.id);
  const showRun = run && (run.status === "queued" || run.status === "running" || run.status === "failed" || (decision?.aiRunId === run.id && decision.status === "draft"));
  const [approved, setApproved] = useState<string | null>(null);
  const readHeading = useRef<HTMLHeadingElement>(null);

  const approvedDecision = decision?.status === "approved" ? decision : null;
  const code = approvedDecision ? precedentCodeOf(approvedDecision, view.timeline, precedents) ?? approved : null;
  const supersedesCode = decision?.supersedes
    ? precedents?.find((p) => p.id === decision.supersedes)?.code ?? view.precedentLinks.find((l) => l.precedentId === decision.supersedes)?.code ?? null
    : null;
  const editable = isOwner && decision?.status !== "approved";
  const titleId = `${agenda.id}-title`;

  return (
    <article id={agenda.id} tabIndex={-1} className={styles.agenda} aria-labelledby={titleId}>
      <div className={styles.agendaHead}>
        <h3 id={titleId} className={styles.agendaTitle}>{agenda.question}</h3>
        {approvedDecision && code ? (
          <Label tone="success" title="결정승인">
            <span className="sr-only">결정승인: </span>승인됨 <Link href={casebookPath(code)} className={styles.code}>{code}</Link>
            {approvedDecision.evidenceChanged ? " · 근거 변경됨" : null}
          </Label>
        ) : decision && !editable ? (
          <ApprovalStatus status={decision.status} evidenceChanged={decision.evidenceChanged} code={code} />
        ) : !decision && !editable && ownerPresent ? (
          <Label>결정문 없음</Label>
        ) : null}
      </div>
      <Meta
        items={[
          ownerPresent ? `결정권자 ${people.short(agenda.ownerId)}${isOwner ? " · 나" : ""}` : null,
          REVERSIBILITY_LABEL[agenda.reversibility],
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
          {approved && approvedDecision ? (
            <Alert tone="success" title="승인했습니다" onDismiss={() => setApproved(null)}>
              판례 <Link href={casebookPath(code ?? approved)}>{code ?? approved}</Link>가 판례집에 올라갔습니다.
            </Alert>
          ) : null}

          {editable ? (
            <DecisionEditor
              agenda={agenda}
              decision={decision}
              divergences={divergences}
              view={view}
              send={send}
              precedents={precedents}
              precedentsError={precedentsError}
              run={showRun ? run : null}
              onApproved={(r) => {
                setApproved(r.code ?? "");
                requestAnimationFrame(() => readHeading.current?.focus());
              }}
            />
          ) : decision ? (
            <DecisionRead
              decision={decision}
              divergences={divergences}
              people={people}
              supersedesCode={supersedesCode}
              headingRef={readHeading}
              evidence={<DivergenceList divergences={divergences.filter((d) => decision.divergenceIds.includes(d.id))} view={view} />}
            />
          ) : (
            <>
              <p className={styles.muted}>결정권자가 쓰고 승인하면 여기에 결정문이 나옵니다.</p>
              {divergences.length > 0 ? (
                <Collapsible title="갈린 지점" summary={`${divergences.length}개`}>
                  <DivergenceList divergences={divergences} view={view} />
                </Collapsible>
              ) : null}
            </>
          )}

          {decision ? <DecisionConcerns decision={decision} view={view} send={send} navigate={navigate} people={people} isOwner={isOwner} /> : null}
          {decision ? <ActionList decision={decision} view={view} send={send} people={people} isOwner={isOwner} /> : null}
        </>
      )}
    </article>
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
  decision: NonNullable<ReturnType<typeof currentDecision>>; view: MeetingView; send: TabProps["send"]; navigate: TabProps["navigate"]; people: People; isOwner: boolean;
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
