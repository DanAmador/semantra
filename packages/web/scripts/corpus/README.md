# Corpus files for Semantra

Two Python scripts turn a CQPweb corpus (a folder of `.vrt` files) into one JSON file you drop on
Semantra's Scene. The Corpus Connector reads it: texts, their annotated terms, who wrote or spoke
them, parties and sources, and with step 2 a vector per node so **Similar** (`semantic …`) works.

## What you need

- Python 3.11 or newer, and [uv](https://docs.astral.sh/uv/) (`brew install uv`). uv installs what
  the embedding needs on its own. Without uv: `pip install -r requirements.txt`, then use
  `python3` in place of `uv run` below.
- The corpus folder: subfolders (`ad/`, `pb/`, `pd/`, …) of `.vrt` files, one token per line
  (index, word, POS, lemma, term tag) inside `<text …>` and `<s>` tags.

## 1. Build the graph (a minute or two, no downloads)

```bash
uv run vrt_to_corpus.py ~/Documents/Corpus_version3_209 -o ~/corpus-out/academic --bereich AD PB
```

Writes `academic.json` (the graph) and `academic.passages.jsonl` (the texts cut into passages of
up to 70 words, for step 2). Choose what goes in:

| Option | Keeps |
|---|---|
| `--bereich AD PB` | these parts (AD academic, PB policy, PD parliament) |
| `--quelle Europa_Archiv SWP_Berichte` | these sources, as the corpus writes them |
| `--from 1985 --to 1990` | these years |
| `--min-term-texts 5` | terms found in at least this many texts (default 5) |
| `--name "My corpus"` | the name the Dataset shows |

Keep it to a few thousand texts: every text is a node in the Scene. The whole corpus (25k texts)
is too many to explore comfortably.

## 2. Embed it (the slow step)

```bash
uv run embed_corpus.py ~/corpus-out/academic
```

The first run downloads the model (`Xenova/paraphrase-multilingual-MiniLM-L12-v2`, about 120 MB).
It embeds about 200 passages a second on a recent Mac, printing how long is left. The academic
and policy parts (about 400k passages) take about 40 minutes; one source alone a few minutes. It
writes the vectors into `academic.json` only at the end, so a stopped run leaves the file as it
was: run it again.

## 3. Drop it on Semantra

Drag `academic.json` onto the Scene. It says "Read with Corpus". Then type in the query bar:

```
semantic nuclear deterrence
```

English or German. The first search loads the same model in the browser (about 10 seconds),
then texts, terms and people closest in meaning are pulled toward the search.

`academic.passages.jsonl` is only for step 2: delete it afterwards.

## How it works, briefly

- Terms come from the corpus's own term tags (`B-/I-/S-Term`), by lemma. Texts, people, parties
  and sources come from each `<text>`'s attributes.
- A passage is whole sentences of one text, up to 70 words. Each passage's vector is averaged
  into every node it belongs to: its text, its source, its author or speaker, their party, and
  each term it mentions. A term's vector is how this corpus uses the term.
- The browser embeds a search with the same model file and the same onnxruntime version
  (pinned in `embed_corpus.py` and `requirements.txt`), so the two compare. Change the model in
  one place and `importedConnector/meaning.ts` must change too.
