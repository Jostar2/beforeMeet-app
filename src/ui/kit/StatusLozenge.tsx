// 쓰임새: 상태 5종(표현정확, 상대이해, 이의, 결정승인, 작업반영)의 Label. 종류마다 따로 둬 상태를 섞지 않는다(product.md).
// 모양은 Label 규격(높이 20, 12px/400, 테두리형). 보이는 글자는 값만("승인됨 BM-0001"), 상태 이름은 보조기기와 title로 준다.
// "없음"·"0"인 상태는 그리지 않는다(ui-rules 5절). 표 칸처럼 비우면 안 되는 자리는 showEmpty로 회색 글자를 보인다.
import type { ActionStatus, DecisionStatus, ParaphraseStatus } from "@/domain/types";
import { Label, type LabelTone } from "./Label";
import styles from "./Label.module.css";

function Lozenge({ tone, name, value, title }: { tone: LabelTone; name: string; value: string; title?: string }) {
  return (
    <Label tone={tone} title={title ? `${name}: ${title}` : name}>
      <span className="sr-only">{name}: </span>
      {value}
    </Label>
  );
}

/** 값이 없는 상태. showEmpty일 때만 회색 글자로(Label 아님). */
function Empty({ name, value, show }: { name: string; value: string; show?: boolean }) {
  if (!show) return null;
  return (
    <span className={styles.quiet}>
      <span className="sr-only">{name}: </span>
      {value}
    </span>
  );
}

/**
 * 표현정확: 본인이 카드 문장을 확정했는지. 카드는 본인 확정으로만 생기므로 보통 confirmed이고,
 * 확정은 출처 메타 줄("· 본인 확정 · 이름 · 시각")이 이미 말하므로 따로 그리지 않는다. 제출 전·철회만 보인다.
 */
export function ExpressionStatus({ state, showEmpty }: { state: "confirmed" | "draft" | "withdrawn"; showEmpty?: boolean }) {
  const name = "표현정확";
  if (state === "confirmed") return <Empty name={name} value="본인 확정" show={showEmpty} />;
  return <Lozenge tone="neutral" name={name} value={state === "draft" ? "제출 전" : "철회"} title="본인이 이 문장을 자기 입장으로 확정했는지" />;
}

/** 상대이해: 다른 사람이 바꿔 말한 것을 카드 주인이 맞다고 확인했는지. none = 아직 바꿔 말한 사람이 없음(그리지 않음). */
export function UnderstandingStatus({ state, count, showEmpty }: { state: ParaphraseStatus | "none"; count?: number; showEmpty?: boolean }) {
  const name = "상대이해";
  if (state === "none") return <Empty name={name} value="없음" show={showEmpty} />;
  const map = {
    confirmed: { tone: "success", value: "확인됨" },
    pending: { tone: "neutral", value: "확인 대기" },
    rejected: { tone: "attention", value: "거절됨" },
    stale: { tone: "attention", value: "카드 바뀜" },
  } as const;
  const m = map[state];
  const value = count && count > 1 ? `${m.value} ${count}` : m.value;
  return <Lozenge tone={m.tone} name={name} value={`바꿔 말하기 ${value}`} title="다른 사람이 바꿔 말한 것을 카드 주인이 맞다고 확인했는지" />;
}

/** 이의: 열린 이의 수. 열린 것이 있을 때만 Label. 0이면 그리지 않고, 해결된 것만 있으면 "이의 모두 해결". */
export function ConcernStatus({ open, resolved = 0, showEmpty }: { open: number; resolved?: number; showEmpty?: boolean }) {
  const name = "이의";
  if (open > 0) return <Lozenge tone="danger" name={name} value={`이의 ${open}`} title={`열린 이의 ${open}개`} />;
  if (resolved > 0) return <Empty name={name} value="이의 모두 해결" show />;
  return <Empty name={name} value="없음" show={showEmpty} />;
}

/** 결정승인: 결정권자가 승인했는지. 승인 뒤 근거가 바뀌면 함께 알린다(판례 내용은 그대로). */
export function ApprovalStatus({ status, evidenceChanged, code, showEmpty }: { status: DecisionStatus | "none"; evidenceChanged?: boolean; code?: string | null; showEmpty?: boolean }) {
  const name = "결정승인";
  if (status === "none") return <Empty name={name} value="결정 없음" show={showEmpty} />;
  const map = {
    approved: { tone: "success", value: code ? `승인됨 ${code}` : "승인됨" },
    draft: { tone: "neutral", value: "승인 전" },
    rejected: { tone: "neutral", value: "반려" },
    postponed: { tone: "attention", value: "미룸" },
  } as const;
  const m = map[status];
  const value = evidenceChanged ? `${m.value} · 근거 변경됨` : m.value;
  return <Lozenge tone={evidenceChanged && status !== "approved" ? "attention" : m.tone} name={name} value={value} />;
}

/** 작업반영: 후속 작업을 담당자가 반영하고 링크를 남겼는지. 여러 개면 reflected/total. 작업이 없으면 그리지 않는다. */
export function ReflectionStatus(props: ({ status: ActionStatus } | { reflected: number; total: number }) & { showEmpty?: boolean }) {
  const name = "작업반영";
  if ("total" in props) {
    if (props.total === 0) return <Empty name={name} value="작업 없음" show={props.showEmpty} />;
    const done = props.reflected === props.total;
    return <Lozenge tone={done ? "success" : "neutral"} name={name} value={`반영 ${props.reflected}/${props.total}`} />;
  }
  const map = {
    reflected: { tone: "success", value: "반영함" },
    accepted: { tone: "neutral", value: "수락, 반영 전" },
    proposed: { tone: "neutral", value: "수락 전" },
  } as const;
  const m = map[props.status];
  return <Lozenge tone={m.tone} name={name} value={m.value} />;
}
