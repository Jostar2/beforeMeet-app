# beforeMeet

**AI가 쓰고 AI가 반박하는 시대, 숨겨진 사람의 의도부터 맞춥니다 — 그럴싸한 AI 결과물만 주고받다 겉도는 미팅은 이제 그만.**  
각자가 AI 에이전트(Claude·ChatGPT·Gemini·Cursor 등)와 나눈 대화·작업물에서 사람의 진짜 의도와 제약을 뽑아 비공개로 맞추고, 갈린 지점만 미팅에 올려 사람이 확정한 **결정 노트**를 팀과 다음 AI 작업의 기준선으로 남기는 **미팅 전 사람 정렬(Human Alignment) 서비스**입니다.

![Overview](.github/assets/02-overview.png)
![Brief](.github/assets/05-brief.png)

---

## 핵심 흐름 (4단계 사람 정렬 루프)

개인 작업은 AI로 빨라졌지만, 매끈하게 포장된 AI 문서끼리 오갈수록 왜 그 기준을 택했는지와 어디까지 양보 가능한지는 대화 속에 묻힙니다. **beforeMeet**은 회의 전 5분 안에 사람의 기준부터 정렬합니다.

1. **01 · 회의 열기 · 초대코드(`BM-XXXXXX`) 공유 (선택: GitHub 저장소)** (`/new`, `/?code=BM-XXXXXX`, `/api/join`): 자료·AI 대화로 안건 초안을 열거나 직접 작성해 회의를 만들면 초대코드(`BM-XXXXXX`)와 참석자 전용 링크가 발급됩니다. 메신저·단톡방에 초대 문구를 공유하면 팀원이 계정·로그인 없이 이름과 역할만 입력해 본인 전용 링크로 합류하며, 필요 시 프로젝트 GitHub 저장소를 함께 연결합니다.
2. **02 · AI 대화·작업물·GitHub 폴더에서 의도 추출 (비공개 · 제출 즉시 원문 파기)** (`/p/[token]?tab=stance`, `/api/github/import`): 참석자별 비공개 공간에 Claude·ChatGPT 대화(JSON·텍스트), 문서·폴더·ZIP, 또는 GitHub 저장소 폴더를 올리면 AI가 원문 줄 근거와 함께 요구·제약·우선순위·전제·질문 후보만 뽑아 줍니다(직접 작성 및 원클릭 샘플 키트 지원). 본인 확인·제출 전에는 회의 주관자도 볼 수 없으며, **제출과 동시에 작업물·붙여넣기 원문은 서버에서 즉시 파기(`purgedAt` + `PRAGMA secure_delete = ON` + `VACUUM`)**됩니다.
3. **03 · 동시 공개 · 갈린 지점만 브리프** (`cases` / `triage` / `align` / `brief`): 역할별 판단이 갈리는 판별 사례에 비공개로 답하고 전원이 내면 한꺼번에 열어 앵커링을 차단합니다. 이미 같은 전제는 접고, 수치+단위 불일치나 극성 충돌은 결정론적 충돌 가드(`conflict-guard.ts`)가 거짓 합의에서 분리하며, 주관자가 수락한 쟁점만 결정적 해시(`briefInputHash`) 기반 **사전 브리프**로 게시됩니다. 작업 중 우측 스티키 **`AI 회의 도우미`**(`/api/assistant`)로 권한 범위 내 맥락 점검과 1클릭 보완 초안 채우기를 받을 수 있습니다.
4. **04 · 사람 최종 승인 · 결정 노트 · 에이전트 기준 복사 · GitHub PR** (`decisions` / `/casebook/[code]`, `/api/github/pr`): AI는 초안까지만 작성하고 최종 결정은 결정권자(사람)가 직접 승인합니다. 승인된 결정은 수정 불가능한(append-only, 변경 시 새 노트로 대체) **결정 노트(`BM-0001…`)**로 남으며, 1클릭 **`에이전트 기준 복사`**·MCP 서버 연동으로 다음 AI 에이전트의 프롬프트 기준선에 주입하거나 **`GitHub PR 올리기`**로 저장소에 바로 반영(후속 작업 반영 링크 자동 기록, 토큰 미설정 시 GitHub 웹 PR 작성 폴백 제공)합니다.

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

데모 데이터 시드(또는 웹 홈에서 가입 없이 3분 **`혼자 체험해 보기`** 즉시 실행 가능):
```bash
npm run seed:demo -- http://127.0.0.1:3010 approved
```

---

## 아키텍처 및 주요 기능 요약

- **스택:** Next.js 16 App Router, React 19, TypeScript strict, Node.js 24 내장 `node:sqlite` (`SCHEMA_VERSION = 11`, `src/ui/` ↔ `src/server/`·`src/ai/` 엄격 분리)
- **AI 전송 계층 (`ClaudeCliTransport`):** 상용 API 키나 외부 프록시 게이트웨이 없이 로컬에 로그인된 공식 `claude` 구독 CLI(`claude -p --output-format json --json-schema ... --no-session-persistence --safe-mode`)를 자식 프로세스로 호출합니다. 자식 환경에서 상용 API 키 변수를 명시적으로 제거해 구독 인증으로만 동작합니다. 테스트 모드(`BM_TEST_MODE=1 BM_AI_TRANSPORT=fixture`)에서는 `FixtureTransport`가 상단 표시 띠와 함께 고정 응답을 반환합니다.
- **배포 서버용 선택 전송 (`AnthropicApiTransport`, `OpenAiApiTransport`, `DemoReplayTransport`):**
  - `BM_AI_PROVIDER=anthropic`(`AnthropicApiTransport`): 공식 `@anthropic-ai/sdk`로 Messages API를 스트리밍 호출하고 `output_config.format`(JSON 스키마)으로 구조화 출력을 강제합니다. 이 모드에서만 `ANTHROPIC_API_KEY`를 호출 시점에 읽습니다.
  - `BM_AI_PROVIDER=openai`(`OpenAiApiTransport`): 배포 서버에서 `OPENAI_API_KEY`와 `BM_OPENAI_MODEL`로 호출합니다.
  - `DemoReplayTransport`: 혼자 체험 회의(`POST /api/demo`) 전용으로 검증된 시나리오 결과를 재생하며, 일반 회의에는 절대 적용되지 않습니다.
- **협업·개발 워크플로우 연동 & 온보딩:**
  - **초대코드 합류 (`GET/POST /api/join`)**: 회의별 초대코드(`BM-XXXXXX`) 발급·재발급(`rotate-invite-code`)·합류 열기/닫기(`set-invite-open`) 및 요금제 정원 검증
  - **GitHub 양방향 연동 (`/api/github/import`, `/api/github/pr`, `/api/settings/github`)**: 공개/비공개 저장소 폴더·문서 불러오기(민감 파일·바이너리·용량 상한 필터링) 및 승인된 결정 노트·후속 작업 마크다운 PR 자동 생성(서버 PAT 미설정 시 가짜 성공 없이 GitHub 웹 PR 작성 링크 `web-fallback`과 문서 복사 제공)
  - **실시간 `AI 회의 도우미` (`POST /api/assistant`)**: 호출자 권한으로 필터링된 `MeetingView`만 참조해 단계별 의도 다듬기·충돌 기준 점검·사람 승인 전 체크를 돕고 우측 메모·이의 작성칸에 1클릭으로 초안을 채움(저장·확정은 사람)
  - **전 화면 23스텝 화면 가이드 (`SpotlightTour`) & 샘플 키트**: 홈·새 회의·작업공간(7개 탭 맥락 분기)·결정 노트·설정 전 화면 다크 스포트라이트 코치마크(총 23스텝)와 원클릭 샘플 ZIP·AI 대화 키트 내장
- **보안·프라이버시:**
  - 제출 시 작업물(`artifacts`)·붙여넣기(`pastes`) 원문 즉시 파기 및 `PRAGMA secure_delete = ON` + `VACUUM` 적용, 온라인 백업 사본에서도 미제출 원문 자동 공백 처리, DB·시크릿 파일 권한 `0600` 강제
  - 주민등록번호·API 비밀키(`sk-ant-...`, `sk-...`, `ghp_...`, `github_pat_...`)·개인키 PEM 블록 본문 스캐너 차단 및 스트리밍 ZIP bomb 차단(누적 해제 상한 강제)
  - Slack 설정(`webhookUrl`, `botToken`, `signingSecret`) 및 GitHub PAT(`github_config`) HKDF-SHA256 + AES-256-GCM 암호화 저장(`enc:v1:...`), 로그·응답·오류 메시지 내 토큰 마스킹 및 미노출
  - 참석자 토큰 결정 노트 열람 범위 격리(본인 회의 제출 후 + `precedentLinks` 연결 결정 노트만 열람), 로컬/LAN DNS Rebinding 및 쿠키 변이 CSRF 검증, `/p/[token]` `HttpOnly; SameSite=Lax` 세션 쿠키 보호
- **검증 체계:** 단위·통합 테스트 **768건** + MCP 서버 테스트 **11건** (총 **779건**), Playwright E2E(axe 접근성·시각 회귀 포함) + 1280px·390px UI 규칙 자동 감사(`npm run ui:audit`), 정본 프리플라이트(`npm run check:ssot`)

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

결정 노트와 회의 공유 산출물은 웹 화면(`회의 동작 ⋯ → 회의 백업 받기`, `내 회의 → 백업 파일에서 회의 복원 → 회의 백업 가져오기`(관리자 실행), 결정 노트 상세 `Markdown 받기` · `결정 노트 파일 받기`, `결정 노트 → 결정 노트 가져오기`)에서도 검증된 백업 파일로 내보내고 복원할 수 있습니다.

---

## MCP 연동 (AI 에이전트)

Claude Code, Cursor, Codex 등에서 로컬 파일을 직접 읽은 뒤 beforeMeet에 입장을 제출하고 게시된 브리프를 조회하거나, 결정 노트 상세의 **`에이전트 기준 복사`**와 결합해 합의된 기준 위에서 다음 작업을 이어갈 수 있습니다(MCP 서버는 호스트 파일 시스템을 직접 읽지 않으며 민감 파일명·본문 민감정보를 사전 차단합니다).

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
npm run check         # ESLint + Next typegen + tsc --noEmit + 단위/통합(768) + MCP(11)
npm run check:ssot    # 폐기 브랜드/게이트웨이 문자열 검사 + 스키마 버전(v11) + UI 경계 + MCP 빌드 검증
npm run build         # 프로덕션 빌드 검증
npm run test:e2e      # Playwright E2E 검증 (포트 3020, 고정 AI 응답)
npm run ui:audit      # 1280px·390px 화면 규칙 자동 감사
```

---

## 라이선스

[GNU Affero General Public License v3.0](LICENSE)
