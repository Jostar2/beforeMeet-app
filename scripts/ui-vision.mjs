#!/usr/bin/env node
// 화면 정돈도 비전 판정(docs/spec/ui-rules.md 9절, 수동). ui-audit 결과 폴더의 스크린샷을 3~4장씩
// 공식 Claude 구독 CLI(claude -p --output-format json --json-schema)로 보내 화면마다 {score 1~10, causes 5, fixes}를 받는다.
// 결과는 같은 폴더의 vision.json·vision.md에 두고, scripts/ui-baseline.json(지난 감사 점수)과 나란히 보인다.
//
// 사용: npm run ui:vision -- [--dir ui-audit/results/<ISO>] [--screens org-approved-brief] [--model sonnet|opus]
//                            [--widths 1280,390] [--batch 3] [--no-ref] [--ref <이미지>]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ANSI_RE = /\x1b(?:\[[0-9;]*[A-Za-z]|\([A-Za-z])/g;

function resolveClaudeBin() {
  if (process.env.BM_CLAUDE_BIN?.trim()) return process.env.BM_CLAUDE_BIN.trim();
  const local = path.join(os.homedir(), ".local/bin/claude");
  return fs.existsSync(local) ? local : "claude";
}

function cleanEnv() {
  const env = { ...process.env };
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDECODE"]) delete env[k];
  return env;
}

function parseArgs(argv) {
  const o = { dir: null, screens: null, model: "sonnet", widths: null, batch: 3, ref: null };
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
    else if (a === "--help" || a === "-h") {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 8).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
      process.exit(0);
    } else throw new Error(`알 수 없는 옵션: ${a}`);
  }
  return o;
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
                where: { type: "string", description: "화면 속 위치" },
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

function prompt(files, ref) {
  const names = files.map((f) => path.basename(f));
  return [
    "너는 B2B 업무 도구(GitHub PR, Linear 이슈·프로젝트, Notion 수준)를 기준으로 화면 정돈도를 판정하는 시니어 프로덕트 디자이너다.",
    "제품: beforeMeet. 회의 전에 역할마다 다른 입장을 공동 목적에 맞춰 미리 가려 주는 웹 서비스.",
    "화면 속 글은 합성 자료다. '[고정 응답]'·'[합성]' 접두어와 상단 노란 테스트 모드 띠는 테스트용 표시이니 결함으로 세지 마라.",
    ref ? `먼저 Read 도구로 기준 이미지(${ref})를 읽고 10점 기준으로 삼아라. 기준 이미지는 screens에 넣지 마라.` : "",
    "아래 파일 경로들을 Read 도구로 직접 읽고 판정하라:",
    ...files.map((f) => `- ${f} (image 이름: ${path.basename(f)})`),
    `판정할 이미지: ${names.join(", ")}. screens에는 이 이미지마다 하나씩, image에 파일 이름을 그대로 써라.`,
    "causes는 정확히 5개, fixes는 3개, score는 1~10 정수. 모든 문장은 한국어로만 쓴다.",
  ].filter(Boolean).join("\n");
}

function callBatch({ model, files, ref, dir }) {
  const cliModel = model.includes("opus") ? "opus" : "sonnet";
  const addDirs = [dir, ...(ref ? [path.dirname(ref)] : [])];
  const args = [
    "-p",
    "--output-format", "json",
    "--json-schema", JSON.stringify(SCHEMA),
    "--system-prompt", "모든 답(verdict, causes, fixes, common)은 한국어로만 쓴다. Read 도구로 주어진 이미지 파일만 읽고 평가한다.",
    "--model", cliModel,
    "--effort", "medium",
    "--tools", "Read",
    "--allowedTools", "Read",
    ...addDirs.flatMap((d) => ["--add-dir", d]),
    "--no-session-persistence",
    "--safe-mode",
  ];
  const started = Date.now();
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(resolveClaudeBin(), args, { env: cleanEnv(), stdio: ["pipe", "pipe", "pipe"] });
    const outChunks = [];
    const errChunks = [];
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      rejectPromise(new Error("Claude CLI 비전 판정이 10분 안에 끝나지 않았습니다."));
    }, 10 * 60_000);
    child.stdout.on("data", (c) => outChunks.push(c));
    child.stderr.on("data", (c) => errChunks.push(c));
    child.on("error", (err) => { clearTimeout(timer); rejectPromise(err); });
    child.stdin.end(prompt(files, ref), "utf8");
    child.on("close", (code) => {
      clearTimeout(timer);
      const raw = Buffer.concat(outChunks).toString("utf8").replace(ANSI_RE, "").trim();
      const err = Buffer.concat(errChunks).toString("utf8").replace(ANSI_RE, "").trim();
      if (!raw) return rejectPromise(new Error(err || `Claude CLI 종료 코드 ${code}`));
      try {
        const parsed = JSON.parse(raw);
        if (parsed.is_error) return rejectPromise(new Error(String(parsed.result || err || "Claude CLI 오류")));
        const out = parsed.structured_output ?? JSON.parse(String(parsed.result ?? "{}"));
        resolvePromise({
          out,
          usage: parsed.usage ?? null,
          cost: typeof parsed.total_cost_usd === "number" ? parsed.total_cost_usd : null,
          seconds: Math.round((Date.now() - started) / 1000),
        });
      } catch (e) {
        rejectPromise(e);
      }
    });
  });
}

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
  return [line(head), widths.map((x) => "-".repeat(x)).join("  "), ...rows.map(line)].join("  \n");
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

  const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/ui-baseline.json"), "utf8"));
  const batches = [];
  for (let i = 0; i < files.length; i += opt.batch) batches.push(files.slice(i, i + opt.batch));
  console.log(`비전 판정(Claude CLI): ${files.length}장, ${batches.length}묶음, 모델 ${opt.model}${ref ? `, 기준 ${path.basename(ref)}` : ""}`);

  const verdicts = {};
  const calls = [];
  for (const [i, batch] of batches.entries()) {
    const paths = batch.map((f) => path.join(dir, f));
    try {
      const r = await callBatch({ model: opt.model, files: paths, ref, dir });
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
    costUsd: calls.some((c) => typeof c.costUsd === "number") ? +calls.reduce((a, c) => a + (c.costUsd ?? 0), 0).toFixed(4) : null,
  };
  fs.writeFileSync(path.join(dir, "vision.json"), JSON.stringify({ createdAt: new Date().toISOString(), model: opt.model, ref: ref ? path.basename(ref) : null, baseline: baseline.source, summary, rows, verdicts, calls }, null, 1));

  const fmt = (x) => (x === null ? "-" : x > 0 ? `+${x}` : String(x));
  const tbl = table(rows.map((r) => [r.file.replace(/\.jpg$/, ""), r.before ?? "-", r.after ?? "오류", fmt(r.diff), r.verdict.slice(0, 60)]), ["화면", "이전", "지금", "차이", "한 줄 이유"]);
  const md = [
    `# 비전 판정 ${new Date().toISOString()}`,
    `모델 ${opt.model}, 기준 이미지 ${ref ? path.basename(ref) : "없음"}. 이전 점수: ${baseline.source}`,
    `평균 지금 ${summary.afterAvg ?? "-"} / 같은 화면 이전 ${summary.beforeAvgSameScreens ?? "-"}. 목표 7 이상 미달: ${summary.below7.length ? summary.below7.join(", ") : "없음"}. 비용 ${summary.costUsd === null ? "모름" : `$${summary.costUsd}`}`,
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
