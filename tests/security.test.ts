import { test } from "node:test";
import assert from "node:assert/strict";
import { zipSync } from "fflate";
import { NextRequest } from "next/server";
import { PLANS } from "@/domain/plan";
import { scanSensitiveContent } from "@/domain/sensitive";
import { bearerToken, sessionCookieHeader } from "@/server/auth";
import { adminAccess, assertAllowedHost, assertMutationCsrf } from "@/server/http";
import { DomainError } from "@/domain/errors";
import { extractZipBytes } from "@/ui/workspace/stance/zip";
import { proxy } from "@/proxy";

test("ZIP bomb 차단: 누적 해제 용량 상한을 초과하는 고압축 ZIP을 즉시 거부한다", () => {
  const team = { formats: [...PLANS.team.formats], label: "팀", fileMaxBytes: 20 * 1024 * 1024 };
  // 15MB 0바이트 배열 3개 = 해제 시 45MB (> team 상한 40MB), 압축 후 크기는 수십 KB에 불과한 전형적 ZIP bomb
  const chunk = new Uint8Array(15 * 1024 * 1024);
  const zipped = zipSync({
    "part1.txt": [chunk, { level: 9 }],
    "part2.txt": [chunk, { level: 9 }],
    "part3.txt": [chunk, { level: 9 }],
  });
  assert.ok(zipped.byteLength < 200 * 1024, "압축된 크기는 작다");

  const excluded: { path: string; reason: string }[] = [];
  assert.throws(
    () => extractZipBytes(zipped, team, excluded),
    /누적 해제 용량이 상한\(40MB\)을 넘어 차단/,
  );

  // 정상 크기 ZIP은 문제없이 풀린다
  const normal = zipSync({
    "docs/readme.md": new TextEncoder().encode("# 정상 문서\n안전합니다."),
    ".env": new TextEncoder().encode("SECRET=1"),
  });
  const okExcluded: { path: string; reason: string }[] = [];
  const entries = extractZipBytes(normal, team, okExcluded);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].path, "docs/readme.md");
  assert.equal(okExcluded.length, 1, ".env는 경로 규칙 단계에서 풀지 않고 제외");
});

test("본문 민감정보 스캐너: 주민등록번호·API 키·개인키 블록은 차단하고 일반 날짜·전화번호·UUID는 통과시킨다", () => {
  assert.match(scanSensitiveContent("신청인: 881225-1234567") ?? "", /주민등록번호/);
  assert.match(scanSensitiveContent(`ANTHROPIC_KEY=sk-ant-${"x".repeat(22)}`) ?? "", /sk-ant-/);
  assert.match(scanSensitiveContent(`OPENAI_KEY=sk-proj-${"y".repeat(26)}`) ?? "", /sk-/);
  assert.match(scanSensitiveContent("-----BEGIN OPENSSH PRIVATE KEY-----\nabc") ?? "", /PRIVATE KEY/);

  assert.equal(scanSensitiveContent("회의 일시: 2026-11-18, 연락처: 010-1234-5678, ID: 697d4a01-95f6-450e-b4e8-afa4469c7dcb"), null);
});

test("세션 쿠키(/p/[token]): HttpOnly·SameSite=Lax 쿠키를 설정하고 Authorization 헤더가 항상 우선한다", () => {
  const tokenA = "par_aaaa1111.sig_aaaa1111";
  const tokenB = "par_bbbb2222.sig_bbbb2222";

  const nextRes = proxy(new NextRequest(`http://127.0.0.1:3010/p/${tokenA}`));
  const setCookie = nextRes.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /bm_session=par_aaaa1111\.sig_aaaa1111/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);

  // Authorization 헤더가 없을 때만 쿠키 토큰으로 대체
  const cookieOnlyReq = new Request("http://127.0.0.1:3010/api/view", {
    headers: { cookie: sessionCookieHeader(tokenA).split(";")[0] },
  });
  assert.equal(bearerToken(cookieOnlyReq), tokenA);

  // 다중 탭: 쿠키가 tokenA여도 명시적 Authorization: Bearer tokenB가 항상 우선한다
  const multiTabReq = new Request("http://127.0.0.1:3010/api/view", {
    headers: {
      cookie: sessionCookieHeader(tokenA).split(";")[0],
      authorization: `Bearer ${tokenB}`,
    },
  });
  assert.equal(bearerToken(multiTabReq), tokenB);
});

test("DNS rebinding 방어: BM_ADMIN=1 로컬 실행에서 비로컬 Host 헤더를 차단한다", () => {
  const prevAdmin = process.env.BM_ADMIN;
  const prevLan = process.env.BM_LAN;
  process.env.BM_ADMIN = "1";
  delete process.env.BM_LAN;
  try {
    for (const host of ["127.0.0.1:3010", "localhost:3010", "[::1]:3010"]) {
      const okReq = new Request("http://127.0.0.1:3010/api/settings", { headers: { host } });
      assertAllowedHost(okReq);
      assert.equal(adminAccess(okReq), "local");
    }
    const noHostReq = new Request("http://127.0.0.1:3010/api/settings");
    assertAllowedHost(noHostReq);

    const evilReq = new Request("http://127.0.0.1:3010/api/settings", { headers: { host: "evil.com:3010" } });
    assert.throws(() => assertAllowedHost(evilReq), (e: unknown) => e instanceof DomainError && e.code === "forbidden");
    assert.equal(adminAccess(evilReq), null);
  } finally {
    if (prevAdmin === undefined) delete process.env.BM_ADMIN; else process.env.BM_ADMIN = prevAdmin;
    if (prevLan === undefined) delete process.env.BM_LAN; else process.env.BM_LAN = prevLan;
  }
});

test("Same-site CSRF 방어: 쿠키 변이 요청은 Origin/Content-Type을 강제하고 sec-fetch-site same-site/cross-site를 차단한다", () => {
  const cookie = "bm_session=par_aaaa1111.sig_aaaa1111";

  // sec-fetch-site: same-site / cross-site 차단
  for (const sfs of ["same-site", "cross-site"]) {
    assert.throws(
      () => assertMutationCsrf(new Request("http://127.0.0.1:3010/api/command", {
        method: "POST",
        headers: { host: "127.0.0.1:3010", origin: "http://127.0.0.1:3010", "sec-fetch-site": sfs, "content-type": "application/json", cookie },
      })),
      (e: unknown) => e instanceof DomainError && e.code === "forbidden",
    );
  }

  // 쿠키만 있고 Origin/sec-fetch-site(same-origin)가 없으면 차단
  assert.throws(
    () => assertMutationCsrf(new Request("http://127.0.0.1:3010/api/command", {
      method: "POST",
      headers: { host: "127.0.0.1:3010", "content-type": "application/json", cookie },
    })),
    (e: unknown) => e instanceof DomainError && e.code === "forbidden",
  );

  // 쿠키 요청에 text/plain은 차단
  assert.throws(
    () => assertMutationCsrf(new Request("http://127.0.0.1:3010/api/command", {
      method: "POST",
      headers: { host: "127.0.0.1:3010", origin: "http://127.0.0.1:3010", "content-type": "text/plain", cookie },
    })),
    (e: unknown) => e instanceof DomainError && e.code === "forbidden",
  );

  // 정상 동일 출처 JSON 쿠키 요청은 통과
  assertMutationCsrf(new Request("http://127.0.0.1:3010/api/command", {
    method: "POST",
    headers: { host: "127.0.0.1:3010", origin: "http://127.0.0.1:3010", "content-type": "application/json", cookie },
  }));

  // 명시적 Bearer 헤더는 Origin/Content-Type 없이도 통과
  assertMutationCsrf(new Request("http://127.0.0.1:3010/api/command", {
    method: "POST",
    headers: { authorization: "Bearer par_aaaa1111.sig_aaaa1111" },
  }));
});
