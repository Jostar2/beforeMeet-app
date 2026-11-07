"use client";
// 판례집 접근: 이 브라우저에 저장된 회의 링크 중 서버가 받아 주는 첫 토큰을 쓴다(docs/spec/screens.md "/casebook").
import { useSyncExternalStore } from "react";
import { ApiError, isApiError } from "../api";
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
 * 저장된 링크를 차례로 시험해 처음 통한 토큰으로 fn을 부른다.
 * 링크가 거부되면(401·403) 다음 링크로 넘어가고, 그 밖의 오류는 그대로 던진다.
 */
export async function withSavedToken<T>(links: readonly SavedLink[], fn: (token: string) => Promise<T>): Promise<T> {
  const tokens = links.map((l) => l.token);
  const ordered = lastGood && tokens.includes(lastGood) ? [lastGood, ...tokens.filter((t) => t !== lastGood)] : tokens;
  for (const token of ordered) {
    try {
      const out = await fn(token);
      lastGood = token;
      return out;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      if (!isTokenRejected(e)) throw e;
      if (lastGood === token) lastGood = null;
    }
  }
  throw new NoValidLinkError(ordered.length);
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
