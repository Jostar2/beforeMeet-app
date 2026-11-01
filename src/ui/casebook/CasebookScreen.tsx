"use client";
// /casebook 판례집 목록. 담당: B3. 명세: docs/spec/screens.md "/casebook"
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { DivergenceCategory, PrecedentStatus } from "@/domain/types";
import type { PrecedentListItem } from "@/domain/view-types";
import { filterByRole, getCasebook } from "../api";
import { casebookPath, formatDate } from "../format";
import { Alert } from "../kit/Alert";
import { Badge } from "../kit/Badge";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { Select, TextField } from "../kit/Field";
import { PageHeader } from "../kit/PageHeader";
import { ReflectionStatus } from "../kit/StatusLozenge";
import { CATEGORY_LABEL, PRECEDENT_STATUS_LABEL } from "../labels";
import { useSavedLinks } from "../store";
import { accessErrorMessage, NoValidLinkError, useHydrated, withSavedToken } from "./access";
import styles from "./Casebook.module.css";

const CATEGORIES: DivergenceCategory[] = ["term", "constraint", "priority", "goal", "owner"];
type StatusFilter = PrecedentStatus | "all";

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
          action={<Link href="/" className={styles.linkButton}>내 회의로</Link>}
        />
      </>
    );
  }

  return (
    <>
      <Header />
      <form className={styles.filters} role="search" aria-label="판례 거르기" onSubmit={(e) => { e.preventDefault(); setQ(qInput.trim()); }}>
        <Select
          label="상태"
          value={status}
          onChange={(e) => setStatus(e.target.value as StatusFilter)}
          options={[{ value: "active", label: "유효" }, { value: "superseded", label: "대체됨" }, { value: "all", label: "전체" }]}
        />
        <Select
          label="분류"
          value={category}
          placeholder="전체"
          onChange={(e) => setCategory(e.target.value as DivergenceCategory | "")}
          options={CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))}
        />
        <TextField label="역할" value={role} onChange={(e) => setRole(e.target.value)} placeholder="예: 백엔드" autoComplete="off" hint="역할명이 같은 판례만" />
        <TextField label="검색" type="search" value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="사례·결정 문장" autoComplete="off" hint="입력을 멈추면 찾습니다" />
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
        items.length === 0 ? (
          <EmptyState message={filtered ? "조건에 맞는 판례가 없습니다. 필터를 넓혀 보세요." : "결정권자가 결정을 승인하면 여기에 판례가 쌓입니다."} />
        ) : (
          <>
            <p className={styles.count} role="status">판례 {items.length}건</p>
            <PrecedentList items={items} />
          </>
        )
      ) : null}
    </>
  );
}

function Header() {
  return <PageHeader title="판례집" eyebrow="승인된 결정" />;
}

function StatusCell({ p }: { p: PrecedentListItem }) {
  return (
    <span className={styles.statusCell}>
      <Badge tone={p.status === "active" ? "success" : "neutral"}>{PRECEDENT_STATUS_LABEL[p.status]}</Badge>
      {p.status === "superseded" && p.supersededByCode ? (
        <span>→ <Link href={casebookPath(p.supersededByCode)} className={styles.code}>{p.supersededByCode}</Link></span>
      ) : null}
      {p.evidenceChanged ? <Badge tone="warn" title="승인 뒤 인용한 입장 카드가 바뀌었습니다. 판례 내용은 그대로입니다.">근거 변경됨</Badge> : null}
    </span>
  );
}

function Categories({ list }: { list: DivergenceCategory[] }) {
  if (list.length === 0) return <span className={styles.muted}>없음</span>;
  return <span className={styles.badges}>{list.map((c) => <Badge key={c} tone={c === "goal" || c === "owner" ? "coral" : "neutral"}>{CATEGORY_LABEL[c]}</Badge>)}</span>;
}

function PrecedentList({ items }: { items: PrecedentListItem[] }) {
  // 같은 해면 연도를 뺀다. 기준 시각은 처음 그릴 때 한 번 정한다.
  const [now] = useState(() => Date.now());
  return (
    <div className={styles.listWrap}>
      <table className={styles.table}>
        <caption className="sr-only">판례 목록</caption>
        <thead>
          <tr>
            <th scope="col">코드</th>
            <th scope="col">사례</th>
            <th scope="col">분류</th>
            <th scope="col">결정</th>
            <th scope="col">결정권자</th>
            <th scope="col">상태</th>
            <th scope="col" className={styles.num}>작업반영</th>
            <th scope="col">날짜</th>
          </tr>
        </thead>
        <tbody>
          {items.map((p) => (
            <tr key={p.id}>
              <td><Link href={casebookPath(p.code)} className={styles.code}>{p.code}</Link></td>
              <td><span className={styles.clamp}>{p.caseSummary || p.agendaQuestion}</span></td>
              <td><Categories list={p.categories} /></td>
              <td><span className={styles.clamp}>{p.statement}</span></td>
              <td>{p.owner.name}<span className={styles.role}>{p.owner.roleLabel}</span></td>
              <td><StatusCell p={p} /></td>
              <td className={styles.num}>{p.actionsTotal === 0 ? <span className={styles.muted}>없음</span> : `${p.actionsReflected}/${p.actionsTotal}`}</td>
              <td className={styles.date}>{formatDate(p.createdAt, now)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className={styles.cards}>
        {items.map((p) => (
          <li key={p.id} className={styles.card}>
            <div className={styles.cardHead}>
              <Link href={casebookPath(p.code)} className={styles.code}>{p.code}</Link>
              <StatusCell p={p} />
            </div>
            <p className={styles.cardStatement}>{p.statement}</p>
            <p className={styles.muted}>{p.caseSummary || p.agendaQuestion}</p>
            <Categories list={p.categories} />
            <p className={styles.cardMeta}>
              <span>결정권자 {p.owner.name} · {p.owner.roleLabel}</span>
              <span>{formatDate(p.createdAt, now)}</span>
            </p>
            <ReflectionStatus reflected={p.actionsReflected} total={p.actionsTotal} />
          </li>
        ))}
      </ul>
    </div>
  );
}
