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
  cat > .env.vm <<EOF
BM_PUBLIC_HOST=${SSLIP_HOST}
BM_URL=https://${SSLIP_HOST}
BM_AI_PROVIDER=claude-cli
EOF
  chmod 600 .env.vm
  echo "[deploy-vm] 기본 .env.vm 생성 완료 (BM_URL=https://${SSLIP_HOST})"
fi
export $(grep -E '^[A-Za-z_][A-Za-z0-9_]*=' .env.vm | xargs)
${SUDO} docker compose -f docker-compose.vm.yml up -d --build
REMOTE

echo "[deploy-vm] 4/4 컨테이너 기동 상태 및 관리자 토큰 확인..."
ssh "${SSH_OPTS[@]}" "${TARGET}" "bash -s" <<'CHECK'
set -euo pipefail
SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO="sudo"
for i in $(seq 1 30); do
  if ${SUDO} docker exec beforemeet node -e "fetch('http://127.0.0.1:3010/api/settings').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    echo "[deploy-vm] 컨테이너 헬스체크 통과 (HTTP 200 OK)"
    break
  fi
  sleep 2
done
ADMIN_TOKEN="$(${SUDO} docker exec beforemeet cat /app/.data/admin-token 2>/dev/null || true)"
echo "------------------------------------------------------------"
echo "관리자 토큰 (웹 화면 우측 상단 또는 설정 화면에서 입력):"
echo "  ${ADMIN_TOKEN}"
echo "------------------------------------------------------------"
CHECK

echo ""
echo "배포 완료!"
echo "  - 무료 HTTPS 주소 (권장): https://${SSLIP_HOST}"
echo "  - IP 직접 접속 주소:      http://${VM_HOST}"
echo "  * 접속이 안 될 경우 실험실 클라우드 콘솔 보안그룹(Security Group)에서 인바운드 TCP 80, 443 포트를 열어 주세요."
