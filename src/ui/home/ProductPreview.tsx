// 첫 방문 홈의 제품 미리보기(합성 예시). 장식 그림 대신 실제 화면 부품으로 공개 전 "잠김"과 공개 뒤 갈린 지점을 정적으로 보인다.
// 공개 전: 개요의 공개 전 현황과 같은 LockBoard(행). 공개 뒤: 사례의 답 표와 같은 모양(cases.module.css)과 "갈림" Label.
// 모든 값은 아래 정적 예시다(서버 모듈·실제 회의를 읽지 않는다). 화면에 "합성 예시"로 표시한다.
import { Lock, LockOpen } from "lucide-react";
import { DEMO_TEXT, LOCK_TEXT } from "../labels";
import { Label } from "../kit/Label";
import { LockBoard } from "../workspace/cases/LockBoard";
import type { LockEntry } from "../workspace/cases/model";
import caseStyles from "../workspace/cases/cases.module.css";
import styles from "./ProductPreview.module.css";

const LOCK_ENTRIES: LockEntry[] = [
  { id: "design", name: "나래", roleLabel: "디자인", done: true },
  { id: "backend", name: "다온", roleLabel: "백엔드", done: true },
  { id: "cs", name: "라온", roleLabel: "CS 운영", done: true },
  { id: "pm", name: "체험자", roleLabel: "기획(PM)", done: false },
];

const ANSWERS: { role: string; name: string; answer: string; split: boolean }[] = [
  { role: "디자인", name: "나래", answer: "'결제 확인 중' 화면을 띄우고 다시 결제 버튼은 숨긴다.", split: true },
  { role: "백엔드", name: "다온", answer: "30초까지 기다리고, 다시 결제는 같은 주문 키로만 받는다.", split: true },
  { role: "CS 운영", name: "라온", answer: "'실패' 대신 확인되면 알려 드린다고 안내한다.", split: false },
];

const QUESTION = "12초째 결제 응답이 없을 때 화면에는 무엇이 보여야 하나?";
const SPLIT_SUMMARY = "다시 결제 버튼을 숨길지, 같은 주문 키로 받아 줄지가 갈립니다.";

export function ProductPreview() {
  return (
    <figure className={styles.preview} aria-labelledby="home-preview-caption">
      <figcaption id="home-preview-caption" className={styles.caption}>
        <strong>{DEMO_TEXT.synthetic}</strong>
        <span aria-hidden="true"> · </span>
        <span className="sr-only">, </span>
        {DEMO_TEXT.previewCaption}
      </figcaption>
      <div className={styles.card}>
        <p className={styles.kicker}><Lock size={14} aria-hidden="true" />{DEMO_TEXT.previewLockTitle}</p>
        <LockBoard variant="row" entries={LOCK_ENTRIES} noun="답" title={QUESTION} />
        <p className={styles.note}>{LOCK_TEXT.peerNote}</p>
      </div>
      <div className={styles.card}>
        <p className={styles.kicker}><LockOpen size={14} aria-hidden="true" />{DEMO_TEXT.previewRevealTitle}</p>
        <p className={styles.split}><Label tone="accent">갈림</Label><span>{SPLIT_SUMMARY}</span></p>
        <div className={caseStyles.answers}>
          <table className={caseStyles.table} aria-label={DEMO_TEXT.previewTableLabel}>
            <thead>
              <tr>
                {ANSWERS.map((a) => (
                  <th key={a.role} scope="col" className={a.split ? caseStyles.splitCell : undefined}>
                    {a.role} <span>· {a.name}</span>
                    {a.split ? <em className={caseStyles.splitMark}>갈림</em> : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {ANSWERS.map((a) => (
                  <td key={a.role} className={a.split ? caseStyles.splitCell : undefined}>
                    <div className={caseStyles.cell}>
                      <p className={caseStyles.cellWho}>
                        {a.role} <span>· {a.name}</span>
                        {a.split ? <em className={caseStyles.splitMark}>갈림</em> : null}
                      </p>
                      <p className={[caseStyles.answerText, a.split ? caseStyles.splitAnswer : "", styles.answer].filter(Boolean).join(" ")}>{a.answer}</p>
                    </div>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </figure>
  );
}
