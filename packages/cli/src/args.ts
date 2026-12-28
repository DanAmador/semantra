import { OBSIDIAN_FOLDER, type VaultRelation } from "@semantra/core";

/**
 * The command line: `semantra search "<query>"`, `index`, `related "<note>"`, `links "<note>"` and
 * `tag "<tag>"`, each with `[--vault <path>] [--json] [--text]`, and the options of its own (`--limit`,
 * `--wait`, `--relation`, `--direction`, `--exact`). Parsed by hand: the CLI has no runtime
 * dependencies, so a plain install pulls nothing else in.
 */

export const DEFAULT_LIMIT = 10;

/** Which way a link points from the note named: `out` is a link the note makes, `in` one made to it. */
export type Direction = "in" | "out" | "both";

export type Command =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "search"; query: string; options: CommonOptions & { limit: number } }
  | { kind: "index"; options: CommonOptions }
  | { kind: "related"; note: string; options: CommonOptions & { limit: number } }
  | { kind: "links"; note: string; options: CommonOptions & { relations: VaultRelation[]; direction: Direction } }
  | { kind: "tag"; tag: string; options: CommonOptions & { exact: boolean } }
  | { kind: "error"; message: string };

export interface CommonOptions {
  /** The folder given to `--vault`, or the working directory when none was. */
  vault: string | undefined;
  /** `true` forces JSON, `false` forces text, `undefined` picks by whether stdout is a terminal. */
  json: boolean | undefined;
  /** Wait for another writer's pass to finish instead of answering with what the index holds. */
  wait: boolean;
}

/** Every relation of the vault's graph. A `Record` over the type, so a relation added to core fails the typecheck until it is named here. */
const RELATION_SET: Record<VaultRelation, true> = {
  contains: true,
  links_to: true,
  links_to_block: true,
  embeds: true,
  refers_to: true,
  blocked_by: true,
  up: true,
  related: true,
  property: true,
  tagged: true,
  on_canvas: true,
  canvas_edge: true,
  bookmarked: true,
};

/** The relations `--relation` takes, in the order a `links` answer lists them. */
export const RELATIONS = Object.keys(RELATION_SET) as VaultRelation[];

const DIRECTIONS: readonly Direction[] = ["in", "out", "both"];

const VERBS = new Set(["search", "index", "related", "links", "tag"]);

/** The value of a `--name value` or `--name=value` flag, taking the next argument in the first form. */
const takeValue = (flag: string, inline: string | undefined, rest: string[]): string | { error: string } => {
  if (inline !== undefined) return inline;
  const next = rest.shift();
  return next === undefined || (next.startsWith("--") && next.length > 2) ? { error: `${flag} needs a value.` } : next;
};

/** What each verb's words are, for the sentence that says one is missing. */
const WORDS_OF: Record<"search" | "related" | "links" | "tag", { name: string; example: string }> = {
  search: { name: "a query", example: 'semantra search "how do maps resolve tickets" --vault <path>' },
  related: { name: "a note", example: 'semantra related "wayfinder/README" --vault <path>' },
  links: { name: "a note", example: 'semantra links "wayfinder/README" --vault <path>' },
  tag: { name: "a tag", example: "semantra tag homestudio --vault <path>" },
};

export const parseArgs = (argv: readonly string[]): Command => {
  const rest = [...argv];
  const first = rest[0];
  if (first === undefined || first === "--help" || first === "-h" || first === "help") return { kind: "help" };
  if (first === "--version" || first === "-v" || first === "version") return { kind: "version" };
  if (!VERBS.has(first)) return { kind: "error", message: `Unknown command "${first}". The commands are search, index, related, links and tag.` };
  rest.shift();

  const options: CommonOptions & { limit: number } = { vault: undefined, json: undefined, wait: false, limit: DEFAULT_LIMIT };
  const relations: VaultRelation[] = [];
  let direction: Direction | undefined;
  let exact = false;
  const words: string[] = [];
  while (rest.length > 0) {
    const arg = rest.shift()!;
    if (arg === "--help" || arg === "-h") return { kind: "help" };
    if (arg === "--") {
      words.push(...rest.splice(0));
      break;
    }
    if (!arg.startsWith("--") || arg.length === 2) {
      words.push(arg);
      continue;
    }
    const [flag, inline] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    switch (flag) {
      case "--json":
        options.json = true;
        break;
      case "--text":
        options.json = false;
        break;
      case "--wait":
        options.wait = true;
        break;
      case "--exact":
        if (first !== "tag") return { kind: "error", message: `--exact belongs to semantra tag, not semantra ${first}.` };
        exact = true;
        break;
      case "--vault": {
        const value = takeValue(flag, inline, rest);
        if (typeof value !== "string") return { kind: "error", message: value.error };
        options.vault = value;
        break;
      }
      case "--limit": {
        const value = takeValue(flag, inline, rest);
        if (typeof value !== "string") return { kind: "error", message: value.error };
        const limit = Number(value);
        if (!Number.isInteger(limit) || limit < 1) return { kind: "error", message: `--limit needs a whole number of at least 1, not "${value}".` };
        options.limit = limit;
        break;
      }
      case "--relation": {
        if (first !== "links") return { kind: "error", message: `--relation belongs to semantra links, not semantra ${first}.` };
        const value = takeValue(flag, inline, rest);
        if (typeof value !== "string") return { kind: "error", message: value.error };
        // Repeat the flag, or list several with commas.
        for (const name of value.split(",").map((part) => part.trim()).filter((part) => part !== "")) {
          if (!(RELATIONS as readonly string[]).includes(name)) {
            return { kind: "error", message: `Unknown relation "${name}". The relations are ${RELATIONS.join(", ")}.` };
          }
          if (!relations.includes(name as VaultRelation)) relations.push(name as VaultRelation);
        }
        break;
      }
      case "--direction": {
        if (first !== "links") return { kind: "error", message: `--direction belongs to semantra links, not semantra ${first}.` };
        const value = takeValue(flag, inline, rest);
        if (typeof value !== "string") return { kind: "error", message: value.error };
        if (!(DIRECTIONS as readonly string[]).includes(value)) return { kind: "error", message: `--direction is one of in, out or both, not "${value}".` };
        direction = value as Direction;
        break;
      }
      default:
        return { kind: "error", message: `Unknown option ${flag}.` };
    }
  }

  const { limit: _limit, ...common } = options;
  if (first === "index") {
    if (words.length > 0) return { kind: "error", message: `semantra index takes no query, only options. Did you mean semantra search "${words.join(" ")}"?` };
    return { kind: "index", options: common };
  }
  const text = words.join(" ").trim();
  const wanted = WORDS_OF[first as keyof typeof WORDS_OF];
  if (text === "") return { kind: "error", message: `semantra ${first} needs ${wanted.name}: ${wanted.example}` };
  switch (first) {
    case "related":
      return { kind: "related", note: text, options };
    case "links":
      return { kind: "links", note: text, options: { ...common, relations, direction: direction ?? "both" } };
    case "tag":
      return { kind: "tag", tag: text, options: { ...common, exact } };
    default:
      return { kind: "search", query: text, options };
  }
};

/** `--help`. The JSON shapes are part of the contract: sb and agent harnesses read them. No em dashes in it. */
export const HELP = `semantra: search a vault of notes by meaning and read its graph, with Obsidian closed.

Usage
  semantra search "<query>" [--vault <path>] [--limit N] [--json] [--text] [--wait]
  semantra index [--vault <path>] [--json] [--text] [--wait]
  semantra related "<note>" [--vault <path>] [--limit N] [--json] [--text] [--wait]
  semantra links "<note>" [--relation R]... [--direction in|out|both] [--vault <path>] [--json] [--text]
  semantra tag "<tag>" [--exact] [--vault <path>] [--json] [--text]

search   Finds the notes closest in meaning to the query, ranked with their words too (cosine fused with
         BM25), and the passage of each that matches.
         Notes whose text changed since the last run are embedded first; unchanged notes are not,
         so the first run on a vault takes minutes and later runs take seconds.
         Example: semantra search "how do maps resolve tickets" --vault ~/Notes
index    The same refresh with no query: embeds what is missing, so the first search is quick.
         Example: semantra index --vault ~/Notes
related  The notes closest in meaning to one note, by cosine alone (a note has no words to match), never
         the note itself. Refreshes the index as search does.
         Example: semantra related "wayfinder/README" --vault ~/Notes --limit 5
links    The note's neighbours in the vault's graph, in and out, with the relation of each. Reads the
         notes only: no model, no index, an answer in well under a second.
         Example: semantra links "029 semantra search" --relation blocked_by --relation tagged
tag      The notes tagged with a tag, and with any tag nested under it. Reads the notes only.
         Example: semantra tag homestudio --vault ~/Notes

Naming a note (related, links)
  The vault path ("wayfinder/README.md"), the path without ".md", or a file name alone ("README"),
  which is matched without regard to case and must name one note. A name that is unknown or names
  several exits 2 and lists up to 10 candidates on stderr and, in JSON, as { "error", "candidates" }.

Options
  --vault <path>  The vault folder. A subfolder walks up to the nearest folder that holds ${OBSIDIAN_FOLDER}.
                  Default: the current folder, the same way.
  --limit N       The most hits to return, best first. Default ${DEFAULT_LIMIT}. (search, related)
  --relation R    links only: keep this relation. Repeat the flag, or separate with commas.
                  One of ${RELATIONS.join(", ")}.
  --direction D   links only: in (links made to the note), out (links the note makes) or both. Default both.
  --exact         tag only: leave out the notes that carry a nested tag, such as homestudio/audio.
  --json          Print JSON. This is the default when stdout is not a terminal.
  --text          Print readable text, even when stdout is not a terminal.
  --wait          When another Semantra (the Obsidian plugin or another command) is embedding this vault,
                  wait for it to finish. Without it, answer at once from what the index holds.
                  (search, index, related)
  --help, --version

JSON (stdout; progress and warnings go to stderr)
  semantra search
  {
    "query": "how do maps resolve tickets",
    "vault": "/path/to/vault",
    "hits": [
      {
        "path": "wayfinder/README.md",      the note, relative to the vault, with forward slashes
        "score": 0.72,                       0 to 1: the fused rank in deviations above the mean; hits are sorted by this
        "cosine": 0.58,                      the note's cosine to the query
        "passage": { "index": 1, "cosine": 0.61, "text": "..." }   the best passage of the note
      }
    ],
    "pending": 0,                            notes with no vector yet: above 0 while another writer is embedding, or after a stop
    "notes": 665,                            notes in the vault that can be embedded
    "embedded": 0,                           notes this run embedded
    "failed": 0                              notes the model could not embed
  }
  semantra index prints { "vault", "notes", "embedded", "pending", "failed" }.

  semantra related prints { "note", "vault", "hits", "pending", "notes", "embedded", "failed" }:
    "note" is the note's path, and each hit is { "path", "score", "cosine" } as in search, with no passage.

  semantra links prints { "note", "vault", "links" }, each link
    { "path": "wayfinder/README.md", "label": "Wayfinder", "kind": "note", "relation": "links_to", "direction": "out" }
    A tag neighbour keeps its id as the path ("tag:project/semantra") and has the kind "tag".
    Sorted out before in, then by relation, then by path.

  semantra tag prints { "tag", "vault", "notes", "nested" }, each note
    { "path": "kitchen/Soup.md", "label": "Soup", "tags": ["recipes/soup"] }
    "tags" are the tags of the note that matched; "nested" are the tags found under the one asked for.
    The tag is written "x", "#x" or "tag:x" and matched without regard to case.

The index is .semantra/vectors-<id>.json in the vault, shared with the Obsidian plugin. It holds numbers
worked out from the notes, not their text, and may be deleted. The model (135 MB) downloads once into
$XDG_CACHE_HOME/semantra, or ~/.cache/semantra.
`;

export const VERSION = "0.1.0";
