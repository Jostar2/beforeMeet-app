"use client";
// 여는 사람 전용 허브 트레이(참석자 접힘 안 맨 위):
// 1) 초대코드(BM-XXXXXX) 표시 · 합류 열림/닫힘 · 단톡방 초대 문구 복사 · 코드 재발급 · 합류 닫기/열기
// 2) 프로젝트 GitHub 저장소 연결(owner/repo · 기본 브랜치 · 결정 문서 폴더) 요약 및 접힘 설정 양식
// 체험 회의(view.demo)나 일반 참석자에게는 렌더링하지 않는다.
import {
  Check,
  ChevronRight,
  Copy,
  GitBranch,
  KeyRound,
  Lock,
  LockOpen,
  MessageSquareText,
  RefreshCw,
  Unlink,
} from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import type { MeetingView } from "@/domain/view-types";
import type { TabProps } from "../types";
import { cleanDisplayTitle, formatDateTime } from "../../format";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Dialog } from "../../kit/Dialog";
import { DoneNote } from "../../kit/DoneNote";
import { TextField } from "../../kit/Field";
import { Overflow, type OverflowItem } from "../../kit/Overflow";
import { absoluteUrl, useAction, useCopy } from "./hooks";
import { LanNotice } from "./SendLinks";
import styles from "./Overview.module.css";

const DEFAULT_BRANCH = "main";
const DEFAULT_DOCS_PATH = "docs/decisions";

/** 슬랙·카카오톡 단톡방에 바로 붙여넣을 회의 초대 문구(제목·목적·안건·초대코드·바로 합류 주소). */
export function buildGroupInviteMessage(
  view: Pick<MeetingView, "meeting" | "agenda" | "participants" | "collection">,
  inviteCode: string,
  joinUrl: string,
): string {
  const organizer = view.participants.find((p) => p.isOrganizer)?.name ?? null;
  const from = organizer ? `${organizer} 님이 ` : "";
  const scheduled = view.meeting.scheduledAt ? formatDateTime(view.meeting.scheduledAt) : "";
  const closesRaw = view.collection.closesAt ?? view.meeting.collectionClosesAt ?? null;
  const closes = closesRaw ? formatDateTime(closesRaw) : "";
  const sortedAgenda = [...view.agenda].sort((a, b) => a.position - b.position);

  const title = cleanDisplayTitle(view.meeting.title);
  const lines: string[] = [
    `[${title}] 회의 전 사전 입장 조율`,
    `${from}회의 전에 각자 AI 작업물이나 입장을 먼저 모아 갈린 지점만 정리하려고 합니다.`,
  ];

  const goal = view.meeting.goal?.trim();
  if (goal) lines.push(`목적: ${goal}`);
  if (scheduled) lines.push(`회의: ${scheduled} (KST)`);
  if (closes) lines.push(`입장 마감: ${closes} (KST)`);

  if (sortedAgenda.length > 0) {
    lines.push("", "안건:");
    sortedAgenda.forEach((item, index) => {
      lines.push(`${index + 1}. ${item.question}`);
    });
  }

  lines.push(
    "",
    `초대코드: ${inviteCode}`,
    `바로 합류: ${joinUrl}`,
    "약 5분 · 로그인 없음 · 제출 전 본인만 열람",
  );

  return lines.join("\n");
}

export function InviteCodeCard({ view, send }: Pick<TabProps, "view" | "send">) {
  const uid = useId();
  const { copied, failed, copy } = useCopy();
  const rotateAction = useAction();
  const toggleAction = useAction();
  const saveRepoAction = useAction();
  const disconnectAction = useAction();

  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [confirmRotateOpen, setConfirmRotateOpen] = useState(false);
  const [repoOpen, setRepoOpen] = useState(false);
  const [repoInput, setRepoInput] = useState("");
  const [branchInput, setBranchInput] = useState(DEFAULT_BRANCH);
  const [docsPathInput, setDocsPathInput] = useState(DEFAULT_DOCS_PATH);
  const [repoFieldError, setRepoFieldError] = useState<string | null>(null);
  const repoToggleRef = useRef<HTMLButtonElement>(null);

  if (!view.me.isOrganizer || view.demo) return null;

  const inviteCode = view.meeting.inviteCode ?? null;
  const inviteOpen = view.meeting.inviteOpen !== false;
  const githubRepo = view.meeting.githubRepo ?? null;
  const githubBaseBranch = view.meeting.githubBaseBranch || DEFAULT_BRANCH;
  const githubDocsPath = view.meeting.githubDocsPath || DEFAULT_DOCS_PATH;

  const inviteBusy = rotateAction.pending || toggleAction.pending;
  const repoBusy = saveRepoAction.pending || disconnectAction.pending;
  const groupCopied = copied === "group-invite";
  const codeCopied = copied === "code-only";
  const repoFormId = `${uid}-repo-form`;
  const repoInputId = `${uid}-repo`;

  function clearInviteFeedback() {
    rotateAction.clear();
    toggleAction.clear();
    setStatusNote(null);
  }

  function clearRepoFeedback() {
    saveRepoAction.clear();
    disconnectAction.clear();
    setRepoFieldError(null);
    setStatusNote(null);
  }

  async function handleCopyGroupInvite() {
    if (!inviteCode) return;
    setStatusNote(null);
    const joinUrl = absoluteUrl(`/?code=${encodeURIComponent(inviteCode)}`);
    await copy("group-invite", buildGroupInviteMessage(view, inviteCode, joinUrl));
  }

  async function handleCopyCodeOnly() {
    if (!inviteCode) return;
    setStatusNote(null);
    await copy("code-only", inviteCode);
  }

  async function handleRotateCode(): Promise<boolean> {
    const hadCode = inviteCode !== null;
    clearInviteFeedback();
    const ok = await rotateAction.run(() => send({ type: "rotate-invite-code" }));
    if (ok) {
      setStatusNote(
        hadCode
          ? "새 초대코드를 발급했습니다. 예전 코드는 더 이상 쓸 수 없으며 이미 합류한 참석자 링크는 유지됩니다."
          : "초대코드를 발급했습니다.",
      );
    }
    return ok;
  }

  function requestRotateCode() {
    clearInviteFeedback();
    setConfirmRotateOpen(true);
  }

  async function handleToggleInviteOpen() {
    const nextOpen = !inviteOpen;
    clearInviteFeedback();
    const ok = await toggleAction.run(() => send({ type: "set-invite-open", open: nextOpen }));
    if (ok) {
      setStatusNote(
        nextOpen
          ? "초대코드 합류를 열었습니다."
          : "초대코드 합류를 닫았습니다. 이미 합류한 참석자 링크는 그대로 열립니다.",
      );
    }
  }

  function toggleRepoForm() {
    if (repoOpen) {
      setRepoOpen(false);
      setRepoFieldError(null);
      saveRepoAction.clear();
      disconnectAction.clear();
      return;
    }
    setRepoInput(githubRepo ?? "");
    setBranchInput(view.meeting.githubBaseBranch ?? DEFAULT_BRANCH);
    setDocsPathInput(view.meeting.githubDocsPath ?? DEFAULT_DOCS_PATH);
    setRepoFieldError(null);
    saveRepoAction.clear();
    disconnectAction.clear();
    setRepoOpen(true);
  }

  function closeRepoForm(restoreFocus = false) {
    setRepoOpen(false);
    setRepoFieldError(null);
    saveRepoAction.clear();
    disconnectAction.clear();
    if (restoreFocus) requestAnimationFrame(() => repoToggleRef.current?.focus());
  }

  async function handleSaveRepo(e: FormEvent) {
    e.preventDefault();
    clearRepoFeedback();
    const trimmedRepo = repoInput.trim();
    if (!trimmedRepo) {
      if (githubRepo) {
        await handleDisconnectRepo();
        return;
      }
      setRepoFieldError("owner/repo 또는 https://github.com/owner/repo 형식으로 저장소를 입력하세요.");
      document.getElementById(repoInputId)?.focus();
      return;
    }
    const trimmedBranch = branchInput.trim();
    const trimmedDocsPath = docsPathInput.trim();
    const ok = await saveRepoAction.run(() =>
      send({
        type: "set-github-repo",
        repo: trimmedRepo,
        baseBranch: trimmedBranch || null,
        docsPath: trimmedDocsPath || null,
      }),
    );
    if (ok) {
      setRepoOpen(false);
      setStatusNote("GitHub 저장소 연결을 저장했습니다.");
    }
  }

  async function handleDisconnectRepo() {
    clearRepoFeedback();
    const ok = await disconnectAction.run(() =>
      send({ type: "set-github-repo", repo: null, baseBranch: null, docsPath: null }),
    );
    if (ok) {
      setRepoInput("");
      setBranchInput(DEFAULT_BRANCH);
      setDocsPathInput(DEFAULT_DOCS_PATH);
      setRepoOpen(false);
      setStatusNote("GitHub 저장소 연결을 해제했습니다.");
    }
  }

  const activeError =
    (!confirmRotateOpen ? rotateAction.error : null) ||
    toggleAction.error ||
    saveRepoAction.error ||
    disconnectAction.error;

  return (
    <section id="overview-invite-hub" aria-labelledby={`${uid}-title`} className={styles.inviteHub}>
      <div className={styles.inviteBlock}>
        <div className={styles.inviteHead}>
          <h2 id={`${uid}-title`} className={styles.inviteTitle}>
            <KeyRound size={15} className={styles.inviteIconAccent} aria-hidden="true" />
            <span>초대코드로 합류</span>
          </h2>
          {inviteCode ? (
            <span className={inviteOpen ? styles.inviteStatusOpen : styles.inviteStatusClosed}>
              {inviteOpen ? <LockOpen size={13} aria-hidden="true" /> : <Lock size={13} aria-hidden="true" />}
              <span>{inviteOpen ? "합류 열림" : "합류 닫힘"}</span>
            </span>
          ) : (
            <span className={styles.inviteStatusEmpty}>
              <span className={styles.inviteStatusDotEmpty} aria-hidden="true" />
              <span>미발급</span>
            </span>
          )}
        </div>

        {inviteCode ? (
          <>
            <div className={styles.inviteCodeRow}>
              <a
                href="#overview-invite-hub"
                className={styles.inviteCodeValue}
                aria-label={codeCopied ? `초대코드 ${inviteCode} 복사됨` : `초대코드 ${inviteCode} 복사`}
                title="누르면 초대코드를 복사합니다"
                onClick={(e) => {
                  e.preventDefault();
                  void handleCopyCodeOnly();
                }}
              >
                {inviteCode}
              </a>
              <div className={styles.inviteActions}>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleCopyGroupInvite()}
                  icon={groupCopied ? <Check size={14} aria-hidden="true" /> : <MessageSquareText size={14} aria-hidden="true" />}
                >
                  {groupCopied ? "초대 문구 복사함" : "단톡방 초대 문구 복사"}
                </Button>
                <Overflow
                  label="초대코드 동작"
                  size="sm"
                  items={([
                    {
                      label: codeCopied ? "코드 복사함" : "코드 복사",
                      icon: codeCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />,
                      onSelect: () => void handleCopyCodeOnly(),
                    },
                    {
                      label: "코드 재발급",
                      icon: <RefreshCw size={14} aria-hidden="true" />,
                      disabled: inviteBusy,
                      onSelect: requestRotateCode,
                    },
                    {
                      label: inviteOpen ? "합류 닫기" : "합류 열기",
                      icon: inviteOpen ? <Lock size={14} aria-hidden="true" /> : <LockOpen size={14} aria-hidden="true" />,
                      disabled: inviteBusy,
                      onSelect: () => void handleToggleInviteOpen(),
                    },
                  ] satisfies OverflowItem[])}
                />
              </div>
            </div>
            <p className={styles.inviteHint}>
              {inviteOpen
                ? "단톡방에 공유하면 팀원이 초대코드로 이름·역할을 입력해 본인 전용 링크로 바로 합류합니다."
                : "지금은 새 합류가 닫혀 있습니다. 다시 받으려면 초대코드 동작(⋯)에서 합류 열기를 누르세요."}
            </p>
            {inviteOpen ? <LanNotice /> : null}
          </>
        ) : (
          <div className={styles.inviteEmptyRow}>
            <p className={styles.inviteHint}>
              초대코드를 발급하면 팀원이 코드만으로 이름·역할을 입력해 바로 합류할 수 있습니다.
            </p>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleRotateCode()}
              loading={rotateAction.pending}
              loadingLabel="발급 중"
              disabled={inviteBusy}
              icon={<KeyRound size={14} aria-hidden="true" />}
            >
              초대코드 발급
            </Button>
          </div>
        )}
      </div>

      <div className={styles.repoSection}>
        <div className={styles.repoSummaryRow}>
          <div className={styles.repoSummaryInfo}>
            <GitBranch size={15} className={styles.inviteIconMuted} aria-hidden="true" />
            <span className={styles.repoLabel}>GitHub 저장소</span>
            {githubRepo ? (
              <span className={styles.repoValue}>
                {githubRepo} · {githubBaseBranch} · {githubDocsPath}
              </span>
            ) : (
              <span className={styles.repoEmpty}>연결된 저장소 없음</span>
            )}
          </div>
          <Button
            ref={repoToggleRef}
            size="sm"
            variant="ghost"
            aria-expanded={repoOpen}
            aria-controls={repoOpen ? repoFormId : undefined}
            onClick={toggleRepoForm}
            icon={<ChevronRight size={14} className={repoOpen ? styles.repoChevronOpen : styles.repoChevron} aria-hidden="true" />}
          >
            저장소 설정
          </Button>
        </div>

        {repoOpen ? (
          <form
            id={repoFormId}
            className={styles.repoForm}
            onSubmit={handleSaveRepo}
            noValidate
            aria-label="프로젝트 GitHub 저장소 연결"
            onKeyDown={(e) => {
              if (e.key === "Escape" && !repoBusy) closeRepoForm(true);
            }}
          >
            <TextField
              id={repoInputId}
              label="GitHub 저장소"
              placeholder="owner/repo 또는 https://github.com/owner/repo"
              maxLength={200}
              value={repoInput}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              error={repoFieldError}
              hint="승인된 결정 노트를 PR로 제안하거나 저장소 폴더를 가져올 때 기본 저장소로 씁니다."
              onChange={(e) => {
                setRepoInput(e.target.value);
                setRepoFieldError(null);
              }}
            />
            <div className={styles.repoGrid}>
              <TextField
                id={`${uid}-branch`}
                label="기본 브랜치"
                placeholder={DEFAULT_BRANCH}
                maxLength={100}
                value={branchInput}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setBranchInput(e.target.value)}
              />
              <TextField
                id={`${uid}-docs`}
                label="결정 노트 폴더"
                placeholder={DEFAULT_DOCS_PATH}
                maxLength={200}
                value={docsPathInput}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setDocsPathInput(e.target.value)}
              />
            </div>
            <div className={styles.repoFormActions}>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={saveRepoAction.pending}
                loadingLabel="저장 중"
                disabled={repoBusy}
              >
                저장
              </Button>
              {githubRepo ? (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={disconnectAction.pending}
                  loadingLabel="해제 중"
                  disabled={repoBusy}
                  onClick={() => void handleDisconnectRepo()}
                  icon={<Unlink size={14} aria-hidden="true" />}
                >
                  연결 해제
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" disabled={repoBusy} onClick={() => closeRepoForm(true)}>
                취소
              </Button>
            </div>
          </form>
        ) : null}
      </div>

      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {groupCopied ? "단톡방 초대 문구를 복사했습니다." : codeCopied ? "초대코드를 복사했습니다." : ""}
      </span>
      <LiveRegion>
        {statusNote ? <DoneNote announce={false}>{statusNote}</DoneNote> : null}
        {failed === "group-invite" ? (
          <Alert tone="warn" announce={false}>
            초대 문구를 복사하지 못했습니다. 브라우저가 클립보드 쓰기를 막았습니다.
          </Alert>
        ) : failed === "code-only" ? (
          <Alert tone="warn" announce={false}>
            초대코드를 복사하지 못했습니다. 브라우저가 클립보드 쓰기를 막았습니다.
          </Alert>
        ) : null}
        {activeError ? <Alert tone="error" announce={false}>{activeError}</Alert> : null}
      </LiveRegion>

      <Dialog
        open={confirmRotateOpen}
        tone="danger"
        title="초대코드 재발급"
        description={
          <>
            기존 초대코드는 더 이상 쓸 수 없습니다.{" "}
            {inviteCode ? (
              <>
                현재 코드(<span className={styles.inviteDialogCode}>{inviteCode}</span>)가 즉시 무효화되며,{" "}
              </>
            ) : null}
            이미 합류한 참석자의 개인 링크는 그대로 유지됩니다.
          </>
        }
        confirmLabel="재발급"
        loading={rotateAction.pending}
        onCancel={() => {
          rotateAction.clear();
          setConfirmRotateOpen(false);
        }}
        onConfirm={async () => {
          const ok = await handleRotateCode();
          if (ok) setConfirmRotateOpen(false);
        }}
      >
        {rotateAction.error ? <Alert tone="error">{rotateAction.error}</Alert> : null}
      </Dialog>
    </section>
  );
}
