import { Calculator } from "lucide-react";

import { DetailSectionHeader } from "./DetailSectionHeader";
import { useGraphRevision } from "./useInspectedNodeDetails";

import { useGraphStore } from "@/entities/brain/store";
import { graphFactsFor, graphFactText } from "@/features/graph-facts/graphFacts";

/**
 * The node's Graph facts (#216; CONTEXT.md "Graph fact"): the fields Semantra works out from the
 * graph, such as its number of links, listed beside the fields its file gave. Read from the one
 * seam (`graphFactsFor`), so they are the same numbers a Grouping groups by, and read again
 * whenever the graph changes. Each row's tooltip says what the fact is.
 */
export const NodeGraphFacts = ({ nodeId }: { nodeId: string }) => {
  const brain = useGraphStore((state) => state.brain);
  // The facts are worked out again when the graph changes: re-read them then.
  useGraphRevision();
  const graphFacts = graphFactsFor(brain);
  const values = graphFacts.of(nodeId);
  if (!values) return null;
  const rows = graphFacts.facts.flatMap((fact) => {
    const value = values[fact.name];
    if (value === undefined) return [];
    // A fact that says why (a node's role) shows that sentence in place of the bare value.
    const reason = graphFacts.reasonOf(fact.name, nodeId);
    return [{ fact, text: reason ?? graphFactText(value), reason: reason !== undefined }];
  });
  return (
    <section aria-label="Graph facts" className="space-y-2">
      <DetailSectionHeader icon={Calculator} title="Graph facts" />
      <dl className="divide-y divide-border/40 rounded-xl border bg-muted/5">
        {rows.map(({ fact, text, reason }) => (
          <div key={fact.name} title={fact.hint} className="flex items-baseline justify-between gap-3 px-3 py-1.5 text-xs">
            <dt className={reason ? "shrink-0 text-muted-foreground" : "min-w-0 truncate text-muted-foreground"}>{fact.name}</dt>
            <dd className={reason ? "min-w-0 text-right text-xs text-foreground/90" : "shrink-0 font-mono text-xs text-foreground/90"}>
              {text}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-2xs text-muted-foreground">Worked out from the graph, not read from a file.</p>
    </section>
  );
};
