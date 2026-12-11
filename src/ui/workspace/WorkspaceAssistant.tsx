"use client";
// 우측 패널 "AI 회의 도우미"(Wave E). 지금 탭·안건을 맥락으로 질문하면 AI가 짧은 조언과(필요하면) 1~2문장 초안을 준다.
// AI는 초안만 돕는다: 초안은 "아래 메모·의견칸에 채우기"로 바로 아래 작성칸에 넣을 뿐, 저장·제출·확정은 사람이 그 칸에서 직접 한다.
// 첫 화면 버튼 예산(ui:audit buttonsInFold ≤ 6)을 늘리지 않게 추천 질문·후속 질문·채우기·초기화·다시 시도는 모두 링크(<a>)이고,
// 전송 버튼은 입력칸에 글자가 있을 때만 그린다. 서버는 호출자 권한으로 걸러진 뷰만 참조한다(src/app/api/assistant).
import { Loader2, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from "react";
import type { AssistantReply, AssistantTab, AssistantTurn } from "@/domain/assistant";
import type { MeetingView } from "@/domain/view-types";
import { askAssistant, errorMessage } from "../api";
import styles from "./WorkspaceAssistant.module.css";

export const ASSISTANT_INPUT_ID = "ws-assistant-input";

/** 서버가 받는 대화 기록 최대 수(domain/assistant.ts history max 8)와 한 턴 최대 글자 수(1500). */
const HISTORY_MAX = 8;
const TURN_MAX = 1500;
/** 혼자 체험 응답이 즉시 돌아올 때도 로딩 연출이 자연스럽게 보이도록 두는 최소 대기 시간(ms). */
const DEMO_MIN_LOADING_MS = 500;

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const nowMs = () => Date.now();

/** 로딩 경과 시간(ms)에 따라 단계별 상태 문구를 돌려준다. 순수 함수. */
export function assistantLoadingStage(elapsedMs: number): string {
  if (elapsedMs < 1400) return "공개 맥락 확인 중…";
  if (elapsedMs < 2000) return "질문에 맞는 초안 정리 중…";
  return `질문에 맞는 초안 정리 중… · ${Math.floor(elapsedMs / 1000)}초`;
}

/** 답변 길이에 맞춰 350~620ms 안에 자연스럽게 끝나도록 스트리밍 재생 시간(ms)을 정한다. 순수 함수. */
export function assistantStreamDuration(charCount: number): number {
  if (charCount <= 0) return 0;
  return Math.min(620, Math.max(350, Math.round(280 + charCount * 2.2)));
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

type Turn =
  | { id: number; role: "user"; content: string }
  | { id: number; role: "assistant"; content: string; reply: AssistantReply };

/** 단계별 빠른 질문 칩(최대 3개): 의도 정리 · 충돌 기준 점검 · 사람 승인 전 체크. */
export const QUICK_PROMPTS: Record<AssistantTab, readonly string[]> = {
  overview: ["내 AI 작업 의도 다듬기", "숨은 제약·충돌 기준 점검", "이 안건 핵심 쟁점 정리"],
  stance: ["내 AI 작업 의도 다듬기", "숨은 제약·충돌 기준 점검", "이 안건 핵심 쟁점 정리"],
  cases: ["내 기준 답변 초안", "역할 간 충돌 기준 점검", "이 안건 핵심 쟁점 정리"],
  triage: ["갈린 지점 핵심 요약", "절충안·예외 조건 초안", "사람 승인 전 확인할 점"],
  align: ["갈린 지점 핵심 요약", "절충안·예외 조건 초안", "사람 승인 전 확인할 점"],
  brief: ["갈린 지점 핵심 요약", "절충안·예외 조건 초안", "사람 승인 전 확인할 점"],
  decisions: ["사람 승인 전 확인할 점", "절충안·반대 의견 초안", "갈린 지점 핵심 요약"],
};

/** 대화가 비었을 때의 단계별 한 줄 안내. 제출 전에는 어느 탭에서 열어도 내 의도 준비에 집중한다. */
export function assistantEmptyLead(tab: AssistantTab, submitted = true): string {
  if (!submitted || tab === "overview" || tab === "stance") return "AI 작업물에서 꺼낸 의도를 다듬고 제출 전 숨은 제약을 점검합니다.";
  if (tab === "cases") return "공개된 맥락만 근거로 충돌 기준을 짚고 답변 초안을 정리합니다.";
  if (tab === "decisions") return "사람이 최종 승인하기 전 빠진 제약과 반대 의견을 점검합니다.";
  return "갈린 기준을 짚고 사람 승인 전 확인할 조건을 점검합니다.";
}

/** 대화가 비었을 때의 상황별 추천 질문(최대 3개). 제출 전에는 의도 정리 질문을 우선한다. */
export function assistantSuggestions(tab: AssistantTab, submitted = true): readonly string[] {
  return QUICK_PROMPTS[submitted ? tab : "stance"];
}

/** 화면의 대화를 서버에 보낼 기록으로(최근 8개, 한 턴 1500자까지). 순수 함수. */
export function assistantHistory(turns: readonly { role: "user" | "assistant"; content: string }[]): AssistantTurn[] {
  return turns
    .map((t) => ({ role: t.role, content: t.content.trim().slice(0, TURN_MAX) }))
    .filter((t) => t.content.length > 0)
    .slice(-HISTORY_MAX);
}

const SOURCE_NOTE: Record<AssistantReply["source"], string | null> = {
  ai: null,
  demo: "체험 예시 응답",
  fixture: "테스트 모드 고정 응답",
};

export interface WorkspaceAssistantProps {
  className?: string;
  token: string;
  view: MeetingView;
  tab: AssistantTab;
  activeAgendaId: string | null;
  /** 초안을 바로 아래 작성칸에 채운다. 작성칸이 없으면(완료 회의) 비워 두고, 그때는 채우기 링크를 그리지 않는다. */
  onApplyDraft?: (text: string) => void;
}

export function WorkspaceAssistant({ className, token, view, tab, activeAgendaId, onApplyDraft }: WorkspaceAssistantProps) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [stream, setStream] = useState<{ turnId: number; chars: number } | null>(null);
  const [revealTurnId, setRevealTurnId] = useState<number | null>(null);
  const [error, setError] = useState<{ message: string; retry: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const pendingStartRef = useRef(0);
  const streamRafRef = useRef(0);
  const seqRef = useRef(0);
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const streaming = stream !== null;

  function stopStream() {
    if (streamRafRef.current) {
      cancelAnimationFrame(streamRafRef.current);
      streamRafRef.current = 0;
    }
    setStream(null);
  }

  function startStream(turnId: number, text: string) {
    stopStream();
    const glyphs = Array.from(text);
    if (glyphs.length === 0 || prefersReducedMotion()) {
      setRevealTurnId(turnId);
      return;
    }
    const duration = assistantStreamDuration(glyphs.length);
    let startAt = 0;
    let lastChars = 1;
    setStream({ turnId, chars: 1 });
    const tick = (now: number) => {
      if (!startAt) startAt = now;
      const progress = Math.min(1, (now - startAt) / duration);
      const nextChars = Math.max(1, Math.min(glyphs.length, Math.ceil(glyphs.length * progress)));
      if (progress >= 1 || nextChars >= glyphs.length) {
        streamRafRef.current = 0;
        setStream(null);
        setRevealTurnId(turnId);
        return;
      }
      if (nextChars !== lastChars) {
        lastChars = nextChars;
        setStream({ turnId, chars: nextChars });
      }
      streamRafRef.current = requestAnimationFrame(tick);
    };
    streamRafRef.current = requestAnimationFrame(tick);
  }

  // 화면을 떠나면 돌던 요청과 스트리밍 프레임을 끊는다.
  useEffect(() => () => {
    abortRef.current?.abort();
    if (streamRafRef.current) cancelAnimationFrame(streamRafRef.current);
  }, []);

  // 대기 중 경과 시간 갱신(단계 문구 전환 + 2초 이후 경과 초 표시).
  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - pendingStartRef.current));
    }, 200);
    return () => window.clearInterval(timer);
  }, [pending]);

  // 새 말이 붙거나 스트리밍이 자라면 읽을 위치로 스크롤한다(긴 완성 답은 맨 윗줄이 잘리지 않게 말풍선 시작점에 맞춘다).
  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    const last = el.lastElementChild as HTMLElement | null;
    if (last && !pending && !streaming && last.offsetHeight > el.clientHeight) {
      el.scrollTop = Math.max(0, last.offsetTop - 2);
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, [turns.length, pending, streaming, stream?.chars]);

  async function ask(raw: string, opts: { appendUser: boolean } = { appendUser: true }) {
    const message = raw.trim().slice(0, 1000);
    if (!message || pending) return;
    stopStream();
    const history = assistantHistory(turns);
    if (opts.appendUser) {
      seqRef.current += 1;
      const id = seqRef.current;
      setTurns((list) => [...list, { id, role: "user", content: message }]);
    }
    setDraft("");
    setError(null);
    const startedAt = nowMs();
    pendingStartRef.current = startedAt;
    setElapsedMs(0);
    setPending(true);
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const reply = await askAssistant(token, { message, tab, agendaId: activeAgendaId, history }, ac.signal);
      if (ac.signal.aborted) return;
      if (view.demo) {
        const remain = DEMO_MIN_LOADING_MS - (nowMs() - startedAt);
        if (remain > 0) await waitAbortable(remain, ac.signal);
        if (ac.signal.aborted) return;
      }
      seqRef.current += 1;
      const id = seqRef.current;
      setTurns((list) => [...list, { id, role: "assistant", content: reply.reply, reply }]);
      startStream(id, reply.reply);
    } catch (e) {
      if (ac.signal.aborted) return;
      setError({ message: errorMessage(e), retry: message });
    } finally {
      if (abortRef.current === ac) {
        abortRef.current = null;
        setPending(false);
      }
    }
  }

  function reset(e: MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    abortRef.current?.abort();
    abortRef.current = null;
    stopStream();
    setTurns([]);
    setRevealTurnId(null);
    setElapsedMs(0);
    setError(null);
    setPending(false);
    inputRef.current?.focus();
  }

  /** 링크 동작(추천·후속 질문): 기본 이동을 막고 바로 묻는다. */
  const askLink = (q: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    void ask(q);
  };

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void ask(draft);
  }

  // 한글 조합 중 Enter는 글자 확정이라 보내지 않는다.
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault();
  }

  const lastAi = [...turns].reverse().find((t): t is Extract<Turn, { role: "assistant" }> => t.role === "assistant") ?? null;
  const suggestions = turns.length === 0 && !pending ? assistantSuggestions(tab, view.me.submitted) : [];
  const followUps = !pending && !streaming && !error && lastAi && turns[turns.length - 1]?.id === lastAi.id ? lastAi.reply.followUps.slice(0, 2) : [];
  const hasText = draft.trim().length > 0;

  return (
    <section className={[styles.assistant, className].filter(Boolean).join(" ")} aria-labelledby="ws-assistant-title">
      <div className={styles.head}>
        <Sparkles size={14} aria-hidden="true" className={styles.headIcon} />
        <h3 id="ws-assistant-title" className={styles.title}>AI 회의 도우미</h3>
        <span className={styles.meta}>{view.demo ? "체험 예시" : "초안 보조"}</span>
        {turns.length > 0 ? (
          <a href={`#${ASSISTANT_INPUT_ID}`} className={styles.reset} onClick={reset}>초기화</a>
        ) : null}
      </div>

      {suggestions.length > 0 ? (
        <>
          <p className={styles.sourceNote}>{assistantEmptyLead(tab, view.me.submitted)}</p>
          <ul className={styles.suggestList} aria-label="추천 질문">
            {suggestions.map((q) => (
              <li key={q}><a href={`#${ASSISTANT_INPUT_ID}`} className={styles.suggest} onClick={askLink(q)}>{q}</a></li>
            ))}
          </ul>
        </>
      ) : null}

      {turns.length > 0 || pending ? (
        <div ref={threadRef} className={styles.thread} aria-live="polite" aria-busy={pending || streaming ? "true" : undefined}>
          {turns.map((t) => {
            if (t.role === "user") {
              return <p key={t.id} className={styles.msgUser}><span className="sr-only">나: </span>{t.content}</p>;
            }
            const isStreamingTurn = stream?.turnId === t.id;
            const shownText = isStreamingTurn ? Array.from(t.content).slice(0, stream.chars).join("") : t.content;
            const animateReveal = !isStreamingTurn && t.id === revealTurnId;
            return (
              <div key={t.id} className={styles.msgAi}>
                <p className={styles.msgText}>
                  <span className="sr-only">AI 도우미: </span>
                  {shownText}
                  {isStreamingTurn ? <span className={styles.cursor} aria-hidden="true" /> : null}
                </p>
                {!isStreamingTurn && t.reply.draftSuggestion ? (
                  <div className={[styles.draft, animateReveal ? styles.reveal : ""].filter(Boolean).join(" ")}>
                    <p className={styles.draftLabel}>초안 제안</p>
                    <p className={styles.draftText}>{t.reply.draftSuggestion}</p>
                    {onApplyDraft ? (
                      <a
                        href="#ws-compose"
                        className={styles.apply}
                        onClick={(e) => { e.preventDefault(); onApplyDraft(t.reply.draftSuggestion ?? ""); }}
                      >
                        아래 메모·의견칸에 채우기 ↓
                      </a>
                    ) : null}
                  </div>
                ) : null}
                {!isStreamingTurn && SOURCE_NOTE[t.reply.source] ? <p className={styles.sourceNote}>{SOURCE_NOTE[t.reply.source]}</p> : null}
              </div>
            );
          })}
          {pending ? (
            <div className={styles.loadingCard} role="status">
              <div className={styles.loadingTop}>
                <Loader2 size={13} aria-hidden="true" className={styles.spinner} />
                <span className={styles.loadingStage}>{assistantLoadingStage(elapsedMs)}</span>
                <span className={styles.typingDots} aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
              </div>
              <div className={styles.loadingBar} aria-hidden="true">
                <span className={styles.loadingBarSweep} />
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {followUps.length > 0 ? (
        <ul className={[styles.suggestList, lastAi && lastAi.id === revealTurnId ? styles.reveal : ""].filter(Boolean).join(" ")} aria-label="이어서 물어보기">
          {followUps.map((q) => (
            <li key={q}><a href={`#${ASSISTANT_INPUT_ID}`} className={styles.suggest} onClick={askLink(q)}>{q}</a></li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <p className={styles.error} role="alert">
          {error.message}{" "}
          <a href={`#${ASSISTANT_INPUT_ID}`} className={styles.retry} onClick={(e) => { e.preventDefault(); void ask(error.retry, { appendUser: false }); }}>다시 시도</a>
        </p>
      ) : null}

      <form className={styles.chatForm} onSubmit={onSubmit}>
        <label htmlFor={ASSISTANT_INPUT_ID} className="sr-only">AI 회의 도우미에게 질문</label>
        <input
          ref={inputRef}
          id={ASSISTANT_INPUT_ID}
          type="text"
          className={styles.input}
          value={draft}
          maxLength={1000}
          placeholder="의도 정리·충돌 기준·승인 전 체크를 물어보세요…"
          autoComplete="off"
          enterKeyHint="send"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className={styles.formFoot}>
          <p className={styles.footNote}>공개된 맥락만 참조 · AI는 초안만, 확정은 사람이 합니다.</p>
          {hasText ? (
            <button type="submit" className={styles.send} disabled={pending}>{pending ? "전송 중" : "전송"}</button>
          ) : (
            <span className={styles.enterHint}>Enter로 질문</span>
          )}
        </div>
      </form>
    </section>
  );
}
