"use client";
// 첫 방문 홈의 제품 미리보기(합성 예시): Consumer Apple Craft v4.2 1040px 부상 쇼케이스 윈도우 + 좌측 3D 스튜디오 스테이지.
// 기업·운영 / 공공·교육·행사 / 의료·연구·현장 / 서비스·IT 4개 범용 도메인 시나리오와 3단계 조율 흐름을 직접 전환해 볼 수 있다.
import Image from "next/image";
import { ArrowRight, LockOpen } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import { DEMO_TEXT, LOCK_TEXT } from "../labels";
import { PREVIEW_SCENARIOS, type PreviewScenario, type PreviewScenarioPerson } from "../universal-presets";
import { Button } from "../kit/Button";
import { Label } from "../kit/Label";
import { RoleCard, RoleCardRow } from "../kit/RoleCard";
import { RoleToken } from "../kit/RoleToken";
import { roleInitial, roleTone } from "../role";
import { LockBoard } from "../workspace/cases/LockBoard";
import type { LockEntry } from "../workspace/cases/model";
import styles from "./ProductPreview.module.css";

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

function RevealedAnswerRow({
  people,
  order,
}: {
  people: readonly PreviewScenarioPerson[];
  order: readonly { id: string }[];
}) {
  return (
    <RoleCardRow label={DEMO_TEXT.previewTableLabel} columns={3} className={styles.answers}>
      {people.map((p) => (
        <RoleCard
          key={p.id}
          state="revealed"
          tone={roleTone(order, p.id)}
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
  const [domainId, setDomainId] = useState<PreviewScenario["id"]>("corp");
  const baseId = useId();

  const scenario = PREVIEW_SCENARIOS.find((item) => item.id === domainId) ?? PREVIEW_SCENARIOS[0];
  const people = scenario.people;
  const order = [...people.map((p) => ({ id: p.id })), { id: scenario.me.id }];
  const lockEntries: LockEntry[] = [
    ...people.map((p) => ({ id: p.id, name: p.name, roleLabel: p.roleLabel, done: true, tone: roleTone(order, p.id) })),
    { ...scenario.me, done: false, tone: roleTone(order, scenario.me.id) },
  ];
  const splitPair = [people[0], people[2]] as const;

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

  function onDomainKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = -1;
    if (e.key === "ArrowRight") next = (index + 1) % PREVIEW_SCENARIOS.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + PREVIEW_SCENARIOS.length) % PREVIEW_SCENARIOS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = PREVIEW_SCENARIOS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const target = PREVIEW_SCENARIOS[next];
    setDomainId(target.id);
    document.getElementById(`${baseId}-domain-${target.id}`)?.focus();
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

          <div className={styles.winTitleRight}>
            <div className={styles.domainTrack} role="tablist" aria-label="적용 분야 예시">
              {PREVIEW_SCENARIOS.map((item, i) => {
                const selected = scenario.id === item.id;
                return (
                  <button
                    key={item.id}
                    id={`${baseId}-domain-${item.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={panelId}
                    tabIndex={selected ? 0 : -1}
                    className={styles.domainTab}
                    onClick={() => setDomainId(item.id)}
                    onKeyDown={(e) => onDomainKeyDown(e, i)}
                  >
                    {item.domainLabel}
                  </button>
                );
              })}
            </div>
            <p className={styles.winStatus}>{stage.status}</p>
          </div>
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
                  <p className={styles.question}>{scenario.question}</p>
                  <LockBoard variant="row" entries={lockEntries} noun="답" />
                  <p className={styles.note}>{LOCK_TEXT.peerNote}</p>
                </div>
                <div className={styles.revealBlock}>
                  <p className={styles.kicker}><LockOpen size={14} aria-hidden="true" />{DEMO_TEXT.previewRevealTitle}</p>
                  <p className={styles.split}><Label tone="coral">갈림</Label><span>{scenario.splitSummary}</span></p>
                  <RevealedAnswerRow people={people} order={order} />
                </div>
              </div>
            ) : null}

            {tab === "lock" ? (
              <div className={styles.stagePanel}>
                <div className={styles.stageLead}>
                  <p className={styles.kicker}>{DEMO_TEXT.previewLockTitle}</p>
                  <p className={styles.question}>{scenario.question}</p>
                  <p className={styles.note}>{LOCK_TEXT.peerNote}</p>
                </div>
                <div className={styles.lockRoleGrid}>
                  {people.map((p) => (
                    <div key={p.id} className={styles.lockRoleCard}>
                      <div className={styles.lockRoleHead}>
                        <p className={styles.lockRoleWho}>
                          <RoleToken tone={roleTone(order, p.id)} initial={roleInitial(p.roleLabel, p.name)} size="sm" />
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
                          tone={roleTone(order, scenario.me.id)}
                          initial={roleInitial(scenario.me.roleLabel, scenario.me.name)}
                          size="sm"
                          hollow
                        />
                        <strong>{scenario.me.name}</strong>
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
                <p className={styles.split}><Label tone="coral">갈림</Label><span>{scenario.splitSummary}</span></p>
                <RevealedAnswerRow people={people} order={order} />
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
                  <strong>{scenario.question}</strong>
                </p>
                <div className={styles.splitTray}>
                  <div className={styles.stanceTile}>
                    <p className={styles.stanceWho}>
                      <RoleToken
                        tone={roleTone(order, splitPair[0].id)}
                        initial={roleInitial(splitPair[0].roleLabel, splitPair[0].name)}
                        size="sm"
                      />
                      <span><strong>{splitPair[0].roleLabel}</strong> {splitPair[0].name}</span>
                    </p>
                    <p className={styles.stanceCore}>{splitPair[0].shortStance}</p>
                    <p className={styles.stanceReason}>{splitPair[0].answer}</p>
                  </div>
                  <span aria-hidden="true" className={styles.bridge}>⇄</span>
                  <div className={styles.stanceTile}>
                    <p className={styles.stanceWho}>
                      <RoleToken
                        tone={roleTone(order, splitPair[1].id)}
                        initial={roleInitial(splitPair[1].roleLabel, splitPair[1].name)}
                        size="sm"
                      />
                      <span><strong>{splitPair[1].roleLabel}</strong> {splitPair[1].name}</span>
                    </p>
                    <p className={styles.stanceCore}>{splitPair[1].shortStance}</p>
                    <p className={styles.stanceReason}>{splitPair[1].answer}</p>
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
