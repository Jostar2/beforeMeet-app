// 쓰임새: 반복 목록(회의, 안건, 판례, 분류함 큐). 카드 여러 개 대신 바깥 테두리 1개 + 행 구분선(ui-rules 4절).
// 행: 제목 14 + 메타 12 한 줄, 오른쪽 상태 1칸, 행 동작 칸(⋯ 메뉴 등). 행을 누르는 동작은 href 또는 onSelect.
import Link from "next/link";
import type { ReactNode } from "react";
import { Meta } from "./Meta";
import styles from "./List.module.css";

export interface ListProps {
  children: ReactNode;
  /** 목록 이름(보조기기). 보이는 제목이 있으면 labelledBy를 쓴다. */
  label?: string;
  labelledBy?: string;
  /** 목록 위 머리 줄(제목 + 오른쪽 동작). 보통은 목록 밖 h2를 쓰고 이것은 비운다. */
  head?: ReactNode;
  id?: string;
  className?: string;
}

export function List({ children, label, labelledBy, head, id, className }: ListProps) {
  const cls = [styles.list, className ?? ""].filter(Boolean).join(" ");
  if (!head) return <ul className={cls} id={id} aria-label={label} aria-labelledby={labelledBy}>{children}</ul>;
  return (
    <div className={cls} id={id}>
      <div className={styles.head}>{head}</div>
      <ul className={styles.rows} aria-label={label} aria-labelledby={labelledBy}>{children}</ul>
    </div>
  );
}

export interface ListRowProps {
  title: ReactNode;
  /** 메타 한 줄. 배열이면 " · "로 잇는다. */
  meta?: ReactNode | ReactNode[];
  /** 오른쪽 상태 1칸(Label 1개 또는 글자). */
  status?: ReactNode;
  /** 행 동작 칸(⋯ 메뉴, 작은 버튼). 행을 누르는 동작과 따로 눌린다. */
  actions?: ReactNode;
  /** "hover": 마우스 기기에서 행에 올리거나 포커스·선택했을 때만 동작 칸을 보인다. 기본 "always". */
  revealActions?: "always" | "hover";
  /** 왼쪽 아이콘·아바타 칸 */
  leading?: ReactNode;
  /** 행을 누르면 갈 주소(행 전체가 링크) */
  href?: string;
  /** 행을 누르면 고르기(목록·상세 화면). href와 같이 쓰지 않는다. */
  onSelect?: () => void;
  /** 고른 행(옅은 배경, aria-current) */
  selected?: boolean;
  /** 제목 요소 id(행 동작 버튼이 aria-describedby로 가리킬 때) */
  titleId?: string;
  id?: string;
  className?: string;
  /** 제목 아래 추가 내용(드물게). 행 높이 68을 넘기지 않게 짧게. */
  children?: ReactNode;
}

export function ListRow({ title, meta, status, actions, revealActions = "always", leading, href, onSelect, selected, titleId, id, className, children }: ListRowProps) {
  const interactive = Boolean(href || onSelect);
  const cls = [
    styles.row,
    interactive ? styles.interactive : "",
    selected ? styles.selected : "",
    revealActions === "hover" ? styles.revealOnHover : "",
    className ?? "",
  ].filter(Boolean).join(" ");
  const current = selected ? "true" : undefined;
  let titleEl: ReactNode;
  if (href) {
    titleEl = <Link href={href} id={titleId} className={[styles.title, styles.stretch].join(" ")} aria-current={current}>{title}</Link>;
  } else if (onSelect) {
    titleEl = <button type="button" id={titleId} className={[styles.title, styles.stretch].join(" ")} aria-current={current} onClick={onSelect}>{title}</button>;
  } else {
    titleEl = <span id={titleId} className={styles.title}>{title}</span>;
  }
  return (
    <li className={cls} id={id}>
      {leading ? <span className={styles.leading}>{leading}</span> : null}
      <div className={styles.main}>
        {titleEl}
        {Array.isArray(meta) ? <Meta items={meta} truncate as="span" className={styles.meta} /> : meta ? <span className={styles.meta}>{meta}</span> : null}
        {children}
      </div>
      {status ? <span className={styles.status}>{status}</span> : null}
      {actions ? <span className={styles.actions}>{actions}</span> : null}
    </li>
  );
}

/** 목록이 비었을 때 목록 안 한 줄. */
export function ListEmpty({ children }: { children: ReactNode }) {
  return <li className={styles.empty}>{children}</li>;
}
