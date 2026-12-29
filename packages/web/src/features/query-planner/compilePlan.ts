import type { Plan, PlanGroupKey, PlanStep, Selector, StepDiagnostic } from "@semantra/core/api";

import { compileRanking, compileRead, compileRoutes, findRankNode, membersOf, type PlannerRankSource, type RankedAnswer } from "./compileRank";
import { spokenName, wordsOf, type PlannerNode } from "./sceneDigest";

import { groupHideCommand, groupHighlightCommand } from "@/entities/query/command/groupEffects";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { resolveEntityFromFetcher } from "@/entities/query/command/text/entityRef";
import { pathCommandForEnds, type PickedEnd } from "@/entities/query/command/text/pathVerb";
import type { CommandGroup, QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import type { RemoteHost } from "@/entities/query/lib/remoteHost";
import { all, byId, byKind, derive, filter, neighbors, pathThrough, type Source } from "@/entities/query/model/derivedQuery";
import { groupingAlgorithmNamed, groupingAlgorithmWord, type GroupingKey } from "@/entities/query/model/grouping";
import { readField, timelineThresholds } from "@/entities/query/model/orderSteps";
import type { ResolvedEntity } from "@/entities/query/model/remoteQuery";
import type { OrderedTimelineSpec } from "@/features/scene/sequence/orderedTimeline";

/**
 * A plan, compiled into what the app runs (spec "Compiler"): each step into query commands, or a
 * Timeline to build. Pure. A step that cannot compile gives a diagnostic in plain words instead;
 * the other steps still compile, so the card can run what it can and the planner can repair the
 * rest. Nothing goes through command text: the parser stays the authority for what people type.
 */

export interface PlanCompileContext {
  nodes: readonly PlannerNode[];
  kinds: readonly string[];
  fields: readonly string[];
  relations: readonly string[];
  selectedNodeIds: readonly string[];
  groups: readonly CommandGroup[];
  /** Whether the Scene draws a route for a path; absent trusts the Scene. */
  sceneRoute?: QueryTextContext["sceneRoute"];
  /** The attached source that finds a route the Scene does not draw. */
  pathHost?: RemoteHost | null;
  /** Path ends the Scene does not hold, as `pathHost` named them, by the plan's label (`withSourceEnds`). */
  sourceEnds?: ReadonlyMap<string, ResolvedEntity>;
  /** The graphs a `rank` step may order, tried in turn: the attached Dataset whole, then the Scene. */
  rankSources?: readonly PlannerRankSource[];
  /** The question, whose own words are searched for beside the plan's. */
  prompt?: string;
  /** The nodes the last answer was about. */
  earlierNodeIds?: readonly string[];
}

export type CompiledStep =
  | { index: number; summary: string; kind: "commands"; commands: QueryCommand[]; /** What a `rank` step found. */ ranked?: RankedAnswer }
  | {
      index: number;
      summary: string;
      kind: "timeline";
      /** A Grouping to add first, when the step arranges its Blocks. */
      commands: QueryCommand[];
      timeline: Omit<OrderedTimelineSpec, "id">;
    };

export interface CompiledPlan {
  steps: CompiledStep[];
  diagnostics: StepDiagnostic[];
}

class StepError extends Error {}

const fail = (message: string): never => {
  throw new StepError(message);
};

const KIND_FIELD = "kind";
const MAX_ENTITY_MATCHES = 50;

interface Compiled {
  source: Source;
  summary: string;
}

const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

const canonical = (names: readonly string[], name: string | undefined, what: string): string => {
  if (!name) return fail(`It names no ${what}.`);
  return names.find((known) => sameName(known, name)) ?? fail(`This Scene has no ${what} named "${name}".`);
};

const findGroup = (context: PlanCompileContext, selector: Selector): CommandGroup => {
  if (!selector.group) return fail("It names no Group.");
  const matches = context.groups.filter(
    (group) => sameName(group.name, selector.group!) && (!selector.grouping || group.groupingQueryId === selector.grouping)
  );
  return matches[0] ?? fail(`No Group named "${selector.group}" is shown.`);
};

const children = (selector: Selector, min: number, max: number): Selector[] => {
  const of = selector.of ?? [];
  if (of.length < min || of.length > max) {
    return fail(min === max ? `"${selector.op}" takes one selector.` : `"${selector.op}" takes two or more selectors.`);
  }
  return of;
};

/** The drawn nodes an entity selector names: the one with its id, else every one with its name. */
const sceneNodesFor = (context: PlanCompileContext, selector: Selector): readonly PlannerNode[] => {
  const byItsId = selector.id ? context.nodes.find((node) => node.id === selector.id) : undefined;
  if (byItsId) return [byItsId];
  if (!selector.label) return [];
  return context.nodes
    .filter((node) => !!node.label && sameName(node.label, selector.label!))
    .slice(0, MAX_ENTITY_MATCHES);
};

const compileSelector = (context: PlanCompileContext, selector: Selector): Compiled => {
  switch (selector.op) {
    case "all":
      return { source: all(), summary: "everything" };
    case "selected":
      if (context.selectedNodeIds.length === 0) return fail("Nothing is selected.");
      return { source: byId(context.selectedNodeIds), summary: "the selection" };
    case "kind": {
      const kind = canonical(context.kinds, selector.kind, "kind");
      return { source: byKind(kind), summary: `${kind} nodes` };
    }
    case "entity": {
      const matches = sceneNodesFor(context, selector);
      const [first] = matches;
      if (!first) return fail(selector.label ? `No node is named "${selector.label}".` : "It names no node.");
      const label = selector.id === first.id ? (first.label ?? selector.label ?? first.id) : selector.label;
      return { source: byId(matches.map((node) => node.id)), summary: `"${label}"` };
    }
    case "group": {
      const group = findGroup(context, selector);
      return { source: byId(group.memberIds), summary: `the Group ${group.name}` };
    }
    case "where": {
      if (!selector.field) return fail("A condition names no field.");
      if (selector.value === undefined) return fail(`The condition on ${selector.field} has no value.`);
      const cmp = selector.cmp ?? "=";
      if (sameName(selector.field, KIND_FIELD)) {
        const kind = canonical(context.kinds, selector.value, "kind");
        return cmp === "!="
          ? { source: { kind: "not", source: byKind(kind) }, summary: `nodes that are not ${kind}` }
          : { source: byKind(kind), summary: `${kind} nodes` };
      }
      const field = canonical(context.fields, selector.field, "field");
      return {
        source: derive(all(), [filter(field, cmp, selector.value)]),
        summary: `${field} ${cmp === "~" ? "contains" : cmp} ${selector.value}`,
      };
    }
    case "neighbors": {
      const [inner] = children(selector, 1, 1);
      const compiled = compileSelector(context, inner);
      return { source: derive(compiled.source, [neighbors(1, "both")]), summary: `${compiled.summary} and what links to it` };
    }
    case "not": {
      const [inner] = children(selector, 1, 1);
      const compiled = compileSelector(context, inner);
      return { source: { kind: "not", source: compiled.source }, summary: `everything except ${compiled.summary}` };
    }
    case "and":
    case "or": {
      const compiled = children(selector, 2, 8).map((child) => compileSelector(context, child));
      return {
        source: { kind: selector.op, sources: compiled.map((entry) => entry.source) },
        summary: compiled.map((entry) => entry.summary).join(selector.op === "and" ? " that are also " : " or "),
      };
    }
  }
};

const compileKey = (context: PlanCompileContext, key: PlanGroupKey): GroupingKey => {
  switch (key.by) {
    case "field":
      return { kind: "field", field: sameName(key.name, KIND_FIELD) ? KIND_FIELD : canonical(context.fields, key.name, "field") };
    case "relation":
      return { kind: "relation", relation: canonical(context.relations, key.name, "relation") };
    case "algorithm": {
      // The planner may say `communities` or the algorithm's own name, `louvain`; both are the one key.
      const algorithm = groupingAlgorithmNamed(key.name);
      return algorithm ? { kind: "algorithm", algorithm } : fail(`There is no way to group called "${key.name}".`);
    }
  }
};

const keyName = (key: GroupingKey): string =>
  key.kind === "field" ? key.field : key.kind === "relation" ? key.relation : key.kind === "algorithm" ? groupingAlgorithmWord(key.algorithm) : key.kind;

const groupingCommand = (context: PlanCompileContext, keys: readonly PlanGroupKey[] | undefined, scope: Selector | undefined) => {
  if (!keys || keys.length === 0) return fail("It names nothing to group by.");
  const compiledKeys = keys.map((key) => compileKey(context, key));
  const compiledScope = scope ? compileSelector(context, scope) : undefined;
  const command: QueryCommand = {
    family: "grouping",
    kind: "add",
    spec: { keys: compiledKeys, ...(compiledScope ? { scope: compiledScope.source } : {}) },
  };
  return {
    command,
    summary: `Group ${compiledScope ? `${compiledScope.summary} ` : ""}by ${compiledKeys.map(keyName).join(", then ")}`,
  };
};

const VERB_WORDS: Readonly<Record<string, string>> = {
  highlight: "Highlight",
  dim: "Dim",
  hide: "Hide",
  label: "Label",
  attract: "Pull together",
};

const timelineValues = (context: PlanCompileContext, field: string, scope: Selector | undefined): unknown[] => {
  // A kind scope narrows the values cheaply; any other scope keeps them all (a Block past the
  // scope's last value only shows no change).
  const kind = scope?.op === "kind" && scope.kind ? canonical(context.kinds, scope.kind, "kind") : undefined;
  const values: unknown[] = [];
  for (const node of context.nodes) {
    if (kind && node.type !== kind) continue;
    // Read as the step's hide filter reads it (`readField`), so a threshold and its filter meet one value.
    const value = readField(node as unknown as Readonly<Record<string, unknown>>, field);
    if (value !== undefined && value !== null) values.push(value);
  }
  return values;
};

const entityName = (selector: Selector | undefined): Selector =>
  selector?.op === "entity" && (selector.id || selector.label) ? selector : fail("This step needs a node named.");

const drawnEnd = (node: PlannerNode): PickedEnd => ({ id: node.id, label: node.label ?? node.id, origin: "graph" });

/** One end of a path: the drawn nodes it names, else the node the attached source knows by that name. */
const pathEnds = (context: PlanCompileContext, selector: Selector): PickedEnd[] => {
  const drawn = sceneNodesFor(context, selector);
  if (drawn.length > 0) return drawn.map(drawnEnd);
  const name = selector.label ?? selector.id!;
  const host = context.pathHost;
  if (!host) return fail(`The Scene has no node named "${name}", and no attached source can find paths.`);
  const found = context.sourceEnds?.get(name);
  return found
    ? [{ id: found.id, label: found.label, origin: "connector" }]
    : fail(`No node is named "${name}" in the Scene or in ${host.sourceName}.`);
};

const endNames = (ends: readonly PickedEnd[]) => [...new Set(ends.map((end) => end.label))].join(" and ");

const NOTES_READ = 10;

/**
 * An end of a path in the person's own words. A model may answer "stripe" with the whole name of one
 * note about it: a name the question never says is cut back to the words the two share.
 */
const saidEnd = (context: PlanCompileContext, end: Selector): Selector => {
  if (!context.prompt || !end.label || (end.id && context.earlierNodeIds?.includes(end.id))) return end;
  if (spokenName(context.prompt).includes(spokenName(end.label))) return end;
  const asked = new Set(wordsOf(spokenName(context.prompt)));
  const shared = wordsOf(spokenName(end.label)).filter((word) => asked.has(word));
  return shared.length > 0 ? { op: "entity", label: shared.join(" ") } : end;
};

const compilePath = (context: PlanCompileContext, step: PlanStep, index: number): CompiledStep => {
  const fromSelector = entityName(step.from);
  const toSelector = entityName(step.to);
  if (step.via) {
    // A stop in the middle is the Scene path's own grammar, as in the typed verb: no source is asked.
    const [from, via, to] = [fromSelector, entityName(step.via), toSelector].map((selector) => {
      const drawn = sceneNodesFor(context, selector);
      return drawn.length > 0
        ? drawn.map(drawnEnd)
        : fail(`A path with a stop in the middle only looks in the Scene, and no node there is named "${selector.label ?? selector.id}".`);
    }) as [PickedEnd[], PickedEnd[], PickedEnd[]];
    const label = `path ${endNames(from)} via ${endNames(via)} to ${endNames(to)}`;
    const source = pathThrough([from, via, to].map((ends) => byId(ends.map((end) => end.id))));
    return {
      index,
      kind: "commands",
      summary: `Path from "${endNames(from)}" through "${endNames(via)}" to "${endNames(to)}"`,
      commands: [{ family: "traversal", kind: "applyEffect", source, effectors: [], action: "highlight", label }],
    };
  }
  // The way that says most, over the whole Dataset; what follows is the shortest way, folders and tags included.
  const drawnIds = new Set(context.nodes.map((node) => node.id));
  for (const source of context.rankSources ?? []) {
    // Only text can find what a few words are about; without it the model's own pick is the better guess.
    const [start, end] = source.readsText?.() ? [saidEnd(context, fromSelector), saidEnd(context, toSelector)] : [fromSelector, toSelector];
    const found = compileRoutes(source, start, end, drawnIds, context.earlierNodeIds);
    if (found) return { index, kind: "commands", ...found };
    // Where notes were read, a way through a shared tag or folder says nothing: the notes about both do.
    if (!source.readsText?.()) continue;
    const [a, b] = [start, end].map(({ label, id }) => label ?? id!);
    const notes = source.search?.(`${a} ${b}`, NOTES_READ) ?? [];
    if (notes.length > 0) return { index, kind: "commands", ...compileRead(source, notes, `No chain of notes joins "${a}" and "${b}". Notes about them`, drawnIds) };
  }
  const from = pathEnds(context, fromSelector);
  const to = pathEnds(context, toSelector);
  const host = context.pathHost ?? null;
  const made = pathCommandForEnds({ from, to }, context.sceneRoute ? { sceneRoute: context.sceneRoute } : {}, host);
  if (!made) {
    return fail(`The Scene draws no route from "${endNames(from)}" to "${endNames(to)}", and no attached source can find paths.`);
  }
  const where = made.where === "source" ? `, found in ${host!.sourceName}` : "";
  return {
    index,
    kind: "commands",
    summary: `Path from "${endNames(from)}" to "${endNames(to)}"${where}`,
    commands: [made.command],
  };
};

/**
 * The context with the path ends the Scene does not hold looked up in the attached source, the way
 * the typed `path A to B` looks them up. Asked before compiling, so `compilePlan` stays pure.
 */
export const withSourceEnds = async (
  plan: Plan,
  context: PlanCompileContext,
  signal?: AbortSignal
): Promise<PlanCompileContext> => {
  const host = context.pathHost;
  if (!host?.connector.resolveEntities) return context;
  const names = new Set(
    plan.steps
      .filter((step) => step.step === "path" && !step.via)
      .flatMap((step) => [step.from, step.to])
      .flatMap((end) => (end && sceneNodesFor(context, end).length === 0 ? [end.label ?? end.id ?? ""] : []))
      .filter(Boolean)
  );
  if (names.size === 0) return context;
  const sourceEnds = new Map<string, ResolvedEntity>();
  await Promise.all(
    [...names].map(async (name) => {
      try {
        const found = await resolveEntityFromFetcher(
          (query) => host.connector.resolveEntities!({ query, sourceId: host.sourceId, ...(signal ? { signal } : {}) }),
          name
        );
        if (found) sourceEnds.set(name, found);
      } catch (error) {
        if (signal?.aborted) throw error;
        console.warn("Could not look up a path end", error);
      }
    })
  );
  return { ...context, sourceEnds };
};

interface RankScope {
  among: readonly string[];
  /** Read after what is ranked: "in sb-workflow". */
  within: string;
}

/** How many of the closest notes a ranking about a topic keeps to. */
const TOPIC_REACH = 100;

const aboutScope = ({ graph, search }: PlannerRankSource, words: string): RankScope | undefined => {
  const found = search?.(words, TOPIC_REACH) ?? [];
  return found.length > 0 ? { among: found.map((node) => graph.id(node)), within: `about ${words}` } : undefined;
};

/** What a `rank` step is kept to, or undefined for every node. */
const rankScope = (context: PlanCompileContext, scope: Selector | undefined, source: PlannerRankSource): RankScope | undefined => {
  switch (scope?.op) {
    case undefined:
    case "all":
      return undefined;
    case "selected":
      return context.selectedNodeIds.length > 0 ? { among: context.selectedNodeIds, within: "in the selection" } : fail("Nothing is selected.");
    case "group":
      return { among: findGroup(context, scope).memberIds, within: `in ${findGroup(context, scope).name}` };
    case "entity": {
      const node = findRankNode(source.graph, entityName(scope));
      if (node < 0) return fail(`No node is named "${scope.label ?? scope.id}".`);
      const name = source.graph.label(node);
      const members = membersOf(source, node);
      if (members) return { among: [...members.keys()].map((member) => source.graph.id(member)), within: `in ${name}` };
      return aboutScope(source, name) ?? fail(`"${name}" holds nothing to rank.`);
    }
    case "where": {
      const { cmp = "=", value } = scope;
      if (value === undefined) return fail(`The condition on ${scope.field} has no value.`);
      const field = canonical(context.fields, scope.field, "field");
      const { graph } = source;
      const wanted = value.toLowerCase();
      const holds = (held: unknown): boolean => {
        // A list holds a value when one of its items is it.
        if (Array.isArray(held)) return cmp === "!=" ? held.every(holds) : held.some(holds);
        if (typeof held !== "string" && typeof held !== "number" && typeof held !== "boolean") return cmp === "!=";
        const [text, numbers] = [String(held).toLowerCase(), [Number(held), Number(value)]];
        if (cmp === "=") return text === wanted;
        if (cmp === "!=") return text !== wanted;
        if (cmp === "~") return text.includes(wanted);
        const order = numbers.every(Number.isFinite) ? numbers[0] - numbers[1] : text.localeCompare(wanted);
        return cmp === ">" ? order > 0 : cmp === ">=" ? order >= 0 : cmp === "<" ? order < 0 : order <= 0;
      };
      const kept: string[] = [];
      for (let node = 0; node < graph.nodeCount; node += 1) if (holds(graph.property(node, field))) kept.push(graph.id(node));
      return kept.length > 0 ? { among: kept, within: `with ${field} ${cmp === "~" ? "containing" : cmp} ${value}` } : fail(`No node has ${field} ${cmp} ${value}.`);
    }
    default:
      return fail("A ranking can be kept to a kind, a folder or tag, a field's value, a Group or the selection.");
  }
};

const compileRank = (context: PlanCompileContext, step: PlanStep, index: number): CompiledStep => {
  const sources = context.rankSources ?? [];
  const known = [...new Set([...context.kinds, ...sources.flatMap((source) => source.kinds)])];
  const kind = step.kind ? canonical(known, step.kind, "kind") : undefined;
  const by = step.rankBy ?? "important";
  const countKind = by === "count" ? canonical(known, step.countKind, "kind to count") : undefined;
  const field = by === "field" ? canonical(context.fields, step.field, "field") : undefined;
  const relation = by === "linked" && step.relation ? canonical(context.relations, step.relation, "relation") : undefined;
  const root = step.restsOn;
  for (const source of sources) {
    const topic = step.about?.trim();
    const scope = topic ? (aboutScope(source, topic) ?? fail(`Nothing here is about ${topic}.`)) : rankScope(context, step.scope, source);
    if ([kind, countKind].some((name) => name && !source.kinds.includes(name))) continue;
    const restsOn = root ? findRankNode(source.graph, entityName(root)) : undefined;
    if (restsOn === -1) continue;
    const made = compileRanking(
      {
        source,
        by,
        ...(kind ? { kind } : {}),
        ...(countKind ? { countKind } : {}),
        ...(field ? { field } : {}),
        ...(relation ? { relation, ...(step.way ? { way: step.way } : {}) } : {}),
        ...(scope ?? {}),
        ...(restsOn === undefined ? {} : { restsOn }),
        ...(step.limit === undefined ? {} : { limit: step.limit }),
      },
      new Set(context.nodes.map((node) => node.id))
    );
    if (made) return { index, kind: "commands", ...made };
    if (root) return fail(`Nothing here says what "${source.graph.label(restsOn!)}" rests on.`);
  }
  return fail(root ? `No node is named "${root.label ?? root.id}".` : "Nothing here has a number to rank by.");
};

const compileReadStep = (context: PlanCompileContext, step: PlanStep, index: number): CompiledStep => {
  const drawnIds = new Set(context.nodes.map((node) => node.id));
  const about = step.about?.trim() ?? "";
  for (const source of context.rankSources ?? []) {
    const earlier = step.earlier ? (context.earlierNodeIds ?? []).map((id) => source.graph.indexOf(id)).filter((node) => node >= 0) : [];
    // The plan's words are counted twice: it leaves the filler out and adds the words the notes use.
    const searched = about ? (source.search?.(`${about} ${context.prompt ?? ""}`, NOTES_READ) ?? []) : [];
    const notes = [...new Set([...earlier, ...searched])].slice(0, NOTES_READ);
    if (notes.length > 0) {
      const title = step.earlier && earlier.length > 0 ? "The same notes again" : `Notes about ${about}`;
      return { index, kind: "commands", ...compileRead(source, notes, title, drawnIds) };
    }
  }
  return fail(about ? `No note here is about ${about}.` : "It names nothing to read about.");
};

const compileStep = (context: PlanCompileContext, step: PlanStep, index: number): CompiledStep => {
  switch (step.step) {
    case "effect": {
      if (!step.verb) return fail("It says nothing to do.");
      if (!step.target) return fail("It names no nodes to act on.");
      const verb = step.verb;
      if (step.target.op === "group" && (verb === "hide" || verb === "highlight")) {
        const group = findGroup(context, step.target);
        return {
          index,
          kind: "commands",
          summary: `${VERB_WORDS[verb]} the Group ${group.name}`,
          commands: [verb === "hide" ? groupHideCommand(group, true) : groupHighlightCommand(group)],
        };
      }
      const target = compileSelector(context, step.target);
      const summary = `${VERB_WORDS[verb]} ${target.summary}`;
      return {
        index,
        kind: "commands",
        summary,
        commands: [{ family: "traversal", kind: "applyEffect", source: target.source, effectors: [], action: verb, label: summary }],
      };
    }
    case "group": {
      const { command, summary } = groupingCommand(context, step.keys, step.scope);
      return { index, kind: "commands", summary, commands: [command] };
    }
    case "timeline": {
      const orderBy = canonical(context.fields, step.orderBy, "field");
      const scope = step.scope ? compileSelector(context, step.scope) : undefined;
      const { values, bucketed, labels } = timelineThresholds(timelineValues(context, orderBy, step.scope));
      if (values.length === 0) return fail(`No node has a value for ${orderBy}.`);
      const grouping = step.keys && step.keys.length > 0 ? groupingCommand(context, step.keys, step.scope) : undefined;
      const title = step.title?.trim() || `By ${orderBy}`;
      return {
        index,
        kind: "timeline",
        summary: `Timeline "${title}": ${values.length} Blocks by ${orderBy}${scope ? ` over ${scope.summary}` : ""}${grouping ? `, ${grouping.summary.toLowerCase()}` : ""}`,
        commands: grouping ? [grouping.command] : [],
        timeline: { title, orderBy, values, bucketed, ...(labels ? { labels } : {}), ...(scope ? { scope: scope.source } : {}) },
      };
    }
    case "path":
      return compilePath(context, step, index);
    case "rank":
      return compileRank(context, step, index);
    case "read":
      return compileReadStep(context, step, index);
  }
};

export const compilePlan = (plan: Plan, context: PlanCompileContext): CompiledPlan => {
  const steps: CompiledStep[] = [];
  const diagnostics: StepDiagnostic[] = [];
  plan.steps.forEach((step, index) => {
    try {
      steps.push(compileStep(context, step, index));
    } catch (error) {
      if (!(error instanceof StepError)) throw error;
      diagnostics.push({ step: index, message: error.message });
    }
  });
  return { steps, diagnostics };
};
