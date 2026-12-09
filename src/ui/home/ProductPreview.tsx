"use client";
// 첫 방문 홈의 제품 미리보기(합성 예시): Consumer Apple Craft v4.1 인터랙티브 3단계 쇼케이스.
// 기본 탭("전체 흐름")은 공개 전 상태판(LockBoard)과 공개 뒤 역할 카드 줄(RoleCardRow·RoleCard)·갈림 요약을 함께 그려
// 첫 렌더부터 전체 흐름을 한눈에 보여 준다. 상단 세그먼트 탭으로 각 단계를 직접 눌러 체험할 수 있다.
// 모든 값은 labels.ts의 정적 예시다(서버 모듈·실제 회의·체험 대본을 읽지 않는다). 화면에 "합성 예시"로 표시한다.
import Image from "next/image";
import { ArrowRight, LockOpen } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import { DEMO_TEXT, LOCK_TEXT } from "../labels";
import { Button } from "../kit/Button";
import { Label } from "../kit/Label";
import { RoleCard, RoleCardRow } from "../kit/RoleCard";
import { RoleToken } from "../kit/RoleToken";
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
const SPLIT_PAIR = [
  { person: PEOPLE[0], stance: "결제 즉시 차단", reason: PEOPLE[0].answer },
  { person: PEOPLE[2], stance: "웹 결제 우회", reason: PEOPLE[2].answer },
] as const;

type PreviewTab = "all" | "lock" | "reveal" | "split";

const PREVIEW_TABS: readonly { id: PreviewTab; label: string }[] = [
  { id: "all", label: "전체 흐름" },
  { id: "lock", label: "1. 비공개 제출" },
  { id: "reveal", label: "2. 한꺼번에 공개" },
  { id: "split", label: "3. 갈린 지점 정리" },
];

export function ProductPreview() {
  const [tab, setTab] = useState<PreviewTab>("all");
  const baseId = useId();

  function onTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = -1;
    if (e.key === "ArrowRight") next = (index + 1) % PREVIEW_TABS.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + PREVIEW_TABS.length) % PREVIEW_TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = PREVIEW_TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const target = PREVIEW_TABS[next];
    setTab(target.id);
    document.getElementById(`${baseId}-tab-${target.id}`)?.focus();
  }

  const panelId = `${baseId}-panel`;

  return (
    <div className={styles.showcase}>
      <div className={styles.segTrack} role="tablist" aria-label="미리보기 단계">
        {PREVIEW_TABS.map((item, i) => {
          const selected = tab === item.id;
          return (
            <button
              key={item.id}
              id={`${baseId}-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              className={styles.segTab}
              onClick={() => setTab(item.id)}
              onKeyDown={(e) => onTabKeyDown(e, i)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <figure
        id={panelId}
        role="figure"
        aria-labelledby="home-preview-caption"
        className={[styles.preview, tab !== "all" ? styles.previewStage : ""].filter(Boolean).join(" ")}
      >
        <figcaption id="home-preview-caption" className={styles.caption}>
          <strong>{DEMO_TEXT.synthetic}</strong>
          <span aria-hidden="true"> · </span>
          <span className="sr-only">, </span>
          {DEMO_TEXT.previewCaption}
        </figcaption>

        {tab === "all" ? (
          <>
            <div className={styles.card}>
              <p className={styles.kicker}>{DEMO_TEXT.previewLockTitle}</p>
              {/* 질문은 카드 폭 전체 한 줄로 먼저(E4 4차): 상태판 머리 옆에 두면 좁은 칸에서 두 줄로 걸려 "3/4"와 줄이 맞지 않았다. */}
              <p className={styles.question}>{QUESTION}</p>
              <LockBoard variant="row" entries={LOCK_ENTRIES} noun="답" />
              <p className={styles.note}>{LOCK_TEXT.peerNote}</p>
            </div>
            <div className={styles.reveal}>
              <p className={styles.kicker}><LockOpen size={14} aria-hidden="true" />{DEMO_TEXT.previewRevealTitle}</p>
              <p className={styles.split}><Label tone="coral">갈림</Label><span>{SPLIT_SUMMARY}</span></p>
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
          </>
        ) : null}

        {tab === "lock" ? (
          <>
            <div className={styles.stageArt}>
              <Image src="/images/3d/lock_closed.webp" alt="" width={96} height={96} unoptimized />
              <p className={styles.stageTitle}>전원 제출 전까지 잠김</p>
              <p className={styles.stageSub}>여는 사람도 미리 볼 수 없음</p>
            </div>
            <div className={styles.card}>
              <p className={styles.kicker}>{DEMO_TEXT.previewLockTitle}</p>
              <p className={styles.question}>{QUESTION}</p>
              <LockBoard variant="row" entries={LOCK_ENTRIES} noun="답" />
              <p className={styles.note}>{LOCK_TEXT.peerNote}</p>
              <div className={styles.stageAction}>
                <Button size="sm" variant="primary" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => setTab("reveal")}>
                  마지막 1명 제출해 보기
                </Button>
              </div>
            </div>
          </>
        ) : null}

        {tab === "reveal" ? (
          <>
            <div className={styles.stageArt}>
              <Image src="/images/3d/lock_open.webp" alt="" width={96} height={96} unoptimized />
              <p className={styles.stageTitle}>4명의 답이 동시에 열림</p>
              <p className={styles.stageSub}>눈치 보지 않은 진짜 입장</p>
            </div>
            <div className={styles.reveal}>
              <p className={styles.kicker}><LockOpen size={14} aria-hidden="true" />{DEMO_TEXT.previewRevealTitle}</p>
              <p className={styles.split}><Label tone="coral">갈림</Label><span>{SPLIT_SUMMARY}</span></p>
              <RoleCardRow label={DEMO_TEXT.previewTableLabel} className={styles.answers}>
                {PEOPLE.map((p) => (
                  <RoleCard key={p.id} state="revealed" tone={roleTone(ORDER, p.id)} initial={roleInitial(p.roleLabel, p.name)} roleLabel={p.roleLabel} name={p.name}
                    className={styles.previewCard}
                    footer={p.split ? <em className={styles.splitMark} data-split-mark="">갈림</em> : undefined}>
                    <p className={[styles.answer, p.split ? styles.splitAnswer : ""].filter(Boolean).join(" ")}>{p.answer}</p>
                  </RoleCard>
                ))}
              </RoleCardRow>
              <div className={styles.stageAction}>
                <Button size="sm" variant="ghost" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => setTab("split")}>
                  갈린 지점 정리 보기
                </Button>
              </div>
            </div>
          </>
        ) : null}

        {tab === "split" ? (
          <>
            <div className={styles.stageArt}>
              <Image src="/images/3d/split_bridge.webp" alt="" width={96} height={96} unoptimized />
              <p className={styles.stageTitle}>갈린 지점만 회의에</p>
              <p className={styles.stageSub}>이미 같은 뜻은 미리 정리</p>
            </div>
            <div className={styles.splitStage}>
              <p className={styles.agreedLine}>
                <Label tone="success">정리 완료</Label>
                <span>뜻이 같은 안건은 회의 전에 정리하고, 기준이 다른 1건에 집중합니다.</span>
              </p>
              <p className={styles.splitHead}>
                <Label tone="coral">갈림</Label>
                <strong>{QUESTION}</strong>
              </p>
              <div className={styles.stancePair}>
                <div className={styles.stanceCard}>
                  <p className={styles.stanceWho}>
                    <RoleToken tone={roleTone(ORDER, SPLIT_PAIR[0].person.id)} initial={roleInitial(SPLIT_PAIR[0].person.roleLabel, SPLIT_PAIR[0].person.name)} />
                    <span>{SPLIT_PAIR[0].person.roleLabel} {SPLIT_PAIR[0].person.name}</span>
                  </p>
                  <p className={styles.stanceCore}>{SPLIT_PAIR[0].stance}</p>
                  <p className={styles.stanceReason}>{SPLIT_PAIR[0].reason}</p>
                </div>
                <span aria-hidden="true" className={styles.bridge}>⇄</span>
                <div className={styles.stanceCard}>
                  <p className={styles.stanceWho}>
                    <RoleToken tone={roleTone(ORDER, SPLIT_PAIR[1].person.id)} initial={roleInitial(SPLIT_PAIR[1].person.roleLabel, SPLIT_PAIR[1].person.name)} />
                    <span>{SPLIT_PAIR[1].person.roleLabel} {SPLIT_PAIR[1].person.name}</span>
                  </p>
                  <p className={styles.stanceCore}>{SPLIT_PAIR[1].stance}</p>
                  <p className={styles.stanceReason}>{SPLIT_PAIR[1].reason}</p>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </figure>
    </div>
  );
}
