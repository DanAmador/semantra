#!/usr/bin/env bash
# Builds a tag the way a stranger would, in a temp folder, and says whether main.js is the released one.
#
#   scripts/rebuildCheck.sh [tag] [released main.js, or its sha256]
#
# Exit 0: same. Exit 1: different. Exit 2: nothing was compared (no released file, or the build failed).
# To try another way of building, set any of:
#   INSTALL  (default: pnpm install --frozen-lockfile --prefer-offline)
#   BUILD    (default: pnpm run build)
#   NODE_BIN folder of the node to build with
#   DROP     files to delete before installing, e.g. "pnpm-lock.yaml .git"
#   REPO     where to clone from (default: this checkout)
#   KEEP=1   leave the temp folder behind
set -euo pipefail

tag=${1:-0.1.0}
released=${2:-}
REPO=${REPO:-$(git -C "$(dirname "$0")" rev-parse --show-toplevel)}
INSTALL=${INSTALL:-pnpm install --frozen-lockfile --prefer-offline}
BUILD=${BUILD:-pnpm run build}
DROP=${DROP:-}

work=$(mktemp -d "${TMPDIR:-/tmp}/rebuild.XXXXXX")
trap '[ -n "${KEEP:-}" ] && echo "kept: $work" || rm -rf "$work"' EXIT
fail() {
  echo "rebuildCheck: $1" >&2
  exit 2
}
hash_of() { shasum -a 256 "$1" | cut -d' ' -f1; }

# The released file: given, or the known hash of 0.1.0, or downloaded from the release of the tag.
if [ -z "$released" ] && [ "$tag" = 0.1.0 ]; then
  released=98aa869e4c9e279b7933b8a712d2b31ead8f04438234ed9a06479bef8a2fe0da
fi
if [ -z "$released" ]; then
  released="$work/released.js"
  curl -sSfL -o "$released" "https://github.com/DanAmador/semantra/releases/download/$tag/main.js" ||
    fail "could not download the released main.js of $tag; give its path or sha256"
fi
if [ -f "$released" ]; then
  want=$(hash_of "$released")
elif [[ $released =~ ^[0-9a-f]{64}$ ]]; then
  want=$released
else
  fail "$released is neither a file nor a sha256"
fi

git clone --quiet --depth 1 --branch "$tag" "file://$REPO" "$work/src" 2>/dev/null || fail "cannot clone tag $tag from $REPO"
cd "$work/src"
for name in $DROP; do rm -rf -- "./$name"; done
if [ -n "${NODE_BIN:-}" ]; then PATH="$NODE_BIN:$PATH"; fi
# CI=true: pnpm never stops to ask a question.
export CI=true

echo "tag $tag, node $(node -v), install: $INSTALL, build: $BUILD${DROP:+, without: $DROP}"
{ sh -c "$INSTALL" && sh -c "$BUILD"; } >"$work/build.log" 2>&1 || {
  tail -n 25 "$work/build.log" >&2
  fail "the build failed"
}
built=packages/obsidian-plugin/dist/public/main.js
[ -f "$built" ] || fail "the build made no $built"

got=$(hash_of "$built")
if [ "$got" = "$want" ]; then
  echo "same: $got ($(wc -c <"$built" | tr -d ' ') bytes)"
else
  echo "different: built $got ($(wc -c <"$built" | tr -d ' ') bytes), released $want"
  exit 1
fi
