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

Free, open source, and it works without an account. Desktop only, Obsidian 1.13 or later.

## What it does

- **Shows your vault as a graph.** Run `Semantra: Open` from the command palette. Notes, folders, tags and links, laid out in a pane that takes your
  theme and follows the note you have open. It sits beside Obsidian's own graph view and does not
  replace it.
- **Opens notes where you are.** Open any note from a node's Inspect menu or the Inspector, or hold
  Cmd and hover a node to preview it.
- **Shows just the part you are working on.** Choose Show in Semantra on a file or folder, drag a
  folder onto the graph, or run Show the open note to see its neighbours.
- **Finds similar notes by meaning (optional).** Similar finds notes that mean the same thing, not only
  notes that share words. It runs on your computer and is off until you say yes.
- **Brings in Wikidata when you ask.** Search Wikidata from the pane to put public facts about people,
  places and ideas in the same graph as your notes.

## Your notes stay on your computer

Semantra runs inside Obsidian and reads your vault there. Nothing about your vault is uploaded. There
is no account, no sign-in and nothing saved online, and the plugin collects no telemetry.

The plugin uses the network only for these, and never sends your notes:

- **Similar's one-time download**, if you say yes to it: the model files from Hugging Face
  (`huggingface.co`), and one runtime file (WebAssembly) from jsDelivr (`cdn.jsdelivr.net`) at a
  version pinned in the plugin. The details are below.
- **Letters the built-in font lacks.** When a label in the graph uses a character the plugin's font
  does not have (some scripts, symbols or emoji), the font data for it comes from jsDelivr
  (`cdn.jsdelivr.net`). This happens by itself, only for those characters.
- **Wikidata** (`www.wikidata.org`, `query.wikidata.org`), when you search or load from it.
- **GitHub** (`api.github.com`), when you import a repository, and a SPARQL address, only one you
  type yourself.

The privacy policy is at https://graph.drevolan.com/privacy and the Impressum at
https://graph.drevolan.com/impressum.

### What Semantra can access

- **Your vault:** it sees every file's path and reads your notes, canvases and bookmarks to draw the graph. It does not edit them. Other files are read only if you pick or drop them in, and an export saves a new one.
- **Your disk:** for speed it reads notes and canvases straight from the vault's folder. With Similar on, it also reads and writes `.semantra/` there, where a marker holds this computer's name while Similar works.
- **Your clipboard:** it writes to it when you press a copy button, such as for a link or a query. It does not read it.
- **Browser storage:** layouts, settings and imported data are kept in storage on this computer, and so are Similar's downloads. A few plugin settings are saved in the plugin's own folder.

## Similar: find notes by meaning (optional download)

Similar is off until you say yes. The first time Semantra needs it, a dialog asks once. If you answer
"Not now", Semantra works exactly as it does without Similar, and nothing is downloaded.

If you say yes, Semantra downloads, once:

| What | Size | From |
| --- | --- | --- |
| ONNX Runtime, the WebAssembly engine the model runs on | about 27 MB | `https://cdn.jsdelivr.net/npm/onnxruntime-web@...` (jsDelivr, the public npm CDN) |
| The language model `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (8-bit) | about 135 MB | `https://huggingface.co/` (Hugging Face), fetched by the model library the first time Similar runs |

- **No code is downloaded.** The script that runs Similar in the background is part of the plugin's
  `main.js`. `main.js` carries no model and no runtime: it carries the address, the size and the
  SHA-256 hash of the runtime and checks the download against that hash, so a file that does not match
  is not kept and not run.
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

Obsidian 1.13 or later, desktop only (version 0.1.0 supports Obsidian 1.10). Similar, if you turn it on, needs about 160 MB of free space in
Obsidian's browser storage, about 3 MB in your vault for every 1,000 notes, and a network connection
the first time.

## For developers

This repository holds the plugin (`packages/obsidian-plugin`), the app it runs (`packages/web`), the
shared graph code (`packages/core`) and the `semantra` command line (`packages/cli`).

```sh
pnpm install
pnpm build      # the plugin's release files, in packages/obsidian-plugin/dist/public/
pnpm test
pnpm e2e:obsidian                    # opens a separate Obsidian on a throwaway vault and checks the plugin
pnpm e2e:obsidian --edition=public   # the same, on the store build
pnpm e2e:browser --edition=public    # the same checks without Obsidian, in Chrome with no window
pnpm serve:obsidian --edition=public # the page those checks use, at http://localhost:5180
```

`e2e:browser` runs the plugin's built files on a stand-in for Obsidian (`packages/obsidian-e2e/browser`). Add
`--reloads` for the checks that reload the page on 5,000 notes, which take over 2 GB of memory. It cannot show what Obsidian
itself does, such as its Escape key, its index or its restart, so run `e2e:obsidian` before a release.

The first `e2e:obsidian` downloads Obsidian, about 650 MB, into your system's cache folder. Set
`SEMANTRA_OWNER_VAULT` to your own vault's folder and a run that would touch it is refused.

Bug reports and ideas are welcome as [issues](https://github.com/DanAmador/semantra/issues); see
[CONTRIBUTING.md](CONTRIBUTING.md). Semantra is licensed under the
[GNU Affero General Public License v3.0](LICENSE).
