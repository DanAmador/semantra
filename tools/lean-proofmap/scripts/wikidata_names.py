"""Look up the English name of every Wikidata id in a proof map, once, and save them in the repo.

    wikidata_names.py <in.ndjson> [--names ../wikidata-names.json] [--dry-run]

Mathlib's cross-reference list gives a Wikidata id but no title, so the map of math needs a plain
name for those ids ("group" for Q83478). This script reads every `link` line with `rel: "wikidata"`
from the proof map, keeps the ids the names file does not have yet, asks Wikidata's public API for
their English labels (`wbgetentities`, 50 ids a call; only the ids are sent), and writes the names
file back sorted by id. Ids it already has are never asked again, so running it again only adds
new ids. An id Wikidata has no English label for is reported and left out.

The map build (`map_of_math.py`) and the app only read the saved file; they never call Wikidata.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_NAMES = Path(__file__).resolve().parent.parent / "wikidata-names.json"
API = "https://www.wikidata.org/w/api.php"
BATCH = 50


def qids_in(src: Path) -> set[str]:
    qids: set[str] = set()
    with src.open(encoding="utf-8") as fh:
        for line in fh:
            if '"rel":"wikidata"' not in line:
                continue
            rec = json.loads(line)
            if rec.get("t") == "link" and rec.get("rel") == "wikidata":
                qids.add(rec["qid"])
    return qids


def load_names(path: Path) -> dict[str, str]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def save_names(path: Path, names: dict[str, str]) -> None:
    ordered = dict(sorted(names.items(), key=lambda kv: int(kv[0][1:])))
    path.write_text(json.dumps(ordered, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def fetch_labels(qids: list[str]) -> dict[str, str]:
    query = urllib.parse.urlencode({"action": "wbgetentities", "ids": "|".join(qids), "props": "labels",
                                    "languages": "en", "format": "json"})
    req = urllib.request.Request(f"{API}?{query}", headers={"User-Agent": "lean-proofmap-names/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.load(resp)
    out: dict[str, str] = {}
    for qid, entity in data.get("entities", {}).items():
        label = entity.get("labels", {}).get("en", {}).get("value")
        if label:
            out[qid] = label
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("src", type=Path)
    ap.add_argument("--names", type=Path, default=DEFAULT_NAMES)
    ap.add_argument("--dry-run", action="store_true", help="say which ids are missing, ask nothing")
    args = ap.parse_args()

    names = load_names(args.names)
    wanted = qids_in(args.src)
    missing = sorted(wanted - names.keys(), key=lambda q: int(q[1:]))
    print(f"{len(wanted)} Wikidata ids in {args.src.name}; {len(names)} already named; {len(missing)} to look up")
    if args.dry_run or not missing:
        return 0

    found: dict[str, str] = {}
    for i in range(0, len(missing), BATCH):
        found.update(fetch_labels(missing[i:i + BATCH]))
    names.update(found)
    save_names(args.names, names)
    unnamed = [q for q in missing if q not in found]
    print(f"added {len(found)} names; {len(names)} saved in {args.names}")
    if unnamed:
        print(f"no English label on Wikidata: {', '.join(unnamed)}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
