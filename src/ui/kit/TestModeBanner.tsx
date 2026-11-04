// 쓰임새: 고정 AI 응답 테스트 모드 띠. 모든 화면 맨 위에 고정(AppShell이 그린다).
import { FlaskConical } from "lucide-react";
import styles from "./TestModeBanner.module.css";

/** 고정 AI 응답이 켜져 있으면 모든 화면 맨 위에 고정한다(docs/spec/ai.md). AppShell이 그린다. */
export function TestModeBanner() {
  return (
    <div className={styles.banner} role="note" aria-label="테스트 모드">
      <FlaskConical size={15} aria-hidden="true" />
      <strong>테스트 모드: 고정 AI 응답</strong>
      <span className={styles.detail}>실제 AI를 부르지 않고 미리 정한 응답을 씁니다.</span>
    </div>
  );
}
