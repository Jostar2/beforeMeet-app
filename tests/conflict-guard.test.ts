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
