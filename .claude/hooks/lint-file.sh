#!/usr/bin/env bash
set -euo pipefail

file="$(jq -r '.tool_input.file_path // empty')"
[[ -z "$file" ]] && exit 0
[[ "$file" =~ \.(ts|mts|cts)$ ]] || exit 0
[[ -f "$file" ]] || exit 0

root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
eslint="$root/node_modules/.bin/eslint"
[[ -x "$eslint" ]] || exit 0

if ! output="$("$eslint" --fix "$file" 2>&1)"; then
  echo "$output" >&2
  exit 2
fi
