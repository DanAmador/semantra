import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { openInspector } from "@/features/shell/inspector/openInspector";

/**
 * The single "Explore this node" effect: open the inspector (the right dock's
 * Node Details, #86, brought to the front even if its card was collapsed) and
 * select the node.
 * Shared by the context menu's "Explore" item and the touch long-press
 * release-in-place branch so the two never drift apart. Uses `getState()` so it
 * can run from a non-React interaction handler too.
 */
export const exploreNode = (nodeId: string) => {
  useInteractionHubStore.getState().dispatchIntent({
    type: "selectEnd",
    target: { type: "node", id: nodeId },
    wasDrag: false,
    // Explore focuses the node; "add" left Node Details pinned on the prior
    // subject and the explored node's details never appeared.
    mode: "replace",
  });
  // After the selection, so the Inspector never opens with nothing to show.
  openInspector();
};
