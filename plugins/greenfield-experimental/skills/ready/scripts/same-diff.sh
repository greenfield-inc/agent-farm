#!/usr/bin/env bash
# Is a PR's own diff unchanged between two heads? Prints same (0) or different (1).
set -euo pipefail
[[ $# -ge 2 ]] || { echo "usage: same-diff.sh OLD_HEAD NEW_HEAD [BASE]" >&2; exit 2; }
base=${3:-main}; git fetch -q origin "refs/heads/$base"; tip=$(git rev-parse FETCH_HEAD)
id() { local b; b=$(git merge-base "$tip" "$1"); git diff "$b" "$1" | git patch-id --verbatim | cut -d' ' -f1; }
old=$(id "$1"); new=$(id "$2")
if [[ $old == "$new" ]]; then echo same; else echo different; exit 1; fi
