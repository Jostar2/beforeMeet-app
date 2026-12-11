"use client";
// /casebook 결정 노트 목록. 명세: docs/spec/screens.md "/casebook", 규칙: docs/spec/ui-rules.md 4·5절.
// 구조: 통합 2-Zone 쇼케이스 + Spotlight 명령 덱(검색·가져오기 → 상태·분류·역할 → 역할 캡슐) → "결정 노트 n건" → List(행 = 코드 · 결정 문장, 메타 = 날짜(근거가 바뀌었으면 "근거 변경됨"), 오른쪽 상태 1개).
// E4 6차: 결정권자·분류·작업반영·사례 문장은 결정 노트 상세에 있다(검색·거르기는 그대로 그 값을 본다). 합성 표시는 맨 위 띠 한 번.
import Image from "next/image";
import Link from "next/link";
import { BookOpen, ChevronRight, Search, Upload, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import type { DivergenceCategory, PrecedentStatus } from "@/domain/types";
import type { PrecedentListItem } from "@/domain/view-types";
import { errorMessage, filterByRole, getCasebook, importPrecedentJson } from "../api";
import { casebookPath, formatDate } from "../format";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { DoneNote } from "../kit/DoneNote";
import { EmptyState } from "../kit/EmptyState";
import { FailureNote } from "../kit/FailureNote";
import { Skeleton } from "../kit/Skeleton";
import { Label } from "../kit/Label";
import { List, ListRow } from "../kit/List";
import { SelectControl } from "../kit/SelectControl";
import { TooltipText, useTooltip } from "../kit/Tooltip";
import { CATEGORY_LABEL, DEMO_TEXT } from "../labels";
import { useSavedLinks, useServerSettings, type SavedLink } from "../store";
import buttonStyles from "../kit/Button.module.css";
import { AppShell } from "../kit/AppShell";
import { DemoBanner } from "../demo/DemoBanner";
import { useCustomRoles } from "../roles-catalog";
import { accessErrorMessage, firstAcceptedToken, getCasebookAsAdmin, NoValidLinkError, useHydrated, withSavedToken } from "./access";
import styles from "./Casebook.module.css";

const CATEGORIES: DivergenceCategory[] = ["term", "constraint", "priority", "goal", "owner"];
const FALLBACK_ROLE_CHIPS = ["기획", "운영", "재무·회계", "마케팅", "법무·감사", "디자인"] as const;
const MAX_ROLE_CHIPS = 6;
type StatusFilter = PrecedentStatus | "all";
const secondaryLink = [buttonStyles.button, buttonStyles.secondary, buttonStyles.small].join(" ");

type Load =
  | { state: "loading" }
  | { state: "ready"; key: string; items: PrecedentListItem[]; demo: boolean }
  | { state: "error"; key: string; message: string; noLink: boolean };

/**
 * 결정 노트. 셸(AppShell)까지 여기서 그린다: 결정 노트는 처음 통한 저장 링크의 회의 범위로 보이므로,
 * 그 링크가 체험 회의면 맨 위에 체험 띠를 둔다.
 */
export function CasebookScreen({ testMode }: { testMode?: boolean } = {}) {
  const [demoLink, setDemoLink] = useState<SavedLink | null>(null);
  return (
    <AppShell testMode={testMode} demoBanner={demoLink ? <DemoBanner expiresAt={demoLink.demoExpiresAt ?? null} title={DEMO_TEXT.casebookBannerTitle} detail={DEMO_TEXT.casebookBannerDetail} /> : null}>
      <CasebookBody onDemo={setDemoLink} />
    </AppShell>
  );
}

function CasebookBody({ onDemo }: { onDemo: (link: SavedLink | null) => void }) {
  const hydrated = useHydrated();
  const links = useSavedLinks();
  const settings = useServerSettings();
  const isAdmin = settings?.admin === true;
  const settingsKnown = settings !== null;
  const [status, setStatus] = useState<StatusFilter>("active");
  const [category, setCategory] = useState<DivergenceCategory | "">("");
  const [role, setRole] = useState("");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [retry, setRetry] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { anchorRef: roleHelpRef, triggerProps: roleHelpProps, tooltip: roleHelpTooltip } = useTooltip<HTMLInputElement>("역할명이 같은 결정 노트만 보여 줍니다.");
  const id = useId();
  const importLinks = useMemo(() => links.filter((link) => !link.demoExpiresAt), [links]);
  const requestKey = JSON.stringify([links.map((link) => link.token), isAdmin, status, category, q, retry]);

  async function onPickPrecedentJson(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    setImportNotice(null);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      // 체험 회의의 링크로는 가져올 수 없다(서버가 거부한다). 체험이 아닌 링크만 쓰고, 없으면 관리자 권한으로 보낸다.
      const importLinks = links.filter((link) => !link.demoExpiresAt);
      const imported = importLinks.length > 0
        ? await withSavedToken(importLinks, (token) => importPrecedentJson(parsed, token)).catch(() => importPrecedentJson(parsed))
        : await importPrecedentJson(parsed);
      setImportNotice({
        tone: "success",
        text: `결정 노트 ${imported.length}건(${imported.map((i) => i.code).join(", ")})을 가져왔습니다.`,
      });
      setRetry((n) => n + 1);
    } catch (err) {
      setImportNotice({
        tone: "error",
        text: err instanceof SyntaxError ? "올바른 결정 노트 파일이 아닙니다." : errorMessage(err),
      });
    } finally {
      setImporting(false);
    }
  }

  // 검색어는 입력이 멈춘 뒤 서버에 보낸다.
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const hasLinks = links.length > 0;
  const canRead = hasLinks || isAdmin;
  useEffect(() => {
    if (!hydrated || !canRead) return;
    const ac = new AbortController();
    const queryOpts = { status, category: category || undefined, q: q || undefined };
    const loader = hasLinks
      ? firstAcceptedToken(links, (token) => getCasebook(token, queryOpts, ac.signal))
      : getCasebookAsAdmin(queryOpts, ac.signal).then((value) => ({ value, token: "" }));
    loader.then(
      ({ value: items, token }) => {
        if (ac.signal.aborted) return;
        const demoLink = token ? (links.find((l) => l.token === token && !!l.demoExpiresAt) ?? null) : null;
        setLoad({ state: "ready", key: requestKey, items, demo: !!demoLink });
        onDemo(demoLink);
      },
      (e) => {
        if (ac.signal.aborted) return;
        onDemo(null);
        setLoad({ state: "error", key: requestKey, message: accessErrorMessage(e), noLink: e instanceof NoValidLinkError });
      },
    );
    return () => ac.abort();
    // onDemo는 부모의 setState라 바뀌지 않는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, canRead, hasLinks, isAdmin, links, status, category, q, requestKey]);

  // 새 조건의 응답이 오기 전에는 지난 결과를 새 검색 결과처럼 보여 주지 않는다.
  // 디바운스 대기 중에도 입력은 유지하고 결과 영역만 갱신 상태로 전환한다.
  const refreshing = load.state === "loading" || load.key !== requestKey || qInput.trim() !== q;
  const items = useMemo(() => (load.state === "ready" ? filterByRole(load.items, role) : []), [load, role]);
  const customRoles = useCustomRoles();
  const roleChips = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const pushRole = (raw: string | null | undefined) => {
      const cleaned = raw?.trim();
      if (!cleaned) return;
      const key = cleaned.toLocaleLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(cleaned);
    };
    if (load.state === "ready") {
      for (const item of load.items) {
        pushRole(item.owner.roleLabel);
        for (const r of item.roles) pushRole(r);
      }
    }
    for (const r of customRoles) pushRole(r);
    for (const r of FALLBACK_ROLE_CHIPS) pushRole(r);
    return out.slice(0, MAX_ROLE_CHIPS);
  }, [load, customRoles]);
  const roleTabs = useMemo(
    () => [{ value: "", label: "전체 역할" }, ...roleChips.map((r) => ({ value: r, label: r }))],
    [roleChips],
  );
  const normalizedRole = role.trim().toLocaleLowerCase();
  const selectedRoleIdx = roleTabs.findIndex((t) => (t.value === "" ? normalizedRole === "" : t.value.toLocaleLowerCase() === normalizedRole));
  const focusRoleIdx = selectedRoleIdx >= 0 ? selectedRoleIdx : 0;
  const roleTabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  function onRoleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, idx: number) {
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (idx + 1) % roleTabs.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + roleTabs.length) % roleTabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = roleTabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    setRole(roleTabs[next].value);
    roleTabRefs.current[next]?.focus();
  }

  const filtered = status !== "active" || !!category || !!q || !!role.trim();
  function resetFilters() {
    setStatus("active");
    setCategory("");
    setRole("");
    setQInput("");
    setQ("");
    searchRef.current?.focus();
  }

  const isDemoOnly = load.state === "ready" && load.demo && importLinks.length === 0;
  const canImport = (importLinks.length > 0 || isAdmin) && !isDemoOnly;
  const importAction = canImport ? (
    <>
      <input ref={fileRef} type="file" accept=".json,application/json" className="sr-only" aria-label="결정 노트 파일 선택" onChange={(e) => void onPickPrecedentJson(e)} />
      <Button size="sm" className={styles.importBtn} icon={<Upload size={14} aria-hidden="true" />} loading={importing} loadingLabel="가져오는 중" onClick={() => fileRef.current?.click()}>
        결정 노트 가져오기
      </Button>
    </>
  ) : null;

  if (!hydrated || (!hasLinks && !settingsKnown)) {
    return (
      <div className={styles.surfaceWrap}>
        <div className={styles.surfaceInner}>
          <section className={styles.archiveWindow} aria-label="결정 노트">
            <HeroBanner />
          </section>
        </div>
      </div>
    );
  }
  if (!canRead) {
    return (
      <div className={styles.surfaceWrap}>
        <div className={styles.surfaceInner}>
          <section className={styles.archiveWindow} aria-label="결정 노트">
            <HeroBanner />
          </section>
          <div className={styles.body}>
            <EmptyState
              titleLevel={2}
              icon={<BookOpen size={20} />}
              title="사람이 확정한 결정, 팀과 AI의 기준선"
              message="회의 링크가 있어야 결정 노트를 볼 수 있습니다. 받은 개인 링크로 회의를 한 번 열면 이 브라우저에 저장됩니다."
              action={<Link href="/" className={secondaryLink}>내 회의로</Link>}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.surfaceWrap}>
      <div className={styles.surfaceInner}>
        <section className={styles.archiveWindow} aria-label="결정 노트">
          <HeroBanner />
          <div className={styles.commandDeck}>
            <form className={styles.filters} role="search" aria-label="결정 노트 거르기" onSubmit={(e) => { e.preventDefault(); setQ(qInput.trim()); }}>
              <div className={styles.searchHeaderRow}>
                <div className={styles.search}>
                  <Search size={18} aria-hidden="true" className={styles.searchIcon} />
                  <label htmlFor={`${id}-q`} className="sr-only">검색</label>
                  <input ref={searchRef} id={`${id}-q`} type="search" value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="사례·결정 문장 검색 (예: 예산, 일정, 운영 기준)" autoComplete="off" />
                  {qInput ? (
                    <button
                      type="button"
                      className={styles.searchClear}
                      aria-label="검색어 지우기"
                      onClick={() => {
                        setQInput("");
                        setQ("");
                        searchRef.current?.focus();
                      }}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
                {importAction ? <div className={styles.importControl}>{importAction}</div> : null}
              </div>
              <div className={styles.filterRow}>
                <span className={styles.filter}>
                  <label id={`${id}-status-label`} htmlFor={`${id}-status`}>상태</label>
                  <SelectControl id={`${id}-status`} aria-labelledby={`${id}-status-label`} value={status} onValueChange={(nextValue) => setStatus(nextValue as StatusFilter)}
                    options={[{ value: "active", label: "유효" }, { value: "superseded", label: "대체됨" }, { value: "all", label: "전체" }]} />
                </span>
                <span className={styles.filter}>
                  <label id={`${id}-category-label`} htmlFor={`${id}-category`}>분류</label>
                  <SelectControl id={`${id}-category`} aria-labelledby={`${id}-category-label`} value={category} onValueChange={(nextValue) => setCategory(nextValue as DivergenceCategory | "")}
                    placeholder="전체" options={CATEGORIES.map((value) => ({ value, label: CATEGORY_LABEL[value] }))} />
                </span>
                <span className={styles.filter}>
                  <label htmlFor={`${id}-role`}>역할</label>
                  <input {...roleHelpProps} ref={roleHelpRef} id={`${id}-role`} className={styles.roleInput} value={role} onChange={(e) => setRole(e.target.value)} placeholder="예: 운영, 재무, 기획, 디자인" autoComplete="off" />
                  {roleHelpTooltip}
                </span>
              </div>
              <div className={styles.roleDeckRow}>
                <div role="tablist" aria-label="역할별 결정 노트 보기" className={styles.roleTabs}>
                  {roleTabs.map((tab, i) => {
                    const selected = i === selectedRoleIdx;
                    return (
                      <button
                        key={tab.label}
                        ref={(el) => { roleTabRefs.current[i] = el; }}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        tabIndex={i === focusRoleIdx ? 0 : -1}
                        className={styles.roleTab}
                        onClick={() => setRole(tab.value)}
                        onKeyDown={(e) => onRoleTabKeyDown(e, i)}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
                {filtered || qInput ? <Button variant="ghost" size="sm" icon={<X size={14} aria-hidden="true" />} onClick={resetFilters}>필터 초기화</Button> : null}
              </div>
            </form>
          </div>
        </section>

        <div className={styles.body}>
          <LiveRegion>
            {importNotice?.tone === "success" ? <DoneNote>{importNotice.text}</DoneNote> : null}
            {importNotice?.tone === "error" ? <Alert tone="error" announce={false} onDismiss={() => setImportNotice(null)}>{importNotice.text}</Alert> : null}
          </LiveRegion>

          {/* 불러오는 중: 목록 자리를 같은 모양으로 잡는다(지난 조건의 결과는 숨긴다). */}
          {refreshing ? <Skeleton shape="list" label="결정 노트를 불러오는 중입니다." /> : null}
          {!refreshing && load.state === "error" ? (
            <FailureNote
              title={load.noLink ? "결정 노트를 열 수 있는 링크가 없습니다" : "결정 노트를 불러오지 못했습니다"}
              cause={load.message}
              retryable={!load.noLink}
              retryLabel="다시 불러오기"
              onRetry={() => { searchRef.current?.focus(); setRetry((n) => n + 1); }}
              action={load.noLink ? <Link href="/" className={secondaryLink}>내 회의로</Link> : undefined}
            />
          ) : null}
          {!refreshing && load.state === "ready" ? (
            <section aria-labelledby={`${id}-count`} className={styles.results}>
              <p id={`${id}-count`} className={styles.count} role="status">
                {/* 수만 말한다. 비었을 때의 설명은 아래 빈 상태 하나가 맡는다(같은 말을 세 번 하지 않는다). */}
                {`결정 노트 ${items.length}건`}
              </p>
              {items.length > 0 ? <PrecedentList items={items} /> : (
                <EmptyState
                  titleLevel={2}
                  icon={filtered ? <Search size={20} /> : <BookOpen size={20} />}
                  title={filtered ? "검색 범위를 넓혀 보세요" : "다시 꺼내 볼 첫 결정을 기다립니다"}
                  message={filtered ? "다른 문장을 검색하거나 선택한 필터를 초기화할 수 있습니다." : "승인된 결정이 아직 없습니다. 회의에서 결정을 승인하면 결정 노트가 쌓입니다."}
                  action={filtered ? <Button onClick={resetFilters}>전체 유효 결정 노트 보기</Button> : <Link href="/" className={secondaryLink}>내 회의로</Link>}
                />
              )}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function HeroBanner() {
  return (
    <div className={styles.heroBanner}>
      <div className={styles.heroCopy}>
        <p className={styles.heroEyebrow}>팀과 AI의 결정 기준선</p>
        <h1 className={styles.heroTitle}>결정 노트</h1>
        <p className={styles.lead}>사람이 승인한 결정과 역할별 근거를 고치지 않고 남겨 둡니다. 다음 회의와 AI 에이전트 작업의 기준선으로 바로 꺼내 쓰세요.</p>
      </div>
      <div className={styles.heroStage} aria-hidden="true">
        <Image src="/images/3d/book.webp" alt="" width={64} height={64} unoptimized className={styles.heroImg} />
        <div className={styles.heroCaption}>
          <strong className={styles.heroCaptionTitle}>사람이 확정한 결정 기준</strong>
          <p className={styles.heroCaptionSub}>수정 없이 대체 이력으로 보존</p>
        </div>
      </div>
    </div>
  );
}

/** 오른쪽 상태 1개: 대체됨(→ 새 코드)만 Label. 유효는 기본값이라 그리지 않는다. */
function statusOf(p: PrecedentListItem) {
  if (p.status === "superseded") return <Label title="새 결정 노트로 대체됨">대체됨{p.supersededByCode ? ` → ${p.supersededByCode}` : ""}</Label>;
  return null;
}

function PrecedentList({ items }: { items: PrecedentListItem[] }) {
  // 같은 해면 연도를 뺀다. 기준 시각은 처음 그릴 때 한 번 정한다.
  const [now] = useState(() => Date.now());
  return (
    <List label="결정 노트 목록" className={styles.precedentList}>
      {items.map((p) => (
        <ListRow
          key={p.id}
          className={styles.precedentRow}
          href={casebookPath(p.code)}
          title={<><strong className={styles.code}>{p.code}</strong> <span className={styles.statement}>{p.statement}</span></>}
          meta={p.evidenceChanged ? (
            <TooltipText className={styles.changed} title="승인 뒤 인용한 입장 카드가 바뀌었습니다. 결정 노트 내용은 그대로입니다.">
              근거 변경됨
            </TooltipText>
          ) : undefined}
          status={(
            <span className={styles.rowEnd}>
              {statusOf(p)}
              <span className={styles.date}>{formatDate(p.createdAt, now)}</span>
              <ChevronRight size={15} aria-hidden="true" className={styles.rowChevron} />
            </span>
          )}
        />
      ))}
    </List>
  );
}
