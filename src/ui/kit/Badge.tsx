// 쓰임새: 옛 이름. 새 코드는 Label을 쓴다. 모양은 Label과 같다(높이 20, 12px/400, 테두리형).
import type { ReactNode } from "react";
import { Label, type LabelTone } from "./Label";

export type BadgeTone = "neutral" | "info" | "warn" | "danger" | "success" | "coral";

const TONE: Record<BadgeTone, LabelTone> = {
  neutral: "neutral",
  info: "accent",
  warn: "attention",
  danger: "danger",
  success: "success",
  coral: "human",
};

export interface BadgeProps {
  tone?: BadgeTone;
  /** 배지는 항상 글자를 가진다(색만으로 구분하지 않는다). */
  children: string | number | (string | number)[];
  icon?: ReactNode;
  /** 마우스를 올렸을 때·보조기기에 줄 긴 설명 */
  title?: string;
  /** 옛 속성. Label은 원래 테두리형이라 모양이 같다. */
  outline?: boolean;
  className?: string;
}

export function Badge({ tone = "neutral", children, icon, title, className }: BadgeProps) {
  return <Label tone={TONE[tone]} icon={icon} title={title} className={className}>{children}</Label>;
}
