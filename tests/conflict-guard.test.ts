import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyConflictGuard, classifyPolarity, detectNumericUnitConflict, detectPolarityConflict,
  type GuardAlignment, type GuardParticipant,
} from "@/domain/conflict-guard";

const mapOf = (pairs: [string, string[]][]) => new Map(pairs);

test("수치+단위 충돌: 서로 다른 초·일·비율·용량 값을 감지한다", () => {
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["타임아웃은 25초로 잡읍시다"]], ["p2", ["타임아웃은 60초가 안전합니다"]]])), true);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["유예 기간 3일"]], ["p2", ["유예 기간 7일"]]])), true);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["오류율 1% 미만"]], ["p2", ["오류율 5% 미만"]]])), true);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["첨부 상한 5MB"]], ["p2", ["첨부 상한 20MB"]]])), true);
});

test("수치+단위 정규화: 같은 물리량(60초=1분, 14일=2주, 1024MB=1GB)은 충돌로 보지 않는다", () => {
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["제한 시간 60초"]], ["p2", ["제한 시간 1분"]]])), false);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["보존 기간 14일"]], ["p2", ["보존 기간 2주"]]])), false);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["한도 1024MB"]], ["p2", ["한도 1GB"]]])), false);
});

test("수치+단위 대조 표현: '60초 대신 25초'와 '60초 유지'는 실제 주장값(25초 vs 60초) 충돌로 잡는다", () => {
  assert.equal(
    detectNumericUnitConflict(mapOf([
      ["p1", ["기존 60초 대신 25초로 줄여야 합니다"]],
      ["p2", ["기존처럼 60초를 유지해야 합니다"]],
    ])),
    true,
  );
});

test("극성 충돌: 긍정(포함·찬성) 대 부정(제외·반대·포함하지 않음)을 구분한다", () => {
  assert.equal(classifyPolarity(["이번 배포에 포함해야 합니다"]), "affirmative");
  assert.equal(classifyPolarity(["이번 배포에 포함하지 않아야 합니다"]), "negative");
  assert.equal(classifyPolarity(["다음 분기로 미루는 편이 낫습니다"]), "negative");
  assert.equal(
    detectPolarityConflict(mapOf([
      ["p1", ["다국어를 이번 배포에 포함해야 합니다"]],
      ["p2", ["다국어는 제외합시다"]],
    ])),
    true,
  );
  assert.equal(
    detectPolarityConflict(mapOf([
      ["p1", ["다국어는 제외해야 합니다"]],
      ["p2", ["이번 범위 밖으로 보류합시다"]],
    ])),
    false,
  );
});

test("applyConflictGuard: 인용 발언이 충돌하는 agreed는 decide로 승격하고, 진짜 합의는 유지한다", () => {
  const participants: GuardParticipant[] = [
    {
      id: "par_1",
      statements: [
        { id: "c_agree_1", type: "card", text: "결제 장애 알림은 슬랙으로 보냅니다", revision: 1 },
        { id: "c_num_1", type: "card", text: "타임아웃은 25초여야 합니다", revision: 1 },
      ],
    },
    {
      id: "par_2",
      statements: [
        { id: "c_agree_2", type: "card", text: "결제 장애 알림은 슬랙 채널을 씁니다", revision: 1 },
        { id: "c_num_2", type: "card", text: "타임아웃은 60초여야 합니다", revision: 1 },
      ],
    },
  ];

  // 모델이 수치 충돌 항목까지 실수로 agreed로 내보낸 경우
  const badModelOutput: GuardAlignment[] = [
    {
      agendaId: "agd_1", bucket: "agreed", category: "term", summary: "알림 채널은 슬랙으로 통일",
      participantIds: ["par_1", "par_2"],
      citations: [{ type: "card", id: "c_agree_1", revision: 1 }, { type: "card", id: "c_agree_2", revision: 1 }],
      route: null, inform: null,
    },
    {
      agendaId: "agd_1", bucket: "agreed", category: "constraint", summary: "타임아웃 기준",
      participantIds: ["par_1", "par_2"],
      citations: [{ type: "card", id: "c_num_1", revision: 1 }, { type: "card", id: "c_num_2", revision: 1 }],
      route: null, inform: null,
    },
  ];

  const guarded = applyConflictGuard({ participants }, badModelOutput);
  assert.equal(guarded[0].bucket, "agreed", "충돌 없는 합의 항목은 agreed로 남는다");
  assert.equal(guarded[1].bucket, "decide", "25초 대 60초 충돌 항목은 decide로 승격된다");
  assert.equal(guarded[1].route, "decide");
});

test("applyConflictGuard: 안건 전체에 충돌이 있는데 모델이 충돌 근거를 빼고 agreed만 낸 경우에도 decide로 승격한다", () => {
  const participants: GuardParticipant[] = [
    { id: "par_1", statements: [{ id: "c1", type: "card", text: "유예 기간은 3일이면 충분합니다", revision: 1 }] },
    { id: "par_2", statements: [{ id: "c2", type: "card", text: "유예 기간은 7일이 필요합니다", revision: 1 }] },
  ];
  const hallucinated: GuardAlignment[] = [{
    agendaId: "agd_1", bucket: "agreed", category: "constraint", summary: "유예 기간을 두기로 합의함",
    participantIds: ["par_1", "par_2"],
    citations: [{ type: "card", id: "c1", revision: 1 }],
    route: null, inform: null,
  }];
  const guarded = applyConflictGuard({ participants }, hallucinated);
  assert.equal(guarded[0].bucket, "decide");
  assert.equal(guarded[0].citations.length, 2, "누락됐던 상대 참석자의 근거 카드까지 함께 묶는다");
});

test("한글 수사(천/만/억): 띄어쓰기 유무·복합 수사·아라비아 숫자 표기를 같은 물리량으로 정규화한다", () => {
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["예산 상한 3만 원"]], ["p2", ["예산 상한 5만 원"]]])), true);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["예산 상한 3만 원"]], ["p2", ["예산 상한 30,000원"]]])), false);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["목표 MAU 5만 명"]], ["p2", ["목표 MAU 10만 명"]]])), true);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["목표 MAU 5만 명"]], ["p2", ["목표 MAU 50,000명"]]])), false);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["일일 처리량 2천 건"]], ["p2", ["일일 처리량 5천 건"]]])), true);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["총예산 1억 5천만 원"]], ["p2", ["총예산 1.5억 원"]]])), false);
  assert.equal(detectNumericUnitConflict(mapOf([["p1", ["총예산 1억 5천만 원"]], ["p2", ["총예산 2억 원"]]])), true);
  assert.equal(
    detectNumericUnitConflict(mapOf([
      ["p1", ["5만 원 대신 3만 원으로 낮춥시다"]],
      ["p2", ["기존처럼 5만 원을 유지합시다"]],
    ])),
    true,
  );
});

test("이중부정 극성: '포함하지 않으면 안 됩니다'·'제외하면 안 됩니다'를 긍정으로 분류해 반대 입장과 충돌을 잡는다", () => {
  assert.equal(classifyPolarity(["이번 배포에 포함하지 않으면 안 됩니다"]), "affirmative");
  assert.equal(classifyPolarity(["다국어 지원을 도입하지 않을 수 없습니다"]), "affirmative");
  assert.equal(classifyPolarity(["보안 감사를 이번 범위에서 제외하면 안 됩니다"]), "affirmative");
  assert.equal(classifyPolarity(["이 안전장치는 없으면 안 됩니다"]), "affirmative");
  assert.equal(
    detectPolarityConflict(mapOf([
      ["p1", ["이번 배포에 포함하지 않으면 안 됩니다"]],
      ["p2", ["이번 배포에서는 제외합시다"]],
    ])),
    true,
  );
});

test("applyConflictGuard: share 또는 decide 항목이 이미 충돌 발언을 인용하고 있으면 무관한 agreed 요약을 변조하지 않는다", () => {
  const participants: GuardParticipant[] = [
    {
      id: "par_1",
      statements: [
        { id: "c_agree_1", type: "card", text: "결제 장애 알림은 슬랙으로 통일합니다", revision: 1 },
        { id: "c_num_1", type: "card", text: "PG 제약상 타임아웃은 25초여야 합니다", revision: 1 },
      ],
    },
    {
      id: "par_2",
      statements: [
        { id: "c_agree_2", type: "card", text: "결제 장애 알림은 슬랙 채널로 보냅니다", revision: 1 },
        { id: "c_num_2", type: "card", text: "타임아웃은 60초를 가정했습니다", revision: 1 },
      ],
    },
  ];

  // share 항목이 PG 25초 제약(c_num_1)을 이미 다루고 있는 정상 정렬 출력
  const alignedWithShare: GuardAlignment[] = [
    {
      agendaId: "agd_1", bucket: "agreed", category: "term", summary: "장애 알림은 슬랙으로 통일",
      participantIds: ["par_1", "par_2"],
      citations: [{ type: "card", id: "c_agree_1", revision: 1 }, { type: "card", id: "c_agree_2", revision: 1 }],
      route: null, inform: null,
    },
    {
      agendaId: "agd_1", bucket: "share", category: "constraint", summary: "PG 타임아웃 25초 제약 공유",
      participantIds: ["par_1"],
      citations: [{ type: "card", id: "c_num_1", revision: 1 }],
      route: "inform", inform: { fromId: "par_1", toIds: ["par_2"], what: "PG 타임아웃 상한 25초" },
    },
  ];

  const guarded = applyConflictGuard({ participants }, alignedWithShare);
  assert.equal(guarded[0].bucket, "agreed", "share가 이미 충돌 제약을 인용했으므로 무관한 agreed 항목을 건드리지 않는다");
  assert.equal(guarded[1].bucket, "share");

  // share/decide가 없고 agreed가 둘일 때는 충돌 발언을 인용한 agreed 항목만 decide로 승격한다
  const twoAgreeds: GuardAlignment[] = [
    alignedWithShare[0],
    {
      agendaId: "agd_1", bucket: "agreed", category: "constraint", summary: "타임아웃도 적당히 합의됨",
      participantIds: ["par_1", "par_2"],
      citations: [{ type: "card", id: "c_num_1", revision: 1 }],
      route: null, inform: null,
    },
  ];
  const guardedTwo = applyConflictGuard({ participants }, twoAgreeds);
  assert.equal(guardedTwo[0].bucket, "agreed", "앞의 무관한 합의는 유지");
  assert.equal(guardedTwo[1].bucket, "decide", "충돌 발언을 인용한 항목만 승격");
  assert.deepEqual(guardedTwo[1].citations.map((c) => c.id), ["c_num_1", "c_num_2"]);
});
