# beforeMeet

회의 전에 역할마다 다른 입장을 공동 목적에 맞춰 미리 가려 주는 서비스. 무엇이 이미 맞고, 무엇이 정보 공유로 풀리고, 무엇을 누가 회의에서 정해야 하는지를 회의 전에 보여 준다.

이 브랜치(`redesign/pre-meeting`)는 재설계 v0다. 이전 제품(개인 자료 검토 작업 공간)은 `main@faa2b5d`에 있다.

## 흐름
1. 여는 사람이 회의·목적·안건(결정권자)·참석자를 등록하고 참석자별 링크를 보낸다.
2. 참석자는 자기 작업물을 올리고, AI가 뽑은 입장 후보를 본인만 보며 확인해 제출한다. 제출 전에는 남의 입장을 볼 수 없다.
3. 여는 사람이 AI로 "답이 갈릴 구체 사례"를 만들어 연다. 참석자는 봉인된 답을 내고, 모두 내면 공개된다.
4. AI가 갈린 지점 후보를 내면 여는 사람이 분류함에서 수락·기각한다(같은 말 다른 뜻 / 서로 모르는 제약 / 우선순위 충돌 / 목적 이해 차이 / 결정권자 없음).
5. 사전 브리프가 조립되어 게시된다. 참석자는 항목에 이의를 걸 수 있다.
6. 결정권자가 결정문을 쓰고 승인하면 판례(BM-0001…)가 된다. 판례는 고치지 않고 대체한다.

AI는 합의를 만들지 않는다. AI 결과는 모두 제안이고, 확정은 사람의 이벤트다. 작업물 원문과 입장 후보는 본인만 본다.

## 실행
Node 24 이상(로컬 26에서 개발, CI는 24).

```sh
npm ci
npm run build
npm run start        # http://127.0.0.1:3010, 이 컴퓨터에서만. 회의 만들기·설정 가능(관리자)
npm run start:lan    # 같은 네트워크의 팀원이 링크로 들어올 때. 관리자 기능은 데이터 폴더 admin-token 값이 필요
```

- AI는 모두의 AI 실험실 게이트웨이로만 호출한다. 키는 `LAB_API_KEY` 또는 macOS 키체인 `aitestbed-team-key`.
- 데이터는 `.data/`(SQLite, 링크 서명 키, 관리자 토큰). git에 넣지 않는다.
- 단계별 모델·추론 강도는 `/settings`에서 바꾼다.

## 검증
```sh
npm run check     # lint, typecheck, 단위·통합 테스트
npm run verify    # check + build + e2e(테스트 모드 고정 AI 응답, 포트 3020)
npm run eval      # 합성 시나리오 3개를 실제 게이트웨이로 평가(비용 약 $3, 수동)
```

테스트 모드(`BM_TEST_MODE=1 BM_AI_TRANSPORT=fixture`)에서는 `e2e/fixtures/ai`의 고정 응답을 쓰고 모든 화면 위에 띠가 보인다. 합성 회의는 `npm run seed:demo -- http://127.0.0.1:<port> <stage>`로 만든다.

## 문서
- 명세: `docs/spec/` — product(제품·원칙), domain(데이터·상태·권한), architecture(구조·API·토큰), ai(게이트웨이·단계·평가), screens(화면), harness(검증 기준)
- 개발 규칙: `AGENTS.md`
- 결정 기록: `docs/decisions/2026-11-01-redesign-pre-meeting.md`
- 평가: `evals/README.md`
