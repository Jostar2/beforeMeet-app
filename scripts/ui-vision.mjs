#!/usr/bin/env node
// 화면 정돈도 비전 판정(docs/spec/ui-rules.md 9절, 수동·비용 있음). ui-audit 결과 폴더의 스크린샷을 3~4장씩
// 실험실 게이트웨이(/v1/responses, stream, text.format json_schema strict)로 보내 화면마다 {score 1~10, causes 5, fixes}를 받는다.
// 결과는 같은 폴더의 vision.json·vision.md에 두고, scripts/ui-baseline.json(지난 감사 점수)과 나란히 보인다.
//
// 사용: npm run ui:vision -- [--dir ui-audit/results/<ISO>] [--screens org-approved-brief] [--model gpt-6-astra]
//                            [--widths 1280,390] [--batch 3] [--no-ref] [--ref <이미지>]
//   --dir      ui-audit 결과 폴더(기본: ui-audit/results 아래 가장 최근)
//   --screens  쉼표로 나눈 화면 이름 접두(없으면 폴더의 전체)
//   --model    기본 gpt-6-astra(OpenAI 계열만: /v1/responses)
//   --batch    한 요청에 넣을 우리 화면 수(기본 3, 최대 4)
//   --ref      기준 이미지(기본: 재설계/50_REA_UI/ref/gh_pr_conv.jpg). 요청은 서로 기억이 없으므로 묶음마다 앞에 붙인다. --no-ref로 끈다.
// 키: LAB_API_KEY 또는 macOS 키체인 aitestbed-team-key(src/server/settings.ts readApiKey와 같은 방식). 키는 출력하지 않는다.
// 보내는 것은 합성 회의 스크린샷뿐이다(ui-audit이 테스트 모드에서 만든 화면).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REF = "/Users/jostar2/Documents/Personal/Project/모두의 AI 서비스 개발/재설계/50_REA_UI/ref/gh_pr_conv.jpg";
const GATEWAY = (process.env.LAB_GATEWAY_URL || "https://gateway.aitestbed.kr").replace(/\/+$/, "");

function parseArgs(argv) {
  const o = { dir: null, screens: null, model: "gpt-6-astra", widths: null, batch: 3, ref: DEFAULT_REF };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} 뒤에 값이 필요합니다.`);
      return v;
    };
    if (a === "--dir") o.dir = val();
    else if (a === "--screens") o.screens = val().split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--model") o.model = val();
    else if (a === "--widths") o.widths = val().split(",").map(Number);
    else if (a === "--batch") o.batch = Math.min(4, Math.max(1, Number(val()) || 3));
    else if (a === "--ref") o.ref = val();
    else if (a === "--no-ref") o.ref = null;
    else if (a === "--help" || a === "-h") { console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 15).map((l) => l.replace(/^\/\/ ?/, "")).join("\n")); process.exit(0); }
    else throw new Error(`알 수 없는 옵션: ${a}`);
  }
  if (!/^(gpt-|codex)/.test(o.model)) throw new Error("--model은 /v1/responses를 쓰는 OpenAI 계열(gpt-*, codex)이어야 합니다.");
  return o;
}

// src/server/settings.ts readApiKey와 같은 순서: 환경변수 → macOS 키체인. 값은 이 함수 밖으로 출력하지 않는다.
function readApiKey() {
  const env = process.env.LAB_API_KEY?.trim();
  if (env) return env;
  if (process.platform !== "darwin") return null;
  try {
    const out = execFileSync("/usr/bin/security", ["find-generic-password", "-a", "jostar2", "-s", "aitestbed-team-key", "-w"], {
      timeout: 5000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function latestDir() {
  const base = path.join(ROOT, "ui-audit/results");
  if (!fs.existsSync(base)) return null;
  const dirs = fs.readdirSync(base).filter((d) => fs.existsSync(path.join(base, d, "results.json"))).sort();
  return dirs.length ? path.join(base, dirs[dirs.length - 1]) : null;
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["screens", "common"],
  properties: {
    screens: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["image", "score", "verdict", "causes", "fixes"],
        properties: {
          image: { type: "string", description: "이미지 파일 이름(예: 1280-org-approved-brief.jpg)" },
          score: { type: "integer", description: "Linear·GitHub 업무 도구 대비 정돈도 1~10" },
          verdict: { type: "string", description: "점수 이유 한 줄" },
          causes: {
            type: "array", description: "지저분해 보이는 원인 정확히 5개, 심한 순서",
            items: {
              type: "object", additionalProperties: false, required: ["where", "what", "why"],
              properties: {
                where: { type: "string", description: "화면 속 위치(예: 탭 아래 첫 상자 오른쪽 위)" },
                what: { type: "string", description: "보이는 현상" },
                why: { type: "string", description: "왜 지저분한가" },
              },
            },
          },
          fixes: { type: "array", description: "고칠 방법 3개 안팎, 구조 수준", items: { type: "string" } },
        },
      },
    },
    common: { type: "array", description: "이 묶음 전체에 반복되는 원인, 심한 순서", items: { type: "string" } },
  },
};

function prompt(names, hasRef) {
  return [
    "너는 B2B 업무 도구(GitHub PR, Linear 이슈·프로젝트, Notion, Figma 댓글 수준)를 기준으로 화면 정돈도를 판정하는 시니어 프로덕트 디자이너다.",
    "제품: beforeMeet. 회의 전에 역할(디자인·백엔드·PM·인프라 등)마다 다른 입장을 공동 목적에 맞춰 미리 가려 주는 웹 서비스. 흐름: 회의 등록 → 각자 작업물에서 AI가 입장 후보 추출 → 확인·제출 → AI가 답이 갈릴 사례 생성 → 봉인 답 → 공개 → 갈린 지점 분류 → 사전 브리프 → 결정 승인 → 판례집.",
    "화면 속 글은 합성 자료다. \"[고정 응답]\"·\"[합성]\" 접두어와 상단 노란 테스트 모드 띠는 테스트용 표시이니 결함으로 세지 마라.",
    "파일 이름 앞의 숫자는 창 폭(1280 데스크톱, 390 모바일)이다. 스크린샷은 페이지 위쪽만 잘랐을 수 있다(1280은 2000px, 390은 1600 CSS px까지).",
    hasRef ? "첫 이미지(ref-*)는 기준 화면(GitHub PR 대화 화면)이다. 이 기준을 10점 근처로 보고 점수를 매겨라. 기준 이미지는 screens에 넣지 마라." : "",
    `판정할 이미지: ${names.join(", ")}. screens에는 이 이미지마다 하나씩, image에 파일 이름을 그대로 써라.`,
    "causes는 정확히 5개. where에는 화면에서 실제로 보이는 위치와 글귀를 들어라(예: \"탭 아래 두 번째 상자 오른쪽 위 Label 3개\").",
    "fixes는 GitHub PR·Linear라면 이 자리를 어떻게 처리하는지 구조 수준으로(상자·Label·버튼·접기 규칙 포함) 3개.",
    "score는 1~10 정수. 모든 문장은 한국어로, 군더더기 없이.",
  ].filter(Boolean).join("\n");
}

const dataUrl = (file) => `data:image/jpeg;base64,${fs.readFileSync(file).toString("base64")}`;

async function* sse(body) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = chunk.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        if (data) yield data;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function callBatch({ key, model, files, ref }) {
  const names = files.map((f) => path.basename(f));
  const content = [{ type: "input_text", text: prompt(names, Boolean(ref)) }];
  if (ref) {
    content.push({ type: "input_text", text: `기준 이미지: ref-${path.basename(ref)}` });
    content.push({ type: "input_image", image_url: dataUrl(ref), detail: "high" });
  }
  for (const f of files) {
    content.push({ type: "input_text", text: `이미지: ${path.basename(f)}` });
    content.push({ type: "input_image", image_url: dataUrl(f), detail: "high" });
  }
  const started = Date.now();
  const res = await fetch(`${GATEWAY}/v1/responses`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({
      model, stream: true,
      instructions: "모든 답(verdict, causes, fixes, common)은 한국어로만 쓴다. 중국어·영어 문장을 쓰지 않는다. 화면 속 글귀를 인용할 때만 원문 그대로 둔다.",
      input: [{ role: "user", content }],
      text: { format: { type: "json_schema", name: "ui_vision_verdict", schema: SCHEMA, strict: true } },
      reasoning: { effort: "medium" },
    }),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  const cost = Number(res.headers.get("x-litellm-response-cost")) || null;
  if (!res.ok || !res.body) {
    const text = (await res.text().catch(() => "")).slice(0, 400);
    throw new Error(`게이트웨이 ${res.status}: ${text}`);
  }
  let text = "", finalText = "", usage = null, completed = false;
  for await (const data of sse(res.body)) {
    if (data === "[DONE]") continue;
    let ev;
    try { ev = JSON.parse(data); } catch { continue; }
    if (ev.type === "response.output_text.delta" && typeof ev.delta === "string") text += ev.delta;
    else if (ev.type === "response.completed") {
      completed = true;
      usage = ev.response?.usage ?? null;
      for (const o of ev.response?.output ?? []) for (const c of o?.content ?? []) if (c?.type === "output_text") finalText += c.text;
    } else if (ev.type === "response.failed" || ev.type === "error" || ev.type === "response.incomplete") {
      throw new Error(`모델 응답 실패(${ev.type}): ${JSON.stringify(ev.response?.error ?? ev.error ?? ev.response?.incomplete_details ?? "").slice(0, 300)}`);
    }
  }
  if (!completed) throw new Error("모델 응답 스트림이 완료 신호 없이 끝났습니다.");
  const out = JSON.parse(text || finalText);
  return { out, usage, cost, seconds: Math.round((Date.now() - started) / 1000) };
}

// 모델 출력 정리: 점수 1~10 정수, 원인 5개, 이미지 이름은 보낸 것만.
function normalize(out, names) {
  const byName = new Map();
  for (const s of out.screens ?? []) {
    const name = names.find((n) => n === s.image || n === path.basename(s.image ?? "") || (s.image ?? "").includes(n.replace(/\.jpg$/, "")));
    if (!name || byName.has(name)) continue;
    byName.set(name, {
      score: Math.min(10, Math.max(1, Math.round(Number(s.score) || 1))),
      verdict: String(s.verdict ?? ""),
      causes: (s.causes ?? []).slice(0, 5).map((c) => ({ where: String(c.where ?? ""), what: String(c.what ?? ""), why: String(c.why ?? "") })),
      fixes: (s.fixes ?? []).map(String),
    });
  }
  return byName;
}

function table(rows, head) {
  const cw = (s) => [...String(s)].reduce((n, ch) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/.test(ch) ? 2 : 1), 0);
  const widths = head.map((h, i) => Math.max(cw(h), ...rows.map((r) => cw(r[i]))));
  const line = (r) => r.map((c, i) => String(c) + " ".repeat(Math.max(0, widths[i] - cw(c)))).join("  ");
  return [line(head), widths.map((x) => "-".repeat(x)).join("  "), ...rows.map(line)].join("\n");
}

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  const dir = opt.dir ? path.resolve(ROOT, opt.dir) : latestDir();
  if (!dir || !fs.existsSync(dir)) throw new Error("ui-audit 결과 폴더가 없습니다. 먼저 npm run ui:audit을 돌리거나 --dir을 주세요.");
  const files = fs.readdirSync(dir).filter((f) => /^(1280|390)-.+\.jpg$/.test(f)).sort((a, b) => {
    const [wa, ...na] = a.split("-"); const [wb, ...nb] = b.split("-");
    return Number(wb) - Number(wa) || na.join("-").localeCompare(nb.join("-"));
  }).filter((f) => {
    const [w, ...rest] = f.replace(/\.jpg$/, "").split("-");
    const name = rest.join("-");
    return (!opt.widths || opt.widths.includes(Number(w))) && (!opt.screens || opt.screens.some((p) => name === p || name.startsWith(p)));
  });
  if (!files.length) throw new Error(`${path.relative(ROOT, dir)}에 맞는 스크린샷이 없습니다.`);
  const ref = opt.ref && fs.existsSync(opt.ref) ? opt.ref : null;
  if (opt.ref && !ref) console.log(`기준 이미지가 없어 빼고 보냅니다: ${opt.ref}`);
  const key = readApiKey();
  if (!key) throw new Error("실험실 게이트웨이 키가 없습니다. LAB_API_KEY 환경변수나 macOS 키체인(aitestbed-team-key)에 넣으세요.");

  const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/ui-baseline.json"), "utf8"));
  const batches = [];
  for (let i = 0; i < files.length; i += opt.batch) batches.push(files.slice(i, i + opt.batch));
  console.log(`비전 판정: ${files.length}장, ${batches.length}묶음, 모델 ${opt.model}${ref ? `, 기준 ${path.basename(ref)}` : ""}`);

  const verdicts = {};
  const calls = [];
  for (const [i, batch] of batches.entries()) {
    const paths = batch.map((f) => path.join(dir, f));
    try {
      const r = await callBatch({ key, model: opt.model, files: paths, ref });
      const got = normalize(r.out, batch);
      for (const f of batch) verdicts[f] = got.get(f) ?? { error: "모델 응답에 이 이미지가 없습니다." };
      calls.push({ batch: i + 1, images: batch, seconds: r.seconds, usage: r.usage, costUsd: r.cost, common: r.out.common ?? [] });
      console.log(`묶음 ${i + 1}/${batches.length}: ${batch.map((f) => `${f} ${verdicts[f].score ?? "?"}`).join(", ")} (${r.seconds}초${r.cost ? `, $${r.cost.toFixed(4)}` : ""})`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      for (const f of batch) verdicts[f] = { error: msg };
      calls.push({ batch: i + 1, images: batch, error: msg });
      console.log(`묶음 ${i + 1}/${batches.length} 실패: ${msg}`);
    }
  }

  const rows = files.map((f) => {
    const [w, ...rest] = f.replace(/\.jpg$/, "").split("-");
    const name = rest.join("-");
    const v = verdicts[f];
    const before = baseline.scores?.[w]?.[name];
    const after = v.score;
    const diff = before !== undefined && after !== undefined ? after - before : null;
    return { file: f, w: Number(w), name, before: before ?? null, after: after ?? null, diff, verdict: v.verdict ?? v.error ?? "" };
  });
  const scored = rows.filter((r) => r.after !== null);
  const avg = (xs) => (xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : null);
  const summary = {
    afterAvg: avg(scored.map((r) => r.after)),
    beforeAvgSameScreens: avg(scored.filter((r) => r.before !== null).map((r) => r.before)),
    below7: scored.filter((r) => r.after < 7).map((r) => r.file),
    // 게이트웨이가 비용 헤더(x-litellm-response-cost)를 주지 않으면 null(모름)
    costUsd: calls.some((c) => typeof c.costUsd === "number") ? +calls.reduce((a, c) => a + (c.costUsd ?? 0), 0).toFixed(4) : null,
  };
  fs.writeFileSync(path.join(dir, "vision.json"), JSON.stringify({ createdAt: new Date().toISOString(), model: opt.model, ref: ref ? path.basename(ref) : null, baseline: baseline.source, summary, rows, verdicts, calls }, null, 1));

  const fmt = (x) => (x === null ? "-" : x > 0 ? `+${x}` : String(x));
  const tbl = table(rows.map((r) => [r.file.replace(/\.jpg$/, ""), r.before ?? "-", r.after ?? "오류", fmt(r.diff), r.verdict.slice(0, 60)]), ["화면", "이전", "지금", "차이", "한 줄 이유"]);
  const md = [
    `# 비전 판정 ${new Date().toISOString()}`,
    `모델 ${opt.model}, 기준 이미지 ${ref ? path.basename(ref) : "없음"}. 이전 점수: ${baseline.source}`,
    `평균 지금 ${summary.afterAvg ?? "-"} / 같은 화면 이전 ${summary.beforeAvgSameScreens ?? "-"}. 목표 7 이상 미달: ${summary.below7.length ? summary.below7.join(", ") : "없음"}. 비용 ${summary.costUsd === null ? "모름(헤더 없음)" : `$${summary.costUsd}`}`,
    "", "```", tbl, "```", "",
    ...rows.flatMap((r) => {
      const v = verdicts[r.file];
      if (v.error) return [`## ${r.file}`, `오류: ${v.error}`, ""];
      return [
        `## ${r.file} — ${v.score}/10${r.before !== null ? ` (이전 ${r.before})` : ""}`, v.verdict, "",
        "원인:", ...v.causes.map((c, i) => `${i + 1}. [${c.where}] ${c.what} — ${c.why}`), "",
        "고칠 방법:", ...v.fixes.map((x) => `- ${x}`), "",
      ];
    }),
    "## 묶음 공통", ...calls.flatMap((c) => (c.common?.length ? [`묶음 ${c.batch}:`, ...c.common.map((x) => `- ${x}`)] : [])),
  ].join("\n");
  fs.writeFileSync(path.join(dir, "vision.md"), md + "\n");
  console.log(`\n${tbl}\n\n평균 지금 ${summary.afterAvg ?? "-"} / 같은 화면 이전 ${summary.beforeAvgSameScreens ?? "-"}, 비용 ${summary.costUsd === null ? "모름" : `$${summary.costUsd}`}\n결과: ${path.relative(ROOT, dir)}/vision.json, vision.md`);
  if (rows.some((r) => r.after === null)) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(2);
});
