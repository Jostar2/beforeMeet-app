// 쓰임새: 체험 모드 띠. 테스트 모드 띠와 같은 자리(AppShell 맨 위)에 그린다. 둘 다 켜지면 둘 다 보인다.
// 작업공간(뷰 demo)과, 체험 링크로 연 판례집·판례 화면(저장된 링크의 보관 기한)이 쓴다. 문장은 받은 값만 쓴다.
// E4 6차: 띠는 한 줄("체험 모드 · 합성 예시 회의입니다.")만 보인다. 설명(미리 준비한 예시)과 보관 기한은 그 글자의 툴팁(키보드 포커스로도 열림)에 둔다.
import { Info } from "lucide-react";
import { formatMonthDay } from "../format";
import { TooltipText } from "../kit/Tooltip";
import { DEMO_TEXT } from "../labels";
import styles from "./DemoBanner.module.css";

/** compact는 예전 호출과 맞추려고 남긴다(이제 설명은 늘 툴팁이라 쓰지 않는다). */
export function DemoBanner({ expiresAt, title = DEMO_TEXT.bannerTitle, detail }: { expiresAt: string | null; title?: string; detail: string; compact?: boolean }) {
  const until = expiresAt ? formatMonthDay(expiresAt) : "";
  const more = [detail, until ? DEMO_TEXT.keepUntil(until) : ""].filter(Boolean).join(" ");
  return (
    <div className={styles.banner} role="note" aria-label={DEMO_TEXT.bannerLabel}>
      <Info size={15} aria-hidden="true" className={styles.icon} />
      <p className={styles.text}>
        <TooltipText title={more}><strong>{title}</strong></TooltipText>
      </p>
    </div>
  );
}
