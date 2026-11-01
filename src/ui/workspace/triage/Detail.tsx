"use client";
// 분류함 가운데 상세(Kiro 분석 카드): 요지, 관련 참석자, 인용, 관련 사례의 답 나란히, 제안 경로와 분류 해결 방법, 동작.
import { TriangleAlert } from "lucide-react";
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { CitationList } from "../../kit/CitationChip";
import { KeyHint } from "../../kit/KeyHint";
import { OriginTag } from "../../kit/OriginTag";
import { meetingPath } from "../../format";
import { CATEGORY_LABEL, CATEGORY_RESOLUTION, DIVERGENCE_STATUS_LABEL, ROUTE_LABEL } from "../../labels";
import { CardCitation } from "../CardCitation";
import { RevealedAnswers } from "../cases/RevealedAnswers";
import { agendaLabel, namesOf, personLabel, personOf } from "../cases/model";
import type { TabProps } from "../types";
import { AcceptForm, DeclineForm, MergeForm } from "./forms";
import styles from "./triage.module.css";

export type Mode = "accept" | "decline" | "merge" | null;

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
}

export function informSentence(view: MeetingView, d: Pick<Divergence, "inform">): string | null {
  if (!d.inform) return null;
  return `${personLabel(personOf(view, d.inform.fromId))} → ${namesOf(view, d.inform.toIds)}: ${d.inform.what}`;
}

export function Detail({ view, token, send, navigate, d, mode, setMode, onSnooze, snoozing, onDone }: DetailProps) {
  const agenda = d.agendaId ? view.agenda.find((a) => a.id === d.agendaId) : null;
  const relatedCases = view.cases.filter((c) => d.caseIds.includes(c.id));
  const inform = informSentence(view, d);
  const headingId = `${d.id}-title`;

  return (
    <Card as="section" id={d.id} tabIndex={-1} tone={d.origin === "ai" ? "ai" : "default"} className={styles.detail} aria-labelledby={headingId}>
      <div className={styles.tags}>
        <Badge tone="neutral">{DIVERGENCE_STATUS_LABEL[d.status]}</Badge>
        <Badge tone="coral" outline>{CATEGORY_LABEL[d.category]}</Badge>
        <OriginTag origin={d.origin} />
        {d.evidenceChanged ? <Badge tone="warn" icon={<TriangleAlert size={12} aria-hidden="true" />}>근거 변경됨</Badge> : null}
      </div>
      <div className={styles.block}>
        <span className={styles.eyebrow}>{agendaLabel(view, d.agendaId)}{agenda ? ` · ${agenda.question}` : ""}</span>
        <h3 id={headingId} className={styles.summary}>{d.summary}</h3>
      </div>
      {d.evidenceChanged ? <p className={styles.muted}>인용한 카드가 그 뒤 바뀌었습니다. 인용 칩의 &quot;내용 바뀜&quot;을 열어 지금 문장을 확인하세요.</p> : null}

      <dl className={styles.facts}>
        <div>
          <dt>제안 경로</dt>
          <dd>{ROUTE_LABEL[d.route]}{inform ? <><br /><span className={styles.muted}>{inform}</span></> : null}</dd>
        </div>
        <div>
          <dt>분류가 풀리는 방법</dt>
          <dd>{CATEGORY_RESOLUTION[d.category]}</dd>
        </div>
      </dl>

      <div className={styles.block}>
        <h4 className={styles.blockTitle}>관련 참석자 <span className={styles.muted}>{d.participantIds.length}명</span></h4>
        <ul className={styles.people}>
          {d.participantIds.map((id) => <li key={id}><Badge tone="neutral" outline>{personLabel(personOf(view, id))}</Badge></li>)}
        </ul>
      </div>

      <div className={styles.block}>
        <h4 className={styles.blockTitle}>인용 <span className={styles.muted}>{d.citations.length}개</span></h4>
        {d.citations.length === 0 ? <p className={styles.muted}>인용이 없습니다.</p> : (
          <CitationList label="이 항목의 근거">
            {d.citations.map((r) => <CardCitation key={`${r.type}:${r.id}`} view={view} target={r} defaultOpen />)}
          </CitationList>
        )}
      </div>

      {relatedCases.length > 0 ? (
        <div className={styles.block}>
          <h4 className={styles.blockTitle}>관련 사례의 답</h4>
          {relatedCases.map((c) => (
            <div key={c.id} className={styles.caseBlock}>
              <p className={styles.caseQ}>{c.question}</p>
              {c.status === "revealed" ? <RevealedAnswers view={view} c={c} title="답 나란히" /> : <p className={styles.muted}>아직 공개되지 않은 사례입니다.</p>}
              <p>
                <a href={meetingPath(token, "cases")} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("cases", c.id); }}>
                  사례 탭에서 보기
                </a>
              </p>
            </div>
          ))}
        </div>
      ) : null}

      <div className={styles.actionBar} role="group" aria-label="이 항목 처리">
        <Button variant="primary" size="sm" aria-keyshortcuts="A" aria-expanded={mode === "accept"} onClick={() => setMode(mode === "accept" ? null : "accept")}>
          수락 <KeyHint keys={["A"]} />
        </Button>
        <Button size="sm" aria-keyshortcuts="D" aria-expanded={mode === "decline"} onClick={() => setMode(mode === "decline" ? null : "decline")}>
          기각 <KeyHint keys={["D"]} />
        </Button>
        <Button size="sm" aria-keyshortcuts="M" aria-expanded={mode === "merge"} onClick={() => setMode(mode === "merge" ? null : "merge")}>
          병합 <KeyHint keys={["M"]} />
        </Button>
        <Button size="sm" variant="ghost" aria-keyshortcuts="S" onClick={onSnooze} loading={snoozing}>
          {d.status === "snoozed" ? "보류 풀기" : "보류"} <KeyHint keys={["S"]} />
        </Button>
        <span className={styles.muted}><KeyHint keys={["J"]} /> <KeyHint keys={["K"]} label="이동" /></span>
      </div>

      {mode === "accept" ? <AcceptForm key={`a-${d.id}`} mode="accept" view={view} send={send} d={d} onDone={onDone} onCancel={() => setMode(null)} /> : null}
      {mode === "decline" ? <DeclineForm key={`d-${d.id}`} view={view} send={send} d={d} onDone={onDone} onCancel={() => setMode(null)} /> : null}
      {mode === "merge" ? <MergeForm key={`m-${d.id}`} view={view} send={send} d={d} onDone={onDone} onCancel={() => setMode(null)} /> : null}
    </Card>
  );
}
