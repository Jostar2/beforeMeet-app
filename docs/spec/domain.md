# 도메인 모델, 상태, 불변 조건

코드의 정본은 `src/domain/types.ts`다. 이 문서와 코드가 다르면 둘 다 고친다.

## 용어 정본: 사용자 노출 `결정 노트` ↔ 내부 `Precedent` (2026-12-10)
- 사용자에게 보이는 이름은 **`결정 노트`**다(옛 "판례"·"판례집"). 이 문서의 "판례"는 내부 엔티티 `Precedent`를 가리키며 화면에서는 "결정 노트"로 보인다.
- 내부 식별자는 유지한다: 엔티티 `Precedent`, 필드 `precedentLinks`·`supersededBy`, 명령 `link-precedent`, id 접두사 `prc_`, 코드 `BM-0001`, 경로 `/casebook`, 설정 키 `precedent.seqFloor`, 브리프 섹션 `precedents`. 이름을 바꾸는 마이그레이션은 하지 않는다(저장 데이터·백업·링크 호환).
- 화면 문구는 `src/ui/labels.ts` 한 곳에서 정한다. 서버 오류 문장처럼 사용자에게 가는 문장에 "판례"를 새로 쓰지 않고 "결정 노트"를 쓴다.

## 저장
- 서버 로컬 SQLite(`node:sqlite`, 파일 `.data/beforemeet.sqlite`, gitignore). 테스트는 `:memory:`.
- 모든 쓰기는 `dispatch(actor, command)` 한 곳으로 들어온다. 한 명령 = 한 트랜잭션 = 1개 이상의 이벤트.
- id는 접두사 + UUID(`mtg_`, `par_`, `agd_`, `art_`, `cand_`, `card_`, `para_`, `case_`, `ans_`, `div_`, `con_`, `brf_`, `dec_`, `act_`, `prc_`, `run_`, `evt_`). 시각은 ISO 문자열.
- 참석자 순서는 `createdAt`, 그다음 id다(AI 입력의 `participants[]`, 브리프, 사례 답 대상, 백업). id는 무작위라 같은 시각이면 순서가 매번 달라지므로, 회의 생성 때 함께 만드는 참석자는 입력 순서(여는 사람 먼저)대로 `createdAt`을 1ms씩 늘린다.
- 수정 가능한 공유 객체(입장 카드, 사례, 결정)는 `revision`을 갖는다. 수정 명령은 `expectedRevision`을 받고 다르면 `ConflictError`.

## 엔티티
| 엔티티 | 핵심 필드 | 보는 사람 |
|---|---|---|
| Meeting | title, scheduledAt?, goal?, nonGoals?, successCriteria?, inviteCode?(여는 사람만), inviteOpen, githubRepo?, githubBaseBranch?, githubDocsPath?, createdAt | 참석자(`inviteCode`는 여는 사람만) |
| Participant | meetingId, name, roleLabel(자유 텍스트), isOrganizer, tokenVersion | 참석자 |
| AgendaItem | meetingId, position, question, context?, ownerId?(Participant), reversibility: `one-way`/`two-way`/`unknown` | 참석자 |
| Artifact | participantId, kind: `doc`/`code`/`config`/`design-note`/`ai-chat`/`other`, name, content, sha256, lineCount | **소유자만** |
| StanceCandidate | participantId, agendaId?, kind, text, evidence: {artifactId, startLine, endLine, quote}[], needsConfirmation, status: `pending`/`included`/`excluded`/`deferred`, aiRunId | **소유자만** |
| StanceCard | participantId, agendaId?(null이면 목적 이해 카드), kind: `requirement`/`constraint`/`priority`/`assumption`/`question`/`goal`, text, origin: `ai-verbatim`/`ai-edited`/`manual`, candidateId?, revision, status: `draft`/`shared`/`withdrawn` | draft는 소유자만, shared는 참석자 |
| Submission | participantId, submittedAt? | 참석자 |
| Paraphrase | cardId, cardRevision, authorId, text, status: `pending`/`confirmed`/`rejected`/`stale`, reason? | 참석자 |
| Case | agendaId, scenario, question, rationale, predicted: {participantId, answer, cardIds[]}[], discriminating, origin, revision, status: `draft`/`open`/`revealed`, outcome: `aligned`/`diverged`/null, revealedAt?, missingAtReveal[] | draft는 여는 사람만 |
| CaseAnswer | caseId, participantId, stance: `answer`/`not-mine`, answer, reason, cardIds[], revision | 공개 전에는 본인만 |
| Divergence | meetingId, agendaId?, caseIds[], category: `term`/`constraint`/`priority`/`goal`/`owner`, summary, participantIds[], citations: Ref[], route: `inform`/`decide`/`clarify-goal`, inform?: {fromId, toIds[], what}, origin: `ai`/`manual`, status: `candidate`/`accepted`/`declined`/`merged`/`snoozed`, declineReason?, mergedInto?, evidenceChanged | 여는 사람은 전부, 나머지는 accepted만 |
| Concern | targetType: `brief-item`/`decision`/`divergence`, targetId, raiserId, text, status: `open`/`resolved`/`dismissed`, resolvedBy?, reason? | 참석자 |
| Brief | meetingId, version, content(BriefContent JSON), organizerNote?, publishedBy, publishedAt | 참석자 |
| Decision | meetingId, agendaId, divergenceIds[], ownerId, statement, rationale, dissent?, consequences?, confirmation?, reviewAt?, appliesWhen?, origin: `ai-draft`/`ai-edited`/`manual`, revision, status: `draft`/`approved`/`rejected`/`postponed`, approvedRevision?, approvedAt? | 참석자 |
| ActionItem | decisionId, assigneeId, text, status: `proposed`/`accepted`/`reflected`, link? | 참석자 |
| Precedent (화면 이름 `결정 노트`) | code(`BM-0001`, 재사용 안 함), decisionId, meetingId, snapshot(JSON), status: `active`/`superseded`, supersededBy? | 판례집 접근자("판례집 열람 범위") |
| AiRun | stage: `extract`/`cases`/`compare`/`decision-draft`, model, effort, status: `queued`/`running`/`succeeded`/`failed`, error?, actorId, privateTo?(participantId), inputHash, request(실행기 내부용, 뷰에 안 나감), staleInput, created, dropped, usage?, startedAt, finishedAt? | privateTo가 있으면 그 사람만 |
| Event | actorId, type, targetType, targetId, revision?, payload, privateTo?, at | privateTo가 있으면 그 사람만 |

`Ref`는 `{type: "card"|"answer"|"paraphrase", id, revision}`. 바꿔 말하기는 고칠 수 없으므로 그 Ref의 revision은 항상 1이다. 공유 산출물의 인용은 이것만 쓴다. Artifact나 StanceCandidate를 가리키는 Ref는 공유 객체에 저장할 수 없다.

## 상태 전이와 권한
- **회의 만들기:** 관리자만(architecture.md "관리자"). 그래서 링크를 가진 사람은 관리자가 만든 회의의 참석자, 곧 팀이다. 예외: 혼자 체험 회의는 누구나 만든다(아래 "혼자 체험 회의").
- **링크 및 초대코드 합류:** 링크는 발급 응답(회의 생성, 초대코드 합류 `POST /api/join`, `add-participant`, `rotate-link`, `rotate-own-link`)에서 한 번만 나가고 뷰에는 없다. 일반 회의는 생성 시 `BM-XXXXXX` 초대코드(`inviteOpen=true`)가 자동 발급되며(체험 회의는 `null`), 합류 전 미리보기(`GET /api/join?code=`)는 회의 제목·목적·안건 질문·주관자 이름·참석자 수·요금제 상한만 반환하고 원문·입장 카드·답변·토큰은 절대 내보내지 않는다. 합류(`joinMeetingByCode`) 시 중복 이름과 요금제 인원 상한을 검사하고 `participant.joined` 이벤트를 남긴다. 여는 사람은 초대코드 합류를 열거나 닫고(`set-invite-open`), 새 코드로 재발급해 이전 코드를 무효화하며(`rotate-invite-code`), 회의 GitHub 저장소·기준 브랜치·문서 경로를 설정할 수 있다(`set-github-repo`). 여는 사람은 남의 링크를 재발급할 수 있다(`rotate-link`, 공유 이벤트 `participant.link-rotated`로 당사자가 안다). 참석자는 누구나 자기 링크를 새로 받을 수 있다(`rotate-own-link`, 제출 전에도 됨, 공유 이벤트 `participant.link-claimed`). 이벤트에는 링크 값을 넣지 않는다.
- **판례집(화면: 결정 노트 목록) 열람 범위:** 참석자 토큰으로는 **본인이 속한 회의에서 생성된 판례(본인 입장 제출 완료 후)** 또는 **해당 회의에 `precedentLinks`로 연결된 판례만** 볼 수 있다(목록·상세·Markdown·대체 관계 코드 모두 동일). 제출 전 열람 금지와 회의 간 격리를 동시에 보장하며, 관리자 권한은 서버 전체 판례를 열람한다.
- **입장 후보:** AI가 `pending`으로 만든다. 소유자만 `included`(카드 생성, 수정하면 origin `ai-edited`)/`excluded`/`deferred`로 바꾼다. 제외한 후보와 같은 문장은 다시 만들지 않는다(같은 정규화 텍스트면 저장 생략).
- **제출과 원문 파기:** 소유자만. 조건: `pending` 후보 0개, 목적 이해 카드 1개 이상, 진행 중인 `extract` 실행 없음(직접 답변 경로는 모든 안건 답변 제출). 제출하면 그 사람의 draft 카드가 모두 `shared`가 되고, 서버에 저장된 작업물(`artifacts.content = ""`, `purgedAt`)·붙여넣기(`pastes.content = null`, `purgedAt`) 원문은 즉시 비운 뒤 `VACUUM` + WAL 체크포인트로 디스크에서도 파기한다. **참석자 제외(`remove-participant`) 시에도 해당 참석자의 비공개 작업물·붙여넣기 원문 및 입장 후보(`StanceCandidate`) 인용을 즉시 파기**한다. 제출(`submissions.submittedAt`) 뒤에는 원문을 새로 두지 않는다: `add-artifact`·`add-artifacts`·`add-paste`는 `invalid`다. 모든 안건 제출로 열람이 열린 뒤 새로 생긴 안건도 붙여넣기는 안 되고 직접 답변만 한다. 스키마 9 → 10 마이그레이션은 이 규칙 전에 제출을 마친 참석자에게 남은 붙여넣기 원문을 비우고 그때 시각을 `purgedAt`으로 남긴다(이미 지운 행은 그대로).
- **제출 전 열람 금지:** 제출하지 않은 참석자에게는 남의 입장에서 나온 것을 내려주지 않는다(여는 사람 포함): 남의 shared 카드, 바꿔 말하기(내가 쓴 것 제외), 사례와 답, 분류 항목, 브리프(게시본·초안), 결정, 후속 작업, 연결 판례, 공유 AI 실행, 회의 구성 외의 공유 이벤트. 보이는 것은 회의 정보, 안건, 참석자와 제출 여부, 내 것, 내가 건 이의다. 타임라인의 남의 제출 이벤트(`stance.submitted`)는 누가 제출했는지만 보이고 payload(제출한 카드 수)는 비운다. 남의 입장에서 나온 개수(안건별 shared 카드·열린 사례·공개 사례·수락 항목 수, 참석자별 카드·답 수)도 0으로 내려준다. 카드 라벨 번호(#n)는 행위자가 볼 수 있는 카드 안에서 매긴다. 같은 이유로 그것을 다루는 명령(사례, 답, 비교, 분류, 브리프, 판례 연결, 이의, 결정, 후속 작업, 바꿔 말하기)도 제출 전에는 `forbidden`이다(dispatch). 여는 사람도 먼저 제출한다.
- **카드 수정:** 소유자만. shared 카드 수정 → revision+1, 그 카드를 가리키던 `pending`/`confirmed` Paraphrase는 `stale`, 그 카드나 그 카드의 바꿔 말하기를 인용한 Divergence(candidate·accepted·snoozed·declined)와 그 Divergence를 연결한 draft Decision은 `evidenceChanged=true`, approved Decision의 판례에는 "근거 변경됨" 표시(판례 내용은 그대로). 철회 → `withdrawn`, 인용 화면에는 "[철회됨]"으로 나온다.
- **바꿔 말하기:** 카드 소유자가 아닌 제출자가 쓴다. 카드 소유자만 `confirmed`/`rejected`(사유 필수). `confirmed`가 상대이해. `rejected`는 `term` 분류 Divergence 후보를 자동으로 만들지 않는다. 대신 분류함에 "바꿔 말하기 거절" 신호로 보이고, 현재 카드 revision의 거절(`cardRevision`이 카드의 지금 revision과 같은 것)만 비교·정렬 단계 입력이 된다. 카드가 고쳐져도 거절은 `rejected`로 남고 분류함에 "판 N에 씀"으로 보인다. 바꿔 말하기 인용은 대상 카드가 shared이고 그 revision이 `cardRevision`과 같을 때만 현재 근거다. 응답 시점에 카드 revision이 바뀌었으면 `invalid`(카드 수정 연쇄가 이미 stale로 바꿔 둔다).
- **사례:** AI 또는 여는 사람이 `draft` 생성. 여는 사람만 수정·`open`. 답은 `open`일 때 본인만 제출·수정. 공개: 답 대상자(제출자 중 여는 사람이 지정, 기본 전원)가 모두 내면 자동으로 `revealed`, 또는 여는 사람이 강제 공개(미제출자 `missingAtReveal`에 기록, 이벤트 남김). 참석자를 빼서 남은 답 대상자가 모두 낸 상태가 되면 같은 트랜잭션에서 자동 공개(`missingAtReveal` 빈 배열, 이벤트 payload `{reason: "participant-removed"}`). 공개 뒤 답 수정 불가.
- **분류함:** AI 비교가 `candidate`를 만든다. 여는 사람만 `accepted`(분류·경로 확정)/`declined`(사유 필수)/`merged`/`snoozed`, 그리고 되돌리기(`reopen` → candidate). 수락한 항목은 `edit`로 분류·경로·요지·전달 내용을 고칠 수 있다(상태 유지, 그 항목을 연결한 draft Decision은 `evidenceChanged=true`). 병합은 같은 안건 안에서만 되고, 원본이 evidenceChanged면 대상을 연결한 draft Decision도 `evidenceChanged=true`. 병합된 원본에 걸린 열린 이의는 대상을 연결한 결정의 승인을 막는다. 여는 사람은 수동 Divergence도 만들 수 있다(origin `manual`, 바로 `accepted`). 사례에 `accepted` Divergence가 연결되면 사례 outcome은 `diverged`. 여는 사람은 `revealed`이고 열린 Divergence(그 사례를 caseIds에 가진 `candidate`·`snoozed`·`accepted`)가 없는 사례를 `aligned`로 표시할 수 있다.
- **브리프:** 초안은 DB 상태에서 매번 결정적으로 계산(`compileBrief`). 게시는 여는 사람만, 스냅샷 version+1. `candidate` Divergence는 브리프에 들어가지 않는다.
- **이의:** 참석자 누구나. `resolved`는 건 사람만. `dismissed`는 대상 Decision의 결정권자(브리프 항목·Divergence면 여는 사람)만, 사유 필수. 작업공간 우측 인스펙터(ui-rules 17.3)에서 거는 이의도 같은 `Concern` 명령이며, 대상(`targetType`·`targetId`)은 인스펙터 맨 위 대상 표시와 같아야 한다. 인스펙터가 따로 만드는 도메인 상태는 없다.
- **결정:** 해당 안건 결정권자만 작성·승인. **한 안건에 결정을 여러 건 둘 수 있다.** 같은 갈린 지점·정렬 항목은 작성 중(`draft`)이거나 승인된 결정 하나에만 연결된다(연결이 빈 결정은 그 안건 전체로 본다. 반려·미룸은 연결을 풀고, 승인된 결정의 판례를 `supersedes`로 대체하는 새 결정은 같은 항목을 다시 연결할 수 있다). **내용 결정 항목** = 수락된 Divergence 중 route `decide`이고 category가 `goal`·`owner`가 아닌 것, 수락된 `decide` Alignment 중 같은 조건인 것(`src/domain/decision-basis.ts`). `inform`·`clarify-goal`·`owner`·`goal` 항목은 결정 입력이 아니다. AI 초안(origin `ai-draft`)은 `draft-decision {agendaId, divergenceIds?}`로 결정권자가 요청한다. `divergenceIds`가 없으면 아직 어떤 결정에도 연결되지 않은 내용 결정 항목 전부, 있으면 그 가운데 연결되지 않은 것만 받는다. 내용 결정 항목이 없거나 모두 연결돼 있으면 거부하고(결정권자 불명 항목만 있으면 "누가 정할지부터" 안내), 입력은 그 항목과 인용 카드·답뿐이다. 같은 안건의 AI 초안은 한 번에 하나만 돈다. 승인 조건: 결정권자 지정됨, `open` Concern 0개(대상: 이 결정, 연결한 Divergence, 브리프 항목 `decide:<agendaId>`·`decide-aln:<agendaId>` 및 해당 안건의 `inform:<id>`·`inform-aln:<id>`·`owner-div:<id>`), statement·rationale 비어 있지 않음, evidenceChanged false. 승인하면 `approvedRevision` 고정, Precedent 생성(수락된 `decide` Alignment도 스냅샷에 포함). 결정마다 따로 승인하고 판례도 결정마다 하나다. 다른 결정(같은 안건 포함)에 건 이의와 이 결정에 연결되지 않은 항목의 이의는 승인을 막지 않지만, 안건 단위 브리프 항목(`decide:<agendaId>`)의 이의는 그 안건의 모든 결정을 막는다. 승인 뒤 수정 금지.
- **대체:** 새 결정이 승인될 때 `supersedes: precedentId`를 주면 같은 트랜잭션에서 옛 판례 `superseded`, 양쪽 링크.
- **후속 작업:** 결정권자가 제안, 담당자만 `accepted`, 담당자만 `reflected`(link 필수).
- **결정권자 없는 안건:** 결정 작성 불가. 브리프 owner 블록에 들어간다. 여는 사람이 결정권자를 지정하면 풀린다.

## 준비도 단계 (화면 표시용, `view.ts` computePhase)
제출 0 → `setup`, 일부 제출 → `collecting`, 전원 제출 또는 공개 사례 ≥1 → `comparing`, candidate 분류 항목 있음 → `triage`, 게시본 있음 → `briefed`, 결정 하나라도 있음 → `deciding`, 결정권자 있는 모든 안건에 approved 결정 → `done`. 뒤 규칙이 앞 규칙을 이긴다.

## 브리프 조립 (`compileBrief`, 순수 함수)
입력: 회의, 안건, 참석자, 제출, shared 카드, 공개 사례와 답, accepted Divergence, 열린 Concern, 연결 판례. 출력 섹션 순서:
1. `goal`: 회의 목적 없음, 또는 category `goal`/route `clarify-goal` Divergence 존재. 목적 이해 카드들을 나란히 인용.
2. `owner`: 결정권자 없는 안건, category `owner` Divergence.
3. `aligned`: outcome `aligned` 사례(근거: 공개된 답).
4. `inform`: route `inform` Divergence(누가 → 누구에게, 무엇을).
5. `decide`: route `decide` Divergence를 안건별로 묶고 결정권자, 되돌림 가능성 표시.
6. `pending`: 미제출 참석자, 공개되지 않은 사례, 비교하지 않은 안건(accepted 항목도, outcome이 정해진 공개 사례도 없는 안건).
7. `precedents`: 연결된 active 판례.
`goal`(목적 차이), `aligned`, `inform`, `decide` 항목은 Ref 인용이 있어야 만든다. `owner`, `pending`, `precedents`와 "목적 미정"은 구조 사실이라 인용 없이 만든다. 항목 key는 결정적이다(`goal`, `owner:<agendaId>`, `owner-div:<divId>`, `aligned:<caseId>`, `inform:<divId>`, `decide:<agendaId>`, `pending:submit:<participantId>`, `pending:case:<caseId>`, `pending:agenda:<agendaId>`, `precedent:<precedentId>`). 정렬은 안건 position, 그다음 id. 열린 Concern은 key로 항목에 붙는다(뷰에서).

## 불변 조건 (테스트로 지킨다)
1. 소유자가 아닌 행위자의 어떤 뷰·API 응답에도 Artifact.content, StanceCandidate, evidence quote, privateTo가 다른 AiRun/Event가 나오지 않는다.
2. 제출 전 참석자에게 남의 shared 카드·공개 전 답이 나오지 않는다.
3. AI 단계 함수는 상태를 `pending`/`candidate`/`draft`로만 만든다. 확정 상태로의 전이는 사람 명령에만 있다.
4. 승인·확인 이벤트는 대상 revision을 저장하고, 대상이 바뀌면 stale로 판정된다.
5. Precedent는 생성 뒤 snapshot이 바뀌지 않는다. code는 재사용하지 않는다(체험 회의 판례는 정리 때 회의와 함께 지워지지만 그 code도 다시 쓰지 않는다).
6. 같은 DB 상태에서 `compileBrief`는 같은 결과를 낸다.


## 샘플 키트·화면 가이드의 도메인 영향 (2026-12-10)
- 원클릭 샘플 ZIP(`샘플 예시`)은 일반 자료와 같은 `Artifact`(`ai-chat`·`doc` 등)·`meeting-draft` 경로를 쓴다. 새 엔티티·명령·마이그레이션이 없고 `SCHEMA_VERSION`은 그대로다. AI 결과는 `pending`/`candidate`/`draft`로만 만들어지는 불변 조건 3이 샘플에도 같다. 샘플 원문도 제출 시 파기된다.
- `화면 가이드`(`?guide=1`)는 화면 상태일 뿐이라 서버 상태·이벤트를 만들지 않는다.
- `샘플 예시`(입력 자료)는 체험 회의의 `합성 예시`(합성 참석자·재생 결과, 아래 절)와 다른 개념이며, 샘플 자료로 만든 회의는 체험 표식(`demo.meeting:<meetingId>`)을 갖지 않는다.

## 혼자 체험 회의 (2026-12-06)
- **표식:** 스키마를 바꾸지 않고 `settings` 테이블에 회의마다 한 줄(key `demo.meeting:<meetingId>`, value: 시나리오 id, 방문자·합성 참석자·안건 id, 만든 시각, 정리 예정 시각)을 둔다. 이 줄이 있는 회의만 체험 회의다. 토큰은 넣지 않는다.
- **만들기(`POST /api/demo`, 한 트랜잭션):** 회의·참석자 4명(방문자 = 여는 사람이자 모든 안건의 결정권자, 합성 3명)·안건, 합성 3명의 `create-card`·`submit-stance`, 방문자의 `create-card`(draft), 표식. 명령은 dispatch와 같은 검사(`applyCommand`)를 거친다. 요금제 참석자 한도는 보지 않는다(계량하지 않는 체험). 링크는 방문자 것만 발급한다.
- **서버가 자동으로 하는 것:** 만들 때 위 합성 3명의 카드·제출, 그리고 `open-case` 커밋 뒤 답 대상인 합성 참석자의 `answer-case`(그 사람을 행위자로 한 같은 명령). 대본 사례와 질문(또는 상황)이 같으면 대본 답, 방문자가 열기 전에 사례 문구를 바꿨으면 그 사람의 안건 카드 문장을 답으로 낸다. 그 밖의 확정 전이는 모두 방문자 명령이다.
- **AI:** `generate-cases`·`run-comparison`·`draft-decision`만 재생한다(ai.md "전송 계층"). 만들 때 준비한 안건이 아니면 `invalid`. `run-extraction`·`run-compress`·`run-align`은 `invalid`("체험 회의에서는 이 기능을 쓸 수 없습니다. 새 회의에서 사용해 주세요.").
- **체험 행위자가 할 수 없는 것(이슈 #11 계약 개정 1 A, 모두 `invalid`, 위와 같은 문장):** 판례·회의 가져오기(`POST /api/casebook/import`, `POST /api/meetings/import`), 파일 해석(`POST /api/parse`), GitHub 폴더 가져오기·PR 생성(`POST /api/github/import`, `POST /api/github/pr`)은 체험 회의의 링크(Bearer 또는 세션 쿠키)로 보낸 요청이면 본문을 읽기 전에 거부한다(관리자 토큰을 함께 보내도 같다). 명령 `add-artifact`·`add-artifacts`·`add-paste`, `add-participant`, `rotate-invite-code`·`set-invite-open`·`set-github-repo`, `add-agenda`·`update-agenda`·`remove-agenda`·`reorder-agenda`, `create-case`·`create-divergence`. 체험에서 만든 것이 체험 표식 없는 데이터로 넘어가지 않게 하고, 익명 방문자가 디스크를 채우지 못하게 하고, 재생 결과가 방문자가 바꾼 구조와 어긋나지 않게 하려는 것이다. 방문자가 계속 할 수 있는 것: 자기 입장 카드 고치기, 제출, 사례 문구 다듬기(`update-case`), 답 내기, 분류, 게시, 결정 고쳐 쓰기와 승인, 이의.
- **그 밖의 거부(체험 회의):** 합성 참석자의 `rotate-link`·`update-participant`·`remove-participant`, 회의 내보내기(`GET /api/meetings/export`), 다른 회의와의 판례 연결(`link-precedent`, 양쪽 모두)은 `invalid`.
- **판례 열람:** 체험 회의의 판례는 그 회의의 참석자에게만 보인다. 관리자 전체 열람과 다른 회의의 판례 목록·연결 후보에 나오지 않는다.
- **생성 한도(계약 개정 1 B):** 서버 전체 최근 1시간 60개, 최근 24시간 600개. 시간당·하루 수는 `settings`의 생성 기록(`demo.createdLog`, 최근 24시간 만든 시각)과 표식 중 큰 쪽으로 세어, 밀어내기·정리로 표식이 지워져도 줄지 않는다. 보관 중인 체험이 300개면 만든 지 1시간이 지난 것 가운데 가장 오래된 것부터 지우고(아래 정리와 같은 삭제) 새로 만든다. 1시간이 안 된 것은 지우지 않으며, 지울 것이 없으면 `rate_limited`. 확인·밀어내기·만들기는 한 트랜잭션이다. 요청자별 한도는 두지 않는다(architecture.md "제한").
- **정리:** 7일 보관. 서버 시작 때와 새 체험을 만들 때 정리 예정 시각이 지난 체험 회의를 그 회의의 모든 행(판례·이벤트·AI 실행 포함)과 표식까지 지운다. 지우는 대상은 체험 표식 키(`demo.meeting:<meetingId>`)로 식별한 회의뿐이며, 표식이 없는 회의는 지우지 않는다(거부). 지우기 전에 판례 번호의 최댓값을 `settings`(`precedent.seqFloor`)에 올려 두어 번호를 다시 쓰지 않는다.
- **깨진 표식(계약 개정 1 C):** 표식 값이 읽히지 않으면 체험 회의로 보되(재생만, 실제 AI로 넘어가지 않음) 보관 자리를 차지하지 않는다. 정리 예정 시각은 회의 행의 `createdAt` + 7일로 정하고, 회의 행도 없으면 표식 줄만 바로 지운다. 뷰의 `expiresAt`도 같은 값이다.
- **계량·알림:** 재생 실행은 `aiRuns.model = "demo-replay"`, `inputChars = 0`이라 회의·월 처리량에 더해지지 않고 서버 전체 AI 한도에도 세지 않는다. 수집 창 알림 대상이 아니다.
- **뷰:** `MeetingView.demo = { syntheticParticipantIds, aiReplayed: true, expiresAt }`, 체험이 아니면 `null`. 모든 참석자에게 같다.

## 안건별 직접 답변과 기존 카드 연결 (2026-11-13)
- `save-response`는 본인 전용 초안을 저장한다. `submit-response`는 사용자가 최종 확인한 안건의 답변·결정 요청·압축문만 shared 카드로 만든다. 답변·압축문은 전제(assumption), 결정 요청은 질문(question) 카드이며 같은 문장은 한 번만 만든다. 공유된 카드 ID가 기존 정렬·근거 검증·브리프의 인용 대상이다.
- 제출 명령은 확인한 `expectedRevision`과 `expectedSummaryRevision`을 필수로 받는다. 답변이나 포함할 압축문의 revision이 바뀌면 충돌로 거부한다. `expectedSummaryRevision: null`은 압축문을 공유에서 제외한다(Slack처럼 압축문 미리보기가 없는 경로).
- 제출과 공유 카드 생성, 포함한 요약 confirmedAt 기록, 해당 안건의 paste 원문 파기는 같은 트랜잭션이다. 초안·paste 원문은 공유 카드로 복사하지 않는다. 중복 제출은 거부하고 카드를 추가하지 않는다. 제출한 안건에는 붙여넣을 수 없다(다시 제출하는 흐름이 없으므로 제출 뒤 붙인 원문을 지울 시점이 없다).
- 모든 현재 안건의 답변을 제출했을 때 `submissions.submittedAt`을 채워 남의 입장 열람을 연다. 기존 카드 기반 `submit-stance` 흐름은 그대로 유지한다.
- 제출한 response와 summary는 수정할 수 없다. 생성된 shared 카드는 기존 카드 revision·변경 전파 규칙을 따른다. 화면에는 제출 당시 답변과 현재 공유 카드가 별도로 존재한다.

- 스키마 6→7은 과거 submitted 응답의 thought·blocker만 shared 카드로 연결한다. 미확인 요약·draft·paste 원문은 옮기지 않는다. 이미 새 경로로 연결한 responseId와 결정적 카드 ID로 중복을 막는다. 이전의 첫 안건 제출로 열린 전역 열람 게이트는 모든 안건 완료 조건으로 복구하며, 기존 `stance.submitted` 이력이 있는 카드 흐름은 보존한다.
- 공유 카드 수정·철회는 해당 카드를 인용한 정렬 항목을 `evidenceChanged`로 표시한다. 그 항목은 수락할 수 없고 새 브리프 초안에서 제외한다. 다시 정렬이 성공하면 이전 결과를 기각 이력으로 남기고 새 제안만 현재 결과로 보여 준다. 과거 게시본 스냅샷은 바꾸지 않는다.
