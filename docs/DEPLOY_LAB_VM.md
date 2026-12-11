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
4. 권한을 확인하고 앱 컨테이너를 다시 만듭니다. 환경변수는 컨테이너를 다시 만들어야 반영됩니다(이미지 재빌드는 필요 없음). `--env-file`을 함께 주어야 `docker-compose.vm.yml`의 Caddy 호스트 보간 경고를 막고, `--no-deps`로 앱 컨테이너만 안전하게 재생성합니다(`root` 계정이면 `sudo` 생략).
   ```bash
   chmod 600 .env.vm
   sudo docker compose --env-file /opt/beforemeet/app/deploy/vm/.env.vm -f /opt/beforemeet/app/deploy/vm/docker-compose.vm.yml up -d --force-recreate --no-deps beforemeet
   ```
5. 확인합니다. 첫 줄은 `anthropic true`, 둘째 줄은 `{"ok":true,"status":"ok","schemaVersion":11}`이 나와야 합니다. 이어서 화면에서 AI 단계(예: `/new` 샘플 ZIP 초안 만들기)를 한 번 실행하고, 로그에 `[ai]`·`[meeting-draft]` 실패와 키 문자열(`sk-ant`)이 없는지 봅니다.
   ```bash
   sudo docker exec beforemeet node -e "console.log(process.env.BM_AI_PROVIDER, Boolean(process.env.ANTHROPIC_API_KEY), Boolean(process.env.GITHUB_TOKEN))"
   sudo docker exec beforemeet node -e "fetch('http://127.0.0.1:3010/api/health').then(r=>r.text()).then(console.log)"
   sudo docker logs --tail 80 beforemeet 2>&1 | grep -E '\[(ai|meeting-draft)\].*실패' || echo "AI/초안 실패 로그 없음"
   sudo docker logs beforemeet 2>&1 | grep -c 'sk-ant'   # 반드시 0
   ```

- 설정 화면의 "연결 시험"은 이 모드에서 `ANTHROPIC_API_KEY`가 설정됐는지만 봅니다(키 값은 보이지 않고 API도 부르지 않음). 키가 유효한지는 실제 AI 실행으로 확인합니다. 같은 화면의 "CLI 상태"가 CLI를 찾지 못했다고 나와도 이 모드와 무관합니다.
- 호출마다 입력·출력 토큰이 AI 실행 기록(`aiRuns.usage`, `meetingDraftRuns.usage`)에 남습니다. 비용 정산은 이 토큰 수와 Claude Console 사용량을 대조합니다.
- 안전 분류기 거절 시 서버 측 fallback(베타, `server-side-fallback-2026-07-01`)이 다른 Claude 모델로 다시 돌립니다. 베타 미등록 조직에서 HTTP 400(`organization_not_enrolled_in_beta`)이 오면 `AnthropicApiTransport`가 자동으로 베타 헤더 없이 재호출하므로 전면 장애는 발생하지 않습니다. 다만 불필요한 400 왕복 지연을 없애고 정식 인자만 쓰려면 `.env.vm`에 `BM_ANTHROPIC_FALLBACK=0`을 넣는 것을 선택 권장합니다(적용 시 4번 재실행).
- 되돌리기(AI만): `BM_AI_PROVIDER=claude-cli`(또는 `openai`)로 바꾸고 4번을 다시 실행합니다.
- 주의(이전 코드 커밋으로 롤백할 때): 현재 DB 스키마는 **`SCHEMA_VERSION=11`**입니다(`src/server/db.ts`). 스키마 버전이 더 낮은 옛 커밋으로 이미지를 되돌리면 `알 수 없는 DB 스키마 버전` 오류로 기동에 실패하므로, 코드 롤백 시에는 반드시 배포 전 받아 둔 해당 시점 백업 DB를 함께 복원해야 합니다.

### (선택) GitHub 연동 토큰 설정 (`GITHUB_TOKEN` 또는 `/settings`)
승인된 결정 노트·수락된 후속 작업을 **GitHub PR 올리기**로 바로 생성하거나 비공개 저장소 문서를 가져올 때만 필요합니다.
- **토큰이 없어도 동작하는 기능**: 공개 저장소 가져오기 및 **GitHub 웹 PR 작성 링크(`web-fallback`)** + 마크다운 복사.
- **등록 방법(둘 중 하나 선택, ①이 ②보다 우선)**:
  1. 웹 **`/settings` → `GitHub 연결`**에 관리자 토큰으로 들어가 저장(DB에 `.data/secret` 파생 키로 암호화 저장, 컨테이너 재기동 불필요).
  2. `.env.vm`에 `GITHUB_TOKEN=github_pat_...` 추가 후 위 4번 명령으로 `beforemeet` 컨테이너 재생성.

### OpenAI API 연결 (`BM_AI_PROVIDER=openai`)
같은 방법으로 `.env.vm`에 아래 두 줄을 넣고 위 4번을 실행합니다. 단계 설정의 Claude 모델 ID는 `BM_OPENAI_MODEL`(기본 `gpt-5-mini`)로 바뀝니다.

```bash
BM_AI_PROVIDER=openai
OPENAI_API_KEY=sk-...
```

### 12/11 제출용 Claude API(`BM_AI_PROVIDER=anthropic`) 연결 검증 체크리스트
범위: 이 모드는 **배포 VM 컨테이너에만** 쓴다(컨테이너에 Claude CLI가 없다). 로컬 개발·테스트의 AI 호출은 계속 구독 CLI(`ClaudeCliTransport`)이고, 실험실 게이트웨이는 어떤 경우에도 쓰지 않는다. 위 "Anthropic API 연결" 1~5번을 끝낸 뒤 제출 전에 아래를 모두 확인하고 체크한다. 값을 화면·기록에 찍는 명령은 쓰지 않는다.

1. **배포 시각**: 2단계 배포를 `AnthropicApiTransport`가 든 최신 커밋으로 다시 실행했다(`git log -1`의 커밋이 배포한 것과 같다).
2. **`.env.vm` 형식**: 아래가 모두 맞다.
   ```bash
   cd /opt/beforemeet/app/deploy/vm
   grep -c '^BM_AI_PROVIDER=anthropic$' .env.vm      # 1
   grep -c '^ANTHROPIC_API_KEY=sk-ant-' .env.vm      # 1 (키 값은 출력하지 않는다)
   grep -c '^ANTHROPIC_API_KEY=' .env.vm             # 1 (같은 이름 줄이 둘이면 안 된다)
   stat -c '%a' .env.vm                               # 600
   ```
3. **컨테이너 환경·스키마**: `.env.vm`을 고친 뒤 `--env-file ... --force-recreate --no-deps beforemeet`로 다시 만들었고, `process.env.BM_AI_PROVIDER` 확인이 `anthropic true`이며, `/api/health` 응답이 `{"ok":true,"status":"ok","schemaVersion":11}`이다.
4. **설정 화면 "연결 시험"**: 통과한다(키가 설정됐는지만 본다. 키가 유효하다는 증거가 아니다).
5. **실제 호출 1회**: 실제 회의 자료가 아닌 샘플 자료(`샘플 ZIP 바로 올리기` 또는 짧은 합성 메모)로 `/new`의 초안 만들기를 한 번 실행해 초안이 나온다. 사람·회사 정보가 든 자료로 시험하지 않는다.
6. **로그**: `sudo docker logs --tail 100 beforemeet 2>&1 | grep -E '\[(ai|meeting-draft)\].*실패'` 결과가 0줄이다. `sudo docker logs beforemeet 2>&1 | grep -c 'sk-ant'`가 0이다(키가 로그에 없다).
7. **사용량 기록**: 5번 실행의 `aiRuns.usage`·`meetingDraftRuns.usage`에 입력·출력 토큰이 남았고, Claude Console 사용량과 같은 자릿수다.
8. **지출 한도**: Claude Console에 월 지출 한도를 걸었다. 키는 제출 전용으로 새로 만든 것이다(다른 프로젝트와 공유하지 않는다).
9. **fallback**: 베타 400 시 자동 무베타 재시도가 내장되어 있다. 400 왕복을 아예 없애고 정식 인자만 쓰려면 `BM_ANTHROPIC_FALLBACK=0`을 넣고 컨테이너를 다시 만들었다(선택 권장).
10. **체험 모드**: 혼자 체험은 미리 준비한 결과를 재생하므로 API를 부르지 않는다. 체험 한 번이 끝까지 가는지만 본다(호출량이 늘지 않는다).
11. **제출 주소**: `https://<공인-IP-하이픈>.sslip.io`가 HTTPS로 열리고, 화면에 AI 기본법 안내(맨 아래 한 줄)와 브랜드 로고가 보인다.
12. **되돌릴 방법 확인**: AI만 되돌릴 때는 `BM_AI_PROVIDER=claude-cli`(또는 `openai`)로 바꾸고 컨테이너를 다시 만들 수 있다. 옛 커밋으로 코드까지 롤백할 때는 `SCHEMA_VERSION=11` 호환성 때문에 해당 시점 백업 DB를 함께 복원해야 한다.
13. **종료 뒤**: 12/11 평가가 끝나면 이 키를 Claude Console에서 폐기한다(아래 회수 절차의 마지막 체크와 같이 한다). GitHub PAT를 넣었다면 함께 점검·폐기한다.

### 12/11 과제 종료 전 데이터 회수 및 복원 런북
순서: ① 회수 전 점검 → ② 회수 → ③ 회수본 확인 → ④ (새 서버가 있을 때) 복원 → ⑤ 복원 검증 → ⑥ 자원 반납 전 최종 확인. 자원을 반납하기 전에 ③까지는 반드시 끝낸다.

**무엇을 회수하나**
| 대상 | VM 경로(컨테이너 `beforemeet`) | 왜 필요한가 | 권한 |
|---|---|---|---|
| SQLite 스냅샷 | `/app/.data/beforemeet.sqlite`(스냅샷은 `/backups/…`) | 회의·카드·결정·결정 노트 전부. 작업물·붙여넣기 원문은 비운 사본 | 600 |
| 링크 서명 키 | `/app/.data/secret` | 참석자 링크를 검증하는 키. 없으면 새 서버가 새 키를 만들어 **이미 나눠 준 링크가 모두 무효**가 된다 | 600 |
| 관리자 토큰 | `/app/.data/admin-token` | 회의 만들기·설정 쓰기. 없으면 새 서버에서 새 토큰을 받아야 한다 | 600 |
- 일일 백업 크론(`/var/backups/beforemeet`)은 **SQLite만** 담는다. `secret`·`admin-token`은 크론 백업에 없으므로 이 회수 절차로만 얻는다.
- `.env.vm`(API 키가 든다)은 회수물에 넣지 않는다. 새 서버에서 키를 새로 넣는다.
- `secret`은 링크를 위조할 수 있는 값이다. 회수본은 이 Mac의 `.data/vm-backups/`(gitignore 대상)에만 두고 메신저·메일·클라우드 드라이브·저장소에 올리지 않는다.

**① 회수 전 점검**
- [ ] 입장을 아직 제출하지 않은 참석자에게 제출을 요청했다. 제출 전 원문은 백업에 없으므로 남은 참석자는 새 서버에서 자료를 다시 올려야 한다.
- [ ] 회수 시각 이후 입력은 새 서버로 넘어가지 않는다는 점을 팀에 알렸다(필요하면 회수 직전 쓰기를 멈춘다).

**② 회수 (로컬 Mac)**
```bash
cd /Users/jostar2/Documents/Personal/Project/BeforeMeet/beforeMeet
./scripts/pull-vm-backup.sh ubuntu@<공인IP> ~/.ssh/<발급받은키.pem>
```
- 정본 동작(`3/3` 자동 회수): `scripts/pull-vm-backup.sh`가 SQLite 스냅샷(`beforemeet-<TS>.sqlite`), 링크 서명 키(`beforemeet-<TS>.secret`), 관리자 토큰(`beforemeet-<TS>.admin-token`) 3종을 한 번에 받아 `.data/vm-backups/`에 폴더 700 · 파일 600 권한으로 저장합니다. 값은 화면에 출력하지 않습니다.
- **수동 회수(예외 시에만)**: 스크립트 출력에 `3/3 서명 키(secret)·관리자 토큰(admin-token)` 완료 줄이 없거나 별도로 받아야 할 때만 아래를 실행합니다.
  ```bash
  cd /Users/jostar2/Documents/Personal/Project/BeforeMeet/beforeMeet
  TS="$(date -u +%Y%m%d-%H%M%SZ)"
  DEST=".data/vm-backups/secrets-${TS}"
  umask 077
  mkdir -p "${DEST}" && chmod 700 "${DEST}"
  ssh -i ~/.ssh/<발급받은키.pem> ubuntu@<공인IP> "sudo docker exec beforemeet cat /app/.data/secret" > "${DEST}/secret"
  ssh -i ~/.ssh/<발급받은키.pem> ubuntu@<공인IP> "sudo docker exec beforemeet cat /app/.data/admin-token" > "${DEST}/admin-token"
  chmod 600 "${DEST}/secret" "${DEST}/admin-token"
  ```
  VM 로그인 계정이 `root`면 `sudo`를 뺀다.

**③ 회수본 확인 (로컬 Mac, 값은 출력하지 않는다)**
- [ ] SQLite 파일(`beforemeet-<TS>.sqlite`)이 있고 크기가 0이 아니다: `ls -l .data/vm-backups/`
- [ ] `beforemeet-<TS>.secret`과 `beforemeet-<TS>.admin-token` 파일 크기가 0이 아니다.
- [ ] 세 파일(과 폴더) 권한이 600(폴더 700)이다: `stat -f '%Lp %N' .data/vm-backups/*` (Mac)
- [ ] SQLite가 열리고 무결성이 통과한다: `node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});console.log(d.prepare('PRAGMA integrity_check').get(), d.prepare('PRAGMA user_version').get(), d.prepare('SELECT COUNT(*) AS meetings FROM meetings').get())" .data/vm-backups/<스냅샷>.sqlite` — `ok`, `user_version: 11`, 회의 수가 화면의 내 회의 수와 맞는다.
- [ ] 위 해시를 적어 둔다(복원 뒤 비교용): `shasum -a 256 .data/vm-backups/*.secret .data/vm-backups/*.admin-token`

**④ 새 서버에 복원** (새 VM 또는 다른 Docker 서버. 2단계 배포를 먼저 끝낸다)
데이터 폴더에 새 `secret`·`admin-token`·빈 DB가 이미 만들어졌으므로, **앱을 멈춘 채** 볼륨에 덮어쓴다. 아래는 이 문서를 쓴 시점에 새 서버에서 실제로 돌려 보지 않은 절차이므로, 12/11 전에 한 번 리허설한다.
```bash
# 회수본을 새 서버 임시 폴더로 보낸다(로컬 Mac에서 실행).
ssh -i ~/.ssh/<새서버키.pem> ubuntu@<새공인IP> "umask 077; mkdir -p /tmp/bm-restore"
scp -i ~/.ssh/<새서버키.pem> .data/vm-backups/<스냅샷>.sqlite .data/vm-backups/secrets-*/secret .data/vm-backups/secrets-*/admin-token ubuntu@<새공인IP>:/tmp/bm-restore/
# 새 서버에서:
cd /opt/beforemeet/app/deploy/vm
sudo docker compose -f docker-compose.vm.yml stop beforemeet
for f in secret admin-token; do
  sudo docker compose -f docker-compose.vm.yml run --rm -T --no-deps --entrypoint sh beforemeet -c "umask 077; cat > /app/.data/$f" < /tmp/bm-restore/$f
done
sudo docker compose -f docker-compose.vm.yml run --rm -T --no-deps --entrypoint sh beforemeet -c "umask 077; rm -f /app/.data/beforemeet.sqlite-wal /app/.data/beforemeet.sqlite-shm; cat > /app/.data/beforemeet.sqlite" < /tmp/bm-restore/<스냅샷>.sqlite
sudo docker compose --env-file /opt/beforemeet/app/deploy/vm/.env.vm -f docker-compose.vm.yml up -d --no-deps beforemeet
sudo shred -u /tmp/bm-restore/* 2>/dev/null || sudo rm -f /tmp/bm-restore/*
```
- `.env.vm`은 새 서버에서 만든 것을 쓴다. `BM_URL`·`BM_PUBLIC_HOST`가 새 주소인지 확인하고, AI 키는 위 체크리스트로 새로 넣는다.
- 복원한 스냅샷은 **원문이 빈 사본**이다. 제출하지 않은 참석자는 자료를 다시 올린다.

**⑤ 복원 검증 체크리스트 (새 서버)**
- [ ] 컨테이너가 떠 있고 헬스체크가 200(`schemaVersion: 11`)이다: `sudo docker exec beforemeet node -e "fetch('http://127.0.0.1:3010/api/health').then(r=>r.text().then(t=>{console.log(t);process.exit(r.ok?0:1)})).catch(()=>process.exit(1))"` 종료 코드 0
- [ ] 데이터 폴더 권한: `sudo docker exec beforemeet ls -l /app/.data`에서 `secret`·`admin-token`·`beforemeet.sqlite`가 `-rw-------`이다.
- [ ] 키·토큰이 회수본과 같다(값 비교 없이 해시만): `sudo docker exec beforemeet sha256sum /app/.data/secret /app/.data/admin-token`이 ③의 해시와 같다.
- [ ] SQLite 무결성이 `ok`이고 회의 수가 ③과 같다(③의 node 명령을 `docker exec`로 새 서버 파일에 실행).
- [ ] 관리자 토큰(회수본 값)으로 `/settings`에 들어가진다.
- [ ] 기존 참석자 링크 하나의 토큰 부분을 새 주소 `/p/<토큰>`에 붙여 열면 회의가 열린다(서명 키가 같다는 증거). 열리지 않으면 `secret`이 복원되지 않은 것이다.
- [ ] 관리자 화면의 `/casebook`(결정 노트) 건수와 가장 큰 `BM-xxxx` 코드가 옛 서버와 같다.
- [ ] 입장을 낸 참석자의 카드·사례·결정이 보이고, 제출하지 않은 참석자는 자료 재업로드 안내를 받는다.
- [ ] `sudo docker logs --tail 50 beforemeet`에 오류가 없다. 일일 백업 크론(`/etc/cron.daily/beforemeet-backup`)이 새 서버에도 있다.

**⑥ 자원 반납 전 최종 확인**
- [ ] ③이 모두 통과했다(회수본이 열리고 해시를 적어 뒀다).
- [ ] 회수본이 이 Mac의 `.data/vm-backups/`에만 있고 저장소·클라우드에 올라가지 않았다(`git status`가 깨끗하다).
- [ ] Claude Console의 제출용 API 키를 폐기했다.
- [ ] 위 확인이 끝난 뒤에만 `aitestbed.kr`에서 자원을 반납한다(2026년 1인 1회 신청이라 반납 뒤 다시 받을 수 없다).
