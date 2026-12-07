// 쓰임새: 체험 회의의 합성 참석자 이름 옆 "합성 예시" 표시(product.md "혼자 체험"). 이름이 나오는 모든 곳이 이 부품 하나를 쓴다.
// Label(상태 글자)이 아니라 이름에 붙는 글자다: 상자·배경 없이 12px 글자로만 그려 상태 Label 수에 더하지 않는다.
// 기본은 이름 바로 뒤 괄호("나래 (합성 예시)"): " · "로 이은 이름 목록·메타 줄에서 구분자와 섞이지 않게 한다.
import { DEMO_TEXT } from "../labels";
import styles from "./SyntheticMark.module.css";

export interface SyntheticMarkProps {
  /** 괄호 없이 글자만(Meta 항목처럼 이미 따로 떨어진 자리). */
  bare?: boolean;
  /** 이름 목록 끝에 한 번만 붙일 때("(모두 합성 예시)"). */
  all?: boolean;
}

export function SyntheticMark({ bare = false, all = false }: SyntheticMarkProps) {
  const text = all ? DEMO_TEXT.syntheticAll : DEMO_TEXT.synthetic;
  return <span className={styles.mark}>{bare ? text : ` (${text})`}</span>;
}
