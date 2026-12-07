// 첫 방문 홈의 제품 미리보기(합성 예시). 장식 그림 대신 실제 화면 부품으로 공개 전 "잠김"과 공개 뒤 갈린 지점을 정적으로 보인다.
// 공개 전: 개요의 공개 전 현황과 같은 LockBoard(행). 공개 뒤: 사례의 답 표와 같은 모양(cases.module.css)과 "갈림" Label.
// 모든 값은 labels.ts의 정적 예시다(서버 모듈·실제 회의·체험 대본을 읽지 않는다). 화면에 "합성 예시"로 표시한다.
import { LockOpen } from "lucide-react";
import { DEMO_TEXT, LOCK_TEXT } from "../labels";
import { Label } from "../kit/Label";
import { LockBoard } from "../workspace/cases/LockBoard";
import type { LockEntry } from "../workspace/cases/model";
import caseStyles from "../workspace/cases/cases.module.css";
import styles from "./ProductPreview.module.css";

// 체험 대본과 다른 주제다(체험의 공개 순간을 미리 보여 주지 않는다). 문구는 labels.ts DEMO_TEXT 한 곳.
const PEOPLE = DEMO_TEXT.previewPeople;
const LOCK_ENTRIES: LockEntry[] = [
  ...PEOPLE.map((p) => ({ id: p.id, name: p.name, roleLabel: p.roleLabel, done: true })),
  { ...DEMO_TEXT.previewMe, done: false },
];
const ANSWERS = PEOPLE.map((p) => ({ role: p.roleLabel, name: p.name, answer: p.answer, split: p.split }));
const QUESTION = DEMO_TEXT.previewQuestion;
const SPLIT_SUMMARY = DEMO_TEXT.previewSplit;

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
        <p className={styles.kicker}>{DEMO_TEXT.previewLockTitle}</p>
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
