// src/ui/models.ts는 서버 src/ai/models.ts를 클라이언트용으로 옮긴 것이다. 두 판정이 어긋나지 않게 고정한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as server from "@/ai/models";
import * as client from "@/ui/models";

const NAMES = ["gpt-6-astra", "gpt-6-sol", "gpt-5.6-luna", "codex", "claude-opus-5-5", "claude-fable-5-1", "anthropic/claude-sonnet-4-6",
  "gemini-3.8-flash", "gemini", "llama-3", "", "GPT-6-ASTRA", "claude", "anthropic/x"];

test("계열 판정이 서버와 같다", () => {
  for (const name of NAMES) assert.equal(client.modelFamily(name), server.modelFamily(name), name);
});

test("계열별 엔드포인트·구조화·effort 확인 여부가 서버와 같다", () => {
  for (const family of ["openai", "anthropic", "gemini"] as const) {
    const s = server.FAMILY_INFO[family];
    const c = client.FAMILY_INFO[family];
    assert.deepEqual([c.endpoint, c.structured, c.effortParam, c.effortVerified], [s.endpoint, s.structured, s.effortParam, s.effortVerified], family);
  }
});
