import { printEntityRef } from "./entityRef";

import type { RemoteQueryPlan } from "@/entities/query/model/remoteQuery";

/**
 * Endpoint sets and filter conjunctions both print as ` and `. A comma would be
 * ambiguous: entity labels contain commas ("Frankfurt, Germany"), so a printed
 * phrase could not be split back into the endpoints it was built from.
 */
export const REMOTE_CONJUNCTION = " and ";

const printEndpoints = (entities: ReadonlyArray<{ id: string; label: string }>): string =>
  entities.map(printEntityRef).join(REMOTE_CONJUNCTION);

export const printRemoteQuery = (plan: RemoteQueryPlan): string => {
  const operation = plan.operation;
  switch (operation.kind) {
    case "lookup": return `find ${printEntityRef(operation.entity)}${operation.depth ? ` depth ${operation.depth}` : ""}`;
    // `fetch path`: plain `path` is the local verb, a path on the Scene's graph (#238).
    case "path": return `fetch path ${printEndpoints(operation.sources)} to ${printEndpoints(operation.targets)}${operation.semantic?.intent ? ` intent "${operation.semantic.intent}"` : ""}`;
    case "match":
      return `find ${printEntityRef(operation.type)} where ${operation.predicates
        .map((predicate) =>
          predicate.kind === "entity"
            ? `${predicate.property.label}:${printEntityRef(predicate.value)}`
            : `${predicate.property.label}${predicate.op}${predicate.value}`
        )
        .join(REMOTE_CONJUNCTION)} limit ${operation.limit}`;
    case "expand":
      return operation.direction === "in"
        ? `? ${operation.property.label} ${printEntityRef(operation.anchor)}`
        : `${printEntityRef(operation.anchor)} ${operation.property.label} ?`;
    case "load":
      if (!operation.within) return "load";
      return `load within ${operation.within.roots.map((root) => JSON.stringify(root)).join(", ")}${
        operation.within.hops && operation.within.hops !== 1 ? ` hops ${operation.within.hops}` : ""
      }${operation.within.depth !== undefined ? ` depth ${operation.within.depth}` : ""}`;
    // threshold/limit are part of the plan, so they must print or the phrase can't rebuild the operation.
    case "semantic": return `semantic ${operation.text} threshold ${operation.threshold01} limit ${operation.limit}`;
  }
};
