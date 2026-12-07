"""Turn a proof map NDJSON into one nodes-and-links JSON file the Scene's drop reads today.

    to_nodelink.py <in.ndjson> <out.json> [--overview] [--uses all|explicit|statement]

Without --overview: every topic, module and declaration is a node. Links: a topic inside its
parent, a module in its folder topic, a module importing another, a declaration defined in its
module, a topic naming a declaration, and a declaration using another.
--uses picks which uses become links: all (statement and proof, the default), explicit (named
in an explicit position only) or statement (the statement only, not the proof).

With --overview: topics and modules only, no declarations, so all of Mathlib fits under the
drop's 100,000 node limit. Each module carries how many declarations it holds.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

DOC_CHARS = 280


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("src", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--overview", action="store_true")
    ap.add_argument("--uses", choices=["all", "explicit", "statement"], default="all")
    args = ap.parse_args()

    nodes: list[dict] = []
    links: list[dict] = []
    decl_ids: dict[str, str] = {}  # declaration name -> node id
    decl_count: Counter[str] = Counter()
    modules: dict[str, dict] = {}
    wikidata: dict[str, str] = {}
    topic_links: list[tuple[str, str]] = []
    module_imports: list[tuple[str, str]] = []
    uses_lines: list[dict] = []
    meta: dict = {}

    def link(source: str, target: str, relation: str) -> None:
        links.append({"source": source, "target": target, "relation": relation})

    with args.src.open() as fh:
        for line in fh:
            rec = json.loads(line)
            t = rec["t"]
            if t == "meta":
                meta = rec
            elif t == "topic":
                node = {"id": f"t{rec['id']}", "label": rec["label"], "type": "Topic", "from": rec.get("source")}
                if rec.get("empty"):
                    node["missing"] = True
                nodes.append(node)
                if rec.get("parent") is not None:
                    link(node["id"], f"t{rec['parent']}", "inside")
            elif t == "module":
                node = {"id": f"m:{rec['name']}", "label": rec["name"], "type": "Module"}
                modules[rec["name"]] = node
                nodes.append(node)
                if rec.get("folder") is not None:
                    link(node["id"], f"t{rec['folder']}", "in folder")
                module_imports += [(rec["name"], imp) for imp in rec.get("imports", [])]
            elif t == "decl":
                decl_count[rec["module"]] += 1
                if args.overview:
                    continue
                node_id = f"d{rec['id']}"
                decl_ids[rec["name"]] = node_id
                node = {
                    "id": node_id,
                    "label": rec["name"],
                    "type": rec["kind"].capitalize(),
                    "module": rec["module"],
                    "url": rec.get("url"),
                }
                if rec.get("doc"):
                    doc = rec["doc"].strip()
                    node["doc"] = doc if len(doc) <= DOC_CHARS else doc[: DOC_CHARS - 1] + "…"
                nodes.append(node)
                if rec["module"] in modules:
                    link(node_id, f"m:{rec['module']}", "defined in")
            elif t == "uses":
                if not args.overview:
                    uses_lines.append(rec)
            elif t == "link":
                if rec["rel"] == "topic":
                    topic_links.append((f"t{rec['topic']}", rec["decl"]))
                elif rec["rel"] == "wikidata":
                    wikidata.setdefault(rec["decl"], rec["qid"])

    for name, imp in module_imports:
        if imp in modules:
            link(f"m:{name}", f"m:{imp}", "imports")

    if args.overview:
        for name, node in modules.items():
            node["declarations"] = decl_count[name]
    else:
        by_id = {n["id"]: n for n in nodes}
        for name, qid in wikidata.items():
            if name in decl_ids:
                by_id[decl_ids[name]]["wikidata"] = qid
        for topic, name in topic_links:
            if name in decl_ids:
                link(topic, decl_ids[name], "names")
        for rec in uses_lines:
            if args.uses == "explicit":
                targets = rec.get("ex", [])
            elif args.uses == "statement":
                targets = rec.get("stmt", [])
            else:
                targets = list(dict.fromkeys([*rec.get("stmt", []), *rec.get("proof", [])]))
            src = f"d{rec['id']}"
            for target in targets:
                if target != rec["id"]:
                    link(src, f"d{target}", "uses")

    # Every link's ends must be nodes; drop the few that point outside this file.
    known = {n["id"] for n in nodes}
    kept = [l for l in links if l["source"] in known and l["target"] in known]

    name = "Mathlib overview" if args.overview else f"Mathlib {meta.get('cut') or 'full'}"
    # Directed: every link reads one way (a topic inside its parent, a declaration using another), and
    # the drop finds the topic and folder tree only in a directed file.
    out = {"name": name, "directed": True, "nodes": nodes, "links": kept}
    args.out.write_text(json.dumps(out, ensure_ascii=False))
    kinds = Counter(n["type"] for n in nodes)
    rels = Counter(l["relation"] for l in kept)
    size_mb = args.out.stat().st_size / 1e6
    print(f"{args.out.name}: {len(nodes):,} nodes, {len(kept):,} links, {size_mb:.1f} MB")
    print("  nodes:", ", ".join(f"{k} {v:,}" for k, v in kinds.most_common()))
    print("  links:", ", ".join(f"{k} {v:,}" for k, v in rels.most_common()))


if __name__ == "__main__":
    main()
