#!/usr/bin/env node
// 화면 규칙 감사(docs/spec/ui-rules.md 9절). 테스트 모드 서버에 합성 회의(created·submitted·cases-open·triaged·approved)를 만들고
// 주요 화면(공개 전 현황·잠긴 사례, 갈린 사례를 펼친 답 표 포함)을 1280·390px에서 열어 글자 크기·굵기 종류, Label 수, 첫 화면 버튼 수, 상자 중첩, 같은 이름 버튼, 페이지 높이,
// 가만히 있을 때 도는 무한 반복 애니메이션(로딩 표시 제외), hover에서 본체를 움직이거나 그림자를 바꾸는 규칙을 잰다.
// 결과(JSON, 전체 페이지 jpeg)는 ui-audit/results/<ISO>/에 둔다. 기준을 하나라도 넘으면 exit 1.
//
// 사용: npm run ui:audit -- [--screens org-approved,new] [--no-build] [--dist .next-audit] [--port 3390] [--out ui-audit/results] [--rea]
//   --screens  쉼표로 나눈 화면 이름 접두(예: org-approved-brief, par-, empty). 없으면 전체.
//   --no-build 이미 있는 .next-audit 빌드를 쓴다(없으면 빌드한다).
//   --dist     빌드 폴더(기본 .next-audit, .next-<이름> 꼴만).
//   --port     감사용 서버 포트(기본 3390, BM_E2E_PORT가 있으면 그 값 + 370: 3020→3390, 3021→3391). 이미 쓰이고 있으면 멈춘다(다른 서버에 붙지 않게).
//   --out      결과 상위 폴더(기본 ui-audit/results).
//   --rea      REA(rea inspect-web-page)가 있으면 화면마다 접근성 트리 요약을 붙인다.
//
// 씨앗 단계: created·submitted·cases-open·triaged·approved.
// 서버: BM_DIST_DIR=.next-audit BM_ADMIN=1 BM_TEST_MODE=1 BM_AI_TRANSPORT=fixture BM_DATA_DIR=<임시 폴더> next start.
// 실제 게이트웨이·실제 데이터(.data/)는 쓰지 않는다. 끝나면 서버를 끄고 임시 폴더를 지운다.
// 씨앗: scripts/seed-demo.ts를 자식 프로세스로 돌려 출력 JSON(참석자별 링크)을 받는다.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let DIST = ".next-audit"; // --dist로 바꾼다(여러 사람이 동시에 돌릴 때 빌드가 겹치지 않게).

// ── 옵션 ──────────────────────────────────────────────────
// 여러 작업 사본에서 함께 돌릴 때 e2e 포트(BM_E2E_PORT, playwright.config.ts)에 맞춰 감사 포트도 나눈다.
// e2e와 같은 포트를 쓰지 않도록 370을 더한다(기본 e2e 3020 → 감사 3390, 지금까지의 기본값과 같다).
function defaultPort() {
  const raw = process.env.BM_E2E_PORT;
  if (!raw) return 3390;
  const e2e = Number(raw);
  if (!Number.isInteger(e2e) || e2e < 1024 || e2e > 65535 - 370) throw new Error(`BM_E2E_PORT는 1024~${65535 - 370} 정수여야 합니다: ${raw}`);
  return e2e + 370;
}

function parseArgs(argv) {
  const o = { screens: null, build: true, port: null, out: "ui-audit/results", rea: false, dist: ".next-audit" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} 뒤에 값이 필요합니다.`);
      return v;
    };
    if (a === "--screens") o.screens = val().split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--no-build") o.build = false;
    else if (a === "--port") o.port = Number(val());
    else if (a === "--out") o.out = val();
    else if (a === "--rea") o.rea = true;
    else if (a === "--dist") o.dist = val();
    else if (a === "--help" || a === "-h") { console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 16).map((l) => l.replace(/^\/\/ ?/, "")).join("\n")); process.exit(0); }
    else throw new Error(`알 수 없는 옵션: ${a}`);
  }
  if (!/^\.next-[A-Za-z0-9_-]+$/.test(o.dist)) throw new Error("--dist는 .next-<이름> 꼴이어야 합니다(.next는 npm run start가 쓴다).");
  if (o.port === null) o.port = defaultPort(); // --port가 있으면 BM_E2E_PORT는 보지 않는다
  if (!Number.isInteger(o.port) || o.port < 1024 || o.port > 65535) throw new Error("--port는 1024~65535 정수여야 합니다.");
  return o;
}

// ── 기준(ui-rules.md 2·4·5·6·1절) ─────────────────────────
const RULES = {
  // E4 6차(애플 기준): 꼬리표 12 · 메타 13 · 보조 14 · 본문 17 · 구역 제목 21 · 구역 머리 28(390 24) · 화면 제목 32(390 28)
  // · 큰 제목 56(390 32) · 홈 맨 위 64(390 40). 16은 좁은 화면 입력칸(iOS 확대 방지)만.
  allowedSizes: [12, 13, 14, 16, 17, 21, 24, 28, 32, 40, 56, 64],
  maxSizeKinds: 7,
  allowedWeights: [400, 600, 700], // 700은 화면·섹션 제목, 첫 사용 핵심 문장, 핵심 수치, 결정 문장
  maxWeightKinds: 3,
  labelsInFold: 8, // 1280 첫 화면
  labelsTotal: 20, // 1280 화면 전체
  buttonsInFold: 6, // 1280 첫 화면, 탭 제외
  maxBoxDepth: 4, // Consumer Apple Craft v4.2: .app-frame > .split-card-shell > .split-tray > .stance-tile
  maxSameName: 2, // 1280 같은 이름 버튼
  heightScreens: { 1280: 1.65, 390: 3.15 }, // 부상 .app-frame 여백 반영(내 입장·사례·브리프만)
  heightTabs: ["stance", "cases", "brief"],
};
const VIEWPORTS = [
  { w: 1280, h: 860, dpr: 1, clip: 2000 },
  { w: 390, h: 844, dpr: 2, clip: 1600 },
];

// ── 화면 목록(재설계/50_REA_UI/r2_scripts/drive.mjs와 같은 이름) ──
const ORG_TABS = ["overview", "stance", "cases", "triage", "align", "brief", "decisions"];
const PAR_TABS = ["overview", "stance", "cases", "align", "brief", "decisions"];
const tabPath = (link, t) => (t === "overview" ? link : `${link}?tab=${t}`);

// 갈린 지점이 걸린 사례 행(요지 한 줄 "갈린 지점 n · …")을 모두 펼친다(펼친 요지 목록과 답 표의 갈림 칸까지 잰다).
async function expandSplitCases(page) {
  const rows = page.getByRole("list", { name: /^안건 \d+의 사례$/ }).getByRole("listitem").filter({ hasText: /갈린 지점 \d+ · / });
  for (const row of await rows.all()) {
    const toggle = row.locator("button[aria-expanded]").first();
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  }
  await page.waitForTimeout(200);
  await page.evaluate(() => window.scrollTo(0, 0));
}

// 공개 전(cases-open)과 갈린 지점이 있는 공개 뒤(triaged) 화면은 글자·상자·Label·버튼 기준으로 잰다. 높이 기준은 탭 이름이
// created·submitted·approved 단계 화면에만 걸린다(cases-open은 답 양식이 펼쳐지는 단계, triaged 펼침은 일부러 연 화면이다).
const SEED_STAGES = ["created", "submitted", "cases-open", "triaged", "approved"];
// 혼자 체험 회의(POST /api/demo, 방문자 한 명): 체험 안내 n/5가 붙은 단계별 화면과 하던 체험이 저장된 홈.
const DEMO_SEED = ["demo-start", "demo-cases-open", "demo-revealed", "demo-triage", "demo-decide", "demo-done"];

function screenGroups(L) {
  const org = (s) => L[s][0].link; // 가람(PM, 여는 사람)
  const par = (s) => L[s][1].link; // 나래(디자인, 참석자)
  return [
    { who: "org", needsSeed: true, screens: [
      ...["overview", "stance"].map((t) => [`org-created-${t}`, () => tabPath(org("created"), t)]),
      ...["overview", "stance", "cases", "triage"].map((t) => [`org-submitted-${t}`, () => tabPath(org("submitted"), t)]),
      ...["overview", "cases"].map((t) => [`org-cases-open-${t}`, () => tabPath(org("cases-open"), t)]),
      ["org-triaged-cases-split", () => tabPath(org("triaged"), "cases"), expandSplitCases],
      ...ORG_TABS.map((t) => [`org-approved-${t}`, () => tabPath(org("approved"), t)]),
      ["org-home", () => "/"], ["org-casebook", () => "/casebook"], ["org-precedent", () => `/casebook/${L.code}`], ["org-settings", () => "/settings"],
    ], prime: () => SEED_STAGES.map(org) },
    { who: "par", needsSeed: true, screens: [
      ...["overview", "stance"].map((t) => [`par-created-${t}`, () => tabPath(par("created"), t)]),
      ...["overview", "stance", "cases"].map((t) => [`par-submitted-${t}`, () => tabPath(par("submitted"), t)]),
      ...["overview", "cases"].map((t) => [`par-cases-open-${t}`, () => tabPath(par("cases-open"), t)]),
      ["par-triaged-cases-split", () => tabPath(par("triaged"), "cases"), expandSplitCases],
      ...PAR_TABS.map((t) => [`par-approved-${t}`, () => tabPath(par("approved"), t)]),
      ["par-home", () => "/"], ["par-casebook", () => "/casebook"], ["par-precedent", () => `/casebook/${L.code}`],
    ], prime: () => SEED_STAGES.map(par) },
    { who: "demo", needsSeed: false, needsDemo: true, screens: [
      ["demo-start-overview", () => L.demo["demo-start"]],
      ["demo-start-stance", () => tabPath(L.demo["demo-start"], "stance")],
      ["demo-cases-open-cases", () => tabPath(L.demo["demo-cases-open"], "cases")],
      ["demo-revealed-cases", () => tabPath(L.demo["demo-revealed"], "cases")],
      ["demo-triage-triage", () => tabPath(L.demo["demo-triage"], "triage")],
      ["demo-decide-brief", () => tabPath(L.demo["demo-decide"], "brief")],
      ["demo-decide-decisions", () => tabPath(L.demo["demo-decide"], "decisions")],
      ["demo-done-decisions", () => tabPath(L.demo["demo-done"], "decisions")],
      ["demo-home", () => "/"],
    ], prime: () => DEMO_SEED.map((s) => L.demo[s]) },
    { who: "new", needsSeed: false, screens: [["empty-home", () => "/"], ["new", () => "/new"], ["new-form", () => "/new", async (page) => { await page.getByRole("button", { name: "자료 없이 직접 작성" }).click(); await page.locator("#title").waitFor(); await page.evaluate(() => window.scrollTo(0, 0)); }], ["empty-casebook", () => "/casebook"]], prime: () => [] },
  ];
}
const blankLinks = () => ({ ...Object.fromEntries(SEED_STAGES.map((s) => [s, [{}, {}]])), demo: Object.fromEntries(DEMO_SEED.map((s) => [s, "/"])) });
const ALL_SCREEN_NAMES = screenGroups(blankLinks()).flatMap((g) => g.screens.map(([n]) => n));
const pick = (name, prefixes) => !prefixes || prefixes.some((p) => name === p || name.startsWith(p));

// ── 브라우저 안 측정(재설계/50_REA_UI/r2_scripts/measure.js를 옮기고 기준 판정에 필요한 값을 더함) ──
// 상자: 보이는 테두리 3변 이상, 그림자, 또는 부모와 다른 배경 + 모서리 4px 이상(button·input·a·span 제외, 40×24 미만 제외).
// Label: Label 모듈(.label·.state), 옛 모듈 이름(Badge·StatusLozenge), 또는 생김새(높이 26 이하, 모서리 3 이상, 배경·테두리 있는 14자 이하 span).
//   Counter(탭 숫자)와 RoleToken(역할 머리글자 원)은 Label이 아니라 뺀다. OriginTag·CitationChip은 이제 상자 없는 글자라 생김새에 걸리지 않으면 세지 않는다.
// 버튼(탭 제외): button·role=button·버튼 모양 링크. 탭, 열린 메뉴 항목, 글자 모양 트리거(List 행 제목, Collapsible 줄, CitationChip)와
//   면·테두리 없이 화살표와 글자로 된 펼침 트리거(aria-expanded)는 뺀다.
//   뺀 트리거 수는 textTriggersInFold로 따로 남긴다. 같은 이름 버튼 검사에는 탭만 빼고 모두 넣는다.
function measurePage(clipH) {
  const vw = innerWidth, vh = innerHeight;
  const mods = (el) => {
    const c = typeof el.className === "string" ? el.className : (el.className && el.className.baseVal) || "";
    return c.split(/\s+/).map((x) => { const m = x.match(/^(.+?)-module__[^_]+__(.+)$/); return m ? `${m[1]}.${m[2]}` : null; }).filter(Boolean);
  };
  const mod = (el) => mods(el).join(" ") || el.tagName.toLowerCase();
  const all = [...document.body.querySelectorAll("*")];
  const vis = new Map();
  const isVis = (el) => {
    if (vis.has(el)) return vis.get(el);
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    const v = r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0 && !(r.width <= 1 && r.height <= 1) && s.clip !== "rect(0px, 0px, 0px, 0px)" && s.clipPath !== "inset(50%)";
    vis.set(el, v); return v;
  };
  const tally = (m, k, w = 1) => m.set(k, (m.get(k) || 0) + w);
  const sortMap = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]);
  const inFold = (el) => { const r = el.getBoundingClientRect(); return r.top < vh && r.bottom > 0; };
  const chainOf = (el) => { const out = []; let p = el; while (p && p !== document.body && out.length < 4) { const m = mods(p); if (m.length) out.unshift(m[0]); p = p.parentElement; } return out.join(" > ") || el.tagName.toLowerCase(); };

  // 글자 크기·굵기(글자 수 가중) + 값마다 예시 3개
  const sizes = new Map(), weights = new Map(), colors = new Map(), sizeSamples = new Map(), weightSamples = new Map();
  let chars = 0;
  for (const el of all) {
    if (!isVis(el)) continue;
    if (el.closest("svg")) continue; // 워드마크·아이콘
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").replace(/\s+/g, " ").trim();
    if (!own) continue;
    const s = getComputedStyle(el); const n = own.length;
    tally(sizes, s.fontSize, n); tally(weights, s.fontWeight, n); tally(colors, s.color, n);
    chars += n;
    for (const [m, k] of [[sizeSamples, s.fontSize], [weightSamples, s.fontWeight]]) {
      const list = m.get(k) || []; if (list.length < 3) list.push(`${chainOf(el)} "${own.slice(0, 24)}"`); m.set(k, list);
    }
  }

  // 상자 중첩
  const bg = (el) => getComputedStyle(el).backgroundColor;
  const isBox = (el) => {
    if (!isVis(el)) return false;
    const s = getComputedStyle(el); const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 24) return false;
    if (["BUTTON", "INPUT", "TEXTAREA", "SELECT", "A", "SPAN"].includes(el.tagName)) return false;
    const sides = ["Top", "Right", "Bottom", "Left"].filter((k) => parseFloat(s[`border${k}Width`]) > 0 && s[`border${k}Style`] !== "none" && !/rgba\(.*, 0\)$/.test(s[`border${k}Color`])).length;
    if (sides >= 3 || s.boxShadow !== "none") return true;
    const b = s.backgroundColor;
    if (b !== "rgba(0, 0, 0, 0)" && el.parentElement && b !== bg(el.parentElement) && parseFloat(s.borderTopLeftRadius) >= 4) return true;
    return false;
  };
  let maxDepth = 0, deepest = "", boxCount = 0; const depthHist = {}; const nested = [];
  for (const el of all) {
    if (!isBox(el)) continue; boxCount++;
    let d = 1, p = el.parentElement; const chain = [mod(el)];
    while (p && p !== document.body) { if (isBox(p)) { d++; chain.unshift(mod(p)); } p = p.parentElement; }
    depthHist[d] = (depthHist[d] || 0) + 1;
    if (d > 1 && nested.length < 8) nested.push(chain.join(" > "));
    if (d > maxDepth) { maxDepth = d; deepest = chain.join(" > "); }
  }

  // 작업 버튼. 선택형 combobox는 native select와 같은 입력이므로 작업 버튼 수에서 제외한다.
  const isTab = (el) => el.getAttribute("role") === "tab";
  const isButtonLike = (el) => el.getAttribute("role") !== "combobox" && (el.tagName === "BUTTON" || el.getAttribute("role") === "button" || (el.tagName === "A" && mods(el).some((m) => /^Button\.button$/.test(m))));
  // 펼침 트리거(ui-rules 13절): 면·테두리가 없고 화살표와 글자로 된 펼침 트리거(aria-expanded)는 첫 화면 버튼 수에 세지 않는다
  // (작업공간 머리 "회의 정보", 체험 완료 띠 "지나온 단계", 결정 카드 "근거 · …" 줄). 면·테두리는 가만히 있을 때의 계산값으로 본다.
  const noSurface = (el) => {
    const s = getComputedStyle(el);
    const clear = (c) => c === "transparent" || /rgba\(.*, 0\)$/.test(c);
    return clear(s.backgroundColor) && ["Top", "Right", "Bottom", "Left"].every((k) => parseFloat(s[`border${k}Width`]) === 0 || s[`border${k}Style`] === "none" || clear(s[`border${k}Color`]));
  };
  const expandTrigger = (el) => el.hasAttribute("aria-expanded") && noSurface(el)
    && !!el.querySelector('svg[class*="lucide-chevron"], svg[class*="lucide-arrow"]') && !!(el.innerText || "").trim();
  const textTrigger = (el) => el.getAttribute("role") === "menuitem" || mods(el).some((m) => /^(List\.title|Collapsible\.toggle|CitationChip\.chip)$/.test(m)) || expandTrigger(el);
  const controls = all.filter((el) => isVis(el) && isButtonLike(el) && !isTab(el));
  const buttons = controls.filter((el) => !textTrigger(el));
  const nameOf = (b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim();
  const dup = new Map(); controls.forEach((b) => { const n = nameOf(b); if (n) tally(dup, n); });
  const tabs = all.filter((el) => isVis(el) && isTab(el));

  // Label
  const isLabelMod = (m) => /^(Label\.(label|state)|Badge\.badge|StatusLozenge\.)/.test(m) || /\.(badge|chip|tag|pill|lozenge)$/i.test(m);
  // RoleToken(역할 머리글자 원)은 상태가 아니라 사람 표식이라 Label로 세지 않는다(ui-rules 10절).
  const notLabel = (el) => mods(el).some((m) => /^(Counter\.|Tabs\.|List\.|Collapsible\.|CitationChip\.|OriginTag\.|KeyHint\.|RoleToken\.)/.test(m)) || el.classList.contains("sr-only");
  const labelsAll = all.filter((el) => {
    if (!isVis(el) || notLabel(el)) return false;
    if (mods(el).some(isLabelMod)) return true;
    if (el.tagName !== "SPAN") return false;
    const s = getComputedStyle(el); const r = el.getBoundingClientRect(); const t = (el.innerText || "").trim();
    return !!t && t.length <= 14 && r.height <= 26 && parseFloat(s.borderTopLeftRadius) >= 3 && (s.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(s.borderTopWidth) > 0);
  });
  const labels = labelsAll.filter((b) => !labelsAll.some((o) => o !== b && o.contains(b)));
  const labelTexts = new Map(); labels.forEach((b) => tally(labelTexts, (b.innerText || "").trim().slice(0, 24)));

  const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter(isVis).map((h) => `${h.tagName}:${h.innerText.trim().slice(0, 30)}`);

  // 한쪽 색 막대(ui-rules 14절, E4 5차. 검토 B6에서 구멍을 메움). 세 가지를 본다.
  // ① 테두리: 좌·우 한 변만 2px 이상이고 나머지 세 변은 1px 이하(`border: 1px … ; border-left: 3px …` 꼴 포함, 높이 16 이상).
  //    위·아래 한 변은 나머지 세 변이 0일 때만(폭 16 이상). 1px 테두리에 아래만 2px인 키 표시(KeyHint 키캡)는 막대가 아니다.
  // ② 가짜 요소(::before·::after): 폭 2~6px·높이 16 이상의 색 있는 세로 조각(타임라인 연결선 1px은 걸리지 않는다).
  // ③ inset 그림자: 가로 어긋남이 있고 흐림이 0인 `box-shadow: inset Npx 0 0 …`.
  const sideOf = (s, k) => (s[`border${k}Style`] !== "none" && !/rgba\(.*, 0\)$/.test(s[`border${k}Color`]) ? parseFloat(s[`border${k}Width`]) : 0);
  const painted = (c) => !!c && c !== "transparent" && !/rgba\(.*, 0\)$/.test(c);
  const oneSideBars = [];
  for (const el of all) {
    if (!isVis(el)) continue;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    const w = ["Top", "Right", "Bottom", "Left"].map((k) => sideOf(s, k));
    const thick = w.map((x, i) => (x >= 2 ? i : -1)).filter((i) => i >= 0);
    if (thick.length === 1) {
      const side = thick[0];
      const vertical = (side === 1 || side === 3) && r.height >= 16 && w.every((x, i) => i === side || x <= 1);
      const horizontal = (side === 0 || side === 2) && r.width >= 16 && w.every((x, i) => i === side || x === 0);
      if (vertical || horizontal) { oneSideBars.push(`${chainOf(el)} "${(el.innerText || "").trim().slice(0, 20)}" (테두리)`); continue; }
    }
    const sh = s.boxShadow;
    if (sh && sh !== "none" && /inset/.test(sh)) {
      const hit = sh.split(/,(?![^(]*\))/).some((part) => {
        if (!/inset/.test(part)) return false;
        const nums = (part.replace(/rgba?\([^)]*\)/, "").match(/-?\d+(\.\d+)?px/g) || []).map(parseFloat);
        return nums.length >= 2 && nums[0] !== 0 && nums[1] === 0 && (nums[2] ?? 0) === 0;
      });
      if (hit && r.height >= 16) { oneSideBars.push(`${chainOf(el)} "${(el.innerText || "").trim().slice(0, 20)}" (inset 그림자)`); continue; }
    }
    for (const pseudo of ["::before", "::after"]) {
      const p = getComputedStyle(el, pseudo);
      if (!p.content || p.content === "none" || p.content === "normal" || p.display === "none") continue;
      const pw = parseFloat(p.width), ph = parseFloat(p.height);
      if (pw >= 2 && pw <= 6 && ph >= 16 && painted(p.backgroundColor)) { oneSideBars.push(`${chainOf(el)}${pseudo} "${(el.innerText || "").trim().slice(0, 20)}" (가짜 요소 ${pw}×${ph})`); break; }
    }
  }

  // 움직임(ui-rules 6절 "움직임"): 가만히 있을 때 도는 무한 반복 애니메이션. 로딩 표시(spinner 부품, aria-busy 안)만 예외.
  const isLoading = (el) => !!el && (!!el.closest('[aria-busy="true"]') || mods(el).some((m) => /\.spinner$/.test(m)));
  const infiniteAnimations = document.getAnimations()
    .filter((a) => a.effect?.getTiming?.().iterations === Infinity && !isLoading(a.effect.target))
    .map((a) => `${a.animationName ?? "animation"} @ ${a.effect.target ? chainOf(a.effect.target) : "?"}`);
  // hover에서 본체를 움직이는 물리 점프(transform·translate·scale·rotate)를 금지한다(디퓨즈 box-shadow 전환은 허용).
  const rootCss = getComputedStyle(document.documentElement);
  const resolveVar = (v) => v.replace(/var\((--[\w-]+)[^)]*\)/g, (_, n) => rootCss.getPropertyValue(n).trim() || "none");
  const hoverMotion = [];
  const walk = (rules) => {
    for (const r of rules) {
      if (r instanceof CSSStyleRule && r.selectorText.includes(":hover")) {
        for (const prop of ["transform", "translate", "scale", "rotate"]) {
          const v = r.style.getPropertyValue(prop);
          if (v && resolveVar(v) !== "none") hoverMotion.push(`${r.selectorText.slice(0, 80)} { ${prop}: ${v} }`);
        }
      }
      if (r.cssRules?.length) walk(r.cssRules);
    }
  };
  for (const sheet of document.styleSheets) { try { walk(sheet.cssRules); } catch { /* 다른 출처 스타일시트 */ } }
  const doc = document.documentElement;
  return {
    url: location.pathname.replace(/\/p\/[^/?]+/, "/p/<token>") + location.search, vw, vh,
    pageHeight: doc.scrollHeight, pages: +(doc.scrollHeight / vh).toFixed(2), horizontalOverflow: Math.max(0, doc.scrollWidth - doc.clientWidth),
    fontSizes: sortMap(sizes), fontWeights: sortMap(weights), textColors: sortMap(colors),
    sizeSamples: Object.fromEntries(sizeSamples), weightSamples: Object.fromEntries(weightSamples),
    chars, boxCount, maxBoxDepth: maxDepth, deepestChain: deepest, nestedChains: nested, depthHist,
    buttons: buttons.length, buttonsInFold: buttons.filter(inFold).length, buttonNamesInFold: buttons.filter(inFold).map(nameOf).slice(0, 20),
    textTriggersInFold: controls.filter((el) => textTrigger(el) && inFold(el)).length, tabs: tabs.length,
    sameNameButtons: sortMap(dup).filter(([, c]) => c > 1),
    labels: labels.length, labelsInFold: labels.filter(inFold).length, labelTexts: sortMap(labelTexts).slice(0, 12),
    headings, clipH, oneSideBars: oneSideBars.slice(0, 8), oneSideBarCount: oneSideBars.length,
    infiniteAnimations: infiniteAnimations.slice(0, 8), infiniteAnimationCount: infiniteAnimations.length,
    hoverMotion: [...new Set(hoverMotion)].slice(0, 8), hoverMotionCount: new Set(hoverMotion).size,
  };
}

// ── 판정 ──────────────────────────────────────────────────
function tabOf(name) {
  const m = name.match(/^(?:org|par)-(?:created|submitted|approved)-(\w+)$/);
  return m ? m[1] : null;
}

function check(name, w, m) {
  const fails = [];
  const px = m.fontSizes.map(([s]) => parseFloat(s));
  const badSizes = [...new Set(px.filter((s) => !RULES.allowedSizes.includes(s)))];
  if (badSizes.length) fails.push({ rule: "글자 크기", detail: `허용(${RULES.allowedSizes.join("·")}) 밖: ${badSizes.map((s) => `${s}px`).join(", ")}`, samples: badSizes.flatMap((s) => m.sizeSamples[`${s}px`] ?? []).slice(0, 4) });
  if (px.length > RULES.maxSizeKinds) fails.push({ rule: "글자 크기 종류", detail: `${px.length}종 > ${RULES.maxSizeKinds}` });
  const wt = m.fontWeights.map(([x]) => Number(x));
  const badWeights = [...new Set(wt.filter((x) => !RULES.allowedWeights.includes(x)))];
  if (badWeights.length) fails.push({ rule: "굵기", detail: `허용(${RULES.allowedWeights.join("·")}) 밖: ${badWeights.join(", ")}`, samples: badWeights.flatMap((x) => m.weightSamples[String(x)] ?? []).slice(0, 4) });
  if (wt.length > RULES.maxWeightKinds) fails.push({ rule: "굵기 종류", detail: `${wt.length}종 > ${RULES.maxWeightKinds}` });
  if (m.infiniteAnimationCount > 0) fails.push({ rule: "무한 반복 움직임", detail: `가만히 있을 때 도는 애니메이션 ${m.infiniteAnimationCount}개(로딩 표시 제외)`, samples: m.infiniteAnimations.slice(0, 4) });
  if (m.hoverMotionCount > 0) fails.push({ rule: "hover 움직임", detail: `hover에서 transform·위치·크기를 바꾸는 규칙 ${m.hoverMotionCount}개`, samples: m.hoverMotion.slice(0, 4) });
  if (m.oneSideBarCount > 0) fails.push({ rule: "한쪽 색 막대", detail: `한 변만 2px 이상인 테두리·inset 그림자·폭 2~6px 가짜 요소 ${m.oneSideBarCount}개`, samples: m.oneSideBars.slice(0, 4) });
  if (m.maxBoxDepth > RULES.maxBoxDepth) fails.push({ rule: "상자 중첩", detail: `깊이 ${m.maxBoxDepth} > ${RULES.maxBoxDepth}: ${m.deepestChain}`, samples: m.nestedChains.slice(0, 4) });
  if (w === 1280) {
    if (m.labelsInFold > RULES.labelsInFold) fails.push({ rule: "첫 화면 Label", detail: `${m.labelsInFold} > ${RULES.labelsInFold}` });
    if (m.labels > RULES.labelsTotal) fails.push({ rule: "전체 Label", detail: `${m.labels} > ${RULES.labelsTotal}`, samples: m.labelTexts.slice(0, 4).map(([t, c]) => `${t} ×${c}`) });
    if (m.buttonsInFold > RULES.buttonsInFold) fails.push({ rule: "첫 화면 버튼", detail: `${m.buttonsInFold} > ${RULES.buttonsInFold}`, samples: m.buttonNamesInFold.slice(0, 8) });
    const over = m.sameNameButtons.filter(([, c]) => c > RULES.maxSameName);
    if (over.length) fails.push({ rule: "같은 이름 버튼", detail: over.slice(0, 4).map(([n, c]) => `"${n}" ×${c}`).join(", ") });
  }
  const tab = tabOf(name);
  if (tab && RULES.heightTabs.includes(tab) && m.pages > RULES.heightScreens[w]) {
    fails.push({ rule: "페이지 높이", detail: `${m.pages}화면 > ${RULES.heightScreens[w]}` });
  }
  return fails;
}

// ── 서버·빌드 ──────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function portFree(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    sock.once("connect", () => { sock.destroy(); resolve(false); });
    sock.once("error", () => resolve(true));
  });
}

function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve({ out, err }) : reject(Object.assign(new Error(`${cmd} ${args.join(" ")} 실패(${code})`), { out, err }))));
  });
}

// next build는 distDir이 .next가 아니면 tsconfig.json include에 "<distDir>/types/**/*.ts" 줄을 넣는다. 그 줄만 지운다.
function cleanTsconfig(before) {
  const p = path.join(ROOT, "tsconfig.json");
  const after = fs.readFileSync(p, "utf8");
  if (after === before) return;
  const added = after.split("\n").filter((l) => l.includes(`${DIST}/`) && !before.includes(l));
  if (!added.length) return;
  let text = after.split("\n").filter((l) => !(l.includes(`${DIST}/`) && added.includes(l))).join("\n");
  text = text.replace(/,(\s*\n\s*\])/g, "$1"); // 지운 줄 앞의 끝 쉼표
  fs.writeFileSync(p, text);
}

async function build() {
  const tsconfigBefore = fs.readFileSync(path.join(ROOT, "tsconfig.json"), "utf8");
  const started = Date.now();
  try {
    await run("npx", ["next", "build"], { BM_DIST_DIR: DIST, NEXT_TELEMETRY_DISABLED: "1" });
  } catch (e) {
    console.error((e.out || "").split("\n").slice(-30).join("\n"), (e.err || "").split("\n").slice(-30).join("\n"));
    throw new Error("next build 실패. 위 출력의 오류를 고친 뒤 다시 실행하세요.");
  } finally {
    cleanTsconfig(tsconfigBefore);
  }
  return Math.round((Date.now() - started) / 1000);
}

async function startServer(port, dataDir) {
  if (!(await portFree(port))) throw new Error(`포트 ${port}가 이미 쓰이고 있습니다. --port로 다른 포트를 고르세요(떠 있는 서버에 붙지 않습니다).`);
  const env = { BM_DIST_DIR: DIST, BM_ADMIN: "1", BM_TEST_MODE: "1", BM_AI_TRANSPORT: "fixture", BM_DATA_DIR: dataDir, NEXT_TELEMETRY_DISABLED: "1", BM_LAN: "" };
  // 고정 응답만 쓰므로 외부 토큰 변수를 서버에 넘기지 않는다.
  const serverEnv = { ...process.env, ...env };
  for (const k of ["BM_ADMIN_TOKEN"]) delete serverEnv[k];
  const child = spawn("npx", ["next", "start", "-H", "127.0.0.1", "--port", String(port)], { cwd: ROOT, env: serverEnv, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  child.stdout.on("data", (d) => { log += d; });
  child.stderr.on("data", (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`서버가 바로 끝났습니다:\n${log.slice(-2000)}`);
    try {
      const res = await fetch(`${base}/api/settings`);
      if (res.ok) {
        const body = await res.json();
        const s = body.settings ?? body;
        if (s.testMode !== true) throw new Error("감사 서버가 테스트 모드가 아닙니다(BM_TEST_MODE·BM_AI_TRANSPORT 확인).");
        return { child, base, log: () => log };
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("감사 서버")) throw e;
    }
    await sleep(500);
  }
  throw new Error(`서버가 60초 안에 뜨지 않았습니다:\n${log.slice(-2000)}`);
}

function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch { /* 이미 끝남 */ } }
}

// seed-demo.ts를 그대로 돌린다(같은 API 흐름, 출력은 참석자별 링크 JSON).
async function seed(base, stage) {
  const { out } = await run("npx", ["tsx", "scripts/seed-demo.ts", base, stage], { BM_ADMIN_TOKEN: "" });
  const start = out.indexOf("{");
  if (start < 0) throw new Error(`seed-demo ${stage} 출력에 JSON이 없습니다.`);
  return JSON.parse(out.slice(start)).participants;
}

async function precedentCode(base, link) {
  const token = link.replace(/^\/p\//, "");
  const res = await fetch(`${base}/api/casebook?status=all`, { headers: { authorization: `Bearer ${token}` } });
  const body = await res.json();
  return body.items?.[0]?.code ?? "BM-0001";
}

// ── REA(선택) ─────────────────────────────────────────────
function reaAvailable() {
  try { execFileSync("rea", ["--version"], { stdio: "ignore", timeout: 10_000 }); return true; } catch { return false; }
}

function reaSummary(raw) {
  const json = JSON.parse(raw);
  const d = json.normalized_result ?? {};
  const n = (d.accessibility?.nodes || []).filter((x) => !x.ignored);
  const lvl = (x) => x.states?.find((s) => s.name === "level")?.value;
  const by = (r) => n.filter((x) => x.role === r);
  const btn = by("button").map((x) => x.name || "");
  const cnt = {}; btn.forEach((b) => (cnt[b] = (cnt[b] || 0) + 1));
  const names = [...btn, ...by("link").map((x) => x.name || ""), ...by("tab").map((x) => x.name || "")];
  return {
    evidence_id: json.evidence_id,
    headingLevels: [...new Set(by("heading").map(lvl))].sort(),
    landmarks: Object.fromEntries(["banner", "navigation", "main", "contentinfo", "region", "complementary", "form"].map((r) => [r, by(r).length])),
    buttons: btn.length, links: by("link").length, tabs: by("tab").length,
    dupButtons: Object.entries(cnt).filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]),
    maxLabelLen: Math.max(0, ...names.map((x) => x.length)),
  };
}

// ── 화면 열기 ─────────────────────────────────────────────
async function settle(page) {
  await page.waitForSelector("h1", { timeout: 15_000 }).catch(() => {});
  await page.waitForFunction(() => !/불러오는 중|상태 확인 중/.test(document.querySelector("main")?.innerText ?? ""), null, { timeout: 15_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

// 한글·전각 글자는 터미널에서 2칸이다.
const cellWidth = (s) => [...String(s)].reduce((n, ch) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/.test(ch) ? 2 : 1), 0);
const pad = (s, w) => String(s) + " ".repeat(Math.max(0, w - cellWidth(s)));
function table(rows, head) {
  const widths = head.map((h, i) => Math.max(cellWidth(h), ...rows.map((r) => cellWidth(r[i]))));
  const line = (r) => r.map((c, i) => pad(c, widths[i])).join("  ");
  return [line(head), widths.map((x) => "-".repeat(x)).join("  "), ...rows.map(line)].join("\n");
}

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  DIST = opt.dist;
  const unknown = (opt.screens ?? []).filter((p) => !ALL_SCREEN_NAMES.some((n) => pick(n, [p])));
  if (unknown.length) throw new Error(`맞는 화면이 없는 접두: ${unknown.join(", ")}. 화면: ${ALL_SCREEN_NAMES.join(", ")}`);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.resolve(ROOT, opt.out, stamp);
  fs.mkdirSync(outDir, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bm-ui-audit-"));
  let server = null;
  let browser = null;
  const cleanup = () => {
    stopServer(server?.child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  };
  const onSignal = () => { cleanup(); process.exit(130); };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    let buildSec = null;
    const hasBuild = fs.existsSync(path.join(ROOT, DIST, "BUILD_ID"));
    if (opt.build || !hasBuild) {
      console.log(`빌드: BM_DIST_DIR=${DIST} next build${!opt.build ? " (--no-build지만 빌드가 없어 만든다)" : ""}`);
      buildSec = await build();
      console.log(`빌드 끝(${buildSec}초)`);
    }
    server = await startServer(opt.port, dataDir);
    console.log(`서버: ${server.base} (테스트 모드, 데이터 ${dataDir})`);

    const groupsBlank = screenGroups(blankLinks());
    const needSeed = groupsBlank.some((g) => g.needsSeed && g.screens.some(([n]) => pick(n, opt.screens)));
    const L = { ...blankLinks(), code: "BM-0001" };
    L.demo = { ...L.demo };
    if (needSeed) {
      for (const stage of SEED_STAGES) {
        L[stage] = await seed(server.base, stage);
        console.log(`씨앗: ${stage}`);
      }
      L.code = await precedentCode(server.base, L.approved[0].link);
    }
    if (groupsBlank.some((g) => g.needsDemo && g.screens.some(([n]) => pick(n, opt.screens)))) {
      for (const stage of DEMO_SEED) {
        L.demo[stage] = (await seed(server.base, stage))[0].link;
        console.log(`씨앗: ${stage}`);
      }
    }

    const useRea = opt.rea && reaAvailable();
    if (opt.rea && !useRea) console.log("REA(rea)를 찾지 못해 --rea를 건너뜁니다.");
    const cdpPort = opt.port + 1000;
    browser = await chromium.launch({ headless: true, args: useRea ? [`--remote-debugging-port=${cdpPort}`] : [] });
    if (useRea) fs.mkdirSync(path.join(outDir, "rea"), { recursive: true });

    const groups = screenGroups(L);
    const results = [];
    for (const vp of VIEWPORTS) {
      for (const g of groups) {
        const screens = g.screens.filter(([n]) => pick(n, opt.screens));
        if (!screens.length) continue;
        const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: vp.dpr, locale: "ko-KR", timezoneId: "Asia/Seoul" });
        // 이 브라우저에 세 회의 링크를 저장해 둔다(홈·판례집이 localStorage 링크로 그린다).
        for (const link of g.prime()) {
          const p = await ctx.newPage();
          await p.goto(server.base + link, { waitUntil: "domcontentloaded" });
          await settle(p);
          await p.close();
        }
        for (const [name, pathOf, prepare] of screens) {
          const id = `${vp.w}-${name}`;
          const page = await ctx.newPage();
          try {
            await page.goto(server.base + pathOf(), { waitUntil: "networkidle" });
            await settle(page);
            if (prepare) await prepare(page);
            const m = await page.evaluate(measurePage, vp.clip);
            const height = Math.min(m.pageHeight, vp.clip);
            await page.screenshot({ path: path.join(outDir, `${id}.jpg`), type: "jpeg", quality: 60, fullPage: true, clip: { x: 0, y: 0, width: vp.w, height } });
            let rea = null;
            if (useRea) {
              const cdp = await ctx.newCDPSession(page);
              const { targetInfo } = await cdp.send("Target.getTargetInfo");
              const raw = execFileSync("rea", ["inspect-web-page", `http://127.0.0.1:${cdpPort}`, targetInfo.targetId, "--include-accessibility-text", "--observation-ms", "1500", "--format", "json"], { maxBuffer: 64 << 20, encoding: "utf8" });
              fs.writeFileSync(path.join(outDir, "rea", `${id}.json`), raw);
              rea = reaSummary(raw);
            }
            const fails = check(name, vp.w, m);
            results.push({ id, w: vp.w, name, path: m.url, pass: fails.length === 0, fails, measure: m, rea });
            console.log(`${fails.length ? "실패" : "통과"} ${id}${fails.length ? `: ${fails.map((f) => f.rule).join(", ")}` : ""}`);
          } catch (e) {
            results.push({ id, w: vp.w, name, pass: false, fails: [{ rule: "열기", detail: e instanceof Error ? e.message : String(e) }] });
            console.log(`오류 ${id}: ${e instanceof Error ? e.message : e}`);
          }
          await page.close();
        }
        await ctx.close();
      }
    }

    // ── 보고 ──
    let git = null;
    try {
      git = {
        head: execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(),
        changedFiles: execFileSync("git", ["status", "--porcelain", "--", "src"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean).length,
      };
    } catch { /* git 없음 */ }
    const meta = { createdAt: new Date().toISOString(), build: buildSec === null ? "reused" : `${buildSec}s`, git, rules: RULES, viewports: VIEWPORTS, rea: useRea };
    fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ meta, results }, null, 1));

    const failed = (r, rule) => r.fails.some((f) => f.rule.startsWith(rule));
    const mark = (r, rule, v) => (failed(r, rule) ? `${v}*` : String(v));
    const reports = [];
    for (const vp of VIEWPORTS) {
      const rows = results.filter((r) => r.w === vp.w && r.measure).map((r) => {
        const m = r.measure;
        const dupMax = m.sameNameButtons[0]?.[1] ?? 0;
        return [
          r.name, r.pass ? "통과" : "실패", mark(r, "페이지 높이", m.pages), mark(r, "글자 크기", m.fontSizes.length), mark(r, "굵기", m.fontWeights.length),
          vp.w === 1280 ? `${mark(r, "첫 화면 Label", m.labelsInFold)}/${mark(r, "전체 Label", m.labels)}` : `${m.labelsInFold}/${m.labels}`,
          vp.w === 1280 ? mark(r, "첫 화면 버튼", m.buttonsInFold) : String(m.buttonsInFold),
          mark(r, "상자 중첩", m.maxBoxDepth), vp.w === 1280 ? mark(r, "같은 이름", dupMax) : String(dupMax),
          `${mark(r, "무한 반복", m.infiniteAnimationCount)}/${mark(r, "hover 움직임", m.hoverMotionCount)}`,
        ];
      });
      const broken = results.filter((r) => r.w === vp.w && !r.measure).map((r) => [r.name, "오류", "-", "-", "-", "-", "-", "-", "-", "-"]);
      reports.push(`## ${vp.w}px (창 높이 ${vp.h})\n\n` + table([...rows, ...broken], ["화면", "판정", "높이(화면)", "크기 종류", "굵기 종류", "Label 첫/전체", "첫 화면 버튼", "상자 깊이", "같은 이름 최다", "무한/hover 움직임"]));
    }
    const failLines = results.filter((r) => !r.pass).flatMap((r) => r.fails.map((f) => `- ${r.id} · ${f.rule}: ${f.detail}${f.samples?.length ? `\n    예: ${f.samples.join(" | ")}` : ""}`));
    const passN = results.filter((r) => r.pass).length;
    const summary = [
      `# UI 감사 ${meta.createdAt}`,
      `기준: docs/spec/ui-rules.md 9절. * = 기준을 넘은 값. 높이 기준은 stance·cases·brief 탭만(1280 ≤${RULES.heightScreens[1280]}, 390 ≤${RULES.heightScreens[390]}). Label·버튼·같은 이름 기준은 1280px만.`,
      `git ${git?.head ?? "?"} (src 변경 파일 ${git?.changedFiles ?? "?"}개), 빌드 ${meta.build}`,
      "", ...reports.flatMap((r) => [r, ""]),
      `## 실패 ${results.length - passN}/${results.length}`, "", ...(failLines.length ? failLines : ["없음"]),
    ].join("\n");
    fs.writeFileSync(path.join(outDir, "summary.md"), summary + "\n");
    console.log(`\n${summary}\n\n결과: ${path.relative(ROOT, outDir)}/ (results.json, summary.md, <폭>-<화면>.jpg)`);
    process.exitCode = passN === results.length ? 0 : 1;
  } finally {
    await browser?.close().catch(() => {});
    cleanup();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(2);
});
