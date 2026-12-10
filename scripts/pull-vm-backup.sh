#!/usr/bin/env bash
# 실험실 클라우드 자원 회수(12/11 이후) 대비 원격 SQLite 스냅샷과 서명 키를 로컬 Mac으로 회수
# 사용법: ./scripts/pull-vm-backup.sh <user>@<vm_ip> [ssh_key_path]
#
# 받는 것(.data/vm-backups/, 디렉터리 700·파일 600):
#   beforemeet-<TS>.sqlite       원문 본문을 비운 DB 사본(scripts/backup-sqlite.mjs)
#   beforemeet-<TS>.secret       링크 서명·Slack 설정 암호화 키(.data/secret). 없으면 복원 뒤 기존 참석 링크가 모두 401이다.
#   beforemeet-<TS>.admin-token  관리자 토큰(.data/admin-token)
# 복원: 새 서버의 데이터 디렉터리에 beforemeet.sqlite, secret, admin-token 이름으로 두고 chmod 600.
# secret·admin-token 값은 화면에 출력하지 않는다. 이 두 파일은 저장소·메신저·메일에 올리지 않는다.
# -E: 함수(remote_exec) 안에서 실패해도 ERR trap이 돌아 반쯤 받은 파일을 지운다.
set -Eeuo pipefail
# 리다이렉트로 만드는 파일이 chmod 전에도 소유자만 읽도록 한다.
umask 077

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
LOCAL_DB="${DEST_DIR}/beforemeet-${TS}.sqlite"
LOCAL_SECRET="${DEST_DIR}/beforemeet-${TS}.secret"
LOCAL_ADMIN="${DEST_DIR}/beforemeet-${TS}.admin-token"

# 원격에서 컨테이너 안 명령을 실행한다(root가 아니면 sudo).
remote_exec() {
  ssh "${SSH_OPTS[@]}" "${TARGET}" "if [ \"\$(id -u)\" -eq 0 ]; then docker exec beforemeet $1; else sudo docker exec beforemeet $1; fi"
}

# 받다가 실패하면 반쯤 받은 파일을 남기지 않는다.
cleanup_partial() {
  rm -f "${LOCAL_DB}" "${LOCAL_SECRET}" "${LOCAL_ADMIN}"
}
trap 'cleanup_partial' ERR

echo "[pull-backup] 1/3 원격 컨테이너에서 즉시 무결성 스냅샷 생성 중..."
remote_exec "node scripts/backup-sqlite.mjs '${REMOTE_SNAP}'"

echo "[pull-backup] 2/3 DB 사본을 로컬(${LOCAL_DB})로 복사 중..."
remote_exec "cat '${REMOTE_SNAP}'" > "${LOCAL_DB}"
chmod 600 "${LOCAL_DB}"
if [ ! -s "${LOCAL_DB}" ] || [ "$(head -c 15 "${LOCAL_DB}")" != "SQLite format 3" ]; then
  echo "[pull-backup] DB 사본이 비었거나 SQLite 파일이 아닙니다." >&2
  false
fi

echo "[pull-backup] 3/3 서명 키(secret)·관리자 토큰(admin-token)을 권한 600으로 복사 중(값은 출력하지 않음)..."
remote_exec "cat /app/.data/secret" > "${LOCAL_SECRET}"
chmod 600 "${LOCAL_SECRET}"
if [ ! -s "${LOCAL_SECRET}" ]; then
  echo "[pull-backup] .data/secret을 받지 못했습니다. 이 키 없이 복원하면 기존 참석 링크가 모두 401입니다." >&2
  false
fi
remote_exec "cat /app/.data/admin-token" > "${LOCAL_ADMIN}"
chmod 600 "${LOCAL_ADMIN}"
if [ ! -s "${LOCAL_ADMIN}" ]; then
  echo "[pull-backup] .data/admin-token을 받지 못했습니다." >&2
  false
fi
trap - ERR

echo "[pull-backup] 완료:"
echo "  DB:          ${LOCAL_DB}"
echo "  서명 키:     ${LOCAL_SECRET}"
echo "  관리자 토큰: ${LOCAL_ADMIN}"
echo "  복원할 때 데이터 디렉터리에 beforemeet.sqlite, secret, admin-token 이름으로 두고 chmod 600으로 맞춥니다."
