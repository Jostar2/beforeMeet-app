#!/usr/bin/env bash
# 페르소나 테스트 일괄 실행. 시나리오 파일마다 run.ts를 한 번씩 돌린다(동시 실행 수 제한).
# 사용: BM_ADMIN_TOKEN=... OPENAI_API_KEY=... ./scripts/synthetic/run-all.sh <서버 주소> <동시 수> <로그 폴더> [시나리오 파일...]
# 각 실행은 제목에 "[페르소나 테스트]"가 붙은 회의를 만든다. 실제 실행 시각이 서버에 그대로 기록된다.
set -u
BASE="$1"; CONC="$2"; LOGDIR="$3"; shift 3
mkdir -p "$LOGDIR"
FILES=("$@")
if [ "${#FILES[@]}" -eq 0 ]; then FILES=(scripts/synthetic/[0-9][0-9]-*.json); fi
run_one() {
  f="$1"; name="$(basename "$f" .json)"
  if npx tsx scripts/synthetic/run.ts "$BASE" "$f" "$LOGDIR/$name.links.json" > "$LOGDIR/$name.out" 2> "$LOGDIR/$name.log"; then
    echo "OK   $name"
  else
    echo "FAIL $name ($(tail -1 "$LOGDIR/$name.log" | cut -c1-120))"
  fi
}
export -f run_one; export BASE LOGDIR
printf '%s\n' "${FILES[@]}" | xargs -P "$CONC" -I{} bash -c 'run_one {}'
