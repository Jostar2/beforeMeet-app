// Wave I: 회의 초대코드 합류(src/server/invite.ts) & GitHub 저장소 연동(src/server/github.ts) 종합 단위 테스트.
import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTestCtx } from "./helpers";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { getMeetingView } from "@/server/view";
import { createDemoMeeting } from "@/server/demo/lifecycle";
import { DEMO_UNSUPPORTED_MESSAGE } from "@/server/demo/marker";
import { get, getSetting, insert, list, update } from "@/server/repo";
import { setPlan } from "@/server/settings";
import { DomainError, type ErrorCode } from "@/domain/errors";
import type { CreateMeetingInput } from "@/domain/commands";
import type { Actor, Ctx } from "@/server/context";
import {
  generateInviteCode,
  joinMeetingByCode,
  lookupJoinPreview,
  normalizeInviteCode,
} from "@/server/invite";
import {
  buildDecisionPrMarkdown,
  buildGithubWebPrUrl,
  createGithubDecisionPr,
  decisionPrFilePath,
  fetchGithubFolderFiles,
  getGithubConfig,
  parseGithubRepo,
  resolveGithubToken,
  saveGithubSettings,
} from "@/server/github";

const BASE_MEETING_INPUT: CreateMeetingInput = {
  title: "결제 정책 사전 조율",
  scheduledAt: "2026-12-15T14:00:00+09:00",
  goal: "환불 유예 기준을 확정한다",
  nonGoals: "수수료율 개편",
  successCriteria: "CS 민원 증가율 5% 미만",
  organizer: { name: "가람", roleLabel: "기획" },
  participants: [{ name: "나래", roleLabel: "운영" }],
  agenda: [
    {
      question: "새 환불 기준을 즉시 적용할까요, 2주 유예를 둘까요?",
      context: "연말 정산 마감 일정",
      ownerIndex: 0,
      reversibility: "two-way",
    },
  ],
};

function expectDomainError(fn: () => unknown, code: ErrorCode, pattern?: RegExp): DomainError {
  let caught: DomainError | null = null;
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof DomainError, `DomainError가 아님: ${String(err)}`);
    assert.equal(err.code, code, `예상 코드(${code}) != 실제(${err.code}): ${err.message}`);
    if (pattern) assert.match(err.message, pattern);
    caught = err;
    return true;
  });
  return caught!;
}

async function expectDomainErrorAsync(
  fn: () => Promise<unknown>,
  code: ErrorCode,
  pattern?: RegExp,
): Promise<DomainError> {
  let caught: DomainError | null = null;
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof DomainError, `DomainError가 아님: ${String(err)}`);
    assert.equal(err.code, code, `예상 코드(${code}) != 실제(${err.code}): ${err.message}`);
    if (pattern) assert.match(err.message, pattern);
    caught = err;
    return true;
  });
  return caught!;
}

function runCmd(ctx: Ctx, actor: Actor, cmd: Record<string, unknown>) {
  return dispatch(ctx, actor, parseCommand(cmd)).result as Record<string, unknown>;
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("초대코드 생성·정규화·자동 발급·합류", () => {
  test("generateInviteCode: BM-XXXXXX 형식이며 혼동 문자(I·O·0·1)를 포함하지 않는다", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 64; i++) {
      const code = generateInviteCode();
      assert.match(code, /^BM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/, code);
      assert.doesNotMatch(code.slice(3), /[IO01]/, code);
      seen.add(code);
    }
    assert.ok(seen.size > 50, "충분한 엔트로피로 서로 다른 초대코드를 생성해야 한다");
  });

  test("normalizeInviteCode: 하이픈·공백·대소문자·BM 접두어 변형을 정규화하고 잘못된 입력을 거부한다", () => {
    assert.equal(normalizeInviteCode("BM-K7P9X2"), "BM-K7P9X2");
    assert.equal(normalizeInviteCode("bm-k7p9x2"), "BM-K7P9X2");
    assert.equal(normalizeInviteCode("  bm   k7p-9x2 "), "BM-K7P9X2");
    assert.equal(normalizeInviteCode("BMK7P9X2"), "BM-K7P9X2");
    assert.equal(normalizeInviteCode("bmk7p9x2"), "BM-K7P9X2");
    assert.equal(normalizeInviteCode("k7p9x2"), "BM-K7P9X2");
    assert.equal(normalizeInviteCode(" k7p - 9x2 "), "BM-K7P9X2");

    for (const bad of [
      "",
      "   ",
      "BM-",
      "BM-12345",
      "BM-1234567",
      "12345",
      "1234567",
      "BM-AB$123",
      "BM-한글코드12",
      "XX-K7P9X2",
    ]) {
      assert.equal(normalizeInviteCode(bad), null, `거부되어야 할 코드 통과: ${bad}`);
    }
    assert.equal(normalizeInviteCode(null as unknown as string), null);
    assert.equal(normalizeInviteCode(123456 as unknown as string), null);
  });

  test("createMeeting은 초대코드를 자동 발급(여는 사람에게만 노출)하고, demo 회의는 발급하지 않는다", () => {
    const ctx = makeTestCtx();
    const created = createMeeting(ctx, BASE_MEETING_INPUT);
    assert.ok(created.inviteCode, "일반 회의는 초대코드가 자동 발급되어야 한다");
    assert.match(created.inviteCode!, /^BM-[A-Z2-9]{6}$/);

    const row = get(ctx.db, "meetings", { id: created.meetingId });
    assert.equal(row?.inviteCode, created.inviteCode);
    assert.equal(row?.inviteOpen, true);

    const [orgToken, memberToken] = created.participants.map((p) => p.token);
    const orgView = getMeetingView(ctx, resolveActor(ctx, orgToken));
    const memberView = getMeetingView(ctx, resolveActor(ctx, memberToken));
    assert.equal(orgView.meeting.inviteCode, created.inviteCode, "주관자 뷰에는 초대코드가 보인다");
    assert.equal(memberView.meeting.inviteCode, null, "일반 참석자 뷰에는 초대코드를 노출하지 않는다");

    // 혼자 체험(demo) 회의는 초대코드가 없으며 관련 명령도 거부한다.
    const demo = createDemoMeeting(ctx);
    const demoRow = get(ctx.db, "meetings", { id: demo.meetingId });
    assert.equal(demoRow?.inviteCode, null);
    assert.equal(demoRow?.inviteOpen, false);

    const demoVisitor = resolveActor(ctx, demo.token);
    expectDomainError(
      () => runCmd(ctx, demoVisitor, { type: "rotate-invite-code" }),
      "invalid",
      new RegExp(DEMO_UNSUPPORTED_MESSAGE),
    );
    expectDomainError(
      () => runCmd(ctx, demoVisitor, { type: "set-invite-open", open: true }),
      "invalid",
      new RegExp(DEMO_UNSUPPORTED_MESSAGE),
    );

    // 설령 DB에 강제로 코드가 적혀 있어도 체험 표식이 있으면 lookupJoinPreview/joinMeetingByCode가 차단한다.
    update(ctx.db, "meetings", { id: demo.meetingId }, { inviteCode: "BM-DEM099", inviteOpen: true });
    expectDomainError(() => lookupJoinPreview(ctx.db, "BM-DEM099"), "not_found");
    expectDomainError(
      () => joinMeetingByCode(ctx, { code: "BM-DEM099", name: "외부인", roleLabel: "개발" }),
      "not_found",
    );
  });

  test("lookupJoinPreview는 회의 기본 맥락만 반환하며 남의 입장·원문·후보·답변·토큰을 절대 포함하지 않는다", () => {
    const ctx = makeTestCtx();
    const created = createMeeting(ctx, BASE_MEETING_INPUT);
    const [orgInfo, memberInfo] = created.participants;
    const organizer = resolveActor(ctx, orgInfo.token);
    const member = resolveActor(ctx, memberInfo.token);
    const agendaId = list(ctx.db, "agenda", { meetingId: created.meetingId })[0].id;

    const SECRET_RAW_ARTIFACT = "PRIVATE_ARTIFACT_RAW_BODY_9981";
    const SECRET_PASTE = "PRIVATE_PASTE_SECRET_7742";
    const SECRET_CANDIDATE = "PRIVATE_AI_CANDIDATE_5531";
    const SECRET_SHARED_CARD = "SUBMITTED_STANCE_CARD_3319";
    const SECRET_DIRECT_RESPONSE = "DIRECT_RESPONSE_THOUGHT_1128";

    // 주관자(미제출)의 원문·붙여넣기·입장 후보·직접 답변이 DB에 살아 있고, 참석자(제출 완료)의 공유 카드도 DB에 있는 상태에서 조회한다.
    runCmd(ctx, organizer, {
      type: "add-artifact",
      name: "secret-chat.md",
      kind: "ai-chat",
      content: SECRET_RAW_ARTIFACT,
    });
    runCmd(ctx, organizer, {
      type: "add-paste",
      agendaId,
      label: "비공개 메모",
      content: SECRET_PASTE,
    });
    insert(ctx.db, "candidates", {
      id: ctx.newId("candidate"),
      participantId: organizer.participantId,
      agendaId,
      kind: "constraint",
      text: SECRET_CANDIDATE,
      evidence: [],
      needsConfirmation: false,
      status: "pending",
      aiRunId: "run_test",
      createdAt: ctx.now(),
    });
    runCmd(ctx, organizer, {
      type: "save-response",
      agendaId,
      thought: SECRET_DIRECT_RESPONSE,
      blocker: "유예 기간 확정",
      expectedRevision: null,
    });
    runCmd(ctx, member, {
      type: "create-card",
      agendaId: null,
      kind: "goal",
      text: "목적 이해 문장",
    });
    runCmd(ctx, member, {
      type: "create-card",
      agendaId,
      kind: "priority",
      text: SECRET_SHARED_CARD,
    });
    runCmd(ctx, member, { type: "submit-stance" });

    // 소문자·공백 입력으로도 미리보기 조회
    const preview = lookupJoinPreview(ctx.db, `  ${created.inviteCode!.toLowerCase()} `);
    assert.equal(preview.code, created.inviteCode);
    assert.equal(preview.meeting.title, BASE_MEETING_INPUT.title);
    assert.equal(preview.meeting.organizerName, "가람");
    assert.equal(preview.participantCount, 2);
    assert.deepEqual(preview.agenda, [{ question: BASE_MEETING_INPUT.agenda[0].question }]);
    assert.deepEqual(Object.keys(preview).sort(), ["agenda", "code", "meeting", "participantCount", "plan"]);

    const serialized = JSON.stringify(preview);
    for (const forbiddenLeak of [
      SECRET_RAW_ARTIFACT,
      SECRET_PASTE,
      SECRET_CANDIDATE,
      SECRET_SHARED_CARD,
      SECRET_DIRECT_RESPONSE,
      orgInfo.token,
      memberInfo.token,
      memberInfo.name, // 비주관자 참석자 이름도 미리보기에 노출되지 않음
      orgInfo.participantId,
      memberInfo.participantId,
    ]) {
      assert.ok(!serialized.includes(forbiddenLeak), `미리보기에 민감 정보가 노출됨: ${forbiddenLeak}`);
    }
  });

  test("joinMeetingByCode: 서명 토큰 발급·이벤트 기록·중복 이름 거부·합류 잠금·코드 재발급·free 3명 상한 차단", () => {
    const ctx = makeTestCtx();
    const created = createMeeting(ctx, BASE_MEETING_INPUT);
    const organizer = resolveActor(ctx, created.participants[0].token);
    const nonOrganizer = resolveActor(ctx, created.participants[1].token);
    const firstCode = created.inviteCode!;

    // 1) 정상 합류 → 서명 토큰 검증 및 participant.joined 이벤트 확인
    const joined = joinMeetingByCode(ctx, {
      code: firstCode.toLowerCase().replace("-", " "),
      name: "  다온 ",
      roleLabel: " 재무·회계 ",
    });
    assert.equal(joined.meetingId, created.meetingId);
    assert.equal(joined.title, BASE_MEETING_INPUT.title);
    assert.equal(joined.roleLabel, "재무·회계");

    const joinedActor = resolveActor(ctx, joined.token);
    assert.equal(joinedActor.participantId, joined.participantId);
    assert.equal(joinedActor.meetingId, created.meetingId);
    assert.equal(joinedActor.isOrganizer, false);

    const joinedView = getMeetingView(ctx, joinedActor);
    assert.equal(joinedView.me.name, "다온");
    assert.equal(joinedView.participants.length, 3);

    const events = list(ctx.db, "events", { meetingId: created.meetingId }, "seq");
    const joinEvent = events.find((e) => e.type === "participant.joined");
    assert.ok(joinEvent, "participant.joined 이벤트가 기록되어야 한다");
    assert.equal(joinEvent!.actorId, joined.participantId);
    assert.deepEqual(joinEvent!.payload, {
      name: "다온",
      roleLabel: "재무·회계",
      via: "invite-code",
    });

    // 2) 중복 이름 거부(기존 주관자 및 방금 합류한 참석자 모두)
    expectDomainError(
      () => joinMeetingByCode(ctx, { code: firstCode, name: "가람", roleLabel: "법무" }),
      "conflict",
      /이미 있습니다/,
    );
    expectDomainError(
      () => joinMeetingByCode(ctx, { code: firstCode, name: " 다온 ", roleLabel: "법무" }),
      "conflict",
      /이미 있습니다/,
    );

    // 3) 비주관자는 초대 설정 변경·재발급 불가
    expectDomainError(() => runCmd(ctx, nonOrganizer, { type: "set-invite-open", open: false }), "forbidden");
    expectDomainError(() => runCmd(ctx, nonOrganizer, { type: "rotate-invite-code" }), "forbidden");

    // 4) set-invite-open(false) 후 미리보기·합류 모두 차단, 다시 열면 복구
    runCmd(ctx, organizer, { type: "set-invite-open", open: false });
    expectDomainError(() => lookupJoinPreview(ctx.db, firstCode), "forbidden", /닫혀 있습니다/);
    expectDomainError(
      () => joinMeetingByCode(ctx, { code: firstCode, name: "라온", roleLabel: "법무" }),
      "forbidden",
      /닫혀 있습니다/,
    );
    runCmd(ctx, organizer, { type: "set-invite-open", open: true });
    assert.equal(lookupJoinPreview(ctx.db, firstCode).participantCount, 3);

    // 5) rotate-invite-code 후 옛 코드 무효화, 새 코드는 유효
    const rotated = runCmd(ctx, organizer, { type: "rotate-invite-code" }) as { inviteCode: string };
    assert.match(rotated.inviteCode, /^BM-[A-Z2-9]{6}$/);
    assert.notEqual(rotated.inviteCode, firstCode);

    expectDomainError(() => lookupJoinPreview(ctx.db, firstCode), "not_found");
    expectDomainError(
      () => joinMeetingByCode(ctx, { code: firstCode, name: "라온", roleLabel: "법무" }),
      "not_found",
    );
    assert.equal(lookupJoinPreview(ctx.db, rotated.inviteCode).code, rotated.inviteCode);

    // 6) free 요금제 3명 상한 차단(현재 가람·나래·다온 3명)
    setPlan(ctx.db, "free");
    const freePreview = lookupJoinPreview(ctx.db, rotated.inviteCode);
    assert.equal(freePreview.plan.maxParticipants, 3);
    assert.equal(freePreview.plan.limitReached, true);

    expectDomainError(
      () => joinMeetingByCode(ctx, { code: rotated.inviteCode, name: "라온", roleLabel: "법무" }),
      "invalid",
      /3명/,
    );
  });
});

describe("GitHub 연동 서비스: 저장소 파싱·암호화 설정·결정 PR·폴더 가져오기", () => {
  const originalFetch = globalThis.fetch;
  const originalGithubEnv = process.env.GITHUB_TOKEN;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalGithubEnv === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalGithubEnv;
  });

  test("parseGithubRepo: owner/repo·HTTPS·.git·SSH 형식을 정규화하고 잘못된 입력을 거부한다", () => {
    assert.deepEqual(parseGithubRepo("Jostar2/beforeMeet"), {
      owner: "Jostar2",
      repo: "beforeMeet",
      fullName: "Jostar2/beforeMeet",
    });
    assert.deepEqual(parseGithubRepo("  https://github.com/Jostar2/beforeMeet.git "), {
      owner: "Jostar2",
      repo: "beforeMeet",
      fullName: "Jostar2/beforeMeet",
    });
    assert.deepEqual(parseGithubRepo("https://www.github.com/Jostar2/beforeMeet/tree/main/docs"), {
      owner: "Jostar2",
      repo: "beforeMeet",
      fullName: "Jostar2/beforeMeet",
    });
    assert.deepEqual(parseGithubRepo("git@github.com:Jostar2/beforeMeet.git"), {
      owner: "Jostar2",
      repo: "beforeMeet",
      fullName: "Jostar2/beforeMeet",
    });

    for (const invalidInput of [
      "",
      "   ",
      "only-owner",
      "a/b/c",
      "https://gitlab.com/Jostar2/beforeMeet",
      "https://evil.example.com/github.com/Jostar2/beforeMeet",
      "-badOwner/repo",
      "Jostar2/..",
      "Jostar2/.",
      "../Jostar2/beforeMeet",
      "Jostar2/repo with space",
      "Jostar2/repo\u0000null",
    ]) {
      assert.equal(parseGithubRepo(invalidInput), null, `거부되어야 할 저장소 입력: ${invalidInput}`);
    }
  });

  test("saveGithubSettings 암호화 저장 & getGithubConfig에서 토큰 원문 절대 비노출", () => {
    delete process.env.GITHUB_TOKEN;
    const ctx = makeTestCtx();
    const rawToken = "ghp_TopSecretPatForBeforeMeetUnitTest12345";

    assert.deepEqual(getGithubConfig(ctx.db, ctx.secret), {
      configured: false,
      via: null,
      defaultRepo: null,
    });

    const savedView = saveGithubSettings(ctx.db, ctx.secret, {
      token: rawToken,
      defaultRepo: "https://github.com/Jostar2/beforeMeet.git",
    });
    assert.deepEqual(savedView, {
      configured: true,
      via: "settings",
      defaultRepo: "Jostar2/beforeMeet",
    });

    // DB 원시 저장값에 평문 토큰이 없고 AES-256-GCM(enc:v1:) 암호문만 저장되어야 한다.
    const rawRow = getSetting(ctx.db, "github_config");
    assert.ok(rawRow, "settings 테이블에 github_config가 저장되어야 한다");
    assert.ok(!rawRow!.includes(rawToken), "DB 저장값에 평문 PAT가 노출되면 안 된다");
    const parsedStored = JSON.parse(rawRow!) as { tokenEnc: string; defaultRepo: string };
    assert.match(parsedStored.tokenEnc, /^enc:v1:/);
    assert.equal(parsedStored.defaultRepo, "Jostar2/beforeMeet");

    // getGithubConfig 반환 객체에도 토큰 문자열이나 token 필드가 없어야 한다.
    const configView = getGithubConfig(ctx.db, ctx.secret);
    assert.ok(!JSON.stringify(configView).includes(rawToken));
    assert.deepEqual(Object.keys(configView).sort(), ["configured", "defaultRepo", "via"]);

    // 내부 서버 실행용 resolveGithubToken은 정확한 secret으로만 복호화한다.
    assert.equal(resolveGithubToken(ctx.db, ctx.secret), rawToken);
    assert.equal(resolveGithubToken(ctx.db, Buffer.alloc(32, 9)), null, "다른 키로는 복호화되지 않아야 한다");

    // 빈 토큰 저장 시 설정에서 제거된다.
    const cleared = saveGithubSettings(ctx.db, ctx.secret, { token: "" });
    assert.equal(cleared.configured, false);
    assert.equal(cleared.via, null);
    assert.equal(cleared.defaultRepo, "Jostar2/beforeMeet");
    assert.equal(resolveGithubToken(ctx.db, ctx.secret), null);
  });

  test("buildDecisionPrMarkdown & buildGithubWebPrUrl: 승인된 결정·후속 작업만 담고 원문/후보 미포함 및 안전한 웹 PR URL 생성", () => {
    const md = buildDecisionPrMarkdown({
      code: "BM-0001",
      meetingTitle: "결제 정책 사전 조율",
      agendaQuestion: "새 환불 기준을 즉시 적용할까요, 2주 유예를 둘까요?",
      statement: "2주 사전 공지 및 유예 기간을 둔 뒤 새 환불 기준을 적용한다.",
      rationale: "정산 손실보다 전환 초기 CS 민원 폭주 방지가 우선이다.",
      dissent: "재무팀은 즉시 시행을 선호함",
      consequences: "2주간 구 기준 환불 정산 병행 비용 발생",
      confirmation: "전환 후 1주일 민원 건수 모니터링",
      ownerLabel: "가람(기획)",
      approvedAt: "2026-12-11T02:00:00.000Z",
      focusAction: { assignee: "나래(운영)", text: "환불 안내 공지 배너 게시" },
      actions: [
        { assignee: "나래(운영)", text: "환불 안내 공지 배너 게시", status: "accepted" },
        { assignee: "서진(재무)", text: "정산 배치 예외 규칙 반영", status: "reflected" },
      ],
    });

    assert.match(md, /# BM-0001: 새 환불 기준을 즉시 적용할까요, 2주 유예를 둘까요\?/);
    assert.match(md, /## 확정된 결정[\s\S]*2주 사전 공지 및 유예 기간/);
    assert.match(md, /## 결정 이유[\s\S]*CS 민원 폭주 방지/);
    assert.match(md, /## 이번 PR 반영 대상 후속 작업[\s\S]*- \[ \] \*\*나래\(운영\)\*\*: 환불 안내 공지 배너 게시/);
    assert.match(md, /- \[ \] \*\*나래\(운영\)\*\*: 환불 안내 공지 배너 게시 \(수락됨\)/);
    assert.match(md, /- \[x\] \*\*서진\(재무\)\*\*: 정산 배치 예외 규칙 반영 \(반영함\)/);
    assert.match(md, /사람이 최종 승인한 결정 기록/);
    assert.doesNotMatch(md, /입장 후보|작업물 원문|PRIVATE_/);

    const relFile = decisionPrFilePath("docs/decisions/", "BM-0001");
    assert.equal(relFile, "docs/decisions/bm-0001.md");
    expectDomainError(() => decisionPrFilePath("../outside", "BM-0001"), "invalid");

    const webUrl = buildGithubWebPrUrl({
      repo: "https://github.com/Jostar2/beforeMeet.git",
      baseBranch: "main",
      filePath: relFile,
      content: md,
      title: "docs(decision): BM-0001 환불 기준 유예 결정 기록",
    });
    const parsedUrl = new URL(webUrl);
    assert.equal(parsedUrl.origin, "https://github.com");
    assert.equal(parsedUrl.pathname, "/Jostar2/beforeMeet/new/main");
    assert.equal(parsedUrl.searchParams.get("filename"), "docs/decisions/bm-0001.md");
    assert.equal(parsedUrl.searchParams.get("value"), md);
    assert.equal(parsedUrl.searchParams.get("message"), "docs(decision): BM-0001 환불 기준 유예 결정 기록");

    expectDomainError(
      () =>
        buildGithubWebPrUrl({
          repo: "Jostar2/beforeMeet",
          baseBranch: "main",
          filePath: "../escape.md",
          content: md,
          title: "bad",
        }),
      "invalid",
    );
  });

  test("createGithubDecisionPr: 글로벌 fetch 목킹으로 GET ref → POST refs → PUT contents → POST pulls 흐름과 오류 토큰 마스킹 검증", async () => {
    const secretPat = "ghp_SecretTokenMustNeverLeak1234567890";
    const calls: { method: string; url: string; auth: string | null; body: unknown }[] = [];
    let createdBranch = "";

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const auth = headers.get("authorization");
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null;
      calls.push({ method, url, auth, body });

      if (method === "GET" && url === "https://api.github.com/repos/Jostar2/beforeMeet/git/ref/heads/main") {
        return jsonResponse({ object: { sha: "sha_main_head_001" } });
      }
      if (method === "POST" && url === "https://api.github.com/repos/Jostar2/beforeMeet/git/refs") {
        const refBody = body as { ref: string; sha: string };
        assert.equal(refBody.sha, "sha_main_head_001");
        assert.match(refBody.ref, /^refs\/heads\/beforemeet\/bm-0007-act0003-/);
        createdBranch = refBody.ref.replace(/^refs\/heads\//, "");
        return jsonResponse({ ref: refBody.ref }, 201);
      }
      if (
        method === "GET" &&
        url.startsWith("https://api.github.com/repos/Jostar2/beforeMeet/contents/docs/decisions/bm-0007.md?ref=")
      ) {
        return jsonResponse({ message: "Not Found" }, 404);
      }
      if (
        method === "PUT" &&
        url === "https://api.github.com/repos/Jostar2/beforeMeet/contents/docs/decisions/bm-0007.md"
      ) {
        return jsonResponse({ content: { path: "docs/decisions/bm-0007.md" } }, 201);
      }
      if (method === "POST" && url === "https://api.github.com/repos/Jostar2/beforeMeet/pulls") {
        return jsonResponse({ html_url: "https://github.com/Jostar2/beforeMeet/pull/77", number: 77 }, 201);
      }
      return jsonResponse({ message: `Unexpected request: ${method} ${url}` }, 500);
    }) as typeof fetch;

    const markdownBody = "# BM-0007: 결정 내용\n\n사람이 최종 승인한 기준입니다.\n";
    const result = await createGithubDecisionPr({
      repo: "Jostar2/beforeMeet",
      baseBranch: "main",
      docsPath: "docs/decisions",
      code: "BM-0007",
      actionId: "act_0003",
      title: "docs(decision): BM-0007 결정 기록 추가",
      body: "beforeMeet 승인 결정 반영 PR",
      fileContent: markdownBody,
      token: secretPat,
    });

    assert.equal(result.prUrl, "https://github.com/Jostar2/beforeMeet/pull/77");
    assert.equal(result.prNumber, 77);
    assert.equal(result.branchName, createdBranch);
    assert.equal(result.filePath, "docs/decisions/bm-0007.md");

    // 4개 핵심 쓰기 단계(GET ref → POST refs → PUT contents → POST pulls)와 Bearer 헤더 검증
    assert.ok(calls.every((c) => c.auth === `Bearer ${secretPat}`));
    const writeSequence = calls
      .filter((c) => !(c.method === "GET" && c.url.includes("/contents/")))
      .map((c) => `${c.method} ${new URL(c.url).pathname}`);
    assert.deepEqual(writeSequence, [
      "GET /repos/Jostar2/beforeMeet/git/ref/heads/main",
      "POST /repos/Jostar2/beforeMeet/git/refs",
      "PUT /repos/Jostar2/beforeMeet/contents/docs/decisions/bm-0007.md",
      "POST /repos/Jostar2/beforeMeet/pulls",
    ]);

    const putCall = calls.find((c) => c.method === "PUT")!;
    const putPayload = putCall.body as { message: string; content: string; branch: string };
    assert.equal(Buffer.from(putPayload.content, "base64").toString("utf8"), markdownBody);
    assert.equal(putPayload.branch, createdBranch);

    const prCall = calls.find((c) => c.method === "POST" && c.url.endsWith("/pulls"))!;
    assert.deepEqual(prCall.body, {
      title: "docs(decision): BM-0007 결정 기록 추가",
      body: "beforeMeet 승인 결정 반영 PR",
      head: createdBranch,
      base: "main",
    });

    // 오류 응답 본문에 토큰이 섞여 돌아와도 예외 메시지에 절대 노출되지 않고 마스킹(***)되어야 한다.
    const customToken = "customPatValue9876543210";
    globalThis.fetch = (async () =>
      jsonResponse(
        {
          message: `Rejected credential ${secretPat} and ${customToken} during ref lookup`,
        },
        422,
      )) as typeof fetch;

    const err = await expectDomainErrorAsync(
      () =>
        createGithubDecisionPr({
          repo: "Jostar2/beforeMeet",
          baseBranch: "main",
          docsPath: "docs/decisions",
          code: "BM-0007",
          title: "docs: test",
          body: "body",
          fileContent: markdownBody,
          token: customToken,
        }),
      "invalid",
    );
    assert.ok(!err.message.includes(secretPat), `오류 문장에 ghp_ 토큰이 노출됨: ${err.message}`);
    assert.ok(!err.message.includes(customToken), `오류 문장에 사용자 토큰이 노출됨: ${err.message}`);
    assert.match(err.message, /\*\*\*/);
  });

  test("fetchGithubFolderFiles: 폴더 목록 → 파일 읽기 및 .env·민감 파일명·본문 비밀키 자동 제외 검증", async () => {
    const requestedUrls: string[] = [];
    const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

    const SAFE_DOC = "# 운영 정책 초안\n환불 유예 기간은 14일로 한다.";
    const SAFE_CHAT = "사용자: 환불 기준 유예가 필요해.\nClaude: 14일 유예안을 정리했습니다.";
    const LEAKED_KEY_FILE = "export const KEY = 'sk-proj-abcdefghijklmnopqrstuvwxyz123456';";

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);

      if (url === "https://api.github.com/repos/Jostar2/beforeMeet/contents/specs?ref=main") {
        return jsonResponse([
          { type: "file", name: "policy.md", path: "specs/policy.md", size: 80 },
          { type: "file", name: "claude-chat.md", path: "specs/claude-chat.md", size: 90 },
          { type: "file", name: ".env.local", path: "specs/.env.local", size: 42 },
          { type: "file", name: "id_rsa", path: "specs/id_rsa", size: 128 },
          { type: "file", name: "leak.ts", path: "specs/leak.ts", size: 70 },
          { type: "file", name: "logo.png", path: "specs/logo.png", size: 512 },
          { type: "dir", name: "node_modules", path: "specs/node_modules" },
        ]);
      }
      if (url === "https://api.github.com/repos/Jostar2/beforeMeet/contents/specs/policy.md?ref=main") {
        return jsonResponse({
          type: "file",
          path: "specs/policy.md",
          encoding: "base64",
          content: b64(SAFE_DOC),
        });
      }
      if (url === "https://api.github.com/repos/Jostar2/beforeMeet/contents/specs/claude-chat.md?ref=main") {
        return jsonResponse({
          type: "file",
          path: "specs/claude-chat.md",
          encoding: "base64",
          content: b64(SAFE_CHAT),
        });
      }
      if (url === "https://api.github.com/repos/Jostar2/beforeMeet/contents/specs/leak.ts?ref=main") {
        return jsonResponse({
          type: "file",
          path: "specs/leak.ts",
          encoding: "base64",
          content: b64(LEAKED_KEY_FILE),
        });
      }
      return jsonResponse({ message: `Unexpected fetch: ${url}` }, 404);
    }) as typeof fetch;

    const imported = await fetchGithubFolderFiles({
      repo: "https://github.com/Jostar2/beforeMeet",
      path: "specs",
      branch: "main",
    });

    assert.equal(imported.repo, "Jostar2/beforeMeet");
    assert.equal(imported.branch, "main");
    assert.deepEqual(imported.files, [
      { name: "specs/policy.md", content: SAFE_DOC, kind: "doc" },
      { name: "specs/claude-chat.md", content: SAFE_CHAT, kind: "ai-chat" },
    ]);

    // .env.local·id_rsa·logo.png·node_modules는 파일 본문 API를 호출조차 하지 않고 즉시 제외되어야 한다.
    assert.ok(!requestedUrls.some((u) => u.includes(".env.local")), ".env.local 본문을 요청하면 안 된다");
    assert.ok(!requestedUrls.some((u) => u.includes("id_rsa")), "id_rsa 본문을 요청하면 안 된다");
    assert.ok(!requestedUrls.some((u) => u.includes("node_modules")), "node_modules 하위 목록을 요청하면 안 된다");

    const excludedByPath = new Map(imported.excluded.map((e) => [e.path, e.reason]));
    assert.match(excludedByPath.get("specs/.env.local") ?? "", /비밀 정보/);
    assert.match(excludedByPath.get("specs/id_rsa") ?? "", /비밀 정보/);
    assert.match(excludedByPath.get("specs/leak.ts") ?? "", /민감정보/);
    assert.match(excludedByPath.get("specs/logo.png") ?? "", /바이너리/);
    assert.match(excludedByPath.get("specs/node_modules") ?? "", /제외 폴더/);
  });
});

describe("Wave J 보안 경계 회귀 테스트", () => {
  const originalFetch = globalThis.fetch;
  const runtimeKey = Symbol.for("beforemeet.runtime");
  const adminKey = Symbol.for("beforemeet.adminToken");
  const g = globalThis as Record<symbol, unknown>;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("joinMeetingByCode: roleLabel 40자 초과 시 invalid 거부", () => {
    const ctx = makeTestCtx();
    const created = createMeeting(ctx, BASE_MEETING_INPUT);
    expectDomainError(
      () => joinMeetingByCode(ctx, { code: created.inviteCode!, name: "다온", roleLabel: "역".repeat(41) }),
      "invalid",
      /40자/,
    );
  });

  test("buildDecisionPrMarkdown: 단일 줄 필드의 개행을 공백으로 치환해 마크다운 구조를 지킨다", () => {
    const md = buildDecisionPrMarkdown({
      code: "BM-0002",
      meetingTitle: "제목 첫줄\n# 주입된 제목",
      agendaQuestion: "안건\n> 주입된 인용",
      statement: "확정 결정",
      rationale: "결정 이유",
      ownerLabel: "가람(PM)\n- 가짜",
      approvedAt: "2026-12-11T00:00:00Z",
      actions: [{ assignee: "나래", text: "작업1\n# 가짜헤딩", status: "accepted" }],
    });
    assert.ok(!md.includes("\n# 주입된 제목"));
    assert.ok(!md.includes("\n> 주입된 인용"));
    assert.ok(!md.includes("\n# 가짜헤딩"));
  });

  test("createGithubDecisionPr: 커밋 단계 실패 시 생성된 작업 브랜치를 best-effort 삭제한다", async () => {
    const calls: { method: string; url: string }[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, url });
      if (method === "GET" && url.includes("/git/ref/heads/main")) return jsonResponse({ object: { sha: "sha_head" } });
      if (method === "POST" && url.endsWith("/git/refs")) return jsonResponse({ ref: "refs/heads/b" }, 201);
      if (method === "GET" && url.includes("/contents/")) return jsonResponse({ message: "Not Found" }, 404);
      if (method === "PUT" && url.includes("/contents/")) return jsonResponse({ message: "Server Error" }, 500);
      if (method === "DELETE" && url.includes("/git/refs/heads/")) return jsonResponse({}, 204);
      return jsonResponse({}, 404);
    }) as typeof fetch;

    await expectDomainErrorAsync(
      () =>
        createGithubDecisionPr({
          repo: "Jostar2/beforeMeet",
          baseBranch: "main",
          docsPath: "docs/decisions",
          code: "BM-0009",
          title: "docs: test",
          body: "body",
          fileContent: "content",
          token: "ghp_TestTokenForCleanup12345",
        }),
      "ai_failed",
    );
    assert.ok(calls.some((c) => c.method === "DELETE" && c.url.includes("/git/refs/heads/beforemeet/bm-0009-")));
  });

  test("라우트 보안 경계: /api/settings 마스킹, /api/github/import Confused Deputy 차단, /api/github/pr 권한·상태 전이, /api/join 40자 상한", async () => {
    const prevEnv = {
      BM_DATA_DIR: process.env.BM_DATA_DIR,
      BM_LAN: process.env.BM_LAN,
      BM_ADMIN: process.env.BM_ADMIN,
      GITHUB_TOKEN: process.env.GITHUB_TOKEN,
    };
    const dir = mkdtempSync(join(tmpdir(), "bm-sec-route-"));
    const prevRuntime = g[runtimeKey];
    const prevAdminToken = g[adminKey];
    const realLog = console.log;
    console.log = () => {};
    delete g[runtimeKey];
    delete g[adminKey];
    process.env.BM_DATA_DIR = dir;
    process.env.BM_LAN = "1";
    process.env.BM_ADMIN = "0";
    delete process.env.GITHUB_TOKEN;

    try {
      const runtimeMod = await import("@/server/runtime");
      const settingsRoute = await import("@/app/api/settings/route");
      const importRoute = await import("@/app/api/github/import/route");
      const prRoute = await import("@/app/api/github/pr/route");
      const joinRoute = await import("@/app/api/join/route");

      const ctx = runtimeMod.getRuntime();
      console.log = realLog;
      const adminToken = readFileSync(join(dir, "admin-token"), "utf8").trim();
      const pat = "ghp_AdminSecretPatForRouteBoundary123456";
      saveGithubSettings(ctx.db, ctx.secret, { token: pat, defaultRepo: "Jostar2/private-default" });

      // 1) GET /api/settings: 비관리자에게 defaultRepo·via 마스킹, 관리자에게는 노출
      const anonSettings = await (await settingsRoute.GET(new Request("http://127.0.0.1:3010/api/settings"))).json() as {
        settings: { admin: boolean; github: { configured: boolean; via: string | null; defaultRepo: string | null } };
      };
      assert.equal(anonSettings.settings.admin, false);
      assert.deepEqual(anonSettings.settings.github, { configured: true, via: null, defaultRepo: null });

      const adminSettings = await (
        await settingsRoute.GET(new Request("http://127.0.0.1:3010/api/settings", { headers: { "x-admin-token": adminToken } }))
      ).json() as {
        settings: { admin: boolean; github: { configured: boolean; via: string | null; defaultRepo: string | null } };
      };
      assert.equal(adminSettings.settings.admin, true);
      assert.deepEqual(adminSettings.settings.github, {
        configured: true,
        via: "settings",
        defaultRepo: "Jostar2/private-default",
      });

      // 회의 2개 준비: M1(githubRepo="Jostar2/meeting-repo"), M2(githubRepo=null)
      const m1 = createMeeting(ctx, { ...BASE_MEETING_INPUT, githubRepo: "Jostar2/meeting-repo" });
      const m2 = createMeeting(ctx, BASE_MEETING_INPUT);
      const [m1OrgTok, m1MemberTok] = m1.participants.map((p) => p.token);
      const [m2OrgTok] = m2.participants.map((p) => p.token);
      const m1Org = resolveActor(ctx, m1OrgTok);
      const m1Member = resolveActor(ctx, m1MemberTok);
      const m2Org = resolveActor(ctx, m2OrgTok);
      const m1AgendaId = list(ctx.db, "agenda", { meetingId: m1.meetingId })[0].id;
      const m2AgendaId = list(ctx.db, "agenda", { meetingId: m2.meetingId })[0].id;

      // 2) POST /api/github/import: 비관리자 참석자가 다른 저장소 요청 시 서버 PAT 미첨부
      const seenAuthByUrl: { url: string; auth: string | null }[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const auth = new Headers(init?.headers).get("authorization");
        seenAuthByUrl.push({ url, auth });
        if (url.includes("/contents/")) {
          return jsonResponse([
            { type: "file", name: "readme.md", path: "docs/readme.md", size: 20, encoding: "base64", content: Buffer.from("hello").toString("base64") },
          ]);
        }
        return jsonResponse({ default_branch: "main" });
      }) as typeof fetch;

      await importRoute.POST(new Request("http://127.0.0.1:3010/api/github/import", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "127.0.0.1:3010",
          origin: "http://127.0.0.1:3010",
          authorization: `Bearer ${m1MemberTok}`,
        },
        body: JSON.stringify({ repo: "Jostar2/other-secret-repo", path: "docs", branch: "main" }),
      }));
      assert.equal(seenAuthByUrl.at(-1)?.auth, null, "비관리자가 다른 저장소를 요청할 때 서버 PAT가 붙으면 안 된다");

      await importRoute.POST(new Request("http://127.0.0.1:3010/api/github/import", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "127.0.0.1:3010",
          origin: "http://127.0.0.1:3010",
          authorization: `Bearer ${m1MemberTok}`,
        },
        body: JSON.stringify({ repo: "Jostar2/meeting-repo", path: "docs", branch: "main" }),
      }));
      assert.equal(seenAuthByUrl.at(-1)?.auth, `Bearer ${pat}`, "연결된 회의 저장소 요청에는 서버 PAT를 사용한다");

      await importRoute.POST(new Request("http://127.0.0.1:3010/api/github/import", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "127.0.0.1:3010",
          origin: "http://127.0.0.1:3010",
          "x-admin-token": adminToken,
        },
        body: JSON.stringify({ repo: "Jostar2/other-secret-repo", path: "docs", branch: "main" }),
      }));
      assert.equal(seenAuthByUrl.at(-1)?.auth, `Bearer ${pat}`, "관리자 요청은 다른 저장소에도 PAT를 사용할 수 있다");

      // 3) POST /api/github/pr 준비: M1·M2 입장 제출 + 결정 승인 + 후속 작업 생성
      for (const [actor, agId] of [
        [m1Org, m1AgendaId],
        [m2Org, m2AgendaId],
      ] as const) {
        runCmd(ctx, actor, { type: "create-card", agendaId: null, kind: "goal", text: "목적" });
        runCmd(ctx, actor, { type: "create-card", agendaId: agId, kind: "priority", text: "우선순위" });
        runCmd(ctx, actor, { type: "submit-stance" });
        const saved = runCmd(ctx, actor, {
          type: "save-decision",
          agendaId: agId,
          decisionId: null,
          expectedRevision: null,
          divergenceIds: [],
          statement: "결정문",
          rationale: "이유",
          dissent: null,
          consequences: null,
          confirmation: null,
          reviewAt: null,
          appliesWhen: null,
          supersedes: null,
        }) as { decisionId: string; revision: number };
        runCmd(ctx, actor, { type: "approve-decision", decisionId: saved.decisionId, expectedRevision: saved.revision });
      }
      const m1Decision = list(ctx.db, "decisions", { meetingId: m1.meetingId })[0];
      const m1Precedent = get(ctx.db, "precedents", { id: m1Decision.precedentId! })!;
      const m2Decision = list(ctx.db, "decisions", { meetingId: m2.meetingId })[0];
      const m2Precedent = get(ctx.db, "precedents", { id: m2Decision.precedentId! })!;
      const actProposed = runCmd(ctx, m1Org, {
        type: "add-action",
        decisionId: m1Decision.id,
        assigneeId: m1Member.participantId,
        text: "담당자 수락 전 작업",
      }) as { actionId: string };

      // 3-a) 미제출 참석자(m1Member)는 POST /api/github/pr 차단(403)
      const unsubmittedPrRes = await prRoute.POST(new Request("http://127.0.0.1:3010/api/github/pr", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "127.0.0.1:3010",
          origin: "http://127.0.0.1:3010",
          authorization: `Bearer ${m1MemberTok}`,
        },
        body: JSON.stringify({ precedentCode: m1Precedent.code, actionId: actProposed.actionId }),
      }));
      assert.equal(unsubmittedPrRes.status, 403);

      // m1Member 입장 제출 완료 후, 연결되지 않은 저장소 지정 시 403
      runCmd(ctx, m1Member, { type: "create-card", agendaId: null, kind: "goal", text: "목적" });
      runCmd(ctx, m1Member, { type: "submit-stance" });
      const wrongRepoRes = await prRoute.POST(new Request("http://127.0.0.1:3010/api/github/pr", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "127.0.0.1:3010",
          origin: "http://127.0.0.1:3010",
          authorization: `Bearer ${m1MemberTok}`,
        },
        body: JSON.stringify({ precedentCode: m1Precedent.code, actionId: actProposed.actionId, repo: "Jostar2/other-secret-repo" }),
      }));
      assert.equal(wrongRepoRes.status, 403);

      // 3-b) 주관자가 타인의 proposed 작업으로 PR을 만들어도 reflected로 강제 전이되지 않아야 함
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "GET" && url.includes("/git/ref/heads/main")) return jsonResponse({ object: { sha: "sha_head" } });
        if (method === "POST" && url.endsWith("/git/refs")) return jsonResponse({ ref: "refs/heads/b" }, 201);
        if (method === "GET" && url.includes("/contents/")) return jsonResponse({ message: "Not Found" }, 404);
        if (method === "PUT" && url.includes("/contents/")) return jsonResponse({ content: { path: "docs/decisions/x.md" } }, 201);
        if (method === "POST" && url.endsWith("/pulls")) return jsonResponse({ html_url: "https://github.com/Jostar2/meeting-repo/pull/10", number: 10 }, 201);
        return jsonResponse({}, 404);
      }) as typeof fetch;

      const orgPrRes = await (
        await prRoute.POST(new Request("http://127.0.0.1:3010/api/github/pr", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "127.0.0.1:3010",
            origin: "http://127.0.0.1:3010",
            authorization: `Bearer ${m1OrgTok}`,
          },
          body: JSON.stringify({ precedentCode: m1Precedent.code, actionId: actProposed.actionId }),
        }))
      ).json() as { ok: boolean; mode: string; actionReflected: boolean };
      assert.equal(orgPrRes.ok, true);
      assert.equal(orgPrRes.mode, "api");
      assert.equal(orgPrRes.actionReflected, false);
      assert.equal(get(ctx.db, "actions", { id: actProposed.actionId })?.status, "proposed");

      // 담당자 본인이 수락 후 PR을 만들면 reflected로 전이됨
      runCmd(ctx, m1Member, { type: "accept-action", actionId: actProposed.actionId });
      const assigneePrRes = await (
        await prRoute.POST(new Request("http://127.0.0.1:3010/api/github/pr", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "127.0.0.1:3010",
            origin: "http://127.0.0.1:3010",
            authorization: `Bearer ${m1MemberTok}`,
          },
          body: JSON.stringify({ precedentCode: m1Precedent.code, actionId: actProposed.actionId }),
        }))
      ).json() as { ok: boolean; mode: string; actionReflected: boolean };
      assert.equal(assigneePrRes.actionReflected, true);
      assert.equal(get(ctx.db, "actions", { id: actProposed.actionId })?.status, "reflected");

      // 3-c) githubRepo 미연결 회의(m2)에서 비관리자가 임의 repo를 지정하면 PAT 없이 web-fallback만 반환
      const fallbackRes = await (
        await prRoute.POST(new Request("http://127.0.0.1:3010/api/github/pr", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "127.0.0.1:3010",
            origin: "http://127.0.0.1:3010",
            authorization: `Bearer ${m2OrgTok}`,
          },
          body: JSON.stringify({ precedentCode: m2Precedent.code, repo: "Jostar2/arbitrary-repo" }),
        }))
      ).json() as { ok: boolean; mode: string; prUrl: string | null; webUrl: string };
      assert.equal(fallbackRes.ok, true);
      assert.equal(fallbackRes.mode, "web-fallback");
      assert.equal(fallbackRes.prUrl, null);
      assert.match(fallbackRes.webUrl, /^https:\/\/github\.com\/Jostar2\/arbitrary-repo\/new\/main\?/);

      // 4) POST /api/join: roleLabel 40자 초과 시 422
      const joinBadRole = await joinRoute.POST(new Request("http://127.0.0.1:3010/api/join", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "127.0.0.1:3010",
          origin: "http://127.0.0.1:3010",
        },
        body: JSON.stringify({ code: m1.inviteCode, name: "새참석자", roleLabel: "역".repeat(41) }),
      }));
      assert.equal(joinBadRole.status, 422);
    } finally {
      console.log = realLog;
      await (g[runtimeKey] as { db?: { close(): void } } | undefined)?.db?.close?.();
      if (prevRuntime === undefined) delete g[runtimeKey];
      else g[runtimeKey] = prevRuntime;
      if (prevAdminToken === undefined) delete g[adminKey];
      else g[adminKey] = prevAdminToken;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
