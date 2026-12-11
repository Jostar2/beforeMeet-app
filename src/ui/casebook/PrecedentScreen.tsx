"use client";
// /casebook/[code] 결정 노트 상세. 명세: docs/spec/screens.md "/casebook/[code]" (MADR 순서), 규칙: docs/spec/ui-rules.md 8절.
// 구조: 머리(결정 노트로 / 코드 → 질문 → 상태 1개) → 본문 한 열(DocColumn, 결정부터 MADR 순서, 빈 칸은 그리지 않음. 사례마다 역할별 답은 접힘)
//       + 문서 끝 2열 메타데이터 원장 격자(PropertyPanel: 회의·분류·작업반영·대체 관계·내보내기).
// 결정 노트 내용은 사용자가 쓴 글이다. JSX 텍스트로만 그린다(HTML로 해석하지 않는다).
import { ArrowLeft, ArrowRight, Check, Download, GitPullRequest, Sparkles } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type { PrecedentDetail } from "@/domain/view-types";
import { getPrecedent, getPrecedentMarkdown, isApiError } from "../api";
import { casebookPath, cleanDisplayProse, cleanDisplayTitle, formatDate, formatDateTime, meetingPath, personShort } from "../format";
import { Alert, LiveRegion } from "../kit/Alert";
import { ApprovedMark } from "../kit/ApprovedMark";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { FailureNote } from "../kit/FailureNote";
import { Skeleton } from "../kit/Skeleton";
import { Collapsible } from "../kit/Collapsible";
import { DocColumn } from "../kit/DocColumn";
import { Label } from "../kit/Label";
import { Meta } from "../kit/Meta";
import { PageHeader } from "../kit/PageHeader";
import { PropertyField, PropertyPanel } from "../kit/PropertyPanel";
import { ACTION_STATUS_LABEL, ANSWER_STANCE_LABEL, CATEGORY_LABEL, DECISION_TEXT, PRECEDENT_STATUS_LABEL, ROUTE_LABEL } from "../labels";
import { getViewSummary, useSavedLinks, useServerSettings, type SavedLink } from "../store";
import { DEMO_TEXT } from "../labels";
import { AppShell } from "../kit/AppShell";
import { DemoBanner } from "../demo/DemoBanner";
import { SyntheticMark } from "../demo/SyntheticMark";
import { DecisionStatement } from "../workspace/decisions/DecisionStatement";
import { GithubPrDialog } from "../workspace/decisions/GithubPrDialog";
import { approvedStatementSize } from "../workspace/decisions/statement";
import { accessErrorMessage, downloadText, firstAcceptedToken, getPrecedentAsAdmin, getPrecedentMarkdownAsAdmin, NoValidLinkError, useHydrated } from "./access";
import { copySampleText } from "../samples/sample-kits";
import buttonStyles from "../kit/Button.module.css";
import styles from "./Precedent.module.css";

const secondaryLink = [buttonStyles.button, buttonStyles.secondary, buttonStyles.small].join(" ");

type Load =
  | { state: "loading" }
  | { state: "ready"; detail: PrecedentDetail; token: string }
  | { state: "error"; message: string; kind: "no-link" | "not-found" | "other" };

/**
 * 결정 노트 상세. 셸(AppShell)까지 여기서 그린다: 체험 링크로 연 결정 노트면 맨 위에 체험 띠를 둔다.
 * 결정 노트는 토큰마다 보이는 범위가 달라서(체험 결정 노트는 그 체험 토큰으로만) 404면 저장된 다음 링크로 다시 묻는다.
 */
export function PrecedentScreen({ code, testMode }: { code: string; testMode?: boolean }) {
  const links = useSavedLinks();
  const [demoLink, setDemoLink] = useState<SavedLink | null>(null);
  return (
    <AppShell testMode={testMode} demoBanner={demoLink ? <DemoBanner expiresAt={demoLink.demoExpiresAt ?? null} title={DEMO_TEXT.precedentBannerTitle} detail={DEMO_TEXT.precedentBannerDetail} /> : null}>
      <PrecedentBody code={code} links={links} onToken={(token) => setDemoLink(links.find((l) => l.token === token && !!l.demoExpiresAt) ?? null)} />
    </AppShell>
  );
}

function PrecedentBody({ code, links, onToken }: { code: string; links: readonly SavedLink[]; onToken: (token: string | null) => void }) {
  const hydrated = useHydrated();
  const settings = useServerSettings();
  const isAdmin = settings?.admin === true;
  const settingsKnown = settings !== null;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [retry, setRetry] = useState(0);
  const hasLinks = links.length > 0;
  const canRead = hasLinks || isAdmin;

  useEffect(() => {
    if (!hydrated || !canRead) return;
    const ac = new AbortController();
    const loader = hasLinks
      ? firstAcceptedToken(links, (token) => getPrecedent(token, code, ac.signal), { nextOnNotFound: true }).catch((e) => {
          if (isAdmin && (e instanceof NoValidLinkError || (isApiError(e) && e.code === "not_found"))) {
            return getPrecedentAsAdmin(code, ac.signal).then((value) => ({ value, token: "" }));
          }
          throw e;
        })
      : getPrecedentAsAdmin(code, ac.signal).then((value) => ({ value, token: "" }));
    loader.then(
      ({ value: detail, token }) => { if (!ac.signal.aborted) { setLoad({ state: "ready", detail, token }); onToken(token || null); } },
      (e) => {
        if (ac.signal.aborted) return;
        onToken(null);
        const kind = e instanceof NoValidLinkError ? "no-link" : isApiError(e) && e.code === "not_found" ? "not-found" : "other";
        setLoad({ state: "error", message: accessErrorMessage(e), kind });
      },
    );
    return () => ac.abort();
    // onToken은 부모가 매번 새로 만든다. 다시 부를 조건에 넣지 않는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, canRead, hasLinks, isAdmin, links, code, retry]);

  const back = <Link href={casebookPath()} className={styles.back}><ArrowLeft size={15} aria-hidden="true" />결정 노트로</Link>;
  // 받기 전·실패 머리도 받은 뒤 머리와 같은 눈썹 줄(결정 노트로 / 코드)이다. 결정 노트를 받은 뒤 제목이 내려가지 않게.
  const stampBadge = (
    <div className={styles.stampStage} aria-hidden="true">
      <Image src="/images/3d/stamp.webp" alt="" width={38} height={38} unoptimized className={styles.stampImg} />
    </div>
  );
  const header = (
    <div className={styles.sheetHead}>
      <PageHeader
        className={styles.header}
        title={code}
        eyebrow={(
          <span className={styles.eyebrowRow}>
            {back}
            {" "}<span aria-hidden="true" className={styles.eyebrowSep}>/</span>{" "}
            <span className={styles.eyebrowCode}>{code}</span>
          </span>
        )}
        divider={false}
      />
      {stampBadge}
    </div>
  );

  if (!hydrated || (!hasLinks && !settingsKnown)) {
    return (
      <div className={styles.surfaceWrap}>
        <div className={styles.readingSheet}>{header}</div>
      </div>
    );
  }
  if (!canRead) {
    return (
      <div className={styles.surfaceWrap}>
        <div className={styles.readingSheet}>
          {header}
          <EmptyState message="회의 링크가 있어야 결정 노트를 볼 수 있습니다. 받은 개인 링크로 회의를 한 번 열면 이 브라우저에 저장됩니다." action={<Link href="/" className={secondaryLink}>내 회의로</Link>} />
        </div>
      </div>
    );
  }
  if (load.state === "loading") {
    return (
      <div className={styles.surfaceWrap}>
        <div className={styles.readingSheet}>
          {header}
          <Skeleton shape="doc" label="결정 노트를 불러오는 중입니다." />
        </div>
      </div>
    );
  }
  if (load.state === "error") {
    // 찾지 못함·링크 없음은 다시 불러와도 같다(다시 시도 없이 결정 노트로). 그 밖의 실패만 다시 불러오기.
    return (
      <div className={styles.surfaceWrap}>
        <div className={styles.readingSheet}>
          {header}
          <FailureNote
            title={load.kind === "not-found" ? "결정 노트를 찾지 못했습니다" : load.kind === "no-link" ? "결정 노트를 열 수 있는 링크가 없습니다" : "결정 노트를 불러오지 못했습니다"}
            cause={load.message}
            retryable={load.kind === "other"}
            retryLabel="다시 불러오기"
            onRetry={() => { setLoad({ state: "loading" }); setRetry((n) => n + 1); }}
            action={back}
          />
        </div>
      </div>
    );
  }
  const demo = links.some((l) => l.token === load.token && !!l.demoExpiresAt);
  return <Detail detail={load.detail} token={load.token} demo={demo} links={links} back={back} stampBadge={stampBadge} />;
}

/** 본문 한 칸: h2 + 내용. 내용이 없으면 그리지 않는다(빈 영역을 만들지 않는다, ui-rules 1절). */
function Block({ title, children, id }: { title: string; children?: ReactNode; id?: string }) {
  if (children === null || children === undefined || children === false || children === "") return null;
  return (
    <section className={styles.block} id={id}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** 값이 비면 null(Block이 그리지 않음). */
const text = (value: string | null) => {
  const cleaned = value ? cleanDisplayProse(value) : "";
  return cleaned ? <p className={styles.text}>{cleaned}</p> : null;
};

const isWebLink = (link: string) => /^https?:\/\//i.test(link.trim());

function Detail({ detail, token, demo, links, back, stampBadge }: {
  detail: PrecedentDetail;
  token: string;
  demo: boolean;
  links: readonly SavedLink[];
  back: ReactNode;
  stampBadge: ReactNode;
}) {
  const s = detail.snapshot;
  // 체험 판례: 방문자(결정권자)만 실제 사람이고 나머지 참석자는 합성 예시다.
  const synthetic = (a: { name: string; roleLabel: string }) => demo && !(a.name === s.owner.name && a.roleLabel === s.owner.roleLabel);
  const d = s.decision;
  const settings = useServerSettings();
  const isAdmin = settings?.admin === true && !demo;
  const detailMeetingId = (detail as { meetingId?: string }).meetingId;
  const directById = detailMeetingId ? (links.find((l) => l.meetingId === detailMeetingId) ?? null) : undefined;
  const titleCandidate =
    links.find((l) => l.token === token && l.title.trim() === s.meetingTitle.trim() && Boolean(l.demoExpiresAt) === demo)
    ?? links.find((l) => l.title.trim() === s.meetingTitle.trim() && Boolean(l.demoExpiresAt) === demo)
    ?? null;
  const [verifiedMatch, setVerifiedMatch] = useState<{ key: string; link: SavedLink | null } | null>(null);
  const verifyKey = `${detail.id}:${links.map((l) => l.token).join(",")}`;

  useEffect(() => {
    if (!detail.evidenceChanged || directById !== undefined || links.length === 0) return;
    const ac = new AbortController();
    const candidates = [
      ...(titleCandidate ? [titleCandidate] : []),
      ...links.filter((l) => l.token !== titleCandidate?.token && Boolean(l.demoExpiresAt) === demo),
    ];
    (async () => {
      for (const candidate of candidates) {
        try {
          const view = await getViewSummary(candidate.token, ac.signal);
          if (ac.signal.aborted) return;
          if (view.decisions.some((dec) => dec.precedentId === detail.id)) {
            setVerifiedMatch({ key: verifyKey, link: candidate });
            return;
          }
        } catch {
          if (ac.signal.aborted) return;
        }
      }
      if (!ac.signal.aborted) setVerifiedMatch({ key: verifyKey, link: null });
    })();
    return () => ac.abort();
  }, [detail.evidenceChanged, detail.id, directById, links, demo, titleCandidate, verifyKey]);

  const matchedLink: SavedLink | null =
    directById !== undefined
      ? directById
      : verifiedMatch?.key === verifyKey
        ? verifiedMatch.link
        : titleCandidate;
  const [busy, setBusy] = useState<"md" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [agentCopied, setAgentCopied] = useState(false);
  const [prOpen, setPrOpen] = useState(false);
  const [prContext, setPrContext] = useState<{
    key: string;
    canCreatePr: boolean;
    token: string;
    repo: string | null;
    baseBranch: string | null;
    docsPath: string | null;
  } | null>(null);

  useEffect(() => {
    if (demo || links.length === 0) return;
    const ac = new AbortController();
    const candidates = [
      ...(matchedLink && !matchedLink.demoExpiresAt ? [matchedLink] : []),
      ...links.filter((l) => l.token !== matchedLink?.token && !l.demoExpiresAt),
    ];
    (async () => {
      let best: {
        token: string;
        isOrganizer: boolean;
        isOwner: boolean;
        repo: string | null;
        baseBranch: string | null;
        docsPath: string | null;
      } | null = null;
      for (const candidate of candidates) {
        try {
          const view = await getViewSummary(candidate.token, ac.signal);
          if (ac.signal.aborted) return;
          const matchedDecision = view.decisions.find(
            (dec) => dec.precedentId === detail.id || dec.precedentCode === detail.code,
          );
          if (matchedDecision) {
            const isOrganizer = view.me.isOrganizer;
            const isOwner = matchedDecision.ownerId === view.me.participantId;
            if (!isOrganizer && !isOwner) continue;
            const found = {
              token: candidate.token,
              isOrganizer,
              isOwner,
              repo: view.meeting.githubRepo ?? null,
              baseBranch: view.meeting.githubBaseBranch ?? null,
              docsPath: view.meeting.githubDocsPath ?? null,
            };
            if (found.isOrganizer) {
              best = found;
              break;
            }
            best ??= found;
          }
        } catch {
          if (ac.signal.aborted) return;
        }
      }
      if (!ac.signal.aborted) {
        setPrContext(best ? {
          key: verifyKey,
          canCreatePr: true,
          token: best.token,
          repo: best.repo,
          baseBranch: best.baseBranch,
          docsPath: best.docsPath,
        } : {
          key: verifyKey,
          canCreatePr: false,
          token,
          repo: null,
          baseBranch: null,
          docsPath: null,
        });
      }
    })();
    return () => ac.abort();
  }, [demo, links, matchedLink, verifyKey, detail.id, detail.code, token]);

  useEffect(() => {
    if (!agentCopied) return;
    const timer = window.setTimeout(() => setAgentCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [agentCopied]);

  async function copyAgentContext() {
    setExportError(null);
    const inline = (v: string) => cleanDisplayProse(v).replace(/\s*\r?\n\s*/g, " ").trim();
    const warnings: string[] = [];
    if (demo) {
      warnings.push("> ※ [체험 예시] 혼자 체험용 예시 회의에서 만든 결정 노트입니다. 실제 팀 기준이 아닙니다.");
    }
    if (detail.status !== "active") {
      warnings.push(
        detail.supersededByCode
          ? `> 주의: 이 결정 노트는 후속 결정 노트(${detail.supersededByCode})로 대체된 이전 기준입니다.`
          : "> 주의: 이 결정 노트는 대체된 이전 기준입니다.",
      );
    }
    if (detail.evidenceChanged) {
      warnings.push("> 참고: 승인 이후 인용된 입장 카드가 변경되었습니다(승인 시점 스냅샷).");
    }
    const lines = [
      `# 확정된 팀 결정 기준 [${detail.code}]`,
      "> beforeMeet에서 사람이 최종 승인한 합의 기준입니다. 이후 문서 작성·설계·코드 작업은 아래 결정을 전제로 진행하세요.",
      ...warnings,
      "",
      `- **안건**: ${inline(s.agendaQuestion)}`,
      `- **확정 결정**: ${inline(d.statement)}`,
      ...(d.rationale && inline(d.rationale) ? [`- **결정 이유**: ${inline(d.rationale)}`] : []),
      ...(d.dissent && inline(d.dissent) ? [`- **고려할 반대 의견**: ${inline(d.dissent)}`] : []),
      ...(d.consequences && inline(d.consequences) ? [`- **영향·손해 보는 역할**: ${inline(d.consequences)}`] : []),
      ...(d.confirmation && inline(d.confirmation) ? [`- **확인 방법**: ${inline(d.confirmation)}`] : []),
      `- **최종 승인**: ${personShort(s.owner.name, s.owner.roleLabel)} (${formatDateTime(s.approvedAt)})`,
    ];
    const ok = await copySampleText(lines.join("\n"));
    if (ok) setAgentCopied(true);
    else setExportError("클립보드에 복사하지 못했습니다. 아래 'Markdown 받기'로 내려받아 사용하세요.");
  }

  async function exportMarkdown() {
    setBusy("md");
    setExportError(null);
    try {
      const md = token ? await getPrecedentMarkdown(token, detail.code) : await getPrecedentMarkdownAsAdmin(detail.code);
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

  // 결정 기록 칸(값이 있는 것만): 한 접힘 줄 안에
  const records = ([
    ["반대 의견", text(d.dissent)],
    ["손해 보는 역할", text(d.consequences)],
    ["확인 방법", text(d.confirmation)],
    ["재검토일", d.reviewAt ? <p>{formatDate(d.reviewAt)}</p> : null],
    ["적용 조건", text(d.appliesWhen)],
  ] as [string, ReactNode][]).filter(([, v]) => v !== null);

  const codeLink = (code: string) => <Link href={casebookPath(code)} className={styles.mono}>{code}</Link>;

  return (
    <div className={styles.surfaceWrap}>
      <div className={styles.readingSheet}>
        <div className={styles.sheetHead}>
          <PageHeader
            className={styles.header}
            eyebrow={(
              <span className={styles.eyebrowRow}>
                {back}
                {" "}<span aria-hidden="true" className={styles.eyebrowSep}>/</span>{" "}
                <span className={styles.eyebrowCode}>{detail.code}</span>
              </span>
            )}
            title={s.agendaQuestion}
            divider={false}
            status={detail.status === "active" ? undefined : (
              <Label tone="neutral">
                {PRECEDENT_STATUS_LABEL[detail.status]}{detail.supersededByCode ? ` → ${detail.supersededByCode}` : ""}
              </Label>
            )}
          />
          {stampBadge}
        </div>

      {/* E4 6차: 속성 표(판례 정보·내보내기)는 옆 칸이 아니라 문서 끝. 바깥 DocColumn이 본문과 같은 폭·간격으로 둘을 한 열에 쌓는다 */}
      <DocColumn>
        <DocColumn as="article" className={styles.doc}>
          {detail.evidenceChanged ? (
            <Alert
              tone="warn"
              title="승인 뒤 근거가 바뀌었습니다"
              action={matchedLink || isAdmin ? (
                <span className={styles.exports}>
                  {matchedLink ? (
                    <Link href={meetingPath(matchedLink.token, "decisions")} className={`${styles.link} ${styles.strong}`}>
                      해당 회의 결정 탭으로 이동 ›
                    </Link>
                  ) : null}
                  {isAdmin ? (
                    <Link href="/new" className={styles.link}>
                      새 후속 회의 만들기 ›
                    </Link>
                  ) : null}
                </span>
              ) : undefined}
            >
              이 기록은 승인 시점의 내용입니다. 변경된 입장을 반영하려면 새 결정으로 이 결정 노트를 대체해 주세요.
            </Alert>
          ) : null}
          {/* 결정 위계(결정 탭과 같음): 승인 표시(대체됐으면 "대체됨 → 코드") → 결정 문장(80자 이하 28/700, 넘으면 20/700, 8줄에서 접음.
              화면 제목인 질문은 20) → 이유 → 결정 경로 → 근거 연결 */}
          <section className={styles.summary} aria-labelledby="precedent-decision">
            <h2 id="precedent-decision" className="sr-only">승인된 결정</h2>
            <div className={styles.statementHead}>
              <p className={styles.decisionLabel}>
                <ApprovedMark code={detail.code} />
                {detail.status !== "active" ? (
                  <span className={styles.superseded}>
                    {PRECEDENT_STATUS_LABEL[detail.status]}{detail.supersededByCode ? <> → {codeLink(detail.supersededByCode)}</> : null}
                  </span>
                ) : null}
              </p>
              <DecisionStatement as="p" text={cleanDisplayProse(d.statement)} size={approvedStatementSize(d.statement, 1)} label={`${detail.code} 결정 문장`} />
            </div>
            {d.rationale && cleanDisplayProse(d.rationale) ? (
              <p className={styles.rationale}><span className={styles.rationaleKey}>{DECISION_TEXT.reason}</span>{" "}{cleanDisplayProse(d.rationale)}</p>
            ) : null}
            {/* 결정 경로: AI는 초안까지, 확정은 결정권자(사람)의 승인 */}
            <ol className={styles.trail} aria-label="결정 경로">
              <li className={styles.trailStep}>
                <span className={styles.trailKey}>작성</span>
                <span className={styles.trailVal}>{DECISION_TEXT.trailOrigin[d.origin]}</span>
              </li>
              <li className={styles.trailStep}>
                <ArrowRight size={13} className={styles.trailArrow} aria-hidden="true" />
                <span className={styles.trailKey}>확정</span>
                <span className={styles.trailVal}>
                  <span className={styles.strong}>{personShort(s.owner.name, s.owner.roleLabel)} 승인</span>
                  <span className={styles.trailMeta}> · <time dateTime={s.approvedAt}>{formatDateTime(s.approvedAt)}</time></span>
                </span>
              </li>
            </ol>
            {/* 대체 관계는 승인 표시 옆("대체됨 → 코드")과 오른쪽 속성 열에만 둔다 */}
          </section>

          {/* E4 6차: 결정 문장·이유·결정 경로 아래는 접힘 줄(제목 › 요약). 근거(사례·갈린 지점)부터, 기록·후속 작업은 그 아래 */}
          <div className={styles.folds}>
          {s.cases.length > 0 ? (
            <Collapsible id="precedent-cases" level={2} title="사례" summary={`${s.cases.length}개 · 역할별 답 ${s.cases.reduce((n, c) => n + c.answers.length, 0)}`}>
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
                                <th scope="row">{a.roleLabel}<span className={styles.sub}>{a.name}{synthetic(a) ? <SyntheticMark /> : null}</span></th>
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
            </Collapsible>
          ) : null}

          {s.divergences.length > 0 ? (
            <Collapsible id="precedent-divergences" level={2} title="갈린 지점" summary={`${s.divergences.length}개`}>
              <ul className={styles.list}>
                {s.divergences.map((v, i) => (
                  <li key={i}>
                    <p className={styles.text}>{cleanDisplayProse(v.summary)}</p>
                    <Meta items={[`분류 ${CATEGORY_LABEL[v.category]}`, `경로 ${ROUTE_LABEL[v.route]}`]} />
                  </li>
                ))}
              </ul>
            </Collapsible>
          ) : null}

          {records.length > 0 ? (
            <Collapsible level={2} title={DECISION_TEXT.record} summary={records.length > 2 ? `${records[0][0]} · ${records[1][0]} 외 ${records.length - 2}` : records.map(([k]) => k).join(" · ")}>
              {records.map(([k, v]) => <Block key={k} title={k}>{v}</Block>)}
            </Collapsible>
          ) : null}

          {detail.actions.length > 0 ? (
            <Collapsible level={2} title={DECISION_TEXT.followUps} summary={DECISION_TEXT.followUpsSummary(detail.actions.filter((a) => a.status === "reflected").length, detail.actions.length)}>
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
            </Collapsible>
          ) : null}
          </div>
        </DocColumn>

        <aside className={styles.side} aria-label="결정 노트 속성">
          <h2 className={styles.sideTitle}>결정 노트 정보</h2>
          <PropertyPanel label="결정 노트 속성" className={styles.props}>
            <PropertyField name="회의">{cleanDisplayTitle(s.meetingTitle)}</PropertyField>
            <PropertyField name="분류">{s.divergences.length > 0 ? [...new Set(s.divergences.map((v) => CATEGORY_LABEL[v.category]))].join(" · ") : null}</PropertyField>
            <PropertyField name="작업반영">{detail.actionsTotal > 0 ? `${detail.actionsReflected}/${detail.actionsTotal}` : null}</PropertyField>
            <PropertyField name="대체 관계">
              {detail.supersedesCode || detail.supersededByCode ? (
                <>
                  {detail.supersedesCode ? <span>이 결정 노트가 대체한 결정 노트 {codeLink(detail.supersedesCode)}</span> : null}
                  {detail.supersededByCode ? <span>이 결정 노트를 대체한 결정 노트 {codeLink(detail.supersededByCode)}</span> : null}
                </>
              ) : null}
            </PropertyField>
            <PropertyField name="내보내기">
              <span className={styles.exports}>
                <Button size="sm" variant="secondary" icon={agentCopied ? <Check size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />} onClick={() => void copyAgentContext()}>
                  {agentCopied ? "에이전트 기준 복사됨" : "에이전트 기준 복사"}
                </Button>
                {!demo && prContext?.key === verifyKey && prContext.canCreatePr ? (
                  <Button size="sm" variant="ghost" icon={<GitPullRequest size={14} aria-hidden="true" />} onClick={() => setPrOpen(true)}>
                    GitHub PR 올리기
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" icon={<Download size={14} aria-hidden="true" />} onClick={exportMarkdown} loading={busy === "md"} loadingLabel="받는 중">Markdown 받기</Button>
                <Button size="sm" variant="ghost" icon={<Download size={14} aria-hidden="true" />} onClick={exportJson}>결정 노트 파일 받기</Button>
              </span>
              <p className={styles.agentExportHint}>복사한 기준을 Claude·ChatGPT·Cursor에 붙여넣거나 MCP로 연결해 다음 AI 작업의 출발점으로 씁니다.</p>
              <span className="sr-only" role="status">{agentCopied ? "에이전트 기준을 클립보드에 복사했습니다." : ""}</span>
              <LiveRegion>{exportError ? <Alert tone="error" announce={false} onDismiss={() => setExportError(null)}>{exportError}</Alert> : null}</LiveRegion>
            </PropertyField>
          </PropertyPanel>
        </aside>
      </DocColumn>
      {!demo && prContext?.key === verifyKey && prContext.canCreatePr ? (
        <GithubPrDialog
          open={prOpen}
          onClose={() => setPrOpen(false)}
          token={prContext.token}
          precedentCode={detail.code}
          defaultRepo={prContext.repo ?? settings?.github?.defaultRepo ?? null}
          defaultBaseBranch={prContext.baseBranch ?? "main"}
          defaultDocsPath={prContext.docsPath ?? "docs/decisions"}
          defaultTitle={`[${detail.code}] ${cleanDisplayProse(s.agendaQuestion)}`}
        />
      ) : null}
      </div>
    </div>
  );
}
