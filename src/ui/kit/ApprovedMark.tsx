// 쓰임새: 승인 표시(허용 시각 요소 "승인 표시: 체크·선형"). 선형 체크 아이콘 + "승인됨 · BM-0001" 글자. 3D 도장·채운 도장은 쓰지 않는다.
// 결정 노트 코드는 결정 노트 상세로 가는 링크. 상태 이름("결정승인")은 낭독기용 글자로 준다(색만으로 구분하지 않는다).
// 승인한 바로 그 순간(just)에는 "승인했습니다 · BM-0001"로 그리고 낭독기에 알린다(role="status"). 따로 완료 줄을 두지 않는다.
import { Check } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./ApprovedMark.module.css";

export interface ApprovedMarkProps {
  /** 결정 노트 코드(있으면 링크). 아직 모르면 "승인됨"만. */
  code?: string | null;
  href?: string;
  /** 코드 링크를 누를 때 호출(예: 현재 회의 토큰을 preferToken으로 우선 지정) */
  onNavigate?: () => void;
  /** 코드 뒤에 덧붙일 짧은 글(예: "근거 변경됨") */
  extra?: ReactNode;
  className?: string;
  /** 방금 이 화면에서 승인했으면: "승인했습니다"로 쓰고 낭독기에 알린다 */
  just?: boolean;
}

export function ApprovedMark({ code, href, onNavigate, extra, className, just = false }: ApprovedMarkProps) {
  return (
    <span className={[styles.mark, className ?? ""].filter(Boolean).join(" ")} role={just ? "status" : undefined}>
      <Check size={16} strokeWidth={2.25} className={styles.icon} aria-hidden="true" />
      <span className="sr-only">결정승인: </span>
      <span className={styles.text}>{just ? "승인했습니다" : "승인됨"}</span>
      {code ? (
        <>
          {" "}<span aria-hidden="true" className={styles.sep}>·</span>{" "}
          {href ? <Link href={href} className={styles.code} onClick={onNavigate}>{code}</Link> : <span className={styles.code}>{code}</span>}
        </>
      ) : null}
      {extra ? <span className={styles.extra}>{extra}</span> : null}
    </span>
  );
}
