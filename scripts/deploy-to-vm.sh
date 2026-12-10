#!/usr/bin/env bash
# 로컬 Mac에서 모두의 AI 실험실 클라우드 VM으로 원클릭 배포
# 사용법: ./scripts/deploy-to-vm.sh <ssh_user>@<vm_ip> [ssh_private_key_path]
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "사용법: $0 <user>@<vm_ip> [ssh_key_path]" >&2
  echo "예시:   $0 ubuntu@133.186.10.20 ~/.ssh/aitestbed.pem" >&2
  exit 1
fi

TARGET="$1"
SSH_KEY="${2:-}"
VM_HOST="${TARGET#*@}"
SSLIP_HOST="$(echo "${VM_HOST}" | tr '.' '-').sslip.io"

SSH_OPTS=(
  -o StrictHostKeyChecking=accept-new
  -o ControlMaster=auto
  -o ControlPath="/tmp/bm-ssh-%C"
  -o ControlPersist=10m
)
if [ -n "${SSH_KEY}" ]; then
  SSH_OPTS+=(-i "${SSH_KEY}")
fi

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "${ROOT_DIR}"

echo "[deploy-vm] 대상 서버: ${TARGET} (무료 자동 HTTPS 도메인: https://${SSLIP_HOST})"

echo "[deploy-vm] 1/4 Git 추적 소스 아카이브 전송 (비공개 저장소 인증 불필요)..."
ssh "${SSH_OPTS[@]}" "${TARGET}" "mkdir -p /opt/beforemeet/app"
git archive --format=tar.gz HEAD | ssh "${SSH_OPTS[@]}" "${TARGET}" "tar -xzf - -C /opt/beforemeet/app"

echo "[deploy-vm] 2/4 VM 부트스트랩(스왑·Docker·방화벽·백업 크론) 실행..."
ssh "${SSH_OPTS[@]}" "${TARGET}" "bash /opt/beforemeet/app/scripts/vm-bootstrap.sh"

echo "[deploy-vm] 3/4 환경변수(.env.vm) 확인 및 프로덕션 컨테이너 빌드·기동..."
ssh "${SSH_OPTS[@]}" "${TARGET}" "SSLIP_HOST='${SSLIP_HOST}' bash -s" <<'REMOTE'
set -euo pipefail
SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO="sudo -E"
cd /opt/beforemeet/app/deploy/vm
if [ ! -f .env.vm ]; then
  # deploy/vm/.env.vm.example의 앞 세 줄과 같다. AI 키는 여기서 쓰지 않는다(docs/DEPLOY_LAB_VM.md 3단계).
  (umask 077; cat > .env.vm <<EOF
BM_PUBLIC_HOST=${SSLIP_HOST}
BM_URL=https://${SSLIP_HOST}
BM_AI_PROVIDER=claude-cli
EOF
  )
  chmod 600 .env.vm
  echo "[deploy-vm] 기본 .env.vm 생성 완료 (BM_URL=https://${SSLIP_HOST})"
fi
if ! grep -qE '^BM_PUBLIC_HOST=.+' .env.vm; then
  echo "[deploy-vm] 오류: .env.vm에 BM_PUBLIC_HOST가 없습니다. Caddy가 HTTPS 호스트를 정하지 못합니다(예: BM_PUBLIC_HOST=${SSLIP_HOST})." >&2
  exit 1
fi
export $(grep -E '^[A-Za-z_][A-Za-z0-9_]*=' .env.vm | xargs)
${SUDO} docker compose -f docker-compose.vm.yml up -d --build
REMOTE

echo "[deploy-vm] 4/4 컨테이너 기동 상태, AI 연결 설정, 관리자 토큰 확인..."
ssh "${SSH_OPTS[@]}" "${TARGET}" "bash -s" <<'CHECK'
set -euo pipefail
SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO="sudo"
HEALTHY=0
for i in $(seq 1 30); do
  if ${SUDO} docker exec beforemeet node -e "fetch('http://127.0.0.1:3010/api/settings').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    echo "[deploy-vm] 컨테이너 헬스체크 통과 (HTTP 200 OK)"
    HEALTHY=1
    break
  fi
  sleep 2
done
if [ "${HEALTHY}" -ne 1 ]; then
  echo "[deploy-vm] 경고: 60초 안에 헬스체크를 통과하지 못했습니다. 'sudo docker logs --tail 50 beforemeet'로 원인을 확인하세요." >&2
fi

# AI 연결 진단: 컨테이너가 실제로 받은 환경변수로 본다. 키 값은 출력하지 않고 설정 여부만 본다(src/ai/transport.ts createDefaultTransport와 같은 해석).
AI_DIAG="$(${SUDO} docker exec beforemeet node -e 'const p=(process.env.BM_AI_PROVIDER||"").trim().toLowerCase()||"claude-cli";const a=Boolean((process.env.ANTHROPIC_API_KEY||"").trim());const o=Boolean((process.env.OPENAI_API_KEY||"").trim());console.log([p,a,o].join(" "))' 2>/dev/null || echo "unknown false false")"
read -r AI_PROVIDER AI_ANTHROPIC_KEY AI_OPENAI_KEY <<<"${AI_DIAG}"
echo "------------------------------------------------------------"
echo "AI 연결 설정: BM_AI_PROVIDER=${AI_PROVIDER}, ANTHROPIC_API_KEY 설정됨=${AI_ANTHROPIC_KEY}, OPENAI_API_KEY 설정됨=${AI_OPENAI_KEY}"
case "${AI_PROVIDER}" in
  anthropic)
    if [ "${AI_ANTHROPIC_KEY}" = "true" ]; then
      echo "  AI: Anthropic API 모드, 키 있음. 키가 유효한지는 화면에서 AI 단계를 한 번 실행해 확인하세요."
    else
      echo "  [경고] BM_AI_PROVIDER=anthropic인데 ANTHROPIC_API_KEY가 비어 있습니다. AI 단계가 모두 실패합니다."
      echo "         /opt/beforemeet/app/deploy/vm/.env.vm에 키를 넣고 컨테이너를 다시 만드세요(docs/DEPLOY_LAB_VM.md 3단계)."
    fi
    ;;
  openai)
    if [ "${AI_OPENAI_KEY}" = "true" ]; then
      echo "  AI: OpenAI API 모드, 키 있음. 키가 유효한지는 화면에서 AI 단계를 한 번 실행해 확인하세요."
    else
      echo "  [경고] BM_AI_PROVIDER=openai인데 OPENAI_API_KEY가 비어 있습니다. AI 단계가 모두 실패합니다."
      echo "         /opt/beforemeet/app/deploy/vm/.env.vm에 키를 넣고 컨테이너를 다시 만드세요(docs/DEPLOY_LAB_VM.md 3단계)."
    fi
    ;;
  claude-cli)
    echo "  [경고] AI 미연결: BM_AI_PROVIDER=claude-cli(기본)입니다. 배포 컨테이너에는 Claude CLI가 없어 AI 단계가 실패합니다."
    echo "         AI를 쓰려면 docs/DEPLOY_LAB_VM.md 3단계로 .env.vm의 BM_AI_PROVIDER와 키를 설정하고 컨테이너를 다시 만드세요."
    ;;
  *)
    echo "  [경고] BM_AI_PROVIDER=${AI_PROVIDER}를 확인하지 못했습니다(알 수 없는 값이면 claude-cli로 동작해 AI 단계가 실패합니다)."
    ;;
esac
echo "------------------------------------------------------------"

ADMIN_TOKEN="$(${SUDO} docker exec beforemeet cat /app/.data/admin-token 2>/dev/null || true)"
echo "관리자 토큰 (웹 화면 우측 상단 또는 설정 화면에서 입력):"
echo "  ${ADMIN_TOKEN}"
echo "------------------------------------------------------------"
CHECK

echo ""
echo "배포 완료!"
echo "  - 접속 주소 (HTTPS): https://${SSLIP_HOST}"
echo "  - http://${VM_HOST} 로 들어오면 위 HTTPS 주소로 돌려보냅니다(평문으로 앱을 열지 않음)."
echo "  * 접속이 안 될 경우 실험실 클라우드 콘솔 보안그룹(Security Group)에서 인바운드 TCP 80, 443 포트를 열어 주세요."
