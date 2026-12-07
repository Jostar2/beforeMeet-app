// 쓰임새: 탭·제목 옆 숫자(할 일 수, 남은 후보 수). 0이거나 없으면 그리지 않는다(ui-rules 5절).
// 100 이상은 "99+"로 보이고 보조기기에는 정확한 수를 읽는다. data-digits(보이는 글자 수)로 탭이 숫자 자리 폭을 맞춘다.
import styles from "./Counter.module.css";

export function Counter({ count, label }: { count: number | null | undefined; /** 보조기기용 설명(예: "내 할 일 3개") */ label?: string }) {
  if (!count) return null;
  const shown = count > 99 ? "99+" : String(count);
  return (
    <span className={styles.counter} data-digits={shown.length}>
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">{label ?? `${count}개`}</span>
    </span>
  );
}
