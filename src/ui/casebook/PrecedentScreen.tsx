"use client";
// /casebook/[code] 판례 상세. 담당: B3. 명세: docs/spec/screens.md "/casebook/[code]" (MADR 순서)
// 판례 내용은 사용자가 쓴 글이다. JSX 텍스트로만 그린다(HTML로 해석하지 않는다).
import { Download, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type { PrecedentDetail } from "@/domain/view-types";
import { getPrecedent, getPrecedentMarkdown, isApiError } from "../api";
import { casebookPath, formatDate, formatDateTime } from "../format";
import { Alert, LiveRegion } from "../kit/Alert";
import { Badge } from "../kit/Badge";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { DecisionOriginTag } from "../kit/OriginTag";
import { PageHeader, Property, PropertyList } from "../kit/PageHeader";
import { ReflectionStatus } from "../kit/StatusLozenge";
import { ACTION_STATUS_LABEL, ANSWER_STANCE_LABEL, CATEGORY_LABEL, PRECEDENT_STATUS_LABEL, ROUTE_LABEL } from "../labels";
import { useSavedLinks } from "../store";
import { accessErrorMessage, downloadText, NoValidLinkError, useHydrated, withSavedToken } from "./access";
import styles from "./Precedent.module.css";

type Load =
  | { state: "loading" }
  | { state: "ready"; detail: PrecedentDetail }
  | { state: "error"; message: string; kind: "no-link" | "not-found" | "other" };

export function PrecedentScreen({ code }: { code: string }) {
  const hydrated = useHydrated();
  const links = useSavedLinks();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [retry, setRetry] = useState(0);
  const hasLinks = links.length > 0;

  useEffect(() => {
    if (!hydrated || !hasLinks) return;
    const ac = new AbortController();
    withSavedToken(links, (token) => getPrecedent(token, code, ac.signal)).then(
      (detail) => { if (!ac.signal.aborted) setLoad({ state: "ready", detail }); },
      (e) => {
        if (ac.signal.aborted) return;
        const kind = e instanceof NoValidLinkError ? "no-link" : isApiError(e) && e.code === "not_found" ? "not-found" : "other";
        setLoad({ state: "error", message: accessErrorMessage(e), kind });
      },
    );
    return () => ac.abort();
  }, [hydrated, hasLinks, links, code, retry]);

  const back = <Link href={casebookPath()} className={styles.back}>판례집으로</Link>;

  if (!hydrated) return <PageHeader title={code} eyebrow="판례" />;
  if (!hasLinks) {
    return (
      <>
        <PageHeader title={code} eyebrow="판례" />
        <EmptyState message="회의 링크가 있어야 판례집을 볼 수 있습니다. 받은 개인 링크로 회의를 한 번 열면 이 브라우저에 저장됩니다." action={<Link href="/" className={styles.linkButton}>내 회의로</Link>} />
      </>
    );
  }
  if (load.state === "loading") {
    return (
      <>
        <PageHeader title={code} eyebrow="판례" />
        <p className={styles.muted} role="status">판례를 불러오는 중입니다.</p>
      </>
    );
  }
  if (load.state === "error") {
    return (
      <>
        <PageHeader title={code} eyebrow="판례" />
        <Alert
          tone="error"
          title={load.kind === "not-found" ? "판례를 찾지 못했습니다" : load.kind === "no-link" ? "판례집을 열 수 있는 링크가 없습니다" : "판례를 불러오지 못했습니다"}
          action={load.kind === "other" ? <Button size="sm" onClick={() => { setLoad({ state: "loading" }); setRetry((n) => n + 1); }}>다시 불러오기</Button> : undefined}
        >
          {load.message}
        </Alert>
        <p>{back}</p>
      </>
    );
  }
  return <Detail detail={load.detail} links={links} back={back} />;
}

function Block({ title, children, empty = "없음" }: { title: string; children?: ReactNode; empty?: string }) {
  const has = children !== null && children !== undefined && children !== "" && children !== false;
  return (
    <section className={styles.block}>
      <h2 className={styles.blockTitle}>{title}</h2>
      {has ? children : <p className={styles.muted}>{empty}</p>}
    </section>
  );
}

/** 값이 비면 null을 돌려 Block이 "없음"을 그리게 한다(컴포넌트가 아니라 함수로 불러야 판정된다). */
const text = (value: string | null) => (value && value.trim() ? <p className={styles.text}>{value}</p> : null);

const isWebLink = (link: string) => /^https?:\/\//i.test(link.trim());

function Detail({ detail, links, back }: { detail: PrecedentDetail; links: ReturnType<typeof useSavedLinks>; back: ReactNode }) {
  const s = detail.snapshot;
  const d = s.decision;
  const [busy, setBusy] = useState<"md" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  async function exportMarkdown() {
    setBusy("md");
    setExportError(null);
    try {
      const md = await withSavedToken(links, (token) => getPrecedentMarkdown(token, detail.code));
      downloadText(`${detail.code}.md`, md, "text/markdown;charset=utf-8");
    } catch (e) {
      setExportError(accessErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  function exportJson() {
    downloadText(`${detail.code}.json`, `${JSON.stringify(detail, null, 2)}\n`, "application/json;charset=utf-8");
  }

  const answered = s.cases.filter((c) => c.answers.length > 0);

  return (
    <>
      <PageHeader
        eyebrow={<>{back} / 판례 <span className={styles.mono}>{detail.code}</span></>}
        title={s.agendaQuestion}
        actions={
          <>
            <Button size="sm" icon={<Download size={13} aria-hidden="true" />} onClick={exportMarkdown} loading={busy === "md"} loadingLabel="받는 중">Markdown 받기</Button>
            <Button size="sm" icon={<Download size={13} aria-hidden="true" />} onClick={exportJson}>JSON 받기</Button>
          </>
        }
        meta={
          <PropertyList label="판례 속성">
            <Property label="상태">
              <span className={styles.inline}>
                <Badge tone={detail.status === "active" ? "success" : "neutral"}>{PRECEDENT_STATUS_LABEL[detail.status]}</Badge>
                {detail.supersededByCode ? <span>→ <Link href={casebookPath(detail.supersededByCode)} className={styles.mono}>{detail.supersededByCode}</Link></span> : null}
                {detail.evidenceChanged ? <Badge tone="warn">근거 변경됨</Badge> : null}
              </span>
            </Property>
            <Property label="결정권자">{s.owner.name} · {s.owner.roleLabel}</Property>
            <Property label="승인">{formatDateTime(s.approvedAt)}</Property>
            <Property label="회의">{s.meetingTitle}</Property>
            <Property label="작성"><DecisionOriginTag origin={d.origin} /></Property>
          </PropertyList>
        }
      />
      <LiveRegion>{exportError ? <Alert tone="error" announce={false} onDismiss={() => setExportError(null)}>{exportError}</Alert> : null}</LiveRegion>

      <article className={styles.doc}>
        <Block title="결정"><p className={styles.statement}>{d.statement}</p></Block>
        <Block title="이유">{text(d.rationale)}</Block>

        <Block title="사례">
          {s.cases.length > 0 ? (
            <ol className={styles.cases}>
              {s.cases.map((c, i) => (
                <li key={i} className={styles.case}>
                  <p className={styles.caseLabel}>사례 {i + 1}</p>
                  <dl className={styles.pairs}>
                    <div><dt>상황</dt><dd>{c.scenario}</dd></div>
                    <div><dt>질문</dt><dd>{c.question}</dd></div>
                  </dl>
                </li>
              ))}
            </ol>
          ) : null}
        </Block>

        <Block title="역할별 답">
          {answered.length > 0 ? answered.map((c) => (
            <div key={s.cases.indexOf(c)} className={styles.answerGroup}>
              {s.cases.length > 1 ? <h3 className={styles.answerTitle}>사례 {s.cases.indexOf(c) + 1}</h3> : null}
              <table className={styles.table}>
                <caption className="sr-only">사례 {s.cases.indexOf(c) + 1} 역할별 답</caption>
                <thead><tr><th scope="col">역할 · 이름</th><th scope="col">답</th><th scope="col">이유</th></tr></thead>
                <tbody>
                  {c.answers.map((a, j) => (
                    <tr key={j}>
                      <th scope="row">{a.roleLabel}<span className={styles.sub}>{a.name}</span></th>
                      <td>{a.stance === "not-mine" ? <Badge>{ANSWER_STANCE_LABEL["not-mine"]}</Badge> : a.answer}</td>
                      <td>{a.reason || <span className={styles.muted}>없음</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )) : null}
        </Block>

        <Block title="갈린 지점">
          {s.divergences.length > 0 ? (
            <ul className={styles.list}>
              {s.divergences.map((v, i) => (
                <li key={i}>
                  <span className={styles.inline}>
                    <Badge tone={v.category === "goal" || v.category === "owner" ? "coral" : "neutral"}>{CATEGORY_LABEL[v.category]}</Badge>
                    <Badge outline>{ROUTE_LABEL[v.route]}</Badge>
                  </span>
                  <p className={styles.text}>{v.summary}</p>
                </li>
              ))}
            </ul>
          ) : null}
        </Block>

        <Block title="반대 의견">{text(d.dissent)}</Block>
        <Block title="손해 보는 역할">{text(d.consequences)}</Block>
        <Block title="확인 방법">{text(d.confirmation)}</Block>
        <Block title="재검토일">{d.reviewAt ? <p>{formatDate(d.reviewAt)}</p> : null}</Block>
        <Block title="적용 조건">{text(d.appliesWhen)}</Block>

        <Block title="후속 작업">
          {detail.actions.length > 0 ? (
            <>
              <ReflectionStatus reflected={detail.actionsReflected} total={detail.actionsTotal} />
              <ul className={styles.list}>
                {detail.actions.map((a, i) => (
                  <li key={i} className={styles.action}>
                    <p><strong>{a.assignee}</strong>: {a.text}</p>
                    <p className={styles.inline}>
                      <Badge tone={a.status === "reflected" ? "success" : a.status === "accepted" ? "info" : "neutral"}>{ACTION_STATUS_LABEL[a.status]}</Badge>
                      {a.link ? (isWebLink(a.link)
                        ? <a href={a.link} target="_blank" rel="noopener noreferrer nofollow" className={styles.link}>{a.link}</a>
                        : <code className={styles.mono}>{a.link}</code>) : null}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </Block>

        <Block title="대체 관계">
          {detail.supersedesCode || detail.supersededByCode ? (
            <ul className={styles.list}>
              {detail.supersedesCode ? <li>이 판례가 대체한 판례: <Link href={casebookPath(detail.supersedesCode)} className={styles.mono}>{detail.supersedesCode}</Link></li> : null}
              {detail.supersededByCode ? <li>이 판례를 대체한 판례: <Link href={casebookPath(detail.supersededByCode)} className={styles.mono}>{detail.supersededByCode}</Link></li> : null}
            </ul>
          ) : null}
        </Block>

        {detail.evidenceChanged ? (
          <section className={[styles.block, styles.changed].join(" ")}>
            <h2 className={styles.blockTitle}><TriangleAlert size={15} aria-hidden="true" />근거 변경됨</h2>
            <p>승인 뒤 이 판례가 인용한 입장 카드가 바뀌었습니다. 판례 내용은 승인 시점 그대로입니다. 바꾸려면 새 결정으로 이 판례를 대체하세요.</p>
          </section>
        ) : null}
      </article>
    </>
  );
}
