#!/usr/bin/env bash
# 모두의 AI 실험실 클라우드 VM (vCPU 2 · RAM 4GB · Disk 50GB) 초기 부트스트랩
# 지원 OS: Ubuntu / Debian (apt-get) 및 Rocky Linux / RHEL (dnf)
set -euo pipefail

echo "[vm-bootstrap] 1/4 스왑 메모리(2GB) 점검..."
if [ "$(swapon --show | wc -l)" -eq 0 ] && [ ! -f /swapfile ]; then
  sudo fallocate -l 2G /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=2048
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  fi
  echo "[vm-bootstrap] 2GB 스왑 활성화 완료 (4GB RAM 빌드 OOM 방지)"
else
  echo "[vm-bootstrap] 기존 스왑 유지"
fi

echo "[vm-bootstrap] 2/4 Docker 및 Compose 플러그인 점검..."
if ! command -v docker >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then
    sudo apt-get update -y
    sudo apt-get install -y ca-certificates curl gnupg
    curl -fsSL https://get.docker.com | sudo sh
  elif command -v dnf >/dev/null 2>&1; then
    sudo dnf install -y dnf-plugins-core curl
    sudo dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
    sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  else
    echo "[vm-bootstrap] 지원하지 않는 패키지 관리자입니다." >&2
    exit 1
  fi
  sudo systemctl enable --now docker
  sudo usermod -aG docker "${USER}" || true
  echo "[vm-bootstrap] Docker 설치 완료"
else
  sudo systemctl enable --now docker || true
  echo "[vm-bootstrap] Docker 이미 설치됨: $(docker --version)"
fi

echo "[vm-bootstrap] 3/4 OS 방화벽 포트(80, 443) 점검..."
if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow 22/tcp >/dev/null || true
  sudo ufw allow 80/tcp >/dev/null || true
  sudo ufw allow 443/tcp >/dev/null || true
  sudo ufw allow 443/udp >/dev/null || true
elif command -v firewall-cmd >/dev/null 2>&1 && sudo systemctl is-active --quiet firewalld; then
  sudo firewall-cmd --permanent --add-service=http >/dev/null || true
  sudo firewall-cmd --permanent --add-service=https >/dev/null || true
  sudo firewall-cmd --reload >/dev/null || true
fi

echo "[vm-bootstrap] 4/4 일일 SQLite 온라인 백업 크론(/etc/cron.daily/beforemeet-backup) 설정..."
sudo mkdir -p /opt/beforemeet /var/backups/beforemeet
sudo chown -R "${USER}:${USER}" /opt/beforemeet
sudo chmod 700 /var/backups/beforemeet

sudo tee /etc/cron.daily/beforemeet-backup >/dev/null <<'CRON'
#!/usr/bin/env bash
set -euo pipefail
if docker ps --format '{{.Names}}' | grep -qx 'beforemeet'; then
  TS="$(date -u +%Y%m%d-%H%M%SZ)"
  docker exec beforemeet node scripts/backup-sqlite.mjs "/backups/beforemeet-${TS}.sqlite"
  VOL_DIR="$(docker volume inspect -f '{{.Mountpoint}}' vm_beforemeet_backups 2>/dev/null || true)"
  if [ -n "${VOL_DIR}" ] && [ -f "${VOL_DIR}/beforemeet-${TS}.sqlite" ]; then
    cp -p "${VOL_DIR}/beforemeet-${TS}.sqlite" "/var/backups/beforemeet/beforemeet-${TS}.sqlite"
    chmod 600 "/var/backups/beforemeet/beforemeet-${TS}.sqlite"
    find /var/backups/beforemeet -name 'beforemeet-*.sqlite' -mtime +14 -delete
  fi
fi
CRON
sudo chmod +x /etc/cron.daily/beforemeet-backup

echo "[vm-bootstrap] 초기 설정 완료."
