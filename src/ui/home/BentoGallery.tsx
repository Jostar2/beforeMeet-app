"use client";
// 첫 방문 홈의 2번째 밴드(#F5F5F7 전체 폭 벤토 갤러리): Consumer Apple Craft v4.2 12열 비대칭 4카드 동심원 3D 스튜디오 벤토.
// 외곽 카드(28px, 패딩 24px) → 비네트(16px, 패딩 20px) → 내부 행(10px) 동심원 반경과 4px < 8px < 14px < 20px 근접성 계층을 따른다.
import Image from "next/image";
import { useEffect, useRef } from "react";
import styles from "./BentoGallery.module.css";

const DOMAIN_ITEMS = ["예산·운영 기준", "고객·약관 정책", "연구·현장 안전"] as const;

export function BentoGallery() {
  const bandRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = bandRef.current;
    if (!el || typeof document === "undefined") return;
    const doc = document.documentElement;
    const sync = () => {
      el.style.setProperty("--bleed-w", `${doc.clientWidth}px`);
    };
    sync();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", sync);
      return () => window.removeEventListener("resize", sync);
    }
    const ro = new ResizeObserver(sync);
    ro.observe(doc);
    return () => ro.disconnect();
  }, []);

  return (
    <section ref={bandRef} className={styles.bentoBand} aria-labelledby="workflow-heading">
      <div className={styles.bentoInner}>
        <header className={styles.bentoHead}>
          <p className={styles.bentoEyebrow}>에이전트 시대의 사람 정렬</p>
          <h2 id="workflow-heading" className={styles.bentoHeading}>
            AI 결과물이 부딪히기 전에, 사람의 의도부터 맞춥니다
          </h2>
        </header>

        <div className={styles.bentoGrid}>
          <article className={[styles.bentoCard, styles.span7].join(" ")}>
            <div className={styles.vignette}>
              <div className={styles.vignetteArt}>
                <Image src="/images/3d/document.webp" alt="" width={96} height={96} unoptimized />
              </div>
              <div className={styles.memoStrip} aria-hidden="true">
                <div className={styles.memoRow}>
                  <p className={styles.memoLabel}>내 AI 대화·작업물 원문</p>
                  <p className={styles.memoStateMuted}>제출 시 파기</p>
                </div>
                <div className={styles.memoRow}>
                  <p className={styles.memoLabel}>내가 확인한 의도 카드</p>
                  <p className={styles.memoStateOk}>선택분만 공유</p>
                </div>
              </div>
            </div>
            <div className={styles.cardCopy}>
              <p className={styles.cardEyebrow}>01 · 비공개 의도 추출</p>
              <h3 className={styles.cardTitle}>AI와 나눈 대화·작업물은 나만 보고, 의도만 꺼냅니다</h3>
              <p className={styles.cardBody}>
                각자 AI 에이전트와 나눈 대화나 작업물에서 핵심 의도 후보만 뽑고, 원문은 제출 즉시 파기됩니다.
              </p>
            </div>
          </article>

          <article className={[styles.bentoCard, styles.span5].join(" ")}>
            <div className={[styles.vignette, styles.vignetteCenter].join(" ")}>
              <div className={styles.vignetteArt}>
                <Image src="/images/3d/lock_closed.webp" alt="" width={96} height={96} unoptimized />
              </div>
            </div>
            <div className={styles.cardCopy}>
              <p className={styles.cardEyebrow}>02 · 동시 공개</p>
              <h3 className={styles.cardTitle}>매끈한 보고서나 먼저 말한 의견에 쏠리지 않습니다</h3>
              <p className={styles.cardBody}>
                전원이 제출하기 전에는 여는 사람도 남의 답을 볼 수 없어, 각자의 작업물에서 꺼낸 진짜 기준이 동등하게 모입니다.
              </p>
            </div>
          </article>

          <article className={[styles.bentoCard, styles.span5].join(" ")}>
            <div className={[styles.vignette, styles.vignetteCenter].join(" ")}>
              <div className={styles.vignetteArt}>
                <Image src="/images/3d/stamp.webp" alt="" width={96} height={96} unoptimized />
              </div>
            </div>
            <div className={styles.cardCopy}>
              <p className={styles.cardEyebrow}>03 · 사람 확정</p>
              <h3 className={styles.cardTitle}>AI는 갈린 지점 초안만, 결정은 사람이 찍습니다</h3>
              <p className={styles.cardBody}>
                서로의 AI 결과물을 다 읽고 반박하는 대신, 기준이 갈린 지점만 회의에 올려 사람이 직접 승인합니다.
              </p>
            </div>
          </article>

          <article className={[styles.bentoCard, styles.span7].join(" ")}>
            <div className={styles.vignette}>
              <div className={styles.vignetteArt}>
                <Image src="/images/3d/book.webp" alt="" width={96} height={96} unoptimized />
              </div>
              <div className={styles.memoStrip} aria-hidden="true">
                <div className={styles.memoRow}>
                  <p className={styles.memoLabel}>신규 환불 규정 2주 유예 기준</p>
                  <p className={styles.memoStateOk}>결정 노트 보관</p>
                </div>
                <div className={styles.memoRow}>
                  <p className={styles.memoLabel}>합동 행사 안전 인력 우선 배정</p>
                  <p className={styles.memoStateOk}>결정 노트 보관</p>
                </div>
              </div>
            </div>
            <div className={styles.cardCopy}>
              <p className={styles.cardEyebrow}>결정 노트 기록</p>
              <h3 className={styles.cardTitle}>사람이 확정한 기준이 다음 회의와 AI 작업의 출발점이 됩니다</h3>
              <p className={styles.cardBody}>
                예산·운영, 고객 약관, 연구·학사, 제품 정책까지 합의의 근거가 결정 노트로 남아 팀과 다음 에이전트 작업의 기준이 됩니다.
              </p>
              <div className={styles.domainPills}>
                {DOMAIN_ITEMS.map((item) => (
                  <div key={item} className={styles.domainItem}>{item}</div>
                ))}
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
