import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { makeTestCtx } from "./helpers";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { exportMeetingBundle, importMeetingBundle, importPrecedents } from "@/server/backup";
import { computeDraftBrief } from "@/server/brief-input";
import { getPrecedent, listPrecedents } from "@/server/casebook";
import { getMeetingView } from "@/server/view";
import { DomainError } from "@/domain/errors";
import { insert, list } from "@/server/repo";

test("회의 JSON 내보내기·복원: 사적 원문은 제외하고 공유 산출물·결정·브리프를 새 ID와 새 링크로 무손실 복원한다", () => {
  const ctx = makeTestCtx();
  const created = createMeeting(ctx, {
    title: "백업 검증 회의",
    scheduledAt: "2026-12-01T01:00:00.000Z",
    goal: "결제 타임아웃 확정",
    nonGoals: null,
    successCriteria: "장애율 0.1% 미만",
    organizer: { name: "가람", roleLabel: "PM" },
    participants: [{ name: "나래", roleLabel: "백엔드" }],
    agenda: [{ question: "타임아웃을 몇 초로 할까?", context: "외부 PG 연동", ownerIndex: 0, reversibility: "two-way" }],
  });

  const [org, dev] = created.participants.map((p) => resolveActor(ctx, p.token));
  const agendaId = list(ctx.db, "agenda", { meetingId: created.meetingId })[0].id;
  const run = (who: typeof org, cmd: Record<string, unknown>) => dispatch(ctx, who, parseCommand(cmd));

  // 사적 데이터(초안 카드, 미제출 자료)와 공유 데이터를 함께 만든다.
  run(org, { type: "add-artifact", name: "secret.md", kind: "doc", content: "PRIVATE_ARTIFACT_BODY" });
  run(org, { type: "create-card", agendaId: null, kind: "goal", text: "결제 안정성 확보" });
  run(org, { type: "create-card", agendaId, kind: "constraint", text: "타임아웃 25초" });
  run(org, { type: "submit-stance" });

  run(dev, { type: "create-card", agendaId: null, kind: "goal", text: "결제 안정성" });
  run(dev, { type: "create-card", agendaId, kind: "constraint", text: "타임아웃 60초" });
  const withdrawn = run(dev, { type: "create-card", agendaId, kind: "assumption", text: "PRIVATE_WITHDRAWN_CARD" }).result as { cardId: string };
  run(dev, { type: "withdraw-card", cardId: withdrawn.cardId });
  run(dev, { type: "submit-stance" });

  // 정렬 항목 수락 → 결정 저장·승인 → 브리프 게시
  const cards = list(ctx.db, "cards", { meetingId: created.meetingId, status: "shared" }).filter((c) => c.agendaId === agendaId);
  insert(ctx.db, "alignments", {
    id: "aln_backup_1", meetingId: created.meetingId, agendaId, bucket: "decide", category: "constraint",
    summary: "25초 대 60초 충돌", participantIds: [org.participantId, dev.participantId],
    citations: cards.map((c) => ({ type: "card" as const, id: c.id, revision: c.revision })),
    route: "decide", inform: null, origin: "ai", aiRunId: null, status: "accepted", confidence: "normal",
    note: null, declineReason: null, evidenceChanged: false, createdAt: ctx.now(), acceptedBy: org.participantId, acceptedAt: ctx.now(),
  });
  const saved = run(org, {
    type: "save-decision", agendaId, decisionId: null, expectedRevision: null, divergenceIds: ["aln_backup_1"],
    statement: "타임아웃 30초", rationale: "재시도 여유 확보", dissent: null, consequences: null,
    confirmation: "모니터링", reviewAt: null, appliesWhen: null, supersedes: null,
  }).result as { decisionId: string };
  run(org, { type: "approve-decision", decisionId: saved.decisionId, expectedRevision: 1 });
  const draftBrief = computeDraftBrief(ctx.db, created.meetingId);
  run(org, { type: "publish-brief", organizerNote: "확정 브리프", expectedInputHash: draftBrief.inputHash });

  // 일반 참석자는 내보낼 수 없다
  assert.throws(() => exportMeetingBundle(ctx, dev), (e: unknown) => e instanceof DomainError && e.code === "forbidden");

  const bundle = exportMeetingBundle(ctx, org);
  const rawJson = JSON.stringify(bundle);
  assert.equal(rawJson.includes("PRIVATE_"), false, "사적 원문·철회 카드는 백업에 절대 포함되지 않는다");

  // 새 DB로 복원(같은 DB에 두 번 복원해도 ID 충돌이 없어야 한다)
  const restored1 = importMeetingBundle(ctx, JSON.parse(rawJson));
  const restored2 = importMeetingBundle(ctx, JSON.parse(rawJson));
  assert.notEqual(restored1.meetingId, created.meetingId);
  assert.notEqual(restored1.meetingId, restored2.meetingId);
  assert.ok(restored1.organizerToken);

  const restoredOrg = resolveActor(ctx, restored1.organizerToken!);
  const view = getMeetingView(ctx, restoredOrg);
  assert.equal(view.meeting.title, "백업 검증 회의");
  assert.equal(view.participants.length, 2);
  assert.equal(view.decisions.length, 1);
  assert.equal(view.decisions[0].status, "approved");
  assert.ok(view.decisions[0].precedentCode);
  assert.equal(view.brief.published?.organizerNote, "확정 브리프");
});

test("판례 JSON 내보내기·가져오기: PrecedentDetail 포맷을 검증해 복원하고 여는 사람 회의에 자동 연결한다", () => {
  const srcCtx = makeTestCtx();
  const m = createMeeting(srcCtx, {
    title: "원본 회의", scheduledAt: null, goal: "목표", nonGoals: null, successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "나래", roleLabel: "개발" }],
    agenda: [{ question: "배포 주기는?", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  const [org] = m.participants.map((p) => resolveActor(srcCtx, p.token));
  const agendaId = list(srcCtx.db, "agenda", { meetingId: m.meetingId })[0].id;
  dispatch(srcCtx, org, parseCommand({ type: "create-card", agendaId: null, kind: "goal", text: "목표" }));
  dispatch(srcCtx, org, parseCommand({ type: "submit-stance" }));
  const dec = dispatch(srcCtx, org, parseCommand({
    type: "save-decision", agendaId, decisionId: null, expectedRevision: null, divergenceIds: [],
    statement: "매주 수요일 배포", rationale: "안정적 릴리스", dissent: null, consequences: null,
    confirmation: null, reviewAt: "2027-01-15", appliesWhen: null, supersedes: null,
  })).result as { decisionId: string };
  dispatch(srcCtx, org, parseCommand({ type: "add-action", decisionId: dec.decisionId, assigneeId: org.participantId, text: "배포 캘린더 등록" }));
  const approved = dispatch(srcCtx, org, parseCommand({ type: "approve-decision", decisionId: dec.decisionId, expectedRevision: 1 })).result as { code: string };
  const exportedDetail = getPrecedent(srcCtx.db, approved.code);

  // 다른 서버(새 DB)의 회의 여는 사람이 JSON을 가져온다
  const dstCtx = makeTestCtx();
  const m2 = createMeeting(dstCtx, {
    title: "새 회의", scheduledAt: null, goal: "새 목표", nonGoals: null, successCriteria: null,
    organizer: { name: "하늘", roleLabel: "리드" }, participants: [],
    agenda: [{ question: "이번 주 배포는?", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  const [dstOrg] = m2.participants.map((p) => resolveActor(dstCtx, p.token));
  dispatch(dstCtx, dstOrg, parseCommand({ type: "create-card", agendaId: null, kind: "goal", text: "목표" }));
  dispatch(dstCtx, dstOrg, parseCommand({ type: "submit-stance" }));

  const imported = importPrecedents(dstCtx, JSON.parse(JSON.stringify(exportedDetail)), dstOrg);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].code, "BM-0001");
  assert.equal(imported[0].linkedToMeetingId, m2.meetingId);

  const items = listPrecedents(dstCtx.db);
  assert.equal(items.length, 1);
  assert.equal(items[0].statement, "매주 수요일 배포");
  assert.equal(items[0].actionsTotal, 1);

  const view = getMeetingView(dstCtx, dstOrg);
  assert.equal(view.precedentLinks.some((l) => l.code === "BM-0001"), true, "가져온 판례가 현재 회의에 자동 연결된다");

  // 손상된 JSON 거부
  assert.throws(() => importPrecedents(dstCtx, { snapshot: { broken: true } }, dstOrg), (e: unknown) => e instanceof DomainError && e.code === "invalid");
  assert.throws(() => importMeetingBundle(dstCtx, { format: "wrong" }), (e: unknown) => e instanceof DomainError && e.code === "invalid");
});

test("운영 백업(scripts/backup-sqlite.mjs): 사본에서 작업물·붙여넣기 원문을 비우고 VACUUM하며 원본 DB는 그대로 둔다", () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-backup-"));
  try {
    const ctx = makeTestCtx({ path: join(dir, "beforemeet.sqlite") });
    const created = createMeeting(ctx, {
      title: "운영 백업 회의", scheduledAt: null, goal: "출시 범위 결정", nonGoals: null, successCriteria: null,
      organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "나래", roleLabel: "개발" }],
      agenda: [{ question: "결제를 포함할까요?", context: null, ownerIndex: 0, reversibility: "two-way" }],
    });
    const [org, dev] = created.participants.map((p) => resolveActor(ctx, p.token));
    const agendaId = list(ctx.db, "agenda", { meetingId: created.meetingId })[0].id;
    const run = (who: typeof org, cmd: Record<string, unknown>) => dispatch(ctx, who, parseCommand(cmd));
    // 아직 제출하지 않은 참석자의 원문(백업 시점에는 원본 DB에 남아 있다)
    run(dev, { type: "add-artifact", name: "draft.md", kind: "doc", content: "DRAFT_ARTIFACT_BODY_9q1\n둘째 줄" });
    run(dev, { type: "add-paste", agendaId, label: "메모", content: "DRAFT_PASTE_BODY_4k7" });
    // 제출한 참석자의 공유 카드는 백업에 남아야 한다(대조군)
    run(org, { type: "create-card", agendaId: null, kind: "goal", text: "SHARED_GOAL_CARD_m2x" });
    run(org, { type: "submit-stance" });

    const dest = join(dir, "backups", "snap.sqlite");
    execFileSync(process.execPath, ["scripts/backup-sqlite.mjs", dest], { env: { ...process.env, BM_DATA_DIR: dir }, stdio: "pipe" });

    const bytes = readFileSync(dest);
    for (const marker of ["DRAFT_ARTIFACT_BODY_9q1", "DRAFT_PASTE_BODY_4k7"]) {
      assert.equal(bytes.includes(Buffer.from(marker)), false, `백업 파일 바이트에 ${marker}가 남았다`);
    }
    assert.ok(bytes.includes(Buffer.from("SHARED_GOAL_CARD_m2x")), "공유 카드는 백업에 남는다(검사 대조군)");
    assert.equal(statSync(dest).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(join(dir, "backups")), ["snap.sqlite"], "임시 파일·저널이 남지 않는다");

    const copy = new DatabaseSync(dest, { readOnly: true });
    try {
      const art = copy.prepare("SELECT name, content, sha256, lineCount, purgedAt FROM artifacts").get() as { name: string; content: string; sha256: string; lineCount: number; purgedAt: string | null };
      assert.equal(art.name, "draft.md");
      assert.equal(art.content, "");
      assert.equal(art.lineCount, 2, "메타데이터는 남긴다");
      assert.ok(art.purgedAt, "복원하면 '원문 지움'으로 보이도록 purgedAt을 채운다");
      const paste = copy.prepare("SELECT content, charCount, purgedAt FROM pastes").get() as { content: string | null; charCount: number; purgedAt: string | null };
      assert.equal(paste.content, null);
      assert.equal(paste.charCount, "DRAFT_PASTE_BODY_4k7".length);
      assert.ok(paste.purgedAt);
      assert.equal((copy.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check, "ok");
    } finally { copy.close(); }

    // 원본은 그대로: 제출 전 참석자는 계속 자기 원문으로 작업한다.
    assert.equal(list(ctx.db, "artifacts")[0].content, "DRAFT_ARTIFACT_BODY_9q1\n둘째 줄");
    assert.equal(list(ctx.db, "artifacts")[0].purgedAt, null);
    assert.equal(list(ctx.db, "pastes")[0].content, "DRAFT_PASTE_BODY_4k7");
    ctx.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
