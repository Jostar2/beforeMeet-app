"use client";
// 결정 읽기(모두). 문서처럼 읽는다(ui-rules 12절).
// 승인 뒤: 세 덩어리가 먼저 읽힌다 — ① 승인 표시("승인됨 · BM-xxxx") + 결정 문장(그 화면의 승인된 결정이 하나이고 80자 이하면 28/700, 아니면 20/700)
//   ② 이유(길면 두 줄에서 접음) ③ 결정자·근거 한 줄("작성 AI 초안 → 확정 가람(PM) 승인 · 시각 · 판 1" + "근거 · 갈린 지점 n …", 누르면 인용).
//   결정 기록·후속 작업·이의는 그 아래 조용한 접힘(DecisionBlock이 둔다).
// 승인 전: "AI 초안 · 아직 확정 아님" Label → 결정 문장(20/25·600) → 이유(접지 않음) → 결정자·근거 → 결정 기록(펼친 채).
//   사람이 읽지 않은 내용을 승인하게 하지 않는다: AI가 쓴 칸은 모두 펼쳐 두고 승인 버튼은 그 아래에 둔다.
import { ArrowRight, BookOpen, CalendarDays, Check, ChevronRight, CircleCheck, FileText, GitPullRequest, Hash, MessageSquareWarning, RotateCcw, SlidersHorizontal, Sparkles, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode, Ref } from "react";
import { useEffect, useId, useRef, useState } from "react";
import type { Decision, Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { buildAgentContextMarkdown } from "../../agent-context";
import { preferToken } from "../../casebook/access";
import { casebookPath, cleanDisplayProse, formatDate, formatDateTime } from "../../format";
import { ApprovedMark } from "../../kit/ApprovedMark";
import { Button } from "../../kit/Button";
import { Label } from "../../kit/Label";
import { useOverflow } from "../../kit/useOverflow";
import { DECISION_ORIGIN_LABEL, DECISION_STATUS_LABEL, DECISION_TEXT } from "../../labels";
import { copySampleText } from "../../samples/sample-kits";
import type { People } from "../brief/shared";
import { basisSummary, DivergenceList } from "./DecisionBasis";
import { DecisionStatement } from "./DecisionStatement";
import { approvedStatementSize } from "./statement";
import styles from "./decisions.module.css";

/** 결정 경로: 작성(AI 초안·직접) → 사람의 확정. 승인 전이면 누가 승인할 차례인지, 반려·미룸이면 그 상태. */
export function DecisionTrail({ decision, people }: { decision: Decision; people: People }) {
  const d = decision;
  const approved = d.status === "approved";
  return (
    <ol className={styles.trail} aria-label="결정 경로">
      <li className={styles.trailStep}><span className={styles.trailKey}>작성</span>{DECISION_TEXT.trailOrigin[d.origin]}</li>
      <li className={[styles.trailStep, approved ? styles.trailDone : ""].filter(Boolean).join(" ")}>
        <ArrowRight size={14} className={styles.trailArrow} aria-hidden="true" />
        <span className={styles.trailKey}>확정</span>
        {approved ? (
          <span>
            <span className={styles.trailWho}>{people.short(d.ownerId)} 승인</span>
            {d.approvedAt ? <span className={styles.trailMeta}> · <time dateTime={d.approvedAt}>{formatDateTime(d.approvedAt)}</time></span> : null}
            <span className={styles.trailMeta}> · 판 {d.approvedRevision ?? d.revision}</span>
          </span>
        ) : (
          <span>
            {d.status === "draft" ? "승인 대기" : DECISION_STATUS_LABEL[d.status]}
            <span className={styles.trailMeta}> · 결정권자 {people.short(d.ownerId)} · 판 {d.revision}</span>
          </span>
        )}
      </li>
    </ol>
  );
}

/** 승인 전 결정의 상태 글자: 출처와 "아직 확정 아님"을 한 Label로(반려·미룸이면 그 상태). */
export function draftLabelText(d: Decision): string {
  if (d.status === "draft") return DECISION_TEXT.notFinal(DECISION_ORIGIN_LABEL[d.origin]);
  return DECISION_STATUS_LABEL[d.status];
}

/** 이유. clamp면 두 줄에서 접고 넘칠 때만 "이유 펼치기"(승인 뒤 읽기). 승인 전에는 접지 않는다. */
export function Rationale({ text, clamp, label }: { text: string; clamp: boolean; label: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const clamped = clamp && !open;
  const overflows = useOverflow(ref, clamped, text);
  return (
    <div className={styles.rationaleBlock}>
      <p ref={ref} id={id} className={[styles.rationale, clamped ? styles.rationaleClamped : ""].filter(Boolean).join(" ")}>
        <span className={styles.rationaleKey}>{DECISION_TEXT.reason}</span>{" "}{cleanDisplayProse(text)}
      </p>
      {clamp && (overflows || open) ? (
        <button type="button" className={styles.textLink} aria-expanded={open} aria-controls={id} aria-label={DECISION_TEXT.reasonToggle(label, open)} onClick={() => setOpen((v) => !v)}>
          {open ? DECISION_TEXT.reasonCollapse : DECISION_TEXT.reasonExpand}
        </button>
      ) : null}
    </div>
  );
}

/** 결정자·근거 한 줄: 결정 경로 + "근거 · 갈린 지점 n · 입장 카드 n"(누르면 아래에 갈린 지점 요지와 인용). */
export function DecisionFacts({ decision, linked, people, view }: { decision: Decision; linked: Divergence[]; people: People; view: MeetingView }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className={styles.facts}>
      <div className={styles.factsRow}>
        <DecisionTrail decision={decision} people={people} />
        {linked.length > 0 ? (
          <button type="button" className={styles.basisToggle} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}>
            <ChevronRight size={14} className={styles.basisChevron} aria-hidden="true" />
            <span className={styles.basisTitle}>{DECISION_TEXT.basisTitle}</span>
            <span> · </span>
            <span className={styles.trailMeta}>{basisSummary(linked, view.refIndex)}</span>
          </button>
        ) : null}
      </div>
      {linked.length > 0 ? (
        <div id={panelId} className={styles.basisPanel} hidden={!open}>
          <DivergenceList divergences={linked} view={view} />
        </div>
      ) : null}
    </div>
  );
}

/** 반대 의견·손해 보는 역할·확인 방법·재검토일·적용 조건·대체할 결정 노트 중 적은 칸. */
export function recordRows(d: Decision): [string, string][] {
  return ([
    ["반대 의견", d.dissent],
    ["손해 보는 역할", d.consequences],
    ["확인 방법", d.confirmation],
    ["재검토일", d.reviewAt ? formatDate(d.reviewAt) : null],
    ["적용 조건", d.appliesWhen],
  ] as [string, string | null][]).filter((r): r is [string, string] => !!r[1] && !!r[1].trim());
}

/** 결정 기록 앞에 두는 안건의 사실(E4 6차: 카드 머리의 맥락 줄을 여기로). [이름, 값] */
export type AgendaFact = [string, string];

const RECORD_ICONS: Record<string, typeof FileText> = {
  "안건": Hash,
  "되돌림": RotateCcw,
  "반대 의견": MessageSquareWarning,
  "손해 보는 역할": Users,
  "확인 방법": CircleCheck,
  "재검토일": CalendarDays,
  "적용 조건": SlidersHorizontal,
  "대체할 결정 노트": BookOpen,
};

/** 결정 기록 칸(안건의 사실 + 값이 있는 기록만). 비면 null. */
export function RecordRows({ decision, supersedesCode, facts = [] }: { decision: Decision; supersedesCode: string | null; facts?: readonly AgendaFact[] }): ReactNode {
  const rows = [...facts, ...recordRows(decision)];
  const hasSupersedes = !!(supersedesCode || decision.supersedes);
  if (rows.length === 0 && !hasSupersedes) return null;
  return (
    <dl className={styles.readList}>
      {rows.map(([label, value]) => {
        const Icon = RECORD_ICONS[label] ?? FileText;
        return (
          <div key={label} className={styles.readCard}>
            <dt className={styles.readTerm}>
              <Icon size={14} className={styles.readIcon} aria-hidden="true" />
              <span>{label}</span>
            </dt>
            <dd className={styles.readValue}>{value}</dd>
          </div>
        );
      })}
      {hasSupersedes ? (
        <div className={styles.readCard}>
          <dt className={styles.readTerm}>
            <BookOpen size={14} className={styles.readIcon} aria-hidden="true" />
            <span>대체할 결정 노트</span>
          </dt>
          <dd className={styles.readValue}>{supersedesCode ? <Link href={casebookPath(supersedesCode)} className={styles.code}>{supersedesCode}</Link> : "결정 노트 1건"}</dd>
        </div>
      ) : null}
    </dl>
  );
}

/**
 * 승인 뒤 접힌 "결정 기록" 줄의 요약: "판 n · 첫 항목 외 k". 항목은 접힘 안에 실제로 그리는 것(결정 경로 · 근거(연결한 갈린 지점이 있을 때) ·
 * 안건 사실 · 적은 기록 칸 · 대체할 결정 노트)이고 k는 그 수 - 1이다.
 */
export function recordSummary(decision: Decision, supersedesCode: string | null, facts: readonly AgendaFact[] = []): string {
  const names = [
    DECISION_TEXT.trailName,
    ...(decision.divergenceIds.length > 0 ? [DECISION_TEXT.basisTitle] : []),
    ...facts.map(([k]) => k),
    ...recordRows(decision).map(([k]) => k),
    ...(supersedesCode || decision.supersedes ? ["대체할 결정 노트"] : []),
  ];
  return `판 ${decision.approvedRevision ?? decision.revision} · ${names[0]}${names.length > 1 ? ` 외 ${names.length - 1}` : ""}`;
}

export function DecisionRead({ decision, divergences, people, view, token, agendaQuestion, code, supersedesCode, headingRef, approvedOnScreen, label, justApproved = false, afterStatement, facts = [], onOpenPr }: {
  decision: Decision;
  /** 이 안건의 수락된 갈린 지점·정렬 항목(연결한 것만 근거로 쓴다) */
  divergences: Divergence[];
  people: People;
  view: MeetingView;
  /** 현재 회의 참여 토큰(결정 노트 링크 이동 시 preferToken으로 우선 지정) */
  token?: string;
  /** 안건 질문 원문(에이전트 기준 마크다운에 사용) */
  agendaQuestion?: string;
  /** 승인된 결정의 결정 노트 코드(알면) */
  code?: string | null;
  supersedesCode: string | null;
  headingRef?: Ref<HTMLHeadingElement>;
  /** 이 화면(결정 탭)에 보이는 승인된 결정 수: 하나일 때만 28/700 */
  approvedOnScreen: number;
  /** 버튼 이름의 안건 구분(예: "안건 1") */
  label: string;
  /** 이 화면에서 방금 승인했으면 승인 표시가 "승인했습니다 · BM-xxxx"로 알린다(완료 줄을 따로 두지 않는다) */
  justApproved?: boolean;
  /** 결정 문장 바로 아래 한 줄(AI 초안을 만든 실행이 끝났을 때의 실행 줄). 결정 문장이 위로 올라온다. */
  afterStatement?: ReactNode;
  /** 결정 기록 앞에 두는 안건의 사실(안건 n · 되돌림) */
  facts?: readonly AgendaFact[];
  /** 실제 회의의 여는 사람·결정권자일 때 결정 단위 GitHub PR 대화상자를 연다 */
  onOpenPr?: () => void;
}) {
  const d = decision;
  const linked = divergences.filter((x) => d.divergenceIds.includes(x.id));
  const approved = d.status === "approved";
  const record = approved ? null : <RecordRows decision={d} supersedesCode={supersedesCode} facts={facts} />;
  const [agentCopied, setAgentCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  useEffect(() => {
    if (!agentCopied) return;
    const timer = window.setTimeout(() => setAgentCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [agentCopied]);

  async function copyAgentContext() {
    setCopyFailed(false);
    const md = buildAgentContextMarkdown({
      code,
      agendaQuestion: agendaQuestion ?? label,
      statement: d.statement,
      rationale: d.rationale,
      dissent: d.dissent,
      consequences: d.consequences,
      confirmation: d.confirmation,
      ownerLabel: people.short(d.ownerId),
      approvedAt: d.approvedAt,
    });
    const ok = await copySampleText(md);
    if (ok) setAgentCopied(true);
    else setCopyFailed(true);
  }

  return (
    <div className={styles.read}>
      <div className={styles.statementBlock}>
        {approved ? (
          <p className={styles.kicker}>
            <ApprovedMark
              code={code}
              href={code ? casebookPath(code) : undefined}
              onNavigate={token ? () => preferToken(token) : undefined}
              extra={d.evidenceChanged ? "근거 변경됨" : null}
              just={justApproved}
            />
            {/* 짧은 출처: 결정 경로는 접힌 "결정 기록" 안이라 AI가 확정하지 않았다는 것을 여기서 한 번 말한다 */}
            <span className={styles.originMeta}>{DECISION_TEXT.approvedOrigin[d.origin]}</span>
          </p>
        ) : (
          <p className={styles.kicker}><Label tone={d.status === "draft" ? "attention" : "neutral"}>{draftLabelText(d)}</Label></p>
        )}
        <DecisionStatement
          text={cleanDisplayProse(d.statement)}
          size={approved ? approvedStatementSize(d.statement, approvedOnScreen) : "draft"}
          headingRef={headingRef}
          label={`${label} 결정 문장`}
        />
        {approved ? (
          <p className={styles.approvedMeta}>
            <span className={styles.trailWho}>{people.short(d.ownerId)} 확정</span>
            {" "}<span aria-hidden="true" className={styles.metaDot}>·</span>{" "}
            <span className={styles.metaNum}>{`판 ${d.approvedRevision ?? d.revision}`}</span>
            {d.approvedAt ? (
              <>
                {" "}<span aria-hidden="true" className={styles.metaDot}>·</span>{" "}
                <time dateTime={d.approvedAt} className={styles.metaNum}>{formatDateTime(d.approvedAt)}</time>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      {afterStatement}
      {d.rationale.trim() ? <Rationale text={d.rationale} clamp={approved} label={label} /> : null}
      {approved ? (
        <div className={styles.approvedActions}>
          <Button
            size="sm"
            variant="secondary"
            icon={agentCopied ? <Check size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
            aria-label={agentCopied ? `${label} 에이전트 기준 복사됨` : `${label} 에이전트 기준 복사`}
            onClick={() => void copyAgentContext()}
          >
            {agentCopied ? "에이전트 기준 복사됨" : "에이전트 기준 복사"}
          </Button>
          {onOpenPr ? (
            <Button
              size="sm"
              variant="ghost"
              icon={<GitPullRequest size={14} aria-hidden="true" />}
              aria-label={`${label} GitHub PR 올리기`}
              onClick={onOpenPr}
            >
              GitHub PR 올리기
            </Button>
          ) : null}
          {copyFailed ? (
            <span className={styles.copyError}>클립보드 복사에 실패했습니다. 결정 노트 상세에서 Markdown을 내려받으세요.</span>
          ) : null}
          <span className="sr-only" role="status">{agentCopied ? "에이전트 기준을 클립보드에 복사했습니다." : ""}</span>
        </div>
      ) : null}
      {/* 승인 뒤: 결정 경로(판 n)·근거는 카드 아래 "결정 기록" 접힘 안(AgendaDecision). 승인 표시 + 결정 문장 + 결정 노트 코드만 먼저(E4 6차) */}
      {approved ? null : <DecisionFacts decision={d} linked={linked} people={people} view={view} />}
      {/* 승인 전: AI가 쓴 나머지 칸도 펼친 채(승인 버튼은 이 아래) */}
      {record ? (
        <section className={styles.recordOpen} aria-label={DECISION_TEXT.record}>
          <p className={styles.partName}><FileText size={13} aria-hidden="true" /><span>{DECISION_TEXT.record}</span></p>
          {record}
        </section>
      ) : null}
    </div>
  );
}
