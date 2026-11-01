"use client";
// 내 입장 탭(Fellow private/shared 분할 + Linear Triage 큐 + GitHub pending review). 명세: docs/spec/screens.md "내 입장". 담당: B1.
import { Eye, EyeOff } from "lucide-react";
import { useHidePrivate } from "../store";
import { useFocusTarget } from "./overview/hooks";
import { ArtifactPanel } from "./stance/ArtifactPanel";
import { CandidateQueue } from "./stance/CandidateQueue";
import { OthersCards } from "./stance/OthersCards";
import { SharedStance } from "./stance/SharedStance";
import type { TabProps } from "./types";
import styles from "./stance/Stance.module.css";

/** 제출하면 제출 버튼이 사라진다. 포커스를 새로 열린 "다른 사람의 입장"으로 옮긴다. */
function focusOthers() {
  requestAnimationFrame(() => {
    const el = document.getElementById("stance-others");
    if (!el) return;
    el.tabIndex = -1;
    el.focus();
  });
}

export function StanceTab({ view, send, focusId }: TabProps) {
  useFocusTarget(focusId);
  const [hidden, setHidden] = useHidePrivate();
  const pending = view.candidates.filter((c) => c.status === "pending").length;

  const status = view.me.submitted
    ? "제출했습니다. 받은 바꿔 말하기를 확인하고, 다른 사람의 카드를 바꿔 말해 보세요."
    : pending > 0
      ? `입장 후보 ${pending}개를 확인한 뒤 목적 이해 카드를 쓰고 제출하세요.`
      : "작업물에서 입장 후보를 뽑거나 직접 카드를 쓴 뒤 제출하세요. 제출해야 다른 사람의 입장이 보입니다.";

  return (
    <div className={styles.tab}>
      <div className={styles.tabHead}>
        <p className={styles.tabStatus}>{status}</p>
        <button type="button" className={styles.hideToggle} aria-pressed={hidden} onClick={() => setHidden(!hidden)}>
          {hidden ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
          비공개 영역 가리기
        </button>
      </div>
      <div className={styles.cols}>
        <ArtifactPanel view={view} send={send} />
        <CandidateQueue view={view} send={send} />
        <SharedStance view={view} send={send} onSubmitted={focusOthers} />
      </div>
      <OthersCards view={view} send={send} />
    </div>
  );
}
