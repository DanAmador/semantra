import { Check, Copy, Database, Link2, Sparkles } from "lucide-react";
import { Suspense, useMemo } from "react";
import { toast } from "sonner";

import { DetailSectionHeader } from "./DetailSectionHeader";
import { InspectorActions, InspectorCapture, InspectorGroup, InspectorGroupHub, InspectorOrigin } from "./InspectorParts";
import { LeanStatements } from "./LeanStatements";
import { NodeConnections } from "./NodeConnections";
import { NodeGraphFacts } from "./NodeGraphFacts";
import { getDisplayLabel, getNodeType, isDisplayableTag } from "./nodeIdDisplay";
import { NodeIdsSection } from "./NodeIdsSection";
import { NodePropertiesList } from "./NodePropertiesList";
import { buildNodeDetailFields } from "./nodePropertyTriples";
import { SimilarNotesSection } from "./SimilarNotesSection";
import { useInspectedNodeDetails } from "./useInspectedNodeDetails";
import { WikidataProvenanceSection } from "./WikidataProvenanceSection";

import { useGraphStore } from "@/entities/brain/store";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import { connectorForNode } from "@/entities/query/lib/connectorRuntime";
import { connectorProvenanceKind, type ConnectorDefinition } from "@/entities/query/model/connector";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { nodeDetailTabRegistry } from "@/features/connectors/connectorUiRegistry";
import {
    BasePanel,
    type FloatingPanelProps,
} from "@/features/scene/panels/shared";
import { tourAnchorProps } from "@/features/tour/tourAnchors";
import { useCopiedFlag } from "@/shared/hooks/useCopiedFlag";
import { getHost, isEmbedded } from "@/shared/host/currentHost";
import { LoadingState, ScrollArea } from "@/shared/ui";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";

/**
 * The Provenance tab, chosen from the owning connector's provenance kind (never a
 * materialization string compare). A node no connector owns (a Group, say) was fetched by none.
 */
export const NodeProvenanceTabBody = ({
    owner,
    properties,
    nodeSourceName,
}: {
    owner: ConnectorDefinition | undefined;
    properties: Record<string, unknown>;
    nodeSourceName?: string | undefined;
}) => {
    const kind = owner ? connectorProvenanceKind(owner) : undefined;
    if (kind === "client-runs") {
        return (
            <WikidataProvenanceSection
                properties={properties}
                onRevert={(runId) => owner?.revert?.(runId)}
            />
        );
    }
    if (kind === "session") {
        return (
            <p className="rounded-lg border border-dashed bg-background/60 px-3 py-4 text-xs text-muted-foreground">
                {nodeSourceName ? `From ${nodeSourceName}, a file` : "From a file"} imported in this browser
                session. Nothing about this node is stored on a server.
            </p>
        );
    }
    return (
        <p className="rounded-lg border border-dashed bg-background/60 px-3 py-4 text-xs text-muted-foreground">
            No Connector brought this node into the Scene.
        </p>
    );
};

export const NodeDetailsPanel = ({ panelId: _panelId }: FloatingPanelProps) => {
    const brain = useGraphStore((state) => state.brain);
    const attachedSources = useSceneDataSourceStore((state) => state.attachedSources);

    const { copied, copy } = useCopiedFlag();
    const { activeNode } = useInspectedNodeDetails();

    // Ontology overlay for the Properties triples (human labels + datatype badges).
    // Subscribed unconditionally (hooks rule); the memo below keys the expensive
    // per-property scan on node + schema so it doesn't recompute every render.
    const ontologyClasses = useOntologySchemaStore((state) => state.classes);
    const ontologyDatatypeProperties = useOntologySchemaStore(
        (state) => state.datatypeProperties
    );
    const detailFields = useMemo(() => {
        if (!activeNode) return { properties: [], ids: [] };
        const attrs = activeNode.attributes;
        const type = getNodeType(attrs);
        return buildNodeDetailFields(activeNode.id, attrs, type, {
            classes: ontologyClasses,
            datatypeProperties: ontologyDatatypeProperties,
        });
    }, [activeNode, ontologyClasses, ontologyDatatypeProperties]);

    const handleCopyId = () => {
        if (!activeNode) return;
        copy(activeNode.id);
        toast.success("Id copied");
    };

    if (!activeNode) {
        return (
            <BasePanel>
                <p className="h-full w-full p-1 text-sm text-muted-foreground" {...tourAnchorProps("inspector-panel")}>
                    Click a {isEmbedded() ? "note" : "node"} to see its links.
                </p>
            </BasePanel>
        );
    }

    const attributes = activeNode.attributes;
    const nodeType = getNodeType(attributes);
    const properties = (attributes.properties ?? {}) as Record<string, unknown>;
    const summary = properties.summary as string | undefined;
    const facts = properties.facts as string[] | undefined;
    const wikipediaTitle =
        typeof properties.wikipediaTitle === "string" ? properties.wikipediaTitle : undefined;
    const fallbackDescription =
        typeof properties.description === "string" ? properties.description : undefined;

    // The node's owning connector drives its detail tabs and provenance variant.
    // Extra tabs are connector-contributed keys resolved through the UI registry.
    const owner = connectorForNode(brain, activeNode.id);
    // A connector's nodes carry their source's id as a tag; in a host pane it reads as noise (ticket 309).
    const inHostPane = getHost().preferredLayout === "thin";
    const extraTabKeys = (owner?.nodeDetailTabKeys ?? []).filter(
        (key) => nodeDetailTabRegistry[key]
    );
    const nodeSourceName =
        typeof properties.sourceId === "string"
            ? attachedSources.get(properties.sourceId)?.sourceName
            : undefined;

    return (
        <BasePanel
            noPadding
            disableScrollArea
        >
            <div
                className="flex h-full flex-col min-h-0 overflow-hidden bg-background"
                {...tourAnchorProps("inspector-panel")}
            >
                <div className="flex flex-col gap-2 border-b bg-muted/10 p-3 shrink-0">
                    <InspectorGroupHub node={activeNode} />
                    <div className="min-w-0 space-y-0.5">
                        {/* The title's menu: the id is copied from here, not shown (quiet-scene 134). */}
                        <Popover>
                            <PopoverTrigger asChild>
                                <button
                                    type="button"
                                    title="Id and copy"
                                    className="max-w-full rounded text-left text-lg font-bold leading-tight tracking-tight text-foreground [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                >
                                    <h2 className="contents">{getDisplayLabel(attributes, activeNode.id)}</h2>
                                </button>
                            </PopoverTrigger>
                            <PopoverContent align="start" className="w-auto max-w-[20rem] space-y-1.5 p-2">
                                <p className="break-all font-mono text-xs text-muted-foreground">{activeNode.id}</p>
                                <PopoverClose asChild>
                                    <button
                                        type="button"
                                        onClick={handleCopyId}
                                        className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                    >
                                        {copied ? <Check className="size-4 text-green-500" /> : <Copy className="size-4" />}
                                        Copy id
                                    </button>
                                </PopoverClose>
                            </PopoverContent>
                        </Popover>
                        <p className="text-caption text-muted-foreground [overflow-wrap:anywhere]">
                            {[nodeType ?? "Unknown type", ...(Array.isArray(attributes.tags) ? (attributes.tags as string[]).filter((tag) => isDisplayableTag(tag) && !(inHostPane && tag === properties.sourceId)) : [])].join(" · ")}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-0.5">
                        <InspectorActions node={activeNode} />
                        <InspectorCapture />
                    </div>
                </div>

                {/* One page, one scroll: properties, links, then where it came from (quiet-scene 134). */}
                <ScrollArea className="flex-1 min-h-0">
                    <div className="space-y-5 p-3 pr-5 pb-8">
                        {extraTabKeys.map((key) => {
                            const TabComponent = nodeDetailTabRegistry[key].component;
                            return (
                                <Suspense
                                    key={key}
                                    fallback={
                                        <div className="rounded-lg border bg-muted/10 p-3">
                                            <LoadingState variant="spinner" size="md" message="Loading…" />
                                        </div>
                                    }
                                >
                                    <TabComponent
                                        active
                                        nodeId={activeNode.id}
                                        title={wikipediaTitle}
                                        fallbackDescription={fallbackDescription}
                                    />
                                </Suspense>
                            );
                        })}
                        {summary && (
                            <section className="rounded-xl border border-primary/20 bg-primary/5 p-4 shadow-sm space-y-2">
                                <div className="flex items-center gap-2 text-primary/80">
                                    <Sparkles size={14} className="text-primary" />
                                    <h4 className="text-xs font-semibold">Summary</h4>
                                </div>
                                <p className="text-sm leading-relaxed text-foreground/90 font-medium">{summary}</p>
                            </section>
                        )}
                        {Array.isArray(facts) && facts.length > 0 && (
                            <section className="rounded-xl border bg-muted/5 p-4 space-y-2">
                                <h4 className="text-xs font-semibold text-muted-foreground">Facts</h4>
                                <ul className="space-y-2 pt-1">
                                    {facts.map((fact, index) => (
                                        <li key={index} className="flex items-start gap-2.5 text-xs text-foreground/85 leading-normal">
                                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/70" />
                                            <span className="flex-1">{fact}</span>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}
                        <SimilarNotesSection nodeId={activeNode.id} />
                        <section aria-label="Properties" className="space-y-2">
                            <DetailSectionHeader icon={Database} title="Properties" />
                            <InspectorGroup node={activeNode} />
                            <LeanStatements properties={properties} />
                            <NodePropertiesList
                                rows={detailFields.properties}
                                emptyMessage="No properties for this node."
                            />
                            {/* Fields worked out from the graph, beside the file's own (#216). */}
                            <NodeGraphFacts nodeId={activeNode.id} />
                        </section>
                        <section aria-label="Links" className="space-y-2">
                            <DetailSectionHeader icon={Link2} title={`Links (${activeNode.edges.length})`} />
                            {activeNode.edges.length > 0 ? (
                                <NodeConnections nodeId={activeNode.id} edges={activeNode.edges} />
                            ) : (
                                <p className="text-xs text-muted-foreground">No links in the Scene yet.</p>
                            )}
                        </section>
                        <section aria-label="Source" className="space-y-2">
                            <DetailSectionHeader icon={Database} title="Source" />
                            <InspectorOrigin node={activeNode} sourceName={nodeSourceName} />
                            <NodeProvenanceTabBody
                                owner={owner}
                                properties={properties}
                                nodeSourceName={nodeSourceName}
                            />
                        </section>
                        <NodeIdsSection key={activeNode.id} rows={detailFields.ids} />
                    </div>
                </ScrollArea>
            </div>
        </BasePanel>
    );
};
