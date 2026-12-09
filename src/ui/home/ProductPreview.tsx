"use client";
// 첫 방문 홈의 제품 미리보기(합성 예시): Consumer Apple Craft v4.2 1040px 부상 쇼케이스 윈도우 + 좌측 3D 스튜디오 스테이지.
// 기본 탭("전체 흐름")은 공개 전 상태판(LockBoard)과 공개 뒤 역할 카드 줄(RoleCardRow·RoleCard)·갈림 요약을 함께 그려
// 첫 렌더부터 전체 흐름을 한눈에 보여 준다. 상단 캡슐 세그먼트 탭으로 각 단계를 직접 눌러 체험할 수 있다.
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
  { id: "split", label: "3. 갈린 지점만 회의" },
];

const STAGE_META: Record<PreviewTab, {
  status: string;
  art: string;
  title: string;
  sub: string;
  progress: string;
  barTone: "blue" | "emerald";
}> = {
  all: {
    status: "비공개 제출 → 동시 공개",
    art: "/images/3d/lock_open.webp",
    title: "비공개 제출 뒤 동시 공개",
    sub: "쏠림 없이 갈린 지점만 추림",
    progress: "100%",
    barTone: "blue",
  },
  lock: {
    status: "잠김 · 3/4 제출",
    art: "/images/3d/lock_closed.webp",
    title: "전원 제출 전까지 잠김",
    sub: "여는 사람도 미리 볼 수 없음",
    progress: "75%",
    barTone: "blue",
  },
  reveal: {
    status: "동시 공개 · 4/4",
    art: "/images/3d/lock_open.webp",
    title: "4명의 답이 동시에 열림",
    sub: "눈치 보지 않은 진짜 입장",
    progress: "100%",
    barTone: "blue",
  },
  split: {
    status: "핵심 쟁점 1건",
    art: "/images/3d/split_bridge.webp",
    title: "갈린 지점만 회의에",
    sub: "이미 같은 뜻은 미리 정리",
    progress: "100%",
    barTone: "emerald",
  },
};

function RevealedAnswerRow() {
  return (
    <RoleCardRow label={DEMO_TEXT.previewTableLabel} columns={3} className={styles.answers}>
      {PEOPLE.map((p) => (
        <RoleCard
          key={p.id}
          state="revealed"
          tone={roleTone(ORDER, p.id)}
          initial={roleInitial(p.roleLabel, p.name)}
          roleLabel={p.roleLabel}
          name={p.name}
          className={styles.previewCard}
          footer={p.split ? <em className={styles.splitMark} data-split-mark="">갈림</em> : undefined}
        >
          <p className={[styles.answer, p.split ? styles.splitAnswer : ""].filter(Boolean).join(" ")}>{p.answer}</p>
        </RoleCard>
      ))}
    </RoleCardRow>
  );
}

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
  const stage = STAGE_META[tab];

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
        className={styles.showcaseWin}
      >
        <div className={styles.winTitlebar}>
          <div className={styles.winTitleLeft}>
            <span className={styles.winDots} aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <figcaption id="home-preview-caption" className={styles.caption}>
              <strong>{DEMO_TEXT.synthetic}</strong>
              <span aria-hidden="true"> · </span>
              <span className="sr-only">, </span>
              {DEMO_TEXT.previewCaption}
            </figcaption>
          </div>
          <p className={styles.winStatus}>{stage.status}</p>
        </div>

        <div className={styles.winBody}>
          <div className={styles.studio3dBox}>
            <div className={styles.objHolder}>
              <Image
                src={stage.art}
                alt=""
                width={112}
                height={112}
                unoptimized
                className={styles.objArt}
              />
            </div>
            <p className={styles.studioTitle}>{stage.title}</p>
            <p className={styles.studioSub}>{stage.sub}</p>
            <span className={styles.studioBarTrack} aria-hidden="true">
              <span
                className={styles.studioBarFill}
                data-tone={stage.barTone}
                style={{ width: stage.progress }}
              />
            </span>
          </div>

          <div className={styles.winStage}>
            {tab === "all" ? (
              <div className={styles.allFlow}>
                <div className={styles.lockBlock}>
                  <p className={styles.kicker}>{DEMO_TEXT.previewLockTitle}</p>
                  <p className={styles.question}>{QUESTION}</p>
                  <LockBoard variant="row" entries={LOCK_ENTRIES} noun="답" />
                  <p className={styles.note}>{LOCK_TEXT.peerNote}</p>
                </div>
                <div className={styles.revealBlock}>
                  <p className={styles.kicker}><LockOpen size={14} aria-hidden="true" />{DEMO_TEXT.previewRevealTitle}</p>
                  <p className={styles.split}><Label tone="coral">갈림</Label><span>{SPLIT_SUMMARY}</span></p>
                  <RevealedAnswerRow />
                </div>
              </div>
            ) : null}

            {tab === "lock" ? (
              <div className={styles.stagePanel}>
                <div className={styles.stageLead}>
                  <p className={styles.kicker}>{DEMO_TEXT.previewLockTitle}</p>
                  <p className={styles.question}>{QUESTION}</p>
                  <p className={styles.note}>{LOCK_TEXT.peerNote}</p>
                </div>
                <div className={styles.lockRoleGrid}>
                  {PEOPLE.map((p) => (
                    <div key={p.id} className={styles.lockRoleCard}>
                      <div className={styles.lockRoleHead}>
                        <p className={styles.lockRoleWho}>
                          <RoleToken tone={roleTone(ORDER, p.id)} initial={roleInitial(p.roleLabel, p.name)} size="sm" />
                          <strong>{p.roleLabel}</strong> {p.name}
                        </p>
                        <p className={styles.lockRoleState}>비공개로 냈음</p>
                      </div>
                      <div className={styles.skelLines} aria-hidden="true">
                        <span />
                        <span />
                      </div>
                    </div>
                  ))}
                  <div className={[styles.lockRoleCard, styles.lockRolePending].join(" ")}>
                    <div className={styles.lockRoleHead}>
                      <p className={styles.lockRoleWho}>
                        <RoleToken
                          tone={roleTone(ORDER, DEMO_TEXT.previewMe.id)}
                          initial={roleInitial(DEMO_TEXT.previewMe.roleLabel, DEMO_TEXT.previewMe.name)}
                          size="sm"
                          hollow
                        />
                        <strong>{DEMO_TEXT.previewMe.name}</strong>
                      </p>
                      <p className={styles.lockRoleWait}>작성 중</p>
                    </div>
                    <div className={styles.stageAction}>
                      <Button size="sm" variant="primary" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => setTab("reveal")}>
                        마지막 1명 제출해 보기
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {tab === "reveal" ? (
              <div className={styles.stagePanel}>
                <p className={styles.kicker}><LockOpen size={14} aria-hidden="true" />{DEMO_TEXT.previewRevealTitle}</p>
                <p className={styles.split}><Label tone="coral">갈림</Label><span>{SPLIT_SUMMARY}</span></p>
                <RevealedAnswerRow />
                <div className={styles.stageAction}>
                  <Button size="sm" variant="ghost" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => setTab("split")}>
                    갈린 지점 정리 보기
                  </Button>
                </div>
              </div>
            ) : null}

            {tab === "split" ? (
              <div className={styles.splitStage}>
                <div className={styles.agreedBar}>
                  <p>✓ 뜻이 같은 안건은 회의 전에 정리 완료</p>
                </div>
                <p className={styles.splitHead}>
                  <Label tone="coral">갈림</Label>
                  <strong>{QUESTION}</strong>
                </p>
                <div className={styles.splitTray}>
                  <div className={styles.stanceTile}>
                    <p className={styles.stanceWho}>
                      <RoleToken
                        tone={roleTone(ORDER, SPLIT_PAIR[0].person.id)}
                        initial={roleInitial(SPLIT_PAIR[0].person.roleLabel, SPLIT_PAIR[0].person.name)}
                        size="sm"
                      />
                      <span><strong>{SPLIT_PAIR[0].person.roleLabel}</strong> {SPLIT_PAIR[0].person.name}</span>
                    </p>
                    <p className={styles.stanceCore}>{SPLIT_PAIR[0].stance}</p>
                    <p className={styles.stanceReason}>{SPLIT_PAIR[0].reason}</p>
                  </div>
                  <span aria-hidden="true" className={styles.bridge}>⇄</span>
                  <div className={styles.stanceTile}>
                    <p className={styles.stanceWho}>
                      <RoleToken
                        tone={roleTone(ORDER, SPLIT_PAIR[1].person.id)}
                        initial={roleInitial(SPLIT_PAIR[1].person.roleLabel, SPLIT_PAIR[1].person.name)}
                        size="sm"
                      />
                      <span><strong>{SPLIT_PAIR[1].person.roleLabel}</strong> {SPLIT_PAIR[1].person.name}</span>
                    </p>
                    <p className={styles.stanceCore}>{SPLIT_PAIR[1].stance}</p>
                    <p className={styles.stanceReason}>{SPLIT_PAIR[1].reason}</p>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </figure>
    </div>
  );
}
