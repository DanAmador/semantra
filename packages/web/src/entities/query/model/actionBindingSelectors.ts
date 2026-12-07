import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { ActionBinding } from "@/entities/query/model/unifiedQuery";

// Cache of derived bindings keyed by query object. `useQueryProjection`'s `useShallow` needs
// referentially-stable elements per unchanged query, or it emits a new array every snapshot
// and React hits a "Maximum update depth" loop once there is >=1 action binding.
const bindingByQuery = new WeakMap<NamedQuery, ActionBinding>();
const labelBindingByQuery = new WeakMap<NamedQuery, ActionBinding>();

const deriveBinding = (q: NamedQuery): ActionBinding => ({
  queryId: q.id,
  action: q.action!,
  // An edge-scoped binding (target: "edges") must not fall back to "nodes", or it hides
  // the endpoint nodes of a `byEdge` source instead of just its edges.
  target: q.target,
  enabled: q.enabled !== false,
  origin: q.origin ?? "user",
  transient: q.transient,
  params: q.params,
});

// Returns referentially-stable binding objects (cached per query); see {@link bindingByQuery}.
export const selectActionBindings = (
  queries: readonly NamedQuery[]
): ActionBinding[] => {
  const out: ActionBinding[] = [];
  for (const q of queries) {
    if (q.action !== undefined) {
      let binding = bindingByQuery.get(q);
      if (!binding) {
        binding = deriveBinding(q);
        bindingByQuery.set(q, binding);
      }
      out.push(binding);
    }
    // Labels are an additional action binding on the same query, not a derived label query.
    if (q.labelsEnabled === true && q.action !== "label") {
      let binding = labelBindingByQuery.get(q);
      if (!binding) {
        binding = { queryId: q.id, action: "label", enabled: q.enabled !== false, origin: q.origin ?? "user" };
        labelBindingByQuery.set(q, binding);
      }
      out.push(binding);
    }
  }
  return out;
};

export const selectActionBinding = (
  queries: readonly NamedQuery[],
  queryId: string
): ActionBinding | undefined => {
  const q = queries.find((query) => query.id === queryId);
  if (!q || q.action === undefined) return undefined;
  return {
    queryId: q.id,
    action: q.action,
    target: q.target,
    enabled: q.enabled !== false,
    origin: q.origin ?? "user",
    transient: q.transient,
    params: q.params,
  };
};

export const useActionBindings = (): ActionBinding[] => {
  return useQueryProjection(selectActionBindings);
};
