"use client";
// 안건 하나의 사례(Example Mapping): h2 안건 질문 + 메타 → (탭 맨 위 다음 행동이 이 안건이 아니면) 상태 한 줄과 보조 버튼
// → 진행 중인 AI 실행 한 줄 → 사례 목록(테두리 1개 + 행 구분선) → 접힌 입장 카드(역할별). 여는 사람 도구는 안건 ⋯ 메뉴.
import { ArrowRight } from "lucide-react";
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
import { RoleToken } from "../../kit/RoleToken";
import { RunStatus } from "../../kit/RunStatus";
import { cardConfirmedBy } from "../confirm";
import { cleanDisplayProse, latestRun, meetingPath, personShort, runResultParts, runResultSummary } from "../../format";
import { roleAvatarSrc, rolePerson } from "../../role";
import { dismissRun, useRunDismissed } from "../../store";
import { CARD_KIND_LABEL, CASE_STATUS_LABEL, DEMO_TEXT, LOCK_TEXT, STAGE_LABEL } from "../../labels";
import type { TabProps } from "../types";
import { CaseRow, type CaseDialog } from "./CaseCard";
import { CaseEditor } from "./CaseEditor";
import { isReplayedRun, isSynthetic } from "../../demo/model";
import { SyntheticMark } from "../../demo/SyntheticMark";
import styles from "./cases.module.css";
import { cardLabel, casesOfAgenda, personOf, visibleSharedCards, type AgendaStep } from "./model";
import { runDismissible, runFoldsIntoHead, runVisible, type AgendaRuns, type RunStage } from "./runs";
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
  /** 탭 머리가 이 안건의 행동을 보조 버튼으로 들고 있는지(기다림 머리 옆 "안건 n · AI로 사례 만들기"). 그러면 상태 줄은 두고 버튼은 뺀다. */
  actionInHead?: boolean;
  /** 탭 머리 큰 문장. 이 안건의 상태 한 줄이 같은 문장이면(잠긴 사례가 이 안건에만 있을 때 등) 다시 쓰지 않는다. */
  headText?: string;
  runs: AgendaRuns;
  isOpen: (c: CaseView) => boolean;
  setOpen: (caseId: string, open: boolean) => void;
  onDialog: (kind: CaseDialog, c: CaseView) => void;
  onNotice: (message: string | null) => void;
}

type Run = AiRun | null | undefined;
export const isBusy = (r: Run) => !!r && (r.status === "queued" || r.status === "running");

export function AgendaBoard({ view, token, send, navigate, agenda, index, step, isTop, actionInHead, headText, runs, isOpen, setOpen, onDialog, onNotice }: AgendaBoardProps) {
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
  // AI 실행 완료 줄은 결과가 화면에 실제로 보일 때만 따로 두지 않고 사례 목록 머리 줄에 합친다(E4 3차 진단 3번의 3, runFoldsIntoHead).
  // 만든 0개·실행 중 입력이 바뀐 결과·비교에서 버린·건너뛴 것이 있으면 완료 줄(RunStatus)을 그대로 둔다. 합친 실행의 합성 표시
  // (미리 준비한 AI 결과)와 이 화면에서 돌린 사례 실행의 버린 근거·건너뛴 수(0이 아니면)는 머리 줄에 붙는다.
  // 끝났다는 낭독은 안건마다 늘 있는 낭독 자리(아래 aria-live)가 한다.
  const folded = (stage: RunStage) => { const r = run(stage); return r && runFoldsIntoHead(r, cases.length) ? r : null; };
  const casesRun = folded("cases");
  // 재생 실행 표시는 사례 화면 안에 한 번 눈에 보이게 "미리 준비한 AI 결과"(맨 위 체험 띠는 사례 목록까지 내리면 화면 밖이다.
  // 합성·재생 표시 불변 조건. #50 검토 낮음 5). "합성 예시"는 띠와 이름마다의 표시가 말하므로 여기서는 되풀이하지 않는다.
  const runNote = casesRun ? [
    ...(runs.watched("cases", agenda.id) ? runResultParts(casesRun).extra : []),
    isReplayedRun(casesRun) ? DEMO_TEXT.replayedRunShort : null,
  ].filter(Boolean).join(" · ") : "";
  const announce = (["cases", "compare"] as const).map((stage) => {
    const r = folded(stage);
    return r && showRun(stage) ? [`${STAGE_LABEL[r.stage]} 완료`, runResultSummary(r), isReplayedRun(r) ? DEMO_TEXT.replayedRun : null].filter(Boolean).join(" · ") : null;
  }).filter(Boolean).join(". ");
  const stepLine = isTop ? null : inlineStep({ step, busy, start, openFirst: () => { const c = step.kind === "open" ? cases.find((x) => x.id === step.firstDraftId) : null; if (c) onDialog("open", c); }, token, navigate });
  // 탭 머리 큰 문장과 같은 말이고 버튼도 없으면 안건 아래에 다시 쓰지 않는다(E4 4차: "잠긴 사례 n개 · 답을 기다리는 중"이 28px·14px로 두 번).
  const inline = stepLine && !(stepLine.text === headText && !stepLine.action) ? (actionInHead ? { text: stepLine.text } : stepLine) : null;

  // 메타 줄은 두 항목까지(E4 6차 덜어내기): "안건 n · 결정권자". 되돌림 가능성은 개요 안건 행에 있다.
  // 안건이 하나라 질문이 목록 상자 머리 줄로 옮겨 가면(inBox) 머리는 "안건 1 · 질문" 한 줄이고 메타 줄을 두지 않는다(결정권자도 개요에).
  const agendaMeta = [
    owner ? `결정권자 ${personShort(owner.name, owner.roleLabel)}` : <span key="owner" className={styles.human}>결정권자 없음</span>,
  ];
  const toolsId = `${agenda.id}-tools`;
  const toolsMenu = org ? <Overflow id={toolsId} label={`안건 ${no} 사례 도구`} items={tools} /> : null;
  // 안건이 하나이고 사례가 있으면 안건 질문을 사례 목록 상자의 머리 줄(16/600, "안건 1 · 질문" + 오른쪽 "사례 n개")로 옮긴다
  // (머리 문장 바로 아래 20/700 안건 질문이 한 단 더 있으면 주인공이 둘로 읽힌다. E4 3차 진단 8번의 2).
  const inBox = single && cases.length > 0;
  // 머리가 옮겨 가면(사례가 생기거나 없어짐) ⋯ 버튼이 새 자리에 새로 그려진다. 그 버튼(예: ⋯ "AI로 사례 만들기" 뒤)에 있던 포커스는
  // body로 떨어지므로, 옮긴 커밋의 효과에서 한 번, 포커스를 잃었을 때만 새 ⋯ 버튼으로 돌린다(useRefocusWhenLost).
  const [headInBox, setHeadInBox] = useState(inBox);
  if (headInBox !== inBox) {
    setHeadInBox(inBox);
    if (org) refocus(toolsId);
  }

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
        <div className={styles.agendaInline}>
          <p className={styles.inlineText}>{inline.text}</p>
          {inline.action}
        </div>
      ) : null}
      {/* 늘 있는 낭독 자리: 목록 머리 줄에 합친 실행이 끝나면 "사례 만들기 완료 · 만든 2개 · 합성 예시 · …"를 읽는다(화면에는 보이지 않는다). */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">{announce}</div>
      {(["cases", "compare"] as const).map((stage) => {
        const r = run(stage);
        if (!showRun(stage) || !r || folded(stage)) return null;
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

      {/* 공개 조건 문단은 사례 탭에 두지 않는다(E4 4차): 개요의 공개 전 현황에 한 번, 미제출 기록은 공개 확인 창이 말한다. */}
      {cases.length > 0 ? (
        <List label={`안건 ${no}의 사례`} head={inBox ? (
          <div className={[styles.boxHead, toolsMenu ? styles.boxHeadTools : ""].filter(Boolean).join(" ")}>
            <div className={styles.boxTitle}>
              <h2 id={headingId} className={styles.boxQuestion}><span className={styles.boxNo}>안건 {no} · </span>{agenda.question}</h2>
            </div>
            <span className={styles.boxSide}><span className={styles.count}>{casesSummary}</span>{toolsMenu ? <span className={styles.boxTools}>{toolsMenu}</span> : null}</span>
          </div>
        ) : <span className={styles.listHeadMeta}><span>사례 {cases.length}개</span>{uniform ? <span className={styles.count}>{` · 모두 ${CASE_STATUS_LABEL[uniform]}`}</span> : null}</span>}>
          {cases.map((c, i) => (
            <CaseRow key={c.id} view={view} send={send} c={c} index={i} agendaNo={no} open={isOpen(c)} onOpenChange={(v) => setOpen(c.id, v)}
              onDialog={(kind) => onDialog(kind, c)} showStatus={!uniform} />
          ))}
        </List>
      ) : null}

      {/* 합친 사례 실행의 재생 표시("미리 준비한 AI 결과")·버린 근거 수는 사례 목록 바로 아래 한 줄(사례 화면 안에 한 번 눈에 보이게. #50 검토 낮음 5).
          목록 위에 두면 공개 순간 카드 줄 자리 계산의 기준(답 제출을 누를 때 카드 줄 위끝)이 바뀌어 다음 행동이 화면 밖으로 밀린다. */}
      {runNote && cases.length > 0 ? <p className={styles.runNote}>{runNote}</p> : null}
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
    <Collapsible level={3} className={styles.stanceFold} title={`입장 카드 ${cards.length}개`} summary={`역할 ${byPerson.length}`}>
      <div className={styles.roles}>
        {byPerson.map(({ person, cards: list }) => {
          const who = rolePerson(view, person.id);
          const isMe = person.id === view.me.participantId;
          return (
            <div key={person.id} className={styles.role}>
              <div className={styles.roleHead}>
                <RoleToken size="sm" tone={who.tone} initial={who.initial} avatarSrc={roleAvatarSrc(who.tone)} />
                <div className={styles.roleInfo}>
                  <p className={styles.roleName}>
                    <span className={styles.roleTitle}>{person.roleLabel || "역할 없음"}</span>
                    <span className={styles.roleWho}> · {person.name}{isMe ? " (나)" : ""}{isSynthetic(view, person.id) ? <SyntheticMark /> : null}</span>
                  </p>
                </div>
                <span className={styles.roleCount}>{list.length}장</span>
              </div>
              <ul className={styles.cardList}>
                {list.map((card) => (
                  <li key={card.id} className={styles.cardItem}>
                    <div className={styles.cardTop}>
                      <span className={styles.cardKind}>{CARD_KIND_LABEL[card.kind]}</span>
                      <span className={styles.cardRef}>{cardLabel(view, card.id)}</span>
                    </div>
                    <p className={styles.cardText}>{cleanDisplayProse(card.text)}</p>
                    <Meta
                      className={styles.cardOrigin}
                      items={[
                        <OriginTag key="o" origin={card.origin} confirmedBy={card.participantId === view.me.participantId ? null : cardConfirmedBy(view, card)} />,
                      ]}
                    />
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </Collapsible>
  );
}

export function TriageLink({ token, navigate }: { token: string; navigate: TabProps["navigate"] }) {
  return (
    <a className={styles.triageLink} href={meetingPath(token, "triage")} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("triage"); }}>
      <span>분류함으로 가기</span>
      <ArrowRight size={14} aria-hidden="true" />
    </a>
  );
}
