// 역할 톤 배정(src/ui/role.ts)과 역할 부품(src/ui/kit/RoleToken·RoleCard·QuoteCard)의 상태별 렌더.
// 부품은 react-dom/server로 그려 문자열을 본다. CSS 모듈은 클래스 이름을 그대로 돌려주는 가짜 모듈로 바꾼다(아래 register).
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ROLE_TEXT } from "@/ui/labels";
import { ROLE_TONE_COUNT, roleInitial, rolePerson, roleTone } from "@/ui/role";

registerHooks({
  load(url, context, next) {
    if (url.endsWith(".module.css")) return { format: "module", shortCircuit: true, source: "export default new Proxy({}, { get: (_, k) => typeof k === 'string' ? k : undefined });" };
    return next(url, context);
  },
});

const kit = async () => ({
  ...(await import("@/ui/kit/RoleCard")),
  ...(await import("@/ui/kit/RoleToken")),
  ...(await import("@/ui/kit/QuoteCard")),
});

const people = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"].map((id) => ({ id }));

test("roleTone: 참석자 순서대로 1부터 배정하고 7명째부터 되풀이한다", () => {
  assert.equal(ROLE_TONE_COUNT, 6);
  assert.deepEqual(people.map((p) => roleTone(people, p.id)), [1, 2, 3, 4, 5, 6, 1, 2]);
});

test("roleTone: 순서는 뷰가 준 순서 그대로(같은 회의에서 화면마다 같다), 목록에 없는 사람은 6", () => {
  const reordered = [people[2], people[0], people[1]];
  assert.equal(roleTone(reordered, "p3"), 1, "정렬하지 않는다");
  // 문서화한 한계(ui-rules 10절): 뷰가 뺀 참석자를 순서에서 제외하므로 그 뒤 사람의 색이 다시 배정된다. 추가는 끝이라 유지.
  assert.equal(roleTone(people.filter((p) => p.id !== "p2"), "p3"), 2, "p2를 빼면 p3은 3 → 2");
  assert.equal(roleTone([...people, { id: "p9" }], "p3"), 3, "끝에 더해도 기존 색은 그대로");
  assert.equal(roleTone(people, "gone"), 6);
  assert.equal(roleTone([], "p1"), 6);
});

test("roleInitial(main 규칙 그대로): 역할의 첫 한글, 없으면 첫 글자 대문자, 역할이 없으면 이름", () => {
  assert.deepEqual(["디자인", "백엔드", "CS 운영", "기획(PM)", "QA", ""].map((r) => roleInitial(r, "보라")), ["디", "백", "운", "기", "Q", "보"]);
});

test("rolePerson: 뷰의 참석자 순서로 톤, 합성 참석자 표시, 빠진 사람", () => {
  const view = {
    participants: [{ id: "a", name: "가람", roleLabel: "기획" }, { id: "b", name: "나래", roleLabel: "디자인" }],
    demo: { syntheticParticipantIds: ["b"], aiReplayed: true as const, expiresAt: "2026-12-08T00:00:00Z" },
  } as never;
  assert.deepEqual(rolePerson(view, "b"), { id: "b", name: "나래", roleLabel: "디자인", initial: "디", tone: 2, synthetic: true });
  assert.equal(rolePerson(view, "a").synthetic, false);
  assert.equal(rolePerson({ participants: [], demo: null } as never, "x").name, "알 수 없음");
});

const SECRET = "비공개-표식-7f3a";
const base = { tone: 2 as const, initial: "디", roleLabel: "디자인", name: "나래" };

test("RoleCard locked: 본문(children)을 그리지 않고 고정된 장식 줄 3개와 '비공개로 냈음'만 그린다", async () => {
  const { RoleCard } = await kit();
  const short = renderToStaticMarkup(h(RoleCard, { ...base, state: "locked" }, h("p", null, SECRET)));
  const long = renderToStaticMarkup(h(RoleCard, { ...base, state: "locked" }, h("p", null, `${SECRET} `.repeat(80))));
  assert.ok(!short.includes(SECRET) && !long.includes(SECRET), "남의 내용은 DOM에 없다");
  assert.equal(short, long, "장식 줄의 길이·개수가 내용에서 나오지 않는다(내용이 달라도 같은 모양)");
  assert.equal(renderToStaticMarkup(h(RoleCard, { ...base, state: "locked" })), short, "내용이 없어도 같은 모양");
  assert.equal((short.match(/<span><\/span>/g) ?? []).length, 3, "장식 줄 3개");
  assert.match(short, /class="lines" aria-hidden="true"/, "장식은 보조기기에 숨긴다");
  assert.ok(short.includes(ROLE_TEXT.locked));
  assert.match(short, /data-state="locked"/);
});

test("RoleCard pending: 본문을 그리지 않고 '아직'만", async () => {
  const { RoleCard } = await kit();
  const html = renderToStaticMarkup(h(RoleCard, { ...base, state: "pending" }, h("p", null, SECRET)));
  assert.ok(!html.includes(SECRET));
  assert.ok(html.includes(`>${ROLE_TEXT.pending}<`));
  assert.ok(!html.includes(ROLE_TEXT.locked));
});

test("RoleCard revealed·mine: 본문을 그린다. mine은 '나', 가상 참석자는 '체험 예시'", async () => {
  const { RoleCard } = await kit();
  const revealed = renderToStaticMarkup(h(RoleCard, { ...base, state: "revealed", synthetic: true }, h("p", null, SECRET)));
  assert.ok(revealed.includes(SECRET));
  assert.ok(revealed.includes("체험 예시"));
  assert.ok(!revealed.includes(ROLE_TEXT.locked), "revealed는 기본 상태 줄이 없다");
  const mine = renderToStaticMarkup(h(RoleCard, { ...base, state: "mine", footer: ROLE_TEXT.locked }, h("p", null, SECRET)));
  assert.ok(mine.includes(SECRET));
  assert.ok(mine.includes(ROLE_TEXT.me));
  assert.ok(mine.includes(ROLE_TEXT.locked), "바닥 슬롯을 넘기면 그것을 쓴다");
  assert.match(mine, /^<li /, "기본은 RoleCardRow(ul) 안의 li");
});

test("RoleCard 머리: 토큰(장식)·역할·이름, 역할 톤 속성", async () => {
  const { RoleCard } = await kit();
  const html = renderToStaticMarkup(h(RoleCard, { ...base, state: "pending", as: "div" }));
  assert.match(html, /^<div /);
  assert.match(html, /data-role-tone="2"/);
  assert.match(html, /<span class="token md" data-role-tone="2" aria-hidden="true">디<\/span>/, "옆에 역할·이름이 있으니 토큰은 장식");
  assert.ok(html.includes(">디자인<") && html.includes("나래"));
});

test("RoleCard locked: footer·mark는 모든 상태에서 그려진다(그래서 쓰는 쪽이 내용을 넣지 않는다), 기본 상태 줄을 대신한다", async () => {
  const { RoleCard } = await kit();
  const html = renderToStaticMarkup(h(RoleCard, { ...base, state: "locked", footer: "바닥", mark: h("em", null, "표시") }));
  assert.ok(html.includes(">바닥<") && html.includes(">표시<"));
  assert.ok(!html.includes(ROLE_TEXT.locked), "footer를 넘기면 기본 상태 줄 대신 그것");
});

test("QuoteCard 접기·펼치기 이름: 카드마다 다르고 보이는 글자를 포함한다", () => {
  assert.equal(ROLE_TEXT.quoteToggle(ROLE_TEXT.tokenLabel("백엔드", "다온"), false), "백엔드 · 다온 인용 펼치기");
  assert.equal(ROLE_TEXT.quoteToggle(ROLE_TEXT.tokenLabel("", "다온"), true), "다온 인용 접기");
  assert.ok(ROLE_TEXT.quoteToggle("x", false).endsWith(ROLE_TEXT.quoteExpand) && ROLE_TEXT.quoteToggle("x", true).endsWith(ROLE_TEXT.quoteCollapse));
});

test("RoleToken: label이 있으면 '역할 · 이름'으로 읽히는 그림, 크기 sm·md", async () => {
  const { RoleToken } = await kit();
  const labeled = renderToStaticMarkup(h(RoleToken, { tone: 5, initial: "운", size: "sm", label: ROLE_TEXT.tokenLabel("CS 운영", "라온") }));
  assert.equal(labeled, '<span class="token sm" data-role-tone="5" role="img" aria-label="CS 운영 · 라온">운</span>');
  assert.equal(ROLE_TEXT.tokenLabel("", "라온"), "라온");
});

test("RoleCardRow: 목록(ul)과 이름, 줄 전체 클래스", async () => {
  const { RoleCardRow, RoleCard } = await kit();
  const html = renderToStaticMarkup(h(RoleCardRow, { label: "역할별 답", className: "enter-rise", children: h(RoleCard, { ...base, state: "pending" }) }));
  assert.match(html, /<ul class="row enter-rise" aria-label="역할별 답"><li /);
});

test("RoleToken hollow·RoleCard wide·RoleCardRow columns(2~4, 기본 4는 변수 없음)", async () => {
  const { RoleToken, RoleCard, RoleCardRow } = await kit();
  assert.match(renderToStaticMarkup(h(RoleToken, { tone: 2, initial: "디", size: "sm", hollow: true })), /class="token sm hollow"/);
  assert.match(renderToStaticMarkup(h(RoleCard, { ...base, state: "mine", wide: true })), /class="card wide"/);
  const row = (columns?: number) => renderToStaticMarkup(h(RoleCardRow, { columns, children: h(RoleCard, { ...base, state: "pending" }) }));
  assert.doesNotMatch(row(), /--role-cols/);
  assert.match(row(3), /style="--role-cols:3"/);
  assert.match(row(1), /--role-cols:2/, "1장이어도 2열(한 장이 줄 전체로 늘어나지 않게)");
  assert.doesNotMatch(row(7), /--role-cols/, "4를 넘으면 4열");
});

test("QuoteCard: 윗줄 메타(역할 · 이름 · 출처 종류)와 인용문", async () => {
  const { QuoteCard } = await kit();
  const html = renderToStaticMarkup(h(QuoteCard, { tone: 3, roleLabel: "백엔드", name: "다온", source: "card", children: "승인 응답은 30초까지" }));
  assert.ok(html.includes("백엔드 · 다온") && html.includes(ROLE_TEXT.quoteSource.card));
  assert.match(html, /<blockquote [^>]*class="text clamped"[^>]*>승인 응답은 30초까지<\/blockquote>/, "처음에는 4줄에서 접힌 상태");
  assert.match(html, /data-role-tone="3"/);
  const answer = renderToStaticMarkup(h(QuoteCard, { tone: 1, roleLabel: "", name: "가람", source: "answer", children: "x" }));
  assert.ok(answer.includes(">가람<") && answer.includes(ROLE_TEXT.quoteSource.answer));
});
