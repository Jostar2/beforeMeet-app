// 브라우저 상태: 저장된 내 회의 링크, 회의 뷰 불러오기, 비공개 영역 가리기, 테스트 모드.
// 모두 SSR에서 안전하다(서버에서는 빈 값으로 그린다).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Command, CommandType } from "@/domain/commands";
import type { MeetingView, SettingsView } from "@/domain/view-types";
import { ApiError, getDemoStatus, getSettings, getView, isAbortError, isApiError, sendCommand } from "./api";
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
const memoryFallback = new WeakMap<object, { local: Map<string, string>; session: Map<string, string> }>();

function fallbackMap(kind: "local" | "session"): Map<string, string> | null {
  if (!hasWindow()) return null;
  let maps = memoryFallback.get(window);
  if (!maps) {
    maps = { local: new Map(), session: new Map() };
    memoryFallback.set(window, maps);
  }
  return maps[kind];
}

function readStorage(kind: "local" | "session", key: string): string | null {
  if (!hasWindow()) return null;
  const fallback = fallbackMap(kind);
  try {
    const val = (kind === "local" ? window.localStorage : window.sessionStorage).getItem(key);
    if (val !== null) return val;
  } catch {
    // 사생활 보호 모드 등에서 저장소 읽기가 막히면 메모리 폴백에서 읽는다.
  }
  return fallback?.get(key) ?? null;
}

function writeStorage(kind: "local" | "session", key: string, value: string | null): void {
  if (!hasWindow()) return;
  const fallback = fallbackMap(kind);
  try {
    const s = kind === "local" ? window.localStorage : window.sessionStorage;
    if (value === null) s.removeItem(key); else s.setItem(key, value);
    // 정상 저장됐으면 메모리 폴백의 옛 값은 비운다.
    fallback?.delete(key);
  } catch {
    // 사생활 보호 모드·용량 초과 시에도 1회성 발급 링크 등이 증발하지 않게 이 탭 메모리에 보관한다.
    if (!fallback) return;
    if (value === null) fallback.delete(key); else fallback.set(key, value);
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
let serverSettingsSeq = 0;

/** 이미 받은 서버 설정(예: 설정 저장·관리자 토큰 확인 직후)을 전역 캐시에 즉시 반영한다. */
export function setKnownServerSettings(s: SettingsView): void {
  serverSettingsSeq += 1;
  serverSettings = s;
  serverSettingsRequested = true;
  setKnownTestMode(s.testMode);
  serverSettingsSignal.emit();
}

/** 관리자 토큰 변경 등 설정이 달라졌을 때 GET /api/settings를 즉시 다시 불러와 전역에 알린다. */
export function reloadServerSettings(): Promise<SettingsView | null> {
  const seq = ++serverSettingsSeq;
  serverSettingsRequested = true;
  return getSettings().then(
    (s) => {
      if (seq === serverSettingsSeq) {
        serverSettings = s;
        setKnownTestMode(s.testMode);
        serverSettingsSignal.emit();
      }
      return serverSettings;
    },
    () => {
      if (seq === serverSettingsSeq) serverSettingsRequested = false;
      return null;
    },
  );
}

/** GET /api/settings를 이 탭에서 한 번만 부른다(설정·테스트 모드·관리자 여부가 같은 응답을 쓴다). */
function requestServerSettings(): void {
  if (serverSettingsRequested || serverSettings !== null) return;
  void reloadServerSettings();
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

// ── 탭 전환 초안 임시 보관 (sessionStorage) ────────────────
// 키: beforemeet.draft.<participantId>.<targetId>. 같은 탭 안에서 다른 작업공간 탭을 다녀와도 작성 중인 초안을 살린다.
// 제출·파기 성공 시 즉시 해당 키를 지운다.

export const DRAFT_PREFIX = "beforemeet.draft.";
export const draftKey = (participantId: string, targetId: string) => `${DRAFT_PREFIX}${participantId}.${targetId}`;

export function readDraft<T>(participantId: string, targetId: string, parse: (raw: unknown) => T | null): T | null {
  if (!participantId || !targetId) return null;
  const raw = readStorage("session", draftKey(participantId, targetId));
  if (!raw) return null;
  try { return parse(JSON.parse(raw)); } catch { return null; }
}

export function writeDraft(participantId: string, targetId: string, value: unknown | null): void {
  if (!participantId || !targetId) return;
  writeStorage("session", draftKey(participantId, targetId), value === null ? null : JSON.stringify(value));
}

/** 특정 대상(없으면 이 참석자의 모든 초안)의 sessionStorage 임시 초안을 즉시 지운다. */
export function clearParticipantDrafts(participantId: string, targetIds?: readonly string[]): void {
  if (!participantId || !hasWindow()) return;
  if (targetIds) {
    for (const id of targetIds) writeStorage("session", draftKey(participantId, id), null);
    return;
  }
  const prefix = `${DRAFT_PREFIX}${participantId}.`;
  const mem = fallbackMap("session");
  if (mem) {
    for (const k of [...mem.keys()]) {
      if (k.startsWith(prefix)) mem.delete(k);
    }
  }
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
    for (const k of keys) window.sessionStorage.removeItem(k);
  } catch {
    // 저장소 접근 제한 환경
  }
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
/** 폴링 연속 실패 시 최대 지수 백오프 간격(60초). */
export const MAX_POLL_BACKOFF_MS = 60_000;
/** 탭 복귀(visibilitychange) 직후 중복 즉시 폴링을 막는 최소 간격(3초). */
export const VISIBILITY_COOLDOWN_MS = 3_000;

/**
 * 홈 목록 등 요약 조회용 경량 GET /api/view?summary=1.
 * 서버가 브리프 열람 계측과 세션 쿠키 덮어쓰기를 생략하고 작업물 원문을 제외해 응답한다.
 */
export async function getViewSummary(token: string, signal?: AbortSignal): Promise<MeetingView> {
  let res: Response;
  try {
    res = await fetch("/api/view", {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${token}`, "x-bm-view-summary": "1" },
      cache: "no-store",
      credentials: "same-origin",
      signal,
    });
  } catch (e) {
    if (isAbortError(e)) throw e;
    throw new ApiError("network", "서버에 연결하지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.", 0);
  }
  const body: unknown = await res.json().catch(() => null);
  const obj = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (!res.ok || obj?.ok === false) {
    const err = obj && typeof obj.error === "object" && obj.error !== null ? (obj.error as Record<string, unknown>) : null;
    const statusMap: Record<number, ApiError["code"]> = { 401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "conflict", 422: "invalid", 429: "rate_limited", 502: "ai_failed" };
    const code = typeof err?.code === "string" ? (err.code as ApiError["code"]) : (statusMap[res.status] ?? "internal");
    const message = typeof err?.message === "string" && err.message ? err.message : `서버가 요청을 처리하지 못했습니다(HTTP ${res.status}). 잠시 뒤 다시 시도하세요.`;
    throw new ApiError(code, message, res.status);
  }
  if (!obj || typeof obj.view !== "object" || obj.view === null) {
    throw new ApiError("network", "서버 응답 형식이 맞지 않습니다.", res.status);
  }
  return obj.view as MeetingView;
}

/** AI 실행이 대기·실행 중인지. 이때 1.5초마다 뷰를 다시 불러온다. */
export const hasActiveRun = (view: Pick<MeetingView, "runs"> | null): boolean =>
  !!view && view.runs.some((r) => r.status === "queued" || r.status === "running");

/** 뷰를 다시 불러와도 소용없는 오류(링크 무효, 회의 없음). 이때 화면의 뷰를 비운다. */
export const isFatalViewError = (e: ApiError | null): boolean =>
  !!e && (e.code === "unauthorized" || e.code === "forbidden" || e.code === "not_found");

/**
 * 다음 자동 불러오기까지 기다릴 ms. null이면 걸지 않는다. 순수 함수.
 * 탭이 보이고, 보내는 명령이 없고, 링크가 유효할 때만: AI 실행 중이면 1.5초, 아니면 10초.
 * 연속 실패(pollFailures > 0) 시 min(60초, base * 2^n) 지수 백오프를 적용한다.
 */
export function nextPollDelay(s: {
  hasToken: boolean;
  visible: boolean;
  sending: boolean;
  view: Pick<MeetingView, "runs"> | null;
  error: ApiError | null;
  pollFailures?: number;
}): number | null {
  if (!s.hasToken || !s.visible || s.sending || isFatalViewError(s.error)) return null;
  if (!s.view && !s.error) return null; // 첫 불러오기 중
  const base = hasActiveRun(s.view) ? POLL_MS : IDLE_POLL_MS;
  const failures = s.pollFailures ?? 0;
  if (failures <= 0) return base;
  return Math.min(MAX_POLL_BACKOFF_MS, base * (2 ** Math.min(failures, 6)));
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
  pollFailures: number; // 뷰가 이미 있을 때 연속 백그라운드 폴링 실패 횟수(1회 일시 실패는 화면 흔들림 없이 넘긴다).
}

const emptySlot = (token: string | null): ViewSlot => ({ token, view: null, error: null, seq: 0, loadedAt: null, pollFailures: 0 });

export function useMeetingView(token: string | null, options: { summary?: boolean } = {}): MeetingViewState {
  const summary = Boolean(options.summary);
  const [slot, setSlot] = useState<ViewSlot>(() => emptySlot(token));
  const [sending, setSending] = useState<{ count: number; last: CommandType | null }>({ count: 0, last: null });
  const nextSeq = useRef(0);
  const sendingCount = useRef(0);
  const loadAbort = useRef<AbortController | null>(null);
  const loadedAtRef = useRef<number | null>(null);
  const visible = usePageVisible();

  // 토큰이 바뀌면 이전 회의의 뷰를 버린다(렌더 중 상태 조정).
  let current = slot;
  if (slot.token !== token) {
    current = emptySlot(token);
    setSlot(current);
  }

  const apply = useCallback((forToken: string, seq: number, view: MeetingView) => {
    const now = Date.now();
    setSlot((s) => {
      if (s.token !== forToken || seq < s.seq) return s;
      loadedAtRef.current = now;
      return { token: forToken, view, error: null, seq, loadedAt: now, pollFailures: 0 };
    });
  }, []);

  const fail = useCallback((forToken: string, seq: number, e: unknown, manual = false) => {
    const error = toApiError(e);
    setSlot((s) => {
      if (s.token !== forToken || seq < s.seq) return s;
      if (isFatalViewError(error)) return { ...s, error, view: null, seq, pollFailures: 0 };
      if (!s.view || manual) return { ...s, error, seq, pollFailures: s.pollFailures + 1 };
      const pollFailures = s.pollFailures + 1;
      return { ...s, error: pollFailures >= 2 ? error : s.error, seq, pollFailures };
    });
  }, []);

  const load = useCallback(async (signal?: AbortSignal, opts?: { manual?: boolean }) => {
    if (!token || signal?.aborted) return;
    const manual = !!opts?.manual;
    if (!manual && sendingCount.current > 0) return;
    loadAbort.current?.abort();
    const ac = new AbortController();
    loadAbort.current = ac;
    const onAbort = () => ac.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const seq = ++nextSeq.current;
    try {
      const view = summary ? await getViewSummary(token, ac.signal) : await getView(token, ac.signal);
      if (ac.signal.aborted || (!manual && sendingCount.current > 0)) return;
      apply(token, seq, view);
    } catch (e) {
      if (ac.signal.aborted || signal?.aborted || isAbortError(e)) return;
      if (!manual && sendingCount.current > 0) return;
      fail(token, seq, e, manual);
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (loadAbort.current === ac) loadAbort.current = null;
    }
  }, [token, summary, apply, fail]);

  // 처음 불러오기
  useEffect(() => {
    loadedAtRef.current = null;
    if (!token) return;
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [token, load]);

  // AI 실행 중이면 1.5초, 아니면 10초마다(연속 실패 시 지수 백오프 + ±20% 지터).
  // 응답(뷰나 오류, 또는 억제된 1회 백그라운드 실패)이 올 때마다 다음 타이머를 건다(요청이 겹치지 않음).
  // 명령을 보내는 동안은 멈춘다(명령 전 상태를 읽은 응답이 명령 응답을 덮지 않게). 탭이 숨겨지면 멈춘다.
  const delay = nextPollDelay({
    hasToken: !!token,
    visible,
    sending: sending.count > 0,
    view: current.view,
    error: current.error,
    pollFailures: current.pollFailures,
  });
  const shouldPoll = delay !== null && hasActiveRun(current.view);
  useEffect(() => {
    if (delay === null) return;
    const ac = new AbortController();
    const waitMs = current.pollFailures > 0
      ? Math.min(MAX_POLL_BACKOFF_MS, Math.round(delay * (0.8 + Math.random() * 0.4)))
      : delay;
    const timer = setTimeout(() => { void load(ac.signal); }, waitMs);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [delay, current.view, current.error, current.pollFailures, load]);

  // 숨겨졌던 탭이 다시 보이면(명령 전송 중이 아니고 3초 쿨다운이 지났을 때만) 바로 한 번 불러온다.
  const wasVisible = useRef(visible);
  useEffect(() => {
    const before = wasVisible.current;
    wasVisible.current = visible;
    if (!visible || before || !token || sendingCount.current > 0) return;
    const last = loadedAtRef.current;
    if (last !== null && Date.now() - last < VISIBILITY_COOLDOWN_MS) return;
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [visible, token, load]);

  // 네트워크가 오프라인에서 온라인으로 복귀하면 즉시 최신 뷰를 다시 불러온다.
  useEffect(() => {
    if (!token) return;
    const ac = new AbortController();
    const onOnline = () => {
      if (sendingCount.current === 0) void load(ac.signal);
    };
    window.addEventListener("online", onOnline);
    return () => {
      ac.abort();
      window.removeEventListener("online", onOnline);
    };
  }, [token, load]);

  // 뷰에서 알게 된 것을 전역 저장소에 반영
  const view = current.view;
  useEffect(() => {
    if (!view || !token) return;
    setKnownTestMode(view.testMode);
    refreshLinkMeta(token, { meetingId: view.meeting.id, title: view.meeting.title, roleLabel: view.me.roleLabel, ...(view.demo ? { demoExpiresAt: view.demo.expiresAt } : {}) });
  }, [view, token]);

  const send = useCallback(async <R,>(command: Command): Promise<R> => {
    if (!token) throw new ApiError("unauthorized", "회의 링크가 없습니다.", 0);
    // 진행 중인 백그라운드 폴링을 즉시 취소하고 호출 시작 시점에 시퀀스를 할당해
    // 동시 명령 응답이 역전 도착해도 구버전 응답이 최신 뷰를 덮어쓰지 못하게 한다.
    loadAbort.current?.abort();
    loadAbort.current = null;
    const mySeq = ++nextSeq.current;
    sendingCount.current += 1;
    setSending((s) => ({ count: s.count + 1, last: command.type }));
    let decremented = false;
    try {
      const res = await sendCommand<R>(token, command);
      apply(token, mySeq, res.view);
      return res.result;
    } catch (e) {
      const error = toApiError(e);
      if (error.code === "conflict") {
        sendingCount.current = Math.max(0, sendingCount.current - 1);
        decremented = true;
        await load(undefined, { manual: true });
      }
      throw error;
    } finally {
      if (!decremented) sendingCount.current = Math.max(0, sendingCount.current - 1);
      setSending((s) => ({ count: s.count - 1, last: s.count - 1 > 0 ? s.last : null }));
    }
  }, [token, apply, load]);

  const reload = useCallback(() => load(undefined, { manual: true }), [load]);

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
