// 쓰임새: 역할 머리글자 원(ui-rules 10절 "역할 톤과 역할 카드"). 바탕은 역할 톤, 글자는 흰색(4.5:1 이상).
// 색만으로 구분하지 않는다: 원 안에 머리글자를 두고, 옆에 역할·이름이 없으면 label로 "역할 · 이름"을 읽힌다.
// 쓰는 쪽 주의(ui-rules 10절): tone은 rolePerson(view, id)로만 얻는다. 토큰은 상태 Label이 아니며 ui:audit도 Label 수에서 뺀다.
import type { RoleTone } from "../role";
import styles from "./RoleToken.module.css";

export interface RoleTokenProps {
  tone: RoleTone;
  /** 머리글자(role.ts roleInitial) */
  initial: string;
  /** sm 24px, md 32px */
  size?: "sm" | "md";
  /** 보조기기용 "역할 · 이름"(ROLE_TEXT.tokenLabel). 옆에 역할·이름 글자가 함께 있으면 비워 둔다(장식으로 숨긴다). */
  label?: string;
  className?: string;
}

export function RoleToken({ tone, initial, size = "md", label, className }: RoleTokenProps) {
  const cls = [styles.token, size === "sm" ? styles.sm : styles.md, className ?? ""].filter(Boolean).join(" ");
  return label
    ? <span className={cls} data-role-tone={tone} role="img" aria-label={label}>{initial}</span>
    : <span className={cls} data-role-tone={tone} aria-hidden="true">{initial}</span>;
}
