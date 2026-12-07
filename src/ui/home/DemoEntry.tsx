"use client";
// 홈의 혼자 체험 시작 행동. 명세: docs/spec/screens.md "/ 내 회의", product.md "혼자 체험".
// - 서버가 체험을 켰으면(GET /api/demo) 주 행동은 "혼자 체험해 보기"(POST /api/demo → 받은 방문자 토큰을 이 브라우저에 저장 → 작업공간).
// - 이 브라우저에 보관 기한이 남은 체험 링크가 있으면 새로 만들지 않고 "하던 체험 이어서 하기"가 주 행동, "새로 시작"은 보조.
//   (생성 한도가 서버 전체 공용이라 불필요한 생성을 줄인다.) 그 체험을 이미 마쳤으면 "처음부터 다시 체험"이 주 행동, "마친 체험 다시 보기"가 보조.
//   서버가 그 링크를 더 열지 않으면(정리됨) 시작으로 돌아간다.
// - 실패(꺼짐 404, 한도 429, 네트워크)는 서버 문장 그대로 보이고 다시 시도할 수 있다.
import Link from "next/link";
import { ArrowRight, RotateCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { getView, isApiError } from "../api";
import { formatMonthDay, meetingPath } from "../format";
import { DEMO_TEXT } from "../labels";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import buttonStyles from "../kit/Button.module.css";
import type { DemoAvailability, SavedLink } from "../store";
import { demoProgress, homeDemoAction, resumableDemo } from "../demo/model";
import { useDemoStart } from "../demo/useDemoStart";
import styles from "./Home.module.css";

const primaryLink = [buttonStyles.button, buttonStyles.primary].join(" ");
const secondaryLink = [buttonStyles.button, buttonStyles.secondary].join(" ");

export interface DemoEntryState {
  action: ReturnType<typeof homeDemoAction>;
  resume: SavedLink | null;
  /** 이어서 할 링크를 서버에 확인하는 중(그 사이 주 행동 자리를 비워 두고 글자가 바뀌지 않게 한다) */
  checking: boolean;
}

/** 체험 주 행동과 이어서 할 링크. 이어서 할 링크는 서버가 아직 여는지, 이미 마쳤는지 한 번 확인한다(지워졌으면 시작으로). */
export function useDemoEntry(availability: DemoAvailability, links: readonly SavedLink[]): DemoEntryState {
  const [now] = useState(() => Date.now());
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const [checked, setChecked] = useState<{ token: string; finished: boolean } | null>(null);
  const resume = resumableDemo(links, now, gone);
  const token = resume?.token ?? null;
  useEffect(() => {
    if (!token) return;
    const ac = new AbortController();
    getView(token, ac.signal).then(
      (view) => { if (!ac.signal.aborted) setChecked({ token, finished: !!demoProgress(view)?.done }); },
      (e: unknown) => {
        if (ac.signal.aborted) return;
        if (isApiError(e) && (e.code === "unauthorized" || e.code === "forbidden" || e.code === "not_found")) {
          setGone((g) => new Set([...g, token]));
        } else {
          setChecked({ token, finished: false }); // 확인하지 못하면 이어서 하기로 둔다(열면 작업공간이 다시 확인한다)
        }
      },
    );
    return () => ac.abort();
  }, [token]);
  const known = !token || checked?.token === token;
  return {
    action: homeDemoAction(availability, !!resume, known && !!token && !!checked?.finished),
    resume,
    checking: !!token && !known,
  };
}

function StartError({ error, onRetry, pending, onDismiss }: { error: string; onRetry: () => void; pending: boolean; onDismiss?: () => void }) {
  return (
    <Alert tone="error" title={DEMO_TEXT.startFailed} onDismiss={onDismiss}
      action={<Button size="sm" icon={<RotateCw size={14} aria-hidden="true" />} onClick={onRetry} loading={pending}>{DEMO_TEXT.retry}</Button>}>
      {error}
    </Alert>
  );
}

/** 소개 면의 주 행동 줄: 체험 시작(또는 이어서 하기 + 새로 시작) → 보조 행동 → 한 줄 안내 → (실패하면) 서버 문장과 다시 시도. */
export function DemoActions({ state, secondary }: { state: DemoEntryState; secondary: ReactNode }) {
  const { start, pending, error } = useDemoStart();
  const { action, resume } = state;
  if (!action) return null;
  const until = resume?.demoExpiresAt ? formatMonthDay(resume.demoExpiresAt) : "";
  let row: ReactNode;
  let hint: string = DEMO_TEXT.startHint;
  if (action === "resume" && resume) {
    row = (
      <>
        <Link href={meetingPath(resume.token)} className={[primaryLink, styles.primaryAction].join(" ")}>{DEMO_TEXT.resume}<ArrowRight size={18} aria-hidden="true" /></Link>
        <Button onClick={start} loading={pending} loadingLabel={DEMO_TEXT.starting} icon={<RotateCw size={16} aria-hidden="true" />}>{DEMO_TEXT.restart}</Button>
      </>
    );
    if (until) hint = DEMO_TEXT.resumeHint(until);
  } else if (action === "finished" && resume) {
    row = (
      <>
        <Button variant="primary" className={styles.primaryAction} onClick={start} loading={pending} loadingLabel={DEMO_TEXT.starting}>
          {DEMO_TEXT.startAgain}<ArrowRight size={18} aria-hidden="true" />
        </Button>
        <Link href={meetingPath(resume.token, "decisions")} className={secondaryLink}>{DEMO_TEXT.reviewFinished}</Link>
      </>
    );
    hint = DEMO_TEXT.finishedHint;
  } else {
    row = (
      <Button variant="primary" className={styles.primaryAction} onClick={start} loading={pending} loadingLabel={DEMO_TEXT.starting}>
        {DEMO_TEXT.start}<ArrowRight size={18} aria-hidden="true" />
      </Button>
    );
  }
  return (
    <>
      <div className={styles.welcomeActions}>
        {row}
        {secondary}
      </div>
      <p className={styles.welcomeHint}>{hint}</p>
      {error ? <StartError error={error} onRetry={start} pending={pending} /> : null}
    </>
  );
}

/** 실제 회의가 저장된 사람의 머리 보조 행동: 하던 체험이 있으면 그 링크, 없거나 마쳤으면 체험 시작 버튼. 체험이 꺼졌으면 그리지 않는다. */
export function DemoHeaderAction({ state }: { state: DemoEntryState }) {
  const { start, pending, error, clearError } = useDemoStart();
  if (!state.action || state.checking) return null;
  return (
    <>
      {state.action === "resume" && state.resume
        ? <Link href={meetingPath(state.resume.token)} className={secondaryLink}>{DEMO_TEXT.resume}</Link>
        : <Button onClick={start} loading={pending} loadingLabel={DEMO_TEXT.starting}>{state.action === "finished" ? DEMO_TEXT.startAgain : DEMO_TEXT.start}</Button>}
      {error ? <div className={styles.headerError}><StartError error={error} onRetry={start} pending={pending} onDismiss={clearError} /></div> : null}
    </>
  );
}
