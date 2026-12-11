"use client";
// 승인된 결정 노트·후속 작업을 GitHub PR로 올리는 확인 대화상자(Wave I-2).
// 원칙: 사람이 직접 저장소·브랜치·경로·제목을 확인한 뒤에만 실행한다. 개인 작업물 원문·후보는 절대 포함되지 않으며,
// 서버에 GitHub 토큰이 없으면 가짜 성공 없이 GitHub 웹 PR 작성 링크(web-fallback)와 마크다운 복사를 제공한다.
import { Check, Copy, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createGithubPr, errorMessage, type GithubPrResponse } from "../../api";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import buttonStyles from "../../kit/Button.module.css";
import { Dialog } from "../../kit/Dialog";
import { TextField } from "../../kit/Field";
import { copySampleText } from "../../samples/sample-kits";
import { useServerSettings } from "../../store";
import styles from "./decisions.module.css";

const primaryLink = [buttonStyles.button, buttonStyles.primary, buttonStyles.small].join(" ");
const OWNER_REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const GITHUB_PREFIX_RE = /^(?:https?:\/\/(?:www\.)?github\.com\/|(?:www\.)?github\.com\/|git@github\.com:)/i;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/** 사용자가 https://(www.)github.com/owner/repo(.git), github.com/..., git@github.com:... 형태로 붙여넣어도 owner/repo로 정리한다. */
function normalizeRepoInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const hadPrefix = GITHUB_PREFIX_RE.test(trimmed);
  const cleaned = trimmed
    .replace(GITHUB_PREFIX_RE, "")
    .split(/[?#]/)[0]
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.git$/i, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (hadPrefix && parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return cleaned;
}

/** 서버 normalizeSafeRelPath 규칙에 맞춰 문서 경로를 사전 검증한다. 비어 있으면 기본값(docs/decisions)을 쓰므로 통과. */
function validateDocsPath(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.length > 200 || CONTROL_CHAR_RE.test(value) || value.includes("\\") || value.includes("://")) {
    return "문서 경로에 허용되지 않은 문자가 들어 있습니다.";
  }
  if (value.startsWith("/")) {
    return "문서 경로는 저장소 기준 상대 경로여야 합니다(맨 앞 '/' 제외).";
  }
  const stripped = value.replace(/\/+$/, "");
  if (!stripped) return null;
  for (const seg of stripped.split("/")) {
    if (!seg || seg === "." || seg === "..") {
      return "문서 경로에 상위 경로(..)나 빈 경로 조각을 쓸 수 없습니다.";
    }
  }
  return null;
}

export interface GithubPrDialogProps {
  open: boolean;
  onClose: () => void;
  token: string;
  precedentCode: string;
  defaultRepo?: string | null;
  defaultBaseBranch?: string | null;
  defaultDocsPath?: string | null;
  defaultTitle: string;
  actionId?: string | null;
  actionText?: string | null;
  onReflected?: (info?: { prUrl: string; prNumber: number }) => void;
  /** web-fallback 안내에서 담당자의 '반영함' 입력 폼을 바로 열 때 호출 */
  onOpenReflect?: () => void;
}

export function GithubPrDialog({
  open,
  onClose,
  token,
  precedentCode,
  defaultRepo,
  defaultBaseBranch,
  defaultDocsPath,
  defaultTitle,
  actionId,
  actionText,
  onReflected,
  onOpenReflect,
}: GithubPrDialogProps) {
  const settings = useServerSettings();
  const repoInputId = useId();
  const docsPathInputId = useId();
  const abortRef = useRef<AbortController | null>(null);

  const fallbackRepo = defaultRepo?.trim() || settings?.github?.defaultRepo?.trim() || "";
  const fallbackBranch = defaultBaseBranch?.trim() || "main";
  const fallbackDocsPath = defaultDocsPath?.trim() || "docs/decisions";
  const fallbackTitle = defaultTitle.trim() || `[${precedentCode}] 결정 노트 반영`;

  const [repo, setRepo] = useState(fallbackRepo);
  const [repoTouched, setRepoTouched] = useState(false);
  const [baseBranch, setBaseBranch] = useState(fallbackBranch);
  const [branchTouched, setBranchTouched] = useState(false);
  const [docsPath, setDocsPath] = useState(fallbackDocsPath);
  const [pathTouched, setPathTouched] = useState(false);
  const [title, setTitle] = useState(fallbackTitle);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [docsPathError, setDocsPathError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<GithubPrResponse | null>(null);
  const [fallbackKey, setFallbackKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const sessionKey = open ? `${precedentCode}:${actionId ?? ""}` : "";
  const [seenKey, setSeenKey] = useState("");
  if (sessionKey && seenKey !== sessionKey) {
    setSeenKey(sessionKey);
    setRepo(fallbackRepo);
    setRepoTouched(false);
    setBaseBranch(fallbackBranch);
    setBranchTouched(false);
    setDocsPath(fallbackDocsPath);
    setPathTouched(false);
    setTitle(fallbackTitle);
    setRepoError(null);
    setDocsPathError(null);
    setSubmitError(null);
    setLoading(false);
    setResult(null);
    setFallbackKey(null);
    setCopied(false);
    setCopyFailed(false);
  } else if (!open && seenKey !== "") {
    setSeenKey("");
  }

  // 비동기 설정·회의 요약이 도착했을 때 사용자가 아직 수정하지 않은 빈 기본값을 채운다.
  if (open && !repoTouched && !repo && fallbackRepo) {
    setRepo(fallbackRepo);
  }
  if (open && !branchTouched && baseBranch === "main" && fallbackBranch !== "main") {
    setBaseBranch(fallbackBranch);
  }
  if (open && !pathTouched && docsPath === "docs/decisions" && fallbackDocsPath !== "docs/decisions") {
    setDocsPath(fallbackDocsPath);
  }

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function handleClose() {
    if (loading) return;
    abortRef.current?.abort();
    abortRef.current = null;
    onClose();
  }

  async function submitPr(e?: FormEvent) {
    e?.preventDefault();
    if (loading || result?.mode === "api") return;

    const normalizedRepo = normalizeRepoInput(repo);
    if (!normalizedRepo) {
      setRepoError("GitHub 저장소(owner/repo)를 입력하세요.");
      document.getElementById(repoInputId)?.focus();
      return;
    }
    if (!OWNER_REPO_RE.test(normalizedRepo)) {
      setRepoError("owner/repo 형식으로 입력하세요(예: my-org/product-docs).");
      document.getElementById(repoInputId)?.focus();
      return;
    }
    if (normalizedRepo !== repo) setRepo(normalizedRepo);

    const pathErr = validateDocsPath(docsPath);
    if (pathErr) {
      setDocsPathError(pathErr);
      document.getElementById(docsPathInputId)?.focus();
      return;
    }

    setRepoError(null);
    setDocsPathError(null);
    setSubmitError(null);
    setCopyFailed(false);
    setLoading(true);

    const reqBaseBranch = baseBranch.trim() || "main";
    const reqDocsPath = docsPath.trim() || "docs/decisions";
    const reqTitle = title.trim() || fallbackTitle;
    const reqSignature = `${normalizedRepo}|${reqBaseBranch}|${reqDocsPath}|${reqTitle}`;

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    try {
      const res = await createGithubPr(
        token,
        {
          precedentCode,
          actionId: actionId ?? null,
          repo: normalizedRepo,
          baseBranch: reqBaseBranch,
          docsPath: reqDocsPath,
          title: reqTitle,
        },
        ac.signal,
      );
      if (ac.signal.aborted) return;
      setResult(res);
      setFallbackKey(res.mode === "web-fallback" ? reqSignature : null);
      if (res.mode === "api" && res.actionReflected) {
        onReflected?.({ prUrl: res.prUrl, prNumber: res.prNumber });
      }
    } catch (err) {
      if (ac.signal.aborted) return;
      setSubmitError(errorMessage(err));
    } finally {
      if (abortRef.current === ac) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }

  async function copyFallbackMarkdown(markdown: string) {
    setCopyFailed(false);
    const ok = await copySampleText(markdown);
    if (ok) setCopied(true);
    else setCopyFailed(true);
  }

  const prDone = result?.mode === "api";
  const isWebFallback = result?.mode === "web-fallback";
  const githubKnown = settings?.github !== undefined;
  const githubConfigured = settings?.github?.configured === true;
  const liveRepo = normalizeRepoInput(repo) || "owner/repo 미입력";
  const liveBranch = baseBranch.trim() || "main";
  const liveDocsPathErr = validateDocsPath(docsPath);
  const cleanDocsDir = (docsPath.trim() || "docs/decisions").replace(/^\/+|\/+$/g, "");
  const safeCode = (precedentCode.trim().replace(/[^A-Za-z0-9_-]/g, "") || precedentCode.trim()).toLowerCase();
  const liveFilePath = cleanDocsDir ? `${cleanDocsDir}/${safeCode}.md` : `${safeCode}.md`;
  const currentSignature = `${normalizeRepoInput(repo)}|${liveBranch}|${docsPath.trim() || "docs/decisions"}|${title.trim() || fallbackTitle}`;
  const fallbackUnchanged = isWebFallback && fallbackKey === currentSignature;
  const confirmLabel = prDone
    ? "PR 생성됨"
    : isWebFallback
      ? "링크 다시 준비"
      : githubKnown && !githubConfigured
        ? "웹 PR 링크 준비"
        : "PR 올리기";

  return (
    <Dialog
      open={open}
      title={`GitHub PR 올리기 · ${precedentCode}`}
      description="승인된 결정 노트와 후속 작업만 마크다운 문서로 PR에 올립니다. 개인 작업물 원문·후보는 절대 포함되지 않습니다."
      confirmLabel={confirmLabel}
      cancelLabel={result ? "닫기" : "취소"}
      confirmDisabled={prDone || !repo.trim() || Boolean(liveDocsPathErr) || fallbackUnchanged}
      loading={loading}
      onConfirm={() => void submitPr()}
      onCancel={handleClose}
    >
      <div className={styles.prDialogBody}>
        {actionText ? (
          <p className={styles.prActionMeta}>반영할 후속 작업: {actionText}</p>
        ) : null}

        <form className={styles.prForm} onSubmit={(e) => void submitPr(e)} noValidate>
          <TextField
            id={repoInputId}
            label="GitHub 저장소 (owner/repo)"
            required
            value={repo}
            maxLength={200}
            placeholder="예: org/project-repo"
            autoComplete="off"
            disabled={loading || prDone}
            error={repoError}
            onChange={(e) => {
              setRepoTouched(true);
              setRepo(e.target.value);
              if (repoError) setRepoError(null);
            }}
          />
          <div className={styles.prFormGrid}>
            <TextField
              label="기준 브랜치"
              value={baseBranch}
              maxLength={120}
              placeholder="main"
              autoComplete="off"
              disabled={loading || prDone}
              onChange={(e) => {
                setBranchTouched(true);
                setBaseBranch(e.target.value);
              }}
            />
            <TextField
              id={docsPathInputId}
              label="문서 경로"
              value={docsPath}
              maxLength={200}
              placeholder="docs/decisions"
              autoComplete="off"
              disabled={loading || prDone}
              error={docsPathError ?? (pathTouched ? liveDocsPathErr : null)}
              onChange={(e) => {
                setPathTouched(true);
                setDocsPath(e.target.value);
                if (docsPathError) setDocsPathError(null);
              }}
            />
          </div>
          <TextField
            label="PR 제목"
            value={title}
            maxLength={140}
            placeholder={fallbackTitle}
            autoComplete="off"
            disabled={loading || prDone}
            onChange={(e) => setTitle(e.target.value)}
          />
          <p className={styles.prPreflight}>
            대상: <span className={styles.prPreflightStrong}>{liveRepo}</span>
            {" · "}브랜치 <span className={styles.prPreflightStrong}>{liveBranch}</span>
            {" · "}파일 <span className={styles.prPreflightStrong}>{liveFilePath}</span>
            {githubKnown ? (
              <>
                {" · "}
                <span className={styles.prPreflightStrong}>
                  {githubConfigured ? "GitHub API로 바로 PR 생성" : "GitHub 토큰 미설정 · 웹 PR 작성 링크 생성"}
                </span>
              </>
            ) : null}
            {" · "}개인 원문 제외
          </p>
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>

        <LiveRegion>
          {submitError ? (
            <Alert tone="error" announce={false} onDismiss={() => setSubmitError(null)}>
              {submitError}
            </Alert>
          ) : null}

          {result?.mode === "api" ? (
            <Alert tone="success" announce={false} title={`PR #${result.prNumber}을(를) 생성했습니다`}>
              <div className={styles.prResultBody}>
                <p className={styles.prResultText}>
                  브랜치 <code className={styles.code}>{result.branchName}</code>에 <code className={styles.code}>{result.filePath}</code> 문서를 커밋했습니다.
                  {result.actionReflected ? " 후속 작업 반영 링크로 자동 기록되었습니다." : ""}
                </p>
                <div className={styles.prResultActions}>
                  <a href={result.prUrl} target="_blank" rel="noopener noreferrer" className={primaryLink}>
                    <ExternalLink size={14} aria-hidden="true" />
                    PR #{result.prNumber} GitHub에서 보기 ↗
                  </a>
                </div>
              </div>
            </Alert>
          ) : null}

          {result?.mode === "web-fallback" ? (
            <Alert tone="info" announce={false} title="GitHub 웹에서 바로 PR을 올릴 수 있습니다">
              <div className={styles.prResultBody}>
                <p className={styles.prResultText}>
                  {result.reason} (<code className={styles.code}>{result.filePath}</code>)
                </p>
                <div className={styles.prResultActions}>
                  <a href={result.webUrl} target="_blank" rel="noopener noreferrer" className={primaryLink}>
                    <ExternalLink size={14} aria-hidden="true" />
                    GitHub 웹에서 바로 PR 작성 열기 ↗
                  </a>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                    onClick={() => void copyFallbackMarkdown(result.fileContent)}
                  >
                    {copied ? "PR 문서 복사됨" : "PR 문서 복사"}
                  </Button>
                  {actionId && onOpenReflect ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        handleClose();
                        onOpenReflect();
                      }}
                    >
                      반영 링크 바로 입력
                    </Button>
                  ) : null}
                  {settings?.admin ? (
                    <Link href="/settings" className={styles.prSettingsLink} onClick={handleClose}>
                      설정에서 GitHub 토큰 등록
                    </Link>
                  ) : null}
                </div>
                {actionId ? (
                  <p className={styles.prResultHint}>
                    {onOpenReflect
                      ? "GitHub에서 PR을 만든 뒤 주소를 복사해 이 작업의 '반영함'에 붙여 넣으세요."
                      : "GitHub에서 PR을 만든 뒤 담당자가 '반영함'에 PR 주소를 기록할 수 있습니다."}
                  </p>
                ) : null}
                {!settings?.admin ? (
                  <p className={styles.prResultHint}>관리자가 설정(/settings)에서 GitHub 토큰을 등록하면 여기서 바로 PR을 생성할 수 있습니다.</p>
                ) : null}
                {copyFailed ? (
                  <p className={styles.prResultText}>클립보드 복사에 실패했습니다. GitHub 웹 링크를 열어 본문을 확인하세요.</p>
                ) : null}
              </div>
            </Alert>
          ) : null}
        </LiveRegion>

        <span className="sr-only" role="status">{copied ? "PR 마크다운 문서를 클립보드에 복사했습니다." : ""}</span>
      </div>
    </Dialog>
  );
}
