"""Mathlib's hand-written ontology files, read into topic and link records.

Reads docs/overview.yaml, docs/undergrad.yaml and docs/1000.yaml from the pinned
Mathlib checkout, and the crossrefs.json Mathlib's own scripts/export_crossrefs.lean
writes. Links name their declaration (not an id): `assemble.py` keeps the ones
whose name the Lean export wrote, and logs the rest.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import yaml


def _is_url(value: str) -> bool:
    # Mathlib's scripts/yaml_check.py: a value containing '/' is a URL, not a name.
    return "/" in value


def topic_tree(path: Path, source: str) -> tuple[list[dict], list[dict]]:
    """Topics (each key path) and topic links (each named leaf) of a nested YAML."""
    topics: list[dict] = []
    links: list[dict] = []

    def walk(node: dict, parent: str | None, trail: list[str]) -> None:
        for key, value in node.items():
            key = str(key)
            here = trail + [key]
            if isinstance(value, dict):
                tid = f"{source}:" + "/".join(here)
                topics.append({"t": "topic", "id": tid, "label": key, "parent": parent, "source": source})
                walk(value, tid, here)
                continue
            names = value if isinstance(value, list) else [value]
            names = [str(n).strip() for n in names if n is not None]
            named = [n for n in names if n and not _is_url(n)]
            if not named:
                # '' = Mathlib does not have this yet; a URL = formalised elsewhere.
                tid = f"{source}:" + "/".join(here)
                topics.append({"t": "topic", "id": tid, "label": key, "parent": parent,
                               "source": source, "empty": True})
                continue
            for name in named:
                links.append({"t": "link", "rel": "topic", "topic": parent, "label": key, "decl": name})

    with path.open(encoding="utf-8") as f:
        walk(yaml.safe_load(f) or {}, None, [])
    return topics, links


_QID = re.compile(r"^(Q\d+)[A-Z]*$")


def thousand_links(path: Path) -> list[dict]:
    """1000.yaml: famous theorems keyed by Wikidata id, with their declarations."""
    with path.open(encoding="utf-8") as f:
        data = yaml.safe_load(f) or {}
    links: list[dict] = []
    for key, entry in data.items():
        if not isinstance(entry, dict):
            continue
        m = _QID.match(str(key))
        if not m:
            continue
        decls = entry.get("decls") or ([entry["decl"]] if entry.get("decl") else [])
        for name in decls:
            links.append({"t": "link", "rel": "wikidata", "qid": m.group(1), "key": str(key),
                          "title": entry.get("title"), "decl": str(name).strip(), "source": "1000.yaml"})
    return links


def crossref_links(path: Path) -> list[dict]:
    """crossrefs.json: declarations tagged `@[wikidata Q…]` in Mathlib's source."""
    with path.open(encoding="utf-8") as f:
        data = json.load(f)
    links: list[dict] = []
    for entry in data.get("entries", []):
        for ref in entry.get("refs", []):
            if ref.get("db", "").lower() != "wikidata":
                continue
            m = _QID.match(str(ref.get("id", "")))
            if not m:
                continue
            links.append({"t": "link", "rel": "wikidata", "qid": m.group(1), "key": str(ref["id"]),
                          "title": ref.get("comment") or None, "decl": entry["decl"], "source": "crossref"})
    return links
