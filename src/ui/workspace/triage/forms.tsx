"use client";
// 분류함 동작 양식: 수락·고치기(accept/edit), 기각(decline), 병합(merge). 전달 내용(inform) 입력은 직접 추가와 함께 쓴다.
// 수락 양식은 갈린 지점 카드 바닥에 들어간다(E4 2차): 분류·경로와 수락·기각·⋯을 한 줄에 둔다(좁으면 줄 바꿈).
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Divergence, DivergenceCategory, DivergenceRoute, InformSpec } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { Checkbox, Select, TextArea } from "../../kit/Field";
import { Overflow, type OverflowItem } from "../../kit/Overflow";
import { CATEGORY_LABEL, CATEGORY_RESOLUTION, DIVERGENCE_STATUS_LABEL, ROUTE_LABEL } from "../../labels";
import { useAction } from "../cases/hooks";
import { Note } from "../cases/Note";
import { personLabel } from "../cases/model";
import type { TabProps } from "../types";
import styles from "./triage.module.css";

export const CATEGORY_OPTIONS = (Object.keys(CATEGORY_LABEL) as DivergenceCategory[]).map((value) => ({ value, label: `${CATEGORY_LABEL[value]} (풀기: ${CATEGORY_RESOLUTION[value]})` }));
export const ROUTE_OPTIONS = (Object.keys(ROUTE_LABEL) as DivergenceRoute[]).map((value) => ({ value, label: ROUTE_LABEL[value] }));

// ── 전달 내용(정보 공유 경로) ───────────────────────────

export interface InformDraft { fromId: string; toIds: string[]; what: string }

export const informDraftOf = (inform: InformSpec | null): InformDraft => ({ fromId: inform?.fromId ?? "", toIds: inform?.toIds ?? [], what: inform?.what ?? "" });

export function informErrors(d: InformDraft): { from?: string; to?: string; what?: string } {
  return {
    from: d.fromId ? undefined : "알리는 사람을 고르세요.",
    to: d.toIds.length > 0 ? undefined : "받는 사람을 1명 이상 고르세요.",
    what: d.what.trim() ? undefined : "무엇을 알릴지 적으세요.",
  };
}
export const informValid = (d: InformDraft) => Object.values(informErrors(d)).every((x) => !x);
export const informPayload = (d: InformDraft): InformSpec => ({ fromId: d.fromId, toIds: d.toIds, what: d.what.trim() });

/** idPrefix: 입력 id 앞부분(첫 칸 "알리는 사람"은 `${idPrefix}-from`). 넘기지 않으면 useId. */
export function InformFields({ view, value, onChange, showErrors, idPrefix }: { view: MeetingView; value: InformDraft; onChange: (v: InformDraft) => void; showErrors: boolean; idPrefix?: string }) {
  const autoId = useId();
  const id = idPrefix ?? autoId;
  const err = showErrors ? informErrors(value) : {};
  return (
    <fieldset className={styles.sub}>
      <legend className={styles.legend}>정보 공유: 누가 누구에게 무엇을</legend>
      <Select id={`${id}-from`} label="알리는 사람" required placeholder="고르세요" value={value.fromId} error={err.from}
        options={view.participants.map((p) => ({ value: p.id, label: personLabel(p) }))}
        onValueChange={(nextValue) => onChange({ ...value, fromId: nextValue, toIds: value.toIds.filter((x) => x !== nextValue) })} />
      <fieldset aria-describedby={err.to ? `${id}-to-error` : undefined}>
        <legend className={styles.legend}>받는 사람 <span aria-hidden="true" className={styles.fieldError}>*</span></legend>
        <div className={styles.checkGrid}>
          {view.participants.filter((p) => p.id !== value.fromId).map((p) => (
            <Checkbox key={p.id} id={`${id}-to-${p.id}`} label={personLabel(p)} checked={value.toIds.includes(p.id)}
              onChange={(e) => onChange({ ...value, toIds: e.target.checked ? [...value.toIds, p.id] : value.toIds.filter((x) => x !== p.id) })} />
          ))}
        </div>
        {err.to ? <p id={`${id}-to-error`} className={styles.fieldError}>{err.to}</p> : null}
      </fieldset>
      <TextArea id={`${id}-what`} label="무엇을" required rows={2} maxLength={1000} value={value.what} error={err.what}
        onChange={(e) => onChange({ ...value, what: e.target.value })} />
    </fieldset>
  );
}

// ── 수락 / 수락 항목 고치기 ─────────────────────────────

interface FormBase {
  view: MeetingView;
  send: TabProps["send"];
  d: Divergence;
  onDone: (message: string) => void;
  onCancel: () => void;
}

/** 열리면 첫 입력으로 포커스를 옮긴다(단축키로 열었을 때 바로 쓰게). */
function useFirstFocus<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T>(null);
  useEffect(() => { if (enabled) ref.current?.focus(); }, [enabled]);
  return ref;
}

/** 상세의 수락 양식 첫 칸(분류) id. 단축키 A가 여기로 포커스를 옮긴다. */
export const acceptFieldId = (divergenceId: string) => `${divergenceId}-accept-cat`;

/**
 * 고른 입력칸으로 그 선택이 그려진 커밋의 효과에서 한 번 포커스를 옮긴다(⋯ "요지 고치기"처럼 사용자가 직접 연 칸).
 * 칸을 펼치면 수락 줄이 입력 뒤로 옮겨 가 누른 ⋯ 버튼이 다시 그려지므로, 포커스를 잃지 않게 연 칸으로 옮긴다. 프레임·지연에 기대지 않는다.
 */
function useFocusField(): (id: string) => void {
  const [target, setTarget] = useState<{ id: string; seq: number } | null>(null);
  useEffect(() => {
    if (target) document.getElementById(target.id)?.focus();
  }, [target]);
  return (id: string) => setTarget((t) => ({ id, seq: (t?.seq ?? 0) + 1 }));
}

/**
 * accept: 갈린 지점 카드 바닥의 수락 양식(E4 6차): 주 버튼 "수락" 줄이 먼저, 분류·경로 고르기는 "자세히" 접힘 안(요약에 지금 값). extra는 같은 줄의 보조 동작(기각),
 * menu는 ⋯ "이 항목 다른 동작"(병합·보류)이고 여기에 "요지 고치기"와(경로가 정보 공유면) "전달 내용 고치기"를 더한다.
 * 전달 내용은 AI가 준 값이 온전하면 접어 두고(카드의 사실 줄에 보인다), 비었거나 고치기를 고르면 펼친다. 입력은 그대로다.
 * 입력(전달 내용·요지)이 펼쳐지면 수락 줄을 입력 뒤로 옮긴다: 보이는 순서와 DOM 순서가 같다(입력 → 수락, ui-rules 8절).
 * edit: 처리됨의 수락 항목 고치기(요지·전달 내용까지 펼침, 첫 칸에 포커스).
 */
export function AcceptForm({ view, send, d, onDone, onCancel, mode, extra, menu, menuLabel = "이 항목 다른 동작", details }: FormBase & {
  mode: "accept" | "edit"; extra?: ReactNode; menu?: OverflowItem[]; menuLabel?: string;
  /** accept: "자세히" 접힘 안에 분류·경로 선택칸 앞에 둘 사실 줄(관련 참석자·제안 경로)과 뒤에 둘 단축키 줄 */
  details?: { facts?: ReactNode; after?: ReactNode };
}) {
  const [category, setCategory] = useState<DivergenceCategory>(d.category);
  const [route, setRoute] = useState<DivergenceRoute>(d.route);
  const [summary, setSummary] = useState(d.summary);
  const [editSummary, setEditSummary] = useState(mode === "edit");
  const [inform, setInform] = useState<InformDraft>(informDraftOf(d.inform));
  const [informOpen, setInformOpen] = useState(mode === "edit");
  const [tried, setTried] = useState(false);
  const action = useAction();
  const first = useFirstFocus<HTMLButtonElement>(mode === "edit");
  const focusField = useFocusField();
  const id = useId();
  const summaryId = `${id}-summary`;
  const informId = `${id}-inform`;
  const summaryError = tried && !summary.trim() ? "요지를 적으세요." : null;
  const showInform = route === "inform" && (informOpen || !informValid(inform));
  const expanded = showInform || editSummary;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!summary.trim()) { setEditSummary(true); focusField(summaryId); return; }
    if (route === "inform" && !informValid(inform)) { setInformOpen(true); focusField(`${informId}-from`); return; }
    const ok = await action.run(() => send({
      type: "triage-divergence", divergenceId: d.id, action: mode, category, route, summary: summary.trim(),
      inform: route === "inform" ? informPayload(inform) : null, reason: null, mergeInto: null,
    }));
    if (ok) onDone(mode === "accept" ? "수락했습니다. 브리프에 들어갑니다." : "수락한 항목을 고쳤습니다.");
  }

  const moreItems: OverflowItem[] = [
    ...(menu ?? []),
    ...(!editSummary ? [{ label: "요지 고치기", hint: "갈림 문장을 고쳐서 수락합니다", onSelect: () => { setEditSummary(true); focusField(summaryId); } }] : []),
    ...(route === "inform" && !showInform ? [{ label: "전달 내용 고치기", hint: "누가 누구에게 무엇을 알릴지", onSelect: () => { setInformOpen(true); focusField(`${informId}-from`); } }] : []),
  ];

  const acceptRow = mode === "accept" ? (
    <div className={styles.actions}>
      <Button id="triage-accept-submit" type="submit" variant="primary" loading={action.pending} aria-keyshortcuts="A">수락</Button>
      {extra}
      {moreItems.length > 0 ? <Overflow label={menuLabel} size="md" items={moreItems} /> : null}
    </div>
  ) : null;

  const selects = (
    <div className={styles.row2}>
      <Select ref={first} id={mode === "accept" ? acceptFieldId(d.id) : `${id}-cat`} label="분류" value={category} options={CATEGORY_OPTIONS} onValueChange={(nextValue) => setCategory(nextValue as DivergenceCategory)} />
      <Select id={`${id}-route`} label="경로" value={route} options={ROUTE_OPTIONS} onValueChange={(nextValue) => setRoute(nextValue as DivergenceRoute)} />
    </div>
  );

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label={mode === "accept" ? "수락: 분류와 경로 확정" : "수락한 항목 고치기"} id={mode === "accept" ? "triage-accept" : undefined}>
      {mode === "edit" ? <p className={styles.formTitle}>수락한 항목 고치기</p> : null}
      {mode === "accept" ? (
        <>
          {/* E4 6차: 카드는 갈림 문장·인용·수락·기각만 먼저. 분류·경로 선택칸과 사실 줄·단축키는 "자세히" 안(고르지 않으면 AI 제안값으로 수락한다) */}
          {expanded ? null : acceptRow}
          <Collapsible level={3} title="자세히" summary={`${CATEGORY_LABEL[category]} · ${ROUTE_LABEL[route]}`} className={styles.related}>
            <div className={styles.form}>
              {details?.facts}
              {selects}
              {details?.after}
            </div>
          </Collapsible>
        </>
      ) : selects}
      {showInform ? <InformFields view={view} value={inform} onChange={setInform} showErrors={tried} idPrefix={informId} /> : null}
      {editSummary ? (
        <TextArea id={summaryId} label="요지" required rows={3} maxLength={1000} value={summary} error={summaryError} onChange={(e) => setSummary(e.target.value)} />
      ) : null}
      {action.error ? <Note tone="error" onDismiss={action.clearError}>{action.error}</Note> : null}
      {expanded ? acceptRow : null}
      {mode === "edit" ? (
        <div className={styles.actions}>
          <Button type="submit" variant="primary" loading={action.pending}>고친 내용 저장</Button>
          <Button variant="ghost" onClick={onCancel} disabled={action.pending}>취소</Button>
        </div>
      ) : null}
    </form>
  );
}

// ── 기각 ───────────────────────────────────────────────

export function DeclineForm({ send, d, onDone, onCancel }: FormBase) {
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const action = useAction();
  const first = useFirstFocus<HTMLTextAreaElement>();
  const id = useId();
  const error = tried && !reason.trim() ? "기각 사유를 적으세요." : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!reason.trim()) return;
    const ok = await action.run(() => send({ type: "triage-divergence", divergenceId: d.id, action: "decline", category: null, route: null, summary: null, inform: null, reason: reason.trim(), mergeInto: null }));
    if (ok) onDone("기각했습니다. 처리됨 목록에 사유와 함께 남습니다.");
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-labelledby={`${id}-title`}>
      <p id={`${id}-title`} className={styles.formTitle}>기각</p>
      <TextArea ref={first} id={`${id}-reason`} label="기각 사유" required rows={2} maxLength={1000} value={reason} error={error} onChange={(e) => setReason(e.target.value)}
        hint="왜 갈린 지점이 아닌지 적습니다. 처리됨 목록에 남습니다." />
      {action.error ? <Note tone="error" onDismiss={action.clearError}>{action.error}</Note> : null}
      <div className={styles.actions}>
        <Button type="submit" variant="danger" loading={action.pending}>기각</Button>
        <Button variant="ghost" onClick={onCancel} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}

// ── 병합 ───────────────────────────────────────────────

export function MergeForm({ view, send, d, onDone, onCancel }: FormBase) {
  // 서버는 같은 안건(회의 목적은 회의 목적끼리)의 후보·수락 항목에만 병합한다. 거부될 대상을 고르게 두지 않는다.
  const targets = view.divergences.filter((x) => x.id !== d.id && x.agendaId === d.agendaId && (x.status === "candidate" || x.status === "accepted"));
  const [target, setTarget] = useState("");
  const [tried, setTried] = useState(false);
  const action = useAction();
  const first = useFirstFocus<HTMLButtonElement>();
  const id = useId();
  const error = tried && !target ? "합칠 대상을 고르세요." : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!target) return;
    const ok = await action.run(() => send({ type: "triage-divergence", divergenceId: d.id, action: "merge", category: null, route: null, summary: null, inform: null, reason: null, mergeInto: target }));
    if (ok) onDone("병합했습니다. 인용과 관련 참석자가 대상 항목으로 옮겨졌습니다.");
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-labelledby={`${id}-title`}>
      <p id={`${id}-title`} className={styles.formTitle}>병합</p>
      {targets.length === 0 ? <p className={styles.muted}>같은 안건에 합칠 수 있는 후보나 수락 항목이 없습니다.</p> : (
        <Select ref={first} id={`${id}-target`} label="합칠 대상" required placeholder="고르세요" value={target} error={error} onValueChange={(nextValue) => setTarget(nextValue)}
          hint="이 항목의 인용·관련 참석자·사례가 대상에 더해지고, 이 항목은 '병합'으로 처리됩니다."
          options={targets.map((x) => ({ value: x.id, label: `[${DIVERGENCE_STATUS_LABEL[x.status]}] ${CATEGORY_LABEL[x.category]} · ${x.summary.length > 60 ? `${x.summary.slice(0, 60)}…` : x.summary}` }))} />
      )}
      {action.error ? <Note tone="error" onDismiss={action.clearError}>{action.error}</Note> : null}
      <div className={styles.actions}>
        <Button type="submit" variant="primary" loading={action.pending} disabled={targets.length === 0}>병합</Button>
        <Button variant="ghost" onClick={onCancel} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}
