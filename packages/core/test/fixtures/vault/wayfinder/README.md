# Wayfinder, local

The wayfinder maps for the community garden live here as markdown, **not** on GitHub, since 2026-03-01. The GitHub issues that came before stay as history; each file names its GitHub number.

## Layout

- One folder per map: `wayfinder/<effort>/`.
- The map is `wayfinder/<effort>/map.md`: Destination, Notes, Decisions so far, Not yet specified, Out of scope.
- One file per ticket: `wayfinder/<effort>/issues/<NNN>-<slug>.md`.
  - Tickets moved from GitHub keep their **GitHub number** as NNN, so every `#NNN` already written in a body still points at the right file.
  - **New tickets continue from the highest number in the folder**, and those numbers are local only: they never exist on GitHub.

## A ticket file

```
# <title>

Status: open | claimed | resolved | out-of-scope
Type: research | prototype | grilling | task
Blocked by: 610, 611          (omit when nothing blocks it)
GitHub: <url>                 (moved tickets only)

<the question and everything the body says>

## Answer                     (appended when resolved)

## Comments                   (conversation, newest last)
```

## Operations

- **Frontier:** files in `issues/` with `Status: open` whose every `Blocked by` file says `resolved`. The first in the map's order wins, otherwise the lowest number.
- **Claim:** set `Status: claimed` and save before any work. A claimed ticket is someone's.
- **Resolve:**
  1. append the answer under `## Answer` (commits, what was measured, what was not verified, choices made with nobody to ask);
  2. set `Status: resolved`;
  3. add one line under the map's `## Decisions so far`: `- [<title>](issues/<file>): <gist>, \`<commit>\``.
- **Out of scope:** set `Status: out-of-scope`, and add one line under the map's `## Out of scope`.
- **Create:** write a new file with the next free number, then add it to the map's order if it has one. Wire `Blocked by` as a second pass.
- Links between files are relative markdown links (`issues/612-....md`), which Obsidian renders and agents can follow.
