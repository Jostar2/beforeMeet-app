"use client";
// 안건 하나의 결정 카드(id = agendaId). 담당: B3. 명세: docs/spec/screens.md "결정" (DACI, rfcbot, MADR)
import { Lock } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { refKey } from "@/domain/ids";
import type { AgendaItem } from "@/domain/types";
import type { MeetingView, PrecedentListItem } from "@/domain/view-types";
import { casebookPath, latestRun } from "../../format";
import { Alert } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { CitationChip, CitationList } from "../../kit/CitationChip";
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
  const divergences = view.divergences.filter((d) => d.agendaId === agenda.id && d.status === "accepted");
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
    <Card as="article" id={agenda.id} tabIndex={-1} className={styles.agenda} aria-labelledby={titleId}>
      <div className={styles.agendaHead}>
        <h3 id={titleId} className={styles.agendaTitle}>{agenda.question}</h3>
        <ApprovalStatus status={decision?.status ?? "none"} evidenceChanged={decision?.evidenceChanged} code={code} />
      </div>
      <dl className={styles.facts}>
        <div><dt>결정권자</dt><dd>{ownerPresent ? `${people.label(agenda.ownerId)}${isOwner ? " (나)" : ""}` : <Badge tone="coral">결정권자 없음</Badge>}</dd></div>
        <div><dt>되돌림</dt><dd>{REVERSIBILITY_LABEL[agenda.reversibility]}</dd></div>
      </dl>

      <DivergenceSummary divergences={divergences} view={view} />

      {!ownerPresent ? (
        <Alert
          tone="warn"
          announce={false}
          title="결정을 쓸 수 없습니다"
          action={view.me.isOrganizer ? <Button size="sm" onClick={() => navigate("overview", agenda.id)}>결정권자 지정하러 가기</Button> : undefined}
        >
          <span className={styles.inline}><Lock size={13} aria-hidden="true" />여는 사람이 결정권자를 지정해야 합니다.</span>
        </Alert>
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
            <DecisionRead decision={decision} divergences={divergences} people={people} code={code} supersedesCode={supersedesCode} headingRef={readHeading} />
          ) : (
            <p className={styles.muted}>아직 결정이 없습니다. 결정은 결정권자만 쓸 수 있습니다.</p>
          )}

          {decision ? <DecisionConcerns decision={decision} view={view} send={send} navigate={navigate} people={people} isOwner={isOwner} /> : null}
          {decision ? <ActionList decision={decision} view={view} send={send} people={people} isOwner={isOwner} /> : null}
        </>
      )}
    </Card>
  );
}

function DivergenceSummary({ divergences, view }: { divergences: MeetingView["divergences"]; view: MeetingView }) {
  if (divergences.length === 0) return <p className={styles.muted}>이 안건에 수락된 갈린 지점이 없습니다.</p>;
  return (
    <details className={styles.divSummary} open>
      <summary>이 안건에서 갈린 지점 {divergences.length}개</summary>
      <ul className={styles.divList}>
        {divergences.map((d) => (
          <li key={d.id} className={styles.divItem}>
            <p className={styles.inline}>
              <Badge tone={d.category === "goal" || d.category === "owner" ? "coral" : "neutral"}>{CATEGORY_LABEL[d.category]}</Badge>
              <Badge outline>{ROUTE_LABEL[d.route]}</Badge>
              {d.evidenceChanged ? <Badge tone="warn">근거 변경됨</Badge> : null}
            </p>
            <p className={styles.body}>{d.summary}</p>
            {d.citations.length > 0 ? (
              <CitationList label={`${d.summary} 근거`}>
                {d.citations.map((r) => <CitationChip key={refKey(r)} citation={view.refIndex[refKey(r)]} />)}
              </CitationList>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function DecisionConcerns({ decision, view, send, navigate, people, isOwner }: {
  decision: NonNullable<ReturnType<typeof currentDecision>>; view: MeetingView; send: TabProps["send"]; navigate: TabProps["navigate"]; people: People; isOwner: boolean;
}) {
  const own = view.concerns.filter((c) => c.targetType === "decision" && c.targetId === decision.id);
  const blocking = blockingConcerns(view.concerns, decision);
  const elsewhere = blocking.divergence.length + blocking.briefItem.length;
  return (
    <section className={styles.concerns} aria-labelledby={`concerns-${decision.id}-title`}>
      <h4 id={`concerns-${decision.id}-title`} className={styles.subTitle}>이의</h4>
      <ConcernThread
        concerns={own}
        target={{ type: "decision", id: decision.id }}
        meId={view.me.participantId}
        canDismiss={() => isOwner}
        people={people}
        send={send}
        raiseBlocked={decision.status === "approved" ? "승인된 결정에는 이의를 걸 수 없습니다. 바꾸려면 새 결정으로 판례를 대체합니다." : null}
        targetLabel={`결정: ${decision.statement || "결정문 없음"}`}
      />
      {elsewhere > 0 && decision.status !== "approved" ? (
        <p className={styles.inline}>
          <span>브리프 항목·갈린 지점에 열린 이의 {elsewhere}개가 더 있습니다. 여는 사람이 기각하거나 건 사람이 해결해야 합니다.</span>
          <Button size="sm" variant="ghost" onClick={() => navigate("brief", `decide:${decision.agendaId}`)}>브리프에서 보기</Button>
        </p>
      ) : null}
    </section>
  );
}
