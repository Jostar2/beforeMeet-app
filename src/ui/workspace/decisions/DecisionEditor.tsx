"use client";
// 결정권자의 결정문 양식, 상태 바꾸기(미루기·반려), 승인. 명세: docs/spec/screens.md "결정"
// 승인 전 세 상태를 나눈다(ui-rules 12절):
// - 초안 없음: 지금 상태 + 다음 행동(AI 초안 받기) → 직접 쓰는 양식.
// - 초안 있음(AI 초안·저장된 초안): 문서처럼 읽는 초안("AI 초안 · 아직 확정 아님", 이유·결정 기록까지 모두 펼친 채) → 그 아래 승인 주 버튼 1개 + "고쳐 쓰기".
// - 사람이 고치는 중: 한 열 양식(선택 칸은 "더 적기"로 접음) → 저장 → 승인(저장하지 않은 내용이 있으면 잠기고 이유).
import { Check, FilePen, PenLine, Save } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { refKey } from "@/domain/ids";
import type { AgendaItem, Decision, Divergence } from "@/domain/types";
import type { AiRunView, MeetingView, PrecedentListItem } from "@/domain/view-types";
import { errorMessage, isApiError } from "../../api";
import { guideMoveTarget } from "../../demo/DemoGuide";
import { isValidCalendarDate, latestRun } from "../../format";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { CitationChip, CitationList } from "../../kit/CitationChip";
import { Collapsible } from "../../kit/Collapsible";
import { Dialog } from "../../kit/Dialog";
import { Select, TextArea } from "../../kit/Field";
import { DateTimeField } from "../../kit/DateTimeField";
import { DoneNote } from "../../kit/DoneNote";
import { Meta } from "../../kit/Meta";
import { NextAction } from "../../kit/NextAction";
import { DecisionOriginTag } from "../../kit/OriginTag";
import { Overflow, type OverflowItem } from "../../kit/Overflow";
import { RunStatus } from "../../kit/RunStatus";
import { CATEGORY_LABEL, DECISION_STATUS_LABEL, DECISION_TEXT, ROUTE_LABEL } from "../../labels";
import type { People } from "../brief/shared";
import { focusIfLost } from "../navFocus";
import { noticeStage, useStageNotice } from "../stageNotice";
import type { TabProps } from "../types";
import { DecisionRead, type AgendaFact } from "./DecisionRead";
import { blockingConcerns, isLive } from "./model";
import styles from "./decisions.module.css";

interface Form {
  statement: string;
  rationale: string;
  dissent: string;
  consequences: string;
  confirmation: string;
  reviewAt: string;
  appliesWhen: string;
  supersedes: string;
  divergenceIds: string[];
}

function formOf(d: Decision | null, divergences: Divergence[], defaultIds?: string[]): Form {
  return {
    statement: d?.statement ?? "",
    rationale: d?.rationale ?? "",
    dissent: d?.dissent ?? "",
    consequences: d?.consequences ?? "",
    confirmation: d?.confirmation ?? "",
    reviewAt: d?.reviewAt ?? "",
    appliesWhen: d?.appliesWhen ?? "",
    supersedes: d?.supersedes ?? "",
    divergenceIds: d ? [...d.divergenceIds] : (defaultIds ?? divergences.map((x) => x.id)),
  };
}

const sameForm = (a: Form, b: Form) =>
  (Object.keys(a) as (keyof Form)[]).every((k) => (k === "divergenceIds" ? [...a[k]].sort().join() === [...b[k]].sort().join() : a[k].trim() === (b[k] as string).trim()));

const orNull = (v: string) => (v.trim() ? v.trim() : null);

/** "더 적기"에 접는 선택 칸 */
const OPTIONAL: { key: keyof Form; label: string }[] = [
  { key: "dissent", label: "반대 의견" },
  { key: "consequences", label: "손해 보는 역할" },
  { key: "confirmation", label: "확인 방법" },
  { key: "reviewAt", label: "재검토일" },
  { key: "appliesWhen", label: "적용 조건" },
  { key: "supersedes", label: "대체" },
];

/** 승인할 수 없는 이유(서버 판정을 화면에서 미리). 비면 승인할 수 있다. */
function approveReasons(decision: Decision, agenda: AgendaItem, view: MeetingView, dirty: boolean, meId: string, staleBasis = false): string[] {
  const agendaAlnIds = view.alignments.filter((a) => a.agendaId === agenda.id).map((a) => a.id);
  const blocking = blockingConcerns(view.concerns, decision, agendaAlnIds);
  const reasons: string[] = [];
  if (dirty) reasons.push("저장하지 않은 내용이 있습니다. 승인은 저장된 판에만 할 수 있습니다.");
  if (decision.ownerId !== meId || agenda.ownerId !== meId) reasons.push("결정권자가 바뀌었습니다. 결정을 다시 저장한 뒤 승인하세요.");
  if (!decision.statement.trim() || !decision.rationale.trim()) reasons.push("결정과 이유를 모두 적어 저장해야 승인할 수 있습니다.");
  if (decision.evidenceChanged) reasons.push("근거가 바뀌었습니다. 다시 확인하고 저장하세요.");
  if (staleBasis) reasons.push("연결한 갈린 지점 중 수락 상태가 아닌 것이 있습니다. 결정을 다시 저장하세요.");
  if (blocking.total > 0) {
    const parts = [
      blocking.decision.length ? `이 결정 ${blocking.decision.length}` : null,
      blocking.divergence.length ? `연결한 갈린 지점 ${blocking.divergence.length}` : null,
      blocking.briefItem.length ? `브리프 "회의에서 정할 것" 항목 ${blocking.briefItem.length}` : null,
    ].filter(Boolean).join(", ");
    reasons.push(`열린 이의가 ${blocking.total}개 있습니다(${parts}). 건 사람이 해결하거나 사유를 남겨 기각해야 승인할 수 있습니다.`);
  }
  return reasons;
}

export interface DecisionEditorProps {
  agenda: AgendaItem;
  decision: Decision | null;
  /** 이 결정에 연결할 수 있는 갈린 지점·정렬 항목(다른 결정에 이미 연결된 것은 뺀다). */
  divergences: Divergence[];
  /** 새 결정의 처음 선택: 결정할 내용 항목만(알림·목적·결정권자 항목은 직접 고를 때만 연결). */
  defaultIds?: string[];
  /** AI 초안을 받을 수 있는 항목(내용 결정 항목). 비면 AI 초안 버튼이 없다. */
  draftTargetIds?: string[];
  view: MeetingView;
  send: TabProps["send"];
  precedents: PrecedentListItem[] | null;
  precedentsError: string | null;
  run: AiRunView | null;
  onApproved: (result: { code?: string; precedentId?: string }) => void;
  /** 초안을 문서처럼 읽어 보일 때 쓰는 사람 이름표 */
  people: People;
  supersedesCode?: string | null;
  /** 버튼 이름의 안건 구분(예: "안건 1") */
  label: string;
  /**
   * AI 초안을 받아 이 결정이 새로 생겼을 때(AgendaDecision이 요청 때부터 스크롤을 듣는다). 처음 그려질 때 초안 결정 문장으로 포커스를 옮기되,
   * 포커스를 잃었을 때만, 기다리는 동안 사람이 스크롤하지 않았고 문장이 화면과 겹칠 때만이다. 처리하면 done()을 부른다.
   */
  focusStatement?: DraftArrival | null;
  /** AI 초안 요청이 받아들여졌다(초안이 오면 새 결정 카드가 이 자리를 대신한다). */
  onDraftRequested?: () => void;
  /** 결정 기록 맨 앞의 안건 사실(안건 n · 되돌림) */
  facts?: readonly AgendaFact[];
}

/** AI 초안 도착을 기다리는 표시: 요청 뒤 사람이 스크롤했는지, 도착을 처리했음을 알리는 함수. */
export interface DraftArrival { userScrolled: () => boolean; done: () => void }

export function DecisionEditor({ agenda, decision, divergences, defaultIds, draftTargetIds, view, send, precedents, precedentsError, run, onApproved, people, supersedesCode = null, label, focusStatement = null, onDraftRequested, facts = [] }: DecisionEditorProps) {
  // 새 결정은 연결할 수 있는 항목이 바뀌면(다른 결정을 저장한 뒤 등) 선택을 새 값으로 맞춘다.
  const baseKey = decision ? `${decision.id}:${decision.revision}:${decision.status}` : `new:${divergences.map((d) => d.id).join(",")}`;
  const base = formOf(decision, divergences, defaultIds);
  const [form, setForm] = useState<Form>(base);
  const [synced, setSynced] = useState<{ key: string; base: Form }>({ key: baseKey, base });
  const [remoteChanged, setRemoteChanged] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // 실패·주의는 닫을 수 있는 알림(Alert). 성공은 상자 없는 한 줄(DoneNote)이고, 둔 때의 단계가 지나면 사라진다(useStageNotice, ui-rules 11절).
  const [message, setMessage] = useState<{ tone: "error" | "warn"; text: string } | null>(null);
  const [notice, setNotice] = useStageNotice(noticeStage(view));
  const [confirming, setConfirming] = useState(false);
  const [reviewDateError, setReviewDateError] = useState<string | null>(null);
  const [optionalOpen, setOptionalOpen] = useState(() => OPTIONAL.some(({ key }) => (base[key] as string).trim()));
  const reviewDateId = `decision-review-date-${decision?.id ?? "new"}-${agenda.id}`;

  // 서버 쪽 결정이 바뀌면(저장, AI 초안 도착, 다른 탭) 고치던 것이 없을 때만 양식을 새 값으로 맞춘다.
  if (synced.key !== baseKey) {
    const dirtyBefore = !sameForm(form, synced.base);
    setSynced({ key: baseKey, base });
    if (!dirtyBefore || sameForm(form, base)) {
      setForm(base);
      setRemoteChanged(false);
    } else {
      setRemoteChanged(true);
    }
  }

  const dirty = !sameForm(form, base);
  // 고쳐 쓰기를 눌렀는지. 저장에 성공하면 다시 읽기로 돌아간다.
  const [editing, setEditing] = useState(false);
  // 체험 회의의 초안 없음: 다음 행동은 "AI 초안 받기" 하나라 직접 쓰는 양식은 "직접 쓰기" 뒤에 접는다(누르면 펼치고 결정 칸으로).
  const [writeOpen, setWriteOpen] = useState(false);
  // 저장된 연결 중 지금 수락 상태가 아닌 갈린 지점이 있으면(기각·병합) 다시 저장해야 승인할 수 있다(서버 판정). 저장하면 그 연결은 빠진다.
  const staleBasis = !!decision && decision.divergenceIds.some((id) => !divergences.some((d) => d.id === id));
  // AI 초안 요청은 연결 항목을 고르는 것과 무관하게, 적던 글이 있을 때만 막는다.
  const textDirty = !sameForm({ ...form, divergenceIds: base.divergenceIds }, base);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const activeRun = !!run && (run.status === "queued" || run.status === "running");
  const meId = view.me.participantId;

  async function act(key: string, fn: () => Promise<unknown>, done: string | null) {
    setBusy(key);
    setMessage(null);
    setNotice(null);
    try {
      await fn();
      // 계약: 명령 응답 뷰가 반영된 뒤(await 뒤)에 둔다. 그래야 "그 행동의 결과 단계"를 기억한다.
      if (done) setNotice(done);
      return true;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return false;
      const conflict = isApiError(e) && e.code === "conflict";
      setMessage({ tone: conflict ? "warn" : "error", text: conflict ? `${errorMessage(e)} 최신 결정을 불러왔습니다. 확인한 뒤 다시 하세요.` : errorMessage(e) });
      return false;
    } finally {
      setBusy(null);
    }
  }

  const save = () => {
    if (form.reviewAt.trim() && !isValidCalendarDate(form.reviewAt.trim())) {
      setReviewDateError("실제 날짜를 YYYY-MM-DD 형식으로 적어 주세요.");
      setOptionalOpen(true);
      requestAnimationFrame(() => document.getElementById(reviewDateId)?.focus());
      return Promise.resolve(false);
    }
    setReviewDateError(null);
    return act("save", async () => { await send({
    type: "save-decision",
    agendaId: agenda.id,
    decisionId: decision?.id ?? null,
    expectedRevision: decision?.revision ?? null,
    divergenceIds: form.divergenceIds.filter((id) => divergences.some((d) => d.id === id)),
    statement: form.statement.trim(),
    rationale: form.rationale.trim(),
    dissent: orNull(form.dissent),
    consequences: orNull(form.consequences),
    confirmation: orNull(form.confirmation),
    reviewAt: orNull(form.reviewAt),
    appliesWhen: orNull(form.appliesWhen),
    supersedes: orNull(form.supersedes),
    }); if (decision && form.statement.trim()) askFocus("read"); setEditing(false); }, "저장했습니다.");
  };

  // AI 초안은 고른 항목 가운데 내용 결정 항목에 대해서만 받는다(알림·목적·결정권자 항목은 서버가 받지 않는다).
  const draftTargets = draftTargetIds ?? divergences.map((d) => d.id);
  const pickedForDraft = form.divergenceIds.filter((id) => draftTargets.includes(id));
  const requestDraft = () => {
    if (pickedForDraft.length === 0) {
      setMessage({ tone: "warn", text: "AI 초안을 받으려면 '연결할 갈린 지점'에서 결정할 내용 항목을 하나 이상 고르세요." });
      return Promise.resolve(false);
    }
    // 누른 버튼은 초안이 오면 사라진다(만드는 동안은 눌리지 않아 포커스를 잃는다). 초안이 오면 새 결정 카드가 그 결정 문장으로(focusStatement).
    return act("draft", async () => { await send({ type: "draft-decision", agendaId: agenda.id, divergenceIds: pickedForDraft }); onDraftRequested?.(); }, null);
  };
  // 상태를 바꾸면 누른 버튼(⋯ 메뉴·되돌리기)이 사라진다. 초안으로 되돌리면 결정 문장으로, 미룸·반려면 지금 상태 줄로.
  const setStatus = (status: "rejected" | "postponed" | "draft") => decision && act(`status:${status}`, async () => {
    await send({ type: "set-decision-status", decisionId: decision.id, status, expectedRevision: decision.revision });
    askFocus(status === "draft" && decision.statement.trim() ? "read" : "next");
  }, DECISION_TEXT.statusDone[status]);

  // AI 초안: 진행 중이거나 승인된 결정이 없고, 수락된 갈린 지점이 있을 때만(서버 조건)
  const draftBlocked = isLive(decision) ? null
    : draftTargets.length === 0 ? "이 안건에는 결정할 내용 항목이 없어 AI 초안을 받을 수 없습니다. 알릴 항목은 알리면 풀리고, 결정권자 항목은 누가 정할지부터 정합니다."
    : textDirty ? "적던 내용을 저장하거나 지운 뒤 AI 초안을 받을 수 있습니다."
    : null;
  const canAskDraft = !isLive(decision) && draftTargets.length > 0;

  const superOptions = (precedents ?? []).filter((p) => p.status === "active" && p.id !== decision?.precedentId);
  const pickedSuper = form.supersedes && !superOptions.some((p) => p.id === form.supersedes) ? form.supersedes : null;
  const filledOptional = OPTIONAL.filter(({ key }) => (form[key] as string).trim());
  const reasons = decision?.status === "draft" ? approveReasons(decision, agenda, view, dirty, meId, staleBasis) : [];
  const origin = decision ? <DecisionOriginTag origin={decision.origin} /> : null;
  // 저장된 초안은 문서처럼 읽어 보인다. 고쳐 쓰는 중이거나, 다시 저장해야 하거나(근거 변경·연결 항목 빠짐),
  // 적는 동안 서버 판이 바뀌었으면 양식을 연다.
  const preview = !!decision && decision.status === "draft" && !!decision.statement.trim()
    && !editing && !dirty && !remoteChanged && !decision.evidenceChanged && !staleBasis;
  const statementId = decision ? `decision-statement-${decision.id}` : `decision-statement-new-${agenda.id}`;
  const nextId = decision ? `decision-next-${decision.id}` : `decision-next-new-${agenda.id}`;

  // 읽기 ↔ 양식을 바꾸면 누른 버튼이 사라진다. 바뀐 화면이 그려진 직후 한 번, 포커스가 body에 있을 때만(navFocus.focusIfLost)
  // 고쳐 쓰기 → 결정 칸, 저장·고치기 취소·초안으로 되돌리기·AI 초안 도착 → 초안 결정 문장, 미루기·반려 → 지금 상태 줄로 옮긴다.
  const previewHeading = useRef<HTMLHeadingElement>(null);
  // 옮길 곳 요청(순번)과 이미 옮긴 순번. 요청은 동작 뒤(이벤트·명령 응답 뒤)에 두고, 맞는 화면이 그려진 커밋의 효과에서 한 번 쓴다.
  // arrival: AI 초안 도착으로 생긴 요청(읽던 자리를 빼앗지 않는다: 아래 효과).
  const [focusReq, setFocusReq] = useState<{ want: "edit" | "read" | "next"; seq: number; arrival?: boolean } | null>(() => (focusStatement ? { want: "read", seq: 1, arrival: true } : null));
  const focusDone = useRef(0);
  const askFocus = (want: "edit" | "read" | "next") => setFocusReq((r) => ({ want, seq: (r?.seq ?? 0) + 1 }));
  // 초안이 온 커밋과 "요청했다" 표시가 다른 커밋이면 그려진 뒤에 focusStatement가 켜진다(렌더 중 상태 조정, 한 번).
  const [statementFocusSeen, setStatementFocusSeen] = useState(!!focusStatement);
  if (focusStatement && !statementFocusSeen) {
    setStatementFocusSeen(true);
    setFocusReq((r) => ({ want: "read", seq: (r?.seq ?? 0) + 1, arrival: true }));
  }
  // 다시 쓰기 시작하면 앞선 성공 줄("저장했습니다.")은 지운다(닫기 버튼이 없는 한 줄이라 여기서 지운다).
  const openEdit = () => { askFocus("edit"); setNotice(null); setEditing(true); };
  const openWrite = () => { askFocus("edit"); setNotice(null); setWriteOpen(true); };
  const cancelEdit = () => { askFocus("read"); setForm(base); setRemoteChanged(false); setEditing(false); };
  useEffect(() => {
    if (!focusReq || focusDone.current === focusReq.seq) return;
    const want = focusReq.want;
    if ((want === "read") !== preview) return;
    focusDone.current = focusReq.seq;
    const target = want === "edit" ? document.getElementById(statementId) : want === "next" ? document.getElementById(nextId) : previewHeading.current;
    if (focusReq.arrival) {
      // AI 초안 도착은 누른 때보다 늦다. 기다리는 동안 사람이 스크롤했거나 문장이 화면 밖이면 스크롤·포커스 모두 하지 않는다.
      if (!focusStatement?.userScrolled()) focusIfLost(target, { scroll: true, onlyInView: true });
      focusStatement?.done();
      return;
    }
    focusIfLost(target, { scroll: true });
  });

  // 맨 위 한 줄: 지금 상태 + 다음 행동
  // AI 초안 실행이 실패했으면(체험 안내가 "아래에 직접 쓰기"로 보낸다) 접지 않는다.
  const draftFailed = latestRun(view.runs, "decision-draft", agenda.id)?.status === "failed";
  const foldForm = !decision && canAskDraft && !!view.demo && !writeOpen && !draftFailed;
  let next: { status: string; detail: ReactNode; action?: ReactNode };
  if (!decision) {
    // 체험 안내가 다른 탭으로 옮기는 주 버튼을 들고 있으면(브리프 게시 전 등) 보조로 둔다(첫 화면 주 버튼 하나)
    const askDraft = canAskDraft ? (
      <Button variant={guideMoveTarget(view, "decisions") ? "secondary" : "primary"} icon={<FilePen size={14} aria-hidden="true" />} onClick={() => void requestDraft()} loading={busy === "draft" || activeRun} loadingLabel="AI 초안 만드는 중" disabled={!!draftBlocked}>
        AI 초안 받기
      </Button>
    ) : undefined;
    next = {
      status: canAskDraft ? "결정문 없음 · 다음: AI 초안 받기 또는 직접 쓰기" : "결정문 없음 · 다음: 아래에 직접 쓰기",
      detail: draftBlocked ?? (canAskDraft ? "고른 결정할 내용 항목과 그 인용만 보냅니다. 승인은 직접 합니다." : null),
      action: foldForm ? (
        <>
          {askDraft}
          <Button variant="ghost" icon={<PenLine size={14} aria-hidden="true" />} aria-expanded={false} onClick={openWrite}>
            {DECISION_TEXT.writeDirect}
          </Button>
        </>
      ) : askDraft,
    };
  } else if (decision.status === "draft") {
    next = {
      status: DECISION_TEXT.editingStatus(decision.revision),
      detail: <Meta as="span" items={[origin, decision.origin === "ai-draft" ? "AI가 만든 초안입니다. 고쳐 저장하면 \"AI 초안 → 본인 수정\"으로 바뀝니다" : null]} />,
    };
  } else {
    next = {
      status: `${DECISION_STATUS_LABEL[decision.status]} · 판 ${decision.revision}`,
      detail: <Meta as="span" items={[origin, "고쳐 저장하거나 초안으로 되돌리면 다시 작성 중이 됩니다"]} />,
      action: <Button onClick={() => void setStatus("draft")} loading={busy === "status:draft"}>초안으로 되돌리기</Button>,
    };
  }

  const statusItems: OverflowItem[] = decision?.status === "draft" ? [
    { label: "미루기", onSelect: () => void setStatus("postponed"), disabled: busy !== null },
    { label: "반려", onSelect: () => void setStatus("rejected"), disabled: busy !== null },
  ] : [];

  const approvePanel = decision?.status === "draft" ? (
    <ApprovePanel
      decision={decision}
      reasons={reasons}
      busy={busy === "approve"}
      confirming={confirming}
      setConfirming={setConfirming}
      edit={preview ? <Button icon={<PenLine size={14} aria-hidden="true" />} onClick={openEdit}>{DECISION_TEXT.edit}</Button> : null}
      statusMenu={statusItems.length > 0 ? <Overflow label={`결정 상태 바꾸기: ${agenda.question}`} items={statusItems} align="start" /> : null}
      onApprove={async () => {
        setBusy("approve");
        setMessage(null);
        setNotice(null);
        try {
          const result = await send<{ code?: string; precedentId?: string }>({ type: "approve-decision", decisionId: decision.id, expectedRevision: decision.revision });
          setConfirming(false);
          onApproved(result ?? {});
        } catch (e) {
          setConfirming(false);
          if (e instanceof DOMException && e.name === "AbortError") return;
          setMessage({ tone: "error", text: errorMessage(e) });
        } finally {
          setBusy(null);
        }
      }}
    />
  ) : null;
  const liveMessage = (
    <LiveRegion>
      {message ? <Alert tone={message.tone} announce={false} onDismiss={() => setMessage(null)}>{message.text}</Alert>
        : notice ? <DoneNote>{notice}</DoneNote> : null}
    </LiveRegion>
  );

  // 초안 있음: 문서처럼 읽는 초안 → 승인 주 버튼 + 고쳐 쓰기
  if (preview && decision) {
    // 실행 줄: 끝났으면(초안을 받음) 결정 문장 바로 아래로 내려 결정 문장이 위로 올라오게 한다. 진행 중·실패면 지금 상태라 결정 문장 위 그대로.
    // "AI 초안 · 아직 확정 아님" 표시는 결정 문장 바로 위(DecisionRead) 그대로다.
    const runLine = run ? <RunStatus run={run} onRetry={canAskDraft ? () => void requestDraft() : undefined} retrying={busy === "draft"} /> : null;
    const runDone = run?.status === "succeeded";
    return (
      <div className={styles.editor}>
        {runDone ? null : runLine}
        <DecisionRead decision={decision} divergences={divergences} people={people} view={view} supersedesCode={supersedesCode} headingRef={previewHeading} approvedOnScreen={0} label={label} facts={facts}
          afterStatement={runDone ? runLine : undefined} />
        {liveMessage}
        {approvePanel}
      </div>
    );
  }

  const selectedDivs = divergences.filter((d) => form.divergenceIds.includes(d.id) && d.summary.trim());

  function fillFromSelectedDivergences() {
    if (selectedDivs.length === 0) return;
    const summaryBlock = selectedDivs.map((d) => d.summary.trim()).join("\n");
    setForm((f) => ({
      ...f,
      statement: f.statement.trim() ? f.statement : selectedDivs[0].summary.trim(),
      rationale: f.rationale.trim() ? f.rationale : summaryBlock,
    }));
    requestAnimationFrame(() => document.getElementById(statementId)?.focus());
  }

  return (
    <div className={styles.editor}>
      <NextAction id={nextId} tone="human" status={next.status} detail={next.detail} action={next.action} />
      {run ? <RunStatus run={run} onRetry={canAskDraft ? () => void requestDraft() : undefined} retrying={busy === "draft"} /> : null}

      {decision?.evidenceChanged ? (
        <Alert tone="warn" announce={false} title="근거가 바뀌었습니다">다시 확인하고 저장하세요. 저장하기 전에는 승인할 수 없습니다.</Alert>
      ) : null}
      {remoteChanged ? (
        <Alert tone="warn" announce={false} action={<Button size="sm" onClick={() => { setForm(base); setRemoteChanged(false); }}>최신 내용으로 바꾸기</Button>}>
          적는 동안 저장된 결정이 바뀌었습니다. 지금 저장하면 고친 내용으로 덮어씁니다.
        </Alert>
      ) : null}

      {foldForm ? null : <form className={styles.form} onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
        {selectedDivs.length > 0 && (!form.statement.trim() || !form.rationale.trim()) ? (
          <div className={styles.basisSeedRow}>
            <button type="button" className={styles.basisSeedChip} onClick={fillFromSelectedDivergences}>
              연결된 갈린 지점 요지로 시작 ({selectedDivs.length}건)
            </button>
          </div>
        ) : null}
        <TextArea id={statementId} label="결정" hint="무엇을 고르는지 한 문장으로. 승인하려면 필요합니다." rows={2} maxLength={4000} value={form.statement} onChange={(e) => set("statement", e.target.value)} />
        <TextArea label="이유" hint="회의 목적에 비춰 왜 이것인지. 승인하려면 필요합니다." rows={3} maxLength={4000} value={form.rationale} onChange={(e) => set("rationale", e.target.value)} />

        <Collapsible
          title="더 적기"
          summary={filledOptional.length > 0 ? filledOptional.map((o) => o.label).join(" · ") : "반대 의견 · 손해 보는 역할 · 확인 방법 · 재검토일 · 적용 조건 · 대체"}
          open={optionalOpen}
          onOpenChange={setOptionalOpen}
        >
          <TextArea label="반대 의견" optional rows={2} maxLength={4000} value={form.dissent} onChange={(e) => set("dissent", e.target.value)} />
          <TextArea label="손해 보는 역할과 내용" optional hint="예: 디자인 · 애니메이션을 줄인다" rows={2} maxLength={4000} value={form.consequences} onChange={(e) => set("consequences", e.target.value)} />
          <TextArea label="확인 방법" optional hint="결정대로 됐는지 무엇으로 확인하나" rows={2} maxLength={4000} value={form.confirmation} onChange={(e) => set("confirmation", e.target.value)} />
          <DateTimeField id={reviewDateId} label="재검토일" optional withTime={false} value={form.reviewAt} error={reviewDateError}
            onValueChange={(nextValue) => { set("reviewAt", nextValue); setReviewDateError(null); }} />
          <TextArea label="적용 조건" optional hint="이 결정이 적용되는 상황" rows={2} maxLength={2000} value={form.appliesWhen} onChange={(e) => set("appliesWhen", e.target.value)} />
          <Select
            label="대체할 결정 노트"
            optional
            value={form.supersedes}
            placeholder="대체하지 않음"
            hint={precedentsError ? `결정 노트 목록을 불러오지 못했습니다: ${precedentsError}` : precedents === null ? "결정 노트 목록을 불러오는 중입니다." : "승인하면 고른 결정 노트가 대체됨이 됩니다."}
            options={[
              ...superOptions.map((p) => ({ value: p.id, label: `${p.code} · ${p.statement.slice(0, 50)}${p.statement.length > 50 ? "…" : ""}` })),
              ...(pickedSuper ? [{ value: pickedSuper, label: "저장된 결정 노트(유효하지 않음)" }] : []),
            ]}
            onValueChange={(nextValue) => set("supersedes", nextValue)}
          />
        </Collapsible>

        {divergences.length > 0 ? (
          <Collapsible title="연결할 갈린 지점" summary={`${form.divergenceIds.filter((id) => divergences.some((d) => d.id === id)).length}/${divergences.length} 연결`}>
            <fieldset className={styles.divs}>
              <legend className="sr-only">연결할 갈린 지점</legend>
              <ul className={styles.divList}>
                {divergences.map((d) => {
                  const id = `pick-${decision?.id ?? "new"}-${d.id}`;
                  return (
                    <li key={d.id} className={styles.divPick}>
                      <input
                        type="checkbox"
                        id={id}
                        checked={form.divergenceIds.includes(d.id)}
                        onChange={(e) => set("divergenceIds", e.target.checked ? [...form.divergenceIds, d.id] : form.divergenceIds.filter((x) => x !== d.id))}
                      />
                      <div className={styles.divPickBody}>
                        <label htmlFor={id}>{d.summary}</label>
                        <Meta items={[CATEGORY_LABEL[d.category], ROUTE_LABEL[d.route], d.evidenceChanged ? "근거 변경됨" : null]} />
                        {d.citations.length > 0 ? (
                          <CitationList label={`${d.summary} 근거`}>
                            {d.citations.map((r) => <CitationChip key={refKey(r)} citation={view.refIndex[refKey(r)]} />)}
                          </CitationList>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          </Collapsible>
        ) : null}

        <div className={styles.actionsRow}>
          <Button type="submit" icon={<Save size={14} aria-hidden="true" />} loading={busy === "save"} loadingLabel="저장 중" disabled={!!decision && !dirty && !decision.evidenceChanged && !staleBasis && decision.status === "draft"}>
            저장
          </Button>
          {/* 고쳐 쓰기를 닫으면 적던 내용을 버리고 저장된 초안 읽기로 돌아간다 */}
          {editing && decision?.status === "draft" && decision.statement.trim() && !decision.evidenceChanged && !staleBasis ? (
            <Button variant="ghost" onClick={cancelEdit}>{DECISION_TEXT.cancelEdit}</Button>
          ) : null}
          <span className={styles.muted}>{dirty ? "저장하지 않은 내용이 있습니다." : decision ? "저장됨" : ""}</span>
        </div>
      </form>}

      {liveMessage}
      {!editing ? approvePanel : null}
    </div>
  );
}

/** 승인: 사람이 누르는 주 버튼 하나(맨 앞, 체험 안내 "바로 가기"가 이 버튼에 포커스를 준다) + 고쳐 쓰기 + 상태 바꾸기 ⋯. 잠기면 이유 목록. */
function ApprovePanel({ decision, reasons, busy, confirming, setConfirming, onApprove, edit, statusMenu }: {
  decision: Decision; reasons: string[]; busy: boolean;
  confirming: boolean; setConfirming: (v: boolean) => void; onApprove: () => void;
  edit?: ReactNode; statusMenu?: ReactNode;
}) {
  const reasonId = `approve-reasons-${decision.id}`;
  const locked = reasons.length > 0;

  return (
    <div className={styles.approve} id={`decision-approve-${decision.id}`}>
      <div className={styles.actionsRow}>
        <Button variant="primary" icon={<Check size={16} aria-hidden="true" />} disabled={locked} aria-describedby={locked ? reasonId : undefined} onClick={() => setConfirming(true)}>
          {DECISION_TEXT.approve}
        </Button>
        {edit}
        {statusMenu}
      </div>
      {locked ? (
        <ul id={reasonId} className={styles.reasons} aria-label="승인할 수 없는 이유">
          {reasons.map((r) => <li key={r}>{r}</li>)}
        </ul>
      ) : null}
      <Dialog
        open={confirming}
        title={DECISION_TEXT.approveConfirmTitle}
        description={DECISION_TEXT.approveConfirmBody(decision.revision)}
        confirmLabel="승인"
        loading={busy}
        onConfirm={onApprove}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
