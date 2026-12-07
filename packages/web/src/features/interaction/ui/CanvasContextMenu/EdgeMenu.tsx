import { MenuHeader, MenuItem, MenuSeparator } from "./menuPrimitives";

import { useGraphStore } from "@/entities/brain/store";
import { useOntologyQueryStore } from "@/entities/ontology/store/ontologyQueryStore";
import { humanizePredicate } from "@/entities/query/lib/tripleView";
import { hideEdge } from "@/features/interaction/lib/hideEdge";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { selectEdge, selectNode } from "@/features/interaction/state/selectionActions";
import { foldNodeName } from "@/features/scene/derivation/fold/foldHubLabel";
import { foldLinkById } from "@/features/scene/derivation/fold/foldLinkHover";
import { foldLinkLabelText } from "@/features/scene/derivation/fold/foldLinkLabel";
import { isFoldLinkId } from "@/features/scene/derivation/fold/foldPlan";
import { getDisplayLabel } from "@/features/scene/panels/modules/NodeDetails/nodeIdDisplay";

/**
 * The menu for one connection, opened by a right-click on it (#148 M5: a relation had no menu).
 * Select or frame its two ends, hide this connection (its own hide Query, as the inspector's eye
 * does), or hide every link of its kind (the legend's eye, the `edge-hide:` Query).
 */
export const EdgeMenu = ({ edgeId, onClose }: { edgeId: string; onClose: () => void }) => {
  const brain = useGraphStore((state) => state.brain);
  const dispatchIntent = useInteractionHubStore((state) => state.dispatchIntent);
  const { graph } = brain;
  if (isFoldLinkId(edgeId)) {
    // A fold link stands for several connections and is no brain edge: there is nothing to hide or
    // select in v1 (ticket semantra/supernodes/045), so the menu only says what it stands for.
    const folded = foldLinkById(brain, edgeId);
    if (!folded) return <MenuHeader>This connection is gone</MenuHeader>;
    return (
      <>
        <MenuHeader>{foldLinkLabelText(folded, (id) => foldNodeName(brain, id))}</MenuHeader>
        <MenuHeader>Folded into one link. Expand to see each.</MenuHeader>
      </>
    );
  }
  if (!graph.hasEdge(edgeId)) return <MenuHeader>This connection is gone</MenuHeader>;

  const attrs = (graph.getEdgeAttributes(edgeId) ?? {}) as unknown as Record<string, unknown>;
  const [source, target] = graph.extremities(edgeId).map(String) as [string, string];
  const nameOf = (id: string) =>
    getDisplayLabel((graph.hasNode(id) ? graph.getNodeAttributes(id) : {}) as Record<string, unknown>, id);
  const kind = typeof attrs.type === "string" && attrs.type !== "" ? attrs.type : null;
  const relation = humanizePredicate(String(attrs.label ?? kind ?? "connected"));

  const selectEnds = () => {
    selectNode([source, target], "replace");
    selectEdge(edgeId, "replace");
    onClose();
  };
  const frameEnds = () => {
    dispatchIntent({ type: "cameraFocus", mode: "manual", target: { type: "nodes", ids: [source, target] } });
    onClose();
  };
  const hideThis = () => {
    hideEdge(edgeId, `${relation} ${nameOf(target)}`);
    onClose();
  };
  const hideKind = () => {
    if (kind) useOntologyQueryStore.getState().setLinkKindActive(kind, false);
    onClose();
  };

  return (
    <>
      <MenuHeader>{`${nameOf(source)} · ${relation} · ${nameOf(target)}`}</MenuHeader>
      <MenuSeparator />
      <MenuItem onClick={selectEnds}>Select both ends</MenuItem>
      <MenuItem onClick={frameEnds}>Frame both ends</MenuItem>
      <MenuSeparator />
      <MenuItem onClick={hideThis}>Hide this connection</MenuItem>
      {kind ? <MenuItem onClick={hideKind}>{`Hide every “${relation}” link`}</MenuItem> : null}
    </>
  );
};
