"""Check a proof map file: its counts, the research note's ordering rules, and the
ticket's thresholds (skipped for the cut-down files with --cut).

    check.py <mathlib-dir> <file.ndjson> [--cut]

Prints one line per count and exits 1 if a rule or threshold fails.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

import yaml

THRESHOLDS = {"decl lines": 330_000, "use edges": 1_000_000,
              "overview leaves resolved": 500, "decls with a Wikidata id": 200}


def overview_named_leaves(path: Path) -> int:
    def walk(node: dict) -> int:
        n = 0
        for v in node.values():
            if isinstance(v, dict):
                n += walk(v)
            elif isinstance(v, str) and v.strip() and "/" not in v:
                n += 1
        return n
    return walk(yaml.safe_load(path.read_text(encoding="utf-8")))


def main(argv: list[str]) -> int:
    mathlib, path = Path(argv[0]), Path(argv[1])
    cut = "--cut" in argv[2:]
    kinds: Counter[str] = Counter()
    decl_kinds: Counter[str] = Counter()
    ids: dict[str, int] = {}
    topics: set[str] = set()
    errors: list[str] = []
    edges = proof_edges = stmt_edges = ex_edges = 0
    sqrt2_proof: list[int] | None = None
    overview_leaves: set[tuple[str, str]] = set()
    wikidata_decls: set[str] = set()
    last_id = -1
    phase = 0  # 0 meta, 1 topics, 2 body, 3 links: each kind only in its own section

    def err(msg: str) -> None:
        if len(errors) < 20:
            errors.append(msg)

    with path.open(encoding="utf-8") as f:
        for lineno, line in enumerate(f, 1):
            rec = json.loads(line)
            t = rec["t"]
            kinds[t] += 1
            order = {"meta": 0, "topic": 1, "module": 2, "decl": 2, "uses": 2, "link": 3}[t]
            if order < phase:
                err(f"line {lineno}: {t} after a later section")
            phase = order
            if t == "topic":
                if rec["parent"] is not None and rec["parent"] not in topics:
                    err(f"line {lineno}: topic {rec['id']} before its parent")
                topics.add(rec["id"])
            elif t == "decl":
                if rec["id"] != last_id + 1:
                    err(f"line {lineno}: id {rec['id']} after {last_id}")
                last_id = rec["id"]
                ids[rec["name"]] = rec["id"]
                decl_kinds[rec["kind"]] += 1
            elif t == "uses":
                src = rec["id"]
                if src > last_id:
                    err(f"line {lineno}: uses for id {src} before its decl")
                stmt, proof, ex = set(rec["stmt"]), set(rec["proof"]), set(rec["ex"])
                # Streaming rule: every target's decl line came earlier (same or
                # earlier module; within a module a decl may use one listed after it).
                if any(i > last_id for i in stmt | proof):
                    err(f"line {lineno}: id {src} uses an id not yet written")
                if src in stmt | proof:
                    err(f"line {lineno}: id {src} uses itself")
                if not ex <= stmt | proof:
                    err(f"line {lineno}: explicit uses not among the uses")
                edges += len(stmt | proof)
                stmt_edges += len(stmt)
                proof_edges += len(proof)
                ex_edges += len(ex)
                if src == ids.get("irrational_sqrt_two"):
                    sqrt2_proof = rec["proof"]
            elif t == "link":
                if rec["decl"] not in ids:
                    err(f"line {lineno}: link to unknown decl {rec['decl']}")
                if rec["rel"] == "topic":
                    if rec["topic"] not in topics:
                        err(f"line {lineno}: link to unknown topic {rec['topic']}")
                    if rec["topic"].startswith("overview:"):
                        overview_leaves.add((rec["topic"], rec["label"]))
                elif rec["rel"] == "wikidata":
                    wikidata_decls.add(rec["decl"])

    counts = {
        "decl lines": kinds["decl"],
        "uses lines": kinds["uses"],
        "use edges": edges,
        "  statement edges": stmt_edges,
        "  proof edges": proof_edges,
        "  explicit edges": ex_edges,
        "module lines": kinds["module"],
        "topic lines": kinds["topic"],
        "link lines": kinds["link"],
        "overview leaves resolved": len(overview_leaves),
        "decls with a Wikidata id": len(wikidata_decls),
    }
    print(f"== {path}")
    for k, v in counts.items():
        print(f"{k:28} {v:>10,}")
    print("decl kinds: " + ", ".join(f"{k} {v:,}" for k, v in decl_kinds.most_common()))
    if not cut:
        print(f"overview named leaves in yaml {overview_named_leaves(mathlib / 'docs' / 'overview.yaml'):>10,}")
        print(f"irrational_sqrt_two proof uses: "
              + ("missing" if sqrt2_proof is None else f"{len(sqrt2_proof)} -> "
                 + ", ".join(n for n, i in ids.items() if i in set(sqrt2_proof))))
        for k, need in THRESHOLDS.items():
            if counts[k] < need:
                err(f"{k}: {counts[k]:,} < {need:,}")
        if not sqrt2_proof:
            err("irrational_sqrt_two has no proof uses")
    for e in errors:
        print("FAIL " + e)
    print("ok" if not errors else f"{len(errors)} failures")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
