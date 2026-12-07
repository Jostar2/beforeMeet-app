"use client";
// 안건 하나의 사례(Example Mapping): h2 안건 질문 + 메타 → (탭 맨 위 다음 행동이 이 안건이 아니면) 상태 한 줄과 보조 버튼
// → 진행 중인 AI 실행 한 줄 → 사례 목록(테두리 1개 + 행 구분선) → 접힌 입장 카드(역할별). 여는 사람 도구는 안건 ⋯ 메뉴.
import { useState, type ReactNode } from "react";
import type { AgendaItem, AiRun } from "@/domain/types";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { List } from "../../kit/List";
import { Meta } from "../../kit/Meta";
import { OriginTag } from "../../kit/OriginTag";
import { Overflow, type OverflowItem } from "../../kit/Overflow";
import { RunStatus } from "../../kit/RunStatus";
import { cardConfirmedBy } from "../confirm";
import { latestRun, meetingPath, runResultSummary } from "../../format";
import { dismissRun, useRunDismissed } from "../../store";
import { CARD_KIND_LABEL, CASE_STATUS_LABEL, DEMO_TEXT, REVERSIBILITY_LABEL, LOCK_TEXT, STAGE_LABEL } from "../../labels";
import type { TabProps } from "../types";
import { CaseRow, type CaseDialog } from "./CaseCard";
import { CaseEditor } from "./CaseEditor";
import { isReplayedRun, isSynthetic } from "../../demo/model";
import { SyntheticMark } from "../../demo/SyntheticMark";
import styles from "./cases.module.css";
import { cardLabel, casesOfAgenda, personLabel, personOf, visibleSharedCards, type AgendaStep } from "./model";
import { runDismissible, runVisible, type AgendaRuns, type RunStage } from "./runs";
import { useRefocusWhenLost } from "./hooks";

export interface AgendaBoardProps {
  view: MeetingView;
  token: string;
  send: TabProps["send"];
  navigate: TabProps["navigate"];
  agenda: AgendaItem;
  index: number;
  step: AgendaStep;
  /** 탭 맨 위 다음 행동이 이 안건을 가리키는지(그러면 안건 안에 같은 행동을 다시 두지 않는다) */
  isTop: boolean;
  runs: AgendaRuns;
  isOpen: (c: CaseView) => boolean;
  setOpen: (caseId: string, open: boolean) => void;
  onDialog: (kind: CaseDialog, c: CaseView) => void;
  onNotice: (message: string | null) => void;
}

type Run = AiRun | null | undefined;
export const isBusy = (r: Run) => !!r && (r.status === "queued" || r.status === "running");

export function AgendaBoard({ view, token, send, navigate, agenda, index, step, isTop, runs, isOpen, setOpen, onDialog, onNotice }: AgendaBoardProps) {
  const org = view.me.isOrganizer;
  const cases = casesOfAgenda(view, agenda.id);
  const owner = agenda.ownerId ? personOf(view, agenda.ownerId) : null;
  const headingId = `${agenda.id}-title`;
  const no = index + 1;
  const [adding, setAdding] = useState(false);
  // 직접 추가한 초안 행으로: 편집기(누른 "추가" 버튼)가 사라진 커밋 뒤 한 번, 포커스를 잃었을 때만.
  const refocus = useRefocusWhenLost();

  const run = (stage: RunStage) => (stage === "cases" ? latestRun(view.runs, "cases", agenda.id) : latestRun(view.runs, "compare", agenda.id));
  const busy = (stage: RunStage) => runs.pending(stage, agenda.id) || isBusy(run(stage));
  const start = (stage: RunStage) => { onNotice(null); runs.start(stage, agenda.id); };
  // 실패 한 줄은 그 단계가 아직 다음 할 일이거나 이 화면에서 방금 돌렸을 때만(다음 단계로 넘어간 뒤 옛 실패를 남기지 않는다).
  const isNext = (stage: RunStage) => (stage === "cases" ? step.kind === "generate" : step.kind === "compare");
  const dismissed = { cases: useRunDismissed(run("cases")?.id), compare: useRunDismissed(run("compare")?.id) };
  const showRun = (stage: RunStage) => runVisible(run(stage), { isNext: isNext(stage), watched: runs.watched(stage, agenda.id), dismissed: dismissed[stage] });
  const revealed = cases.filter((c) => c.status === "revealed").length;

  const tools: OverflowItem[] = org ? [
    { label: "AI로 사례 만들기", hint: "이 안건의 공유된 입장 카드만 씁니다", disabled: busy("cases"), onSelect: () => start("cases") },
    // 체험 회의에서는 사례를 직접 만들 수 없다(서버가 거부한다). 메뉴에서 뺀다.
    ...(view.demo ? [] : [{ label: "사례 직접 추가", onSelect: () => { onNotice(null); setAdding(true); } }]),
    { label: "AI로 갈린 지점 찾기", disabled: revealed === 0 || busy("compare"),
      hint: revealed === 0 ? "공개된 사례가 있어야 찾을 수 있습니다" : `공개된 사례 ${revealed}개의 답과 입장 카드를 비교합니다`, onSelect: () => start("compare") },
  ] : [];

  // 사례 상태가 모두 같으면 목록 머리에 한 번만 쓰고 행에는 결과(이미 맞음·갈림)만 붙인다.
  const uniform = cases.length > 0 && cases.every((c) => c.status === cases[0].status) ? cases[0].status : null;
  const casesSummary = `사례 ${cases.length}개${uniform ? ` · 모두 ${CASE_STATUS_LABEL[uniform]}` : ""}`;
  const single = view.agenda.length === 1;
  // AI 실행 완료 줄은 따로 두지 않고 사례 목록 머리 줄에 합친다(E4 3차 진단 3번의 3). 합성 표시(미리 준비한 AI 결과)는 남기고,
  // 이 화면에서 돌린 실행의 버린 근거·건너뛴 수(0이 아니면)도 붙인다. 끝났다는 낭독은 보조기기용 한 줄이 한다.
  const done = (stage: RunStage) => { const r = run(stage); return r && r.status === "succeeded" && !r.staleInput ? r : null; };
  const casesRun = done("cases");
  const runNote = casesRun ? [
    ...(runs.watched("cases", agenda.id) ? runResultSummary(casesRun).split(" · ").slice(1) : []),
    isReplayedRun(casesRun) ? DEMO_TEXT.replayedRun : null,
  ].filter(Boolean).join(" · ") : "";
  const headSummary = [casesSummary, runNote].filter(Boolean).join(" · ");
  const inline = isTop ? null : inlineStep({ step, busy, start, openFirst: () => { const c = step.kind === "open" ? cases.find((x) => x.id === step.firstDraftId) : null; if (c) onDialog("open", c); }, token, navigate });

  const agendaMeta = [
    owner ? `결정권자 ${personLabel(owner)}` : <span key="owner" className={styles.human}>결정권자 없음</span>,
    REVERSIBILITY_LABEL[agenda.reversibility],
  ];
  const toolsMenu = org ? <Overflow label={`안건 ${no} 사례 도구`} items={tools} /> : null;
  // 안건이 하나이고 사례가 있으면 안건 질문을 사례 목록 상자의 머리 줄(16/600, "안건 1 · 질문" + 오른쪽 "사례 n개")로 옮긴다
  // (머리 문장 바로 아래 20/700 안건 질문이 한 단 더 있으면 주인공이 둘로 읽힌다. E4 3차 진단 8번의 2).
  const inBox = single && cases.length > 0;

  return (
    <section id={agenda.id} tabIndex={-1} className={styles.agenda} aria-labelledby={headingId}>
      {inBox ? null : (
        <div className={styles.agendaHead}>
          <div className={styles.agendaTitle}>
            <h2 id={headingId} className={styles.agendaQuestion}>{agenda.question}</h2>
            <Meta items={[`안건 ${no}`, ...agendaMeta]} />
          </div>
          {toolsMenu}
        </div>
      )}

      {inline ? (
        <div className={styles.inline}>
          <p className={styles.inlineText}>{inline.text}</p>
          {inline.action}
        </div>
      ) : null}
      {(["cases", "compare"] as const).map((stage) => {
        const r = run(stage);
        if (!showRun(stage) || !r) return null;
        // 끝난 실행: 화면 줄 대신 보조기기 낭독 한 줄(결과는 목록 머리 줄·탭 머리가 말한다). 실행 중·실패·입력이 바뀐 결과는 그대로.
        if (done(stage)) return <p key={stage} className="sr-only" role="status">{STAGE_LABEL[r.stage]} 완료 · {runResultSummary(r)}</p>;
        return (
          <RunStatus key={stage} run={r} onRetry={org ? () => start(stage) : undefined} retrying={runs.pending(stage, agenda.id)}
            onDismiss={runDismissible(r, isNext(stage)) ? () => dismissRun(r.id) : undefined} />
        );
      })}
      {(["cases", "compare"] as const).map((stage) => {
        const e = runs.error(stage, agenda.id);
        return e ? <Alert key={stage} tone="error" onDismiss={() => runs.clearError(stage, agenda.id)}>{e}</Alert> : null;
      })}

      {adding ? (
        <div className={styles.editor}>
          <CaseEditor send={send} agendaId={agenda.id} primary={false} onCancel={() => setAdding(false)}
            onDone={(caseId) => {
              setAdding(false);
              onNotice("초안을 추가했습니다. 열기 전까지 참석자에게 보이지 않습니다.");
              if (caseId) { setOpen(caseId, true); refocus(caseId); }
            }} />
        </div>
      ) : null}

      {/* 공개 조건은 잠긴 사례가 있는 안건마다 한 번(사례 행마다 반복하지 않는다) */}
      {cases.some((c) => c.status === "open") ? <p className={styles.lockCondition}>{LOCK_TEXT.caseCondition}</p> : null}
      {cases.length > 0 ? (
        <List label={`안건 ${no}의 사례`} head={inBox ? (
          <div className={styles.boxHead}>
            <div className={styles.boxTitle}>
              <h2 id={headingId} className={styles.boxQuestion}><span className={styles.boxNo}>안건 {no} · </span>{agenda.question}</h2>
              <Meta items={agendaMeta} />
            </div>
            <span className={styles.boxSide}><span className={styles.count}>{headSummary}</span>{toolsMenu}</span>
          </div>
        ) : <span>사례 {cases.length}개<span className={styles.count}>{[uniform ? ` · 모두 ${CASE_STATUS_LABEL[uniform]}` : "", runNote ? ` · ${runNote}` : ""].join("")}</span></span>}>
          {cases.map((c, i) => (
            <CaseRow key={c.id} view={view} send={send} c={c} index={i} agendaNo={no} open={isOpen(c)} onOpenChange={(v) => setOpen(c.id, v)}
              onDialog={(kind) => onDialog(kind, c)} showStatus={!uniform} />
          ))}
        </List>
      ) : null}

      <StanceCards view={view} agendaId={agenda.id} />
    </section>
  );
}

/** 탭 맨 위가 다른 안건을 가리킬 때 이 안건 안의 상태 한 줄(상자 없음)과 보조 버튼. 할 일이 없으면 그리지 않는다. */
function inlineStep({ step, busy, start, openFirst, token, navigate }: {
  step: AgendaStep; busy: (s: RunStage) => boolean; start: (s: RunStage) => void; openFirst: () => void;
  token: string; navigate: TabProps["navigate"];
}): { text: string; action?: ReactNode } | null {
  switch (step.kind) {
    case "generate":
      return { text: "사례 없음", action: <Button size="sm" onClick={() => start("cases")} loading={busy("cases")} loadingLabel="사례 만드는 중">AI로 사례 만들기</Button> };
    case "open":
      return { text: `초안 ${step.drafts}개 · 열기 전에는 참석자에게 보이지 않습니다`, action: <Button size="sm" onClick={openFirst}>열기</Button> };
    case "compare":
      return { text: `공개된 사례 ${step.revealed}개 · 갈린 지점 찾기 전`, action: <Button size="sm" onClick={() => start("compare")} loading={busy("compare")} loadingLabel="찾는 중">AI로 갈린 지점 찾기</Button> };
    case "triage":
      return { text: `갈린 지점 후보 ${step.candidates}개`, action: <TriageLink token={token} navigate={navigate} /> };
    case "answer":
      return { text: `답할 사례 ${step.count}개` };
    case "wait":
      return { text: LOCK_TEXT.waiting(step.open) };
    case "empty":
    case "done":
      return null;
  }
}

/** 규칙 줄(역할별 shared 카드). 참고 자료라 기본 접힘(ui-rules 1절). */
function StanceCards({ view, agendaId }: { view: MeetingView; agendaId: string }) {
  const cards = visibleSharedCards(view, agendaId);
  const byPerson = view.participants
    .map((p) => ({ person: p, cards: cards.filter((c) => c.participantId === p.id) }))
    .filter((x) => x.cards.length > 0);
  if (byPerson.length === 0) return null;
  return (
    <Collapsible title={`입장 카드 ${cards.length}개`} summary={`역할 ${byPerson.length}`}>
      <div className={styles.roles}>
        {byPerson.map(({ person, cards: list }) => (
          <div key={person.id} className={styles.role}>
            <p className={styles.roleName}>{person.roleLabel || "역할 없음"} · {person.name}{person.id === view.me.participantId ? " (나)" : ""}{isSynthetic(view, person.id) ? <SyntheticMark /> : null}</p>
            <ul className={styles.cardList}>
              {list.map((card) => (
                <li key={card.id} className={styles.cardItem}>
                  <p>{card.text}</p>
                  <Meta items={[
                    CARD_KIND_LABEL[card.kind],
                    cardLabel(view, card.id),
                    <OriginTag key="o" origin={card.origin} confirmedBy={card.participantId === view.me.participantId ? null : cardConfirmedBy(view, card)} />,
                  ]} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Collapsible>
  );
}

export function TriageLink({ token, navigate }: { token: string; navigate: TabProps["navigate"] }) {
  return (
    <a href={meetingPath(token, "triage")} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("triage"); }}>
      분류함으로 가기
    </a>
  );
}
