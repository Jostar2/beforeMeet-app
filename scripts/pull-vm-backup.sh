#!/usr/bin/env bash
# 실험실 클라우드 자원 회수(12/11 이후) 대비 원격 SQLite 스냅샷을 로컬 Mac으로 회수
# 사용법: ./scripts/pull-vm-backup.sh <user>@<vm_ip> [ssh_key_path]
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "사용법: $0 <user>@<vm_ip> [ssh_key_path]" >&2
  exit 1
fi

TARGET="$1"
SSH_KEY="${2:-}"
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
DEST_DIR="${ROOT_DIR}/.data/vm-backups"
mkdir -p "${DEST_DIR}"
chmod 700 "${DEST_DIR}"

TS="$(date -u +%Y%m%d-%H%M%SZ)"
REMOTE_SNAP="/backups/beforemeet-manual-${TS}.sqlite"

echo "[pull-backup] 1/2 원격 컨테이너에서 즉시 무결성 스냅샷 생성 중..."
ssh "${SSH_OPTS[@]}" "${TARGET}" "if [ \"\$(id -u)\" -eq 0 ]; then docker exec beforemeet node scripts/backup-sqlite.mjs '${REMOTE_SNAP}'; else sudo docker exec beforemeet node scripts/backup-sqlite.mjs '${REMOTE_SNAP}'; fi"

echo "[pull-backup] 2/2 로컬(${DEST_DIR}/beforemeet-${TS}.sqlite)로 안전 복사 중..."
ssh "${SSH_OPTS[@]}" "${TARGET}" "if [ \"\$(id -u)\" -eq 0 ]; then docker exec beforemeet cat '${REMOTE_SNAP}'; else sudo docker exec beforemeet cat '${REMOTE_SNAP}'; fi" > "${DEST_DIR}/beforemeet-${TS}.sqlite"
chmod 600 "${DEST_DIR}/beforemeet-${TS}.sqlite"

echo "[pull-backup] 완료: ${DEST_DIR}/beforemeet-${TS}.sqlite"
