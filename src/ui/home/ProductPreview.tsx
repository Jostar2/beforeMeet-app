"use client";
// 첫 방문 홈의 제품 미리보기(합성 예시): Consumer Apple Craft v4.2 1040px 부상 쇼케이스 윈도우 + 좌측 3D 스튜디오 스테이지.
// 기업·운영 / 공공·교육·행사 / 의료·연구·현장 / 서비스·IT 4개 범용 도메인 시나리오와 3단계 논리 흐름(비공개 제출 → 동시 공개 → 갈린 지점만 회의)을 전환해 본다.
import Image from "next/image";
import { ArrowRight, LockOpen, Sparkles } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import { DEMO_TEXT, LOCK_TEXT } from "../labels";
import { PREVIEW_SCENARIOS, type PreviewScenario, type PreviewScenarioPerson } from "../universal-presets";
import { Button } from "../kit/Button";
import { Label } from "../kit/Label";
import { RoleCard, RoleCardRow } from "../kit/RoleCard";
import { RoleToken } from "../kit/RoleToken";
import { roleInitial, roleTone } from "../role";
import styles from "./ProductPreview.module.css";

type PreviewTab = "lock" | "reveal" | "split";

const PREVIEW_TABS: readonly { id: PreviewTab; label: string }[] = [
  { id: "lock", label: "1. 비공개 제출" },
  { id: "reveal", label: "2. 한꺼번에 공개" },
  { id: "split", label: "3. 갈린 지점만 회의" },
];

const PERSON_AVATAR: Record<string, string> = {
  서진: "/images/avatars/seojin.webp",
  하람: "/images/avatars/haram.webp",
  도윤: "/images/avatars/doyoon.webp",
  나: "/images/avatars/me.webp",
};

const STAGE_META: Record<PreviewTab, {
  status: string;
  statusTone: "lock" | "reveal" | "split";
  art: string;
  title: string;
  sub: string;
  progress: string;
  barTone: "blue" | "emerald";
}> = {
  lock: {
    status: "잠김 · 3/4 제출",
    statusTone: "lock",
    art: "/images/3d/lock_closed.webp",
    title: "AI 작업물 → 의도 잠김",
    sub: "원문은 파기, 의도만 비공개 대기",
    progress: "75%",
    barTone: "blue",
  },
  reveal: {
    status: "동시 공개 · 4/4",
    statusTone: "reveal",
    art: "/images/3d/lock_open.webp",
    title: "4명의 작업 의도 동시 공개",
    sub: "보고서 대신 진짜 기준만 대조",
    progress: "100%",
    barTone: "blue",
  },
  split: {
    status: "핵심 쟁점 1건",
    statusTone: "split",
    art: "/images/3d/split_bridge.webp",
    title: "충돌하는 기준만 회의에",
    sub: "같은 전제는 정리, 결정은 사람",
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
          avatarSrc={PERSON_AVATAR[p.name]}
          roleLabel={p.roleLabel}
          name={p.name}
          className={styles.previewCard}
          footer={p.split ? <em className={styles.splitMark} data-split-mark="">갈림</em> : undefined}
        >
          <p className={styles.agentSource}><Sparkles size={11} aria-hidden="true" /><span>{p.agentWork}에서 추출</span></p>
          <p className={[styles.answer, p.split ? styles.splitAnswer : ""].filter(Boolean).join(" ")}>{p.answer}</p>
        </RoleCard>
      ))}
    </RoleCardRow>
  );
}

export function ProductPreview() {
  const [tab, setTab] = useState<PreviewTab>("lock");
  const [domainId, setDomainId] = useState<PreviewScenario["id"]>("corp");
  const baseId = useId();

  const scenario = PREVIEW_SCENARIOS.find((item) => item.id === domainId) ?? PREVIEW_SCENARIOS[0];
  const people = scenario.people;
  const order = [...people.map((p) => ({ id: p.id })), { id: scenario.me.id }];
  const splitPair = [people[0], people[2]] as const;

  function selectDomain(id: PreviewScenario["id"]) {
    setDomainId(id);
    // 적용 분야(상위 시나리오)를 바꾸면 항상 1단계(비공개 제출)부터 자연스럽게 시작한다.
    setTab("lock");
  }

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
    selectDomain(target.id);
    document.getElementById(`${baseId}-domain-${target.id}`)?.focus();
  }

  const panelId = `${baseId}-panel`;
  const stage = STAGE_META[tab];

  return (
    <div className={styles.showcase}>
      {/* 상위 계층(시나리오 분야 선택): 분야를 바꾸면 아래 3단계 흐름이 1단계(비공개 제출)부터 새로 시작한다. */}
      <div className={styles.segTrack} role="tablist" aria-label="적용 분야 예시">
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
              className={styles.segTab}
              onClick={() => selectDomain(item.id)}
              onKeyDown={(e) => onDomainKeyDown(e, i)}
            >
              {item.domainLabel}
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
              <strong>예시 시나리오</strong>
              <span aria-hidden="true"> · </span>
              <span className="sr-only">, </span>
              사례 미리 보기
            </figcaption>
          </div>
          <p className={styles.winStatus} data-status-tone={stage.statusTone}>{stage.status}</p>
        </div>

        {/* 하위 계층(선택한 시나리오의 3단계 진행 흐름): 1. 비공개 제출 → 2. 한꺼번에 공개 → 3. 갈린 지점만 회의 */}
        <div className={styles.domainSubbar}>
          <p className={styles.domainLabel}>진행 단계</p>
          <div className={styles.domainTrack} role="tablist" aria-label="미리보기 단계">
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
                  className={styles.domainTab}
                  onClick={() => setTab(item.id)}
                  onKeyDown={(e) => onTabKeyDown(e, i)}
                >
                  {item.label}
                </button>
              );
            })}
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
            {tab === "lock" ? (
              <div className={styles.lockStage}>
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
                          <RoleToken
                            tone={roleTone(order, p.id)}
                            initial={roleInitial(p.roleLabel, p.name)}
                            avatarSrc={PERSON_AVATAR[p.name]}
                            size="sm"
                            className={styles.personAvatar}
                          />
                          <span><strong>{p.roleLabel}</strong> {p.name}</span>
                        </p>
                        <p className={styles.lockRoleState}>의도 추출·잠김</p>
                      </div>
                      <p className={styles.agentSource}><Sparkles size={11} aria-hidden="true" /><span>{p.agentWork}</span></p>
                      <div className={styles.skelLines} aria-hidden="true">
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
                          avatarSrc={PERSON_AVATAR[scenario.me.name]}
                          size="sm"
                          hollow
                          className={styles.personAvatar}
                        />
                        <span><strong>{scenario.me.roleLabel}</strong> · {scenario.me.name}</span>
                      </p>
                      <p className={styles.lockRoleWait}>확인 중</p>
                    </div>
                    <p className={styles.agentSourceMe}><Sparkles size={11} aria-hidden="true" /><span>{scenario.me.agentWork}</span></p>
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
              <div className={styles.revealStage}>
                <div className={styles.revealLead}>
                  <p className={styles.kicker}><LockOpen size={14} aria-hidden="true" />{DEMO_TEXT.previewRevealTitle}</p>
                  <p className={styles.split}><Label tone="coral">갈림</Label><span>{scenario.splitSummary}</span></p>
                </div>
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
                  <p>✓ AI 보고서 4건(원문 파기)을 다 읽는 대신, 같은 전제는 빼고 갈린 기준 1건만 회의에 올림</p>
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
                        avatarSrc={PERSON_AVATAR[splitPair[0].name]}
                        size="sm"
                        className={styles.personAvatar}
                      />
                      <span><strong>{splitPair[0].roleLabel}</strong> {splitPair[0].name}</span>
                    </p>
                    <p className={styles.agentSource}><Sparkles size={11} aria-hidden="true" /><span>{splitPair[0].agentWork}</span></p>
                    <p className={styles.stanceCore}>{splitPair[0].shortStance}</p>
                    <p className={styles.stanceReason}>{splitPair[0].answer}</p>
                  </div>
                  <span aria-hidden="true" className={styles.bridge}>⇄</span>
                  <div className={styles.stanceTile}>
                    <p className={styles.stanceWho}>
                      <RoleToken
                        tone={roleTone(order, splitPair[1].id)}
                        initial={roleInitial(splitPair[1].roleLabel, splitPair[1].name)}
                        avatarSrc={PERSON_AVATAR[splitPair[1].name]}
                        size="sm"
                        className={styles.personAvatar}
                      />
                      <span><strong>{splitPair[1].roleLabel}</strong> {splitPair[1].name}</span>
                    </p>
                    <p className={styles.agentSource}><Sparkles size={11} aria-hidden="true" /><span>{splitPair[1].agentWork}</span></p>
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
