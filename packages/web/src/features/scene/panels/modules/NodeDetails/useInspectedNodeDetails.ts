import { useEffect, useMemo, useState } from "react";

import { getDisplayLabel } from "./nodeIdDisplay";

import { useGraphStore } from "@/entities/brain/store";
import { useGraphEvents } from "@/entities/brain/store/useGraphEvents";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";

export interface DetailEdge {
    key: string;
    attributes: Record<string, unknown>;
    otherNodeId: string;
    otherNodeLabel: string;
    direction: "outgoing" | "incoming";
}

export interface DetailNode {
    id: string;
    attributes: Record<string, unknown>;
    edges: DetailEdge[];
}

/**
 * Bumps on every structural change of the graph (a node or link added or
 * dropped, a node shown or hidden). `brain.graph` is one stable object, so a
 * memo keyed on it alone would freeze its readers at their first read (#86 I1).
 */
export const useGraphRevision = (): number => {
    const [revision, setRevision] = useState(0);
    useGraphEvents({ structuralChange: () => setRevision((current) => current + 1) });
    return revision;
};

/**
 * Reconciles the live node selection into the panel's inspection target, keeping
 * `inspectedNodeId` valid (null when empty, snap to first when stale). Writes
 * `setInspectedNodeId`, a cross-component store other views read.
 *
 * Only selected nodes that are in the scene count: still in the graph and not
 * hidden (Hide, an undo, a detached dataset). The details follow the graph, so
 * a new link shows up at once.
 */
export const useInspectedNodeDetails = (): {
    selectedNodes: DetailNode[];
    activeNode: DetailNode | null;
} => {
    const brain = useGraphStore((state) => state.brain);
    const graph = brain.graph;
    const revision = useGraphRevision();
    const inspectedNodeId = useSelectionStore((state) => state.inspectedNodeId);
    const setInspectedNodeId = useSelectionStore((state) => state.setInspectedNodeId);
    // The clicked selection itself, NOT the active set (`useSelectedNodeIds`),
    // which also holds the inspected node and drag nodes: reading that, the
    // inspected node kept itself selected, so Esc or a click on empty space
    // could never clear a selection once the chip or the inspector had shown it.
    const selectedIds = useSelectionStore((state) => state.nodes);

    const selectedNodes = useMemo(() => {
        const details: DetailNode[] = [];
        for (const nodeId of selectedIds) {
            if (!graph.hasNode(nodeId)) continue;
            const attributes = (graph.getNodeAttributes(nodeId) ?? {}) as Record<string, unknown>;
            if (!isEntityActive(attributes)) continue;
            const edges = graph.edges(nodeId).map((edgeKey) => {
                const edgeAttributes = (graph.getEdgeAttributes(edgeKey) ?? {}) as Record<string, unknown>;
                const [source, target] = graph.extremities(edgeKey);
                const isSource = source === nodeId;
                const otherNodeId = isSource ? target : source;
                const otherNodeAttributes = graph.getNodeAttributes(otherNodeId);
                return {
                    key: edgeKey,
                    attributes: edgeAttributes,
                    otherNodeId,
                    otherNodeLabel: getDisplayLabel(
                        (otherNodeAttributes ?? {}) as Record<string, unknown>,
                        otherNodeId,
                    ),
                    direction: (isSource ? "outgoing" : "incoming") as "outgoing" | "incoming",
                };
            });
            details.push({ id: nodeId, attributes, edges });
        }
        return details;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` is the graph's change signal; `graph` itself never changes identity.
    }, [graph, revision, selectedIds]);

    useEffect(() => {
        if (selectedNodes.length === 0) {
            if (inspectedNodeId !== null) setInspectedNodeId(null);
            return;
        }
        if (!inspectedNodeId || !selectedNodes.some((node) => node.id === inspectedNodeId)) {
            setInspectedNodeId(selectedNodes[0].id);
        }
    }, [inspectedNodeId, selectedNodes, setInspectedNodeId]);

    // From this render's own list, so a node that just left never shows for a frame.
    const activeNode = useMemo(
        () => selectedNodes.find((node) => node.id === inspectedNodeId) ?? selectedNodes[0] ?? null,
        [inspectedNodeId, selectedNodes],
    );

    return { selectedNodes, activeNode };
};
