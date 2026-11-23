# 모두의 AI 실험실 무상 클라우드 VM 배포 가이드 (비용 0원)

오리엔테이션 안내서(p.19, p.22) 기준 실험실 무상 제공 클라우드 VM(**vCPU 2 · 메모리 4GB · 디스크 50GB**, 월 30만 원 상당 무상)에 `beforeMeet`을 **도메인·SSL·서버비 전부 0원**으로 배포하는 절차입니다.

---

## 1단계: `aitestbed.kr` 클라우드 신청 (미신청 시 1분 소요)

1. `https://aitestbed.kr` 접속 후 우측 상단 **로그인**(Any-ID / 간편인증)
2. 상단 메뉴 **`[이용신청] > [클라우드 신청]`** 이동
3. 아래 문구를 복사해 신청서 작성 후 제출 (**주의: 2026년 1인 1회 신청 제한이므로 반납 금지**)
   - **권장 운영체제(OS)**: `Ubuntu 24.04` (또는 `Ubuntu 22.04` / `Rocky Linux` 모두 자동 호환)
   - **프로젝트명 (20자 이내)**: `beforeMeet`
   - **이용 목적 (복사 붙여넣기용)**:
     > 2026 모두의 AI 실험실 선정 프로젝트(과제 ID: AI-2026-000075, 서비스 배포형)인 회의 전 역할 간 사전 조율 및 의사결정 판례 관리 웹서비스 'beforeMeet'의 실서버 컨테이너(Node.js 24 + SQLite 영구 볼륨) 배포, 외부 실사용자 파일럿 검증 및 최종평가(12.11) 실배포 URL 제출을 위해 신청합니다.
4. 승인 메일 수신 후 **`[마이스튜디오] > [클라우드] > [신청자원]`**에서 **공인 IP, SSH 계정명(`ubuntu` 또는 `rocky`), 키페어(`.pem`)** 확인
5. 클라우드 네트워크/보안그룹(Security Group) 설정이 있는 경우 인바운드 포트 **`TCP 22, 80, 443`**(및 `UDP 443`) 허용

---

## 2단계: 로컬 Mac에서 원클릭 배포 실행

VM 접속 정보(`<계정>@<공인IP>`)를 확인한 뒤 터미널에서 아래 명령 **한 줄**만 실행하면 스왑(2GB) 설정, Docker 설치, 빌드, 무료 자동 HTTPS(`<공인IP>.sslip.io`), 일일 백업 크론까지 자동 완료됩니다.

```bash
cd /Users/jostar2/Documents/Personal/Project/BeforeMeet/beforeMeet
./scripts/deploy-to-vm.sh ubuntu@<공인IP> ~/.ssh/<발급받은키.pem>
```

- 배포가 끝나면 콘솔에 출력되는 **`https://<공인-IP-하이픈>.sslip.io`** 주소와 **`관리자 토큰`**으로 즉시 접속할 수 있습니다.
- 비공개 GitHub 저장소 인증 토큰을 VM에 넣지 않아도 로컬 Git 소스를 직접 압축 전송해 안전하게 빌드합니다.
- 일일 백업(`/var/backups/beforemeet`, 14일 보관)은 작업물·붙여넣기 원문 본문(`artifacts.content`, `pastes.content`)을 비운 사본입니다. 제출하면 원문을 서버에 남기지 않는다는 원칙을 백업에도 지키기 위해서입니다. 그래서 백업으로 복원하면 백업 시점에 아직 제출하지 않은 참석자의 원문은 돌아오지 않으며, 그 참석자는 자료를 다시 올려야 합니다. 공유 카드·답변·결정·판례와 제출 전 초안 카드·입장 후보는 복원됩니다(`docs/spec/architecture.md` 실행).

---

## 3단계: (추후) AI 프로바이더 연결 및 종료 전 백업 회수

배포 컨테이너에는 Claude CLI가 없어서 기본값(`BM_AI_PROVIDER=claude-cli`)으로는 AI 단계가 실패합니다. 프롬프트가 Claude 모델에 맞춰져 있으므로 Anthropic API 직접 호출을 권장합니다. 키는 해당 모드에서만 읽고, 다른 모드에서는 읽지 않습니다. 항목 설명은 `deploy/vm/.env.vm.example`에 있습니다.

### Anthropic API 연결 (`BM_AI_PROVIDER=anthropic`)
전제: VM 이미지가 `AnthropicApiTransport`가 들어간 코드로 빌드돼 있어야 합니다. 아니면 먼저 2단계 배포 명령을 다시 실행합니다(`.env.vm`은 이미 있으면 덮어쓰지 않습니다).

1. Claude Console에서 API 키(`sk-ant-...`)를 만듭니다.
2. VM에 접속해 `.env.vm`을 편집기로 엽니다. 키가 셸 기록에 남지 않도록 `echo`로 쓰지 않습니다.
   ```bash
   ssh -i ~/.ssh/<발급받은키.pem> ubuntu@<공인IP>
   cd /opt/beforemeet/app/deploy/vm
   nano .env.vm
   ```
3. `BM_AI_PROVIDER=claude-cli` 줄을 아래처럼 바꾸고 키 줄을 추가합니다(따옴표 없이, 같은 이름 줄이 두 개 생기지 않게).
   ```bash
   BM_AI_PROVIDER=anthropic
   ANTHROPIC_API_KEY=sk-ant-...
   ```
4. 권한을 확인하고 앱 컨테이너를 다시 만듭니다. 환경변수는 컨테이너를 다시 만들어야 반영됩니다(이미지 재빌드는 필요 없음).
   ```bash
   chmod 600 .env.vm
   sudo docker compose -f /opt/beforemeet/app/deploy/vm/docker-compose.vm.yml up -d --force-recreate beforemeet
   ```
5. 확인합니다. 첫 줄은 `anthropic true`가 나와야 합니다. 이어서 화면에서 AI 단계(예: `/new` 자료에서 시작)를 한 번 실행하고, 로그에 `[ai] ... 실패(...)`가 없는지 봅니다.
   ```bash
   sudo docker exec beforemeet node -e "console.log(process.env.BM_AI_PROVIDER, Boolean(process.env.ANTHROPIC_API_KEY))"
   sudo docker logs --tail 50 beforemeet
   ```

- 설정 화면의 "연결 시험"은 이 모드에서 `ANTHROPIC_API_KEY`가 설정됐는지만 봅니다(키 값은 보이지 않고 API도 부르지 않음). 키가 유효한지는 실제 AI 실행으로 확인합니다. 같은 화면의 "CLI 상태"가 CLI를 찾지 못했다고 나와도 이 모드와 무관합니다.
- 호출마다 입력·출력 토큰이 AI 실행 기록(`aiRuns.usage`, `meetingDraftRuns.usage`)에 남습니다. 비용 정산은 이 토큰 수와 Claude Console 사용량을 대조합니다.
- 안전 분류기 거절 시 서버 측 fallback(베타)이 다른 Claude 모델로 다시 돌립니다. 끄려면 `.env.vm`에 `BM_ANTHROPIC_FALLBACK=0`을 넣고 4번을 다시 실행합니다.
- 되돌리기: `BM_AI_PROVIDER=claude-cli`로 바꾸고 4번을 다시 실행합니다.

### OpenAI API 연결 (`BM_AI_PROVIDER=openai`)
같은 방법으로 `.env.vm`에 아래 두 줄을 넣고 위 4번을 실행합니다. 단계 설정의 Claude 모델 ID는 `BM_OPENAI_MODEL`(기본 `gpt-5-mini`)로 바뀝니다.

```bash
BM_AI_PROVIDER=openai
OPENAI_API_KEY=sk-...
```

### 12/11 과제 종료 전 데이터 로컬 회수
자원 회수 전 로컬 Mac에서 아래 명령 한 줄로 원격 SQLite 데이터를 안전하게 내려받습니다. 일일 백업과 같은 스크립트를 쓰므로 작업물·붙여넣기 원문 본문은 비운 사본입니다. 아직 제출하지 않은 참석자가 있으면 회수 전에 제출을 받거나, 그 참석자가 새 서버에서 자료를 다시 올려야 합니다.

```bash
./scripts/pull-vm-backup.sh ubuntu@<공인IP> ~/.ssh/<발급받은키.pem>
```
