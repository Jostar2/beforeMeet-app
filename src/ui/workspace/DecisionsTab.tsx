"use client";
// 결정 탭. 담당: B3. 명세: docs/spec/screens.md "결정" (DACI, rfcbot, MADR)
// 결정권자 판정·승인 조건은 서버가 정한다. 화면은 잠금 이유를 미리 보이고, 거부 문장을 그대로 보인다.
import { useEffect, useState } from "react";
import type { PrecedentListItem } from "@/domain/view-types";
import { errorMessage, getCasebook } from "../api";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { peopleOf, useFocusTarget } from "./brief/shared";
import { AgendaDecision } from "./decisions/AgendaDecision";
import { currentDecision, precedentCodeOf } from "./decisions/model";
import type { TabProps } from "./types";
import styles from "./decisions/decisions.module.css";

export function DecisionsTab({ view, token, send, navigate, focusId }: TabProps) {
  useFocusTarget(focusId);
  const meId = view.me.participantId;
  const agenda = [...view.agenda].sort((a, b) => a.position - b.position);

  // 판례 목록이 필요한 때: 내가 결정권자인 안건에 쓸 수 있는 결정이 있거나(대체할 판례 고르기),
  // 승인된 결정의 판례 코드를 타임라인에서 못 찾을 때.
  const needsList = view.me.submitted && (
    agenda.some((a) => a.ownerId === meId && currentDecision(view.decisions, a.id)?.status !== "approved")
    || view.decisions.some((d) => d.status === "approved" && !precedentCodeOf(d, view.timeline, null))
  );
  const approvedKey = view.decisions.filter((d) => d.status === "approved").map((d) => d.id).join(",");
  const [list, setList] = useState<{ key: string; items: PrecedentListItem[] | null; error: string | null }>({ key: "", items: null, error: null });

  useEffect(() => {
    if (!needsList) return;
    const ac = new AbortController();
    getCasebook(token, { status: "all" }, ac.signal).then(
      (items) => { if (!ac.signal.aborted) setList({ key: approvedKey, items, error: null }); },
      (e) => { if (!ac.signal.aborted) setList({ key: approvedKey, items: null, error: errorMessage(e) }); },
    );
    return () => ac.abort();
  }, [needsList, token, approvedKey]);

  if (!view.me.submitted) {
    return (
      <Alert tone="info" announce={false} title="입장을 제출하면 결정을 볼 수 있습니다" action={<Button size="sm" onClick={() => navigate("stance")}>내 입장으로</Button>}>
        결정과 후속 작업은 다른 사람의 입장에서 나온 내용이라 제출한 뒤에 보입니다.
      </Alert>
    );
  }
  if (agenda.length === 0) return <EmptyState message="안건이 없습니다. 여는 사람이 개요에서 안건을 추가하면 안건별 결정 카드가 생깁니다." />;

  const people = peopleOf(view);
  const decided = agenda.filter((a) => currentDecision(view.decisions, a.id)?.status === "approved").length;
  const mine = agenda.filter((a) => a.ownerId === meId).length;

  return (
    <div className={styles.tab}>
      <div className={styles.tabHead}>
        <h2 className={styles.tabTitle}>안건별 결정</h2>
        <p className={styles.muted}>
          승인 {decided}/{agenda.length}{mine > 0 ? ` · 내가 결정권자인 안건 ${mine}개` : ""}
        </p>
      </div>
      {agenda.map((a) => (
        <AgendaDecision
          key={a.id}
          agenda={a}
          view={view}
          send={send}
          navigate={navigate}
          people={people}
          precedents={list.items}
          precedentsError={list.error}
        />
      ))}
    </div>
  );
}
