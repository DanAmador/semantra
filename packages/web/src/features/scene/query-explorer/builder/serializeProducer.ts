import { useGraphStore } from "@/entities/brain/store";
import { printGrouping } from "@/entities/query/command/text/groupingGrammar";
import { printGroupStop, printPath } from "@/entities/query/command/text/parsePath";
import { printRemoteQuery } from "@/entities/query/command/text/remoteQueryPrinter";
import {
  type Effector,
  type Source,
  type SourceDirection,
} from "@/entities/query/model/derivedQuery";
import { NAMED_RESULT_PREFIX, type Producer } from "@/entities/query/model/namedQuery";
import { groupNamePath } from "@/features/scene/derivation/groupings/groupMembers";
import { assertNever } from "@/shared/lib/assertNever";

/**
 * Map a `byQueryResult` registry id back to a `@handle` for serialization.
 * Returns `undefined` for results produced outside the named-query system.
 */
export type HandleForResultId = (resultId: string) => string | undefined;

/**
 * A Group's name path (`src/utils`) from its Grouping line's query id and its Group id, so a
 * Group stop prints the way it is typed (#238). Undefined when the Group is gone.
 */
export type GroupNameFor = (groupingQueryId: string, groupId: string) => string | undefined;

/** The Group's name path on the Scene's graph now. */
export const liveGroupNameFor: GroupNameFor = (groupingQueryId, groupId) =>
  groupNamePath(useGraphStore.getState().brain, groupingQueryId, groupId);

/** Serializes a NamedQuery {@link Producer} back to composer grammar text so an operand editor can re-open its definition. Pipeline producers prefix the neutral `highlight` verb since sub-queries have no action of their own. */
export const serializeProducer = (
  producer: Producer,
  handleForResultId: HandleForResultId = () => undefined,
  groupNameFor: GroupNameFor = liveGroupNameFor
): string => {
  if (producer.kind === "pipeline") {
    const source = serializeSource(producer.source, handleForResultId, groupNameFor);
    const effectors = serializeEffectors(producer.effectors, handleForResultId, groupNameFor);
    // The path verb leads its own text (#238); the neutral `highlight` would read as a second verb.
    const verbed = producer.source.kind === "path" ? source : `highlight ${source}`;
    return effectors ? `${verbed} ${effectors}` : verbed;
  }
  if (producer.kind === "compound") {
    // A Query folder is a compound whose children are all thin reference pipelines
    // (byQueryResult with no effectors) — a structural container with no text form,
    // so it returns "" rather than emitting broken re-typed grammar.
    const isReferenceFolder = producer.children.every(
      (child) =>
        child.producer.kind === "pipeline" &&
        child.producer.effectors.length === 0 &&
        child.producer.source.kind === "byQueryResult"
    );
    if (isReferenceFolder) return "";
    return producer.children
      .map((child) => serializeProducer(child.producer, handleForResultId, groupNameFor))
      .join(" OR ");
  }
  if (producer.kind === "sink") {
    // A sink's phrase is the `semantic` verb; bounds are omitted since the runtime
    // recomputes the limit per fan-out.
    return `semantic ${producer.text}`.trimEnd();
  }
  if (producer.kind === "grouping") return printGrouping(producer);
  // No command makes one, so like a Query folder it has no text form; its row edits the number.
  if (producer.kind === "noteGroups") return "";
  // The canonical remote printer is the single remote serialize arm, so the
  // grammar and the doc can never drift apart into two spellings of one plan.
  return printRemoteQuery(producer.plan);
};

/** Wrap a compound source in parens so a set operator scopes it correctly. */
const group = (source: Source, h: HandleForResultId, g: GroupNameFor): string => {
  if (source.kind === "derive") {
    // A derive with trailing effectors already renders as `(base …rest)`; a
    // pure-filter derive renders as `base[…]` with no parens, so it must be
    // wrapped here or the set-op operand would drop the predicate on re-parse.
    const text = serializeSource(source, h, g);
    return text.startsWith("(") ? text : `(${text})`;
  }
  if (source.kind === "and" || source.kind === "or" || source.kind === "not") {
    return `(${serializeSource(source, h, g)})`;
  }
  return serializeSource(source, h, g);
};

/** Whether the text is one bracketed group from its first character to its last. */
const isBracketed = (text: string): boolean => {
  if (!text.startsWith("(") || !text.endsWith(")")) return false;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") depth -= 1;
    if (depth === 0 && i < text.length - 1) return false;
  }
  return true;
};

/**
 * One path stop: a node as `entity:<id>`, several as `(entity:a or entity:b)`, a Group by its
 * name path, anything else in brackets when it has more than one word.
 */
const serializeStop = (stop: Source, h: HandleForResultId, g: GroupNameFor): string => {
  if (stop.kind === "byId") {
    const ids = stop.ids.map((id) => `entity:${id}`);
    return ids.length === 1 ? ids[0]! : `(${ids.join(" or ")})`;
  }
  const text = serializeSource(stop, h, g);
  if (stop.kind === "inGroup") return text;
  return /\s/.test(text) && !isBracketed(text) ? `(${text})` : text;
};

/** Quote a predicate value when it contains a space so it re-tokenizes. */
const quotePredicateValue = (value: string): string =>
  /\s/.test(value) ? `"${value}"` : value;

/**
 * Render a run of `filter` effectors as a bracket predicate, e.g.
 * `[year>2020, name="Ada Lovelace"]`. Clauses are joined with `, ` and each
 * renders as `${attr}${op}${value}` with NO spaces so it re-tokenizes.
 */
export const serializePredicateBrackets = (
  filters: Array<Extract<Effector, { kind: "filter" }>>
): string => {
  const clauses = filters
    .map((f) => `${f.attr}${f.op}${quotePredicateValue(f.value)}`)
    .join(", ");
  return `[${clauses}]`;
};

/**
 * Render an arrow token from a direction + optional edge type. `both` → `--`,
 * `out` → `-->`, `in` → `<--`; a type lands inside the dashes (`-type->`).
 * Inverse of the lexer's `EDGE_RE`, so the output re-tokenizes to the same edge.
 */
export const serializeArrow = (
  direction: SourceDirection,
  edgeType?: string
): string => {
  const mid = edgeType ? `-${edgeType}-` : "--";
  if (direction === "out") return edgeType ? `-${edgeType}->` : "-->";
  if (direction === "in") return edgeType ? `<-${edgeType}-` : "<--";
  return mid;
};

export const serializeSource = (
  source: Source,
  h: HandleForResultId,
  g: GroupNameFor = liveGroupNameFor
): string => {
  switch (source.kind) {
    case "all":
      return "all";
    case "byKind":
      return `kind:${source.nodeKind}`;
    case "byId":
      return source.ids.length
        ? source.ids.map((id) => `entity:${id}`).join(" or ")
        : "all";
    case "byEdgeId":
      return source.keys.map((key) => `entity:${key}`).join(" or ");
    case "byEdge":
      return `has:${source.edgeType}`;
    case "edgePattern": {
      const arrow = serializeArrow(source.direction, source.edgeType);
      const from = serializeSource(source.from, h, g);
      const to = source.to ? ` ${serializeSource(source.to, h, g)}` : "";
      return `${from} ${arrow}${to}`;
    }
    case "path":
      return printPath(source, (stop) => serializeStop(stop, h, g));
    case "inGroup": {
      const handle = h(`${NAMED_RESULT_PREFIX}${source.grouping}`) ?? source.grouping;
      const namePath = g(source.grouping, source.group);
      return printGroupStop(handle, { id: source.group, ...(namePath !== undefined ? { namePath } : {}) });
    }
    case "byQueryResult":
      return `@${h(source.queryId) ?? source.queryId}`;
    case "not":
      return `not ${group(source.source, h, g)}`;
    case "and":
      return source.sources.map((s) => serializeSource(s, h, g)).join(" and ");
    case "or":
      return source.sources.map((s) => serializeSource(s, h, g)).join(" or ");
    case "derive": {
      const inner = serializeSource(source.source, h, g);
      // Split off the leading run of `filter` effectors: they render as a
      // `[ … ]` bracket glued to the base (round-trips to a predicate), while
      // the remaining effectors keep the `(inner …rest)` paren form.
      const leadingFilters: Array<Extract<Effector, { kind: "filter" }>> = [];
      let i = 0;
      while (i < source.effectors.length) {
        const effector = source.effectors[i];
        if (effector?.kind !== "filter") break;
        leadingFilters.push(effector);
        i += 1;
      }
      const rest = source.effectors.slice(i);
      const brackets = leadingFilters.length
        ? serializePredicateBrackets(leadingFilters)
        : "";
      const base = `${inner}${brackets}`;
      // All effectors were filters → bare bracket predicate, no parens.
      if (rest.length === 0) return base;
      const effectors = serializeEffectors(rest, h, g);
      return effectors ? `(${base} ${effectors})` : `(${base})`;
    }
    default:
      return assertNever(source);
  }
};

const serializeEffector = (effector: Effector, h: HandleForResultId, g: GroupNameFor): string => {
  switch (effector.kind) {
    case "neighbors": {
      const dir = effector.direction === "both" ? "" : ` ${effector.direction}`;
      return `+${effector.depth} neighbor${effector.depth === 1 ? "" : "s"}${dir}`;
    }
    case "filter":
      return serializePredicateBrackets([effector]);
    case "not":
      return `not ${group(effector.source, h, g)}`;
    case "and":
      return `and ${group(effector.source, h, g)}`;
    case "or":
      return `or ${group(effector.source, h, g)}`;
    default:
      return assertNever(effector);
  }
};

export const serializeEffectors = (
  effectors: Effector[],
  h: HandleForResultId,
  g: GroupNameFor = liveGroupNameFor
): string => effectors.map((e) => serializeEffector(e, h, g)).filter(Boolean).join(" ");
