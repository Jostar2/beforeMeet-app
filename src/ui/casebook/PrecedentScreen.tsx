"use client";
// /casebook/[code] 판례 상세. 명세: docs/spec/screens.md "/casebook/[code]" (MADR 순서), 규칙: docs/spec/ui-rules.md 8절.
// 구조: 머리(판례집 / 코드 → 질문 → 상태 1개) → 본문 한 열(DocColumn, 결정부터 MADR 순서, 빈 칸은 그리지 않음. 사례마다 역할별 답은 접힘)
//       + 오른쪽 속성 열(PropertyPanel: 결정권자·승인 시각·회의·작성·분류·작업반영·대체 관계·근거 변경·내보내기). 좁으면 본문 아래로.
// 판례 내용은 사용자가 쓴 글이다. JSX 텍스트로만 그린다(HTML로 해석하지 않는다).
import { ArrowLeft, ArrowRight, Download, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type { PrecedentDetail } from "@/domain/view-types";
import { getPrecedent, getPrecedentMarkdown, isApiError } from "../api";
import { casebookPath, formatDate, formatDateTime } from "../format";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { Collapsible } from "../kit/Collapsible";
import { DocColumn } from "../kit/DocColumn";
import { StateLabel } from "../kit/Label";
import { Meta } from "../kit/Meta";
import { DecisionOriginTag } from "../kit/OriginTag";
import { PageHeader } from "../kit/PageHeader";
import { PropertyField, PropertyPanel } from "../kit/PropertyPanel";
import { ACTION_STATUS_LABEL, ANSWER_STANCE_LABEL, CATEGORY_LABEL, DECISION_ORIGIN_LABEL, PRECEDENT_STATUS_LABEL, ROUTE_LABEL } from "../labels";
import { useSavedLinks } from "../store";
import { accessErrorMessage, downloadText, NoValidLinkError, useHydrated, withSavedToken } from "./access";
import buttonStyles from "../kit/Button.module.css";
import styles from "./Precedent.module.css";

/** 결정 문장을 28px로 두는 최대 글자 수(넘으면 20px, 800px 열에서 두 줄 안쪽) */
const STATEMENT_LARGE_MAX = 60;

const secondaryLink = [buttonStyles.button, buttonStyles.secondary, buttonStyles.small].join(" ");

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

  const back = <Link href={casebookPath()} className={styles.back}><ArrowLeft size={16} aria-hidden="true" />판례집으로</Link>;

  if (!hydrated) return <PageHeader title={code} eyebrow="판례" />;
  if (!hasLinks) {
    return (
      <>
        <PageHeader title={code} eyebrow="판례" />
        <EmptyState message="회의 링크가 있어야 판례집을 볼 수 있습니다. 받은 개인 링크로 회의를 한 번 열면 이 브라우저에 저장됩니다." action={<Link href="/" className={secondaryLink}>내 회의로</Link>} />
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

/** 본문 한 칸: h2 + 내용. 내용이 없으면 그리지 않는다(빈 영역을 만들지 않는다, ui-rules 1절). */
function Block({ title, children }: { title: string; children?: ReactNode }) {
  if (children === null || children === undefined || children === false || children === "") return null;
  return (
    <section className={styles.block}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** 값이 비면 null(Block이 그리지 않음). */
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

  const codeLink = (code: string) => <Link href={casebookPath(code)} className={styles.mono}>{code}</Link>;

  return (
    <>
      <PageHeader
        className={styles.header}
        eyebrow={<>{back} / <span className={styles.mono}>{detail.code}</span></>}
        title={s.agendaQuestion}
        status={
          <StateLabel tone={detail.status === "active" ? "success" : "neutral"}>
            {PRECEDENT_STATUS_LABEL[detail.status]}{detail.supersededByCode ? ` → ${detail.supersededByCode}` : ""}
          </StateLabel>
        }
      />

      <div className={styles.layout}>
        <DocColumn as="article" className={styles.doc}>
          {detail.evidenceChanged ? (
            <Alert tone="warn" title="승인 뒤 근거가 바뀌었습니다">이 기록은 승인 시점의 내용입니다. 변경된 입장을 반영하려면 새 결정으로 이 판례를 대체해 주세요.</Alert>
          ) : null}
          <section className={styles.summary} aria-labelledby="precedent-decision">
            <h2 id="precedent-decision" className={styles.decisionLabel}><ShieldCheck size={18} aria-hidden="true" />승인된 결정</h2>
            {/* 결정 문장이 이 화면의 가장 큰 글자(28/700, 화면 제목인 질문은 20). 60자를 넘으면 20/700 */}
            <p className={d.statement.length > STATEMENT_LARGE_MAX ? styles.statementLong : styles.statement}>{d.statement}</p>
            {d.rationale && d.rationale.trim() ? (
              <>
                <h2 className={styles.summaryName}>이유</h2>
                <p className={styles.text}>{d.rationale}</p>
              </>
            ) : null}
            {/* 결정 경로: AI는 초안까지, 확정은 결정권자(사람)의 승인 */}
            <ol className={styles.trail} aria-label="결정 경로">
              <li className={styles.trailStep}>{DECISION_ORIGIN_LABEL[d.origin]}</li>
              <li className={styles.trailStep}>
                <ArrowRight size={14} className={styles.trailArrow} aria-hidden="true" />
                <span><span className={styles.strong}>{s.owner.name}({s.owner.roleLabel}) 승인</span><span className={styles.muted}> · {formatDateTime(s.approvedAt)}</span></span>
              </li>
            </ol>
          </section>

          <Block title="사례와 역할별 답">
            {s.cases.length > 0 ? (
              <ol className={styles.cases}>
                {s.cases.map((c, i) => (
                  <li key={i}>
                    <p className={styles.caseLabel}>사례 {i + 1}</p>
                    <p className={styles.text}>{c.scenario}</p>
                    <p className={styles.caseQ}>{c.question}</p>
                    {c.answers.length > 0 ? (
                      <Collapsible title="역할별 답" summary={`${c.answers.length}명 답함`} className={styles.answerFold}>
                        <table className={styles.table}>
                          <caption className="sr-only">사례 {i + 1} 역할별 답</caption>
                          <thead><tr><th scope="col">역할 · 이름</th><th scope="col">답</th><th scope="col">이유</th></tr></thead>
                          <tbody>
                            {c.answers.map((a, j) => (
                              <tr key={j}>
                                <th scope="row">{a.roleLabel}<span className={styles.sub}>{a.name}</span></th>
                                <td>{a.stance === "not-mine" ? <span className={styles.muted}>{ANSWER_STANCE_LABEL["not-mine"]}</span> : a.answer}</td>
                                <td className={styles.reason}>{a.reason || <span className={styles.muted}>이유 없음</span>}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </Collapsible>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : null}
          </Block>

          <Block title="갈린 지점">
            {s.divergences.length > 0 ? (
              <ul className={styles.list}>
                {s.divergences.map((v, i) => (
                  <li key={i}>
                    <p className={styles.text}>{v.summary}</p>
                    <Meta items={[`분류 ${CATEGORY_LABEL[v.category]}`, `경로 ${ROUTE_LABEL[v.route]}`]} />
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
              <ul className={styles.list}>
                {detail.actions.map((a, i) => (
                  <li key={i}>
                    <p className={styles.text}><span className={styles.strong}>{a.assignee}</span>: {a.text}</p>
                    <Meta items={[
                      ACTION_STATUS_LABEL[a.status],
                      a.link ? (isWebLink(a.link)
                        ? <a key="l" href={a.link} target="_blank" rel="noopener noreferrer nofollow" className={styles.link}>{a.link}</a>
                        : <code key="l">{a.link}</code>) : null,
                    ]} />
                  </li>
                ))}
              </ul>
            ) : null}
          </Block>
        </DocColumn>

        <aside className={styles.side} aria-label="판례 속성">
          <h2 className={styles.sideTitle}>승인 기록</h2>
          <PropertyPanel label="판례 속성" className={styles.props}>
            <PropertyField name="결정권자">{s.owner.name} · {s.owner.roleLabel}</PropertyField>
            <PropertyField name="승인 시각">{formatDateTime(s.approvedAt)}</PropertyField>
            <PropertyField name="회의">{s.meetingTitle}</PropertyField>
            <PropertyField name="작성"><DecisionOriginTag origin={d.origin} /></PropertyField>
            <PropertyField name="분류">{s.divergences.length > 0 ? [...new Set(s.divergences.map((v) => CATEGORY_LABEL[v.category]))].join(" · ") : null}</PropertyField>
            <PropertyField name="작업반영">{detail.actionsTotal > 0 ? `${detail.actionsReflected}/${detail.actionsTotal}` : null}</PropertyField>
            <PropertyField name="대체 관계">
              {detail.supersedesCode || detail.supersededByCode ? (
                <>
                  {detail.supersedesCode ? <span>이 판례가 대체한 판례 {codeLink(detail.supersedesCode)}</span> : null}
                  {detail.supersededByCode ? <span>이 판례를 대체한 판례 {codeLink(detail.supersededByCode)}</span> : null}
                </>
              ) : null}
            </PropertyField>
            <PropertyField name="내보내기">
              <span className={styles.exports}>
                <Button size="sm" variant="ghost" icon={<Download size={14} aria-hidden="true" />} onClick={exportMarkdown} loading={busy === "md"} loadingLabel="받는 중">Markdown 받기</Button>
                <Button size="sm" variant="ghost" icon={<Download size={14} aria-hidden="true" />} onClick={exportJson}>JSON 받기</Button>
              </span>
              <LiveRegion>{exportError ? <Alert tone="error" announce={false} onDismiss={() => setExportError(null)}>{exportError}</Alert> : null}</LiveRegion>
            </PropertyField>
          </PropertyPanel>
        </aside>
      </div>
    </>
  );
}
