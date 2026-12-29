"""Write a small map of math from a proof map: Mathlib's areas, how much each leans on the others,
and the famous theorems inside them. One nodes-and-links JSON, under 1 MB, that the Scene's drop reads.

    map_of_math.py <in.ndjson> <out.json> [--max-mb 1.0]

Prints the area count, area link count, famous item count, file size and the count of each link
kind, then checks the file and exits 1 if it is over the size limit, an area has no parent chain
up to a top-level area, a link has an unknown kind or a node links to itself.

Nodes:
  Area     one per overview topic (`source: "overview"`): `theorems` (theorem declarations counted
           to it), `declarations` (all declarations counted to it).
  Theorem  one per Wikidata id (a famous theorem), grouping every Lean statement that carries it
           (a declaration's first id counts), when any of them is a Lean `theorem`. Fields:
           `wikidata` (the id, once; the same property name as in all of Mathlib), `docsUrl` (the
           first statement's docs page), `statements` (the Lean names), `statementKinds` (their Lean
           kinds) and `statementDocs` (their docs pages): three lists in one order, plain lists
           because the import keeps those and drops lists of objects, and `dependents`: how many
           declarations of all of Mathlib rest on it, directly or through others (its own
           statements left out), which is what Ask ranks "most important" by. It sits under the area most of its statements count toward
           (ties: the area named first).
  Concept  the same when none of its statements is a theorem (a definition, class, structure,
           instance or abbreviation: group, interior).
A famous node's name is Mathlib's own title for its Wikidata id (`docs/1000.yaml`), else the
English name saved for the id in `wikidata-names.json` (written once by `wikidata_names.py`; this
script never calls Wikidata), else its Lean name; never the bare id.
Links (directed, `relation`), direct uses only except `rests on`:
  part of      an area in its parent area; a famous item in its area. The one link that nests.
  builds on    area A -> area B, `weight` = how many declarations of A have a statement that
               mentions a declaration of B.
  proves with  area A -> area B, `weight` = uses from a declaration of A to one of B that appear
               only in its proof (proof uses minus statement uses).
  is about     famous Theorem -> famous Concept, when a statement of the theorem mentions one of
               the concept's statements ("Banach fixed-point theorem" is about "complete space").
  uses         famous item -> another famous item one of its statements uses directly, in
               statement or proof, when `is about` does not already say it.
  rests on     famous Theorem -> the nearest famous Theorems its proof reaches through others, in
               2 to 8 uses, never through one of the 100 most used declarations (nearly every proof
               meets there, which says nothing). `steps` = how many uses, `through` = the Lean
               names in between, in order: the shortest such chain. Ask connects theorems by it.

Which area a declaration counts toward:
  1. Through its topic links: every overview topic it is linked to (a declaration can count toward
     several areas).
  2. Else through its module's folder: the folder's area is the overview area that most
     topic-linked declarations in that folder (folder tree below it included) belong to; a folder
     with no such declaration takes its nearest ancestor folder's area (never Mathlib's root).
  3. Else it belongs to no area and is left out of every count (reported on the last line).
Area links count only between different areas, for every area a of the user and every area b of
what it uses (a declaration can count toward several areas): a declaration adds 1 to builds on
a -> b once however many of b's declarations its statement mentions; each proof-only use adds 1
to proves with a -> b.
"""

from __future__ import annotations

import argparse
import re
import json
import sys
from collections import Counter, defaultdict, deque
from pathlib import Path

DEFAULT_NAMES = Path(__file__).resolve().parent.parent / "wikidata-names.json"
QID = re.compile(r"^Q[0-9]+$")

PART_OF = "part of"
BUILDS_ON = "builds on"
PROVES_WITH = "proves with"
IS_ABOUT = "is about"
USES = "uses"
RESTS_ON = "rests on"
RELATIONS = (PART_OF, BUILDS_ON, PROVES_WITH, IS_ABOUT, USES, RESTS_ON)
# The app's own rule for a path through all of Mathlib skips the same 100 (`LEAN_PATH_DEFAULTS`).
SKIP_MOST_USED = 100
MAX_STEPS = 8


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("src", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--max-mb", type=float, default=1.0)
    ap.add_argument("--names", type=Path, default=DEFAULT_NAMES,
                    help="Wikidata id -> English name, written by wikidata_names.py")
    args = ap.parse_args()

    topics: dict[str, dict] = {}
    module_folder: dict[str, str] = {}
    decls: list[dict] = []  # index = id (file order)
    name_id: dict[str, int] = {}
    topic_links: list[tuple[str, str]] = []
    wikidata: dict[str, str] = {}  # decl name -> qid (first)
    qid_title: dict[str, str] = {}  # qid -> Mathlib's own title (1000.yaml), first seen
    saved_names: dict[str, str] = (json.loads(args.names.read_text(encoding="utf-8"))
                                   if args.names.exists() else {})
    meta: dict = {}

    # Pass 1: everything but the uses (the topic links come after the body in the file).
    with args.src.open(encoding="utf-8") as fh:
        for line in fh:
            if '"t":"uses"' in line:
                continue
            rec = json.loads(line)
            t = rec["t"]
            if t == "meta":
                meta = rec
            elif t == "topic":
                topics[rec["id"]] = rec
            elif t == "module":
                if rec.get("folder"):
                    module_folder[rec["name"]] = rec["folder"]
            elif t == "decl":
                while len(decls) <= rec["id"]:
                    decls.append({})
                decls[rec["id"]] = {"name": rec["name"], "kind": rec["kind"], "module": rec["module"],
                                    "url": rec.get("url")}
                name_id[rec["name"]] = rec["id"]
            elif t == "link":
                if rec["rel"] == "topic":
                    topic_links.append((rec["topic"], rec["decl"]))
                elif rec["rel"] == "wikidata":
                    wikidata.setdefault(rec["decl"], rec["qid"])
                    if rec.get("title"):
                        qid_title.setdefault(rec["qid"], rec["title"])

    areas = {tid: t for tid, t in topics.items() if t.get("source") == "overview"}

    # Rule 1: topic links to an overview area.
    decl_areas: dict[int, list[str]] = defaultdict(list)
    for topic, name in topic_links:
        did = name_id.get(name)
        if topic in areas and did is not None and topic not in decl_areas[did]:
            decl_areas[did].append(topic)

    # Rule 2: a folder's area is the overview area most topic-linked declarations under it belong to.
    def folder_chain(folder: str | None):
        while folder is not None and folder in topics:
            yield folder
            folder = topics[folder].get("parent")

    votes: dict[str, Counter] = defaultdict(Counter)
    for did, alist in decl_areas.items():
        folder = module_folder.get(decls[did]["module"])
        for f in folder_chain(folder):
            for a in alist:
                votes[f][a] += 1
    roots = {f for f, t in topics.items() if t.get("source") == "folders" and t.get("parent") is None}
    folder_area: dict[str, str | None] = {}

    def area_of_folder(folder: str | None) -> str | None:
        for f in folder_chain(folder):
            if f in roots:
                return None
            if f in folder_area:
                return folder_area[f]
            if votes[f]:
                best = max(votes[f].items(), key=lambda kv: (kv[1], kv[0]))[0]
                folder_area[f] = best
                return best
        return None

    for did, decl in enumerate(decls):
        if did not in decl_areas:
            a = area_of_folder(module_folder.get(decl["module"]))
            if a is not None:
                decl_areas[did] = [a]

    theorems = Counter()
    declarations = Counter()
    for did, alist in decl_areas.items():
        for a in alist:
            declarations[a] += 1
            if decls[did]["kind"] == "theorem":
                theorems[a] += 1

    # Famous things: one per Wikidata id, the Lean statements that share it, in file order.
    homeless = 0
    named_by = Counter()

    def famous_name(qid: str, decl_name: str) -> str:
        for how, name in (("Mathlib title", qid_title.get(qid)), ("Wikidata name", saved_names.get(qid)),
                          ("Lean name", decl_name)):
            if name and not QID.match(name):
                named_by[how] += 1
                return name
        raise SystemExit(f"no name for {decl_name} ({qid})")

    groups: dict[str, list[int]] = defaultdict(list)
    for name, qid in wikidata.items():
        did = name_id.get(name)
        if did is None:
            continue
        if not decl_areas.get(did):
            homeless += 1
            continue
        groups[qid].append(did)
    famous_of: dict[int, str] = {}  # declaration id -> its famous node id
    famous_kind: dict[str, str] = {}  # famous node id -> Theorem | Concept
    for qid, dids in groups.items():
        dids.sort()
        node_id = f"wikidata:{qid}"
        for did in dids:
            famous_of[did] = node_id
        famous_kind[node_id] = "Theorem" if any(decls[d]["kind"] == "theorem" for d in dids) else "Concept"

    # Pass 2: the uses. Area to area: builds on (statements), proves with (proof-only uses).
    # Famous to famous: what a famous item's statements mention or their proofs use, directly.
    builds_on: Counter[tuple[str, str]] = Counter()
    proves_with: Counter[tuple[str, str]] = Counter()
    famous_stmt: set[tuple[str, str]] = set()
    famous_any: set[tuple[str, str]] = set()
    used_by: dict[int, list[int]] = defaultdict(list)
    uses_of: dict[int, list[int]] = {}
    with args.src.open(encoding="utf-8") as fh:
        for line in fh:
            if '"t":"uses"' not in line:
                continue
            rec = json.loads(line)
            did = rec["id"]
            stmt = set(rec.get("stmt", []))
            proof_only = set(rec.get("proof", [])) - stmt
            uses_of[did] = sorted(stmt | proof_only)
            for target in uses_of[did]:
                used_by[target].append(did)
            mine = famous_of.get(did)
            if mine is not None:
                for target in stmt | proof_only:
                    theirs = famous_of.get(target)
                    if theirs is not None and theirs != mine:
                        famous_any.add((mine, theirs))
                        if target in stmt:
                            famous_stmt.add((mine, theirs))
            src_areas = decl_areas.get(did)
            if not src_areas:
                continue
            mentioned: set[str] = set()
            for target in stmt:
                mentioned.update(decl_areas.get(target, ()))
            for a in src_areas:
                for b in mentioned:
                    if a != b:
                        builds_on[(a, b)] += 1
            for target in proof_only:
                for b in decl_areas.get(target, ()):
                    for a in src_areas:
                        if a != b:
                            proves_with[(a, b)] += 1

    # How much rests on each famous item: walk the uses backwards from its statements.
    dependents: dict[str, int] = {}
    for qid, dids in groups.items():
        seen = set(dids)
        stack = list(dids)
        while stack:
            for user in used_by.get(stack.pop(), ()):
                if user not in seen:
                    seen.add(user)
                    stack.append(user)
        dependents[qid] = len(seen) - len(dids)

    # The nearest famous theorems each famous theorem's proof reaches, breadth first (shortest chain).
    by_use = sorted(used_by, key=lambda did: (-len(used_by[did]), did))
    most_used = set(by_use[:SKIP_MOST_USED])
    rests_on: dict[tuple[str, str], list[int]] = {}
    for qid, dids in groups.items():
        mine = f"wikidata:{qid}"
        if famous_kind[mine] != "Theorem":
            continue
        came_from: dict[int, int | None] = {did: None for did in dids}
        queue = deque((did, 0) for did in dids)
        while queue:
            did, steps = queue.popleft()
            theirs = famous_of.get(did)
            if theirs is not None and theirs != mine and famous_kind[theirs] == "Theorem":
                if (mine, theirs) not in rests_on:
                    chain, at = [], came_from[did]
                    while at is not None and came_from[at] is not None:
                        chain.append(at)
                        at = came_from[at]
                    rests_on[(mine, theirs)] = chain[::-1]
                continue
            if steps == MAX_STEPS or did in most_used:
                continue
            for target in uses_of.get(did, ()):
                if target not in came_from:
                    came_from[target] = did
                    queue.append((target, steps + 1))

    nodes: list[dict] = []
    links: list[dict] = []
    for tid, t in areas.items():
        nodes.append({"id": tid, "label": t["label"], "type": "Area", "theorems": theorems[tid],
                      "declarations": declarations[tid]})
        if t.get("parent") is not None:
            links.append({"source": tid, "target": t["parent"], "relation": PART_OF})
    for relation, weights in ((BUILDS_ON, builds_on), (PROVES_WITH, proves_with)):
        for (a, b), w in sorted(weights.items(), key=lambda kv: (-kv[1], kv[0])):
            links.append({"source": a, "target": b, "relation": relation, "weight": w})

    statements = 0
    for qid, dids in groups.items():
        area_votes: Counter[str] = Counter()
        for did in dids:
            area_votes.update(decl_areas[did])
        top = max(area_votes.values())
        # Ties go to the area named first (first statement's topic-link order, then the next one's).
        area = next(a for did in dids for a in decl_areas[did] if area_votes[a] == top)
        node_id = f"wikidata:{qid}"
        nodes.append({"id": node_id, "label": famous_name(qid, decls[dids[0]]["name"]),
                      "type": famous_kind[node_id], "wikidata": qid, "dependents": dependents[qid],
                      "docsUrl": decls[dids[0]]["url"],
                      "statements": [decls[did]["name"] for did in dids],
                      "statementKinds": [decls[did]["kind"] for did in dids],
                      "statementDocs": [decls[did]["url"] for did in dids]})
        links.append({"source": node_id, "target": area, "relation": PART_OF})
        statements += len(dids)
    famous = len(groups)

    is_about = {(a, b) for a, b in famous_stmt
                if famous_kind[a] == "Theorem" and famous_kind[b] == "Concept"}
    for a, b in sorted(is_about):
        links.append({"source": a, "target": b, "relation": IS_ABOUT})
    for a, b in sorted(famous_any - is_about):
        links.append({"source": a, "target": b, "relation": USES})
    for (a, b), chain in sorted(rests_on.items()):
        if (a, b) not in famous_any:
            links.append({"source": a, "target": b, "relation": RESTS_ON, "steps": len(chain) + 1,
                          "through": [decls[did]["name"] for did in chain]})

    out = {"name": "Map of math", "directed": True, "nodes": nodes, "links": links}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Check.
    size = args.out.stat().st_size
    n_area = sum(1 for n in nodes if n["type"] == "Area")
    by_relation = Counter(l["relation"] for l in links)
    n_use = by_relation[BUILDS_ON] + by_relation[PROVES_WITH]
    unassigned = sum(1 for d in range(len(decls)) if decls[d] and d not in decl_areas)
    kinds = Counter(n["type"] for n in nodes if n["type"] != "Area")
    print(f"{args.out.name}: {n_area} areas, {n_use} area links, {famous} famous items "
          f"({kinds['Theorem']} Theorem, {kinds['Concept']} Concept), "
          f"{size / 1e6:.3f} MB ({meta.get('cut') or 'full'})")
    print(f"  famous nodes: {famous}, holding {statements} Lean statements")
    print("  links: " + ", ".join(f"{r} {by_relation[r]}" for r in RELATIONS))
    print("  famous items named by: " + ", ".join(f"{how} {n}" for how, n in named_by.most_common()))
    print(f"  declarations outside every area: {unassigned:,} of {len(decls):,}; "
          f"famous theorems dropped for no area: {homeless}")

    errors: list[str] = []
    if size > args.max_mb * 1e6:
        errors.append(f"file is {size / 1e6:.3f} MB, over {args.max_mb} MB")
    parent = {tid: t.get("parent") for tid, t in areas.items()}
    for tid in areas:
        seen, cur = set(), tid
        while parent.get(cur) is not None:
            if cur in seen or parent[cur] not in areas:
                errors.append(f"area {tid} has no parent chain (stuck at {cur})")
                break
            seen.add(cur)
            cur = parent[cur]
    if not n_area:
        errors.append("no areas")
    if set(by_relation) - set(RELATIONS):
        errors.append(f"unknown link kinds: {sorted(set(by_relation) - set(RELATIONS))}")
    if any(l["source"] == l["target"] for l in links):
        errors.append("a node linked to itself")
    for e in errors[:20]:
        print("FAIL:", e, file=sys.stderr)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
