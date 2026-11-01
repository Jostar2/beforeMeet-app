"use client";
// 브리프 탭. 담당: B3. 명세: docs/spec/screens.md "브리프" (Linear project update, CodeRabbit plan viewer, Amazon 6-pager)
// 내용은 서버가 조립한 BriefContent 그대로다. 화면은 순서만 바꿀 수 있다("나와 관련된 것 먼저").
import { Send } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import type { BriefContent, BriefItem, BriefSection, MeetingView } from "@/domain/view-types";
import type { DivergenceCategory } from "@/domain/types";
import { errorMessage, isApiError } from "../api";
import { formatDateTime } from "../format";
import { Alert, LiveRegion } from "../kit/Alert";
import { Badge } from "../kit/Badge";
import { Button } from "../kit/Button";
import { Card } from "../kit/Card";
import { EmptyState } from "../kit/EmptyState";
import { Checkbox, TextArea } from "../kit/Field";
import { BRIEF_SECTION_LABEL, CATEGORY_LABEL } from "../labels";
import { BriefItemView, isRelevant } from "./brief/BriefItemView";
import { PrecedentLinker } from "./brief/PrecedentLinker";
import { peopleOf, useFocusTarget, type People } from "./brief/shared";
import type { TabProps } from "./types";
import styles from "./brief/brief.module.css";

const CATEGORY_ORDER: DivergenceCategory[] = ["term", "constraint", "priority", "goal", "owner"];
const COLUMN_EMPTY: Record<"aligned" | "inform" | "decide", string> = {
  aligned: "공개된 사례 중 모두 같은 답을 낸 것이 아직 없습니다.",
  inform: "정보 공유로 풀 갈린 지점이 아직 없습니다.",
  decide: "회의에서 정할 갈린 지점이 아직 없습니다.",
};

export function BriefTab({ view, token, send, navigate, focusId }: TabProps) {
  const isOrganizer = view.me.isOrganizer;
  const { published, draft } = view.brief;
  const [mode, setMode] = useState<"draft" | "published">(isOrganizer && draft ? "draft" : "published");
  const [mineFirst, setMineFirst] = useState(false);
  useFocusTarget(focusId);

  if (!view.me.submitted) {
    return (
      <Alert tone="info" announce={false} title="입장을 제출하면 브리프를 볼 수 있습니다" action={<Button size="sm" onClick={() => navigate("stance")}>내 입장으로</Button>}>
        브리프는 다른 사람의 입장에서 나온 내용입니다. 먼저 내 입장을 제출해야 앵커링 없이 비교할 수 있습니다.
      </Alert>
    );
  }

  const showing: "draft" | "published" | null = mode === "draft" && draft ? "draft" : published ? "published" : draft ? "draft" : null;
  const content: BriefContent | null = showing === "draft" ? draft : showing === "published" ? published!.content : null;
  const people = peopleOf(view);

  return (
    <div className={styles.tab}>
      <BriefHeader view={view} showing={showing} onMode={setMode} people={people} />
      {content ? <Metrics content={content} view={view} showing={showing!} /> : null}
      {isOrganizer && draft ? <PublishPanel view={view} send={send} navigate={navigate} onPublished={() => setMode("draft")} /> : null}

      {!content ? (
        <EmptyState message="아직 게시된 브리프가 없습니다. 여는 사람이 갈린 지점을 분류하고 게시하면 여기에 나옵니다." />
      ) : (
        <>
          <Checkbox
            label="나와 관련된 것 먼저"
            hint="내가 관련 참석자이거나 결정권자인 항목을 각 섹션 위로 올립니다. 내용은 같습니다."
            checked={mineFirst}
            onChange={(e) => setMineFirst(e.target.checked)}
          />
          <BriefBody content={content} view={view} token={token} send={send} navigate={navigate} people={people} mineFirst={mineFirst} />
        </>
      )}
    </div>
  );
}

function BriefHeader({ view, showing, onMode, people }: { view: MeetingView; showing: "draft" | "published" | null; onMode: (m: "draft" | "published") => void; people: People }) {
  const { published, draft, draftDiffersFromPublished } = view.brief;
  const canToggle = view.me.isOrganizer && !!draft && !!published;
  return (
    <div className={styles.header}>
      <div className={styles.headerMain}>
        <h2 className={styles.title}>사전 브리프</h2>
        <p className={styles.status}>
          {published ? (
            <>
              <Badge tone="success">{`게시본 v${published.version}`}</Badge>
              <span>{formatDateTime(published.publishedAt)} · {people.name(published.publishedBy)} 게시</span>
            </>
          ) : (
            <Badge>아직 게시 전</Badge>
          )}
          {showing === "draft" ? <Badge tone="info" outline>초안을 보는 중</Badge> : null}
        </p>
      </div>
      {canToggle ? (
        <div role="group" aria-label="볼 브리프" className={styles.segment}>
          <button type="button" aria-pressed={showing === "draft"} onClick={() => onMode("draft")}>초안</button>
          <button type="button" aria-pressed={showing === "published"} onClick={() => onMode("published")}>{`게시본 v${published!.version}`}</button>
        </div>
      ) : null}
      {view.me.isOrganizer && published && draftDiffersFromPublished ? (
        <Alert tone="warn" announce={false} title="게시 후 바뀐 것이 있습니다">
          초안이 게시본 v{published.version}과 다릅니다. 참석자는 게시본을 봅니다. 확인한 뒤 다시 게시하세요.
        </Alert>
      ) : null}
      {showing === "published" && published?.organizerNote ? (
        <div className={styles.note}>
          <p className={styles.noteLabel}>여는 사람 메모</p>
          <p className={styles.body}>{published.organizerNote}</p>
        </div>
      ) : null}
    </div>
  );
}

function Metrics({ content, view, showing }: { content: BriefContent; view: MeetingView; showing: "draft" | "published" }) {
  const m = content.metrics;
  const cats = CATEGORY_ORDER.filter((c) => m.divergencesByCategory[c] > 0);
  return (
    <div className={styles.metricsWrap}>
      <dl className={styles.metrics} aria-label={showing === "published" ? "준비도 지표(게시 시점)" : "준비도 지표"}>
        <div><dt>입장 제출</dt><dd className="num">{m.submitted}/{m.participants}</dd></div>
        <div>
          <dt>갈린 지점</dt>
          <dd>{cats.length === 0 ? "없음" : cats.map((c) => `${CATEGORY_LABEL[c]} ${m.divergencesByCategory[c]}`).join(" · ")}</dd>
        </div>
        <div><dt>결정권자 없음</dt><dd className="num">{m.agendasWithoutOwner === 0 ? "없음" : `안건 ${m.agendasWithoutOwner}`}</dd></div>
        <div><dt>열린 이의</dt><dd className="num">{m.openConcerns}</dd></div>
        {view.me.isOrganizer ? <div><dt>분류함 남은 후보</dt><dd className="num">{m.pendingCandidates}</dd></div> : null}
      </dl>
      {showing === "published" ? <p className={styles.muted}>게시 시점의 값입니다.</p> : null}
    </div>
  );
}

function PublishPanel({ view, send, navigate, onPublished }: { view: MeetingView; send: TabProps["send"]; navigate: TabProps["navigate"]; onPublished: () => void }) {
  const { draft, published, draftDiffersFromPublished } = view.brief;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error" | "warn"; title?: string; text: string } | null>(null);
  if (!draft) return null;
  const pending = draft.metrics.pendingCandidates;
  const same = !!published && !draftDiffersFromPublished;

  async function publish() {
    if (!draft) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await send<{ version?: number }>({ type: "publish-brief", organizerNote: note.trim() || null, expectedInputHash: draft.inputHash });
      setNote("");
      onPublished();
      setMessage({ tone: "success", text: `브리프 v${result?.version ?? ""}를 게시했습니다. 참석자에게 이 판이 보입니다.` });
    } catch (e) {
      if (isApiError(e) && e.code === "conflict") {
        setMessage({ tone: "warn", title: "게시하지 않았습니다", text: `${e.message} 최신 초안을 불러왔습니다. 내용을 확인한 뒤 다시 게시하세요.` });
      } else {
        setMessage({ tone: "error", title: "게시하지 못했습니다", text: errorMessage(e) });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card padding="sm" className={styles.publish}>
      <h3 className={styles.publishTitle}>게시 · 여는 사람</h3>
      {pending > 0 ? (
        <Alert tone="warn" announce={false} action={<Button size="sm" onClick={() => navigate("triage")}>분류함으로</Button>}>
          분류함에 후보 {pending}개가 남아 있습니다. 분류하지 않은 후보는 브리프에 들어가지 않습니다. 그래도 게시할 수 있습니다.
        </Alert>
      ) : null}
      <form className={styles.publishForm} onSubmit={(e) => { e.preventDefault(); void publish(); }}>
        <TextArea label="메모" optional hint="게시본 맨 위에 참석자 모두에게 보입니다." rows={2} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
        <div className={styles.publishRow}>
          <Button type="submit" variant="primary" icon={<Send size={14} aria-hidden="true" />} loading={busy} loadingLabel="게시 중">
            {published ? `v${published.version + 1}로 게시` : "게시"}
          </Button>
          <span className={styles.muted}>
            {same ? "초안이 게시본과 같습니다. 메모만 바꾸려면 다시 게시하세요." : "지금 초안을 그대로 고정합니다. 게시한 판은 고칠 수 없습니다."}
          </span>
        </div>
      </form>
      <LiveRegion>
        {message ? <Alert tone={message.tone} title={message.title} announce={false} onDismiss={() => setMessage(null)}>{message.text}</Alert> : null}
      </LiveRegion>
    </Card>
  );
}

function ordered(items: BriefItem[], meId: string, mineFirst: boolean): BriefItem[] {
  if (!mineFirst) return items;
  // 안정 정렬: 관련 항목을 위로, 나머지 순서는 그대로
  return [...items.filter((i) => isRelevant(i, meId)), ...items.filter((i) => !isRelevant(i, meId))];
}

function BriefBody({ content, view, token, send, navigate, people, mineFirst }: {
  content: BriefContent; view: MeetingView; token: string; send: TabProps["send"]; navigate: TabProps["navigate"]; people: People; mineFirst: boolean;
}) {
  const meId = view.me.participantId;
  const s = content.sections;
  const render = (items: BriefItem[]) => ordered(items, meId, mineFirst).map((item) => (
    <BriefItemView key={item.key} item={item} view={view} people={people} send={send} navigate={navigate} markRelevant={mineFirst && isRelevant(item, meId)} />
  ));
  const fixed = [...s.goal, ...s.owner];

  return (
    <>
      {fixed.length > 0 ? (
        <div className={styles.fixed}>
          {(["goal", "owner"] as const).map((sec) => s[sec].length > 0 ? (
            <Card key={sec} tone="alert" as="section" aria-labelledby={`brief-${sec}-title`} className={styles.fixedBlock}>
              <h2 id={`brief-${sec}-title`} className={styles.sectionTitle}>{BRIEF_SECTION_LABEL[sec]}</h2>
              <div className={styles.items}>{render(s[sec])}</div>
            </Card>
          ) : null)}
        </div>
      ) : null}

      <div className={styles.columns}>
        {(["aligned", "inform", "decide"] as const).map((sec) => (
          <SectionColumn key={sec} section={sec} count={s[sec].length}>
            {s[sec].length > 0 ? render(s[sec]) : <p className={styles.muted}>{COLUMN_EMPTY[sec]}</p>}
          </SectionColumn>
        ))}
      </div>

      <div className={styles.lower}>
        <SectionColumn section="pending" count={s.pending.length}>
          {s.pending.length > 0 ? render(s.pending) : <p className={styles.muted}>남은 것이 없습니다.</p>}
        </SectionColumn>
        <SectionColumn section="precedents" count={s.precedents.length}>
          {s.precedents.length > 0 ? render(s.precedents) : <p className={styles.muted}>연결된 판례가 없습니다.</p>}
          {view.me.isOrganizer ? <PrecedentLinker view={view} token={token} send={send} /> : null}
        </SectionColumn>
      </div>
    </>
  );
}

function SectionColumn({ section, count, children }: { section: BriefSection; count: number; children: ReactNode }) {
  return (
    <section className={styles.column} aria-labelledby={`brief-${section}-title`}>
      <h2 id={`brief-${section}-title`} className={styles.sectionTitle}>
        {BRIEF_SECTION_LABEL[section]} <span className={styles.count}>{count}</span>
      </h2>
      <div className={styles.items}>{children}</div>
    </section>
  );
}
