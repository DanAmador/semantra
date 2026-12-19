import type { Plan, PlanGroupKey, PlanStep, Selector, StepDiagnostic } from "@semantra/core/api";

import type { PlannerNode } from "./sceneDigest";

import { groupHideCommand, groupHighlightCommand } from "@/entities/query/command/groupEffects";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type { CommandGroup } from "@/entities/query/command/text/queryTextTypes";
import { all, byId, byKind, derive, filter, neighbors, type Source } from "@/entities/query/model/derivedQuery";
import { groupingAlgorithmNamed, groupingAlgorithmWord, type GroupingKey } from "@/entities/query/model/grouping";
import { readField, timelineThresholds } from "@/entities/query/model/orderSteps";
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
}

export type CompiledStep =
  | { index: number; summary: string; kind: "commands"; commands: QueryCommand[] }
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
      const ids = new Set(context.nodes.map((node) => node.id));
      if (selector.id && ids.has(selector.id)) {
        const label = context.nodes.find((node) => node.id === selector.id)?.label ?? selector.label ?? selector.id;
        return { source: byId([selector.id]), summary: `"${label}"` };
      }
      if (!selector.label) return fail("It names no node.");
      const matches = context.nodes
        .filter((node) => !!node.label && sameName(node.label, selector.label!))
        .slice(0, MAX_ENTITY_MATCHES);
      if (matches.length === 0) return fail(`No node is named "${selector.label}".`);
      return { source: byId(matches.map((node) => node.id)), summary: `"${selector.label}"` };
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
      const compiled = compileSelector(context, inner!);
      return { source: derive(compiled.source, [neighbors(1, "both")]), summary: `${compiled.summary} and what links to it` };
    }
    case "not": {
      const [inner] = children(selector, 1, 1);
      const compiled = compileSelector(context, inner!);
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
      return fail("Drawing a path is not available here yet.");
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
