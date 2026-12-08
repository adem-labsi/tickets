#!/bin/bash
# End-to-end test of bq-tv against contracts/mock-server, without any screen
# or sound card (Qt "offscreen" platform, BQ_AUDIO=null).
#   tests/mock-integration.sh path/to/bq-tv
# Needs node >= 22 (and `npm install` done in contracts/mock-server), curl, python3.
# Logs and screenshots are kept in $OUT (default: a temp dir).
set -u
BIN=$(realpath "${1:?usage: $0 path/to/bq-tv}")
HERE=$(cd "$(dirname "$0")" && pwd)
MOCK_DIR=$(realpath "$HERE/../../contracts/mock-server")
OUT=${OUT:-$(mktemp -d)}
PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
API="http://127.0.0.1:$PORT"
pass=0; fail=0; MOCK_PID=; TV_PID=

check() { # name, command...
    local name=$1; shift
    if "$@"; then echo "  ok   $name"; pass=$((pass+1)); else echo "  FAIL $name"; fail=$((fail+1)); fi
}
count() { grep -cE "$2" "$1" 2>/dev/null || true; }
# wait_for <log> <pattern> <min count> <timeout s>
wait_for() {
    local end=$(( $(date +%s%N) + $(python3 -c "print(int($4 * 1e9))") ))
    while [ "$(count "$1" "$2")" -lt "$3" ]; do
        [ "$(date +%s%N)" -ge "$end" ] && return 1
        sleep 0.05
    done
}

start_mock() {
    (cd "$MOCK_DIR" && exec node src/server.mjs --port "$PORT" --no-sim --quiet) >> "$OUT/mock.log" 2>&1 &
    MOCK_PID=$!
    for _ in $(seq 100); do curl -sf "$API/health" > /dev/null && return 0; sleep 0.1; done
    echo "mock server did not start (see $OUT/mock.log)"; exit 2
}
stop_mock() { [ -n "$MOCK_PID" ] && kill "$MOCK_PID" 2>/dev/null; wait "$MOCK_PID" 2>/dev/null; MOCK_PID=; }

login() { # user → Bearer token in $OUT/<user>.token
    curl -sf -H 'content-type: application/json' -d "{\"username\":\"$1\",\"password\":\"demo\"}" "$API/auth/login" \
        | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])' > "$OUT/$1.token" && test -s "$OUT/$1.token"
}
api() { # user method path [json]
    curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer $(cat "$OUT/$1.token")" -X "$2" \
        -H 'content-type: application/json' ${4:+-d "$4"} "$API$3"
}

# run_tv <name> <key> [env...]: own cache/data dirs per name
run_tv() {
    local name=$1 key=$2; shift 2
    mkdir -p "$OUT/$name"
    printf '[server]\nurl=http://127.0.0.1:%s\nbranchId=br_central\n[display]\ndisplayKey=%s\n[paths]\ncacheDir=%s\ndataDir=%s\nvoiceDir=%s\n' \
        "$PORT" "$key" "$OUT/$name/cache" "$OUT/$name/data" "$OUT/voice" > "$OUT/$name/tv.conf"
    env QT_FORCE_STDERR_LOGGING=1 QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software \
        QT_LOGGING_RULES="bq.tv.*=true;qt.multimedia.*=false" BQ_AUDIO=null BQ_CLIP_MS=20 BQ_MIN_HOLD_MS=300 \
        "$@" "$BIN" --config "$OUT/$name/tv.conf" >> "$OUT/$name.log" 2>&1 &
    TV_PID=$!
}
stop_tv() { [ -n "$TV_PID" ] && kill "$TV_PID" 2>/dev/null; wait "$TV_PID" 2>/dev/null; TV_PID=; }
trap 'stop_tv; stop_mock' EXIT

python3 "$HERE/../tools/make-placeholder-voice.py" "$OUT/voice" --tones > /dev/null
start_mock
for u in agent1 manager admin; do login $u || { echo "login $u failed"; exit 2; }; done
L="$OUT/main.log"

echo "1. connect and register (dsp_hall)"
run_tv main dev-display-hall BQ_SCREENSHOT="$OUT/adsLeft.png" BQ_SCREENSHOT_DELAY_MS=5000
check "online after reading /live" wait_for "$L" "online, layout=adsLeft" 1 10
check "seeded ads downloaded and verified" wait_for "$L" "download (05050e94|c1ed3e3d) ok" 2 10
check "an ad plays from the cache" wait_for "$L" "bq.tv.ads: play ad_c_" 1 5

echo "2. a call is shown within 1 s (SC-001)"
curl -sf -H 'content-type: application/json' -d '{"branchId":"br_central","serviceId":"svc_cash"}' "$API/tickets" > /dev/null
n=$(count "$L" "bq.tv.state: call ")
api agent1 POST /counters/ctr_c1/call-next > /dev/null
check "call logged within 1 s" wait_for "$L" "bq.tv.state: call A[0-9]+ counter 1 \(recall=false\)" $((n+1)) 1.0
check "call announced" wait_for "$L" "announce end A" 1 5
check "screenshot (adsLeft)" wait_for "$L" "screenshot saved" 1 10

echo "3. burst of 10 calls in 2 s: all announced, in order, never overlapping (SC-002)"
calls0=$(count "$L" "bq.tv.state: call ")
ends0=$(count "$L" "announce end ")
curl -sf -H 'content-type: application/json' -d '{"count":10,"withinSec":2,"branchId":"br_central"}' "$API/_mock/burst" > /dev/null
check "10 calls received" wait_for "$L" "bq.tv.state: call " $((calls0+10)) 10
check "10 announcements ended" wait_for "$L" "announce end " $((ends0+10)) 30
check "announcements in call order, one at a time" python3 - "$L" "$calls0" <<'EOF'
import re, sys
lines = open(sys.argv[1], encoding="utf-8").read().splitlines()
skip = int(sys.argv[2])
calls, events = [], []
for l in lines:
    m = re.search(r"bq.tv.state: call (\S+) counter", l)
    if m: calls.append(m.group(1))
    m = re.search(r"announce (start|end) (\S+)", l)
    if m: events.append(m.groups())
calls = calls[skip:]
starts = [n for k, n in events if k == "start"][-len(calls):]
# strictly alternating start/end: never two starts without an end between
ok = all(events[i][0] != events[i+1][0] for i in range(len(events)-1))
sys.exit(0 if ok and starts == calls else 1)
EOF

echo "4. settings and per-display layout change live (US4)"
api admin PATCH /settings '{"scope":"branch","scopeId":"br_central","values":{"display.tickerText":{"fr":"Bienvenue","ar":"مرحبا","en":"Welcome"}}}' > /dev/null
check "new settings applied" wait_for "$L" "settings applied layout=adsLeft" 2 2
api manager PATCH /displays/dsp_hall '{"layoutOverrides":{"display.layout":"adsTop"}}' > /dev/null
check "override applied within 2 s (adsTop)" wait_for "$L" "settings applied layout=adsTop" 1 2
api manager PATCH /displays/dsp_hall '{"layoutOverrides":{}}' > /dev/null
check "override removed" wait_for "$L" "settings applied layout=adsLeft" 3 2

echo "5. remote commands (US5)"
check "identify accepted" test "$(api manager POST /displays/dsp_hall/command '{"command":"identify","args":{}}')" = 202
check "identify run" wait_for "$L" "bq.tv.cmd: identify" 1 2
snaps=$(count "$L" "online, layout")
api manager POST /displays/dsp_hall/command '{"command":"reload","args":{}}' > /dev/null
check "reload reconnects" wait_for "$L" "online, layout" $((snaps+1)) 5
api manager POST /displays/dsp_hall/command '{"command":"clearCache","args":{}}' > /dev/null
check "clearCache downloads again" wait_for "$L" "download (05050e94|c1ed3e3d) ok" 4 10

echo "6. day close clears the calls"
curl -sf -X POST "$API/_mock/close-day?branchId=br_central" > /dev/null
check "day closed" wait_for "$L" "bq.tv.state: day closed" 1 2

echo "7. server lost: last state kept, backoff, reconnect (US5, SC-003, SC-004)"
plays=$(count "$L" "bq.tv.ads: play ")
stop_mock
check "offline within 5 s" wait_for "$L" "offline \(" 1 5
check "retries after 1 s, 2 s, 4 s" wait_for "$L" "retry in 4000 ms" 1 10
check "ads keep playing" wait_for "$L" "bq.tv.ads: play " $((plays+1)) 15
check "backoff never above 30 s" test "$(grep -oE 'retry in [0-9]+' "$L" | awk '$3>30000' | wc -l)" -eq 0
snaps=$(count "$L" "online, layout")
start_mock   # a restarted server: new state
check "back online within 31 s" wait_for "$L" "online, layout" $((snaps+1)) 31

echo "8. restartApp exits with code 3 (the screen manager restarts it)"
for u in manager; do login $u; done
api manager POST /displays/dsp_hall/command '{"command":"restartApp","args":{}}' > /dev/null
code=124
for _ in $(seq 50); do kill -0 "$TV_PID" 2>/dev/null || { wait "$TV_PID"; code=$?; break; }; sleep 0.1; done
TV_PID=
check "exit code 3" test "$code" -eq 3

echo "9. restart without server: last state and cached ads"
stop_mock
loaded=$(count "$L" "loaded last state"); offline=$(count "$L" "offline \(")
run_tv main dev-display-hall BQ_SCREENSHOT="$OUT/offline.png" BQ_SCREENSHOT_DELAY_MS=3000 BQ_QUIT_AFTER_SCREENSHOT=1
check "last state loaded" wait_for "$L" "loaded last state" $((loaded+1)) 5
check "offline shown" wait_for "$L" "offline \(" $((offline+1)) 5
wait "$TV_PID"; TV_PID=
check "cached ad played while offline" test "$(tac "$L" | sed '/loaded last state/q' | grep -c 'bq.tv.ads: play ')" -ge 1

echo "10. calls-only display (dsp_floor1 seeded with a callsOnly override)"
start_mock
run_tv floor dev-display-floor1 BQ_SCREENSHOT="$OUT/callsOnly.png" BQ_SCREENSHOT_DELAY_MS=3000 BQ_QUIT_AFTER_SCREENSHOT=1
check "layout callsOnly" wait_for "$OUT/floor.log" "online, layout=callsOnly" 1 10
wait "$TV_PID"; TV_PID=
check "screenshots saved" test -s "$OUT/adsLeft.png" -a -s "$OUT/offline.png" -a -s "$OUT/callsOnly.png"

echo
echo "$pass passed, $fail failed. Logs and screenshots: $OUT"
[ "$fail" -eq 0 ]
