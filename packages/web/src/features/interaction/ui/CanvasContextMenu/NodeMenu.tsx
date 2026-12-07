import { Fragment, useMemo } from "react";

import { HubMenu } from "./HubMenu";
import { MenuHeader, MenuItem, MenuSeparator } from "./menuPrimitives";
import { useNodeActions } from "./useNodeActions";

import { useGraphStore } from "@/entities/brain/store";
import { foldHubOf } from "@/features/scene/derivation/fold/foldHubLabel";
import { getDisplayLabel } from "@/features/scene/panels/modules/NodeDetails/nodeIdDisplay";

interface NodeMenuProps {
  targetId: string | null;
  onClose: () => void;
}

/**
 * A folded Group's hub gets the Group's menu (scene-ux 089); every other node, the plain node menu.
 * Whether a node is a hub is read when the menu mounts: the menu remounts on every open.
 */
export const NodeMenu = ({ targetId, onClose }: NodeMenuProps) => {
  const { brain } = useGraphStore();
  return targetId && foldHubOf(brain, targetId) ? (
    <HubMenu hubId={targetId} onClose={onClose} />
  ) : (
    <PlainNodeMenu targetId={targetId} onClose={onClose} />
  );
};

/** The node's actions are the Inspector header's too: one list, `useNodeActions`. */
const PlainNodeMenu = ({ targetId, onClose }: NodeMenuProps) => {
  const { brain } = useGraphStore();
  const actions = useNodeActions(targetId, onClose);
  // The header says which node the menu is for: the stored label, else a humanized id.
  const headerLabel = useMemo(() => {
    if (!targetId) return "";
    const attrs = brain.graph.hasNode(targetId) ? brain.graph.getNodeAttributes(targetId) : {};
    return getDisplayLabel((attrs ?? {}) as Record<string, unknown>, targetId);
  }, [brain, targetId]);

  return (
    <>
      <MenuHeader>{headerLabel}</MenuHeader>
      <MenuSeparator />
      {actions.map((action, index) => (
        <Fragment key={action.id}>
          {action.tool && !actions[index - 1]?.tool ? <MenuSeparator /> : null}
          <MenuItem onClick={action.run} title={action.title} shortcut={action.shortcut} hint={action.hint}>
            <span className="min-w-0 max-w-[16rem] truncate" title={action.label}>{action.label}</span>
          </MenuItem>
        </Fragment>
      ))}
    </>
  );
};
