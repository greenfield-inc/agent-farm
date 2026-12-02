#!/usr/bin/env bash
# capture.sh <gesture.json> <out.mp4> [lead-ms]
# Records the device screen while finger.py performs the gesture, then pulls the
# clip and normalises it to constant 60 fps h264 of the true wall-clock length.
#
# Recorder: the device's own `screenrecord`. It writes a frame only when the
# screen changes, so a clip ends at its last change; the tail is padded back to
# the real length here. It records at half size: at full size the encoder
# holds the emulator to ~30 fps; at half size it keeps a steady 60. (The emulator's host-side recorder is not usable on a
# headless emulator: it only receives a few frames a second, so motion
# collapses into jumps.)
#
# Writes <out.mp4>.size beside the clip with the device size (WxH), so timeline.py
# reads --region boxes in device pixels although the clip is half size.
#
# Env: ADB, SERIAL or ANDROID_SERIAL (default: the only attached device), FFMPEG, SIZE (WxH px, default from wm size),
#      ANIM_TMP (scratch folder adb can write)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
script="$1"; out="$2"; lead="${3:-900}"
SERIAL="${SERIAL:-${ANDROID_SERIAL:-$("$ADB" devices | tr -d '\r' | awk 'NR>1 && $2=="device" {print $1; exit}')}}"
# The size apps lay out for: an override (a simulated fold) wins over the panel.
SIZE="${SIZE:-$("$ADB" -s "$SERIAL" shell wm size | tr -d '\r' | awk -F': ' '/Override/ {o=$2} /Physical/ {p=$2} END {print (o ? o : p)}')}"
half="$(( ${SIZE%x*} / 4 * 2 ))x$(( ${SIZE#*x} / 4 * 2 ))"
dev_tmp=/data/local/tmp/anim-cap.mp4
# ANIM_TMP must be a folder adb can write to. With a Windows adb.exe under WSL, point it at a Windows
# folder (for example under /mnt/c) and the path is translated for adb with wslpath.
host_tmp="$(mktemp -u "${ANIM_TMP:-${TMPDIR:-/tmp}}/anim-cap-XXXX").mp4"
win_tmp="$host_tmp"
case "$ADB" in *.exe) win_tmp="$(wslpath -w "$host_tmp")" ;; esac
# Monotonic, not wall time: WSL resyncs its wall clock with Windows and can jump it seconds backwards mid-capture.
now() { python3 -c 'import time; print(time.monotonic())'; }

"$ADB" -s "$SERIAL" shell settings put system show_touches 1 >/dev/null
# Test setups often turn system animations off (scale 0); motion can't be recorded without them.
for k in animator_duration_scale transition_animation_scale window_animation_scale; do
  v="$("$ADB" -s "$SERIAL" shell settings get global $k | tr -d '\r')"
  if [ "$v" != "1" ] && [ "$v" != "1.0" ]; then
    "$ADB" -s "$SERIAL" shell settings put global $k 1 >/dev/null
    echo "capture: $k was ${v:-unset}; set to 1" >&2
  fi
done
"$ADB" -s "$SERIAL" shell "rm -f $dev_tmp" >/dev/null
# setsid + redirects so the adb shell session returns at once.
"$ADB" -s "$SERIAL" shell "setsid sh -c 'screenrecord --size $half --bit-rate 20000000 $dev_tmp >/dev/null 2>&1 & echo \$! > /data/local/tmp/anim-cap.pid' </dev/null >/dev/null 2>&1"
t0=$(now)
python3 -c "import time; time.sleep($lead/1000)"
tf=$(now)
python3 "$here/finger.py" "$script" --adb "$ADB" --serial "$SERIAL" --size "$SIZE"
[ -n "${TRACE:-}" ] && echo "capture: gesture ran $(python3 -c "print(round($(now)-$tf,2))") s, $(wc -c < "$script") bytes of script" >&2
python3 -c "import time; time.sleep(0.6)"
"$ADB" -s "$SERIAL" shell 'kill -2 $(cat /data/local/tmp/anim-cap.pid)' >/dev/null
t1=$(now)
python3 -c "import time; time.sleep(1.5)"
"$ADB" -s "$SERIAL" pull "$dev_tmp" "$win_tmp" >/dev/null
total=$(python3 -c "print(round($t1-$t0,3))")
[ -n "${TRACE:-}" ] && echo "capture: total=$total s" >&2
"$FFMPEG" -v error -y -i "$host_tmp" -vf "fps=60,tpad=stop_mode=clone:stop_duration=$total,trim=duration=$total" \
  -c:v libx264 -crf 14 -preset veryfast -pix_fmt yuv420p "$out"
rm -f "$host_tmp"
printf '%s
' "$SIZE" > "$out.size"
echo "$out"
