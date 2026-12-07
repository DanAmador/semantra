#!/usr/bin/env python3
"""Turn a CWB/CQPweb corpus (a folder of .vrt files) into a Corpus graph for Semantra.

A .vrt token line is: index, word, STTS POS, lemma, term tag (B-/I-/S-Term or O). The term tags
mark the corpus's annotated concepts. Writes two files:

  <out>.json             the graph (the Corpus Ready mapping reads it): nodes, links, `corpus`
  <out>.passages.jsonl   one passage per line, for embed_corpus.py to embed and pool

Kinds: Text, Term, Person, Party, Source. Links:
  Source --contains--> Text            (the Hierarchy)
  Text   --mentions--> Term            (weight = hits)
  Person --spoke / wrote--> Text
  Person --member of--> Party
  Term   --co-occurs with--> Term      (cosine of TF-IDF over Texts, top-k per Term)

A passage is up to PASSAGE_WORDS words of whole sentences of one Text. Each lists the nodes its
vector pools into: its Text, the Terms it mentions, its Person, Party and Source. So a Term's
vector is the mean of the passages that use it, as this corpus uses it.

  python3 -I vrt_to_corpus.py CORPUS_DIR -o out/academic --bereich AD PB
"""
import argparse, json, math, os, re, sys
from collections import Counter, defaultdict

ATTR_RE = re.compile(r'(\w+)="([^"]*)"')
NONE = {"no_entry", ""}
PASSAGE_WORDS = 70  # the model reads 128 word pieces; 70 German words stays under it


# The corpus writes party names as identifiers.
PARTIES = {"CDU_CSU": "CDU/CSU", "Gruene_Buendnis_90": "Bündnis 90/Die Grünen", "PDS_Linke_Liste": "PDS/Linke Liste"}


def clean(v):
    return None if v is None or v in NONE else v.replace("_", " ")


def party_of(a):
    v = a.get("partei")
    return PARTIES.get(v) or clean(v)


def flush_term(cur, terms, sentence_terms):
    if cur:
        t = " ".join(cur)
        terms[t] += 1
        sentence_terms.add(t)


def read_texts(corpus_dir):
    """Yield (attrs, terms Counter, sentences [(words, set of terms)]) per <text>."""
    for sub in sorted(os.listdir(corpus_dir)):
        d = os.path.join(corpus_dir, sub)
        if not os.path.isdir(d) or sub.startswith(("_", ".")):
            continue
        for name in sorted(os.listdir(d)):
            if not name.endswith(".vrt"):
                continue
            with open(os.path.join(d, name), encoding="utf-8", errors="replace") as f:
                attrs = None
                for line in f:
                    line = line.rstrip("\r\n")
                    if line.startswith("<text "):
                        attrs, terms, sentences, words, sterms, cur = dict(ATTR_RE.findall(line)), Counter(), [], [], set(), []
                    elif attrs is None:
                        continue
                    elif line.startswith("</text"):
                        flush_term(cur, terms, sterms)
                        if words:
                            sentences.append((words, sterms))
                        yield attrs, terms, sentences
                        attrs = None
                    elif line == "</s>":
                        flush_term(cur, terms, sterms)
                        cur = []
                        if words:
                            sentences.append((words, sterms))
                        words, sterms = [], set()
                    elif not line.startswith("<"):
                        cols = line.split("\t")
                        if len(cols) < 5:
                            continue
                        word, lemma, tag = cols[1], cols[3], cols[4]
                        words.append(word)
                        lemma = word if lemma in ("<unknown>", "@card@") else lemma
                        if tag.startswith("I-"):
                            cur.append(lemma)
                        else:
                            flush_term(cur, terms, sterms)
                            cur = [lemma] if tag.startswith("B-") else []
                            if tag.startswith("S-"):
                                terms[lemma] += 1
                                sterms.add(lemma)


def join_words(words):
    s = " ".join(words)
    s = re.sub(r" ([,.;:!?)\]])", r"\1", s)
    return re.sub(r"([(\[]) ", r"\1", s)


def passages_of(sentences):
    """Whole sentences, up to PASSAGE_WORDS words each (a longer sentence stands alone)."""
    out, words, terms = [], [], set()
    for sw, st in sentences:
        if words and len(words) + len(sw) > PASSAGE_WORDS:
            out.append((words, terms))
            words, terms = [], set()
        words = words + sw
        terms = terms | st
    if words:
        out.append((words, terms))
    return out


def people_of(a):
    for role, rel in (("redner", "spoke"), ("autor", "wrote")):
        for person in re.split(r";|\s+und\s+|/", clean(a.get(role)) or ""):
            if person.strip():
                yield person.strip(), rel


def label_for(a):
    redner, partei = clean(a.get("redner")), party_of(a)
    if redner:
        return f"{redner}{f' ({partei})' if partei else ''}, {date_of(a)}"
    return (clean(a.get("titel")) or a["id"])[:120]


def date_of(a):
    parts = [a.get(k) for k in ("jahr", "monat", "tag")]
    parts = [p for p in parts if p and p not in NONE]
    return "-".join(parts[:1] + [p.zfill(2) for p in parts[1:]])


def main():
    p = argparse.ArgumentParser()
    p.add_argument("corpus")
    p.add_argument("-o", "--out", required=True, help="output path without extension")
    p.add_argument("--name", help="the Dataset's name (default: the corpus folder's)")
    p.add_argument("--quelle", nargs="*", help="keep only these sources (e.g. Europa_Archiv)")
    p.add_argument("--bereich", nargs="*", help="keep only AD / PB / PD")
    p.add_argument("--from", dest="y0", type=int, default=0)
    p.add_argument("--to", dest="y1", type=int, default=9999)
    p.add_argument("--min-term-texts", type=int, default=5, help="drop Terms found in fewer Texts")
    p.add_argument("--similar-k", type=int, default=5, help="co-occurs links per Term (0 = none)")
    args = p.parse_args()

    texts = []
    for a, terms, sentences in read_texts(args.corpus):
        y = int(a["jahr"]) if a.get("jahr", "").isdigit() else 0
        if not (args.y0 <= y <= args.y1):
            continue
        if args.quelle and a.get("quelle") not in args.quelle:
            continue
        if args.bereich and a.get("bereich") not in args.bereich:
            continue
        texts.append((a, terms, sentences))
        if len(texts) % 2000 == 0:
            print(f"  read {len(texts)} texts", file=sys.stderr)

    df = Counter(t for _, terms, _ in texts for t in terms)
    keep = {t for t, n in df.items() if n >= args.min_term_texts}

    nodes, links, seen = [], [], set()

    def node(id_, kind, label, group, **extra):
        if id_ not in seen:
            seen.add(id_)
            nodes.append({"id": id_, "kind": kind, "label": label, "group": group,
                          **{k: v for k, v in extra.items() if v is not None}})

    def link(source, target, relation, **extra):
        links.append({"source": source, "target": target, "relation": relation, **extra})

    out_dir = os.path.dirname(os.path.abspath(args.out))
    os.makedirs(out_dir, exist_ok=True)
    mentions = Counter()
    n_passages = 0
    with open(args.out + ".passages.jsonl", "w", encoding="utf-8") as pf:
        for a, terms, sentences in texts:
            tid = f"text:{a['id']}"
            q = a.get("quelle", "?")
            sid = f"source:{q}"
            node(sid, "Source", clean(q), clean(a.get("bereich")) or "Source", bereich=a.get("bereich"))
            body = "\n".join(join_words(w) for w, _ in sentences)
            node(tid, "Text", label_for(a), clean(q),
                 date=date_of(a), year=int(a["jahr"]) if a.get("jahr", "").isdigit() else None,
                 bereich=a.get("bereich"), title=clean(a.get("titel")), author=clean(a.get("autor")),
                 speaker=clean(a.get("redner")), party=party_of(a),
                 period=clean(a.get("wahlperiode")), session=clean(a.get("sitzung")),
                 ministry=clean(a.get("ministry")), committee=clean(a.get("committee")),
                 url=a.get("stable_url") if clean(a.get("stable_url")) else None,
                 cwb_id=a["id"], words=sum(len(w) for w, _ in sentences), excerpt=body[:400])
            link(sid, tid, "contains")
            owners = [tid, sid]
            partei = party_of(a)
            for person, rel in people_of(a):
                pid = f"person:{person}"
                node(pid, "Person", person, partei or "People")
                link(pid, tid, rel)
                owners.append(pid)
                if partei and rel == "spoke" and (pid, partei) not in seen:
                    seen.add((pid, partei))
                    node(f"party:{partei}", "Party", partei, "Parties")
                    link(pid, f"party:{partei}", "member of")
            if partei:
                owners.append(f"party:{partei}")
            for t, n in terms.items():
                if t in keep:
                    mentions[t] += n
                    link(tid, f"term:{t}", "mentions", weight=n)
            for i, (words, pterms) in enumerate(passages_of(sentences)):
                own = owners + [f"term:{t}" for t in sorted(pterms) if t in keep]
                pf.write(json.dumps({"id": f"{a['id']}#{i}", "owners": own, "text": join_words(words)}, ensure_ascii=False) + "\n")
                n_passages += 1

    for t in keep:
        node(f"term:{t}", "Term", t, "Terms", mentions=mentions[t], texts=df[t])

    if args.similar_k:
        N = len(texts)
        vec = defaultdict(dict)
        for i, (_, terms, _) in enumerate(texts):
            for t, n in terms.items():
                if t in keep:
                    vec[t][i] = (1 + math.log(n)) * math.log(N / df[t])
        norm = {t: math.sqrt(sum(v * v for v in d.values())) or 1 for t, d in vec.items()}
        inv = defaultdict(list)
        for t, d in vec.items():
            for i, w in d.items():
                inv[i].append((t, w))
        pairs = set()
        for t, d in vec.items():
            score = Counter()
            for i, w in d.items():
                for u, w2 in inv[i]:
                    if u != t:
                        score[u] += w * w2
            best = sorted(((u, s / (norm[t] * norm[u])) for u, s in score.items()), key=lambda x: -x[1])
            for u, s in best[: args.similar_k]:
                key = tuple(sorted((t, u)))
                if key not in pairs and s > 0.05:
                    pairs.add(key)
                    link(f"term:{t}", f"term:{u}", "co-occurs with", score=round(s, 3))

    name = args.name or os.path.basename(os.path.abspath(args.corpus))
    corpus = {"name": name, "format": "vrt", "texts": len(texts), "passages": n_passages,
              "filters": {k: v for k, v in (("quelle", args.quelle), ("bereich", args.bereich),
                                            ("from", args.y0 or None), ("to", args.y1 if args.y1 < 9999 else None)) if v}}
    with open(args.out + ".json", "w", encoding="utf-8") as f:
        json.dump({"corpus": corpus, "nodes": nodes, "links": links}, f, ensure_ascii=False)
    kinds = Counter(n["kind"] for n in nodes)
    print(f"{args.out}.json: {len(nodes)} nodes {dict(kinds)}, {len(links)} links; {n_passages} passages", file=sys.stderr)


if __name__ == "__main__":
    main()
