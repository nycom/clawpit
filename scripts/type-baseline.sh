#!/usr/bin/env bash
# Type-error ratchet. `claude plugin validate` prints TypeScript errors as warnings and exits 0, so they gate nothing.
# This keeps each `error TS` line as `<file>: <error>` (no line or column, so moving code changes nothing), sorted,
# and compares it with the committed list in scripts/type-baseline/<dir>.txt, entry by entry, not by count:
#   check <dir>  fails on any error not in the list, and on any listed error that is gone (regenerate the list then)
#   write <dir>  rewrites the list from what validate prints now
# The messages quote the engine's own types, which change between releases, so a list holds for the Claude Code it was
# written with (its first line, the pin in ci.yml). Under another version, or with no header, check shows the differences
# and passes, unless TYPE_BASELINE_STRICT=1 (CI sets it), which fails then.
# Limit: one fix and one new error with the same message in the same file cancel out.
set -euo pipefail
cd "$(dirname "$0")/.."

mode=${1:-}; dir=${2:-}; dir=${dir%/}
[[ ($mode == check || $mode == write) && -n $dir ]] || { echo "usage: bash scripts/type-baseline.sh check|write <plugin dir>"; exit 2; }
list=scripts/type-baseline/$dir.txt
cli=$(claude --version | awk '{ print $1 }')

out=$(claude plugin validate "$dir") || { echo "$out"; echo "type-baseline: claude plugin validate $dir failed"; exit 1; }
echo "$out"
grep -q '^Validating ' <<<"$out" || { echo "type-baseline: validate printed no 'Validating' line; its output changed, so nothing was checked"; exit 1; }
# validate names each file by absolute path on a `Validating hooks:` line; keep the path relative to the repo.
now=$(awk -v a="$PWD/" -v b="$(pwd -P)/" '
  /^Validating / { f = substr($0, index($0, ": ") + 2); if (index(f, a) == 1) f = substr(f, length(a) + 1); else if (index(f, b) == 1) f = substr(f, length(b) + 1) }
  / error TS[0-9]+:/ { sub(/^.*line [0-9]+, column [0-9]+: /, ""); print f ": " $0 }
' <<<"$out" | LC_ALL=C sort)

if [[ $mode == write ]]; then
  mkdir -p scripts/type-baseline
  { echo "# claude $cli"; [[ -z $now ]] || echo "$now"; } > "$list"
  echo "type-baseline: wrote $list ($(grep -vc '^#' "$list" || true) errors, Claude Code $cli)"
  exit 0
fi

[[ -f $list ]] || { echo "type-baseline: no $list; run: bash scripts/type-baseline.sh write $dir"; exit 1; }
want=$(sed -n '1s/^# claude //p' "$list")
# comm counts repeated lines, so one more copy of a known error is new too.
added=$(LC_ALL=C comm -13 <(grep -v '^#' "$list" || true) <(printf '%s\n' "$now" | grep . || true))
gone=$(LC_ALL=C comm -23 <(grep -v '^#' "$list" || true) <(printf '%s\n' "$now" | grep . || true))
if [[ $cli != "$want" ]]; then
  strict=; [[ ${TYPE_BASELINE_STRICT:-} != 1 ]] || strict=1
  echo; echo "type-baseline: $list is for Claude Code ${want:-unknown}, this is $cli; the differences below gate nothing${strict:+, but TYPE_BASELINE_STRICT is set, so this fails}"
  [[ -z $added ]] || { echo "only under $cli:"; echo "$added"; }
  [[ -z $gone ]] || { echo "only under ${want:-unknown}:"; echo "$gone"; }
  [[ -z $strict ]] || exit 1
  exit 0
fi
if [[ -n $added ]]; then echo; echo "type-baseline: new type errors in $dir/ (fix them; the list only shrinks):"; echo "$added"; fi
if [[ -n $gone ]]; then echo; echo "type-baseline: fixed in $dir/, so the list must shrink:"; echo "$gone"; echo "run: bash scripts/type-baseline.sh write $dir"; fi
[[ -z $added && -z $gone ]] || exit 1
echo "type-baseline: $dir matches $list"
