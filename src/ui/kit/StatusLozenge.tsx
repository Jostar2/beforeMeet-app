// 상태 배지 5종. 서로 다른 상태를 섞지 않도록(product.md "상태를 섞지 않는다") 종류마다 따로 둔다.
// 각 배지는 상태 이름("표현정확" 등)과 값을 함께 글자로 보인다.
import { CircleAlert, GitCommitHorizontal, MessagesSquare, PenLine, Stamp } from "lucide-react";
import type { ReactNode } from "react";
import type { ActionStatus, DecisionStatus, ParaphraseStatus } from "@/domain/types";
import { Badge, type BadgeTone } from "./Badge";

const ICON_SIZE = 12;

function Lozenge({ tone, icon, name, value, title }: { tone: BadgeTone; icon: ReactNode; name: string; value: string; title?: string }) {
  return <Badge tone={tone} icon={icon} title={title}>{`${name} · ${value}`}</Badge>;
}

/** 표현정확: 본인이 카드 문장을 확정했는지. 카드는 본인 확정으로만 생기므로 보통 confirmed. */
export function ExpressionStatus({ state }: { state: "confirmed" | "draft" | "withdrawn" }) {
  const map = {
    confirmed: { tone: "success", value: "본인 확정" },
    draft: { tone: "neutral", value: "제출 전" },
    withdrawn: { tone: "neutral", value: "철회" },
  } as const;
  const m = map[state];
  return <Lozenge tone={m.tone} icon={<PenLine size={ICON_SIZE} aria-hidden="true" />} name="표현정확" value={m.value} title="본인이 이 문장을 자기 입장으로 확정했는지" />;
}

/** 상대이해: 다른 사람이 바꿔 말한 것을 카드 주인이 맞다고 확인했는지. none = 아직 바꿔 말한 사람이 없음. */
export function UnderstandingStatus({ state, count }: { state: ParaphraseStatus | "none"; count?: number }) {
  const map = {
    confirmed: { tone: "success", value: "확인됨" },
    pending: { tone: "info", value: "확인 대기" },
    rejected: { tone: "warn", value: "거절됨" },
    stale: { tone: "warn", value: "카드 바뀜" },
    none: { tone: "neutral", value: "없음" },
  } as const;
  const m = map[state];
  const value = count && count > 1 ? `${m.value} ${count}` : m.value;
  return <Lozenge tone={m.tone} icon={<MessagesSquare size={ICON_SIZE} aria-hidden="true" />} name="상대이해" value={value} title="다른 사람이 바꿔 말한 것을 카드 주인이 맞다고 확인했는지" />;
}

/** 이의: 열린 이의 수. 0이고 해결된 것이 있으면 "모두 해결". */
export function ConcernStatus({ open, resolved = 0 }: { open: number; resolved?: number }) {
  if (open > 0) return <Lozenge tone="danger" icon={<CircleAlert size={ICON_SIZE} aria-hidden="true" />} name="이의" value={`열림 ${open}`} />;
  return <Lozenge tone={resolved > 0 ? "success" : "neutral"} icon={<CircleAlert size={ICON_SIZE} aria-hidden="true" />} name="이의" value={resolved > 0 ? "모두 해결" : "없음"} />;
}

/** 결정승인: 결정권자가 승인했는지. 승인 뒤 근거가 바뀌면 함께 알린다(판례 내용은 그대로). */
export function ApprovalStatus({ status, evidenceChanged, code }: { status: DecisionStatus | "none"; evidenceChanged?: boolean; code?: string | null }) {
  const map = {
    approved: { tone: "success", value: code ? `승인됨 ${code}` : "승인됨" },
    draft: { tone: "info", value: "승인 전" },
    rejected: { tone: "neutral", value: "반려" },
    postponed: { tone: "warn", value: "미룸" },
    none: { tone: "neutral", value: "결정 없음" },
  } as const;
  const m = map[status];
  const value = evidenceChanged ? `${m.value} · 근거 변경됨` : m.value;
  return <Lozenge tone={evidenceChanged && status !== "approved" ? "warn" : m.tone} icon={<Stamp size={ICON_SIZE} aria-hidden="true" />} name="결정승인" value={value} />;
}

/** 작업반영: 후속 작업을 담당자가 반영하고 링크를 남겼는지. 여러 개면 reflected/total. */
export function ReflectionStatus(props: { status: ActionStatus } | { reflected: number; total: number }) {
  const icon = <GitCommitHorizontal size={ICON_SIZE} aria-hidden="true" />;
  if ("total" in props) {
    const done = props.total > 0 && props.reflected === props.total;
    return <Lozenge tone={done ? "success" : props.total === 0 ? "neutral" : "info"} icon={icon} name="작업반영" value={props.total === 0 ? "작업 없음" : `${props.reflected}/${props.total}`} />;
  }
  const map = {
    reflected: { tone: "success", value: "반영함" },
    accepted: { tone: "info", value: "수락, 반영 전" },
    proposed: { tone: "neutral", value: "수락 전" },
  } as const;
  const m = map[props.status];
  return <Lozenge tone={m.tone} icon={icon} name="작업반영" value={m.value} />;
}
