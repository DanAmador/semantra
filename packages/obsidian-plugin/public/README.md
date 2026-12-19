# Semantra for Obsidian

See your vault as an interactive graph: notes, folders, tags and the links between them, in a pane
beside your notes. Open any note from a node's Explore menu or the Inspector, hold Cmd and hover to
preview it, and drag a folder onto the graph to show only that folder. The graph follows the note you have open and takes
your theme.

Semantra is an alternative view. It does not replace Obsidian's graph view.

## What leaves your computer

- **The Semantra app runs inside this plugin.** Your vault is read inside Obsidian, and nothing about
  it is uploaded. There is no account, no sign-in and nothing saved online: your graph stays on this
  computer.
- **Similar's downloads** (below) happen only if you say yes to them. Similar never uploads a note.
- **Other services** are contacted only when you ask for what they hold, and your notes are not sent: Wikidata, Wikipedia and Wikimedia (`wikidata.org`, `query.wikidata.org`, `wd-vectordb.wmcloud.org`, `wikipedia.org`, `commons.wikimedia.org`) when you search Wikidata or open an entity from the pane, a SPARQL address you type yourself, GitHub (`api.github.com`) when you import a repository, and jsDelivr (`cdn.jsdelivr.net`) for the glyph data of unusual characters in graph labels.
- No telemetry is collected by this plugin.

## Similar: find notes by meaning (optional download)

Similar finds notes that mean the same thing, not only notes that share words. It is optional and it
is off until you say yes. The first time Semantra needs it, a dialog asks once. If you answer "Not now",
Semantra works exactly as it does without Similar, and nothing is downloaded.

If you say yes, Semantra downloads, once:

| What | Size | From |
| --- | --- | --- |
| The worker script that runs Similar | about 0.6 MB | `https://cdn.jsdelivr.net/gh/DanAmador/semantra@...` (jsDelivr, the public CDN, serving the plugin's open source repository at a pinned commit) |
| ONNX Runtime, the WebAssembly engine the model runs on | about 27 MB | `https://cdn.jsdelivr.net/npm/onnxruntime-web@...` (jsDelivr, the public npm CDN) |
| The language model `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (8-bit) | about 135 MB | `https://huggingface.co/` (Hugging Face), fetched by the model library the first time Similar runs |

- **Nothing is bundled in the plugin.** `main.js` carries no model and no runtime. It carries the
  address, the size and the SHA-256 hash of the first two downloads and checks each file against its
  hash: a file that does not match is not kept and not run.
- **Where they are kept:** in Obsidian's browser storage (the Cache API), not in your vault and not in the
  plugin's folder, so they do not reach git or sync. Every vault on this computer shares them.
- **Similar runs on this computer.** The text of your notes is never sent anywhere for it. Only the
  three downloads above leave your computer, and they are plain downloads that carry no note text; the
  sites that serve them see your address, as for any download.
- **Settings, then Semantra, then Similar** turns it on or off and removes the downloads (the runtime and
  the model, freeing about 160 MB). Without them Similar asks again the next time it is needed.

## The `.semantra/` folder in your vault (only once Similar is on)

When Similar is on, Semantra keeps what it worked out from your notes in a file in your vault, at
`.semantra/vectors-<id>.json`. It saves Similar from working the numbers out again each time, and it lets the
command-line tool `semantra` search the same vault while Obsidian is closed.

- **What it holds:** numbers worked out from your notes, a "vector" for each note's text and one for each passage of
  it. It holds no note text, no titles and no file paths. Vectors can partly reveal the text they came from, so treat
  the folder like your notes.
- **How big:** about 3 MB for every 1,000 notes.
- **When it is made:** only once Similar is on, and only when Semantra first saves. If you say no, or turn Similar off,
  Semantra reads nothing from the folder, writes nothing to it and makes none.
- **Not synced and not committed:** Obsidian Sync skips folders that begin with a dot, and the folder holds a
  `.gitignore` that keeps everything in it out of git. Each computer works its own numbers out once.
- **You may delete it** whenever you like. Semantra works the numbers out again. **Remove the downloads** in the
  settings leaves it, because the command-line tool uses it too. Unlike Similar's downloads, which are not in your
  vault, this folder is.

## No account, no payment

The plugin is free and needs no account. It never signs you in, never saves your graph to a server
and has nothing to pay for.

## Requirements

Obsidian 1.10 or later, desktop only. Similar, if you turn it on, needs about 160 MB of free space in
Obsidian's browser storage, about 3 MB in your vault for every 1,000 notes, and a network connection the first time.
