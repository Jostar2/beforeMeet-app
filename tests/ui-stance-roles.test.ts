// 내 입장 탭 머리와 역할 카드 줄(src/ui/workspace/stance/StanceRoles.tsx)의 상태별 렌더.
// react-dom/server로 그려 문자열을 본다. CSS 모듈은 클래스 이름을 그대로 돌려주는 가짜 모듈로 바꾼다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MeetingView } from "@/domain/view-types";
import { ROLE_TEXT, STANCE_CARD_TEXT } from "@/ui/labels";

registerHooks({
  load(url, context, next) {
    if (url.endsWith(".module.css")) return { format: "module", shortCircuit: true, source: "export default new Proxy({}, { get: (_, k) => typeof k === 'string' ? k : undefined });" };
    return next(url, context);
  },
});

const T = "2026-12-07T00:00:00.000Z";
const person = (id: string, name: string, roleLabel: string, submitted: boolean) => ({ id, name, roleLabel, submittedAt: submitted ? T : null });
const card = (id: string, participantId: string, text: string) => ({ id, participantId, agendaId: "a1", kind: "position", text, status: "shared", createdAt: T });

/** StanceRoles가 읽는 칸만 채운 뷰(나머지는 쓰지 않는다). */
function viewOf(opts: { meSubmitted: boolean; others: { submitted: boolean; cards: number }[] }): MeetingView {
  const names = [["p1", "가람", "개발"], ["p2", "나래", "디자인"], ["p3", "다온", "고객지원"]] as const;
  const others = opts.others.map((o, i) => person(names[i][0], names[i][1], names[i][2], o.submitted));
  const shared = opts.meSubmitted ? opts.others.flatMap((o, i) => Array.from({ length: o.cards }, (_, k) => card(`c${i}${k}`, names[i][0], `${names[i][1]}의 입장 ${k + 1}`))) : [];
  return {
    me: { participantId: "me", submitted: opts.meSubmitted },
    participants: [...others, person("me", "나", "기획", opts.meSubmitted)],
    myCards: [],
    sharedCards: shared,
    agenda: [{ id: "a1", question: "안건" }],
  } as unknown as MeetingView;
}

const render = async (view: MeetingView) => {
  const { StanceRoles } = await import("@/ui/workspace/stance/StanceRoles");
  return renderToStaticMarkup(h(StanceRoles, { view }));
};
const states = (html: string) => Array.from(html.matchAll(/data-state="(\w+)"/g), (m) => m[1]);

test("탭 머리: 큰 문장 하나(h2)이고 제출 수는 쓰지 않는다(단계 줄이 말한다)", async () => {
  const html = await render(viewOf({ meSubmitted: false, others: [{ submitted: true, cards: 1 }, { submitted: false, cards: 0 }, { submitted: false, cards: 0 }] }));
  assert.equal((html.match(/<h2/g) ?? []).length, 1);
  assert.match(html, new RegExp(STANCE_CARD_TEXT.headBefore));
  assert.doesNotMatch(html, /\d+\/\d+/, "n/m 수 없음");
  assert.deepEqual(states(html), ["locked", "pending", "pending", "mine"]);
  assert.match(html, new RegExp(STANCE_CARD_TEXT.subBefore.slice(0, 20)), "먼저 낸 사람이 있으면 왜 잠겼는지 한 줄");
});

test("내가 낸 뒤 공유 카드가 없는 사람은 잠김이 아니라 '제출함 · 공유한 카드 없음'", async () => {
  const html = await render(viewOf({ meSubmitted: true, others: [{ submitted: true, cards: 2 }, { submitted: true, cards: 0 }, { submitted: false, cards: 0 }] }));
  assert.deepEqual(states(html), ["revealed", "pending", "pending", "mine"]);
  assert.ok(html.includes(STANCE_CARD_TEXT.othersNone));
  assert.ok(!html.includes(ROLE_TEXT.locked), "낸 뒤에는 '비공개로 냈음'이 없다");
  assert.match(html, new RegExp(STANCE_CARD_TEXT.headMine));
});

test("나만 냈으면 '낸 사람의 입장이 보입니다'가 아니라 나만 냈다는 문장과 다음에 일어날 일", async () => {
  const html = await render(viewOf({ meSubmitted: true, others: [{ submitted: false, cards: 0 }, { submitted: false, cards: 0 }, { submitted: false, cards: 0 }] }));
  assert.match(html, new RegExp(STANCE_CARD_TEXT.headMineAlone));
  assert.ok(html.includes(STANCE_CARD_TEXT.subMineAlone));
  assert.ok(!html.includes(STANCE_CARD_TEXT.headMine));
});

test("모두 냈으면 설명 줄 없이 '모두 냈습니다'", async () => {
  const html = await render(viewOf({ meSubmitted: true, others: [{ submitted: true, cards: 1 }, { submitted: true, cards: 1 }, { submitted: true, cards: 1 }] }));
  assert.match(html, new RegExp(STANCE_CARD_TEXT.headAll));
  assert.deepEqual(states(html), ["revealed", "revealed", "revealed", "mine"]);
  assert.ok(!html.includes(STANCE_CARD_TEXT.subMine));
});
