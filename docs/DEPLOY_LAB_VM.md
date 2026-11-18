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

---

## 3단계: (추후) AI 프로바이더 연결 및 종료 전 백업 회수

### 추후 `OPENAI_API_KEY` 연결 시 (코드 수정 불필요)
VM 내 `/opt/beforemeet/app/deploy/vm/.env.vm` 파일에 아래 두 줄만 채운 뒤 재기동합니다.

```bash
BM_AI_PROVIDER=openai
OPENAI_API_KEY=sk-...
```

```bash
sudo docker compose -f /opt/beforemeet/app/deploy/vm/docker-compose.vm.yml up -d
```

### 12/11 과제 종료 전 데이터 로컬 회수
자원 회수 전 로컬 Mac에서 아래 명령 한 줄로 원격 SQLite 전체 데이터를 안전하게 내려받습니다.

```bash
./scripts/pull-vm-backup.sh ubuntu@<공인IP> ~/.ssh/<발급받은키.pem>
```
