"use client";
// 내 입장 탭. 명세: docs/spec/screens.md "내 입장", 화면 규칙: docs/spec/ui-rules.md 1절(상태별로 한 가지 일만).
// 맨 위 NextAction 한 줄 → 본문 한 열(제출 전: 세 단계, 제출 뒤: 내 카드 · 다른 사람의 입장 · 접힌 작업물) + 오른쪽 속성 열.
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { formatDateTime } from "../format";
import { Button } from "../kit/Button";
import { NextAction } from "../kit/NextAction";
import { PropertyField, PropertyPanel } from "../kit/PropertyPanel";
import { useHidePrivate } from "../store";
import { useFocusTarget } from "./overview/hooks";
import { useExtraction } from "./stance/ArtifactPanel";
import { OthersCards, OthersLocked } from "./stance/OthersCards";
import { PrepSteps, PrivateWork } from "./stance/PrepSteps";
import { ResponsePanel } from "./stance/ResponsePanel";
import { SharedStance } from "./stance/SharedStance";
import { currentStep, type StanceStep } from "./stance/stance";
import type { TabProps } from "./types";
import styles from "./stance/Stance.module.css";

function focusById(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  el.focus({ preventScroll: true });
}

export function StanceTab({ view, send, navigate, focusId }: TabProps) {
  useFocusTarget(focusId);
  const ex = useExtraction(view, send);
  const [justSubmitted, setJustSubmitted] = useState(0);
  // 제출하면 화면이 "제출 뒤"로 바뀌고, OthersCards가 이 신호로 역할별 묶음을 펼치고 포커스를 받는다.
  const onSubmitted = () => setJustSubmitted((n) => n + 1);

  if (!view.me.submitted) {
    const step = currentStep(view.candidates, view.myCards, ex.running);
    return (
      <div className={styles.layout}>
        <div className={styles.main}>
          <PreNext view={view} step={step} running={ex.running} />
          <ResponsePanel view={view} send={send} />
          <PrepSteps view={view} send={send} ex={ex} step={step} onSubmitted={onSubmitted} />
        </div>
        <StanceAside view={view} />
      </div>
    );
  }

  const mine = new Set(view.myCards.map((c) => c.id));
  const toAnswer = view.paraphrases.filter((p) => {
    if (p.status !== "pending" || !mine.has(p.cardId)) return false;
    const card = view.myCards.find((c) => c.id === p.cardId);
    return !!card && card.status === "shared" && card.revision === p.cardRevision;
  });
  const caseTodos = view.todos.filter((t) => t.tab === "cases");

  return (
    <div className={styles.layout}>
      <div className={styles.main}>
        <div id="stance-share" className={styles.mainCol}>
          {toAnswer.length > 0 ? (
            <NextAction
              tone="human"
              status={`제출함 · 다음: 받은 바꿔 말하기 ${toAnswer.length}개 확인`}
              detail="내 카드를 다른 사람이 바꿔 말했습니다. 맞으면 확인, 다르면 이유를 적어 거절하세요."
              action={<Button variant="primary" size="sm" onClick={() => focusById(toAnswer[0].id)}>확인하러 가기</Button>}
            />
          ) : caseTodos.length > 0 ? (
            <NextAction
              status="제출함 · 다음: 사례 답하기"
              detail={<span className={styles.oneLine}>{caseTodos[0].label}</span>}
              action={<Button variant="primary" size="sm" onClick={() => navigate("cases", caseTodos[0].targetId)}>사례 탭으로</Button>}
            />
          ) : (
            <NextAction
              tone="done"
              status={view.cases.length > 0 ? "제출함 · 이 탭에서 할 일 없음" : "제출함 · 다음: 사례 답하기"}
              detail={view.cases.length > 0 ? "다른 사람의 카드를 바꿔 말해 두면 회의에서 덜 엇갈립니다." : "여는 사람이 사례를 열면 사례 탭에서 답합니다. 그 사이 다른 사람의 카드를 바꿔 말해 보세요."}
            />
          )}

          <section className={styles.section} aria-labelledby="stance-mine-title">
            <h2 id="stance-mine-title" className={styles.sectionTitle}>내 카드</h2>
            <SharedStance view={view} send={send} onSubmitted={onSubmitted} />
          </section>
        </div>

        <OthersCards view={view} send={send} expandSignal={justSubmitted} />
        <PrivateWork view={view} send={send} ex={ex} />
      </div>
      <StanceAside view={view} />
    </div>
  );
}

function PreNext({ view, step, running }: Pick<TabProps, "view"> & { step: StanceStep; running: boolean }) {
  const pending = view.candidates.filter((c) => c.status === "pending").length;
  const hasGoal = view.myCards.some((c) => c.agendaId === null && c.status !== "withdrawn");
  const cards = view.myCards.filter((c) => c.status !== "withdrawn").length;
  if (step === 1) {
    return view.artifacts.length === 0
      // 처음 연 화면: 바로 아래가 1단계 붙여넣기 칸이라 상자를 겹쳐 쌓지 않고 상태 한 줄만(ui-rules 1절).
      ? <p className={styles.stepLead}><span className={styles.stepLeadStatus}>다음: 작업물 붙여넣기</span> 아직 후보가 없습니다. 문서·코드·메모를 붙여 넣으면 AI가 입장 후보를 원문 줄과 함께 뽑습니다.</p>
      : <NextAction status={`작업물 ${view.artifacts.length}개 · 다음: 입장 후보 뽑기`} detail="후보를 뽑을 작업물을 고르세요. 카드는 3단계에서 직접 써도 됩니다." />;
  }
  if (step === 2) {
    return running
      ? <NextAction status="입장 후보를 뽑는 중" detail="끝나면 아래에 후보가 나옵니다. 화면을 떠나도 계속됩니다." />
      : <NextAction tone="human" status={`후보 ${pending}개 남음 · 다음: 후보 확인`} detail="포함한 후보만 공유될 내 카드가 됩니다. 남은 후보가 없어야 제출할 수 있습니다." />;
  }
  return hasGoal
    ? <NextAction status={`카드 ${cards}개 · 다음: 제출`} detail="제출해야 다른 사람의 입장이 보입니다. 제출은 되돌릴 수 없습니다." />
    : <NextAction tone="human" status="목적 이해 카드 없음 · 다음: 목적 카드 쓰기" detail="이 회의의 목적을 내 말로 적어야 제출할 수 있습니다." />;
}

function StanceAside({ view }: Pick<TabProps, "view">) {
  const [hidden, setHidden] = useHidePrivate();
  const submitted = view.me.submitted;
  const mySubmittedAt = view.participants.find((p) => p.id === view.me.participantId)?.submittedAt ?? null;
  const shared = view.myCards.filter((c) => c.status === "shared").length;
  return (
    <div className={styles.aside}>
      <PropertyPanel>
        {submitted && mySubmittedAt ? <PropertyField name="제출">{formatDateTime(mySubmittedAt, view.meeting.createdAt)} · 카드 {shared}개 공유</PropertyField> : null}
        <PropertyField name="공개 범위">
          <span className={styles.asideNote}>{submitted ? "작업물 원문과 후보는 나만 봅니다. 카드는 모든 참석자가 봅니다." : "작업물·후보·카드는 제출 전까지 나만 봅니다."}</span>
          {submitted ? null : <OthersLocked view={view} />}
          <div>
            <Button size="sm" aria-pressed={hidden} icon={hidden ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />} onClick={() => setHidden(!hidden)}>
              비공개 영역 가리기
            </Button>
          </div>
        </PropertyField>
      </PropertyPanel>
    </div>
  );
}
