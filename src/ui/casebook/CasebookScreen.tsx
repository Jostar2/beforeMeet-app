"use client";
// /casebook 판례집 목록. 명세: docs/spec/screens.md "/casebook", 규칙: docs/spec/ui-rules.md 4·5절.
// 구조: 거르기 한 줄(상태·분류·역할·검색) → "판례 n건" → List(행 = 코드 · 결정 한 줄, 메타 = 사례 · 분류 · 결정권자 · 작업반영 · 날짜, 오른쪽 상태 1개).
import Link from "next/link";
import { useEffect, useId, useMemo, useState } from "react";
import type { DivergenceCategory, PrecedentStatus } from "@/domain/types";
import type { PrecedentListItem } from "@/domain/view-types";
import { filterByRole, getCasebook } from "../api";
import { casebookPath, formatDate } from "../format";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { Label } from "../kit/Label";
import { List, ListEmpty, ListRow } from "../kit/List";
import { PageHeader } from "../kit/PageHeader";
import { CATEGORY_LABEL } from "../labels";
import { useSavedLinks } from "../store";
import buttonStyles from "../kit/Button.module.css";
import { accessErrorMessage, NoValidLinkError, useHydrated, withSavedToken } from "./access";
import styles from "./Casebook.module.css";

const CATEGORIES: DivergenceCategory[] = ["term", "constraint", "priority", "goal", "owner"];
type StatusFilter = PrecedentStatus | "all";
const secondaryLink = [buttonStyles.button, buttonStyles.secondary, buttonStyles.small].join(" ");

type Load =
  | { state: "loading" }
  | { state: "ready"; items: PrecedentListItem[] }
  | { state: "error"; message: string; noLink: boolean };

export function CasebookScreen() {
  const hydrated = useHydrated();
  const links = useSavedLinks();
  const [status, setStatus] = useState<StatusFilter>("active");
  const [category, setCategory] = useState<DivergenceCategory | "">("");
  const [role, setRole] = useState("");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [retry, setRetry] = useState(0);
  const id = useId();

  // 검색어는 입력이 멈춘 뒤 서버에 보낸다.
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const hasLinks = links.length > 0;
  useEffect(() => {
    if (!hydrated || !hasLinks) return;
    const ac = new AbortController();
    withSavedToken(links, (token) => getCasebook(token, { status, category: category || undefined, q: q || undefined }, ac.signal)).then(
      (items) => { if (!ac.signal.aborted) setLoad({ state: "ready", items }); },
      (e) => {
        if (ac.signal.aborted) return;
        setLoad({ state: "error", message: accessErrorMessage(e), noLink: e instanceof NoValidLinkError });
      },
    );
    return () => ac.abort();
  }, [hydrated, hasLinks, links, status, category, q, retry]);

  const items = useMemo(() => (load.state === "ready" ? filterByRole(load.items, role) : []), [load, role]);
  const filtered = status !== "active" || !!category || !!q || !!role.trim();

  if (!hydrated) return <Header />;
  if (!hasLinks) {
    return (
      <>
        <Header />
        <EmptyState
          message="회의 링크가 있어야 판례집을 볼 수 있습니다. 받은 개인 링크로 회의를 한 번 열면 이 브라우저에 저장됩니다."
          action={<Link href="/" className={secondaryLink}>내 회의로</Link>}
        />
      </>
    );
  }

  return (
    <>
      <Header />
      <div className={styles.body}>
        <form className={styles.filters} role="search" aria-label="판례 거르기" onSubmit={(e) => { e.preventDefault(); setQ(qInput.trim()); }}>
          <span className={styles.filter}>
            <label htmlFor={`${id}-status`}>상태</label>
            <select id={`${id}-status`} value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
              <option value="active">유효</option>
              <option value="superseded">대체됨</option>
              <option value="all">전체</option>
            </select>
          </span>
          <span className={styles.filter}>
            <label htmlFor={`${id}-category`}>분류</label>
            <select id={`${id}-category`} value={category} onChange={(e) => setCategory(e.target.value as DivergenceCategory | "")}>
              <option value="">전체</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </select>
          </span>
          <span className={styles.filter}>
            <label htmlFor={`${id}-role`}>역할</label>
            <input id={`${id}-role`} className={styles.roleInput} value={role} onChange={(e) => setRole(e.target.value)} placeholder="예: 백엔드" autoComplete="off"
              title="역할명이 같은 판례만" />
          </span>
          <span className={[styles.filter, styles.search].join(" ")}>
            <label htmlFor={`${id}-q`} className="sr-only">검색</label>
            <input id={`${id}-q`} type="search" value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="사례·결정 문장 검색" autoComplete="off" />
          </span>
        </form>

        {load.state === "loading" ? <p className={styles.muted} role="status">판례를 불러오는 중입니다.</p> : null}
        {load.state === "error" ? (
          <Alert
            tone="error"
            title={load.noLink ? "판례집을 열 수 있는 링크가 없습니다" : "판례를 불러오지 못했습니다"}
            action={load.noLink ? undefined : <Button size="sm" onClick={() => { setLoad({ state: "loading" }); setRetry((n) => n + 1); }}>다시 불러오기</Button>}
          >
            {load.message}
          </Alert>
        ) : null}
        {load.state === "ready" ? (
          <section aria-labelledby={`${id}-count`} className={styles.results}>
            <p id={`${id}-count`} className={styles.count} role="status">
              {items.length > 0 ? `판례 ${items.length}건` : filtered ? "조건에 맞는 판례가 없습니다. 거르기를 넓혀 보세요." : "결정권자가 결정을 승인하면 여기에 판례가 쌓입니다."}
            </p>
            {items.length > 0 ? <PrecedentList items={items} /> : null}
          </section>
        ) : null}
      </div>
    </>
  );
}

function Header() {
  return <PageHeader title="판례집" meta={<p className={styles.lead}>결정권자가 승인한 결정. 고치지 않고 새 결정으로 대체합니다.</p>} />;
}

/** 오른쪽 상태 1개: 대체됨(→ 새 코드)만 Label. 유효는 기본값이라 그리지 않는다. */
function statusOf(p: PrecedentListItem) {
  if (p.status === "superseded") return <Label title="새 판례로 대체됨">대체됨{p.supersededByCode ? ` → ${p.supersededByCode}` : ""}</Label>;
  return null;
}

function PrecedentList({ items }: { items: PrecedentListItem[] }) {
  // 같은 해면 연도를 뺀다. 기준 시각은 처음 그릴 때 한 번 정한다.
  const [now] = useState(() => Date.now());
  return (
    <List label="판례 목록">
      {items.length === 0 ? <ListEmpty>판례가 없습니다.</ListEmpty> : items.map((p) => (
        <ListRow
          key={p.id}
          href={casebookPath(p.code)}
          title={<><span className={styles.code}>{p.code}</span> {p.statement}</>}
          meta={[
            p.caseSummary || p.agendaQuestion,
            p.categories.length > 0 ? p.categories.map((c) => CATEGORY_LABEL[c]).join("·") : null,
            `결정권자 ${p.owner.name} · ${p.owner.roleLabel}`,
            p.actionsTotal > 0 ? `작업반영 ${p.actionsReflected}/${p.actionsTotal}` : null,
            formatDate(p.createdAt, now),
            p.evidenceChanged ? <span key="ev" className={styles.changed} title="승인 뒤 인용한 입장 카드가 바뀌었습니다. 판례 내용은 그대로입니다.">근거 변경됨</span> : null,
          ]}
          status={statusOf(p)}
        />
      ))}
    </List>
  );
}
