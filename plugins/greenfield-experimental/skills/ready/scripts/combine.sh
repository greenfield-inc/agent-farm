#!/usr/bin/env bash
# Merge PRs onto the latest base in a throwaway clone, then run a command.
set -euo pipefail
base=main; run=""; prs=()
while (($#)); do case $1 in
  --base) base=$2; shift 2;; --run) run=$2; shift 2;;
  *[!0-9]*|"") echo "not a PR number: $1" >&2; exit 2;; *) prs+=("$1"); shift;;
esac; done
[[ -n $run && ${#prs[@]} -gt 0 ]] || { echo 'usage: combine.sh [--base main] --run "<command>" PR [PR...]' >&2; exit 2; }
url=$(git remote get-url origin); src=$(git rev-parse --path-format=absolute --git-common-dir)
tmp=$(mktemp -d "${PANE_SCRATCH_DIR:-${TMPDIR:-/tmp}}/combine.XXXXXX"); trap 'rm -rf "$tmp"' EXIT
git clone -q --shared --no-checkout "$src" "$tmp/r"; cd "$tmp/r"
git remote set-url origin "$url"; git config user.name combine; git config user.email combine@localhost
git fetch -q origin "refs/heads/$base"; git checkout -q --detach FETCH_HEAD
echo "base $base $(git rev-parse --short HEAD)"
for pr in "${prs[@]}"; do
  git fetch -q origin "refs/pull/$pr/head"; head=$(git rev-parse --short FETCH_HEAD)
  if ! git merge -q --no-edit FETCH_HEAD >/dev/null 2>&1; then
    echo "CONFLICT: PR $pr ($head) in:"; git diff --name-only --diff-filter=U; exit 1
  fi
  echo "merged PR $pr $head"
done
if bash -c "$run"; then echo "PASS: PRs ${prs[*]} work together"; else echo "FAIL: merged cleanly, but the command failed"; exit 1; fi
