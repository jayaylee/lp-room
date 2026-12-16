#!/bin/sh
# 같은 네트워크(연구실·집 Wi-Fi)의 다른 사람도 LP Room 을 쓸 수 있게 띄우기 — 더블클릭으로 실행
exec "$(dirname "$0")/start.sh" --lan
