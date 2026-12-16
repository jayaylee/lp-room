#!/bin/sh
# LP Room 실행 — 이 폴더의 web/ 을 http://localhost:8770 으로 띄우고 브라우저를 엽니다.
# (유튜브 플레이어는 file:// 로 연 페이지에서는 재생되지 않아서 로컬 서버가 필요해요)
#   ./start.sh         나만 쓰기 (이 컴퓨터에서만 열림)
#   ./start.sh --lan   같은 네트워크(연구실·집 Wi-Fi)의 다른 사람도 쓰기
# 종료: 이 창에서 Ctrl+C
PORT="${PORT:-8770}"
HOST=127.0.0.1
for a in "$@"; do case "$a" in --lan|lan) HOST=0.0.0.0 ;; esac; done
cd "$(dirname "$0")/web" || exit 1

if command -v python3 >/dev/null 2>&1; then PY=python3
elif command -v python >/dev/null 2>&1; then PY=python
else
  echo "Python 3 가 필요해요 / Python 3 is required: https://www.python.org/downloads/"
  exit 1
fi

URL="http://localhost:$PORT"
echo "LP Room → $URL   (Ctrl+C 로 종료 / press Ctrl+C to stop)"
if [ "$HOST" = 0.0.0.0 ]; then
  IPS=""
  if command -v ipconfig >/dev/null 2>&1; then
    for i in en0 en1 en2 en3 en4 en5; do ip=$(ipconfig getifaddr "$i" 2>/dev/null) && IPS="$IPS $ip"; done
  elif command -v hostname >/dev/null 2>&1; then
    IPS=$(hostname -I 2>/dev/null)
  fi
  echo ""
  echo "같은 네트워크의 다른 사람은 이 주소로 / Others on the same network open:"
  for ip in $IPS; do echo "   http://$ip:$PORT"; done
  [ -z "$IPS" ] && echo "   http://<이 컴퓨터의 IP / this computer's IP>:$PORT"
  echo "(LP 레코드장·키는 각자 브라우저에 따로 저장돼요 / each browser keeps its own crate and keys)"
  echo ""
fi
( sleep 1
  if command -v open >/dev/null 2>&1; then open "$URL"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1
  fi ) &
# 공유 중에는 Mac 이 잠들지 않게(창을 닫거나 Ctrl+C 하면 풀림)
if [ "$HOST" = 0.0.0.0 ] && command -v caffeinate >/dev/null 2>&1; then
  exec caffeinate -i "$PY" -m http.server "$PORT" --bind "$HOST"
fi
exec "$PY" -m http.server "$PORT" --bind "$HOST"
