import {
  pathStopSources,
  type Action,
  type Effector,
  type Source,
} from "@/entities/query/model/derivedQuery";
import type { BindingAction } from "@/entities/query/model/unifiedQuery";

export const describeSource = (source: Source): string => {
  switch (source.kind) {
    case "all":
      return "all nodes";
    case "byKind":
      return `kind: ${source.nodeKind}`;
    case "byId":
      return `${source.ids.length} node${source.ids.length === 1 ? "" : "s"}`;
    case "byEdgeId":
      return `${source.keys.length} edge${source.keys.length === 1 ? "" : "s"}`;
    case "byEdge":
      return `has: ${source.edgeType}`;
    case "edgePattern": {
      const type = source.edgeType ?? "any";
      const arrow =
        source.direction === "out"
          ? `-[${type}]->`
          : source.direction === "in"
            ? `<-[${type}]-`
            : `-[${type}]-`;
      const to = source.to ? ` ${describeSource(source.to)}` : "";
      return `${describeSource(source.from)} ${arrow}${to}`;
    }
    case "path": {
      const stops = pathStopSources(source);
      const only = stops.length === 1 ? stops[0]! : null;
      if (!only) return `a path through ${stops.length} stops`;
      return only.kind === "byId"
        ? `a path between ${only.ids.length} nodes`
        : `a path between ${describeSource(only)}`;
    }
    case "inGroup":
      return "a Group's members";
    case "byQueryResult":
      return `results of ${source.queryId}`;
    case "not":
      return `not (${describeSource(source.source)})`;
    case "and":
      return source.sources.map(describeSource).join(" and ");
    case "or":
      return source.sources.map(describeSource).join(" or ");
    case "derive": {
      // A pure-filter derive reads as a predicate, e.g. `kind: Person [year>2020]`.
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
        ? ` [${leadingFilters.map((f) => `${f.attr}${f.op}${f.value}`).join(", ")}]`
        : "";
      const base = `${describeSource(source.source)}${brackets}`;
      if (rest.length === 0) return base;
      const inner = rest.map(describeEffector).join(" · ");
      return inner ? `(${base} ${inner})` : `(${base})`;
    }
  }
};

/** Short phrase for a single effector, e.g. "+1 neighbor" or "not (…)". */
const describeEffector = (effector: Effector): string => {
  switch (effector.kind) {
    case "neighbors": {
      const dir = effector.direction === "both" ? "" : ` ${effector.direction}`;
      return `+${effector.depth} neighbor${effector.depth === 1 ? "" : "s"}${dir}`;
    }
    case "filter":
      return `${effector.attr} ${effector.op} ${effector.value}`;
    case "not":
      return `not ${describeSource(effector.source)}`;
    case "and":
      return `and ${describeSource(effector.source)}`;
    case "or":
      return `or ${describeSource(effector.source)}`;
  }
};

export const describeTraversalEffect = ({
  action,
  source,
  effectors,
}: {
  action: BindingAction | Action;
  source: Source;
  effectors: Effector[];
}): string => {
  const parts = [describeSource(source)];
  effectors.forEach((eff) => {
    parts.push(describeEffector(eff));
  });
  return `${action}: ${parts.join(" · ")}`;
};
