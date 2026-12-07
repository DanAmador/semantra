# Semantra for Obsidian

See your vault as an interactive graph: notes, folders, tags and the links between them, in a pane
beside your notes. Open any note from a node's Explore menu or the Inspector, hold Cmd and hover to
preview it, and drag a folder onto the graph to show only that folder. The graph follows the note you have open and takes
your theme.

Semantra is an alternative view. It does not replace Obsidian's graph view.

## What leaves your computer

- **The Semantra app runs inside this plugin.** Your vault is read inside Obsidian; nothing about it
  is uploaded unless you choose Open in Semantra.
- **Similar's downloads** (below) happen only if you say yes to them. Similar never uploads a note.
- **Wikidata** is queried only when you search Wikidata from the pane.
- **The Semantra platform** (`https://graph.drevolan.com`, its API at
  `https://semantic-graph-api.onrender.com`, and Supabase for accounts and storage) is used when you
  sign in and when you choose **Open in Semantra**, which saves the graph into a private Workspace on
  your account: note paths, titles, properties and links. Note bodies are never uploaded. If you have
  turned on Similar, that Workspace also keeps, for each note, the list of numbers Similar worked out from
  its text (a "vector", not the text); vectors can partly reveal the text. Sharing a Workspace publicly
  asks you first, and shared copies always leave the vectors out.
- Signing in opens your browser and brings you back to Obsidian.
- No telemetry is collected by this plugin.

## Similar: find notes by meaning (optional download)

Similar finds notes that mean the same thing, not only notes that share words. It is optional and it
is off until you say yes. The first time Semantra needs it, a dialog asks once. If you answer "Not now",
Semantra works exactly as it does without Similar, and nothing is downloaded.

If you say yes, Semantra downloads, once:

| What | Size | From |
| --- | --- | --- |
| The worker script that runs Similar | about 0.6 MB | `https://graph.drevolan.com/similar/` (Semantra's own site) |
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

## Account and payment

An account is needed only for Open in Semantra. **Optional payment**: Semantra Pro is a paid
subscription on the platform; the plugin works without it.

Your sign-in is kept in Obsidian's own storage, which every plugin you install shares, and it serves
every vault you open. Install Semantra only beside plugins you trust, and sign out from the account
menu when you are done on a shared computer.

Data saved to the platform is handled as described in the privacy policy:
https://graph.drevolan.com/privacy

## Requirements

Obsidian 1.10 or later, desktop only. Similar, if you turn it on, needs about 160 MB of free space in
Obsidian's browser storage, about 3 MB in your vault for every 1,000 notes, and a network connection the first time.
