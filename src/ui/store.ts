// 브라우저 상태: 저장된 내 회의 링크, 회의 뷰 불러오기, 비공개 영역 가리기, 테스트 모드.
// 모두 SSR에서 안전하다(서버에서는 빈 값으로 그린다).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Command, CommandType } from "@/domain/commands";
import type { MeetingView, SettingsView } from "@/domain/view-types";
import { ApiError, getDemoStatus, getSettings, getView, isApiError, sendCommand } from "./api";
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
  /** 혼자 체험 회의면 자동 정리 예정 시각(뷰 demo.expiresAt). 체험이 아니면 없다. */
  demoExpiresAt?: string;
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
    const link: SavedLink = { token: o.token, meetingId: o.meetingId, title: o.title, roleLabel: o.roleLabel, savedAt: o.savedAt };
    if (isStr(o.demoExpiresAt) && o.demoExpiresAt) link.demoExpiresAt = o.demoExpiresAt;
    return [link];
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

/**
 * 이미 저장된 링크의 제목·역할(과 체험 보관 기한)을 뷰에 맞춘다. 저장되지 않은 링크는 새로 저장하지 않는다.
 * demoExpiresAt을 넘기지 않으면 저장된 값을 그대로 둔다.
 */
export function refreshLinkMeta(token: string, meta: { meetingId: string; title: string; roleLabel: string; demoExpiresAt?: string }): void {
  const list = getSavedLinks();
  const found = list.find((l) => l.token === token);
  if (!found) return;
  const demoSame = meta.demoExpiresAt === undefined || found.demoExpiresAt === meta.demoExpiresAt;
  if (found.title === meta.title && found.roleLabel === meta.roleLabel && found.meetingId === meta.meetingId && demoSame) return;
  writeLinks(list.map((l) => (l.token === token ? { ...l, ...meta, ...(meta.demoExpiresAt === undefined ? { demoExpiresAt: l.demoExpiresAt } : {}) } : l)));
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

// ── 발급 직후 링크 (여는 사람) ──────────────────────────
// 서버는 링크를 뷰로 내려주지 않는다. 회의 생성·add-participant·rotate-link 응답의 토큰을 이 탭에만 둔다.
// 키: beforemeet.issued.<meetingId>, 값: {participantId: token}. 탭을 닫으면 사라지고, 잃어버린 링크는 재발급한다.

export const ISSUED_PREFIX = "beforemeet.issued.";
export const issuedKey = (meetingId: string) => `${ISSUED_PREFIX}${meetingId}`;
export type IssuedLinks = Readonly<Record<string, string>>;
const EMPTY_ISSUED: IssuedLinks = Object.freeze({});
const issuedSignal = createSignal();
const issuedCache = new Map<string, { raw: string | null; value: IssuedLinks }>();

/** 저장 문자열 → {participantId: token}. 문자열이 아닌 값·빈 값은 버린다. 순수 함수. */
export function parseIssued(raw: string | null): Record<string, string> {
  if (!raw) return {};
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return {}; }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) if (k && isStr(v) && v) out[k] = v;
  return out;
}

export function getIssuedLinks(meetingId: string): IssuedLinks {
  const raw = readStorage("session", issuedKey(meetingId));
  const hit = issuedCache.get(meetingId);
  if (hit && hit.raw === raw) return hit.value;
  const value = Object.freeze(parseIssued(raw));
  issuedCache.set(meetingId, { raw, value });
  return value;
}

/** 발급 응답의 토큰을 더한다(같은 참석자는 새 토큰으로 바꾼다). */
export function saveIssuedLinks(meetingId: string, tokens: Record<string, string>): void {
  const next = { ...getIssuedLinks(meetingId), ...parseIssued(JSON.stringify(tokens)) };
  writeStorage("session", issuedKey(meetingId), Object.keys(next).length ? JSON.stringify(next) : null);
  issuedSignal.emit();
}

export function removeIssuedLink(meetingId: string, participantId: string): void {
  const cur = getIssuedLinks(meetingId);
  if (!(participantId in cur)) return;
  const next = { ...cur };
  delete next[participantId];
  writeStorage("session", issuedKey(meetingId), Object.keys(next).length ? JSON.stringify(next) : null);
  issuedSignal.emit();
}

/** 이 탭에 저장된 발급 링크. 서버 렌더와 첫 hydration에서는 빈 값. */
export function useIssuedLinks(meetingId: string): IssuedLinks {
  return useSyncExternalStore(issuedSignal.subscribe, () => getIssuedLinks(meetingId), () => EMPTY_ISSUED);
}

/**
 * 저장한 발급 링크가 아직 쓰이는지. 타임라인에서 그 참석자의 마지막 링크 재발급을 내가 하지 않았으면
 * (본인이 rotate-own-link로 새로 받았으면) 내가 가진 토큰은 옛것이다. 순수 함수.
 */
export function issuedLinkStale(
  timeline: readonly { type: string; targetId: string; actorId: string | null }[],
  participantId: string,
  meId: string,
): boolean {
  // link-rotated: 여는 사람이 재발급(rotate-link), link-claimed: 본인이 새로 받음(rotate-own-link)
  const last = timeline.find((e) => e.targetId === participantId && (e.type === "participant.link-rotated" || e.type === "participant.link-claimed"));
  return !!last && last.actorId !== meId;
}

// ── 본인 링크 새로 받기 안내 ────────────────────────────
// 여는 사람이 아닌 참석자가 처음 열면 "이 링크는 여는 사람도 갖고 있습니다" 안내를 보인다. 닫으면 참석자별로 기억한다(localStorage).

export const OWN_LINK_DISMISS_PREFIX = "beforemeet.ownLinkNotice.";
const ownLinkSignal = createSignal();

export function isOwnLinkNoticeDismissed(participantId: string): boolean {
  return readStorage("local", `${OWN_LINK_DISMISS_PREFIX}${participantId}`) === "1";
}

export function dismissOwnLinkNotice(participantId: string): void {
  writeStorage("local", `${OWN_LINK_DISMISS_PREFIX}${participantId}`, "1");
  ownLinkSignal.emit();
}

/** 안내를 닫았는지. 서버 렌더와 첫 hydration에서는 true(안내를 그리지 않음). */
export function useOwnLinkNoticeDismissed(participantId: string): boolean {
  return useSyncExternalStore(ownLinkSignal.subscribe, () => isOwnLinkNoticeDismissed(participantId), () => true);
}

// 내 링크를 새로 받은 직후: 새 주소에서 "새 링크를 복사·북마크하세요"를 한 번 보인다(이 탭에만).
export const OWN_LINK_ROTATED_PREFIX = "beforemeet.ownLinkRotated.";

export function markOwnLinkRotated(participantId: string): void {
  writeStorage("session", `${OWN_LINK_ROTATED_PREFIX}${participantId}`, "1");
  ownLinkSignal.emit();
}

export function clearOwnLinkRotated(participantId: string): void {
  writeStorage("session", `${OWN_LINK_ROTATED_PREFIX}${participantId}`, null);
  ownLinkSignal.emit();
}

export function useOwnLinkJustRotated(participantId: string): boolean {
  return useSyncExternalStore(
    ownLinkSignal.subscribe,
    () => readStorage("session", `${OWN_LINK_ROTATED_PREFIX}${participantId}`) === "1",
    () => false,
  );
}

// ── 서버 설정(LAN 여부, 관리자 여부) ────────────────────

/** 이 컴퓨터에서만 열리는 주소인지(127.0.0.0/8, localhost, ::1). 순수 함수. */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h);
}

/** 링크를 보내기 전에 LAN 안내가 필요한지: 서버가 LAN 실행이 아니고, 지금 주소가 이 컴퓨터 전용일 때. */
export const needsLanNotice = (lan: boolean | null, hostname: string | null): boolean =>
  lan === false && hostname !== null && isLoopbackHost(hostname);

const noopSubscribe = () => () => {};

/** 브라우저 주소의 호스트 이름. 서버 렌더에서는 null. */
export function useHostname(): string | null {
  return useSyncExternalStore(noopSubscribe, () => window.location.hostname, () => null);
}

const serverSettingsSignal = createSignal();
let serverSettings: SettingsView | null = null;
let serverSettingsRequested = false;

/** GET /api/settings를 이 탭에서 한 번만 부른다(설정·테스트 모드·관리자 여부가 같은 응답을 쓴다). */
function requestServerSettings(): void {
  if (serverSettingsRequested || serverSettings !== null) return;
  serverSettingsRequested = true;
  getSettings().then(
    (s) => { serverSettings = s; setKnownTestMode(s.testMode); serverSettingsSignal.emit(); },
    () => { serverSettingsRequested = false; },
  );
}

function subscribeServerSettings(fn: Listener): () => void {
  const off = serverSettingsSignal.subscribe(fn);
  requestServerSettings();
  return off;
}

/** GET /api/settings 한 번 받은 값(이 탭에서 공유). 받기 전에는 null. */
export function useServerSettings(): SettingsView | null {
  return useSyncExternalStore(subscribeServerSettings, () => serverSettings, () => null);
}

// ── 혼자 체험을 켰는지 (GET /api/demo) ───────────────────
// "loading": 아직 모름, "on"/"off": 서버 답, "unknown": 묻지 못함(네트워크 오류). 모르면 홈은 체험 버튼을 그대로 두고
// 누를 때 서버의 답(꺼짐 404 등)을 그대로 보인다. 꺼졌다고 답했을 때만 버튼을 그리지 않는다.

export type DemoAvailability = "loading" | "on" | "off" | "unknown";
const demoSignal = createSignal();
let demoAvailability: DemoAvailability = "loading";
let demoRequested = false;

function subscribeDemoAvailability(fn: Listener): () => void {
  const off = demoSignal.subscribe(fn);
  if (!demoRequested) {
    demoRequested = true;
    getDemoStatus().then(
      (enabled) => { demoAvailability = enabled ? "on" : "off"; demoSignal.emit(); },
      () => { demoAvailability = "unknown"; demoRequested = false; demoSignal.emit(); },
    );
  }
  return off;
}

/** 이 서버에서 혼자 체험을 켰는지. 서버 렌더와 첫 hydration에서는 "loading". */
export function useDemoAvailability(): DemoAvailability {
  return useSyncExternalStore(subscribeDemoAvailability, () => demoAvailability, () => "loading");
}

// ── 닫은 AI 실패 한 줄 ──────────────────────────────────
// 단계의 최신 실행이 실패면 그 한 줄은 닫을 때까지 보인다(탭을 옮겨도). 닫은 실행 id만 이 브라우저에 둔다(최근 100개).

export const DISMISSED_RUNS_KEY = "beforemeet.dismissedRuns";
const dismissedSignal = createSignal();
let dismissedRaw: string | null = null;
let dismissedCache: readonly string[] = [];

function getDismissedRuns(): readonly string[] {
  const raw = readStorage("local", DISMISSED_RUNS_KEY);
  if (raw === dismissedRaw) return dismissedCache;
  dismissedRaw = raw;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    dismissedCache = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch { dismissedCache = []; }
  return dismissedCache;
}

export function dismissRun(runId: string): void {
  const next = [...getDismissedRuns().filter((id) => id !== runId), runId].slice(-100);
  writeStorage("local", DISMISSED_RUNS_KEY, JSON.stringify(next));
  dismissedSignal.emit();
}

/** 이 실행의 실패 한 줄을 닫았는지. 서버 렌더에서는 false. */
export function useRunDismissed(runId: string | null | undefined): boolean {
  const list = useSyncExternalStore(dismissedSignal.subscribe, getDismissedRuns, () => EMPTY_IDS);
  return !!runId && list.includes(runId);
}
const EMPTY_IDS: readonly string[] = [];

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

/** 뷰나 설정 응답으로 알게 된 테스트 모드 값을 전역에 알린다. */
export function setKnownTestMode(value: boolean): void {
  if (testModeKnown === value) return;
  testModeKnown = value;
  testModeSignal.emit();
}

function subscribeTestMode(fn: Listener): () => void {
  const off = testModeSignal.subscribe(fn);
  if (testModeKnown === null) requestServerSettings();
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
/** AI 실행이 없어도 탭이 보이는 동안 다른 사람의 변경을 받으려고 다시 불러오는 간격. */
export const IDLE_POLL_MS = 10_000;

/** AI 실행이 대기·실행 중인지. 이때 1.5초마다 뷰를 다시 불러온다. */
export const hasActiveRun = (view: Pick<MeetingView, "runs"> | null): boolean =>
  !!view && view.runs.some((r) => r.status === "queued" || r.status === "running");

/** 뷰를 다시 불러와도 소용없는 오류(링크 무효, 회의 없음). 이때 화면의 뷰를 비운다. */
export const isFatalViewError = (e: ApiError | null): boolean =>
  !!e && (e.code === "unauthorized" || e.code === "forbidden" || e.code === "not_found");

/**
 * 다음 자동 불러오기까지 기다릴 ms. null이면 걸지 않는다. 순수 함수.
 * 탭이 보이고, 보내는 명령이 없고, 링크가 유효할 때만: AI 실행 중이면 1.5초, 아니면 10초.
 */
export function nextPollDelay(s: { hasToken: boolean; visible: boolean; sending: boolean; view: Pick<MeetingView, "runs"> | null; error: ApiError | null }): number | null {
  if (!s.hasToken || !s.visible || s.sending || isFatalViewError(s.error)) return null;
  if (!s.view && !s.error) return null; // 첫 불러오기 중
  return hasActiveRun(s.view) ? POLL_MS : IDLE_POLL_MS;
}

function toApiError(e: unknown): ApiError {
  return isApiError(e) ? e : new ApiError("internal", "알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도하세요.", 0);
}

export interface MeetingViewState {
  view: MeetingView | null;
  /** 마지막 불러오기(GET /api/view) 오류. 명령 오류는 send가 던진다. */
  error: ApiError | null;
  /** 첫 불러오기 중(아직 뷰가 없음). */
  loading: boolean;
  /** 실행 중인 AI 작업 때문에 1.5초마다 다시 불러오는 중인지(탭이 숨겨지면 false). */
  polling: boolean;
  /** 마지막으로 뷰를 받은 시각(ms). 아직 없으면 null. AI 실행이 없어도 탭이 보이면 10초마다 갱신된다. */
  loadedAt: number | null;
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
  loadedAt: number | null;
}

const emptySlot = (token: string | null): ViewSlot => ({ token, view: null, error: null, seq: 0, loadedAt: null });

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
    setSlot((s) => (s.token !== forToken || seq < s.seq ? s : { token: forToken, view, error: null, seq, loadedAt: Date.now() }));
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

  // AI 실행 중이면 1.5초, 아니면 10초마다(다른 사람의 제출·답·게시를 기다리는 동안에도 화면이 따라오게).
  // 응답(뷰나 오류)이 올 때마다 다음 타이머를 건다(요청이 겹치지 않음).
  // 명령을 보내는 동안은 멈춘다(명령 전 상태를 읽은 응답이 명령 응답을 덮지 않게). 탭이 숨겨지면 멈춘다.
  const delay = nextPollDelay({ hasToken: !!token, visible, sending: sending.count > 0, view: current.view, error: current.error });
  const shouldPoll = delay === POLL_MS;
  useEffect(() => {
    if (delay === null) return;
    const ac = new AbortController();
    const timer = setTimeout(() => { void load(ac.signal); }, delay);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [delay, current.view, current.error, load]);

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
    refreshLinkMeta(token, { meetingId: view.meeting.id, title: view.meeting.title, roleLabel: view.me.roleLabel, ...(view.demo ? { demoExpiresAt: view.demo.expiresAt } : {}) });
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
    loadedAt: current.loadedAt,
    pendingCommand: sending.last,
    reload,
    send,
  };
}
