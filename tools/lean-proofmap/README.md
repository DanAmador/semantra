# lean-proofmap

Writes Mathlib's proof map — every declaration, its topic, the declarations its statement
and proof use, and its Wikidata id — to one NDJSON file the app can query. The format and
the reasons behind it are in the research note
`wayfinder/semantra/load-by-query/research/lean-export.md` (Second Brain vault).

```sh
./setup.sh    # installs elan + Lean, fetches the pinned Mathlib and its prebuilt files
./export.sh   # writes out/mathlib-proofmap.ndjson (+ -10k, -50k) and checks them
```

`setup.sh` takes about 20 minutes and 8 GB the first time (download bound) and changes
nothing when run again. `export.sh` loads Mathlib twice (Mathlib's own crossrefs script,
then the exporter); on a 24 GB Mac under load that is 20 to 35 minutes, almost all of it
paging Mathlib's `.olean` files in; the walk itself takes about a minute of CPU.

## Files

| File | What |
|---|---|
| `lakefile.toml`, `lean-toolchain`, `lake-manifest.json` | A Lake project requiring Mathlib, pinned to `98f37355` (Lean v4.37.0-rc1). Bump `rev` and `lean-toolchain` together. |
| `ExportProofMap.lean` | The exporter: a compiled `lake exe` that imports only `Lean` and loads Mathlib's `.olean` files at run time, so Mathlib is never compiled. Writes `module`, `decl` and `uses` lines. |
| `scripts/assemble.py` | Puts the file together: `meta`, the topic tree (folders, `docs/overview.yaml`, `docs/undergrad.yaml`), the Lean body, then `link` lines (topics; Wikidata from `docs/1000.yaml` and `crossrefs.json`). Writes the 10k and 50k cuts. |
| `scripts/check.py` | Counts and checks a file (ordering rules, thresholds). |
| `scripts/to_nodelink.py` | Turns a proof map into one nodes-and-links JSON the Scene's drop reads today (100,000 nodes at most): `--overview` for topics and modules only (all of Mathlib), `--uses explicit` for fewer proof links. Writes into `out/drop/` by convention. |
| `scripts/wikidata_names.py` | Looks up the English name of every Wikidata id in a proof map on Wikidata's public API (only the ids are sent) and saves them to `wikidata-names.json` (committed). Ids already saved are never asked again, so a rerun only adds new ones. Run: `python3 -I scripts/wikidata_names.py out/mathlib-proofmap.ndjson`. |
| `wikidata-names.json` | Wikidata id -> English name ("Q83478": "group"), written by `wikidata_names.py`, read by `map_of_math.py`. |
| `scripts/map_of_math.py` | Writes `out/map-of-math.json` (under 1 MB): the map of math. The 81 overview areas as nodes with a theorem count, six kinds of link (part of, builds on, proves with, is about, uses, rests on), and one node per famous thing (per Wikidata id) under its area, a Theorem or a Concept with a plain name, its Wikidata id once, how many declarations rest on it (`dependents`) and the list of its Lean statements (Lean name, kind, docs URL). Reads `wikidata-names.json` and never calls Wikidata. Prints the area, link and famous-item counts, the count of each link kind and the size; exits 1 if over 1 MB, an area lacks a parent chain, a link kind is unknown or a node links to itself. Run: `python3 -I scripts/map_of_math.py out/mathlib-proofmap.ndjson out/map-of-math.json` (the 10k cut works too, with fewer links). |

## Output

`out/` (gitignored):

- `mathlib-proofmap.ndjson`: about 230 MB, 332,776 declarations, about 9 million use edges.
- `mathlib-proofmap-10k.ndjson`, `-50k.ndjson`: the first modules in import order up to
  10,000 / 50,000 declarations, with only the links between them.
- `unresolved-links.json`: topic or Wikidata links whose declaration is not in Mathlib
  (Archive theorems, stale names).

One JSON object per line, `t` gives the kind (keys come out alphabetically, so `t` is the
last key):

- `meta`: commit, Lean version, time, docs root; `cut` is `"10k"`/`"50k"` in the cuts.
- `topic`: `id`, `label`, `parent` (always an earlier topic or null), `source`
  (`folders`, `overview`, `undergrad`); `empty: true` for a curriculum item Mathlib lacks.
- `module`: `name`, `folder` (a topic id), `imports`.
- `decl`: integer `id` (file order), `name`, `kind` (theorem, def, instance, abbrev, ctor,
  class, structure, inductive, opaque, axiom; `core` for the few core Lean names topics
  point at), `module`, `url`, `doc` (Markdown or null).
- `uses`: `id`, `stmt` (ids in the statement), `proof` (ids in the proof or body), `ex`
  (the subset named in an explicit position, not inside an implicit or instance argument).
  Compiler helpers (`_proof_1`, `match_1`, `_auxLemma`, `mk.injEq`) are looked through to
  the real lemmas; `Foo.rec`/`casesOn` count as `Foo`. Only Mathlib-to-Mathlib edges.
  Every target's `decl` line comes before the `uses` line (same or earlier module).
- `link`: `rel: "topic"` (`topic`, `label`, `decl`) or `rel: "wikidata"` (`qid`, `key`,
  `title`, `decl`, `source`: `1000.yaml` or `crossref`). `decl` is a name, not an id.

## The map of math

`scripts/map_of_math.py` counts a declaration toward an area by this rule:

1. **Topic links first**: every overview topic it is linked to (so it can count toward several).
2. **Else its module's folder**: the folder's area is the overview area most topic-linked
   declarations under that folder belong to; a folder with none takes its nearest ancestor
   folder's area (never Mathlib's root).
3. Otherwise it is in no area (about 13,000 of 332,776) and counts nowhere.

Five kinds of link, direct uses only (chains through other proofs were measured and read as
noise: "Bayes' theorem relies on Cantor-Bernstein-Schroeder"):

| Link | From, to | What |
|---|---|---|
| `part of` | area to parent area; famous item to its area | The one link that nests. |
| `builds on` | area A to area B | `weight`: declarations of A whose statement mentions a declaration of B. |
| `proves with` | area A to area B | `weight`: uses from A to B found only in proofs (proof uses minus statement uses). |
| `is about` | famous Theorem to famous Concept | A statement of the theorem mentions the concept ("Banach fixed-point theorem" is about "complete metric space"). |
| `uses` | famous item to famous item | One of its statements uses the other directly, in statement or proof, when `is about` does not already say it. |

Area links count only between different areas. On the full export: part of 436, builds on 1,387,
proves with 1,514, is about 423, uses 374 (504 and 952 per Lean statement, before one node per
famous thing). The Lean reading in the app (`packages/core/src/graph/adapters/ready/lean.ts`) names
the five and reads all but `part of` as dependencies.

A famous item is one node per Wikidata id: every Lean statement carrying that id (a
declaration's first id counts) is listed on it as three plain lists in one order, `statements` (Lean names), `statementKinds` and `statementDocs` (docs pages; the import keeps plain lists and drops lists of objects), so
the 441 Wikidata-linked declarations make 365 nodes (Darboux's theorem holds 10). It sits under
the area most of its statements count toward. The id is kept once, as `wikidata`, the same
property name the full-Mathlib reader uses.

A famous item is named by Mathlib's own title for its Wikidata id (`docs/1000.yaml`), else the
English name saved in `wikidata-names.json`, else its Lean name, never the bare id (Mathlib's
cross-reference list gives only the id). It is a **Theorem** when any of its statements is a Lean
`theorem`, else a **Concept** (definitions, classes, structures, instances, abbreviations: group,
interior).
