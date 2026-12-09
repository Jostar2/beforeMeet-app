"use client";
// 분류함의 고른 항목 1개(E4 2차): 갈린 지점 카드 한 장. 윗줄(갈림 표시·분류·출처·안건) → 갈림 문장(가장 큼) → 근거 인용 카드
// → (정보 공유면 전달 문장) → 바닥(주 버튼 "수락", 보조 "기각", ⋯ 병합·보류. "수락한 것만 브리프에 들어간다"는 탭 머리 받침 한 곳, E4 6차,
// 그 아래 "자세히" 접힘: 관련 참석자·제안 경로, 분류·경로 선택칸, 단축키. E4 6차).
// 카드 아래 접기 줄 "관련 사례의 답"(사례 탭으로 가는 링크 포함). 처리됨 항목은 상태 Label, 고치기·되돌리기.
import { useState } from "react";
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { Label } from "../../kit/Label";
import { KeyHint } from "../../kit/KeyHint";
import { Overflow } from "../../kit/Overflow";
import { formatDateTime, meetingPath } from "../../format";
import { DIVERGENCE_STATUS_LABEL, ROUTE_LABEL } from "../../labels";
import { RevealedAnswers } from "../cases/RevealedAnswers";
import { namesOf, personLabel, personOf } from "../cases/model";
import { useAction } from "../cases/hooks";
import { Note } from "../cases/Note";
import type { TabProps } from "../types";
import { DivergenceCard } from "./DivergenceCard";
import { AcceptForm, DeclineForm, MergeForm } from "./forms";
import { People } from "./People";
import styles from "./triage.module.css";

export type Mode = "decline" | "merge" | null;

export interface DetailProps {
  view: MeetingView;
  token: string;
  send: TabProps["send"];
  navigate: TabProps["navigate"];
  d: Divergence;
  mode: Mode;
  setMode: (m: Mode) => void;
  onSnooze: () => void;
  snoozing: boolean;
  /** 처리 결과. enter: 다음 후보 카드가 들어올 때 한 번 떠오를지(수락·기각만. 병합은 아니다). */
  onDone: (message: string, enter?: boolean) => void;
  /** 수락·기각 뒤 들어온 카드: 한 번 떠오른다(.enter-rise). 끝나면(animationend) onEntered로 알려 클래스를 뗀다. */
  enter?: boolean;
  onEntered?: () => void;
}

/** 정보 공유의 전달 방향 "보내는 사람 → 받는 사람들"(메타). */
function informPath(view: MeetingView, inform: NonNullable<Divergence["inform"]>): string {
  return `${personLabel(personOf(view, inform.fromId))} → ${namesOf(view, inform.toIds)}`;
}

/**
 * 인용 아래 사실 줄(12px 메타): 관련 참석자, 경로(후보면 "제안 경로")와 정보 공유의 전달 방향. 서버 값 그대로.
 * 정보 공유의 전달 문장(무엇을 알릴지)은 접지 않고 14px 문장으로 늘 보인다: 여는 사람이 수락으로 확정하는 대상이 그 문장이다
 * (보지 않고 확정하지 않게. 지휘 결정 2026-12-08). 접는 것은 근거 출처뿐이다.
 */
function Facts({ view, d, only }: { view: MeetingView; d: Divergence; only?: "list" | "what" }) {
  const inform = d.route === "inform" ? d.inform : null;
  return (
    <>
      {only === "what" ? null : <dl className={styles.facts}>
        {d.participantIds.length > 0 ? <div><dt>관련 참석자</dt><dd><People view={view} ids={d.participantIds} /></dd></div> : null}
        <div><dt>{d.status === "accepted" ? "경로" : "제안 경로"}</dt><dd>{ROUTE_LABEL[d.route]}{inform && only !== "list" ? ` · ${informPath(view, inform)}` : ""}</dd></div>
      </dl>}
      {/* 카드에 늘 보이는 것(E4 6차 검토 중간): 누가 누구에게(13px 메타 한 줄) + 무엇을. 수락으로 확정하는 대상이라 "자세히"에 접지 않는다 */}
      {only === "what" && inform ? <p className={styles.facts}><span className="sr-only">전달 방향: </span>{informPath(view, inform)}</p> : null}
      {only !== "list" && inform ? <p className={styles.informWhat}><span className="sr-only">전달할 내용: </span>{inform.what}</p> : null}
    </>
  );
}


/** 카드 아래 접기 줄: 이 항목이 걸린 사례의 공개된 답(이 항목이 인용한 답 칸에만 갈림 표시)과 사례 탭으로 가는 링크. */
function RelatedCases({ view, token, navigate, d }: Pick<DetailProps, "view" | "token" | "navigate" | "d">) {
  const related = view.cases.filter((c) => d.caseIds.includes(c.id));
  if (related.length === 0) return null;
  return (
    <Collapsible level={3} title="관련 사례의 답" summary={`사례 ${related.length}개`} className={styles.related}>
      <div className={styles.relatedBody}>
        {related.map((c) => (
          <div key={c.id} className={styles.caseBlock}>
            <p className={styles.caseQ}>{c.question}</p>
            {c.status === "revealed" ? <RevealedAnswers view={view} c={c} title="관련 사례의 답" only={d} showSplits={false} /> : <p className={styles.muted}>아직 공개되지 않은 사례입니다.</p>}
            <p className={styles.muted}>
              <a href={meetingPath(token, "cases")} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("cases", c.id); }}>
                사례 탭에서 보기
              </a>
            </p>
          </div>
        ))}
      </div>
    </Collapsible>
  );
}

/** 후보·보류 항목: 카드 바닥이 수락 양식(주 버튼 하나), 기각은 옆 버튼, 병합·보류는 ⋯. */
export function Detail({ view, token, send, navigate, d, mode, setMode, onSnooze, snoozing, onDone, enter = false, onEntered }: DetailProps) {
  const headingId = `${d.id}-title`;
  const snoozed = d.status === "snoozed";
  // 단축키 줄은 "자세히" 안(E4 6차). 키는 접혀 있어도 듣는다.
  const keys = (
    <p className={styles.keys} aria-label="단축키: A 수락, D 기각, M 병합, S 보류, J와 K 이동">
      <KeyHint keys={["A"]} label="수락" /><KeyHint keys={["D"]} label="기각" /><KeyHint keys={["M"]} label="병합" />
      <KeyHint keys={["S"]} label={snoozed ? "보류 풀기" : "보류"} /><KeyHint keys={["J", "K"]} label="이동" />
    </p>
  );
  const footer = (
    <div className={styles.decide} role="group" aria-label="이 항목 처리">
      {/* 카드 안 설명 문장은 없다(E4 6차). "수락한 것만 브리프에 들어간다"는 탭 머리 받침, "AI가 제안하고 사람이 확정한다"는 카드 머리 출처("AI 제안")·수락·기각 버튼 */}
      {mode === "decline" ? <DeclineForm key={`d-${d.id}`} view={view} send={send} d={d} onDone={(m) => onDone(m, true)} onCancel={() => setMode(null)} /> : null}
      {mode === "merge" ? <MergeForm key={`m-${d.id}`} view={view} send={send} d={d} onDone={(m) => onDone(m, false)} onCancel={() => setMode(null)} /> : null}
      {mode === null ? (
        <AcceptForm key={`a-${d.id}`} mode="accept" view={view} send={send} d={d} onDone={(m) => onDone(m, true)} onCancel={() => setMode(null)}
          extra={<Button aria-keyshortcuts="D" onClick={() => setMode("decline")}>기각</Button>}
          details={{ facts: <Facts view={view} d={d} only="list" />, after: keys }}
          menu={[
            { label: "병합", hint: "다른 후보나 수락 항목에 합칩니다 (M)", onSelect: () => setMode("merge") },
            { label: snoozed ? "보류 풀기" : "보류", hint: snoozed ? "다시 후보로 (S)" : "큐 아래쪽에 남깁니다 (S)", disabled: snoozing, onSelect: onSnooze },
          ]} />
      ) : null}
    </div>
  );
  // 수락·기각 뒤 들어온 카드만 한 번 떠오른다(ui-rules 움직임). J/K·목록 선택·탭 전환·새로고침에는 없다.
  // data-enter: playing(도는 중) → 없음(끝남, 클래스를 뗀다). 움직임 줄이기면 .enter-rise가 움직이지 않는다.
  return (
    <section id={d.id} tabIndex={-1} className={[styles.detail, enter ? "enter-rise" : ""].filter(Boolean).join(" ")} aria-labelledby={headingId}
      data-enter={enter ? "playing" : undefined} onAnimationEnd={(e) => { if (enter && e.target === e.currentTarget) onEntered?.(); }}>
      <DivergenceCard view={view} d={d} size="lg" level={2} headingId={headingId}
        status={snoozed ? <Label>{DIVERGENCE_STATUS_LABEL.snoozed}</Label> : null} footer={footer}>
        <Facts view={view} d={d} only="what" />
      </DivergenceCard>
      <RelatedCases view={view} token={token} navigate={navigate} d={d} />
    </section>
  );
}

/** 처리됨 항목: 상태 Label과 확정자·시각, 기각 사유·병합 대상, 고치기(수락만)·되돌리기(병합 제외). */
export function DoneDetail({ view, token, send, navigate, d, onDone, onUndone }: Pick<DetailProps, "view" | "token" | "send" | "navigate" | "d" | "onDone"> & {
  /** 되돌리기 성공: 항목이 다시 후보로 큐에 들어갔다(처리됨 카드는 사라진다). */
  onUndone: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const reopen = useAction();
  const headingId = `${d.id}-title`;
  const target = d.mergedInto ? view.divergences.find((x) => x.id === d.mergedInto) : null;
  const by = d.triagedBy ? { role: "여는 사람", name: personOf(view, d.triagedBy).name, at: d.triagedAt ? formatDateTime(d.triagedAt, view.meeting.createdAt) : "" } : undefined;

  async function undo() {
    const ok = await reopen.run(() => send({ type: "triage-divergence", divergenceId: d.id, action: "reopen", category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null }));
    if (ok) onUndone("되돌렸습니다. 다시 후보로 큐에 들어갔습니다.");
  }

  const titleAction = d.status === "merged" || editing ? null : (
    <>
      {d.status === "accepted" ? <Button size="sm" onClick={() => setEditing(true)}>고치기</Button> : null}
      <Overflow label="이 처리 항목 다른 동작" items={[{ label: "되돌리기", hint: "다시 후보로 큐에 넣습니다", disabled: reopen.pending, onSelect: () => void undo() }]} />
    </>
  );

  return (
    <section id={d.id} tabIndex={-1} className={styles.detail} aria-labelledby={headingId}>
      <DivergenceCard view={view} d={d} size="lg" level={2} headingId={headingId} titleAction={titleAction}
        status={<Label tone={d.status === "accepted" ? "success" : "neutral"}>{DIVERGENCE_STATUS_LABEL[d.status]}</Label>}
        meta={by ? [`${by.role} 확정 · ${by.name}`, by.at && d.triagedAt ? <time key="at" dateTime={d.triagedAt}>{by.at}</time> : null] : []}
        footer={editing ? (
          <div className={styles.decide}>
            <AcceptForm mode="edit" view={view} send={send} d={d} onCancel={() => setEditing(false)} onDone={(m) => { setEditing(false); onDone(m); }} />
          </div>
        ) : null}>
        <Facts view={view} d={d} />
        {d.status === "declined" ? <p className={styles.outcome}>기각 사유: {d.declineReason ?? "없음"}</p> : null}
        {d.status === "merged" ? <p className={styles.outcome}>병합 대상: {target ? target.summary : "찾을 수 없는 항목"}</p> : null}
        {reopen.error ? <Note tone="error" onDismiss={reopen.clearError}>{reopen.error}</Note> : null}
      </DivergenceCard>
      <RelatedCases view={view} token={token} navigate={navigate} d={d} />
    </section>
  );
}
