import { useEffect } from "react";

import { useGraphStore } from "@/entities/brain/store";
import type { ContextMenuIntent } from "@/features/interaction/intents";
import { registerContextMenuProvider } from "@/features/interaction/menus/contextMenuRegistry";
import type { ContextMenuProviderSpec } from "@/features/interaction/menus/types";
import { pickedEdgeAt } from "@/features/interaction/state/edgePickStore";
import type { RadialMenuMode } from "@/features/interaction/state/radialMenuStore";
import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";
import { useSinkSelectionStore } from "@/features/interaction/state/sinkSelectionStore";
import { useTerritoryHoverStore } from "@/features/scene/graph/view/Graph/Territories/territoryHoverStore";

type ContextMenuPayloadValue =
  | object
  | string
  | number
  | boolean
  | null
  | undefined;

const hasWorldPosition = (intent: ContextMenuIntent) =>
  Boolean(intent.target.worldPosition);

const openMenuAtIntentPosition = (
  intent: ContextMenuIntent,
  targetType: Exclude<RadialMenuMode, null>,
  targetId: string | null,
  payload?: Readonly<Record<string, ContextMenuPayloadValue>>
) => {
  const worldPos = intent.target.worldPosition;
  const screenPos = intent.screenPosition;
  if (!worldPos || !screenPos) return;

  useRadialMenuStore.getState().openMenu(
    worldPos,
    screenPos,
    targetType,
    targetId,
    payload ?? { position: worldPos }
  );
};

const createContextMenuProviders = (): ContextMenuProviderSpec[] => [
  {
    id: "canvas-shift",
    priority: 100,
    canOpen: (intent: ContextMenuIntent) => {
      if (!intent.modifiers.shift) return false;
      if (intent.target.type === "ui") return false;
      return hasWorldPosition(intent);
    },
    open: (intent: ContextMenuIntent) => {
      openMenuAtIntentPosition(intent, "canvas", null);
    },
  },
  {
    id: "node-menu",
    priority: 50,
    canOpen: (intent: ContextMenuIntent) => {
      if (intent.modifiers.shift) return false;
      if (intent.target.type !== "node") return false;
      if (!intent.target.id) return false;
      return hasWorldPosition(intent);
    },
    open: (intent: ContextMenuIntent) => {
      const worldPos = intent.target.worldPosition;
      const targetId = intent.target.id;
      if (!worldPos || !targetId) return;
      const attrs = useGraphStore.getState().brain.getNodeAttributes(targetId);
      if (!attrs) return;
      openMenuAtIntentPosition(intent, "node", targetId, {
        ...attrs,
        x: worldPos.x,
        y: worldPos.y,
        z: worldPos.z,
      });
    },
  },
  {
    id: "semantic-sink-menu",
    priority: 40,
    canOpen: (intent: ContextMenuIntent) => {
      if (intent.modifiers.shift) return false;
      if (intent.target.type !== "semanticSink") return false;
      if (!intent.target.id) return false;
      return hasWorldPosition(intent);
    },
    open: (intent: ContextMenuIntent) => {
      const targetId = intent.target.id;
      if (!targetId) return;
      useSinkSelectionStore.getState().selectSink({
        type: "semanticSink",
        id: targetId,
      });
      openMenuAtIntentPosition(intent, "semanticSink", targetId, {
        anchorBounds: intent.target.getScreenBounds?.(),
      });
    },
  },
  {
    id: "gravity-sink-menu",
    priority: 40,
    canOpen: (intent: ContextMenuIntent) => {
      if (intent.modifiers.shift) return false;
      if (intent.target.type !== "gravitySink") return false;
      return hasWorldPosition(intent);
    },
    open: (intent: ContextMenuIntent) => {
      openMenuAtIntentPosition(intent, "gravitySink", intent.target.id ?? null);
    },
  },
  {
    // A right-click on a connection opens its menu (#148 M5); the pointer's right press asked
    // the edge picker what was under it (`edgePickStore`).
    id: "edge-menu",
    priority: 30,
    canOpen: (intent: ContextMenuIntent) => {
      if (intent.modifiers.shift) return false;
      if (intent.target.type !== "canvas") return false;
      const edgeId = pickedEdgeAt(intent.screenPosition.x, intent.screenPosition.y);
      if (!edgeId || !useGraphStore.getState().brain.graph.hasEdge(edgeId)) return false;
      return hasWorldPosition(intent);
    },
    open: (intent: ContextMenuIntent) => {
      const edgeId = pickedEdgeAt(intent.screenPosition.x, intent.screenPosition.y);
      if (edgeId) openMenuAtIntentPosition(intent, "edge", edgeId);
    },
  },
  {
    // Inside a territory, the canvas is its Group (#148 M1: it got the nearest part's menu, or
    // none): its own actions, then the canvas's.
    id: "group-menu",
    priority: 20,
    canOpen: (intent: ContextMenuIntent) => {
      if (intent.modifiers.shift) return false;
      if (intent.target.type !== "canvas") return false;
      if (!useTerritoryHoverStore.getState().hover?.group) return false;
      return hasWorldPosition(intent);
    },
    open: (intent: ContextMenuIntent) => {
      const group = useTerritoryHoverStore.getState().hover?.group;
      if (!group) return;
      openMenuAtIntentPosition(intent, "group", group.groupId, { group });
    },
  },
  {
    id: "canvas-menu",
    priority: 10,
    canOpen: (intent: ContextMenuIntent) => {
      if (intent.modifiers.shift) return false;
      if (intent.target.type !== "canvas") return false;
      return hasWorldPosition(intent);
    },
    open: (intent: ContextMenuIntent) => {
      openMenuAtIntentPosition(intent, "canvas", null);
    },
  },
];

export const useRegisterContextMenuProviders = () => {
  useEffect(() => {
    const unregisterProviders = createContextMenuProviders().map((provider) =>
      registerContextMenuProvider(provider)
    );

    return () => {
      unregisterProviders.forEach((unregister) => unregister());
    };
  }, []);
};
