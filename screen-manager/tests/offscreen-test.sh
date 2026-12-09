#!/bin/bash
# Runs bq-screen-manager without any real screen (Qt "offscreen" platform with
# fake outputs) and checks where the apps end up. No Cage or GPU needed.
#   tests/offscreen-test.sh path/to/bq-screen-manager
# Screenshots are kept in $OUT (default: a temp dir) for a visual check.
set -u
BIN=$(realpath "${1:?usage: $0 path/to/bq-screen-manager}")
HERE=$(cd "$(dirname "$0")" && pwd)
QML=${QML:-$(qmake6 -query QT_INSTALL_BINS 2>/dev/null || echo /usr/lib/qt6/bin)/qml}
OUT=${OUT:-$(mktemp -d)}
FAKE="$HERE/fake-app.qml"
pass=0; fail=0

check() { # name, log, grep pattern [, "absent"]
    if [ "${4:-}" = absent ]; then ! grep -qE "$3" "$2"; else grep -qE "$3" "$2"; fi \
        && { echo "  ok   $1"; pass=$((pass+1)); } || { echo "  FAIL $1"; fail=$((fail+1)); }
}

screens() { # "name WxH+X+Y" ...
    local first=1
    printf '{ "synthesizeToplevelState": false, "screens": ['
    for s in "$@"; do
        [[ $s =~ ^([^ ]+)\ ([0-9]+)x([0-9]+)\+([0-9]+)\+([0-9]+)$ ]] || { echo "bad screen $s" >&2; exit 2; }
        [ $first = 1 ] || printf ','
        first=0
        printf '{"name":"%s","width":%s,"height":%s,"x":%s,"y":%s,"logicalDpi":96,"logicalBaseDpi":96,"dpr":1}' \
            "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}" "${BASH_REMATCH[4]}" "${BASH_REMATCH[5]}"
    done
    printf '] }\n'
}

# run <name> <kiosk_output> <tv_output> <kiosk cmd> <tv cmd> <screen>...  → log in $OUT/<name>.log
run() {
    local name=$1 ko=$2 to=$3 kc=$4 tc=$5; shift 5
    local dir="$OUT/$name"; mkdir -p "$dir"; chmod 700 "$dir"
    screens "$@" > "$dir/screens.json"
    printf '[screens]\nsocket=bq-test\nkiosk_output=%s\ntv_output=%s\nshow_labels=true\n[kiosk]\ncommand=%s\n[tv]\ncommand=%s\n' \
        "$ko" "$to" "$kc" "$tc" > "$dir/test.conf"
    XDG_RUNTIME_DIR="$dir" QT_FORCE_STDERR_LOGGING=1 QT_QUICK_BACKEND=software \
    QT_QPA_PLATFORM="offscreen:configfile=$dir/screens.json" \
    BQ_SCREENSHOT="$OUT/$name.png" BQ_SCREENSHOT_DELAY_MS=${DELAY:-3500} BQ_QUIT_AFTER_SCREENSHOT=1 \
        timeout -s KILL 20 "$BIN" --config "$dir/test.conf" > "$OUT/$name.log" 2>&1 &
    RUN_PID=$!
}

K="$QML $FAKE -- kiosk"
T="$QML $FAKE -- tv"
L="eDP-1 1280x800+0+0"
H="HDMI-A-1 1920x1080+1280+0"

echo "1. auto layout (HDMI listed first)"
run auto auto auto "$K" "$T" "$H" "$L"; wait $RUN_PID
check "config section read (socket)" "$OUT/auto.log" "compositor socket: bq-test"
check "kiosk -> eDP-1, tv -> HDMI-A-1" "$OUT/auto.log" "kiosk -> eDP-1 \| tv -> HDMI-A-1"
check "kiosk window on the 1280x800 screen" "$OUT/auto.log" "kiosk window shown at 1280x800\+0\+0"
check "tv window on the 1920x1080 screen" "$OUT/auto.log" "tv window shown at 1920x1080\+1280\+0"

echo "2. explicit tvOutput=eDP-1 swaps the screens"
run swap auto eDP-1 "$K" "$T" "$L" "$H"; wait $RUN_PID
check "kiosk -> HDMI-A-1, tv -> eDP-1" "$OUT/swap.log" "kiosk -> HDMI-A-1 \| tv -> eDP-1"
check "tv window on the 1280x800 screen" "$OUT/swap.log" "tv window shown at 1280x800\+0\+0"

echo "3. tv app crashes, is restarted and shown again"
DELAY=6000 run crash auto auto "$K" "$T 1500" "$L" "$H"; wait $RUN_PID
check "exit detected" "$OUT/crash.log" "tv exited with code 3"
check "restart scheduled" "$OUT/crash.log" "tv restarting in 1000 ms"
[ "$(grep -c 'tv window shown' "$OUT/crash.log")" -ge 2 ] && { echo "  ok   tv window shown twice"; pass=$((pass+1)); } || { echo "  FAIL tv window shown twice"; fail=$((fail+1)); }

echo "4. only one screen connected"
run single auto auto "$K" "$T" "$L"; wait $RUN_PID
check "kiosk gets it, no tv screen" "$OUT/single.log" "kiosk -> eDP-1 \| tv -> \(none\)"
check "kiosk window shown" "$OUT/single.log" "kiosk window shown at 1280x800"

echo "5. window from an unknown program is not shown"
run intruder auto auto "$K" "$T" "$L" "$H"
sleep 1.5
XDG_RUNTIME_DIR="$OUT/intruder" WAYLAND_DISPLAY=bq-test QT_QPA_PLATFORM=wayland QT_QUICK_BACKEND=software \
    timeout -s KILL 4 $QML "$FAKE" -- intruder >/dev/null 2>&1 &
wait $RUN_PID
check "intruder rejected" "$OUT/intruder.log" "window from unknown client"
check "kiosk and tv still shown" "$OUT/intruder.log" "tv window shown"

echo "6. no command configured → placeholder, nothing started"
run empty auto auto "" "$T" "$L" "$H"; wait $RUN_PID
check "kiosk not started" "$OUT/empty.log" "kiosk : no command configured"
check "no kiosk window" "$OUT/empty.log" "kiosk window shown" absent

echo
echo "$pass passed, $fail failed. Screenshots and logs: $OUT"
[ "$fail" -eq 0 ]
