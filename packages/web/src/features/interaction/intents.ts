import type { Vector3Like } from "three";

import type { SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import type { ScreenPosition } from "@/features/interaction/types";

/** Identifies the pointer/controller producing the event */
export interface PointerId {
  id: number; // Unique pointer identifier
  source: "mouse" | "touch" | "pen" | "keyboard" | "xr-controller" | "xr-hand";
  hand?: "left" | "right"; // For XR inputs
}

export type InteractionTargetType =
  | "node"
  | "canvas"
  | "ui"
  | "gravitySink"
  | "semanticSink";

export interface InteractionTargetSummary {
  type: InteractionTargetType;
  id: string | null;
  worldPosition?: Vector3Like | undefined;
}

export interface InteractionTargetPayload {
  target: InteractionTargetSummary;
  node?: SimulationNode;
}

/** Target of an interaction */
export interface InteractionTarget {
  type: InteractionTargetType;
  id: string | null; // Entity ID or null for canvas
  worldPosition?: Vector3Like | undefined; // 3D position in world space
  payload?: InteractionTargetPayload;
  /** Client-pixel bounds of a rendered target, read only when opening its menu. */
  getScreenBounds?: () => Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom"> | null;
}

/** Base intent structure */
interface InteractionIntent<T extends string = string> {
  type: T;
  pointer: PointerId;
  target: InteractionTarget;
  timestamp: number;
  modifiers: { shift: boolean; ctrl: boolean; alt: boolean; meta: boolean };
}

// Semantic intent types
type HoverIntent = InteractionIntent<"hover">;
type HoverEndIntent = InteractionIntent<"hoverEnd">;

/**
 * Touch long-press "release in place" on a node. Carries no extra fields; routed
 * to `ExploreHandler`, which opens Node Details and selects the node (same
 * effect as the context menu's "Explore" item).
 */
export type ExploreIntent = InteractionIntent<"explore">;

export type SelectEndIntent = InteractionIntent<"selectEnd"> & {
  wasDrag: boolean;
  mode?: SelectionModeIntent;
};
type SelectionModeIntent = "add" | "remove" | "replace";
type SelectEdgesIntent = InteractionIntent<"selectEdges"> & {
  edgeKeys: string[];
  mode?: SelectionModeIntent;
};

export type DragStartIntent = InteractionIntent<"dragStart"> & {
  worldAnchor: Vector3Like;
  /** Where the pointer is as the drag is recognised, a few pixels past where it went down. */
  screenPosition: ScreenPosition;
  /** Where the pointer went down (client coordinates), when the gesture knows it. */
  originScreenPosition?: ScreenPosition;
};
export type DragUpdateIntent = InteractionIntent<"dragUpdate"> & {
  screenPosition: ScreenPosition;
};
export type DragEndIntent = InteractionIntent<"dragEnd">;

export type ContextMenuIntent = InteractionIntent<"contextMenu"> & {
  screenPosition: ScreenPosition;
};

type ClearIntent = InteractionIntent<"clear"> & {
  source: "keyboard" | "pointer";
  selectionTarget?: "all" | "nodes" | "edges";
};

type PathLabelShowIntent = InteractionIntent<"pathLabelShow"> & {
  source: "keyboard";
};

type PathLabelHideIntent = InteractionIntent<"pathLabelHide"> & {
  source: "keyboard";
};

type ReorderIntent = InteractionIntent<"reorder"> & { source: "keyboard" };

export type CameraFocusIntent = Omit<InteractionIntent<"cameraFocus">, "target"> & {
  mode: "manual" | "nudge";
  target:
    | { type: "centroid" }
    | { type: "node"; id: string }
    | { type: "point"; position: Vector3Like }
    // An explicit id set: task 09's query-result / timeline-block framing.
    // Unlike "node", this never anchors the orbit target to a single node.
    // `tight` (the arrow keys' walk): the ids fill the view, with a margin, instead of the shared
    // framing floor, which keeps a share of the scene around a small set.
    | { type: "nodes"; ids: string[]; tight?: boolean };
};

export type AllIntents =
  | HoverIntent
  | HoverEndIntent
  | ExploreIntent
  | SelectEndIntent
  | SelectEdgesIntent
  | DragStartIntent
  | DragUpdateIntent
  | DragEndIntent
  | ContextMenuIntent
  | ClearIntent
  | PathLabelShowIntent
  | PathLabelHideIntent
  | ReorderIntent
  | CameraFocusIntent;
