"use client";
// 분류함 오른쪽 상세(선택한 항목 1개): 메타 → 요지 → 분류·경로·관련 참석자 → 근거(인용) → 관련 사례의 답 비교표
// → 수락 양식(분류·경로 고르기 + 주 버튼 "수락"), 보조 "기각", ⋯(병합·보류), 단축키 한 줄. 처리됨 항목은 고치기·되돌리기.
import { useState, type ReactNode } from "react";
import { refKey } from "@/domain/ids";
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Button } from "../../kit/Button";
import { CitationList } from "../../kit/CitationChip";
import { Collapsible } from "../../kit/Collapsible";
import { Label } from "../../kit/Label";
import { KeyHint } from "../../kit/KeyHint";
import { Meta } from "../../kit/Meta";
import { OriginTag } from "../../kit/OriginTag";
import { Overflow } from "../../kit/Overflow";
import { formatDateTime, meetingPath } from "../../format";
import { CATEGORY_LABEL, CATEGORY_RESOLUTION, DIVERGENCE_STATUS_LABEL, ROUTE_LABEL } from "../../labels";
import { CardCitation } from "../CardCitation";
import { RevealedAnswers } from "../cases/RevealedAnswers";
import { agendaLabel, clip, namesOf, personLabel, personOf } from "../cases/model";
import { useAction } from "../cases/hooks";
import { Note } from "../cases/Note";
import type { TabProps } from "../types";
import { BackToList } from "./Back";
import { AcceptForm, DeclineForm, MergeForm } from "./forms";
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
  onDone: (message: string) => void;
  /** 좁은 화면: 목록으로 돌아가기 */
  onBack: () => void;
}

export function informSentence(view: MeetingView, d: Pick<Divergence, "inform">): string | null {
  if (!d.inform) return null;
  return `${personLabel(personOf(view, d.inform.fromId))} → ${namesOf(view, d.inform.toIds)}: ${d.inform.what}`;
}

/** 상세 공통: 메타·요지·사실·근거·관련 사례. 아래 동작만 후보/처리됨이 다르다. */
function Body({ view, token, navigate, d, headingId, meta, status, titleAction, citationsOpen }: {
  view: MeetingView; token: string; navigate: TabProps["navigate"]; d: Divergence; headingId: string;
  meta: ReactNode[]; status?: ReactNode; titleAction?: ReactNode; citationsOpen: boolean;
}) {
  const agenda = d.agendaId ? view.agenda.find((a) => a.id === d.agendaId) : null;
  const relatedCases = view.cases.filter((c) => d.caseIds.includes(c.id));
  const inform = informSentence(view, d);
  return (
    <>
      <div className={styles.head}>
        <Meta items={[agendaLabel(view, d.agendaId), agenda ? clip(agenda.question, 48) : null, ...meta]} />
        <div className={styles.titleRow}>
          <h2 id={headingId} className={styles.summary}>{d.summary}</h2>
          {titleAction}
        </div>
        {status ? <div className={styles.status}>{status}</div> : null}
        {d.evidenceChanged ? <p className={styles.warn}>근거 변경됨: 인용한 카드가 그 뒤 바뀌었습니다. 인용의 &quot;내용 바뀜&quot;을 열어 지금 문장을 확인하세요.</p> : null}
      </div>

      <dl className={styles.facts}>
        <dt>분류</dt>
        <dd><span>{CATEGORY_LABEL[d.category]}</span><span className={styles.muted}>풀리는 방법: {CATEGORY_RESOLUTION[d.category]}</span></dd>
        <dt>{d.status === "accepted" ? "경로" : "제안 경로"}</dt>
        <dd><span>{ROUTE_LABEL[d.route]}</span>{inform ? <span className={styles.muted}>{inform}</span> : null}</dd>
        <dt>관련 참석자</dt>
        <dd>{d.participantIds.map((id) => personLabel(personOf(view, id))).join(", ") || "없음"}</dd>
      </dl>

      {d.citations.length === 0 ? <p className={styles.muted}>근거로 인용한 카드나 답이 없습니다.</p> : (
        <Collapsible level={3} title={`근거 ${d.citations.length}개`} summary={citedBy(view, d)} defaultOpen={citationsOpen}>
          <CitationList label="이 항목의 근거">
            {d.citations.map((r) => <CardCitation key={`${r.type}:${r.id}`} view={view} target={r} defaultOpen />)}
          </CitationList>
        </Collapsible>
      )}

      {relatedCases.map((c) => (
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
    </>
  );
}

/** 근거를 쓴 사람의 역할(접힌 줄 요약) */
function citedBy(view: MeetingView, d: Divergence): string | null {
  const ids = [...new Set(d.citations.map((r) => view.refIndex[refKey(r)]?.authorId).filter((x): x is string => !!x))];
  return ids.length ? ids.map((id) => personOf(view, id).roleLabel || personOf(view, id).name).join(" · ") : null;
}

/** 후보·보류 항목의 상세. */
export function Detail({ view, token, send, navigate, d, mode, setMode, onSnooze, snoozing, onDone, onBack }: DetailProps) {
  const headingId = `${d.id}-title`;
  const snoozed = d.status === "snoozed";
  return (
    <section id={d.id} tabIndex={-1} className={styles.detail} aria-labelledby={headingId}>
      <BackToList onBack={onBack} />
      <Body view={view} token={token} navigate={navigate} d={d} headingId={headingId} citationsOpen
        meta={[<OriginTag key="o" origin={d.origin} />, snoozed ? DIVERGENCE_STATUS_LABEL.snoozed : null]} />

      <div className={styles.decide} role="group" aria-label="이 항목 처리">
        {mode === "decline" ? <DeclineForm key={`d-${d.id}`} view={view} send={send} d={d} onDone={onDone} onCancel={() => setMode(null)} /> : null}
        {mode === "merge" ? <MergeForm key={`m-${d.id}`} view={view} send={send} d={d} onDone={onDone} onCancel={() => setMode(null)} /> : null}
        {mode === null ? (
          <AcceptForm key={`a-${d.id}`} mode="accept" view={view} send={send} d={d} onDone={onDone} onCancel={() => setMode(null)}
            extra={
              <>
                <Button aria-keyshortcuts="D" onClick={() => setMode("decline")}>기각</Button>
                <Overflow label="이 항목 다른 동작" size="md" items={[
                  { label: "병합", hint: "다른 후보나 수락 항목에 합칩니다 (M)", onSelect: () => setMode("merge") },
                  { label: snoozed ? "보류 풀기" : "보류", hint: snoozed ? "다시 후보로 (S)" : "큐 아래쪽에 남깁니다 (S)", disabled: snoozing, onSelect: onSnooze },
                ]} />
              </>
            } />
        ) : null}
        <p className={styles.muted}>수락하기 전까지는 브리프에 들어가지 않습니다.</p>
        <p className={styles.keys} aria-label="단축키: A 수락, D 기각, M 병합, S 보류, J와 K 이동">
          <KeyHint keys={["A"]} label="수락" /><KeyHint keys={["D"]} label="기각" /><KeyHint keys={["M"]} label="병합" />
          <KeyHint keys={["S"]} label={snoozed ? "보류 풀기" : "보류"} /><KeyHint keys={["J", "K"]} label="이동" />
        </p>
      </div>
    </section>
  );
}

/** 처리됨 항목의 상세: 확정자·시각, 기각 사유·병합 대상, 고치기(수락만)·되돌리기(병합 제외). */
export function DoneDetail({ view, token, send, navigate, d, onDone, onBack }: Pick<DetailProps, "view" | "token" | "send" | "navigate" | "d" | "onDone" | "onBack">) {
  const [editing, setEditing] = useState(false);
  const reopen = useAction();
  const headingId = `${d.id}-title`;
  const target = d.mergedInto ? view.divergences.find((x) => x.id === d.mergedInto) : null;
  const by = d.triagedBy ? { role: "여는 사람", name: personOf(view, d.triagedBy).name, at: d.triagedAt ? formatDateTime(d.triagedAt, view.meeting.createdAt) : "" } : undefined;

  async function undo() {
    const ok = await reopen.run(() => send({ type: "triage-divergence", divergenceId: d.id, action: "reopen", category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null }));
    if (ok) onDone("되돌렸습니다. 다시 후보로 큐에 들어갔습니다.");
  }

  const titleAction = d.status === "merged" || editing ? null : (
    <span className={styles.actions}>
      {d.status === "accepted" ? <Button size="sm" onClick={() => setEditing(true)}>고치기</Button> : null}
      <Overflow label="이 처리 항목 다른 동작" items={[{ label: "되돌리기", hint: "다시 후보로 큐에 넣습니다", disabled: reopen.pending, onSelect: () => void undo() }]} />
    </span>
  );

  return (
    <section id={d.id} tabIndex={-1} className={styles.detail} aria-labelledby={headingId}>
      <BackToList onBack={onBack} />
      <Body view={view} token={token} navigate={navigate} d={d} headingId={headingId} citationsOpen={false} meta={[]} titleAction={titleAction}
        status={<><Label tone={d.status === "accepted" ? "success" : "neutral"}>{DIVERGENCE_STATUS_LABEL[d.status]}</Label><Meta as="span" items={[<OriginTag key="o" origin={d.origin} confirmedBy={by} />]} /></>} />
      {d.status === "declined" ? <p>기각 사유: {d.declineReason ?? "없음"}</p> : null}
      {d.status === "merged" ? <p>병합 대상: {target ? target.summary : "찾을 수 없는 항목"}</p> : null}
      {reopen.error ? <Note tone="error" onDismiss={reopen.clearError}>{reopen.error}</Note> : null}
      {editing ? (
        <div className={styles.decide}>
          <AcceptForm mode="edit" view={view} send={send} d={d} onCancel={() => setEditing(false)} onDone={(m) => { setEditing(false); onDone(m); }} />
        </div>
      ) : null}
    </section>
  );
}
