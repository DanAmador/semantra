#!/usr/bin/env bash
# Writes Mathlib's proof map to out/mathlib-proofmap.ndjson (and the cut-down
# -10k and -50k files beside it), then checks it. Run ./setup.sh once first.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.elan/bin:$PATH"

MATHLIB=.lake/packages/mathlib
WORK=out/work
mkdir -p "$WORK"
# pyyaml for Mathlib's docs/*.yaml; uv caches it after the first run.
PY=(uv run --quiet --no-project --with pyyaml==6.0.2 python -I)
COMMIT="$(cd "$MATHLIB" && git rev-parse HEAD)"

echo "== 1/5 Wikidata tags: Mathlib's own scripts/export_crossrefs.lean"
CROSSREFS_OUT="$WORK/crossrefs.json" CROSSREFS_COMMIT="$COMMIT" \
  lake env lean "$MATHLIB/scripts/export_crossrefs.lean"

echo "== 2/5 names the topic and Wikidata links point at"
"${PY[@]}" scripts/assemble.py targets "$MATHLIB" "$WORK/crossrefs.json" "$WORK/targets.txt"

echo "== 3/5 declarations and their uses (compiled exporter)"
lake build exportProofMap
time lake exe exportProofMap "$WORK/body.ndjson" "$WORK/targets.txt"

echo "== 4/5 assembling: meta, topics, body, links; 10k and 50k cuts"
"${PY[@]}" - "$WORK/meta.json" "$COMMIT" "$(lake env lean --short-version 2>/dev/null || lake env lean --version)" <<'PYEOF'
import json, sys, datetime
out, commit, lean = sys.argv[1:4]
json.dump({"t": "meta", "source": "mathlib4", "commit": commit, "lean": lean.strip(),
           "generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "docsRoot": "https://leanprover-community.github.io/mathlib4_docs/"}, open(out, "w"))
PYEOF
"${PY[@]}" scripts/assemble.py build "$MATHLIB" "$WORK/crossrefs.json" "$WORK/body.ndjson" "$WORK/meta.json" out

echo "== 5/5 checking"
"${PY[@]}" scripts/check.py "$MATHLIB" out/mathlib-proofmap.ndjson
"${PY[@]}" scripts/check.py "$MATHLIB" out/mathlib-proofmap-50k.ndjson --cut
"${PY[@]}" scripts/check.py "$MATHLIB" out/mathlib-proofmap-10k.ndjson --cut
ls -l out/*.ndjson
