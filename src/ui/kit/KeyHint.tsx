// 쓰임새: 키보드 단축키 표시(12px). 장식이므로 aria-keyshortcuts는 쓰는 쪽이 건다.
import styles from "./KeyHint.module.css";

/**
 * 키보드 단축키 표시. keys는 ["E"], ["Shift", "A"] 처럼. label을 주면 "E 수정 후 포함"처럼 옆에 붙인다.
 * 장식이므로 단축키 동작은 쓰는 쪽이 aria-keyshortcuts와 함께 건다.
 */
export function KeyHint({ keys, label }: { keys: string[]; label?: string }) {
  return (
    <span className={styles.hint}>
      {keys.map((k, i) => <kbd key={`${k}-${i}`} className={styles.key}>{k}</kbd>)}
      {label ? <span>{label}</span> : null}
    </span>
  );
}
