// 첫 방문 홈의 제품 미리보기(합성 예시). 장식 그림 대신 실제 화면 부품으로 공개 전 "잠김"과 공개 뒤 갈린 지점을 정적으로 보인다.
// 공개 전: 개요의 공개 전 현황과 같은 LockBoard(행). 공개 뒤: 사례 탭과 같은 역할 카드 줄(RoleCardRow·RoleCard)과 "갈림" 표시.
// 모든 값은 labels.ts의 정적 예시다(서버 모듈·실제 회의·체험 대본을 읽지 않는다). 화면에 "합성 예시"로 표시한다.
// 상자 깊이: 소개 면(깊이 1) 안이라 역할 카드(깊이 2)는 흰 카드 상자로 다시 감싸지 않고 들어간 바탕 위에 바로 둔다.
import { LockOpen } from "lucide-react";
import { DEMO_TEXT, LOCK_TEXT } from "../labels";
import { Label } from "../kit/Label";
import { RoleCard, RoleCardRow } from "../kit/RoleCard";
import { roleInitial, roleTone } from "../role";
import { LockBoard } from "../workspace/cases/LockBoard";
import type { LockEntry } from "../workspace/cases/model";
import styles from "./ProductPreview.module.css";

// 체험 대본과 다른 주제다(체험의 공개 순간을 미리 보여 주지 않는다). 문구는 labels.ts DEMO_TEXT 한 곳.
const PEOPLE = DEMO_TEXT.previewPeople;
// 역할 톤은 미리보기의 참석자 순서(합성 셋, 그다음 나)로 배정한다(제품 화면과 같은 규칙).
const ORDER = [...PEOPLE.map((p) => ({ id: p.id })), { id: DEMO_TEXT.previewMe.id }];
const LOCK_ENTRIES: LockEntry[] = [
  ...PEOPLE.map((p) => ({ id: p.id, name: p.name, roleLabel: p.roleLabel, done: true, tone: roleTone(ORDER, p.id) })),
  { ...DEMO_TEXT.previewMe, done: false, tone: roleTone(ORDER, DEMO_TEXT.previewMe.id) },
];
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
        {/* 질문은 카드 폭 전체 한 줄로 먼저(E4 4차): 상태판 머리 옆에 두면 좁은 칸에서 두 줄로 걸려 "3/4"와 줄이 맞지 않았다. */}
        <p className={styles.question}>{QUESTION}</p>
        <LockBoard variant="row" entries={LOCK_ENTRIES} noun="답" />
        <p className={styles.note}>{LOCK_TEXT.peerNote}</p>
      </div>
      <div className={styles.reveal}>
        <p className={styles.kicker}><LockOpen size={14} aria-hidden="true" />{DEMO_TEXT.previewRevealTitle}</p>
        <p className={styles.split}><Label tone="accent">갈림</Label><span>{SPLIT_SUMMARY}</span></p>
        <RoleCardRow label={DEMO_TEXT.previewTableLabel} className={styles.answers}>
          {PEOPLE.map((p) => (
            // 미리보기 칸은 좁다(1280px에서 카드 폭 약 130px): "갈림"은 머리 대신 바닥 줄에 두어 역할 이름이 글자 단위로 꺾이지 않게 한다.
            <RoleCard key={p.id} state="revealed" tone={roleTone(ORDER, p.id)} initial={roleInitial(p.roleLabel, p.name)} roleLabel={p.roleLabel} name={p.name}
              className={styles.previewCard}
              footer={p.split ? <em className={styles.splitMark} data-split-mark="">갈림</em> : undefined}>
              <p className={[styles.answer, p.split ? styles.splitAnswer : ""].filter(Boolean).join(" ")}>{p.answer}</p>
            </RoleCard>
          ))}
        </RoleCardRow>
      </div>
    </figure>
  );
}
