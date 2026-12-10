"use client";
// 갈린 지점의 관련 참석자 표시(역할 토큰 + 역할·이름). 톤은 rolePerson(view, id)로만 얻는다(ui-rules 10절).
// 토큰은 장식이다: 옆에 역할·이름 글자가 있거나(People) 같은 행 메타에 역할 글자가 있다(RoleTokens). 색만으로 구분하지 않는다.
import type { MeetingView } from "@/domain/view-types";
import { RoleToken } from "../../kit/RoleToken";
import { roleAvatarSrc, rolePerson } from "../../role";
import styles from "./triage.module.css";

/** 목록 행 앞 토큰 묶음(셋까지 + "+n"). */
export function RoleTokens({ view, ids }: { view: MeetingView; ids: readonly string[] }) {
  if (ids.length === 0) return null;
  return (
    <span className={styles.tokens} aria-hidden="true">
      {ids.slice(0, 3).map((id) => { const p = rolePerson(view, id); return <RoleToken key={id} tone={p.tone} initial={p.initial} avatarSrc={roleAvatarSrc(p.tone)} size="sm" />; })}
      {ids.length > 3 ? <span className={styles.tokensMore}>+{ids.length - 3}</span> : null}
    </span>
  );
}

/** 사실 줄의 관련 참석자: 사람마다 토큰 + "역할 · 이름". */
export function People({ view, ids }: { view: MeetingView; ids: readonly string[] }) {
  return (
    <span className={styles.people}>
      {ids.map((id) => {
        const p = rolePerson(view, id);
        return (
          <span key={id} className={styles.person}>
            <RoleToken tone={p.tone} initial={p.initial} avatarSrc={roleAvatarSrc(p.tone)} size="sm" />
            {p.roleLabel ? `${p.roleLabel} · ${p.name}` : p.name}
          </span>
        );
      })}
    </span>
  );
}
