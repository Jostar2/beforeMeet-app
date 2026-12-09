// 쓰임새: 상태 5종(표현정확, 상대이해, 이의, 결정승인, 작업반영)의 Label. 종류마다 따로 둬 상태를 섞지 않는다(product.md).
// 모양은 Label 규격(높이 20, 12px/400, 테두리형). 보이는 글자는 값만("승인됨 BM-0001"), 상태 이름은 보조기기와 title로 준다.
// "없음"·"0"인 상태는 그리지 않는다(ui-rules 5절). 표 칸처럼 비우면 안 되는 자리는 showEmpty로 회색 글자를 보인다.
import type { ActionStatus, DecisionStatus } from "@/domain/types";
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
