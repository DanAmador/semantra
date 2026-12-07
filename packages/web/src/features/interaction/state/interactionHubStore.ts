import { create } from "zustand";

import type { AllIntents, InteractionTarget } from "@/features/interaction/intents";
import {
  type InteractionHandler,
} from "@/features/interaction/InteractionRegistry";
import { PhasedInteractionRegistry } from "@/features/interaction/registry/PhasedInteractionRegistry";
import { extractEventFields , withTargetPayload } from "@/features/interaction/utils";

/** Partial intent without the common fields that are extracted from the event */
export type PartialIntent = AllIntents extends infer T
  ? T extends AllIntents
    ? Omit<T, "pointer" | "timestamp" | "modifiers">
    : never
  : never;

interface InteractionHubState {
  registry: PhasedInteractionRegistry;

  contextMenuSuppressUntil: number;

  /**
   * True for exactly the span of a camera drag (pan/orbit) that has moved the
   * camera, so a right-click menu doesn't open when the drag ends over
   * anything, canvas or node. Distinct from `contextMenuSuppressUntil` (a
   * node's own pointerdown-armed, time-boxed, canvas-only window): the two
   * guard different pointers and must never share a flag, or fixing one
   * gesture's menu suppresses the other's genuine click (see cameraDragMenuGuard.ts
   * and usePointerAdapter.ts's `shouldSuppressContextMenu`).
   */
  cameraDragSuppressingContextMenu: boolean;

  dispatch: (
    event: PointerEvent | MouseEvent | KeyboardEvent,
    partialIntent: PartialIntent
  ) => void;
  dispatchIntent: (
    partialIntent: PartialIntent,
    meta?: Partial<Pick<AllIntents, "pointer" | "timestamp" | "modifiers">>
  ) => void;

  registerHandler: (name: string, handler: InteractionHandler) => void;
  unregisterHandler: (name: string) => void;

  suppressContextMenuFor: (ms: number) => void;
  isContextMenuSuppressed: () => boolean;

  setCameraDragSuppressingContextMenu: (value: boolean) => void;
  isCameraDragSuppressingContextMenu: () => boolean;
}

export const useInteractionHubStore = create<InteractionHubState>((set, get) => {
  const registry = new PhasedInteractionRegistry();
  const defaultModifiers = {
    shift: false,
    ctrl: false,
    alt: false,
    meta: false,
  };

  const routeIntent = (intent: AllIntents) => {
    get().registry.handleIntent(intent);
  };

  const withResolvedTarget = (partialIntent: PartialIntent): PartialIntent => {
    const target =
      "id" in partialIntent.target
        ? withTargetPayload(partialIntent.target as InteractionTarget) ?? partialIntent.target
        : partialIntent.target;
    return {
      ...partialIntent,
      target,
    } as PartialIntent;
  };

  const dispatch = (
    event: PointerEvent | MouseEvent | KeyboardEvent,
    partialIntent: PartialIntent
  ) => {
    const { pointer, timestamp, modifiers } = extractEventFields(event);
    const resolvedIntent = withResolvedTarget(partialIntent);

    const intent: AllIntents = {
      ...resolvedIntent,
      pointer,
      timestamp,
      modifiers,
    } as AllIntents;

    routeIntent(intent);
  };

  const dispatchIntent = (
    partialIntent: PartialIntent,
    meta?: Partial<Pick<AllIntents, "pointer" | "timestamp" | "modifiers">>
  ) => {
    const now = Date.now();
    const resolvedIntent = withResolvedTarget(partialIntent);
    const intent: AllIntents = {
      ...resolvedIntent,
      pointer: meta?.pointer ?? { id: -1, source: "mouse" },
      timestamp: meta?.timestamp ?? now,
      modifiers: meta?.modifiers ?? defaultModifiers,
    } as AllIntents;

    routeIntent(intent);
  };

  return {
    registry,
    contextMenuSuppressUntil: 0,
    cameraDragSuppressingContextMenu: false,

    dispatch,
    dispatchIntent,

    registerHandler: (name, handler) => {
      get().registry.register(name, handler);
    },

    unregisterHandler: (name) => {
      get().registry.unregister(name);
    },

    suppressContextMenuFor: (ms) => {
      const until = Date.now() + Math.max(0, ms);
      set({ contextMenuSuppressUntil: until });
    },

    isContextMenuSuppressed: () => Date.now() < get().contextMenuSuppressUntil,

    setCameraDragSuppressingContextMenu: (value) => {
      if (get().cameraDragSuppressingContextMenu !== value) {
        set({ cameraDragSuppressingContextMenu: value });
      }
    },

    isCameraDragSuppressingContextMenu: () => get().cameraDragSuppressingContextMenu,
  };
});

/**
 * Imperative convenience for pointer adapters: suppress the canvas context menu
 * for `ms` (the store floors negative values at 0).
 */
export const suppressCanvasContextMenu = (ms: number): void => {
  useInteractionHubStore.getState().suppressContextMenuFor(ms);
};

/**
 * Imperative convenience for the camera-drag menu guard
 * (`cameraDragMenuGuard.ts`): arm or disarm the camera-drag-only context-menu
 * suppression. Kept separate from `suppressCanvasContextMenu` so a node's own
 * pointerdown-armed suppression and a camera drag's suppression never share
 * one flag.
 */
export const setCameraDragMenuSuppression = (value: boolean): void => {
  useInteractionHubStore.getState().setCameraDragSuppressingContextMenu(value);
};
