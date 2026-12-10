"use client";
// AI 명령을 보내기 전에 처리량 예상을 보여 주고 확인을 받는다. 명세: docs/spec/screens.md "AI 실행 전 확인"
// 예상은 서버(POST /api/estimate)가 실제 입력으로 계산한다. 한도에 막히면 창을 열지 않고 그 이유로 거부한다.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AI_COMMANDS, type Command } from "@/domain/commands";
import { PLANS, formatChars, formatKRW, type UsageEstimate } from "@/domain/plan";
import { ApiError, estimateCommand, isAbortError } from "../api";
import { Dialog } from "../kit/Dialog";
import type { TabProps } from "./types";
import styles from "./Workspace.module.css";

const isAiCommand = (c: Command) => (AI_COMMANDS as readonly string[]).includes(c.type);

/** 사용자가 취소하면 던진다. 화면에는 "요청이 취소되었습니다."로 보인다(api.ts errorMessage). */
const cancelled = () => new DOMException("AI 실행을 취소했습니다.", "AbortError");

export function EstimateBody({ estimate }: { estimate: UsageEstimate }) {
  const plan = PLANS[estimate.plan];
  const rows: [string, string][] = [
    ["이번 실행 처리량(예상)", formatChars(estimate.runChars)],
    ["이 회의 누적", `${formatChars(estimate.meetingChars)} / ${formatChars(estimate.perMeetingChars)}`],
    ["이번 달 남은 처리량(실행 뒤)", `${formatChars(estimate.monthRemainingAfter)} / ${formatChars(estimate.monthlyChars)}`],
  ];
  if (plan.overagePer10kCharsKRW !== null) rows.push(["이번 실행 초과 요금(예상)", formatKRW(estimate.overageKRW)]);
  return (
    <>
      <dl className={styles.estimate}>
        {rows.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      <p className={styles.estimateNote}>
        처리량은 AI에 보내는 입력 글자 수입니다. 응답 형식이 틀려 한 번 다시 부르면 더 쓸 수 있습니다.
        {plan.overagePer10kCharsKRW !== null ? ` 월 ${formatChars(plan.monthlyChars)}를 넘으면 1만 자당 ${formatKRW(plan.overagePer10kCharsKRW)}이 붙습니다(지금은 청구하지 않습니다).` : ""}
      </p>
    </>
  );
}

/**
 * send를 감싼다. AI 명령이면 예상 → 확인 → 보내기. 다른 명령은 그대로.
 * skip: 확인 창 없이 그대로 보낸다(체험 회의: AI를 부르지 않고 미리 준비한 결과를 재생하며 처리량을 계량하지 않는다).
 */
export function useAiEstimateGate(token: string, send: TabProps["send"], options: { skip?: boolean } = {}): { send: TabProps["send"]; dialog: ReactNode } {
  const skip = !!options.skip;
  const [state, setState] = useState<{ estimate: UsageEstimate } | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const estimateAbort = useRef<AbortController | null>(null);
  const reqSeq = useRef(0);

  const settleResolver = useCallback((ok: boolean) => {
    const prev = resolver.current;
    resolver.current = null;
    prev?.(ok);
  }, []);

  const close = useCallback((ok: boolean) => {
    settleResolver(ok);
    setState(null);
  }, [settleResolver]);

  useEffect(() => () => {
    estimateAbort.current?.abort();
    estimateAbort.current = null;
    const pending = resolver.current;
    resolver.current = null;
    pending?.(false);
  }, []);

  const gated = useCallback(async <R,>(command: Command): Promise<R> => {
    if (skip || !isAiCommand(command)) return send<R>(command);
    // 이미 확인 창이 열려 있거나 예상 조회 중이면 이전 대기를 먼저 취소해 버튼 loading이 영구 고착되지 않게 한다.
    estimateAbort.current?.abort();
    settleResolver(false);
    const ac = new AbortController();
    estimateAbort.current = ac;
    const seq = ++reqSeq.current;
    let estimate: UsageEstimate;
    try {
      estimate = await estimateCommand(token, command, ac.signal);
    } catch (e) {
      if (ac.signal.aborted || isAbortError(e)) throw cancelled();
      throw e;
    } finally {
      if (estimateAbort.current === ac) estimateAbort.current = null;
    }
    if (seq !== reqSeq.current || ac.signal.aborted) throw cancelled();
    // 한도에 막히면 확인 창 없이 실행할 때와 같은 문장으로 거부한다(탭이 Alert로 보인다).
    if (estimate.blocked) throw new ApiError(estimate.blocked.code, estimate.blocked.message, estimate.blocked.code === "invalid" ? 422 : 429);
    const ok = await new Promise<boolean>((resolve) => {
      settleResolver(false);
      resolver.current = resolve;
      setState({ estimate });
    });
    if (!ok) throw cancelled();
    return send<R>(command);
  }, [token, send, skip, settleResolver]) as TabProps["send"];

  const dialog = (
    <Dialog open={state !== null} title="AI 실행 전 확인" confirmLabel="실행" onConfirm={() => close(true)} onCancel={() => close(false)}>
      {state ? (
        <>
          <EstimateBody estimate={state.estimate} />
          <p className={styles.estimateNote}>자료의 텍스트가 설정된 AI 서비스로 전송되어 초안을 작성합니다.</p>
        </>
      ) : null}
    </Dialog>
  );
  return { send: gated, dialog };
}
