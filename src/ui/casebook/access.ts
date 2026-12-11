"use client";
// 결정 노트 접근: 이 브라우저에 저장된 회의 링크 중 서버가 받아 주는 첫 토큰을 쓰고, 저장 링크가 없어도 관리자는 관리자 범위로 조회한다.
import { useSyncExternalStore } from "react";
import type { PrecedentDetail, PrecedentListItem } from "@/domain/view-types";
import { ADMIN_TOKEN_HEADER, ApiError, casebookQuery, filterByRole, getAdminToken, isApiError, type CasebookFilters } from "../api";
import type { SavedLink } from "../store";

/** 이 토큰으로는 안 되니 다음 링크로 넘어가야 하는 오류(링크 무효·재발급됨·회의 삭제). */
const isTokenRejected = (e: unknown) => isApiError(e) && (e.code === "unauthorized" || e.code === "forbidden");

/** 마지막으로 통한 토큰. 필터를 바꿀 때마다 무효 링크를 다시 시험하지 않게 한다(이 탭에서만). */
let lastGood: string | null = null;

export class NoValidLinkError extends Error {
  constructor(public readonly tried: number) {
    super("저장된 회의 링크가 모두 무효입니다. 받은 개인 링크로 회의를 한 번 다시 여세요.");
    this.name = "NoValidLinkError";
  }
}

/**
 * 다음에 판례집을 열 때 이 토큰을 먼저 쓴다(이 탭에서만). 체험을 마친 카드가 그 회의의 판례를 그 회의 토큰으로 열 때 쓴다.
 * 판례는 토큰마다 보이는 범위가 달라서(체험 회의의 판례는 그 체험 토큰으로만 보인다) 다른 링크가 먼저 통하면 찾지 못한다.
 */
export function preferToken(token: string): void {
  lastGood = token;
}

export interface SavedTokenOptions {
  /**
   * 404(not_found)도 다음 링크로 넘어갈지. 판례 상세처럼 토큰마다 보이는 범위가 다른 대상에 쓴다.
   * 모든 링크가 404면 마지막 404를 그대로 던진다(화면은 "찾지 못했습니다").
   */
  nextOnNotFound?: boolean;
}

/**
 * 저장된 링크를 차례로 시험해 처음 통한 토큰으로 fn을 부르고, 결과와 그 토큰을 돌려준다.
 * 링크가 거부되면(401·403) 다음 링크로 넘어가고, 그 밖의 오류는 그대로 던진다.
 */
export async function firstAcceptedToken<T>(links: readonly SavedLink[], fn: (token: string) => Promise<T>, options: SavedTokenOptions = {}): Promise<{ value: T; token: string }> {
  const tokens = links.map((l) => l.token);
  const ordered = lastGood && tokens.includes(lastGood) ? [lastGood, ...tokens.filter((t) => t !== lastGood)] : tokens;
  let notFound: unknown = null;
  for (const token of ordered) {
    try {
      const value = await fn(token);
      lastGood = token;
      return { value, token };
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      if (options.nextOnNotFound && isApiError(e) && e.code === "not_found") { notFound = e; continue; }
      if (!isTokenRejected(e)) throw e;
      if (lastGood === token) lastGood = null;
    }
  }
  if (notFound) throw notFound;
  throw new NoValidLinkError(ordered.length);
}

/** firstAcceptedToken의 결과만. */
export async function withSavedToken<T>(links: readonly SavedLink[], fn: (token: string) => Promise<T>, options: SavedTokenOptions = {}): Promise<T> {
  return (await firstAcceptedToken(links, fn, options)).value;
}

export const accessErrorMessage = (e: unknown): string =>
  e instanceof NoValidLinkError ? e.message : e instanceof ApiError ? e.message : "알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도하세요.";

const noopSubscribe = () => () => {};

/** 첫 hydration이 끝났는지. 그 전에는 저장된 링크가 빈 목록으로 보이므로 "링크 없음"을 그리지 않는다. */
export function useHydrated(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

/** 브라우저에서 파일 내려받기. 내용은 Blob으로만 다룬다(HTML로 해석하지 않음). */
export function downloadText(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function adminCasebookRequest(path: string, accept: "json" | "text", signal?: AbortSignal): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: accept === "text" ? "text/markdown, text/plain" : "application/json",
    "x-bm-admin-scope": "1",
  };
  const adminToken = getAdminToken();
  if (adminToken) headers[ADMIN_TOKEN_HEADER] = adminToken;

  let res: Response;
  try {
    res = await fetch(path, { method: "GET", headers, cache: "no-store", credentials: "same-origin", signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError("network", "서버에 연결하지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.", 0);
  }
  const isJson = (res.headers.get("content-type") ?? "").includes("application/json");
  if (!res.ok) {
    const body = isJson ? ((await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null) : null;
    throw new ApiError(
      (body?.error?.code as ApiError["code"]) ?? "internal",
      body?.error?.message ?? `요청에 실패했습니다(HTTP ${res.status}).`,
      res.status,
    );
  }
  if (accept === "text") return res.text();
  return res.json();
}

export async function getCasebookAsAdmin(filters: CasebookFilters = {}, signal?: AbortSignal): Promise<PrecedentListItem[]> {
  const body = (await adminCasebookRequest(`/api/casebook${casebookQuery(filters)}`, "json", signal)) as { items?: PrecedentListItem[] };
  return filterByRole(Array.isArray(body?.items) ? body.items : [], filters.role);
}

export async function getPrecedentAsAdmin(code: string, signal?: AbortSignal): Promise<PrecedentDetail> {
  const body = (await adminCasebookRequest(`/api/casebook/${encodeURIComponent(code)}`, "json", signal)) as { detail: PrecedentDetail };
  return body.detail;
}

export async function getPrecedentMarkdownAsAdmin(code: string, signal?: AbortSignal): Promise<string> {
  return (await adminCasebookRequest(`/api/casebook/${encodeURIComponent(code)}?format=md`, "text", signal)) as string;
}
