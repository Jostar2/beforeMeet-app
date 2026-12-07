"use client";
// "처리됨" 목록: 수락·기각·병합한 항목. 사라지지 않고 남는다(Figma resolve와 다르게). 고치기·되돌리기는 고른 항목의 상세(DoneDetail)에서.
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Label } from "../../kit/Label";
import { List, ListEmpty, ListRow } from "../../kit/List";
import { CATEGORY_LABEL, DIVERGENCE_STATUS_LABEL, ROUTE_LABEL } from "../../labels";
import { agendaLabel } from "../cases/model";
import { RoleTokens } from "./People";
import { queueButtonId, rolesText } from "./Queue";
import styles from "./triage.module.css";

export function DoneList({ view, items, selectedId, onSelect }: { view: MeetingView; items: Divergence[]; selectedId: string | null; onSelect: (id: string) => void }) {
  // 모두 같은 처리 상태면 행마다 Label을 붙이지 않고 메타 글자로만 쓴다(같은 사실을 반복하지 않는다).
  const uniform = items.length > 0 && items.every((d) => d.status === items[0].status);
  return (
    <section aria-label="처리한 항목">
      <List label="처리한 갈린 지점">
        {items.length === 0 ? <ListEmpty>처리한 항목이 여기에 남습니다.</ListEmpty> : items.map((d) => (
          <ListRow key={d.id} titleId={queueButtonId(d.id)} selected={d.id === selectedId} onSelect={() => onSelect(d.id)}
            leading={<RoleTokens view={view} ids={d.participantIds} />}
            title={<span className={styles.clamp}>{d.summary}</span>}
            meta={[uniform ? DIVERGENCE_STATUS_LABEL[d.status] : null, rolesText(view, d.participantIds), agendaLabel(view, d.agendaId), CATEGORY_LABEL[d.category],
              d.status === "accepted" ? ROUTE_LABEL[d.route] : null, d.evidenceChanged ? "근거 변경됨" : null]}
            status={uniform ? undefined : <Label tone={d.status === "accepted" ? "success" : "neutral"}>{DIVERGENCE_STATUS_LABEL[d.status]}</Label>} />
        ))}
      </List>
    </section>
  );
}
