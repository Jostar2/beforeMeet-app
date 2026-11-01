// 브라우저 상태: 저장된 내 회의 링크, 회의 뷰 불러오기, 비공개 영역 가리기, 테스트 모드.
// 모두 SSR에서 안전하다(서버에서는 빈 값으로 그린다).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Command, CommandType } from "@/domain/commands";
import type { MeetingView } from "@/domain/view-types";
import { ApiError, getSettings, getView, isApiError, sendCommand } from "./api";
import { participantIdFromToken } from "./format";

// ── 작은 외부 저장소 도구 ────────────────────────────────

type Listener = () => void;

function createSignal() {
  const listeners = new Set<Listener>();
  return {
    subscribe(fn: Listener) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    emit() { for (const fn of listeners) fn(); },
    get size() { return listeners.size; },
  };
}

const hasWindow = () => typeof window !== "undefined";

function readStorage(kind: "local" | "session", key: string): string | null {
  if (!hasWindow()) return null;
  try { return (kind === "local" ? window.localStorage : window.sessionStorage).getItem(key); } catch { return null; }
}

function writeStorage(kind: "local" | "session", key: string, value: string | null): void {
  if (!hasWindow()) return;
  try {
    const s = kind === "local" ? window.localStorage : window.sessionStorage;
    if (value === null) s.removeItem(key); else s.setItem(key, value);
  } catch {
    // 사생활 보호 모드 등에서 저장이 막히면 이번 화면에서만 유지된다.
  }
}

// ── 저장된 내 회의 링크 ──────────────────────────────────

export const LINKS_KEY = "beforemeet.links";

export interface SavedLink {
  token: string;
  meetingId: string;
  title: string;
  roleLabel: string;
  savedAt: string;
}

const EMPTY_LINKS: readonly SavedLink[] = Object.freeze([]);
const linksSignal = createSignal();
let linksCache: { raw: string | null; value: readonly SavedLink[] } = { raw: null, value: EMPTY_LINKS };

const isStr = (v: unknown): v is string => typeof v === "string";

/** 저장 문자열 → 목록. 형식이 틀린 항목은 버린다. 순수 함수. */
export function parseLinks(raw: string | null): SavedLink[] {
  if (!raw) return [];
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(data)) return [];
  return data.flatMap((v): SavedLink[] => {
    if (typeof v !== "object" || v === null) return [];
    const o = v as Record<string, unknown>;
    if (!isStr(o.token) || !o.token || !isStr(o.meetingId) || !isStr(o.title) || !isStr(o.roleLabel) || !isStr(o.savedAt)) return [];
    return [{ token: o.token, meetingId: o.meetingId, title: o.title, roleLabel: o.roleLabel, savedAt: o.savedAt }];
  });
}

/**
 * 링크를 맨 앞에 넣는다. 같은 참석자(토큰 앞부분이 같음)의 옛 링크는 지운다(재발급된 링크로 바꿈). 순수 함수.
 */
export function upsertLink(list: readonly SavedLink[], link: SavedLink): SavedLink[] {
  const pid = participantIdFromToken(link.token);
  return [link, ...list.filter((l) => l.token !== link.token && participantIdFromToken(l.token) !== pid)];
}

export function getSavedLinks(): readonly SavedLink[] {
  const raw = readStorage("local", LINKS_KEY);
  if (raw !== linksCache.raw) linksCache = { raw, value: Object.freeze(parseLinks(raw)) };
  return linksCache.value;
}

function writeLinks(list: readonly SavedLink[]): void {
  writeStorage("local", LINKS_KEY, list.length ? JSON.stringify(list) : null);
  linksSignal.emit();
}

export function saveLink(link: Omit<SavedLink, "savedAt"> & { savedAt?: string }): void {
  writeLinks(upsertLink(getSavedLinks(), { ...link, savedAt: link.savedAt ?? new Date().toISOString() }));
}

export function removeLink(token: string): void {
  const list = getSavedLinks();
  if (list.some((l) => l.token === token)) writeLinks(list.filter((l) => l.token !== token));
}

/** 이미 저장된 링크의 제목·역할을 뷰에 맞춘다. 저장되지 않은 링크는 새로 저장하지 않는다. */
export function refreshLinkMeta(token: string, meta: { meetingId: string; title: string; roleLabel: string }): void {
  const list = getSavedLinks();
  const found = list.find((l) => l.token === token);
  if (!found || (found.title === meta.title && found.roleLabel === meta.roleLabel && found.meetingId === meta.meetingId)) return;
  writeLinks(list.map((l) => (l.token === token ? { ...l, ...meta } : l)));
}

function subscribeLinks(fn: Listener): () => void {
  const off = linksSignal.subscribe(fn);
  const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === LINKS_KEY) fn(); };
  window.addEventListener("storage", onStorage);
  return () => { off(); window.removeEventListener("storage", onStorage); };
}

/** 이 브라우저에 저장된 링크 목록(최근 저장 순). 서버 렌더와 첫 hydration에서는 빈 목록. */
export function useSavedLinks(): readonly SavedLink[] {
  return useSyncExternalStore(subscribeLinks, getSavedLinks, () => EMPTY_LINKS);
}

// ── 비공개 영역 가리기 (화면 공유용) ─────────────────────

// 같은 탭에서 새로 고쳐도 유지되도록 sessionStorage에 둔다. 탭을 닫으면 풀린다.
export const HIDE_PRIVATE_KEY = "beforemeet.hidePrivate";
const hideSignal = createSignal();

const getHidePrivate = () => readStorage("session", HIDE_PRIVATE_KEY) === "1";

export function setHidePrivate(hidden: boolean): void {
  writeStorage("session", HIDE_PRIVATE_KEY, hidden ? "1" : null);
  hideSignal.emit();
}

/** [가렸는지, 바꾸기]. 모든 PrivateZone이 같은 값을 쓴다. */
export function useHidePrivate(): [boolean, (hidden: boolean) => void] {
  const hidden = useSyncExternalStore(hideSignal.subscribe, getHidePrivate, () => false);
  return [hidden, setHidePrivate];
}

// ── 테스트 모드 (고정 AI 응답) ───────────────────────────

const testModeSignal = createSignal();
let testModeKnown: boolean | null = null;
let testModeRequested = false;

/** 뷰나 설정 응답으로 알게 된 테스트 모드 값을 전역에 알린다. */
export function setKnownTestMode(value: boolean): void {
  if (testModeKnown === value) return;
  testModeKnown = value;
  testModeSignal.emit();
}

function subscribeTestMode(fn: Listener): () => void {
  const off = testModeSignal.subscribe(fn);
  if (!testModeRequested && testModeKnown === null) {
    testModeRequested = true;
    getSettings().then((s) => setKnownTestMode(s.testMode), () => { testModeRequested = false; });
  }
  return off;
}

/** 테스트 모드인지. 모르는 동안은 false(뷰나 /api/settings 응답이 오면 바뀐다). */
export function useTestMode(): boolean {
  return useSyncExternalStore(subscribeTestMode, () => testModeKnown === true, () => false);
}

// ── 탭 보임 여부 ────────────────────────────────────────

function subscribeVisibility(fn: Listener): () => void {
  document.addEventListener("visibilitychange", fn);
  return () => document.removeEventListener("visibilitychange", fn);
}

export function usePageVisible(): boolean {
  return useSyncExternalStore(subscribeVisibility, () => document.visibilityState !== "hidden", () => true);
}

// ── 회의 뷰 ─────────────────────────────────────────────

export const POLL_MS = 1500;

/** AI 실행이 대기·실행 중인지. 이때 1.5초마다 뷰를 다시 불러온다. */
export const hasActiveRun = (view: Pick<MeetingView, "runs"> | null): boolean =>
  !!view && view.runs.some((r) => r.status === "queued" || r.status === "running");

/** 뷰를 다시 불러와도 소용없는 오류(링크 무효, 회의 없음). 이때 화면의 뷰를 비운다. */
export const isFatalViewError = (e: ApiError | null): boolean =>
  !!e && (e.code === "unauthorized" || e.code === "forbidden" || e.code === "not_found");

function toApiError(e: unknown): ApiError {
  return isApiError(e) ? e : new ApiError("internal", "알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도하세요.", 0);
}

export interface MeetingViewState {
  view: MeetingView | null;
  /** 마지막 불러오기(GET /api/view) 오류. 명령 오류는 send가 던진다. */
  error: ApiError | null;
  /** 첫 불러오기 중(아직 뷰가 없음). */
  loading: boolean;
  /** 실행 중인 AI 작업 때문에 주기적으로 다시 불러오는 중인지(탭이 숨겨지면 false). */
  polling: boolean;
  /** 보내는 중인 명령 종류(여러 개면 마지막 것). */
  pendingCommand: CommandType | null;
  reload: () => Promise<void>;
  /**
   * 명령을 보내고 응답 뷰로 바꾼다. result를 돌려준다. 실패하면 ApiError를 던진다(화면이 그 자리에 문장을 보인다).
   * conflict면 최신 뷰를 다시 불러온 뒤 던진다.
   */
  send: <R = unknown>(command: Command) => Promise<R>;
}

interface ViewSlot {
  token: string | null;
  view: MeetingView | null;
  error: ApiError | null;
  seq: number; // 마지막으로 반영한 요청 번호. 늦게 온 옛 응답이 새 뷰를 덮지 않게 한다.
}

const emptySlot = (token: string | null): ViewSlot => ({ token, view: null, error: null, seq: 0 });

export function useMeetingView(token: string | null): MeetingViewState {
  const [slot, setSlot] = useState<ViewSlot>(() => emptySlot(token));
  const [sending, setSending] = useState<{ count: number; last: CommandType | null }>({ count: 0, last: null });
  const nextSeq = useRef(0);
  const visible = usePageVisible();

  // 토큰이 바뀌면 이전 회의의 뷰를 버린다(렌더 중 상태 조정).
  let current = slot;
  if (slot.token !== token) {
    current = emptySlot(token);
    setSlot(current);
  }

  const apply = useCallback((forToken: string, seq: number, view: MeetingView) => {
    setSlot((s) => (s.token !== forToken || seq < s.seq ? s : { token: forToken, view, error: null, seq }));
  }, []);

  const fail = useCallback((forToken: string, seq: number, e: unknown) => {
    const error = toApiError(e);
    setSlot((s) => {
      if (s.token !== forToken || seq < s.seq) return s;
      return { ...s, error, view: isFatalViewError(error) ? null : s.view, seq };
    });
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    const seq = ++nextSeq.current;
    try {
      const view = await getView(token, signal);
      if (!signal?.aborted) apply(token, seq, view);
    } catch (e) {
      if (signal?.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
      fail(token, seq, e);
    }
  }, [token, apply, fail]);

  // 처음 불러오기
  useEffect(() => {
    if (!token) return;
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [token, load]);

  // AI 실행 중이면 1.5초마다. 응답(뷰나 오류)이 올 때마다 다음 타이머를 건다(요청이 겹치지 않음).
  // 명령을 보내는 동안은 멈춘다(명령 전 상태를 읽은 응답이 명령 응답을 덮지 않게).
  const shouldPoll = !!token && visible && sending.count === 0 && hasActiveRun(current.view) && !isFatalViewError(current.error);
  useEffect(() => {
    if (!shouldPoll) return;
    const ac = new AbortController();
    const timer = setTimeout(() => { void load(ac.signal); }, POLL_MS);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [shouldPoll, current.view, current.error, load]);

  // 숨겨졌던 탭이 다시 보이면 바로 한 번 불러온다.
  const wasVisible = useRef(visible);
  useEffect(() => {
    const before = wasVisible.current;
    wasVisible.current = visible;
    if (visible && !before && token) void load();
  }, [visible, token, load]);

  // 뷰에서 알게 된 것을 전역 저장소에 반영
  const view = current.view;
  useEffect(() => {
    if (!view || !token) return;
    setKnownTestMode(view.testMode);
    refreshLinkMeta(token, { meetingId: view.meeting.id, title: view.meeting.title, roleLabel: view.me.roleLabel });
  }, [view, token]);

  const send = useCallback(async <R,>(command: Command): Promise<R> => {
    if (!token) throw new ApiError("unauthorized", "회의 링크가 없습니다.", 0);
    const seq = ++nextSeq.current;
    setSending((s) => ({ count: s.count + 1, last: command.type }));
    try {
      const res = await sendCommand<R>(token, command);
      apply(token, seq, res.view);
      return res.result;
    } catch (e) {
      const error = toApiError(e);
      if (error.code === "conflict") await load();
      throw error;
    } finally {
      setSending((s) => ({ count: s.count - 1, last: s.count - 1 > 0 ? s.last : null }));
    }
  }, [token, apply, load]);

  const reload = useCallback(() => load(), [load]);

  return {
    view: current.view,
    error: current.error,
    loading: !!token && !current.view && !current.error,
    polling: shouldPoll,
    pendingCommand: sending.last,
    reload,
    send,
  };
}
