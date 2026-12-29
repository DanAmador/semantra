# Privacy and access

Semantra runs inside Obsidian and reads your vault there. Nothing about your vault is uploaded. There is no account, no sign-in and nothing saved online, and the plugin collects no telemetry.

## What Semantra can access

- **Your vault.** It sees every file's path and reads your notes, canvases and bookmarks to draw the graph. It does not edit them. It reads other files only if you pick or drop them in.
- **Your disk.** It reads and writes files through Obsidian, inside your vault. With Similar on, it keeps one folder there, `.semantra/`, described below. An export saves a new file where you choose.
- **Your clipboard.** It writes to it when you press a copy button. It does not read it.
- **Browser storage.** Layouts, settings, imported data and Similar's downloads stay in Obsidian's storage on this computer. A few settings are saved in the plugin's own folder.

## When it goes online

| Address | When |
| --- | --- |
| `huggingface.co`, `cdn.jsdelivr.net` | Similar's one-time download, after you say yes |
| `cdn.jsdelivr.net` | By itself, when a label uses a character the built-in font lacks. It fetches font data for that character. |
| `www.wikidata.org`, `query.wikidata.org`, `en.wikipedia.org` | When you search or load from Wikidata, or look at something you loaded from it |
| `wd-vectordb.wmcloud.org` | Wikidata's own similarity service. When the graph holds Wikidata items and you use a topic magnet or a meaning search, it gets the words you typed and those items' ids. |
| `api.github.com` | When you import a repository |
| An address you type | When you load data from it |

None of these requests carries the text of your notes. Each site sees your internet address, as for any request.

## Similar and topic magnets (optional)

Similar finds notes that mean the same thing, and topic magnets use it to pull notes toward a topic. It is off until you say yes. If you answer "Not now", nothing is downloaded and the rest of Semantra works the same.

If you say yes, Semantra downloads this once:

| What | Size | From |
| --- | --- | --- |
| ONNX Runtime, the WebAssembly engine the model runs on | about 27 MB | `https://cdn.jsdelivr.net/npm/onnxruntime-web@...` |
| The language model `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (8-bit) | about 135 MB | `https://huggingface.co/` |

- **It runs on your computer.** The text of your notes is never sent anywhere for it.
- **No code is downloaded** apart from that WebAssembly engine. Its address, size and SHA-256 hash are written into the plugin, and a file that does not match is not kept and not run.
- **The downloads are in Obsidian's browser storage**, not in your vault, so they do not reach git or sync. Every vault on this computer shares them.
- **To remove them**, open Settings, then Semantra, then Similar.

## The `.semantra/` folder in your vault

When Similar is on, Semantra saves what it worked out from your notes in `.semantra/vectors-<id>.json`, so it does not have to work it out again. The `semantra` command line can search your vault with the same file.

- **What it holds.** It holds numbers worked out from your notes. It holds no note text, no titles and no file paths. The numbers can partly reveal the text they came from, so treat the folder like your notes. While Similar works, a small marker file holds this computer's name.
- **Size.** It takes about 3 MB for every 1,000 notes.
- **When it is made.** Semantra makes it only once Similar is on. If you say no, it makes none.
- **Sync.** Obsidian Sync skips folders that begin with a dot, and a `.gitignore` inside keeps the folder out of git.
- **You may delete it.** Semantra works the numbers out again. Removing the downloads leaves the folder, because the command line uses it too.

The privacy policy of the Semantra website is at https://graph.drevolan.com/privacy and the Impressum at https://graph.drevolan.com/impressum.
