import { buildCommandDocuments } from "./commandIndex";
import { isPathText, parsePathStatement, type PathStatement } from "./parsePath";
import type { CommandSearchDocument, QueryTextContext } from "./queryTextTypes";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import {
  pathProposal,
  resolveRemoteHost,
  type RemoteHost,
} from "@/entities/query/lib/remoteHost";
import { byId, pathStopSources, pathThrough, type PathSource } from "@/entities/query/model/derivedQuery";
import type { ResolvedEntity } from "@/entities/query/model/remoteQuery";

/**
 * One path verb (ticket semantra/load-by-query/262). `path A to B` looks among what the Scene draws
 * first; when the Scene holds no route between the ends (or an end is not drawn yet) and an
 * attached source can find paths, the same words ask that source, which brings in only the route's
 * nodes. `fetch path A to B [intent "…"]` is kept as another way to say "ask the source".
 *
 * Only the plain two-ended form can go to a source: a `via` stop, `avoiding`, `within`, `all
 * routes`, `among`, an action word or effectors after it are the Scene path's own grammar.
 */

/** One end of a path as the words name it: its text, and the drawn node it named, if any. */
export interface PathEnd {
  text: string;
  /** A Scene node the end resolved to; a source resolves the text otherwise. */
  entity?: ResolvedEntity;
}

export type PathVerbReading =
  /** A route among what is drawn: the Scene path statement (`parsePath.ts`). */
  | { kind: "scene"; path: PathStatement }
  /** Ask `host` for the route between the ends; `alias` when typed as `fetch path`. */
  | {
      kind: "fetch";
      host: RemoteHost;
      from: PathEnd;
      to: PathEnd;
      intent?: string;
      alias: boolean;
      /** Why the source is asked: the ends are drawn but not joined, or an end is not drawn. */
      reason: "no-route" | "not-drawn" | "alias";
    };

const FETCH_PATH_RE = /^fetch\s+path\s+(.+?)\s+to\s+(.+?)(?:\s+intent\s+"(.+)")?$/i;
const INTENT_RE = /\s+intent\s+"(.+)"$/i;
/** Words that make a path the Scene's own: more stops, options or a leading action. */
const SCENE_ONLY_RE = /(?:^|\s)(?:via|avoiding|within|among|all\s+routes?)(?:\s|$)|^\s*(?:label|highlight|dim|hide)\s*:?\s+path|\s\+\d|\[/i;
const PLAIN_PATH_RE = /^path\s+(.+?)\s+(?:to|→)\s+(.+?)$/i;

/** Whether the Scene draws a route for `path`; absent on the context means "trust the Scene". */
const sceneHasRoute = (context: QueryTextContext, path: PathSource): boolean =>
  context.sceneRoute ? context.sceneRoute(path) : true;

/** The Scene node a resolved stop names, when it is exactly one drawn node. */
const stopEntity = (context: QueryTextContext, path: PathSource | undefined, index: number): ResolvedEntity | undefined => {
  if (!path) return undefined;
  const stop = pathStopSources(path)[index];
  if (stop?.kind !== "byId" || stop.ids.length !== 1) return undefined;
  const id = stop.ids[0]!;
  const label = context.entities.find((entity) => entity.id === id)?.label ?? id;
  return { id, label };
};

/**
 * Read `path …` or `fetch path …` text. Null when the text is neither. A Scene reading carries the
 * statement; a fetch reading names the host and the two ends, each with the drawn node it named.
 */
export const readPathVerb = (
  text: string,
  context: QueryTextContext,
  /** The Scene's search documents, when the caller built them already; built here only for a path. */
  docs?: CommandSearchDocument[]
): PathVerbReading | null => {
  const input = text.trim();
  const alias = FETCH_PATH_RE.exec(input);
  if (alias) {
    const host = resolveRemoteHost(context.dataSources ?? [], "path", { activeSourceId: context.activeSourceId });
    if (!host) return null;
    return {
      kind: "fetch",
      host,
      from: { text: alias[1]!.trim() },
      to: { text: alias[2]!.trim() },
      ...(alias[3] ? { intent: alias[3] } : {}),
      alias: true,
      reason: "alias",
    };
  }
  if (!isPathText(input)) return null;

  // An intent is a source's word only (a scorer ranks each step): the Scene grammar never reads it.
  const intent = INTENT_RE.exec(input)?.[1];
  const words = intent ? input.replace(INTENT_RE, "") : input;
  const path = parsePathStatement(words, docs ?? buildCommandDocuments(context), context);
  const scene = { kind: "scene" as const, path };

  const plain = PLAIN_PATH_RE.exec(words);
  if (!plain || SCENE_ONLY_RE.test(words)) return scene;
  const host = resolveRemoteHost(context.dataSources ?? [], "path", { activeSourceId: context.activeSourceId });
  if (!host) return scene;

  const { statement } = path;
  const source = statement.source?.kind === "path" ? statement.source : undefined;
  // A stop the Scene only guessed at (a fuzzy name) is not drawn: the source reads the words.
  const drawn = !statement.disabled && source !== undefined && statement.resolution !== "fuzzy";
  if (drawn && !intent && sceneHasRoute(context, source)) return scene;

  const from = drawn ? stopEntity(context, source, 0) : undefined;
  const to = drawn ? stopEntity(context, source, 1) : undefined;
  return {
    kind: "fetch",
    host,
    from: { text: plain[1]!.trim(), ...(from ? { entity: from } : {}) },
    to: { text: plain[2]!.trim(), ...(to ? { entity: to } : {}) },
    ...(intent ? { intent } : {}),
    alias: false,
    reason: drawn ? "no-route" : "not-drawn",
  };
};

/** An end the composer picked: a drawn node (`graph`) or a hit from the bound source. */
export interface PickedEnd {
  id: string;
  label: string;
  origin: "graph" | "connector";
}

/**
 * The command a composed path runs, by the same rule as the typed verb: every end drawn, no focus
 * phrase, and a route among what is drawn → the Scene path; else the bound source finds it.
 * Null when neither can run (no ends, or no source that finds paths).
 */
export const pathCommandForEnds = (
  ends: { from: readonly PickedEnd[]; to: readonly PickedEnd[]; intent?: string },
  context: Pick<QueryTextContext, "sceneRoute">,
  /** The bound source that finds the route when the Scene has none. */
  host: RemoteHost | null
): { command: QueryCommand; where: "scene" | "source" } | null => {
  const { from, to } = ends;
  if (from.length === 0 || to.length === 0) return null;
  const intent = ends.intent?.trim() ?? "";
  const allDrawn = [...from, ...to].every((end) => end.origin === "graph");
  if (allDrawn && !intent) {
    const source = pathThrough([byId(from.map((end) => end.id)), byId(to.map((end) => end.id))]);
    if (!context.sceneRoute || context.sceneRoute(source)) {
      const names = (list: readonly PickedEnd[]) => list.map((end) => end.label).join(" and ");
      return {
        where: "scene",
        command: {
          family: "traversal",
          kind: "applyEffect",
          source,
          effectors: [],
          action: "highlight",
          label: `path ${names(from)} to ${names(to)}`,
        },
      };
    }
  }
  if (!host) return null;
  return {
    where: "source",
    command: {
      family: "remote",
      proposal: pathProposal(host, {
        sources: from.map((end) => ({ id: end.id, label: end.label })),
        targets: to.map((end) => ({ id: end.id, label: end.label })),
        intent,
      }),
    },
  };
};
