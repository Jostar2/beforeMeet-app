"use client";
// 결정 탭. 담당: B3. 명세: docs/spec/screens.md "결정" (DACI, rfcbot, MADR)
// 결정권자 판정·승인 조건은 서버가 정한다. 화면은 잠금 이유를 미리 보이고, 거부 문장을 그대로 보인다.
// 화면 규칙: 본문 한 열(DocColumn) + 안건별 섹션(ui-rules 8절).
import { useEffect, useRef, useState } from "react";
import { uncoveredTargets } from "@/domain/decision-basis";
import type { PrecedentListItem } from "@/domain/view-types";
import { errorMessage, getCasebook } from "../api";
import { guideMoveOf } from "../demo/DemoGuide";
import { demoProgress } from "../demo/model";
import { DocColumn } from "../kit/DocColumn";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { StageLead } from "../kit/StageLead";
import { latestRun } from "../format";
import { DECISION_TEXT } from "../labels";
import { peopleOf, useFocusTarget } from "./brief/shared";
import { AgendaDecision, concernsId, type ConcernNoticeFor } from "./decisions/AgendaDecision";
import { decisionsLead, precedentCodeOf } from "./decisions/model";
import { resolveFocusId } from "./lock";
import { focusIfLost } from "./navFocus";
import { noticeStage, useStageNotice } from "./stageNotice";
import { SubmitLock } from "./SubmitLock";
import type { TabProps } from "./types";
import styles from "./decisions/decisions.module.css";

export function DecisionsTab({ view, token, send, navigate, focusId }: TabProps) {
  useFocusTarget(resolveFocusId(view, "decisions", focusId));
  // 이의 처리 성공 알림은 결정 탭 전체에 하나: 마지막으로 처리한 결정에만 그린다(한 화면에 같은 뜻의 성공 문장 하나, 브리프와 같은 계약).
  // 단계가 바뀌면 그리지 않는다(useStageNotice).
  const [concernNoticeState, setConcernNotice] = useStageNotice<{ key: string; text: string }>(noticeStage(view));
  // 이의를 걸거나 해결·기각하면 누른 버튼(양식의 "이의 걸기", "해결", "사유 남기고 기각")이 사라진다. 성공을 둔 커밋에서 그 결정의
  // 이의 영역으로 한 번 옮긴다(포커스를 잃었을 때만, 스크롤 없음: 결과는 누른 자리에 그려진다).
  const concernFocus = useRef<string | null>(null);
  const concernNotice: ConcernNoticeFor = (key) => ({
    text: concernNoticeState?.key === key ? concernNoticeState.text : null,
    set: (text) => {
      if (text) concernFocus.current = key;
      setConcernNotice(text ? { key, text } : null);
    },
  });
  useEffect(() => {
    const key = concernFocus.current;
    if (!key) return;
    concernFocus.current = null;
    focusIfLost(document.getElementById(concernsId(key)));
  });
  const meId = view.me.participantId;
  const agenda = [...view.agenda].sort((a, b) => a.position - b.position);

  // 판례 목록이 필요한 때: 내가 결정권자인 안건에 쓸 수 있는 결정이 있거나(대체할 판례 고르기),
  // 승인된 결정의 판례 코드를 타임라인에서 못 찾을 때.
  const needsList = view.me.submitted && (
    agenda.some((a) => a.ownerId === meId)
    || view.decisions.some((d) => d.status === "approved" && !precedentCodeOf(d, view.timeline, null))
  );
  const approvedKey = view.decisions.filter((d) => d.status === "approved").map((d) => d.id).join(",");
  const [list, setList] = useState<{ key: string; items: PrecedentListItem[] | null; error: string | null }>({ key: "", items: null, error: null });

  useEffect(() => {
    if (!needsList) return;
    const ac = new AbortController();
    getCasebook(token, { status: "all" }, ac.signal).then(
      (items) => { if (!ac.signal.aborted) setList({ key: approvedKey, items, error: null }); },
      (e) => { if (!ac.signal.aborted) setList({ key: approvedKey, items: null, error: errorMessage(e) }); },
    );
    return () => ac.abort();
  }, [needsList, token, approvedKey]);

  if (!view.me.submitted) return <SubmitLock view={view} tab="decisions" navigate={navigate} />;
  if (agenda.length === 0) return <EmptyState title="결정할 안건이 없습니다" message="여는 사람이 개요에서 안건을 추가하면 안건마다 결정 자리가 생깁니다." />;

  const people = peopleOf(view);
  const decided = agenda.filter((a) => view.decisions.some((d) => d.agendaId === a.id && d.status === "approved")).length;
  // 내가 결정권자인데 아직 승인되지 않은 안건
  const myOpenAgenda = agenda.filter((a) => a.ownerId === meId && !view.decisions.some((d) => d.agendaId === a.id && d.status === "approved"));
  // 다음 행동 1개(좁은 화면에서도 첫 화면에): 내 첫 안건으로. 저장된 초안이 있으면 읽고 승인, 없으면 쓰기.
  const nextAgenda = myOpenAgenda[0] ?? null;
  const nextHasDraft = !!nextAgenda && view.decisions.some((d) => d.agendaId === nextAgenda.id && d.status === "draft" && d.statement.trim());

  const allDecided = decided === agenda.length;
  // 머리 큰 문장: 남은 안건이 모두 결정권자 없음이면 "승인을 기다린다"고 하지 않는다(누구의 승인도 기다리지 않는다).
  const lead = decisionsLead(agenda, view.decisions, view.participants.map((p) => p.id), meId);
  // 체험을 마치면 틀이 이 위에 "체험을 마쳤습니다" 완료 띠를 둔다. 같은 말("모든 안건을 결정했습니다")을 거듭하지 않고
  // 결정 문장이 화면 위쪽에 오도록 탭 머리를 그리지 않는다(실제 회의는 그대로 둔다).
  const showLead = !(view.demo && allDecided);
  // 체험 안내가 이 탭의 같은 다음 행동("바로 가기" → 승인·저장 자리)을 들고 있으면 탭 머리에는 버튼을 두지 않는다(같은 행동 버튼을 두 번 두지 않는다).
  const guide = view.demo ? demoProgress(view) : null;
  const guideLeads = !!guide && !guide.done && guide.tab === "decisions" && !!guideMoveOf(guide);
  // 체험에서 결정이 아직 없는 안건은 쓰는 양식이 "직접 쓰기" 뒤에 접혀 있다(DecisionEditor, AI 초안이 실패했으면 펼침).
  // 그때 "결정 쓰러 가기"는 눌러도 화면이 바뀌지 않으므로 두지 않는다(첫 화면 다음 행동은 카드의 "AI 초안 받기" 하나).
  const nextFolded = !!view.demo && !!nextAgenda && !nextHasDraft
    && uncoveredTargets(view.divergences.filter((d) => d.agendaId === nextAgenda.id && d.status === "accepted"), view.decisions.filter((d) => d.agendaId === nextAgenda.id)).length > 0
    && latestRun(view.runs, "decision-draft", nextAgenda.id)?.status !== "failed";

  return (
    <DocColumn className={styles.tab}>
      {/* 탭 머리: 이 화면에서 가장 큰 글자는 결정 문장이라 머리 문장은 16/700(StageLead section). AI 초안 문장은 20, 승인 문장은 28.
          승인 수는 설명 줄 맨 앞("안건 n개 중 m개 승인") 한 곳에서 말한다(작업공간 머리에는 회의 단계 하나). 머리 문장은 지금 누가 무엇을 할 차례인지. */}
      {showLead ? <StageLead
        id="decisions-lead"
        size="section"
        eyebrow={DECISION_TEXT.leadApproved(decided, agenda.length)}
        title={DECISION_TEXT.lead[lead]}
        description="AI는 초안까지 쓰고, 확정은 결정권자가 승인으로 합니다."
        action={nextAgenda && !guideLeads && !nextFolded ? (
          <Button className={nextHasDraft ? styles.leadReview : undefined} onClick={() => navigate("decisions", nextAgenda.id)}>{nextHasDraft ? DECISION_TEXT.leadReview : DECISION_TEXT.leadWrite}</Button>
        ) : undefined}
      /> : null}
      {agenda.map((a) => (
        <AgendaDecision
          key={a.id}
          agenda={a}
          view={view}
          send={send}
          navigate={navigate}
          people={people}
          precedents={list.items}
          precedentsError={list.error}
          concernNotice={concernNotice}
        />
      ))}
    </DocColumn>
  );
}
