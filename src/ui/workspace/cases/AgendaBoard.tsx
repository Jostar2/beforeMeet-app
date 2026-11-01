"use client";
// 안건 하나의 사례 보드(Example Mapping): 안건 질문·결정권자, 여는 사람 도구, 규칙 줄(역할별 shared 카드), 사례 카드.
import { Plus, Sparkles, Search } from "lucide-react";
import { useState } from "react";
import type { AgendaItem } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { EmptyState } from "../../kit/EmptyState";
import { OriginTag } from "../../kit/OriginTag";
import { cardConfirmedBy } from "../confirm";
import { RunStatus } from "../../kit/RunStatus";
import { latestRun, meetingPath } from "../../format";
import { CARD_KIND_LABEL, REVERSIBILITY_LABEL } from "../../labels";
import type { TabProps } from "../types";
import { CaseCard } from "./CaseCard";
import { CaseEditor } from "./CaseEditor";
import styles from "./cases.module.css";
import { useAction } from "./hooks";
import { cardLabel, casesOfAgenda, personLabel, personOf, visibleSharedCards } from "./model";

export interface AgendaBoardProps {
  view: MeetingView;
  token: string;
  send: TabProps["send"];
  navigate: TabProps["navigate"];
  agenda: AgendaItem;
  index: number;
}

export function AgendaBoard({ view, token, send, navigate, agenda, index }: AgendaBoardProps) {
  const org = view.me.isOrganizer;
  const cases = casesOfAgenda(view, agenda.id);
  const owner = agenda.ownerId ? personOf(view, agenda.ownerId) : null;
  const headingId = `${agenda.id}-title`;

  return (
    <section id={agenda.id} tabIndex={-1} className={styles.agenda} aria-labelledby={headingId}>
      <div className={styles.agendaHead}>
        <span className={styles.eyebrow}>안건 {index + 1}</span>
        <h2 id={headingId} className={styles.agendaQuestion}>{agenda.question}</h2>
        <p className={styles.meta}>
          <span>결정권자 {owner ? <strong>{personLabel(owner)}</strong> : <Badge tone="warn">결정권자 없음</Badge>}</span>
          <span>{REVERSIBILITY_LABEL[agenda.reversibility]}</span>
        </p>
      </div>

      {org ? <OrganizerTools view={view} token={token} send={send} navigate={navigate} agenda={agenda} /> : null}

      <RuleRow view={view} agendaId={agenda.id} />

      <div className={styles.rules}>
        <h3 className={styles.subhead}>사례 <span className={styles.muted}>{cases.length}개</span></h3>
        {cases.length === 0 ? (
          <EmptyState message={org ? "AI로 사례를 만들거나 직접 추가하세요." : "아직 열린 사례가 없습니다. 여는 사람이 사례를 열면 여기에 보입니다."} />
        ) : (
          <ul className={styles.caseList}>
            {cases.map((c, i) => <CaseCard key={c.id} view={view} send={send} c={c} index={i} />)}
          </ul>
        )}
      </div>
    </section>
  );
}

function RuleRow({ view, agendaId }: { view: MeetingView; agendaId: string }) {
  const cards = visibleSharedCards(view, agendaId);
  const byPerson = view.participants
    .map((p) => ({ person: p, cards: cards.filter((c) => c.participantId === p.id) }))
    .filter((x) => x.cards.length > 0);
  return (
    <div className={styles.rules}>
      <h3 className={styles.subhead}>규칙 줄 <span className={styles.muted}>역할별 공유된 입장 카드</span></h3>
      {byPerson.length === 0 ? (
        <p className={styles.muted}>이 안건에 공유된 입장 카드가 없습니다.</p>
      ) : (
        <ul className={styles.ruleGrid}>
          {byPerson.map(({ person, cards: list }) => (
            <li key={person.id} className={styles.ruleCol}>
              <p className={styles.ruleWho}>{person.roleLabel || "역할 없음"} <span>· {person.name}{person.id === view.me.participantId ? " (나)" : ""}</span></p>
              <ul className={styles.cardList}>
                {list.map((card) => {
                  const label = cardLabel(view, card.id);
                  return (
                    <li key={card.id} className={styles.cardItem}>
                      <span className={styles.cardMeta}>
                        <Badge tone="neutral">{CARD_KIND_LABEL[card.kind]}</Badge>
                        {label ? <span>{label}</span> : null}
                        <OriginTag origin={card.origin} confirmedBy={card.participantId === view.me.participantId ? null : cardConfirmedBy(view, card)} />
                      </span>
                      <p>{card.text}</p>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OrganizerTools({ view, token, send, navigate, agenda }: Omit<AgendaBoardProps, "index">) {
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const gen = useAction();
  const cmp = useAction();
  const genRun = latestRun(view.runs, "cases", agenda.id);
  const cmpRun = latestRun(view.runs, "compare", agenda.id);
  const busy = (r: typeof genRun) => !!r && (r.status === "queued" || r.status === "running");
  const revealed = casesOfAgenda(view, agenda.id).filter((c) => c.status === "revealed").length;
  const noteId = `${agenda.id}-gen-note`;
  const cmpNoteId = `${agenda.id}-cmp-note`;

  const generate = () => gen.run(() => send({ type: "generate-cases", agendaId: agenda.id }));
  const compare = () => cmp.run(() => send({ type: "run-comparison", agendaId: agenda.id }));

  return (
    <div className={styles.tools} role="group" aria-label={`안건 ${agenda.question} 여는 사람 도구`}>
      <div className={styles.toolsHead}>
        <p className={styles.toolsTitle}>여는 사람 도구</p>
      </div>
      <div className={styles.toolRow}>
        <Button variant="primary" size="sm" icon={<Sparkles size={14} aria-hidden="true" />} onClick={generate} loading={gen.pending || busy(genRun)}
          loadingLabel="사례 만드는 중" aria-describedby={noteId}>AI로 사례 만들기</Button>
        <span id={noteId} className={styles.toolNote}>이 안건의 공유된 입장 카드만 씁니다.</span>
      </div>
      {gen.error ? <Alert tone="error" onDismiss={gen.clearError}>{gen.error}</Alert> : null}
      <RunStatus run={genRun} onRetry={generate} retrying={gen.pending} />

      <div className={styles.toolRow}>
        <Button size="sm" icon={<Plus size={14} aria-hidden="true" />} aria-expanded={adding} onClick={() => { setNotice(null); setAdding((v) => !v); }}>사례 직접 추가</Button>
      </div>
      {adding ? (
        <CaseEditor send={send} agendaId={agenda.id} onCancel={() => setAdding(false)}
          onDone={(caseId) => { setAdding(false); setNotice("초안을 추가했습니다. 열기 전까지 참석자에게 보이지 않습니다."); if (caseId) requestAnimationFrame(() => document.getElementById(caseId)?.focus()); }} />
      ) : null}
      <LiveRegion>{notice ? <Alert tone="success" announce={false} onDismiss={() => setNotice(null)}>{notice}</Alert> : null}</LiveRegion>

      <div className={styles.toolRow}>
        <Button size="sm" icon={<Search size={14} aria-hidden="true" />} onClick={compare} loading={cmp.pending || busy(cmpRun)} loadingLabel="찾는 중"
          disabled={revealed === 0} aria-describedby={cmpNoteId}>AI로 갈린 지점 찾기</Button>
        <span id={cmpNoteId} className={styles.toolNote}>
          {revealed === 0 ? "공개된 사례가 있어야 찾을 수 있습니다." : `공개된 사례 ${revealed}개의 답과 입장 카드를 비교합니다.`}
        </span>
      </div>
      {cmp.error ? <Alert tone="error" onDismiss={cmp.clearError}>{cmp.error}</Alert> : null}
      <RunStatus run={cmpRun} onRetry={compare} retrying={cmp.pending} />
      {cmpRun?.status === "succeeded" ? <TriageLink token={token} navigate={navigate} /> : null}
    </div>
  );
}

export function TriageLink({ token, navigate }: { token: string; navigate: TabProps["navigate"] }) {
  return (
    <p className={styles.toolRow}>
      <a href={meetingPath(token, "triage")} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("triage"); }}>
        분류함으로 가기
      </a>
    </p>
  );
}
