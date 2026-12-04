#!/usr/bin/env bash
# Type-error ratchet. `claude plugin validate` prints TypeScript errors as warnings and exits 0, so they gate nothing.
# This keeps each `error TS` line as `<file>: <error>` (no line or column, so moving code changes nothing), sorted,
# and compares it with the committed list in scripts/type-baseline/<dir>.txt, entry by entry, not by count:
#   check <dir>  fails on any error not in the list, and on any listed error that is gone (regenerate the list then)
#   write <dir>  rewrites the list from what validate prints now
set -euo pipefail
cd "$(dirname "$0")/.."

mode=${1:-}; dir=${2:-}
[[ ($mode == check || $mode == write) && -n $dir ]] || { echo "usage: bash scripts/type-baseline.sh check|write <plugin dir>"; exit 2; }
list=scripts/type-baseline/$dir.txt

out=$(claude plugin validate "$dir") || { echo "$out"; echo "type-baseline: claude plugin validate $dir failed"; exit 1; }
echo "$out"
# validate names each file by absolute path on a `Validating hooks:` line; keep the path relative to the repo.
now=$(awk -v a="$PWD/" -v b="$(pwd -P)/" '
  /^Validating / { f = substr($0, index($0, ": ") + 2); if (index(f, a) == 1) f = substr(f, length(a) + 1); else if (index(f, b) == 1) f = substr(f, length(b) + 1) }
  / error TS[0-9]+:/ { sub(/^.*line [0-9]+, column [0-9]+: /, ""); print f ": " $0 }
' <<<"$out" | LC_ALL=C sort)

if [[ $mode == write ]]; then
  mkdir -p scripts/type-baseline
  printf '%s' "$now" > "$list"; [[ -z $now ]] || echo >> "$list"
  echo "type-baseline: wrote $list ($(grep -c . "$list" || true) errors)"
  exit 0
fi

[[ -f $list ]] || { echo "type-baseline: no $list; run: bash scripts/type-baseline.sh write $dir"; exit 1; }
# comm counts repeated lines, so one more copy of a known error is new too.
added=$(LC_ALL=C comm -13 "$list" <(printf '%s\n' "$now" | grep . || true))
gone=$(LC_ALL=C comm -23 "$list" <(printf '%s\n' "$now" | grep . || true))
if [[ -n $added ]]; then echo; echo "type-baseline: new type errors in $dir/ (fix them; the list only shrinks):"; echo "$added"; fi
if [[ -n $gone ]]; then echo; echo "type-baseline: fixed in $dir/, so the list must shrink:"; echo "$gone"; echo "run: bash scripts/type-baseline.sh write $dir"; fi
[[ -z $added && -z $gone ]] || exit 1
echo "type-baseline: $dir matches $list"
