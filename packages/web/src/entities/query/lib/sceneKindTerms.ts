import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";

/**
 * Lowercased node kinds currently in the scene — the palette-blind context signal
 * shared by every ranking heuristic that wants "what's already on screen" without
 * knowing any connector's name. Originally local to the Wikidata search re-rank
 * (`rankWikidataHits`); extracted (PG7) so the predicate-suggestion affinity ranker
 * can reuse the SAME signal instead of re-deriving a second one.
 */
export const sceneKindTerms = (): ReadonlySet<string> => {
  const tags = useOntologySchemaStore.getState().nodeTags;
  const terms = new Set<string>();
  for (const tag of tags) terms.add(tag.toLowerCase());
  return terms;
};
