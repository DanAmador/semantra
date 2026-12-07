import { useMemo } from "react";

import { useWikidataSummary } from "../hooks/useWikidataSummary";

import { useGraphStore } from "@/entities/brain/store";
import { parseWikidataEntityId } from "@/entities/query/lib/wikidataConnector/identity";
import { errorMessage } from "@/shared/lib/errors";


/** Props every registry-resolved node-detail tab receives; connector-agnostic. */
export interface NodeDetailTabProps {
  /** Whether the tab is the active one — gates lazy network fetches. */
  active: boolean;
  nodeId: string;
  title?: string;
  fallbackDescription?: string;
}

/**
 * Wikidata "Wiki Summary" tab: lazily fetches the linked English Wikipedia REST
 * summary when activated. Nodes with no `title` resolve the enwiki title from the QID first.
 */
const WikidataSummaryTab = ({
  active,
  nodeId,
  title,
  fallbackDescription,
}: NodeDetailTabProps) => {
  const qid = useMemo(() => {
    const graph = useGraphStore.getState().brain.graph;
    const attrs = graph.hasNode(nodeId) ? graph.getNodeAttributes(nodeId) : undefined;
    return parseWikidataEntityId(attrs?.properties?.wikidataId ?? nodeId) ?? undefined;
  }, [nodeId]);

  const {
    data,
    error,
    isError,
    isPending,
    isResolvingTitle,
    resolvedTitle,
  } = useWikidataSummary(title, qid, active);

  const text = data?.extract ?? fallbackDescription;
  const url = data?.desktopUrl;
  const summaryError = errorMessage(error, "Could not load Wikipedia summary");

  if (active && (isResolvingTitle || (Boolean(resolvedTitle) && isPending))) {
    return <div className="rounded-lg border bg-muted/10 p-3 text-sm text-muted-foreground">Loading Wikipedia summary…</div>;
  }

  if (!text) {
    return <div className="rounded-lg border border-dashed bg-muted/10 p-3 text-sm text-muted-foreground">No English Wikipedia article is linked for this entity.</div>;
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/10 p-3">
      <p className="text-sm leading-6 text-foreground/90">{text}</p>
      {url && resolvedTitle ? (
        <p className="text-xs text-muted-foreground">
          From{" "}
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium hover:underline"
          >
            {resolvedTitle} on Wikipedia
          </a>{" "}
          · CC BY-SA
        </p>
      ) : null}
      {isError ? (
        <p className="text-xs text-destructive">{summaryError}</p>
      ) : null}
    </div>
  );
};

export default WikidataSummaryTab;
