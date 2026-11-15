#!/usr/bin/env bash
set -euo pipefail

input="$(cat)"
[[ "$(jq -r '.stop_hook_active // false' <<<"$input")" == "true" ]] && exit 0

root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
tsc="$root/node_modules/.bin/tsc"
[[ -x "$tsc" && -f "$root/tsconfig.json" ]] || exit 0
[[ -n "$(find "$root/src" -name '*.ts' -print -quit 2>/dev/null)" ]] || exit 0

if ! output="$(cd "$root" && "$tsc" --noEmit 2>&1)"; then
  echo "$output" | head -50 >&2
  exit 2
fi
