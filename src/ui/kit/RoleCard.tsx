// 쓰임새: 한 사람의 입장·답 칸(ui-rules 10절 "역할 톤과 역할 카드", 4절 상자). 역할 카드 줄(RoleCardRow) 안에 나란히 둔다.
// 머리: 역할 토큰 + 역할 + 이름(합성 참석자면 "합성 예시", 내 카드면 "나"). 본문 슬롯, 바닥 상태 슬롯.
// state는 서버가 준 상태만 그린다(화면이 공개·진행을 지어내지 않는다):
//   revealed 내용 보임 · locked 냈지만 공개 전(장식 줄만, 실제 내용은 DOM에 없다) · pending 아직 안 냄 · mine 내 것(역할 톤 테두리).
// locked·pending은 children을 받아도 그리지 않는다. 장식 줄은 언제나 같은 3줄이며 길이·개수가 내용에서 나오지 않는다.
// 카드는 1px 테두리, 그림자 없음. 안에 상자를 더 두지 않는다(상태 줄도 글자와 선형 자물쇠만).
// 쓰는 쪽 주의(ui-rules 10절, 4줄):
//   1) 톤은 rolePerson(view, id)로만 얻는다(걸러낸 목록을 roleTone에 넘기지 않는다).
//   2) 잠긴·아직 카드에는 내용을 넘기지 않는다: children뿐 아니라 footer·mark(모든 상태에서 그려진다)에도 내용이나 내용에서 나온 값을 넣지 않는다.
//   3) 옅은 면(--tone-soft) 위 글자는 --tone-text만 쓴다(--tone은 원 바탕·선 전용, 청록은 옅은 면 위 4.45:1).
//   4) RoleCardRow는 폭이 정해지는 블록 자리에 둔다(가로 flex·start 정렬 안에서는 폭 0으로 접힐 수 있다). 카드가 상자 깊이 1을 쓰므로 테두리 상자 둘 안에 넣지 않는다.
import { Lock } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { SyntheticMark } from "../demo/SyntheticMark";
import { ROLE_TEXT } from "../labels";
import type { RoleTone } from "../role";
import { RoleToken } from "./RoleToken";
import styles from "./RoleCard.module.css";

export type RoleCardState = "revealed" | "locked" | "pending" | "mine";

export interface RoleCardProps {
  state: RoleCardState;
  tone: RoleTone;
  /** 머리글자(role.ts roleInitial) */
  initial: string;
  /** 프로필 이미지 경로(선택) */
  avatarSrc?: string;
  roleLabel: string;
  name: string;
  /** 체험 회의의 합성 참석자 */
  synthetic?: boolean;
  /** 머리 오른쪽 표시(예: 인용된 답의 "갈림"). 서버·AI가 준 값만 넣는다. */
  mark?: ReactNode;
  /** 본문. revealed·mine에서만 그린다. */
  children?: ReactNode;
  /** 바닥 상태 줄. 비우면 상태 기본값(locked: 자물쇠 + "비공개로 냈음", pending: "아직", 나머지: 없음). */
  footer?: ReactNode;
  /** RoleCardRow(ul) 안에서는 li(기본). 줄 밖에 혼자 두면 div·article. */
  as?: "li" | "div" | "article";
  /** 줄의 폭 전체를 쓴다(예: 내 카드 안에서 답을 쓰는 동안). */
  wide?: boolean;
  /**
   * 공개 순간 전환(revealed에서만): 잠긴 카드와 같은 장식 줄의 가림이 본문 위에 놓였다가 왼쪽부터 걷힌다(240ms, opacity·clip-path만).
   * 본문 글자는 처음부터 DOM에 있고 가림은 장식(aria-hidden)이라 접근 가능한 이름이 바뀌지 않는다. 끝나면 부모가 끈다(animationend).
   * 움직임 줄이기면 그리지 않는다(CSS). 재생할지(그 한 번인지)는 부르는 쪽이 정한다.
   */
  unveil?: boolean;
  id?: string;
  className?: string;
}

function defaultFooter(state: RoleCardState): ReactNode {
  if (state === "locked") return <><Lock size={14} aria-hidden="true" className={styles.lock} />{ROLE_TEXT.locked}</>;
  if (state === "pending") return ROLE_TEXT.pending;
  return null;
}

export function RoleCard({ state, tone, initial, avatarSrc, roleLabel, name, synthetic = false, mark, children, footer, as: Tag = "li", wide = false, unveil = false, id, className }: RoleCardProps) {
  const showsContent = state === "revealed" || state === "mine";
  const foot = footer ?? defaultFooter(state);
  return (
    <Tag id={id} className={[styles.card, wide ? styles.wide : "", className ?? ""].filter(Boolean).join(" ")} data-state={state} data-role-tone={tone}>
      <div className={styles.head}>
        <RoleToken tone={tone} initial={initial} avatarSrc={avatarSrc} />
        <p className={styles.who}>
          <span className={styles.role}>{roleLabel || name}</span>
          <span className={styles.name}>
            {roleLabel ? name : null}
            {synthetic ? <SyntheticMark /> : null}
            {state === "mine" ? <span className={styles.me}>{roleLabel ? " · " : ""}{ROLE_TEXT.me}</span> : null}
          </span>
        </p>
        {mark ? <div className={styles.mark}>{mark}</div> : null}
      </div>
      {state === "locked" ? (
        // 장식: 고정 3줄. 실제 내용 길이와 무관하다.
        <div className={styles.lines} aria-hidden="true"><span /><span /><span /></div>
      ) : showsContent && children != null ? (
        <div className={[styles.body, unveil && state === "revealed" ? styles.unveilBody : ""].filter(Boolean).join(" ")}>
          {children}
          {unveil && state === "revealed" ? <div className={styles.veil} aria-hidden="true" data-veil=""><span /><span /><span /></div> : null}
        </div>
      ) : null}
      {foot ? <div className={styles.foot}>{foot}</div> : null}
    </Tag>
  );
}

export interface RoleCardRowProps {
  /** RoleCard들(as="li") */
  children: ReactNode;
  /** 목록 이름(보조기기용, 예: "역할별 답") */
  label?: string;
  /** 줄 전체에 붙일 클래스(예: 공개 순간 1회 전환 "enter-rise") */
  className?: string;
  id?: string;
  /** 넓은 줄(720px 이상)의 열 수. 카드가 3장이면 3을 넘겨 빈 칸 없이 채운다. 2~4, 기본 4. */
  columns?: number;
}

/**
 * 같은 높이 격자. 줄 자신의 폭으로 열 수를 고른다(사이드바·속성 열이 있어도 칸이 좁아지지 않게):
 * 720px 이상 4열(columns), 420px 이상 2열, 그 아래 1열(잠김·아직 카드는 한 줄로 줄인다). 5명 이상이면 다음 줄로 넘긴다. 가로 넘침 없음.
 */
export function RoleCardRow({ children, label, className, id, columns = 4 }: RoleCardRowProps) {
  const cols = Math.min(4, Math.max(2, Math.round(columns)));
  return (
    <div className={styles.rowWrap}>
      <ul id={id} className={[styles.row, className ?? ""].filter(Boolean).join(" ")} aria-label={label}
        style={cols === 4 ? undefined : ({ "--role-cols": cols } as CSSProperties)}>{children}</ul>
    </div>
  );
}
