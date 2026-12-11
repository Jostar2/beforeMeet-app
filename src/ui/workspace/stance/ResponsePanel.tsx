"use client";
// 내 입장 탭의 답변 입력. 화면설계.md "내 입장 탭" — 안건별 카드 1장(현재 생각 + 결정 필요한 것) → 제출.
// 원칙: 붙여넣기·AI 압축은 기본 흐름이 아니다. 답변만으로 끝나야 참여율이 오른다(검증계획.md).
import { FileText } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AgendaItem } from "@/domain/types";
import type { AiRunView, MyPasteView, MyResponseView } from "@/domain/view-types";
import { errorMessage, isAbortError } from "../../api";
import { latestRun } from "../../format";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { Dialog } from "../../kit/Dialog";
import { EmptyState } from "../../kit/EmptyState";
import { Label } from "../../kit/Label";
import { Meta } from "../../kit/Meta";
import { TextArea, TextField } from "../../kit/Field";
import { RunStatus } from "../../kit/RunStatus";
import { clearParticipantDrafts, dismissRun, readDraft, useRunDismissed, writeDraft } from "../../store";
import { SAMPLE_AI_CHAT_STANCE, copySampleText } from "../../samples/sample-kits";
import type { TabProps } from "../types";
import styles from "./Stance.module.css";

const THOUGHT_MAX = 1000;
const BLOCKER_MAX = 200;

interface StoredResponseDraft {
  thought: string;
  blocker: string;
  baseRevision: number | null;
}

function parseResponseDraft(raw: unknown): StoredResponseDraft | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.thought !== "string" || typeof o.blocker !== "string") return null;
  const baseRevision = typeof o.baseRevision === "number" ? o.baseRevision : null;
  return { thought: o.thought, blocker: o.blocker, baseRevision };
}

export function ResponsePanel({ view, send }: Pick<TabProps, "view" | "send">) {
  const byAgenda = new Map<string, MyResponseView>(view.myResponses.map((r) => [r.agendaId, r]));
  const [openAgenda, setOpenAgenda] = useState<string | null>(() => view.agenda.find((a) => byAgenda.get(a.id)?.state !== "submitted")?.id ?? null);
  const participantId = view.me.participantId;

  useEffect(() => {
    if (view.me.submitted) clearParticipantDrafts(participantId, view.agenda.map((a) => a.id));
  }, [view.me.submitted, participantId, view.agenda]);

  return (
    <section id="stance-responses" className={styles.section} aria-labelledby="stance-responses-title">
      <h2 id="stance-responses-title" className="sr-only">안건별 답변</h2>

      {view.agenda.length === 0 && <EmptyState message="아직 안건이 없습니다. 회의를 연 사람이 안건을 추가하면 여기에 나타납니다." />}

      <div className={styles.responseList}>
        {view.agenda.map((agenda, i) => (
          <ResponseCard
            key={agenda.id}
            index={i + 1}
            participantId={participantId}
            agenda={agenda}
            response={byAgenda.get(agenda.id) ?? null}
            pastes={view.myPastes.filter((p) => p.agendaId === agenda.id)}
            compressRun={latestRun(view.runs, "compress", agenda.id) ?? null}
            pasteLocked={view.me.submitted}
            expanded={openAgenda === agenda.id}
            onToggle={() => setOpenAgenda(openAgenda === agenda.id ? null : agenda.id)}
            send={send}
            onSubmitted={() => {
              setOpenAgenda(view.agenda.find((a) => a.id !== agenda.id && byAgenda.get(a.id)?.state !== "submitted")?.id ?? null);
            }}
          />
        ))}
      </div>
    </section>
  );
}

function ResponseCard({ index, participantId, agenda, response, pastes, compressRun, pasteLocked, expanded, onToggle, send, onSubmitted }: {
  index: number;
  participantId: string;
  agenda: AgendaItem;
  response: MyResponseView | null;
  pastes: MyPasteView[];
  compressRun: AiRunView | null;
  /** 입장을 제출했으면 원문을 새로 두지 않으므로(서버도 거부) 붙여넣기를 보이지 않는다. */
  pasteLocked: boolean;
  expanded: boolean;
  onToggle: () => void;
  send: TabProps["send"];
  onSubmitted: () => void;
}) {
  const submitted = response?.state === "submitted";
  const serverThought = response?.thought ?? "";
  const serverBlocker = response?.blocker ?? "";
  const serverRevision = response?.revision ?? null;

  // 서버 값이 바뀌면(다른 탭·새로 고침) 입력칸도 따라가야 하지만, 입력 중 덮어쓰면 안 된다.
  // 다른 탭(개요·브리프 등)을 다녀와도 초안이 남도록 sessionStorage(beforemeet.draft.<participantId>.<agendaId>)에서 복원한다.
  const [initial] = useState(() => {
    if (submitted || pasteLocked) return { draft: null as { thought: string; blocker: string } | null, rev: serverRevision };
    const saved = readDraft(participantId, agenda.id, parseResponseDraft);
    if (!saved || (saved.thought === serverThought && saved.blocker === serverBlocker)) {
      return { draft: null as { thought: string; blocker: string } | null, rev: serverRevision };
    }
    return {
      draft: { thought: saved.thought, blocker: saved.blocker },
      rev: saved.baseRevision ?? serverRevision,
    };
  });

  const [draft, setDraft] = useState<{ thought: string; blocker: string } | null>(initial.draft);
  const [baseRevision, setBaseRevision] = useState<number | null>(initial.rev);
  const [preview, setPreview] = useState<{ thought: string; blocker: string; revision: number | null; save: boolean; summary: MyResponseView["summary"] } | null>(null);
  const [pendingKind, setPendingKind] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runCard = useCallback(async (kind: string, fn: () => Promise<unknown>): Promise<boolean> => {
    setPendingKind(kind);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      if (!isAbortError(e)) setError(errorMessage(e));
      return false;
    } finally {
      setPendingKind((cur) => (cur === kind ? null : cur));
    }
  }, []);

  useEffect(() => {
    if (submitted || pasteLocked) writeDraft(participantId, agenda.id, null);
  }, [submitted, pasteLocked, participantId, agenda.id]);

  // 초안이 없거나, 작성 중이던 값이 새로 도착한 서버 값과 완전히 같아졌으면 새 서버 revision으로 맞춘다.
  const sameAsServer = draft !== null && draft.thought === serverThought && draft.blocker === serverBlocker;
  if (sameAsServer) {
    setDraft(null);
    if (serverRevision !== baseRevision) setBaseRevision(serverRevision);
  } else if (serverRevision !== baseRevision && draft === null) {
    setBaseRevision(serverRevision);
  }

  const thought = submitted ? serverThought : (draft?.thought ?? serverThought);
  const blocker = submitted ? serverBlocker : (draft?.blocker ?? serverBlocker);
  const dirty = !submitted && draft !== null && (draft.thought !== serverThought || draft.blocker !== serverBlocker);
  const revisionConflict = !submitted && dirty && serverRevision !== baseRevision;
  const cardBusy = pendingKind !== null;

  const set = (next: { thought: string; blocker: string }) => {
    if (next.thought === serverThought && next.blocker === serverBlocker) {
      setDraft(null);
      setBaseRevision(serverRevision);
      writeDraft(participantId, agenda.id, null);
    } else {
      setDraft(next);
      writeDraft(participantId, agenda.id, { ...next, baseRevision });
    }
  };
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
      {error ? <Alert tone="error" onDismiss={() => setError(null)}>{error}</Alert> : null}
      {revisionConflict ? (
        <Alert tone="warn">
          다른 곳에서 저장된 답변이 바뀌었습니다. 작성 중인 초안으로 이어서 저장하거나 저장된 최신 내용을 불러오세요.
          <div className={styles.actionsRow}>
            <Button
              size="sm"
              variant="primary"
              disabled={cardBusy}
              onClick={() => {
                setBaseRevision(serverRevision);
                if (draft) writeDraft(participantId, agenda.id, { ...draft, baseRevision: serverRevision });
                setError(null);
              }}
            >
              내 초안으로 이어서 저장
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={cardBusy}
              onClick={() => {
                writeDraft(participantId, agenda.id, null);
                setDraft(null);
                setBaseRevision(serverRevision);
                setError(null);
              }}
            >
              저장된 최신 내용 불러오기
            </Button>
          </div>
        </Alert>
      ) : null}
      {agenda.context ? <p className={styles.agendaContext}>{agenda.context}</p> : null}
      {submitted ? <div className={styles.submittedAnswer}><p>{thought}</p>{blocker ? <p><strong>결정 필요한 것</strong>{blocker}</p> : null}</div> : <>
      <TextArea
        label="현재 생각"
        hint={`${thought.length} / ${THOUGHT_MAX}자`} /* 쓰는 법은 예시 글(placeholder)이 말한다(E4 6차: 회색 설명 줄 덜기) */
        value={thought}
        placeholder="예: 전면 시행 전에 현장 혼선을 줄일 2주 안내 기간이 먼저 필요합니다."
        maxLength={THOUGHT_MAX}
        rows={3}
        readOnly={submitted}
        disabled={cardBusy}
        onChange={(e) => set({ thought: e.target.value, blocker })}
      />

      {/* 선택 칸이라 접힘 한 줄로(E4 6차 덜어내기: 첫 화면에 보이는 입력은 "현재 생각" 하나). 적은 값이 있으면 펼쳐 둔다. */}
      <Collapsible title="결정 필요한 것" summary={blocker.trim() ? "적음" : "선택"} open={blockerOpen} onOpenChange={setBlockerOpen} level={4}>
      <TextArea
        label="결정 필요한 것"
        optional
        hint={`${blocker.length} / ${BLOCKER_MAX}자`}
        value={blocker}
        placeholder="예: 예외 대상이나 적용 시점을 이번 회의에서 정해야 합니다."
        maxLength={BLOCKER_MAX}
        rows={2}
        readOnly={submitted}
        disabled={cardBusy}
        onChange={(e) => set({ thought, blocker: e.target.value })}
      />
      </Collapsible>
      </>}

      {response?.summary && (
        <SummaryEditor
          responseId={response.responseId}
          summary={response.summary}
          saving={pendingKind === "summary"}
          disabled={cardBusy}
          readOnly={submitted}
          onUpdate={(text, expectedRevision) =>
            runCard("summary", () => send({ type: "update-summary", responseId: response.responseId, text, expectedRevision }))
          }
        />
      )}

      {!submitted && !pasteLocked && (
        <PasteSection
          pastes={pastes}
          compressRun={compressRun}
          pendingKind={pendingKind}
          cardBusy={cardBusy}
          canCompress={Boolean(response) && pastes.some((p) => !p.purged)}
          onAddPaste={(label, content) => runCard("add-paste", () => send({ type: "add-paste", agendaId: agenda.id, label, content }))}
          onDeletePaste={(pasteId) => runCard(`delete:${pasteId}`, () => send({ type: "delete-paste", pasteId }))}
          onCompress={() => runCard("compress", () => send({ type: "run-compress", agendaId: agenda.id }))}
        />
      )}

      {!submitted && (
        <div className={styles.responseActions}>
          <Button
            loading={pendingKind === "save"}
            disabled={cardBusy || revisionConflict || !dirty || !thought.trim()}
            onClick={async () => {
              const ok = await runCard("save", () =>
                send({ type: "save-response", agendaId: agenda.id, thought, blocker: blocker.trim() === "" ? null : blocker, expectedRevision: baseRevision }),
              );
              if (ok) {
                writeDraft(participantId, agenda.id, null);
                setDraft(null);
                setBaseRevision((r) => (r ?? 0) + 1);
              }
            }}
          >
            임시 저장
          </Button>
          <Button
            variant="primary"
            loading={pendingKind === "submit"}
            disabled={cardBusy || revisionConflict || !thought.trim()}
            onClick={() => setPreview({ thought, blocker, revision: baseRevision, save: dirty || !response, summary: response?.summary ?? null })}
          >
            이 답변 제출
          </Button>
        </div>
      )}
      </div>
      <Dialog open={preview !== null} title="이 답변을 공유할까요?" confirmLabel="확인하고 제출" loading={pendingKind === "save" || pendingKind === "submit"}
        // 공유되는 것은 아래에 보이는 것만이라 설명 문장은 "아래 내용"으로 말한다(압축문이 없을 때 없는 이름을 꺼내지 않는다. E4 4차, 일반 회의 비평 S7).
        description="같은 회의 참석자에게 아래 내용이 공유됩니다. 제출한 답변은 수정할 수 없으며, 이 안건에 붙여넣은 자료의 원문은 삭제됩니다."
        onCancel={() => setPreview(null)}
        onConfirm={async () => {
          if (!preview) return;
          let revision = preview.revision;
          if (preview.save) {
            const ok = await runCard("save", () =>
              send({ type: "save-response", agendaId: agenda.id, thought: preview.thought, blocker: preview.blocker.trim() === "" ? null : preview.blocker, expectedRevision: revision }),
            );
            if (!ok) { setPreview(null); return; }
            revision = (revision ?? 0) + 1;
            writeDraft(participantId, agenda.id, null);
            setDraft(null);
            setBaseRevision(revision);
          }
          if (revision !== null) {
            const ok = await runCard("submit", () =>
              send({ type: "submit-response", agendaId: agenda.id, expectedRevision: revision, expectedSummaryRevision: preview.summary?.revision ?? null }),
            );
            if (ok) {
              writeDraft(participantId, agenda.id, null);
              setDraft(null);
              onSubmitted();
            }
          }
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
function PasteSection({ pastes, compressRun, pendingKind, cardBusy, canCompress, onAddPaste, onDeletePaste, onCompress }: {
  pastes: MyPasteView[];
  compressRun: AiRunView | null;
  pendingKind: string | null;
  cardBusy: boolean;
  canCompress: boolean;
  onAddPaste: (label: string, content: string) => Promise<boolean>;
  onDeletePaste: (pasteId: string) => Promise<boolean>;
  onCompress: () => Promise<boolean>;
}) {
  const compressBusy = !!compressRun && (compressRun.status === "queued" || compressRun.status === "running");
  const compressDismissed = useRunDismissed(compressRun?.id);
  const showCompressRun = !!compressRun && (compressBusy || compressRun.status === "succeeded" || (compressRun.status === "failed" && !compressDismissed));
  const [open, setOpen] = useState(() => compressBusy || (compressRun?.status === "failed" && !compressDismissed));
  const [seenRunId, setSeenRunId] = useState(compressRun?.id ?? null);
  if ((compressRun?.id ?? null) !== seenRunId) {
    setSeenRunId(compressRun?.id ?? null);
    if (compressBusy || compressRun?.status === "failed") setOpen(true);
  }
  const [label, setLabel] = useState("");
  const [content, setContent] = useState("");
  const [sampleCopied, setSampleCopied] = useState<boolean | null>(null);

  // 처음 써 보는 사람을 위한 샘플(합성 예시). 접힌 안에만 두어 첫 화면을 늘리지 않는다.
  function fillSample() {
    setLabel("샘플 AI 대화(예시)");
    setContent(SAMPLE_AI_CHAT_STANCE.slice(0, 20000));
    setSampleCopied(null);
  }
  async function copySample() {
    setSampleCopied(await copySampleText(SAMPLE_AI_CHAT_STANCE));
  }

  const alive = pastes.filter((p) => !p.purged);
  const summary = compressBusy ? "AI 2줄 압축 중" : alive.length > 0 ? `자료 ${alive.length}개 · AI 압축` : "자료 붙여넣기 (선택)";

  return (
    <div>
      <Collapsible title="관련 자료" summary={summary} open={open} onOpenChange={setOpen} level={4}>
        <p className={styles.help}>
          AI 대화나 메모를 붙여넣으면 2줄로 줄여 드립니다. <strong>원문은 제출할 때 지워지고 아무에게도 공유되지 않습니다.</strong>
        </p>

        {pastes.length > 0 && (
          <ul className={styles.pasteTray} aria-label="붙여넣은 자료">
            {pastes.map((p) => (
              <li key={p.pasteId} className={styles.pasteRow}>
                <div className={styles.pasteInfo}>
                  <FileText size={14} className={styles.pasteIcon} aria-hidden="true" />
                  <span className={styles.pasteLabel}>{p.label}</span>
                  <span className={styles.quietState}>{p.charCount.toLocaleString("ko-KR")}자{p.purged ? " · 제출로 파기됨" : ""}</span>
                </div>
                {p.purged ? null : (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={pendingKind === `delete:${p.pasteId}`}
                    disabled={cardBusy}
                    onClick={() => void onDeletePaste(p.pasteId)}
                  >
                    지우기
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className={styles.actionsRow} role="group" aria-label="샘플로 바로 시험하기">
          <span className={styles.help}>샘플로 바로 시험하기</span>
          <Button size="sm" variant="ghost" disabled={cardBusy} onClick={fillSample}>AI 대화 예시 채우기</Button>
          <Button size="sm" variant="ghost" onClick={() => void copySample()}>{sampleCopied === true ? "복사됨" : "AI 대화 복사"}</Button>
        </div>
        {sampleCopied === false ? <Alert tone="warn" announce={false} onDismiss={() => setSampleCopied(null)}>클립보드에 복사하지 못했습니다. 「AI 대화 예시 채우기」를 눌러 칸에서 직접 복사하세요.</Alert> : null}

        <TextField
          label="이름"
          hint="나중에 알아보기 위한 이름입니다. 예: Claude 대화 11/06"
          value={label}
          disabled={cardBusy}
          maxLength={80}
          autoComplete="off"
          onChange={(e) => setLabel(e.target.value)}
        />
        <TextArea
          label="내용"
          hint={`${content.length.toLocaleString("ko-KR")} / 20,000자`}
          value={content}
          disabled={cardBusy}
          rows={5}
          onChange={(e) => setContent(e.target.value.slice(0, 20000))}
        />
        <div className={styles.actionsRow}>
          <Button
            loading={pendingKind === "add-paste"}
            disabled={cardBusy || label.trim() === "" || content.trim() === ""}
            onClick={async () => {
              const ok = await onAddPaste(label.trim(), content);
              if (ok) {
                setLabel("");
                setContent("");
              }
            }}
          >
            붙여넣기 추가
          </Button>
          <Button
            loading={pendingKind === "compress" || compressBusy}
            loadingLabel="압축 중…"
            disabled={cardBusy || !canCompress || compressBusy}
            onClick={() => void onCompress()}
            title={canCompress ? undefined : "답변을 먼저 저장하고 자료를 붙여넣어야 압축할 수 있습니다."}
          >
            AI로 2줄 압축
          </Button>
        </div>
        {showCompressRun ? (
          <RunStatus
            run={compressRun}
            onRetry={canCompress ? () => void onCompress() : undefined}
            retrying={pendingKind === "compress"}
            onDismiss={compressRun?.status === "failed" ? () => dismissRun(compressRun.id) : undefined}
          />
        ) : null}
      </Collapsible>
    </div>
  );
}

/**
 * 공유될 압축문. 본인이 고칠 수 있다. 고치면 서버가 origin을 "manual"로 바꾼다.
 * 제출 뒤에는 고칠 수 없고 읽기만 한다.
 */
function SummaryEditor({ responseId, summary, saving, disabled, readOnly, onUpdate }: {
  responseId: string;
  summary: NonNullable<MyResponseView["summary"]>;
  saving: boolean;
  disabled: boolean;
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
    <div id={`summary-${responseId}`} className={styles.summaryTray}>
      <div className={styles.summaryHead}>
        <h4 className={styles.summaryTitle}>공유될 압축문</h4>
        {!editing && !readOnly ? (
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setEditing(true)}>
            고치기
          </Button>
        ) : null}
      </div>
      {editing ? (
        <div className={styles.stepBody}>
          <TextArea
            label="압축문"
            hint={`공유되는 문장입니다. ${text.length} / 300자`}
            value={text}
            disabled={disabled}
            maxLength={300}
            rows={3}
            onChange={(e) => setText(e.target.value)}
          />
          <div className={styles.actionsRow}>
            <Button
              variant="primary"
              size="sm"
              loading={saving}
              disabled={disabled || text.trim() === "" || text.trim() === summary.text}
              onClick={async () => {
                const ok = await onUpdate(text.trim(), summary.revision);
                if (ok) setEditing(false);
              }}
            >
              저장
            </Button>
            <Button size="sm" disabled={disabled} onClick={() => { setText(summary.text); setEditing(false); }}>
              취소
            </Button>
          </div>
        </div>
      ) : (
        <div className={styles.summaryRead}>
          <p className={styles.summaryBody}>{summary.text}</p>
          <Meta items={[label]} />
        </div>
      )}
    </div>
  );
}
