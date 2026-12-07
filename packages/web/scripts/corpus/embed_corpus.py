# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "onnxruntime==1.30.0", "tokenizers", "huggingface_hub"]
# ///
"""Embed a Corpus graph's passages and write each node's vector into the graph, so the Dataset
stores meaning and Semantra offers Similar on it.

Reads <out>.json and <out>.passages.jsonl from vrt_to_corpus.py, rewrites <out>.json with
`corpus.embedding`. A node's vector is the mean of the passages it owns: a Text's passages, a
Term's passages that mention it, a Person's, a Party's, a Source's.

The model is the one the browser loads to embed a search (`MODELS` in the web's
`importedConnector/meaning.ts`): the same quantized ONNX file, the same tokenizer, mean pooling
over the attention mask, normalised, so a search and a node compare. Change one, change both.
onnxruntime is pinned to the version transformers.js runs (1.30.0, `onnxruntime-node`): another
runs the 8-bit model's arithmetic in another order and moves every vector a little (cosine 0.997).

  uv run embed_corpus.py out/academic            # uv installs what it needs
  python3 embed_corpus.py out/academic           # after: pip install -r requirements.txt
"""
import argparse, base64, json, os, sys, time

import numpy as np
import onnxruntime as ort
from huggingface_hub import hf_hub_download
from tokenizers import Tokenizer

MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2"
DTYPE = "q8"
ONNX_FILE = "onnx/model_quantized.onnx"  # transformers.js's file for dtype "q8"
MAX_TOKENS = 512  # the tokenizer's model_max_length, as transformers.js truncates


def load_model():
    tokenizer = Tokenizer.from_file(hf_hub_download(MODEL, "tokenizer.json"))
    tokenizer.enable_truncation(MAX_TOKENS)
    tokenizer.enable_padding(pad_id=tokenizer.token_to_id("<pad>"), pad_token="<pad>")
    session = ort.InferenceSession(hf_hub_download(MODEL, ONNX_FILE), providers=["CPUExecutionProvider"])
    inputs = {i.name for i in session.get_inputs()}
    return tokenizer, session, inputs


def embed(tokenizer, session, inputs, texts):
    encoded = tokenizer.encode_batch(texts)
    ids = np.array([e.ids for e in encoded], dtype=np.int64)
    mask = np.array([e.attention_mask for e in encoded], dtype=np.int64)
    feed = {"input_ids": ids, "attention_mask": mask}
    if "token_type_ids" in inputs:
        feed["token_type_ids"] = np.zeros_like(ids)
    hidden = session.run(None, feed)[0]  # last_hidden_state: batch × tokens × dims
    weights = mask[..., None].astype(np.float32)
    pooled = (hidden * weights).sum(axis=1) / np.maximum(weights.sum(axis=1), 1e-9)
    return pooled / np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12)


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("out", help="the path vrt_to_corpus.py wrote to, without extension")
    p.add_argument("--batch", type=int, default=64)
    args = p.parse_args()

    with open(args.out + ".json", encoding="utf-8") as f:
        graph = json.load(f)
    ids = {node["id"] for node in graph["nodes"]}
    total = graph["corpus"]["passages"]

    tokenizer, session, inputs = load_model()
    sums, counts = {}, {}

    def pool(batch):
        vectors = embed(tokenizer, session, inputs, [p["text"] for p in batch])
        for passage, vector in zip(batch, vectors):
            for owner in passage["owners"]:
                if owner not in ids:
                    continue
                if owner in sums:
                    sums[owner] += vector
                    counts[owner] += 1
                else:
                    sums[owner] = vector.astype(np.float64)
                    counts[owner] = 1

    started, done, chunk = time.time(), 0, []
    with open(args.out + ".passages.jsonl", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            chunk.append(json.loads(line))
            if len(chunk) == args.batch * 32:
                # Similar lengths batched together pad less; the order does not change a mean.
                chunk.sort(key=lambda p: len(p["text"]))
                for i in range(0, len(chunk), args.batch):
                    pool(chunk[i : i + args.batch])
                done += len(chunk)
                chunk = []
                rate = done / (time.time() - started)
                print(f"  {done}/{total} passages, {rate:.0f}/s, {(total - done) / rate / 60:.1f} min left", file=sys.stderr)
    chunk.sort(key=lambda p: len(p["text"]))
    for i in range(0, len(chunk), args.batch):
        pool(chunk[i : i + args.batch])
    done += len(chunk)

    # int8 per dimension of the normalised mean, base64: 384 bytes a node.
    vectors = {}
    dims = 0
    for node_id, total_vector in sums.items():
        mean = total_vector / (np.linalg.norm(total_vector) or 1)
        dims = len(mean)
        vectors[node_id] = base64.b64encode(np.clip(np.round(mean * 127), -127, 127).astype(np.int8).tobytes()).decode()

    graph["corpus"]["embedding"] = {"model": MODEL, "dtype": DTYPE, "dims": dims, "encoding": "int8-base64", "vectors": vectors}
    tmp = args.out + ".json.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(graph, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, args.out + ".json")
    print(f"{args.out}.json: {done} passages embedded in {time.time() - started:.0f} s; "
          f"{len(vectors)} of {len(ids)} nodes have a vector", file=sys.stderr)


if __name__ == "__main__":
    main()
