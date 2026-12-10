// 쓰임새: 역할 머리글자 원(ui-rules 10절 "역할 톤과 역할 카드"). 바탕은 역할 톤, 글자는 흰색(4.5:1 이상).
// 색만으로 구분하지 않는다: 원 안에 머리글자를 두고, 옆에 역할·이름이 없으면 label로 "역할 · 이름"을 읽힌다.
// 쓰는 쪽 주의(ui-rules 10절): tone은 rolePerson(view, id)로만 얻는다. 토큰은 상태 Label이 아니며 ui:audit도 Label 수에서 뺀다.
import Image from "next/image";
import type { RoleTone } from "../role";
import styles from "./RoleToken.module.css";

export interface RoleTokenProps {
  tone: RoleTone;
  /** 머리글자(role.ts roleInitial) */
  initial: string;
  /** 프로필 이미지 경로(있으면 원형 프로필 사진을 그리고, 없으면 머리글자를 그린다) */
  avatarSrc?: string;
  /** sm 24px, md 32px */
  size?: "sm" | "md";
  /** 보조기기용 "역할 · 이름"(ROLE_TEXT.tokenLabel). 옆에 역할·이름 글자가 함께 있으면 비워 둔다(장식으로 숨긴다). */
  label?: string;
  /** 속이 빈 원(역할 톤 테두리 + 톤 글자). 아직 내지 않은 사람처럼 "없음"을 채움과 구분할 때. */
  hollow?: boolean;
  className?: string;
}

export function RoleToken({ tone, initial, avatarSrc, size = "md", label, hollow = false, className }: RoleTokenProps) {
  const cls = [
    styles.token,
    size === "sm" ? styles.sm : styles.md,
    hollow ? styles.hollow : "",
    avatarSrc ? styles.hasAvatar : "",
    className ?? "",
  ].filter(Boolean).join(" ");
  const inner = avatarSrc
    ? <Image src={avatarSrc} alt="" width={64} height={64} unoptimized className={styles.avatarImg} />
    : initial;
  return label
    ? <span className={cls} data-role-tone={tone} role="img" aria-label={label}>{inner}</span>
    : <span className={cls} data-role-tone={tone} aria-hidden="true">{inner}</span>;
}
