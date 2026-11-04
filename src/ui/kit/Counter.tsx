// 쓰임새: 탭·제목 옆 숫자(할 일 수, 남은 후보 수). 0이거나 없으면 그리지 않는다(ui-rules 5절).
import styles from "./Counter.module.css";

export function Counter({ count, label }: { count: number | null | undefined; /** 보조기기용 설명(예: "내 할 일 3개") */ label?: string }) {
  if (!count) return null;
  return (
    <span className={styles.counter}>
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{label ?? `${count}개`}</span>
    </span>
  );
}
