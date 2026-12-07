#!/usr/bin/env bash
# Installs Lean (through elan) and a prebuilt Mathlib for this project.
# Safe to run again: every step is skipped or a no-op when already done.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v elan >/dev/null 2>&1 && [ ! -x "$HOME/.elan/bin/elan" ]; then
  echo "== installing elan (Lean's version manager)"
  # -y: no prompt. No default toolchain: this project's lean-toolchain picks it.
  curl -sSf https://elan.lean-lang.org/elan-init.sh | sh -s -- -y --default-toolchain none
fi
export PATH="$HOME/.elan/bin:$PATH"

echo "== toolchain $(cat lean-toolchain)"
# Installs the pinned toolchain if missing (elan does nothing when present).
elan toolchain install "$(cat lean-toolchain)" >/dev/null 2>&1 || true

if [ ! -f lake-manifest.json ]; then
  echo "== resolving Mathlib (first run only, writes lake-manifest.json)"
  lake update
fi

echo "== fetching Mathlib and its prebuilt files (skips what is already here)"
# Clones the packages at the manifest's revisions, then downloads .olean files
# instead of compiling Mathlib (which would take hours).
lake exe cache get

# The pinned Mathlib must want the same Lean as this project.
want="$(cat .lake/packages/mathlib/lean-toolchain)"
if [ "$want" != "$(cat lean-toolchain)" ]; then
  echo "lean-toolchain says $(cat lean-toolchain) but Mathlib wants $want" >&2
  exit 1
fi

lake env lean --version
