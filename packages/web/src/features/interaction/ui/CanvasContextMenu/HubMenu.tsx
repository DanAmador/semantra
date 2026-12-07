import { MenuHeader, MenuItem, MenuSeparator } from "./menuPrimitives";

import { useGraphStore } from "@/entities/brain/store";
import { groupHideCommand, isGroupTargetHidden } from "@/entities/query/command/groupEffects";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { expandHub } from "@/features/interaction/lib/groupFold";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { foldHubOf, foldNodeCount } from "@/features/scene/derivation/fold/foldHubLabel";
import { foldPlanOf } from "@/features/scene/derivation/fold/foldPlanStore";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";

interface HubMenuProps {
  hubId: string;
  onClose: () => void;
}

/**
 * The menu for a folded Group's hub (scene-ux 089). The hub is its best-linked member, so the plain
 * node menu would act on that one member (Explore, Pin, a second Collapse, Hide). Here the node
 * stands for the Group: it is titled with the Group's name and offers what the Group does. Open is
 * a click on the hub (`expandHub`, one undo step). Frame fits the camera to the hub, as a click on
 * the Group's name does. Hide the Group is the legend's eye, offered only for a Group the Grouping
 * line holds: a Group only the fold made (a finer Louvain rung) has no members a hide could name.
 */
export const HubMenu = ({ hubId, onClose }: HubMenuProps) => {
  const brain = useGraphStore((state) => state.brain);
  const queries = useNamedQueryStore((state) => state.queries);
  const dispatchIntent = useInteractionHubStore((state) => state.dispatchIntent);
  const hub = foldHubOf(brain, hubId);
  if (!hub) return null;
  const name = hub.name ?? "Group";

  const outline = getActiveGroupings(brain, queries).outline;
  const held = Boolean(outline?.groups.some((group) => group.id === hub.groupId) && !outline.foldGroupIds?.has(hub.groupId));
  const target =
    held && outline
      ? {
          groupingQueryId: outline.queryId,
          groupId: hub.groupId,
          name,
          memberIds: foldPlanOf(brain).hubs.get(hubId)?.members ?? [hubId],
          structural: false,
        }
      : null;
  const hidden = target ? isGroupTargetHidden(queries, target) : false;

  return (
    <>
      <MenuHeader>{`${name} · ${foldNodeCount(hub.count)}`}</MenuHeader>
      <MenuSeparator />
      <MenuItem
        onClick={() => {
          expandHub(brain, hubId);
          onClose();
        }}
        hint="Click"
      >
        Open the Group
      </MenuItem>
      <MenuItem
        onClick={() => {
          dispatchIntent({ type: "cameraFocus", mode: "manual", target: { type: "node", id: hubId } });
          onClose();
        }}
      >
        Frame the Group
      </MenuItem>
      {target ? (
        <MenuItem
          onClick={() => {
            void runQueryCommand(groupHideCommand(target, !hidden));
            onClose();
          }}
        >
          {hidden ? "Show the Group" : "Hide the Group"}
        </MenuItem>
      ) : null}
    </>
  );
};
