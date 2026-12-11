"use client";
// 메인 화면("/") 4단계 워크플로우 도식화 섹션(01 → 02 → 03 → 04).
// WelcomeHero(제품 미리보기 쇼케이스)와 BentoGallery 사이에 배치되며,
// 데스크톱(>=1024px) 4열 가로 플로우 + 화살표 커넥터, 태블릿(641~1023px) 2×2, 모바일(<=640px) 좌측 번호 원 세로 타임라인으로 전환한다.
import {
  ChevronRight,
  GitCompareArrows,
  GitPullRequest,
  KeyRound,
  LockKeyhole,
  type LucideIcon,
} from "lucide-react";
import styles from "./WorkflowDiagram.module.css";

type StepTone = "accent" | "coral" | "neutral" | "success";

interface WorkflowStep {
  num: string;
  title: string;
  role: string;
  description: string;
  output: string;
  icon: LucideIcon;
  tone: StepTone;
}

const STEPS: readonly WorkflowStep[] = [
  {
    num: "01",
    title: "회의 열기 · 초대코드 공유",
    role: "주관자",
    description:
      "안건·목적(선택: GitHub 저장소)을 정하면 초대코드(BM-XXXXXX)가 발급됩니다. 단톡방에 공유하면 팀원이 로그인 없이 합류합니다.",
    output: "BM-XXXXXX · 단톡방 초대",
    icon: KeyRound,
    tone: "accent",
  },
  {
    num: "02",
    title: "AI 대화·자료에서 의도 추출",
    role: "참석자 각자 · 비공개",
    description:
      "Claude·ChatGPT 대화, 작업 폴더, GitHub 문서를 올리면 내 입장 후보만 뽑아 줍니다. 본인 확인 전엔 비공개이며 제출 시 원문은 파기됩니다.",
    output: "본인만 열람 · 원문 파기",
    icon: LockKeyhole,
    tone: "coral",
  },
  {
    num: "03",
    title: "동시 공개 · 갈린 지점만 회의",
    role: "팀 전체 · AI 정리",
    description:
      "같은 사례에 비공개로 답하고 한꺼번에 열어 숨은 입장 차이를 확인합니다. 이미 같은 생각은 접고, 갈린 쟁점만 브리프로 올립니다.",
    output: "합의 접기 · 갈린 지점 브리프",
    icon: GitCompareArrows,
    tone: "neutral",
  },
  {
    num: "04",
    title: "사람 승인 · GitHub PR 반영",
    role: "결정권자 · 후속 작업",
    description:
      "AI는 초안만 쓰고 최종 결정은 사람이 승인합니다. 확정된 결정 노트는 에이전트 기준 문구로 복사하거나 문서·GitHub PR로 바로 남깁니다.",
    output: "사람 최종 승인 · GitHub PR",
    icon: GitPullRequest,
    tone: "success",
  },
];

const ICON_TONE: Record<StepTone, string> = {
  accent: styles.toneAccent,
  coral: styles.toneCoral,
  neutral: styles.toneNeutral,
  success: styles.toneSuccess,
};

const NODE_TONE: Record<StepTone, string> = {
  accent: styles.nodeAccent,
  coral: styles.nodeCoral,
  neutral: styles.nodeNeutral,
  success: styles.nodeSuccess,
};

const OUTPUT_TONE: Record<StepTone, string> = {
  accent: styles.outputNeutral,
  coral: styles.outputCoral,
  neutral: styles.outputNeutral,
  success: styles.outputSuccess,
};

const DOT_TONE: Record<StepTone, string> = {
  accent: styles.dotAccent,
  coral: styles.dotCoral,
  neutral: styles.dotNeutral,
  success: styles.dotSuccess,
};

export function WorkflowDiagram() {
  return (
    <section
      className={styles.section}
      aria-labelledby="workflow-heading"
      data-tour="home-workflow"
    >
      <header className={styles.head}>
        <p className={styles.eyebrow}>진행 절차</p>
        <h2 id="workflow-heading" className={styles.heading}>
          회의 전 5분, 이렇게 정리됩니다
        </h2>
        <p className={styles.subtitle}>
          각자 AI로 준비한 자료에서 사람의 의도만 꺼내, 갈린 쟁점만 회의에 올리고 결정은 코드·문서로 남깁니다.
        </p>
      </header>

      <ol className={styles.steps} aria-label="beforeMeet 4단계 진행 절차">
        {STEPS.map((step, index) => {
          const Icon = step.icon;
          const isLast = index === STEPS.length - 1;
          return (
            <li key={step.num} className={styles.stepItem}>
              <div className={styles.mobileRail}>
                <span className={[styles.mobileNode, NODE_TONE[step.tone]].join(" ")}>
                  {step.num}
                </span>
                {!isLast ? <span className={styles.mobileLine} aria-hidden="true" /> : null}
              </div>

              <article className={styles.stepCard}>
                <div className={styles.cardTop}>
                  <span className={[styles.stepIcon, ICON_TONE[step.tone]].join(" ")} aria-hidden="true">
                    <Icon size={18} strokeWidth={1.8} />
                  </span>
                  <span className={styles.stepNum}>{step.num}</span>
                </div>

                <div className={styles.cardBody}>
                  <p className={styles.stepRole}>{step.role}</p>
                  <h3 className={styles.stepTitle}>{step.title}</h3>
                  <p className={styles.stepDesc}>{step.description}</p>
                </div>

                <div className={[styles.stepOutput, OUTPUT_TONE[step.tone]].join(" ")}>
                  <span className={[styles.outputDot, DOT_TONE[step.tone]].join(" ")} aria-hidden="true" />
                  <span className={styles.outputText}>{step.output}</span>
                </div>
              </article>

              {!isLast ? (
                <span className={styles.desktopConnector} aria-hidden="true">
                  <span className={styles.desktopConnectorLine} />
                  <ChevronRight size={14} strokeWidth={2} className={styles.desktopConnectorArrow} />
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
