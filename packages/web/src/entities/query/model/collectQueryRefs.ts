import { pathStopSources, type Effector, type Source } from "./derivedQuery";

// Recursively collects every `byQueryResult` id referenced by a Source (+ effectors); pure,
// used by the evaluator to find sub-queries to run and for cycle detection.
export const collectQueryRefs = (
  source: Source,
  effectors: Effector[] = []
): Set<string> => {
  const ids = new Set<string>();
  walkSource(source, ids);
  walkEffectors(effectors, ids);
  return ids;
};

const walkSource = (source: Source, ids: Set<string>): void => {
  switch (source.kind) {
    case "byQueryResult":
      ids.add(source.queryId);
      return;
    case "not":
      walkSource(source.source, ids);
      return;
    case "and":
    case "or":
      for (const sub of source.sources) walkSource(sub, ids);
      return;
    case "derive":
      walkSource(source.source, ids);
      walkEffectors(source.effectors, ids);
      return;
    case "edgePattern":
      walkSource(source.from, ids);
      if (source.to) walkSource(source.to, ids);
      return;
    case "path":
      for (const stop of pathStopSources(source)) walkSource(stop, ids);
      return;
    default:
      // Deliberate catch-all: remaining leaf sources can never carry a nested `byQueryResult` ref.
      return;
  }
};

const walkEffectors = (effectors: Effector[], ids: Set<string>): void => {
  for (const effector of effectors) {
    if (
      effector.kind === "not" ||
      effector.kind === "and" ||
      effector.kind === "or"
    ) {
      walkSource(effector.source, ids);
    }
  }
};

/**
 * The Grouping lines the `inGroup` Sources of an expression read, by id. The same walk as
 * {@link collectQueryRefs}, for the other reference a Source can hold: a Group's members.
 */
export const groupingDeps = (source: Source, effectors: readonly Effector[] = []): Set<string> => {
  const ids = new Set<string>();
  const readEffectors = (list: readonly Effector[]): void => {
    for (const effector of list) {
      if (effector.kind === "not" || effector.kind === "and" || effector.kind === "or") read(effector.source);
    }
  };
  const read = (s: Source | undefined): void => {
    if (!s) return;
    switch (s.kind) {
      case "inGroup":
        ids.add(s.grouping);
        return;
      case "not":
        read(s.source);
        return;
      case "and":
      case "or":
        s.sources.forEach(read);
        return;
      case "edgePattern":
        read(s.from);
        read(s.to);
        return;
      case "path":
        pathStopSources(s).forEach(read);
        return;
      case "derive":
        read(s.source);
        readEffectors(s.effectors);
        return;
      default:
        // Deliberate catch-all: the other kinds read no Grouping.
        return;
    }
  };
  read(source);
  readEffectors(effectors);
  return ids;
};
