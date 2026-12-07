// 쓰임새: 체험 모드 띠. 테스트 모드 띠와 같은 자리(AppShell 맨 위)에 그린다. 둘 다 켜지면 둘 다 보인다.
// 작업공간(뷰 demo)과, 체험 링크로 연 판례집·판례 화면(저장된 링크의 보관 기한)이 쓴다. 문장은 받은 값만 쓴다.
import { Info } from "lucide-react";
import { formatMonthDay } from "../format";
import { DEMO_TEXT } from "../labels";
import styles from "./DemoBanner.module.css";

export function DemoBanner({ expiresAt, title = DEMO_TEXT.bannerTitle, detail }: { expiresAt: string | null; title?: string; detail: string }) {
  const until = expiresAt ? formatMonthDay(expiresAt) : "";
  return (
    <div className={styles.banner} role="note" aria-label={DEMO_TEXT.bannerLabel}>
      <Info size={15} aria-hidden="true" className={styles.icon} />
      <p className={styles.text}>
        <strong>{title}</strong>{" "}
        <span className={styles.detail}>{detail}</span>
        {until ? <span className={styles.until}>{" "}{DEMO_TEXT.keepUntil(until)}</span> : null}
      </p>
    </div>
  );
}
