"use client";
// 여는 사람: 결정 노트에서 기록을 골라 이 회의 브리프에 연결·해제한다(link-precedent). 담당: B3.
// 상자 없이 그린다. 브리프의 "관련 결정 노트" 아래 접힌 줄(Collapsible) 안에 들어간다.
import Link from "next/link";
import { useState } from "react";
import type { PrecedentListItem } from "@/domain/view-types";
import { errorMessage, getCasebook } from "../../api";
import { casebookPath } from "../../format";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { DoneNote } from "../../kit/DoneNote";
import { Label } from "../../kit/Label";
import { Select } from "../../kit/Field";
import { objectParticle, PRECEDENT_STATUS_LABEL } from "../../labels";
import { noticeStage, useStageNotice } from "../stageNotice";
import type { TabProps } from "../types";
import styles from "./brief.module.css";

export function PrecedentLinker({ view, token, send }: Pick<TabProps, "view" | "token" | "send">) {
  const [list, setList] = useState<PrecedentListItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 성공은 상자 없이 한 줄(DoneNote), 단계가 바뀌면 그리지 않는다(성공 알림 공통 규칙)
  const [notice, setNotice] = useStageNotice(noticeStage(view));

  const linked = new Set(view.precedentLinks.map((l) => l.precedentId));
  const choices = (list ?? []).filter((p) => !linked.has(p.id));

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setList(await getCasebook(token, { status: "active" }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  async function toggle(precedentId: string, linkedNow: boolean, code: string) {
    setBusy(precedentId);
    setError(null);
    setNotice(null);
    try {
      await send({ type: "link-precedent", precedentId, linked: linkedNow });
      setNotice(linkedNow ? `${code}${objectParticle(Number(code.match(/\d+$/)?.[0] ?? 0))} 연결했습니다.` : `${code} 연결을 풀었습니다.`);
      if (linkedNow) setPicked("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const pickedItem = choices.find((p) => p.id === picked);

  return (
    <div className={styles.linker}>
      {view.precedentLinks.length > 0 ? (
        <ul className={styles.linkedList} aria-label="연결된 결정 노트">
          {view.precedentLinks.map((l) => (
            <li key={l.precedentId}>
              <Link href={casebookPath(l.code)} className={styles.code}>{l.code}</Link>
              {l.status !== "active" ? <Label>{PRECEDENT_STATUS_LABEL[l.status]}</Label> : null}
              <span className={styles.linkedText}>{l.statement}</span>
              <Button size="sm" variant="ghost" loading={busy === l.precedentId} onClick={() => void toggle(l.precedentId, false, l.code)} aria-label={`${l.code} 연결 해제`}>
                연결 해제
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.muted}>비슷한 결정이 있었다면 연결해 회의 전에 함께 읽게 하세요.</p>
      )}
      {view.precedentLinks.some((l) => l.status === "superseded") ? (
        <p className={styles.muted}>대체된 결정 노트는 브리프에 나오지 않습니다. 대체한 결정 노트를 연결하세요.</p>
      ) : null}

      {list === null ? (
        <div><Button size="sm" onClick={() => void load()} loading={loading} loadingLabel="불러오는 중">결정 노트에서 고르기</Button></div>
      ) : choices.length === 0 ? (
        <p className={styles.muted}>더 연결할 유효 결정 노트가 없습니다.</p>
      ) : (
        <form className={styles.linkForm} onSubmit={(e) => { e.preventDefault(); if (pickedItem) void toggle(pickedItem.id, true, pickedItem.code); }}>
          <Select
            label="연결할 결정 노트"
            value={picked}
            placeholder="결정 노트를 고르세요"
            onValueChange={(nextValue) => setPicked(nextValue)}
            options={choices.map((p) => ({ value: p.id, label: `${p.code} · ${p.statement.slice(0, 60)}${p.statement.length > 60 ? "…" : ""}` }))}
          />
          <Button type="submit" size="sm" disabled={!pickedItem} loading={!!pickedItem && busy === pickedItem.id}>연결</Button>
        </form>
      )}
      <LiveRegion>
        {error ? <Alert tone="error" announce={false} onDismiss={() => setError(null)}>{error}</Alert> : null}
        {!error && notice ? <DoneNote>{notice}</DoneNote> : null}
      </LiveRegion>
    </div>
  );
}
