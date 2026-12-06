// 공개 전 상태판: 공개 전에는 "누가 냈는지"와 수만 보인다. 내용은 서버 뷰에도 없다(answeredIds·submittedAt만 쓴다).
// 머리글자 원(낸 사람은 채움, 아직은 테두리) + 수 "2/4" + 이름 두 줄(낸 사람 / 아직) + 공개 조건 한 문장.
// 역할 구분은 머리글자와 이름 글자로 한다(색만으로 구분하지 않는다).
import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { LOCK_TEXT } from "../../labels";
import { personOf } from "./model";
import styles from "./SealBoard.module.css";

export interface SealEntry {
  id: string;
  name: string;
  roleLabel: string;
  done: boolean;
}

const initialOf = (name: string) => Array.from(name.trim())[0] ?? "?";
const who = (e: SealEntry) => (e.roleLabel ? `${e.roleLabel} ${e.name}` : e.name);

/** 사례의 답할 사람과 낸 사람(답 내용 없음). */
export function caseSealEntries(view: MeetingView, c: Pick<CaseView, "answerTargets" | "answeredIds">): SealEntry[] {
  return c.answerTargets.map((id) => ({ ...personOf(view, id), done: c.answeredIds.includes(id) }));
}

/** 목록 행 메타용 한 줄 표시("●●○○"). 글자 수는 옆의 "제출 2/4"가 말하므로 보조기기에는 숨긴다. */
export function SealDots({ entries }: { entries: SealEntry[] }) {
  return (
    <span className={styles.dots} aria-hidden="true">
      {entries.map((e) => (e.done ? "●" : "○")).join("")}
    </span>
  );
}

export interface SealBoardProps {
  entries: SealEntry[];
  /** 무엇을 냈는지(예: "답", "입장") */
  noun: string;
  /** 공개 조건 한 문장(실제 조건과 같아야 한다) */
  condition: ReactNode;
  /** 제목 한 줄(예: 사례 질문). 없으면 수만 보인다. */
  title?: ReactNode;
  /** panel: 들어간 면(목록 행 안). plain: 면 없이(바깥 목록이 테두리를 가진 곳). */
  variant?: "panel" | "plain";
  id?: string;
}

export function SealBoard({ entries, noun, condition, title, variant = "panel", id }: SealBoardProps) {
  const done = entries.filter((e) => e.done);
  const waiting = entries.filter((e) => !e.done);
  return (
    <div id={id} className={[styles.board, variant === "panel" ? styles.panel : ""].filter(Boolean).join(" ")}>
      <div className={styles.head}>
        <Lock size={16} className={styles.lock} aria-hidden="true" />
        <p className={styles.count}>
          <span className="sr-only">{noun} 제출 </span>
          {done.length}<span className={styles.total}>/{entries.length}</span>
        </p>
        <ul className={styles.faces} aria-hidden="true">
          {entries.map((e) => (
            <li key={e.id} className={styles.face} data-done={e.done || undefined}>{initialOf(e.name)}</li>
          ))}
        </ul>
        {title ? <p className={styles.title}>{title}</p> : null}
      </div>
      <dl className={styles.names}>
        {done.length > 0 ? <div><dt>{LOCK_TEXT.doneKey}</dt><dd>{done.map(who).join(" · ")}</dd></div> : null}
        {waiting.length > 0 ? <div><dt>{LOCK_TEXT.waitKey}</dt><dd>{waiting.map(who).join(" · ")}</dd></div> : null}
      </dl>
      <p className={styles.condition}>{condition}</p>
    </div>
  );
}
