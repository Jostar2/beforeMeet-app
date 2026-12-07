// 쓰임새: 체험 모드 띠. 테스트 모드 띠와 같은 자리(AppShell 맨 위)에 그린다. 둘 다 켜지면 둘 다 보인다.
// 작업공간(뷰 demo)과, 체험 링크로 연 판례집·판례 화면(저장된 링크의 보관 기한)이 쓴다. 문장은 받은 값만 쓴다.
import { Info } from "lucide-react";
import { formatMonthDay } from "../format";
import { DEMO_TEXT } from "../labels";
import styles from "./DemoBanner.module.css";

/**
 * compact: 540px 이하에서 설명 문장을 숨긴다(작업공간). 제목 문장에 "합성 예시"가 있을 때만 쓴다.
 * 판례집 목록 띠는 "합성 예시"가 설명에만 있어 compact를 쓰지 않는다.
 */
export function DemoBanner({ expiresAt, title = DEMO_TEXT.bannerTitle, detail, compact = false }: { expiresAt: string | null; title?: string; detail: string; compact?: boolean }) {
  const until = expiresAt ? formatMonthDay(expiresAt) : "";
  return (
    <div className={styles.banner} role="note" aria-label={DEMO_TEXT.bannerLabel}>
      <Info size={15} aria-hidden="true" className={styles.icon} />
      <p className={styles.text}>
        <strong>{title}</strong>{" "}
        <span className={compact ? styles.detail : undefined}>{detail}</span>
        {until ? <span className={styles.until}>{" "}{DEMO_TEXT.keepUntil(until)}</span> : null}
      </p>
    </div>
  );
}
