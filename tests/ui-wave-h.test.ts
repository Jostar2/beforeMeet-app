// Wave H("AI 에이전트 시대의 사람 정렬") 핵심 UI 계약 및 정적 불변 조건 검증.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEMO_TEXT, STANCE_CARD_TEXT } from "@/ui/labels";
import { PREVIEW_SCENARIOS } from "@/ui/universal-presets";

const readRepoFile = (relPath: string) =>
  readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

// e2e/demo.spec.ts의 DEMO_UNSUPPORTED와 동일한 체험 화면 금지 조작 문구 정규식
const DEMO_UNSUPPORTED =
  /안건 추가|참석자 추가|회의 백업 받기|사례 직접 추가|입장 후보 뽑기|자료에서 추출|파일 선택|링크 재발급|결정 노트 연결/;

describe("Wave H 1: 홈 미리보기 시나리오(PREVIEW_SCENARIOS) 에이전트 작업물 출처", () => {
  test("4개 범용 도메인 모든 참석자(people 3명 + me)에 비어 있지 않은 agentWork가 존재한다", () => {
    assert.equal(PREVIEW_SCENARIOS.length, 4);
    assert.deepEqual(
      PREVIEW_SCENARIOS.map((s) => s.id),
      ["corp", "public", "field", "product"],
    );

    for (const scenario of PREVIEW_SCENARIOS) {
      assert.equal(scenario.people.length, 3, `${scenario.id}: people 3명`);
      for (const person of scenario.people) {
        assert.equal(typeof person.agentWork, "string", `${scenario.id}/${person.id}: agentWork 타입`);
        assert.ok(
          person.agentWork.trim().length > 0,
          `${scenario.id}/${person.id}(${person.roleLabel}): agentWork가 비어 있음`,
        );
      }
      assert.equal(typeof scenario.me.agentWork, "string", `${scenario.id}/me: agentWork 타입`);
      assert.ok(
        scenario.me.agentWork.trim().length > 0,
        `${scenario.id}/me(${scenario.me.roleLabel}): agentWork가 비어 있음`,
      );
    }
  });

  test("ProductPreview.tsx가 잠김·공개·갈림 3단계에서 agentWork 출처를 그린다", () => {
    const src = readRepoFile("src/ui/home/ProductPreview.tsx");
    assert.match(src, /p\.agentWork/);
    assert.match(src, /scenario\.me\.agentWork/);
    assert.match(src, /splitPair\[0\]\.agentWork/);
    assert.match(src, /splitPair\[1\]\.agentWork/);
  });
});

describe("Wave H 2: 홈 히어로 카피(DEMO_TEXT) 풍자 훅(H1) 및 끝 낱말('맞춥니다') 계약", () => {
  test("homeHeading이 풍자 훅+사람 의도 정렬(2줄, 끝 낱말 '맞춥니다')을, homeEyebrow·homeDescription이 미팅 전 사전 조율 컨셉을 담는다", () => {
    assert.equal(DEMO_TEXT.homeHeading.length, 2);
    assert.match(DEMO_TEXT.homeHeading[0], /AI가 쓰고 AI가 반박하는 시대/, "homeHeading[0] 문제 훅 첫 줄");
    assert.match(DEMO_TEXT.homeHeading[1], /숨겨진 사람의 의도부터 맞춥니다/, "homeHeading[1] 사람의 의도 정렬 둘째 줄");

    const secondLine = DEMO_TEXT.homeHeading[1];
    const lastSpace = secondLine.lastIndexOf(" ");
    assert.ok(lastSpace > 0, "homeHeading[1]에 마지막 낱말 구분 공백이 있어야 한다");
    assert.equal(secondLine.slice(lastSpace + 1), "맞춥니다");

    assert.match(
      DEMO_TEXT.homeEyebrow,
      /미팅 전 사전 조율/,
      "homeEyebrow 정체성 요약('미팅 전 사전 조율 · beforeMeet') 포함",
    );

    assert.match(DEMO_TEXT.homeDescription, /AI 결과물/, "homeDescription AI 결과물 핑퐁 문제 맥락");
    assert.match(DEMO_TEXT.homeDescription, /이제 그만\./, "homeDescription 단호한 끊기('이제 그만.') 포함");
    assert.match(DEMO_TEXT.homeDescription, /대화|작업물/, "homeDescription 대화·작업물 맥락");
    assert.match(DEMO_TEXT.homeDescription, /사람.*의도/, "homeDescription 사람의 진짜 의도 맥락");
    assert.match(DEMO_TEXT.homeDescription, /갈린 지점/, "homeDescription 갈린 지점 정렬 맥락");
  });
});

describe("Wave H 3: 내 입장 추출 전환 문구(STANCE_CARD_TEXT.toExtract) 이중 계약", () => {
  test("STANCE_CARD_TEXT.toExtract가 /자료에서 추출/ E2E 계약과 AI 대화 맥락을 모두 만족한다", () => {
    assert.match(STANCE_CARD_TEXT.toExtract, /자료에서 추출/, "/자료에서 추출/ 셀렉터 호환");
    assert.match(STANCE_CARD_TEXT.toExtract, /AI\s*대화/, "AI 대화 추출 맥락 포함");

    const stanceTabSrc = readRepoFile("src/ui/workspace/StanceTab.tsx");
    assert.match(
      stanceTabSrc,
      /!view\.me\.submitted\s*&&\s*!demo\s*&&\s*method\s*===\s*"response"[\s\S]*?STANCE_CARD_TEXT\.toExtract/,
      "체험 회의(demo)에서는 STANCE_CARD_TEXT.toExtract 버튼을 노출하지 않는다",
    );
  });
});

describe("Wave H 4: PrepSteps.tsx 체험 AI 대화 근거 영역 DEMO_UNSUPPORTED 무결성", () => {
  test("DEMO_UNSUPPORTED 정규식이 e2e/demo.spec.ts 정본과 일치한다", () => {
    const demoSpec = readRepoFile("e2e/demo.spec.ts");
    const match = /const\s+DEMO_UNSUPPORTED\s*=\s*\/([^/]+)\/;/.exec(demoSpec);
    assert.ok(match, "e2e/demo.spec.ts에서 DEMO_UNSUPPORTED 정의를 찾을 수 있어야 한다");
    assert.equal(match[1], DEMO_UNSUPPORTED.source);
  });

  test("PrepSteps.tsx의 체험 AI 대화 근거 영역과 체험 제출 제목에 DEMO_UNSUPPORTED 금지 문구가 섞이지 않았다", () => {
    const src = readRepoFile("src/ui/workspace/stance/PrepSteps.tsx");
    const demoBranchMatch = /\{demo\s*\?\s*\(([\s\S]*?)\)\s*:\s*\(<>/.exec(src);
    assert.ok(demoBranchMatch, "PrepSteps.tsx에 demo 전용 AI 대화 근거 분기가 존재해야 한다");

    const demoOriginSection = demoBranchMatch[1];
    assert.match(demoOriginSection, /id="demo-agent-origin"/);
    assert.match(demoOriginSection, /AI 대화/);
    assert.match(demoOriginSection, /파기/);
    assert.doesNotMatch(
      demoOriginSection,
      DEMO_UNSUPPORTED,
      "체험 AI 대화 근거 영역에 DEMO_UNSUPPORTED 금지 문구가 포함되면 안 된다",
    );
    assert.doesNotMatch(demoOriginSection, /체험 회의에서는 이 기능을 쓸 수 없습니다/);

    const shareTitleMatch = /id="stance-share"[\s\S]*?title=\{demo\s*\?\s*"([^"]+)"/.exec(src);
    assert.ok(shareTitleMatch, "PrepSteps.tsx stance-share의 demo 전용 제목이 존재해야 한다");
    assert.doesNotMatch(shareTitleMatch[1], DEMO_UNSUPPORTED);
  });
});

describe("Wave H 5: PrecedentScreen.tsx '에이전트 기준 복사' 흐름 및 UI 경계", () => {
  test("결정 노트 상세에 사람이 승인한 기준을 복사하는 '에이전트 기준 복사' 흐름이 존재한다", () => {
    const src = readRepoFile("src/ui/casebook/PrecedentScreen.tsx");
    assert.match(src, /async function copyAgentContext\(\)/, "copyAgentContext 핸들러 존재");
    assert.match(src, /# 확정된 팀 결정 기준 \[\$\{detail\.code\}\]/, "결정 노트 코드 포함 헤더");
    assert.match(src, /사람이 최종 승인한 합의 기준/, "사람 최종 승인 원칙 명시");
    assert.match(src, /copySampleText\(lines\.join\("\\n"\)\)/, "클립보드 복사 유틸 호출");
    assert.match(src, /"에이전트 기준 복사"/, "기본 버튼 라벨");
    assert.match(src, /"에이전트 기준 복사됨"/, "복사 완료 피드백 라벨");
    assert.match(src, /Claude·ChatGPT·Cursor/, "다음 AI 에이전트 활용 안내 문구");
  });

  test("Wave H 수정 UI 파일들이 src/server/, src/ai/, node:* 경계를 위반하지 않는다", () => {
    const uiBoundaryRe =
      /(?:from|require\(|import\()\s*["'](?:@\/(?:server|ai)\/|(?:\.\.\/)+(?:server|ai)\/|node:)[^"']*["']/;
    const waveHUiFiles = [
      "src/ui/universal-presets.ts",
      "src/ui/labels.ts",
      "src/ui/home/ProductPreview.tsx",
      "src/ui/workspace/StanceTab.tsx",
      "src/ui/workspace/stance/PrepSteps.tsx",
      "src/ui/workspace/stance/OthersCards.tsx",
      "src/ui/workspace/stance/ArtifactPanel.tsx",
      "src/ui/casebook/PrecedentScreen.tsx",
    ];
    for (const file of waveHUiFiles) {
      const lines = readRepoFile(file).split(/\r?\n/);
      for (const [idx, line] of lines.entries()) {
        const trimmed = line.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
        assert.doesNotMatch(line, uiBoundaryRe, `${file}:${idx + 1} UI 경계 위반`);
      }
    }
  });
});
