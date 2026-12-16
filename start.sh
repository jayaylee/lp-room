#!/bin/sh
# LP Room 실행 — 이 폴더의 web/ 을 http://localhost:8770 으로 띄우고 브라우저를 엽니다.
# (유튜브 플레이어는 file:// 로 연 페이지에서는 재생되지 않아서 로컬 서버가 필요해요)
# 종료: 이 창에서 Ctrl+C
PORT="${PORT:-8770}"
cd "$(dirname "$0")/web" || exit 1

if command -v python3 >/dev/null 2>&1; then PY=python3
elif command -v python >/dev/null 2>&1; then PY=python
else
  echo "Python 3 가 필요해요 / Python 3 is required: https://www.python.org/downloads/"
  exit 1
fi

URL="http://localhost:$PORT"
echo "LP Room → $URL   (Ctrl+C 로 종료 / press Ctrl+C to stop)"
( sleep 1
  if command -v open >/dev/null 2>&1; then open "$URL"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1
  fi ) &
exec "$PY" -m http.server "$PORT" --bind 127.0.0.1
