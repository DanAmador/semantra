# Semantra for Obsidian

**See your vault as a map you can walk around: notes, folders, tags and the links between them, in a
pane beside your notes.**

![A made-up community garden vault in Semantra. Each folder is a region of the map, and hovering one shows its notes and the links that leave it.](https://raw.githubusercontent.com/DanAmador/semantra/main/docs/media/scene-garden-vault.png)

### Try it

- **[Install in Obsidian](obsidian://show-plugin?id=semantra)**: opens Semantra in Obsidian's plugin
  browser. You can also search for Semantra under Settings, Community plugins, Browse.
- **[Download the latest release](https://github.com/DanAmador/semantra/releases/latest)**: `main.js`,
  `manifest.json` and `styles.css`, to copy into your vault's `.obsidian/plugins/semantra/` folder.
- **Before it is in the store**, install the beta with BRAT (the beta installer plugin): in BRAT choose
  **Add beta plugin** and enter `DanAmador/semantra`.

Free, open source, and it works without an account. Desktop only, Obsidian 1.10 or later.

## What it does

- **Shows your vault as a graph.** Notes, folders, tags and links, laid out in a pane that takes your
  theme and follows the note you have open. It sits beside Obsidian's own graph view and does not
  replace it.
- **Opens notes where you are.** Open any note from a node's Explore menu or the Inspector, or hold
  Cmd and hover a node to preview it.
- **Shows just the part you are working on.** Choose Show in Semantra on a file or folder, drag a
  folder onto the graph, or run Local view of the open note to see its neighbours.
- **Finds similar notes by meaning (optional).** Similar finds notes that mean the same thing, not only
  notes that share words. It runs on your computer and is off until you say yes.
- **Brings in Wikidata when you ask.** Search Wikidata from the pane to put public facts about people,
  places and ideas in the same graph as your notes.

## Your notes stay on your computer

Semantra runs inside Obsidian and reads your vault there. Nothing about your vault is uploaded. There
is no account, no sign-in and nothing saved online, and the plugin collects no telemetry.

The plugin uses the network for two things only, and only when you ask:

- **Similar's one-time download**, if you say yes to it: the model files from Hugging Face
  (`huggingface.co`), and the engine they run on (a WebAssembly file and a worker script) from
  jsDelivr (`cdn.jsdelivr.net`) at a version pinned in the plugin. The details are below.
- **Wikidata** (`www.wikidata.org`, `query.wikidata.org`), when you search or load from it.

The privacy policy is at https://graph.drevolan.com/privacy and the Impressum at
https://graph.drevolan.com/impressum.

## Similar: find notes by meaning (optional download)

Similar is off until you say yes. The first time Semantra needs it, a dialog asks once. If you answer
"Not now", Semantra works exactly as it does without Similar, and nothing is downloaded.

If you say yes, Semantra downloads, once:

| What | Size | From |
| --- | --- | --- |
| The worker script that runs Similar | about 0.6 MB | `https://cdn.jsdelivr.net/gh/DanAmador/semantra@...` (jsDelivr, the public CDN, serving this repository at a pinned commit) |
| ONNX Runtime, the WebAssembly engine the model runs on | about 27 MB | `https://cdn.jsdelivr.net/npm/onnxruntime-web@...` (jsDelivr, the public npm CDN) |
| The language model `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (8-bit) | about 135 MB | `https://huggingface.co/` (Hugging Face), fetched by the model library the first time Similar runs |

- **Nothing is bundled in the plugin.** `main.js` carries no model and no runtime. It carries the
  address, the size and the SHA-256 hash of the first two downloads and checks each file against its
  hash: a file that does not match is not kept and not run.
- **Where they are kept:** in Obsidian's browser storage (the Cache API), not in your vault and not in
  the plugin's folder, so they do not reach git or sync. Every vault on this computer shares them.
- **Similar runs on this computer.** The text of your notes is never sent anywhere for it. The
  downloads carry no note text; the sites that serve them see your address, as for any download.
- **Settings, then Semantra, then Similar** turns it on or off and removes the downloads (the runtime
  and the model, freeing about 160 MB). Without them Similar asks again the next time it is needed.

## The `.semantra/` folder in your vault (only once Similar is on)

When Similar is on, Semantra keeps what it worked out from your notes in a file in your vault, at
`.semantra/vectors-<id>.json`. It saves Similar from working the numbers out again each time, and it
lets the command-line tool `semantra` search the same vault while Obsidian is closed.

- **What it holds:** numbers worked out from your notes, a "vector" for each note's text and one for
  each passage of it. It holds no note text, no titles and no file paths. Vectors can partly reveal the
  text they came from, so treat the folder like your notes.
- **How big:** about 3 MB for every 1,000 notes.
- **When it is made:** only once Similar is on, and only when Semantra first saves. If you say no, or
  turn Similar off, Semantra reads nothing from the folder, writes nothing to it and makes none.
- **Not synced and not committed:** Obsidian Sync skips folders that begin with a dot, and the folder
  holds a `.gitignore` that keeps everything in it out of git. Each computer works its own numbers out
  once.
- **You may delete it** whenever you like. Semantra works the numbers out again. **Remove the
  downloads** in the settings leaves it, because the command-line tool uses it too.

## Requirements

Obsidian 1.10 or later, desktop only. Similar, if you turn it on, needs about 160 MB of free space in
Obsidian's browser storage, about 3 MB in your vault for every 1,000 notes, and a network connection
the first time.

## For developers

This repository holds the plugin (`packages/obsidian-plugin`), the app it runs (`packages/web`), the
shared graph code (`packages/core`) and the `semantra` command line (`packages/cli`).

```sh
pnpm install
pnpm build      # the plugin's release files, in packages/obsidian-plugin/dist/public/
pnpm test
```

Bug reports and ideas are welcome as [issues](https://github.com/DanAmador/semantra/issues); see
[CONTRIBUTING.md](CONTRIBUTING.md). Semantra is licensed under the
[GNU Affero General Public License v3.0](LICENSE).
