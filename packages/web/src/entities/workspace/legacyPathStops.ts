import {
  hasLegacyPathStops,
  pathStopSources,
  type Effector,
  type Source,
} from "@/entities/query/model/derivedQuery";
import type { NamedQuery, Producer } from "@/entities/query/model/namedQuery";

/**
 * A path saved before #233 kept each stop as a list of node ids (`stops: string[][]`). Loading
 * it rewrites each such stop as a `byId` stop, so an old Workspace or share link draws the same
 * route and every later reader sees Sources only. Pure, run by `hydrateWorkspace` on the query
 * set it restores, like `migrateLegacyTerritoryQueries`. Unchanged parts keep their references,
 * and the same array comes back when there is nothing to migrate.
 */

const migrateSource = (source: Source): Source => {
  switch (source.kind) {
    case "path": {
      const stops = pathStopSources(source);
      const migrated = stops.map(migrateSource);
      if (!hasLegacyPathStops(source) && migrated.every((stop, index) => stop === source.stops[index])) return source;
      return { ...source, stops: migrated };
    }
    case "not": {
      const inner = migrateSource(source.source);
      return inner === source.source ? source : { ...source, source: inner };
    }
    case "and":
    case "or": {
      const sources = source.sources.map(migrateSource);
      return sources.every((sub, index) => sub === source.sources[index]) ? source : { ...source, sources };
    }
    case "edgePattern": {
      const from = migrateSource(source.from);
      const to = source.to ? migrateSource(source.to) : undefined;
      return from === source.from && to === source.to ? source : { ...source, from, ...(to ? { to } : {}) };
    }
    case "derive": {
      const inner = migrateSource(source.source);
      const effectors = migrateEffectors(source.effectors);
      return inner === source.source && effectors === source.effectors ? source : { ...source, source: inner, effectors };
    }
    default:
      // Deliberate catch-all: the other kinds hold no Source.
      return source;
  }
};

const migrateEffectors = (effectors: Effector[]): Effector[] => {
  const migrated = effectors.map((effector) => {
    if (effector.kind !== "not" && effector.kind !== "and" && effector.kind !== "or") return effector;
    const source = migrateSource(effector.source);
    return source === effector.source ? effector : { ...effector, source };
  });
  return migrated.every((effector, index) => effector === effectors[index]) ? effectors : migrated;
};

const migrateProducer = (producer: Producer): Producer => {
  if (producer.kind === "pipeline") {
    const source = migrateSource(producer.source);
    const effectors = migrateEffectors(producer.effectors);
    return source === producer.source && effectors === producer.effectors ? producer : { ...producer, source, effectors };
  }
  if (producer.kind === "compound") {
    const children = migrateLegacyPathQueries(producer.children);
    return children === producer.children ? producer : { ...producer, children };
  }
  return producer;
};

export const migrateLegacyPathQueries = (queries: NamedQuery[]): NamedQuery[] => {
  const migrated = queries.map((query) => {
    const producer = migrateProducer(query.producer);
    return producer === query.producer ? query : { ...query, producer };
  });
  return migrated.every((query, index) => query === queries[index]) ? queries : migrated;
};
