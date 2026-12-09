# beforeMeet

**생각은 각자. 결정은 함께.**  
회의에 들어가기 전에 역할별 입장 차이를 정렬하고, 공동의 목적에 맞춰 무엇이 이미 맞고 무엇을 회의에서 결정해야 하는지 미리 가려 주는 사전 조율 서비스입니다.

![Overview](.github/assets/02-overview.png)
![Brief](.github/assets/05-brief.png)

---

## 핵심 흐름

각자 자신의 AI와 문서로 일할수록 개인 속도는 빨라지지만 역할 간 전제는 어긋납니다. **beforeMeet**은 회의 전에 이 간극을 줄입니다.

1. **자료에서 시작 (`/new`)**: 기획서·메모를 넣으면 AI가 회의 제목·목적·안건 질문과 원문 줄 근거 초안을 제안하고, 사람이 검토해 회의를 만듭니다.
2. **내 입장 준비 (`/p/[token]?tab=stance`)**: 참석자별 개인 링크에서 안건마다 현재 생각과 결정 요청을 직접 작성합니다(긴 문서·코드에서 후보를 뽑는 보조 경로 지원). 제출 전에는 타인의 입장이 열리지 않으며(앵커링 방지), 제출 시 작업물·붙여넣기 원문은 서버에서 즉시 파기(`VACUUM` + `secure_delete`)됩니다.
3. **입장 비교·정렬 (`align` / `cases` / `triage`)**: 제출된 답변을 세 갈래(`이미 맞음` / `정보 공유로 풀림` / `회의에서 정할 것`)로 정렬하며, 수치+단위 불일치나 긍정·부정 극성 충돌은 결정론적 충돌 가드(`conflict-guard.ts`)가 `회의에서 정할 것`으로 자동 승격해 누락을 막습니다.
4. **사전 브리프 & 결정·판례 (`brief` / `decisions` / `/casebook`)**: 여는 사람이 수락한 항목만 결정적 해시(`briefInputHash`)로 사전 브리프에 게시되고, 결정권자가 승인한 결정은 수정 불가능한 판례(`BM-0001…`)로 축적됩니다.

> 생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다.

---

## 빠른 시작 (로컬 실행)

**요구 사항:** Node.js 24 LTS 이상, 공식 [Claude Code CLI](https://claude.com/claude-code) 로그인 상태 (`claude auth login`). Claude CLI가 없는 배포 서버는 `BM_AI_PROVIDER=anthropic`과 `ANTHROPIC_API_KEY`로 Anthropic API를 직접 호출합니다([배포 가이드](docs/DEPLOY_LAB_VM.md)).

```bash
# 의존성 설치
npm install
npm --prefix mcp-server install

# Claude 구독 CLI 연결 확인 (별도 상용 API 키 불필요)
claude auth status

# 개발 서버 실행 (http://127.0.0.1:3010)
npm run dev
```

데모 데이터 시드:
```bash
npm run seed:demo -- http://127.0.0.1:3010 approved
```

---

## 아키텍처 요약

- **스택:** Next.js 16 App Router, React 19, TypeScript strict, Node.js 내장 `node:sqlite` (`SCHEMA_VERSION = 10`)
- **AI 전송 계층 (`ClaudeCliTransport`):** 상용 API 키나 외부 프록시 게이트웨이 없이 로컬에 로그인된 공식 `claude` 구독 CLI(`claude -p --output-format json --json-schema ... --no-session-persistence --safe-mode`)를 자식 프로세스로 호출합니다. 자식 환경에서 외부 API 키 변수를 명시적으로 제거해 구독 인증으로만 동작합니다. 테스트 모드(`BM_TEST_MODE=1 BM_AI_TRANSPORT=fixture`)에서는 `FixtureTransport`가 고정 응답을 반환합니다.
- **배포 서버용 선택 전송 (`AnthropicApiTransport`, `OpenAiApiTransport`, `DemoReplayTransport`):**
  - `BM_AI_PROVIDER=anthropic`(`AnthropicApiTransport`): 공식 `@anthropic-ai/sdk`로 Messages API를 스트리밍 호출하고 `output_config.format`(JSON 스키마)으로 구조화 출력을 강제합니다. 이 모드에서만 `ANTHROPIC_API_KEY`를 읽습니다.
  - `BM_AI_PROVIDER=openai`(`OpenAiApiTransport`): 배포 서버에서 `OPENAI_API_KEY`와 `BM_OPENAI_MODEL`로 호출합니다.
  - `DemoReplayTransport`: 혼자 체험 회의(`/api/demo`) 전용으로 미리 준비한 시나리오 결과를 재생하며, 일반 회의에는 절대 적용되지 않습니다.
- **보안·프라이버시:**
  - 제출 시 작업물(`artifacts`)·붙여넣기(`pastes`) 원문 즉시 파기 및 `PRAGMA secure_delete = ON` + `VACUUM` 적용, DB·시크릿 파일 권한 `0600` 강제
  - 주민등록번호·API 비밀키(`sk-ant-...`, `sk-...`)·개인키 PEM 블록 본문 스캐너 차단 및 스트리밍 ZIP bomb 차단(누적 해제 상한 강제)
  - Slack 설정(`webhookUrl`, `botToken`, `signingSecret`) HKDF-SHA256 + AES-256-GCM 암호화 저장(`enc:v1:...`), 서명 미설정 시 `401` 즉시 차단, 참석자 계정 가로채기 방지
  - 참석자 토큰 판례집 스코프 격리(본인 회의 제출 후 + `precedentLinks` 연결 판례만 열람) 및 `/p/[token]` `HttpOnly; SameSite=Lax` 세션 쿠키 보호
- **검증 체계:** 단위·통합 테스트 **716+건** + MCP 서버 테스트 **9건** (총 **725+건**), Playwright E2E(axe 접근성·시각 회귀 포함) + UI 규칙 감사(`npm run ui:audit`), 정본 프리플라이트(`npm run check:ssot`)

상세 개발 규칙은 [AGENTS.md](AGENTS.md), 도메인·아키텍처 명세는 `docs/spec/`을 참고하세요.

---

## 단일 볼륨 컨테이너 배포 (Docker)

Node 24 + SQLite 영구 볼륨(`/app/.data`) 단일 컨테이너로 즉시 배포할 수 있습니다.

```bash
# 빌드 및 백그라운드 실행
docker compose up -d --build

# 관리자 토큰 확인 (LAN/컨테이너 모드에서 회의 생성·설정 변경 시 x-admin-token으로 사용)
docker compose exec beforemeet cat /app/.data/admin-token

# 온라인 무중단 SQLite 백업 (VACUUM INTO + 사본의 작업물·붙여넣기 원문 비움 + 무결성 검사 + 권한 0600)
npm run backup:db
# 또는 컨테이너 내부 실행:
docker compose exec beforemeet node scripts/backup-sqlite.mjs /app/.data/backups/manual.sqlite
```

판례집과 회의 공유 산출물은 웹 화면(`회의 동작 ⋯ → 회의 백업 받기`, `내 회의 → 백업 파일에서 회의 복원 → 회의 백업 가져오기`(관리자 실행), 판례 상세 `판례 파일 받기`, `판례집 → 판례 가져오기`)에서도 검증된 백업 파일(JSON)로 내보내고 복원할 수 있습니다.

---

## MCP 연동 (AI 에이전트)

Claude Code, Cursor, Codex 등에서 로컬 파일을 직접 읽은 뒤 beforeMeet에 입장을 제출하고 게시된 브리프를 조회할 수 있습니다(MCP 서버는 호스트 파일 시스템을 직접 읽지 않으며 민감 파일명·본문 민감정보를 사전 차단합니다).

```bash
npm --prefix mcp-server install
npm --prefix mcp-server run build
```

Claude Desktop / Claude Code 설정 예시:
```json
{
  "mcpServers": {
    "beforemeet": {
      "command": "node",
      "args": ["/절대/경로/beforeMeet/mcp-server/dist/index.js"],
      "env": {
        "BM_SERVER_URL": "http://127.0.0.1:3010"
      }
    }
  }
}
```

제공 도구:
- `list_meetings`: 참여 중인 회의 진행 단계 및 안건 ID 목록 조회
- `submit_stance`: 안건별 답변(`responses`) 또는 텍스트 작업물(`artifacts`)·입장 카드 제출
- `get_brief`: 게시된 사전 브리프(`goal`, `owner`, `decide`, `inform`, `aligned`, `pending`, `precedents`) 조회

자세한 사용법은 `mcp-server/README.md`와 `mcp-server/EXAMPLES.md`를 참고하세요.

---

## 개발 및 검증 명령

```bash
npm run check         # ESLint + Next typegen + tsc --noEmit + 단위/통합(716+) + MCP(9)
npm run check:ssot    # 폐기 브랜드/게이트웨이 문자열 검사 + 스키마 버전 + MCP 빌드 검증
npm run build         # 프로덕션 빌드 검증
npm run test:e2e      # Playwright E2E 검증 (포트 3020, 고정 AI 응답)
npm run ui:audit      # 1280px·390px 화면 규칙 자동 감사
```

---

## 라이선스

[GNU Affero General Public License v3.0](LICENSE)
