// 공개 전 상태판: 잠긴 사례는 "누가 냈는지"와 수만 보인다. 내용은 서버 뷰에도 없다(answerTargets·answeredIds만 쓴다).
// 수 "2/4"(핵심 수치 28/700) + 머리글자 원(낸 사람 채움 → 아직 테두리, 아래 이름 줄과 같은 순서) + 이름 줄.
// 머리글자는 역할 첫 글자(없으면 이름 첫 글자). 역할 구분은 글자로 하고 색만으로 구분하지 않는다.
// 공개 조건 문장은 상태판마다 반복하지 않고 개요의 공개 전 현황 섹션에 한 번 둔다(LOCK_TEXT.caseCondition. 사례 탭에는 두지 않는다, E4 4차).
import Image from "next/image";
import { Fragment, type ReactNode } from "react";
import { LOCK_TEXT } from "../../labels";
import { SyntheticMark } from "../../demo/SyntheticMark";
import { RoleToken } from "../../kit/RoleToken";
import { roleAvatarSrc } from "../../role";
import { initialOf, type LockEntry } from "./model";
import styles from "./LockBoard.module.css";

const who = (e: LockEntry) => (e.roleLabel ? `${e.roleLabel} ${e.name}` : e.name);

/** 이름 줄: "역할 이름 · 역할 이름". 합성 참석자는 이름 뒤에 "합성 예시"를 붙인다. */
function Names({ list }: { list: LockEntry[] }) {
  if (!list.some((e) => e.synthetic)) return <>{list.map(who).join(" · ")}</>;
  // 모두 합성 참석자면 표시를 끝에 한 번만("나래 · 다온 · 라온 (모두 합성 예시)"). 섞여 있으면 합성인 이름마다 붙인다.
  if (list.every((e) => e.synthetic)) return <>{list.map(who).join(" · ")}<SyntheticMark all={list.length > 1} /></>;
  return (
    <>
      {list.map((e, i) => (
        <Fragment key={e.id}>
          {i > 0 ? " · " : null}
          <span className={styles.who}>{who(e)}{e.synthetic ? <SyntheticMark /> : null}</span>
        </Fragment>
      ))}
    </>
  );
}

/** 목록 행 메타용 한 줄 표시("●●○○"). 수는 옆의 "제출 2/4"가 말하므로 보조기기에는 숨긴다. */
export function LockDots({ entries }: { entries: LockEntry[] }) {
  return (
    <span className={styles.dots} aria-hidden="true">
      {/* 점마다 그 사람의 역할 톤(낸 사람 채움 ●, 아직 ○). 색만으로 구분하지 않는다: 옆에 "제출 2/4" 글자가 있다. */}
      {entries.map((e) => <span key={e.id} className={styles.dot} data-role-tone={e.tone ?? 6}>{e.done ? "●" : "○"}</span>)}
    </span>
  );
}

export interface LockBoardProps {
  entries: LockEntry[];
  /** 무엇을 냈는지(보조기기용, 예: "답") */
  noun: string;
  /** 같은 줄의 제목(예: 사례 질문). 개요의 행에서 쓴다. */
  title?: ReactNode;
  /** panel: 사례 안의 들어간 면(이름 두 줄). row: 개요 목록 행(아직 낸 사람만 한 줄). */
  variant?: "panel" | "row";
}

export function LockBoard({ entries, noun, title, variant = "panel" }: LockBoardProps) {
  const done = entries.filter((e) => e.done);
  const waiting = entries.filter((e) => !e.done);
  return (
    <div className={[styles.board, variant === "panel" ? styles.panel : ""].filter(Boolean).join(" ")}>
      <div className={styles.head}>
        <Image
          src="/images/3d/lock_closed.webp"
          alt=""
          width={variant === "panel" ? 36 : 28}
          height={variant === "panel" ? 36 : 28}
          unoptimized
          className={variant === "panel" ? styles.lockArtPanel : styles.lockArtRow}
          aria-hidden="true"
        />
        <p className={styles.count}>
          <span className="sr-only">{noun} 제출 </span>
          {done.length}<span className={styles.total}>/{entries.length}</span>
        </p>
        <ul className={styles.faces} aria-hidden="true">
          {entries.map((e) => (
            // 역할 톤 토큰(같은 회의의 다른 화면과 같은 색): 낸 사람은 채움, 아직은 속이 빈 원.
            <li key={e.id} className={styles.face} data-done={e.done || undefined}><RoleToken tone={e.tone ?? 6} initial={initialOf(e)} avatarSrc={roleAvatarSrc(e.tone ?? 6)} size="sm" hollow={!e.done} /></li>
          ))}
        </ul>
        {title ? <p className={styles.title}>{title}</p> : null}
      </div>
      {variant === "panel" ? (
        <dl className={styles.names}>
          {done.length > 0 ? <div><dt>{LOCK_TEXT.doneKey}</dt><dd><Names list={done} /></dd></div> : null}
          {waiting.length > 0 ? <div><dt>{LOCK_TEXT.waitKey}</dt><dd><Names list={waiting} /></dd></div> : null}
        </dl>
      ) : waiting.length > 0 ? (
        <p className={styles.waiting}><span className={styles.waitKey}>{LOCK_TEXT.waitKey}</span><span className={styles.waitSep} aria-hidden="true">·</span><Names list={waiting} /></p>
      ) : null}
    </div>
  );
}
