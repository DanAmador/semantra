"""Assemble the proof map files from the Lean export and Mathlib's ontology files.

    assemble.py targets <mathlib-dir> <crossrefs.json> <targets.txt>
        Writes every declaration name the topic and Wikidata links point at, one per
        line, so the Lean export can write stubs for the few that are core Lean.

    assemble.py build <mathlib-dir> <crossrefs.json> <body.ndjson> <meta.json> <out-dir>
        Writes <out-dir>/mathlib-proofmap.ndjson in the research note's order:
        meta, topics (folders, overview, undergrad), the Lean body (module, decl,
        uses lines in import order), then links. Also writes the cut-down
        mathlib-proofmap-10k.ndjson and -50k.ndjson: the first modules in import
        order up to that many declarations, with only the links between them.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ontology  # noqa: E402

CUTS = {"10k": 10_000, "50k": 50_000}


def ontology_records(mathlib: Path, crossrefs: Path) -> tuple[list[dict], list[dict]]:
    topics, links = [], []
    for name in ("overview", "undergrad"):
        t, l = ontology.topic_tree(mathlib / "docs" / f"{name}.yaml", name)
        topics += t
        links += l
    links += ontology.thousand_links(mathlib / "docs" / "1000.yaml")
    links += ontology.crossref_links(crossrefs)
    return topics, links


def cmd_targets(mathlib: Path, crossrefs: Path, out: Path) -> None:
    _, links = ontology_records(mathlib, crossrefs)
    names = sorted({l["decl"] for l in links})
    out.write_text("".join(n + "\n" for n in names), encoding="utf-8")
    print(f"{len(names)} link targets -> {out}", file=sys.stderr)


def folder_topics(modules: list[str]) -> list[dict]:
    """One topic per folder of the module paths, parents before children."""
    seen: dict[str, None] = {}
    for mod in modules:
        parts = mod.split(".")[:-1]
        for i in range(1, len(parts) + 1):
            seen.setdefault(".".join(parts[:i]), None)
    out = []
    for folder in sorted(seen, key=lambda f: (f.count("."), f)):
        parent = folder.rsplit(".", 1)[0] if "." in folder else None
        out.append({"t": "topic", "id": f"folder:{folder}", "label": folder.rsplit(".", 1)[-1],
                    "parent": f"folder:{parent}" if parent else None, "source": "folders"})
    return out


def dumps(rec: dict) -> str:
    return json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n"


def cmd_build(mathlib: Path, crossrefs: Path, body: Path, meta_path: Path, out_dir: Path) -> None:
    # Pass 1: names, ids and modules from the Lean body, and where each cut ends.
    ids: dict[str, int] = {}
    modules: list[str] = []
    mathlib_decls = 0
    cut_at: dict[str, int] = {}     # cut name -> first id NOT in the cut
    cut_mods: dict[str, int] = {}   # cut name -> number of modules in the cut
    with body.open(encoding="utf-8") as f:
        for line in f:
            rec = json.loads(line)
            if rec["t"] == "module":
                for cut, size in CUTS.items():
                    if cut not in cut_at and mathlib_decls >= size:
                        cut_at[cut] = len(ids)
                        cut_mods[cut] = len(modules)
                modules.append(rec["name"])
            elif rec["t"] == "decl":
                ids[rec["name"]] = rec["id"]
                if rec["kind"] != "core":
                    mathlib_decls += 1
    for cut in CUTS:
        cut_at.setdefault(cut, len(ids))
        cut_mods.setdefault(cut, len(modules))

    topics, links = ontology_records(mathlib, crossrefs)
    resolved, unresolved, seen = [], [], set()
    for l in links:
        key = json.dumps(l, sort_keys=True)
        if key in seen:
            continue
        seen.add(key)
        (resolved if l["decl"] in ids else unresolved).append(l)

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    files = {"full": out_dir / "mathlib-proofmap.ndjson"}
    files.update({cut: out_dir / f"mathlib-proofmap-{cut}.ndjson" for cut in CUTS})
    limit = {"full": len(ids), **cut_at}
    folders = {"full": folder_topics(modules)}
    folders.update({cut: folder_topics(modules[: cut_mods[cut]]) for cut in CUTS})

    mod_pos = {m: i for i, m in enumerate(modules)}
    tmp = {k: p.with_suffix(".ndjson.tmp") for k, p in files.items()}
    handles = {k: p.open("w", encoding="utf-8") for k, p in tmp.items()}
    try:
        for k, h in handles.items():
            h.write(dumps({**meta, "cut": None if k == "full" else k}))
            for t in folders[k] + topics:
                h.write(dumps(t))
        # Pass 2: the body, verbatim for the full file, filtered for the cuts.
        with body.open(encoding="utf-8") as f:
            for line in f:
                handles["full"].write(line)
                rec = json.loads(line)
                if rec["t"] == "module":
                    pos = mod_pos[rec["name"]]
                for cut in CUTS:
                    lim = cut_at[cut]
                    if rec["t"] == "module":
                        if pos < cut_mods[cut]:
                            handles[cut].write(line)
                    elif rec["id"] < lim:
                        # Cuts end on a module boundary and use targets are always in the
                        # same or an earlier module, so a cut keeps every edge between its
                        # own declarations.
                        handles[cut].write(line)
        for k, h in handles.items():
            lim = limit[k]
            for l in resolved:
                if ids[l["decl"]] < lim:
                    h.write(dumps(l))
    finally:
        for h in handles.values():
            h.close()
    for k in files:
        tmp[k].replace(files[k])

    log = out_dir / "unresolved-links.json"
    log.write_text(json.dumps(unresolved, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(ids)} decls, {len(modules)} modules, {len(topics)} ontology topics, "
          f"{len(resolved)} links resolved, {len(unresolved)} unresolved (see {log.name})", file=sys.stderr)
    for cut in CUTS:
        print(f"cut {cut}: ids < {cut_at[cut]}, {cut_mods[cut]} modules", file=sys.stderr)


def main(argv: list[str]) -> None:
    if len(argv) == 4 and argv[0] == "targets":
        cmd_targets(Path(argv[1]), Path(argv[2]), Path(argv[3]))
    elif len(argv) == 6 and argv[0] == "build":
        cmd_build(*(Path(a) for a in argv[1:]))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
