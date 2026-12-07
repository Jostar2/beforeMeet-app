// 쓰임새: 체험 회의 띠. 테스트 모드 띠와 같은 자리(AppShell 맨 위)에 그린다. 둘 다 켜지면 둘 다 보인다.
// 문장은 뷰 demo의 값만 쓴다(합성 참석자 수, 정리 예정 시각).
import { Info } from "lucide-react";
import type { DemoView } from "@/domain/view-types";
import { formatMonthDay } from "../format";
import { DEMO_TEXT } from "../labels";
import styles from "./DemoBanner.module.css";

export function DemoBanner({ demo }: { demo: DemoView }) {
  const until = formatMonthDay(demo.expiresAt);
  return (
    <div className={styles.banner} role="note" aria-label={DEMO_TEXT.bannerLabel}>
      <Info size={15} aria-hidden="true" className={styles.icon} />
      <p className={styles.text}>
        <strong>{DEMO_TEXT.bannerTitle}</strong>{" "}
        <span>{DEMO_TEXT.bannerDetail(demo.syntheticParticipantIds.length)}</span>
        {until ? <span className={styles.until}><span aria-hidden="true"> · </span>{DEMO_TEXT.keepUntil(until)}</span> : null}
      </p>
    </div>
  );
}
