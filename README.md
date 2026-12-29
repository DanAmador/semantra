# Semantra

A playground for connected data, inside Obsidian. If your data has things and links between them, Semantra draws it as a graph, and you decide what shapes it. Start with your notes, then add anything else.

![A made-up vault in Semantra. Each folder is a colored region, and the panel on the right changes how strongly links pull.](https://raw.githubusercontent.com/DanAmador/semantra/main/docs/media/physics.png)

[Install it from Obsidian's plugin store](https://community.obsidian.md/plugins/semantra), then run `Semantra: Open` from the command palette. Free, open source, no account. Desktop only, Obsidian 1.13 or later.

## How it differs from other graph views

Most graph views draw the links in your notes and stop there. In Semantra you set the rules, and the graph rearranges itself.

- **Any data with links.** Open your vault, a JSON file, RDF or OWL data, a GitHub repository or facts from Wikidata. They all land in the same graph.
- **Your own physics.** Links pull and dots push. Change how strongly, or switch the layout to clusters, rings or a tree.
- **Magnets for meaning.** Name a topic, and the things about it move toward it, even if they share no links or words. This is optional and runs on your computer.
- **Groups you can fold.** Group by folder, type or another property. Fold a group into one dot, and open it when you need the detail.
- **A path between two things.** Pick two and see the links that connect them.

![A made-up vault pulled toward six topic magnets. Notes about a topic sit close to it.](https://raw.githubusercontent.com/DanAmador/semantra/main/docs/media/topic-magnets.png)

## Your data stays on your computer

Semantra reads your notes and files and does not edit them. It never uploads them, and it collects no telemetry. It goes online for four things:

- topic magnets and similar notes, which need one download of about 160 MB after you say yes
- letters the built-in font lacks, such as some scripts and emoji
- Wikidata and Wikipedia, when you use Wikidata
- GitHub, or a data address you type, when you import from it

[Privacy and access](https://github.com/DanAmador/semantra/blob/main/docs/privacy.md) lists each address, the files Semantra writes, and how it uses the clipboard.

## Help and code

Report a bug or suggest an idea in [issues](https://github.com/DanAmador/semantra/issues). To build Semantra yourself, see [CONTRIBUTING.md](https://github.com/DanAmador/semantra/blob/main/CONTRIBUTING.md). License: [AGPL-3.0](https://github.com/DanAmador/semantra/blob/main/LICENSE).
