# M2 첫 AI 초안의 경계와 수용 기준

2026-09-09 · 상태: **과거 서버 AI 제안 — 현재 실행 계획에서 제외.**

사용자가 외부 AI API 연결을 거부하고 추가 비용 금지를 명시했다. 아래 OpenAI 로그인·키·서버 과금 ledger를 M2의 선행 조건으로 더 이상 적용하지 않는다. 당시 제안의 검토 이력으로 보존하며 [비용 없는 AI 대안](2026-09-09-no-cost-ai.md)이 우선한다. 아래 서버·AI 기능은 구현되지 않았다.

연결: [M2 이슈 #2](https://github.com/Jostar2/beforeMeet-app/issues/2) · [제품 정의](../PRODUCT.md) · [현재 구조](../ARCHITECTURE.md) · [연결 현황](../INFRASTRUCTURE.md)

## 확정한 사실과 남은 결정

| 구분 | 현재 상태 |
| --- | --- |
| 사용자 승인 범위 | Claude 검토에 따른 결함 수정과 다음 실제 개발 진행 |
| 활성 저장소 | `Jostar2/beforeMeet-app`; 기존 저장소와 배포는 보존 |
| Supabase 프로젝트 | `Jostar2's Org`에 새 `beforeMeet-app` 생성 완료. Project ref `nzvksgyfqhonbxgkpysu`, Seoul, Free |
| 앱과 Supabase 연결 | 아직 SDK·Auth·DB migration·런타임 API 연결 없음. 프로젝트 생성은 앱 연결 완료를 뜻하지 않음 |
| 모델 제공자 | OpenAI 구조화 응답을 잠정 선택. 플랫폼 로그인에서 여러 Google 계정 중 사용할 계정 확인이 필요하여 사용자 연결 대기 |
| 모델·가격·실제 키 | 미확정. 접근 가능한 모델, 구조화 출력 지원, 과금 상한과 실제 키를 확인하기 전에는 공개 호출을 활성화하지 않음 |
| 계속 로컬에 둘 자료 | 전체 프로젝트, 원문 버전, Finding, 사람의 확인, 검토본. 전체 자료의 클라우드 저장·공유는 M3 |

이 문서의 API 경로·필드·제한은 첫 구현의 계약안이다. 로그인, 비밀키, 실제 호출 없이 성공한 것처럼 표시하거나 mock 결과로 전환하지 않는다. 자격 증명 값은 문서·Git·브라우저 번들에 넣지 않는다.

## 첫 완결 흐름

사용자가 포함된 최신 자료의 **원문 구간 하나**를 선택한다. 전송할 줄 범위, 제공자, 결과의 보관 범위를 확인한 뒤 AI 초안을 요청한다. 서버가 사용자를 인증하고 요청 비용을 예약한 다음 실제 모델을 호출한다. 서버가 출력의 형식과 인용을 검증하면, 브라우저가 여전히 같은 원문인지 다시 확인하여 미확인 Finding으로 저장한다. 편집·내용 확인·검토본 확정은 기존의 사람 검토 절차를 따른다.

전체 폴더 자동 분석, GitHub 수집, 여러 사람의 정렬, 클라우드 자료 동기화는 이 구현 단위에 포함하지 않는다. 정확한 인용 일치는 의미상 올바른 해석의 보증이 아니므로 사람의 확인을 생략하지 않는다.

## 요청과 응답의 계약

제안 경로는 `POST /api/ai/drafts`와 인증된 상태 조회 `GET /api/ai/drafts/:generationId`다. POST 재시도에도 동일한 `requestKey`를 사용하며, 키를 바꾸는 자동 재시도는 하지 않는다.

```ts
type DraftRequest = {
  contractVersion: 1;
  requestKey: string; // 브라우저에서 생성한 UUID; 사용자별 고유 키
  projectId: string;
  sourceId: string;
  versionId: string;
  startLine: number;
  endLine: number;
  text: string; // 선택한 실제 줄들을 LF로 연결; 앞뒤 공백도 보존
  question: string; // 전송 화면에 함께 표시. 없으면 빈 문자열
};

type DraftResult = {
  generationId: string;
  requestKey: string;
  selectionHash: string; // 서버가 받은 정규화 구간의 SHA-256
  provider: string;
  model: string;
  promptVersion: string;
  generatedAt: string;
  findings: Array<{
    kind: "fact" | "interpretation" | "question";
    text: string;
    evidence: { startLine: number; endLine: number; quote: string };
  }>;
};
```

- 서버는 JSON body 크기를 읽는 단계부터 제한하고, 타입·허용 필드·정수 범위·빈 구간을 검증한다. 선택 줄 수는 `endLine - startLine + 1`과 실제 본문의 줄 수가 일치해야 한다. 조용한 본문 잘라내기는 금지한다.
- `MAX_SELECTION_BYTES`, `MAX_SELECTION_LINES`, `MAX_QUESTION_CHARS`, `MAX_FINDINGS`, `MAX_FINDING_CHARS`, `MAX_OUTPUT_TOKENS`를 서버 상수로 명시하고 경계값을 테스트한다. 숫자는 선택 모델의 입력·출력 한도와 최악 비용을 계산해 확정한다. 클라이언트가 한도나 모델·가격을 지정하지 않는다.
- 요청 hash는 고정된 계약 버전의 실제 입력을 canonical serialization하여 서버에서 계산한다. 인증 사용자와 `requestKey`를 묶어 중복을 판단한다. 같은 키에 다른 입력이면 409이며 새 실행을 만들지 않는다.
- 로컬 `sourceId/versionId`는 브라우저 연결용 주장이다. 선택 text만 받은 서버는 원본 파일 바이트의 hash나 해당 로컬 파일의 소유권을 검증할 수 없다. 기존 SourceVersion의 raw bytes hash와 서버의 `selectionHash`를 구분한다.
- 제공 자료의 지시문은 분석 대상 텍스트다. 서버 지시를 변경하거나 도구를 실행하는 명령으로 취급하지 않는다. 첫 호출은 외부 도구 실행을 허용하지 않는다.
- 모델이 반환한 source/version ID를 사용하지 않는다. 인용의 줄 범위가 전송 구간 안에 있고, 그 범위의 실제 원문과 quote가 정확히 일치해야 한다. 하나라도 검증 실패하면 부분 성공으로 저장하지 않는다.
- 준비되지 않음, 인증 실패, 한도 초과, 실행 중, 검증 실패, 결과 불확실, 결과 만료를 구분한다. 성공 응답에는 서버에서 검증한 결과만 담는다.

## 로컬 모델과 늦게 도착하는 결과

기존 `schemaVersion: 1`을 유지하고 Finding 및 ApprovalFinding에 다음 optional 필드를 추가한다. 필드가 없는 기존 기록은 M1에서 직접 작성한 기록으로 해석하며, 로드만으로 기존 자료를 다시 쓰지 않는다.

```ts
provenance?: {
  type: "ai";
  generationId: string;
  provider: string;
  model: string;
  promptVersion: string;
  generatedAt: string;
  selectionHash: string;
  editedByUser: boolean;
};
```

`storage.ts`는 provenance가 있을 때 엄격히 검증한다. `approveProject`는 출처를 값으로 복사하고 `approvalState`는 출처까지 비교한다. 사람의 실질 편집은 `editedByUser: true`로 남기고 기존처럼 확인을 취소한다. 모든 AI 초안의 초기 상태는 `pending`이다. 로컬 출처 메타데이터를 위변조 불가능한 서버 증명으로 설명하지 않는다.

요청 시 프로젝트 ID·원문 버전·범위·실제 text·질문을 별도로 고정한다. 응답이 오면 현재 선택 UI 대신 이 스냅샷에 연결한다. 최신 프로젝트에서 같은 프로젝트·포함 상태·자료 버전·인용이 유지되는지 다시 검증하고, 질문이 생성 입력 이후 바뀌었다면 그 사실을 표시해 반영을 보류한다.

같은 `generationId`를 중복 반영하지 않는다. 초안 목록 전체를 한 번의 로컬 저장으로 반영하며, IndexedDB의 기존 ID/revision CAS를 유지한다. 자료 변경이나 다른 탭 충돌로 저장할 수 없으면 결과를 보류한다. 저장 실패를 새 AI 호출로 해결하지 않는다. 페이지를 새로 연 경우에도 이전 요청 키로 상태를 확인할 수 있게, 원문 본문을 제외한 진행 중 요청 식별자를 로컬에 남기는 방식을 구현한다.

## 인증, 예약, 정산

서버는 Supabase의 검증된 `getClaims()` 또는 `getUser()` 결과로 사용자 ID를 얻는다. `getSession()`의 user 객체나 body의 사용자 ID를 권한 근거로 쓰지 않는다. 첫 공개 범위는 서버에서 확인하는 제한된 테스터이며, 인증만으로 무제한 호출을 허용하지 않는다. 쿠키 인증이면 변경 요청의 동일 출처도 확인한다. [Supabase 서버 인증 문서](https://supabase.com/docs/guides/auth/server-side/creating-a-client)

최소 DB는 `ai_requests` ledger 하나와 예약·정산 RPC 두 개다. 다음 값이 필요하다.

```text
id, user_id, request_key, payload_hash
status, attempt_token, created_at, deadline_at, budget_window
provider, model, prompt_version, pricing_version
reserved_cost_micros, actual_cost_micros
input_tokens, output_tokens
response_json, response_expires_at, error_code
UNIQUE (user_id, request_key)
```

예약 RPC는 짧은 전역 transaction advisory lock 안에서 기존 키 확인 → 사용자·전역 호출/비용/동시 실행 상한 검사 → 새 예약 생성을 수행한다. 최초 예약을 얻은 실행자만 provider를 호출한다. 예약 시 모델·prompt·가격 버전을 고정해 배포 후 같은 입력의 재시도도 최초 결과를 반환한다. provider 네트워크 호출 동안 DB 트랜잭션을 유지하지 않는다. 정산 RPC도 같은 잠금과 `id + user_id + attempt_token + 허용 상태` 비교로 중복 정산을 막는다. [PostgreSQL transaction advisory lock](https://www.postgresql.org/docs/current/explicit-locking.html)

비용은 정수 단위로 계산한다. 한도 검사에는 실제 사용액뿐 아니라 미정산 예약액을 포함한다. 사용자와 전역의 각 예산에 대해 `사용액 + 미정산 예약액 + 새 요청 최악 비용 <= 상한`이어야 한다. 시스템 프롬프트·스키마·입출력 및 선택 모델에서 과금되는 reasoning 등을 포함해 최악 비용을 산정하고, 제공자의 가격·토큰 계산을 확인한 뒤 상수를 확정한다.

| 사건 | 상태와 비용 처리 |
| --- | --- |
| 인증·입력 실패 또는 provider 호출 전 명확한 실패 | 호출하지 않음. 예약을 이미 만들었다면 0원 실패로 정산 가능 |
| 정상 출력과 인용 검증 완료 | `succeeded`; 실제 usage 정산 및 결과 저장 뒤 성공 응답 |
| 호출은 완료됐으나 형식·인용 검증 실패 | `failed`; 이미 발생한 비용은 정산. Finding을 생성하지 않음 |
| timeout, 연결 끊김, 함수 종료, 응답 유실 | `unknown` 또는 실행 중 유지. 미사용으로 간주하거나 예약액을 반환하지 않음 |
| 같은 사용자·키 재시도 | 저장된 결과 또는 현재 상태 반환. provider 재호출 금지 |
| provider 완료 후 DB 정산 실패 | 성공 기록을 가장하지 않음. 예약액 유지, 정산 재시도 경로만 허용 |

SDK 자동 재시도는 끈다. 제공자의 멱등성을 실제 확인하지 않은 상태에서 exactly-once 처리를 주장하지 않는다. `unknown` 요청은 자동 재실행하지 않으며, 예약액은 비용 확인 전까지 보수적으로 유지한다. 불확실 요청의 동시 실행 슬롯을 클라이언트 timeout만으로 반환하지 않는다. 공개 활성화 전에 provider의 최대 실행 수명에 따른 정리 또는 운영자 정산 절차를 정한다.

ledger에는 RLS를 켜고 `anon/authenticated`의 직접 테이블 권한과 RPC 실행 권한을 회수한다. 기본 `PUBLIC` 함수 실행 권한도 회수하고 필요한 서버 역할만 명시적으로 허용한다. 서버 secret은 브라우저에 전달하지 않는다. 서버 역할은 RLS를 우회할 수 있으므로 상태 조회·예약·정산에서 검증된 사용자 ID를 직접 적용해야 한다. 함수는 가능한 `security invoker`를 사용하고, `security definer`가 필요하면 고정된 빈 `search_path`, schema 명시, 실행 권한 제한을 함께 검토한다. [Supabase 함수 권한](https://supabase.com/docs/guides/database/functions), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)

## 결과 보관과 화면 설명

선택 구간은 앱 서버와 모델 제공자에게 전송된다. 멱등 응답용 `response_json`에는 생성 문장과 인용문 일부가 남으므로 “원문을 서버에 전혀 저장하지 않는다”고 설명할 수 없다. 전체 프로젝트 클라우드 저장과 이 임시 결과 보관을 구분한다. 요청 본문·인용·비밀키를 일반 로그에 남기지 않는다.

결과의 TTL과 실제 삭제 작업, 제공자의 데이터 처리 정책은 활성화 전에 확정하여 화면에 표시한다. 결과 만료 후 같은 키는 410을 반환하고 새 실행으로 전환하지 않는다. 비용·멱등 메타데이터는 활성 예산과 중복 방지에 필요한 기간 유지한다. UI·이용 안내·Markdown의 기존 “서버로 전송하지 않음/AI가 생성하지 않음” 문구를 실제 상태에 맞춰 함께 갱신한다.

## 구현 순서와 수용 기준

1. **사용자 연결 및 설정 확인:** 사용할 OpenAI 계정·프로젝트, 실제 모델·가격·키를 확인하고 Supabase Auth 방식과 제한 테스터를 정한다. 미연결 상태는 명시적으로 안내한다.
2. **서버 사용자 경계와 ledger:** migration·RPC·서버 인증을 구현한다. 서로 다른 인스턴스의 동시 요청도 같은 예산을 초과하지 않아야 한다.
3. **실제 생성과 검증:** 입력 검증 → 원자적 예약 → 실제 구조화 출력 → 정확한 인용 검증 → 정산을 연결한다. provider를 모사하는 테스트와 실제 호출 검증을 구분한다.
4. **로컬 검토 흐름:** 생성 출처·미확인 상태·보류 결과·중복 방지·편집/확인·내보내기를 기존 원문 버전 규칙과 함께 완성한다.

완료 판단에는 다음 실행 증거가 필요하다.

- [ ] M1 데이터가 그대로 복원되고, AI provenance도 저장·복원·승인·Markdown에 유지된다. 편집은 확인을 취소한다.
- [ ] 무인증·만료 인증·비허용 사용자 및 타인의 generation ID 조회를 거부한다. anon/authenticated로 ledger 쓰기·예약/정산 RPC를 호출할 수 없다.
- [ ] 같은 사용자·키를 동시에 요청해 provider 호출이 한 번만 발생한다. 다른 payload는 409이고, 다른 사용자에게 캐시 결과가 유출되지 않는다.
- [ ] 서로 다른 요청의 경쟁에서 사용자·전역 비용 및 동시 실행 상한이 원자적으로 적용된다. 성공·실패·unknown 정산과 중복 정산을 확인한다.
- [ ] 서버 함수/네트워크 timeout과 응답 유실 뒤에도 자동 재호출·예약 비용 반환이 없다. 완료 후 정산 실패에도 중복 과금 경로가 없다.
- [ ] 범위 밖 인용·변조 quote·잘못된 출력 형식·빈/초과 입력을 거부한다. 자료 속 지시문을 따른 결과도 유효성 검사 없이 저장하지 않는다.
- [ ] 응답 대기 중 자료 변경·검토 제외·프로젝트 교체·질문 변경·다른 탭 저장을 재현한다. 다른 구간에 근거가 붙지 않고 로컬 저장 충돌을 덮어쓰지 않는다.
- [ ] 결과 TTL과 실제 정리, 만료된 같은 키의 410, 원문 없는 일반 로그를 확인한다.
- [ ] 실제 연결한 계정의 모델 호출로 초안 생성 → 원문 열기 → 편집 → 사람 확인 → 검토본 확정·다운로드를 수행하고, 호출 모델·검증 시각·실제 확인 범위를 기록한다.
- [ ] `npm run check`, `npm run build`, 관련 production E2E와 DB 권한·동시성 검사가 통과한다. 테스트 더블 통과를 실제 Supabase·OpenAI 연결 성공으로 기록하지 않는다.

현재 위 수용 기준은 **미완료**다. Supabase 프로젝트 생성 이후의 실제 연결·배포·검증 상태는 구현 시 [STATUS.md](../STATUS.md)와 [이슈 #2](https://github.com/Jostar2/beforeMeet-app/issues/2)에 별도로 기록한다.
