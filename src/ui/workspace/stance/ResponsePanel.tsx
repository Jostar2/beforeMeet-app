"use client";
// 내 입장 탭의 답변 입력. 화면설계.md "내 입장 탭" — 안건별 카드 1장(현재 생각 + 결정 필요한 것) → 제출.
// 원칙: 붙여넣기·AI 압축은 기본 흐름이 아니다. 답변만으로 끝나야 참여율이 오른다(검증계획.md).
import { useState } from "react";
import type { AgendaItem } from "@/domain/types";
import type { MyPasteView, MyResponseView } from "@/domain/view-types";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { Dialog } from "../../kit/Dialog";
import { EmptyState } from "../../kit/EmptyState";
import { Label } from "../../kit/Label";
import { Meta } from "../../kit/Meta";
import { TextArea } from "../../kit/Field";
import { useAction } from "../cases/hooks";
import type { TabProps } from "../types";
import styles from "./Stance.module.css";

const THOUGHT_MAX = 1000;
const BLOCKER_MAX = 200;

export function ResponsePanel({ view, send }: Pick<TabProps, "view" | "send">) {
  const { pending, error, clearError, run } = useAction();
  const byAgenda = new Map<string, MyResponseView>(view.myResponses.map((r) => [r.agendaId, r]));
  const [openAgenda, setOpenAgenda] = useState<string | null>(() => view.agenda.find((a) => byAgenda.get(a.id)?.state !== "submitted")?.id ?? null);

  return (
    <section id="stance-responses" className={styles.section} aria-labelledby="stance-responses-title">
      <h2 id="stance-responses-title" className="sr-only">안건별 답변</h2>

      {error && <Alert tone="error" onDismiss={clearError}>{error}</Alert>}

      {view.agenda.length === 0 && <EmptyState message="아직 안건이 없습니다. 회의를 연 사람이 안건을 추가하면 여기에 나타납니다." />}

      <div className={styles.responseList}>
        {view.agenda.map((agenda, i) => (
          <ResponseCard
            key={agenda.id}
            index={i + 1}
            agenda={agenda}
            response={byAgenda.get(agenda.id) ?? null}
            pastes={view.myPastes.filter((p) => p.agendaId === agenda.id)}
            pasteLocked={view.me.submitted}
            expanded={openAgenda === agenda.id}
            onToggle={() => setOpenAgenda(openAgenda === agenda.id ? null : agenda.id)}
            pending={pending}
            onSave={(thought, blocker, expectedRevision) =>
              run(() => send({ type: "save-response", agendaId: agenda.id, thought, blocker, expectedRevision }))
            }
            onSubmit={async (expectedRevision, expectedSummaryRevision) => {
              const ok = await run(() => send({ type: "submit-response", agendaId: agenda.id, expectedRevision, expectedSummaryRevision }));
              if (ok) setOpenAgenda(view.agenda.find((a) => a.id !== agenda.id && byAgenda.get(a.id)?.state !== "submitted")?.id ?? null);
              return ok;
            }}
            onAddPaste={(label, content) => run(() => send({ type: "add-paste", agendaId: agenda.id, label, content }))}
            onDeletePaste={(pasteId) => run(() => send({ type: "delete-paste", pasteId }))}
            onCompress={() => run(() => send({ type: "run-compress", agendaId: agenda.id }))}
            onUpdateSummary={(responseId, text, expectedRevision) =>
              run(() => send({ type: "update-summary", responseId, text, expectedRevision }))
            }
          />
        ))}
      </div>
    </section>
  );
}

function ResponseCard({ index, agenda, response, pastes, pasteLocked, expanded, onToggle, pending, onSave, onSubmit, onAddPaste, onDeletePaste, onCompress, onUpdateSummary }: {
  index: number;
  agenda: AgendaItem;
  response: MyResponseView | null;
  pastes: MyPasteView[];
  /** 입장을 제출했으면 원문을 새로 두지 않으므로(서버도 거부) 붙여넣기를 보이지 않는다. */
  pasteLocked: boolean;
  expanded: boolean;
  onToggle: () => void;
  pending: boolean;
  onSave: (thought: string, blocker: string | null, expectedRevision: number | null) => Promise<boolean>;
  onSubmit: (expectedRevision: number, expectedSummaryRevision: number | null) => Promise<boolean>;
  onAddPaste: (label: string, content: string) => Promise<boolean>;
  onDeletePaste: (pasteId: string) => Promise<boolean>;
  onCompress: () => Promise<boolean>;
  onUpdateSummary: (responseId: string, text: string, expectedRevision: number) => Promise<boolean>;
}) {
  // 서버 값이 바뀌면(다른 탭·새로 고침) 입력칸도 따라가야 하지만, 입력 중 덮어쓰면 안 된다.
  // 그래서 저장한 revision을 기억해 두고, 서버 revision이 그보다 앞서면 서버 값을 새 기준으로 삼는다.
  const [draft, setDraft] = useState<{ thought: string; blocker: string } | null>(null);
  const [baseRevision, setBaseRevision] = useState<number | null>(response?.revision ?? null);
  const [preview, setPreview] = useState<{ thought: string; blocker: string; revision: number | null; save: boolean; summary: MyResponseView["summary"] } | null>(null);

  const serverRevision = response?.revision ?? null;
  if (serverRevision !== baseRevision && draft === null) setBaseRevision(serverRevision);

  const submitted = response?.state === "submitted";
  const thought = draft?.thought ?? response?.thought ?? "";
  const blocker = draft?.blocker ?? response?.blocker ?? "";
  const dirty = draft !== null && (draft.thought !== (response?.thought ?? "") || draft.blocker !== (response?.blocker ?? ""));

  const set = (next: { thought: string; blocker: string }) => setDraft(next);
  // "결정 필요한 것" 접힘(제어): 저장된 값이 나중에 들어와도(다른 기기에서 저장 등) 펼친다. 렌더 중 상태 조정(#50 검토 낮음 7).
  const savedBlocker = Boolean(response?.blocker);
  const [blockerOpen, setBlockerOpen] = useState(Boolean(blocker));
  const [seenSavedBlocker, setSeenSavedBlocker] = useState(savedBlocker);
  if (savedBlocker !== seenSavedBlocker) {
    setSeenSavedBlocker(savedBlocker);
    if (savedBlocker) setBlockerOpen(true);
  }

  return (
    <article className={styles.responseCard} id={agenda.id} tabIndex={-1} aria-label={`안건 ${index}: ${agenda.question}`}>
      <div className={styles.responseHead}>
        <div>
          <h3 className={styles.subTitle}><button className={styles.responseToggle} type="button" aria-expanded={expanded} aria-controls={`response-body-${agenda.id}`} onClick={onToggle}>
            <span className={styles.stepNum}>{index}.</span> {agenda.question}
          </button></h3>
          <Meta items={[
            agenda.ownerId ? null : "결정권자 없음",
            submitted ? null : response ? "임시 저장됨" : null,
          ]} />
        </div>
        {submitted && <Label tone="success">제출함</Label>}
      </div>

      <div id={`response-body-${agenda.id}`} className={styles.responseBody} hidden={!expanded}>
      {agenda.context ? <p className={styles.agendaContext}>{agenda.context}</p> : null}
      {submitted ? <div className={styles.submittedAnswer}><p>{thought}</p>{blocker ? <p><strong>결정 필요한 것</strong>{blocker}</p> : null}</div> : <>
      <TextArea
        label="현재 생각"
        hint={`${thought.length} / ${THOUGHT_MAX}자`} /* 쓰는 법은 예시 글(placeholder)이 말한다(E4 6차: 회색 설명 줄 덜기) */
        value={thought}
        placeholder="예: 이번 배포에서는 결제 흐름을 먼저 안정화해야 합니다."
        maxLength={THOUGHT_MAX}
        rows={3}
        readOnly={submitted}
        disabled={pending}
        onChange={(e) => set({ thought: e.target.value, blocker })}
      />

      {/* 선택 칸이라 접힘 한 줄로(E4 6차 덜어내기: 첫 화면에 보이는 입력은 "현재 생각" 하나). 적은 값이 있으면 펼쳐 둔다. */}
      <Collapsible title="결정 필요한 것" summary={blocker.trim() ? "적음" : "선택"} open={blockerOpen} onOpenChange={setBlockerOpen} level={4}>
      <TextArea
        label="결정 필요한 것"
        optional
        hint={`${blocker.length} / ${BLOCKER_MAX}자`}
        value={blocker}
        placeholder="예: 다국어 지원을 이번 범위에 포함할지 정해야 합니다."
        maxLength={BLOCKER_MAX}
        rows={2}
        readOnly={submitted}
        disabled={pending}
        onChange={(e) => set({ thought, blocker: e.target.value })}
      />
      </Collapsible>
      </>}

      {response?.summary && (
        <SummaryEditor
          responseId={response.responseId}
          summary={response.summary}
          pending={pending}
          readOnly={submitted}
          onUpdate={(text, expectedRevision) =>
            onUpdateSummary(response.responseId, text, expectedRevision)
          }
        />
      )}

      {!submitted && !pasteLocked && (
        <PasteSection
          pastes={pastes}
          pending={pending}
          canCompress={Boolean(response) && pastes.some((p) => !p.purged)}
          onAddPaste={onAddPaste}
          onDeletePaste={onDeletePaste}
          onCompress={onCompress}
        />
      )}

      {!submitted && (
        <div className={styles.responseActions}>
          <Button
            loading={pending}
            disabled={!dirty || !thought.trim()}
            onClick={async () => {
              const ok = await onSave(thought, blocker.trim() === "" ? null : blocker, baseRevision);
              if (ok) {
                setDraft(null);
                setBaseRevision((r) => (r ?? 0) + 1);
              }
            }}
          >
            임시 저장
          </Button>{" "}
          <Button
            variant="primary"
            loading={pending}
            disabled={!thought.trim()}
            onClick={() => setPreview({ thought, blocker, revision: baseRevision, save: dirty || !response, summary: response?.summary ?? null })}
          >
            이 답변 제출
          </Button>
        </div>
      )}
      </div>
      <Dialog open={preview !== null} title="이 답변을 공유할까요?" confirmLabel="확인하고 제출" loading={pending}
        // 공유되는 것은 아래에 보이는 것만이라 설명 문장은 "아래 내용"으로 말한다(압축문이 없을 때 없는 이름을 꺼내지 않는다. E4 4차, 일반 회의 비평 S7).
        description="같은 회의 참석자에게 아래 내용이 공유됩니다. 제출한 답변은 수정할 수 없으며, 이 안건에 붙여넣은 자료의 원문은 삭제됩니다."
        onCancel={() => setPreview(null)}
        onConfirm={async () => {
          if (!preview) return;
          let revision = preview.revision;
          if (preview.save) {
            const ok = await onSave(preview.thought, preview.blocker.trim() === "" ? null : preview.blocker, revision);
            if (!ok) { setPreview(null); return; }
            revision = (revision ?? 0) + 1;
            setDraft(null);
            setBaseRevision(revision);
          }
          if (revision !== null) await onSubmit(revision, preview.summary?.revision ?? null);
          setPreview(null);
        }}>
        <div className={styles.submittedAnswer}>
          <p><strong>{agenda.question}</strong>{preview?.thought}</p>
          {preview?.blocker.trim() ? <p><strong>결정 필요한 것</strong>{preview.blocker}</p> : null}
          {preview?.summary ? <p><strong>공유할 압축문</strong>{preview.summary.text}</p> : null}
        </div>
      </Dialog>
    </article>
  );
}

/**
 * 붙여넣은 자료. 기본 흐름이 아니라 접어 둔다(검증계획.md: 붙여넣기를 유도하면 소요시간이 늘고 재사용률이 떨어진다).
 * 원문은 화면에 다시 보여 주지 않는다. 목록에는 이름과 길이만 있다.
 */
function PasteSection({ pastes, pending, canCompress, onAddPaste, onDeletePaste, onCompress }: {
  pastes: MyPasteView[];
  pending: boolean;
  canCompress: boolean;
  onAddPaste: (label: string, content: string) => Promise<boolean>;
  onDeletePaste: (pasteId: string) => Promise<boolean>;
  onCompress: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [content, setContent] = useState("");

  const alive = pastes.filter((p) => !p.purged);
  const summary = alive.length > 0 ? `자료 ${alive.length}개 · AI 압축` : "자료 붙여넣기 (선택)";

  return (
    <div>
      <Collapsible title="관련 자료" summary={summary} open={open} onOpenChange={setOpen} level={4}>
        <p className={styles.help}>
          AI 대화나 메모를 붙여넣으면 2줄로 줄여 드립니다. <strong>원문은 제출할 때 지워지고 아무에게도 공유되지 않습니다.</strong>
        </p>

        {pastes.length > 0 && (
          <ul className={styles.plainList}>
            {pastes.map((p) => (
              <li key={p.pasteId}>
                {p.label} · {p.charCount.toLocaleString("ko-KR")}자
                {p.purged ? (
                  <span className={styles.quietState}> · 제출로 파기됨</span>
                ) : (
                  <Button size="sm" variant="ghost" loading={pending} onClick={() => void onDeletePaste(p.pasteId)}>
                    지우기
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        <TextArea
          label="이름"
          hint="나중에 알아보기 위한 이름입니다. 예: Claude 대화 11/06"
          value={label}
          disabled={pending}
          maxLength={80}
          rows={1}
          onChange={(e) => setLabel(e.target.value)}
        />
        <TextArea
          label="내용"
          hint={`${content.length.toLocaleString("ko-KR")} / 20,000자`}
          value={content}
          disabled={pending}
          rows={5}
          onChange={(e) => setContent(e.target.value.slice(0, 20000))}
        />
        <div>
          <Button
            loading={pending}
            disabled={label.trim() === "" || content.trim() === ""}
            onClick={async () => {
              const ok = await onAddPaste(label.trim(), content);
              if (ok) {
                setLabel("");
                setContent("");
              }
            }}
          >
            붙여넣기 추가
          </Button>{" "}
          <Button
            loading={pending}
            disabled={!canCompress}
            onClick={() => void onCompress()}
            title={canCompress ? undefined : "답변을 먼저 저장하고 자료를 붙여넣어야 압축할 수 있습니다."}
          >
            AI로 2줄 압축
          </Button>
        </div>
      </Collapsible>
    </div>
  );
}

/**
 * 공유될 압축문. 본인이 고칠 수 있다. 고치면 서버가 origin을 "manual"로 바꾼다.
 * 제출 뒤에는 고칠 수 없고 읽기만 한다.
 */
function SummaryEditor({ responseId, summary, pending, readOnly, onUpdate }: {
  responseId: string;
  summary: NonNullable<MyResponseView["summary"]>;
  pending: boolean;
  readOnly: boolean;
  onUpdate: (text: string, expectedRevision: number) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(summary.text);
  const [seenRevision, setSeenRevision] = useState(summary.revision);

  // 서버 쪽 요약이 바뀌면(다시 압축 등) 입력 중이던 값을 버리고 새 값을 보여 준다.
  if (summary.revision !== seenRevision) {
    setSeenRevision(summary.revision);
    setText(summary.text);
    setEditing(false);
  }

  const label =
    summary.origin === "manual" ? "직접 작성"
      : summary.origin === "ai-edited" ? "AI 제안 → 본인 수정"
        : "AI 제안";

  return (
    <div id={`summary-${responseId}`}>
      <h4 className={styles.subTitle}>공유될 압축문</h4>
      {editing ? (
        <div className={styles.stepBody}>
          <TextArea
            label="압축문"
            hint={`공유되는 문장입니다. ${text.length} / 300자`}
            value={text}
            disabled={pending}
            maxLength={300}
            rows={3}
            onChange={(e) => setText(e.target.value)}
          />
          <div>
            <Button
              variant="primary"
              size="sm"
              loading={pending}
              disabled={text.trim() === "" || text.trim() === summary.text}
              onClick={async () => {
                const ok = await onUpdate(text.trim(), summary.revision);
                if (ok) setEditing(false);
              }}
            >
              저장
            </Button>{" "}
            <Button size="sm" loading={pending} onClick={() => { setText(summary.text); setEditing(false); }}>
              취소
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <p>{summary.text}</p>
          <Meta items={[label]} />
          {readOnly ? null : (
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              고치기
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
