import type { MutableRefObject } from "react";
import type { Camera, Vector3Like, WebGLRenderer } from "three";
import { create } from "zustand";

import type { SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import type {
  AllIntents,
  DragEndIntent,
  DragStartIntent,
  DragUpdateIntent,
} from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { selectNode } from "@/features/interaction/state/selectionActions";
import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";
import { createCameraLockToken } from "@/features/interaction/utils";
import {
  nodesInScreenRect,
  projectWorldToClient,
  screenRectFromPoints,
  type PixelPoint,
  type ScreenRect,
  type WorldProjector,
} from "@/features/interaction/utils/screenRectSelection";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";

/** Screen-space rect the in-flight marquee is drawing, or `null` when idle. Fed by `MarqueeSelectHandler`, read by `MarqueeOverlay`. */
interface MarqueeRectStoreState {
  rect: ScreenRect | null;
  setRect: (rect: ScreenRect | null) => void;
}

export const useMarqueeRectStore = create<MarqueeRectStoreState>((set) => ({
  rect: null,
  setRect: (rect) => set({ rect }),
}));

type SelectionMode = "add" | "replace";

interface CameraLock {
  acquire: () => void;
  release: () => void;
}

/** Fully-injected dependencies, keeps the handler pure/testable off the R3F tree. */
export interface MarqueeSelectHandlerDeps {
  /** Live/rendered node ids in the scene (the marquee candidate pool). */
  getCandidateNodeIds: () => Iterable<string>;
  readWorldPosition: (id: string) => Vector3Like | null;
  project: WorldProjector;
  commit: (ids: string[], mode: SelectionMode) => void;
  /** Whether the touch selection tool is armed (long-press / toggle). */
  isArmedForTouch: () => boolean;
  setOverlayRect: (rect: ScreenRect | null) => void;
  /** Live "will be selected" preview, routed through the transient `system:preview` STYLE query so only boundary nodes diff per move. Optional. */
  setPreview?: (ids: string[]) => void;
  /** Override for tests; defaults to the shared camera-lock token. */
  cameraLock?: CameraLock;
}

/**
 * Marquee (box) selection. Registered first with hard-consume so while armed it
 * swallows canvas drag intents before node-drag/camera see them (no per-handler
 * phase plumbing exists otherwise). Armed by Shift on desktop or `selectionToolStore`
 * on touch; unarmed, `canHandle` returns false and other handlers see the intent.
 */
export class MarqueeSelectHandler implements InteractionHandler {
  private active = false;
  private startScreen: PixelPoint | null = null;
  private currentScreen: PixelPoint | null = null;
  private readonly cameraLock: CameraLock;

  constructor(private deps: MarqueeSelectHandlerDeps) {
    this.cameraLock = deps.cameraLock ?? createCameraLockToken("marquee-select");
  }

  private isArmed(intent: AllIntents): boolean {
    if (intent.modifiers.shift) return true;
    if (intent.pointer.source === "touch" && this.deps.isArmedForTouch()) return true;
    return false;
  }

  canHandle(intent: AllIntents): boolean {
    if (intent.type === "dragUpdate" || intent.type === "dragEnd") {
      // Own the whole gesture once armed, even if the modifier is released mid-drag.
      return this.active;
    }
    if (intent.type === "dragStart") {
      return intent.target.type === "canvas" && this.isArmed(intent);
    }
    return false;
  }

  handle(intent: AllIntents): boolean {
    switch (intent.type) {
      case "dragStart":
        return this.handleStart(intent as DragStartIntent);
      case "dragUpdate":
        return this.handleUpdate(intent as DragUpdateIntent);
      case "dragEnd":
        return this.handleEnd(intent as DragEndIntent);
      default:
        return false;
    }
  }

  private handleStart(intent: DragStartIntent): boolean {
    this.cameraLock.acquire();
    this.active = true;
    const point: PixelPoint = {
      x: intent.screenPosition.x,
      y: intent.screenPosition.y,
    };
    this.startScreen = point;
    this.currentScreen = point;
    this.pushRect();
    return true;
  }

  private handleUpdate(intent: DragUpdateIntent): boolean {
    if (!this.active || !this.startScreen) return false;
    this.currentScreen = {
      x: intent.screenPosition.x,
      y: intent.screenPosition.y,
    };
    this.pushRect();
    // Live preview: emphasize the nodes the box currently contains.
    this.deps.setPreview?.(this.hitsInCurrentRect());
    return true;
  }

  private handleEnd(intent: DragEndIntent): boolean {
    if (!this.active) return false;
    const ids = this.hitsInCurrentRect();
    if (this.currentRect()) {
      // Shift held at release adds to the selection; otherwise replace.
      const mode: SelectionMode = intent.modifiers.shift ? "add" : "replace";
      this.deps.commit(ids, mode);
    }
    // Committed nodes become `isActive` (outranks `isPreviewed`), so no flicker on handoff.
    this.reset();
    return true;
  }

  private currentRect(): ScreenRect | null {
    if (!this.startScreen || !this.currentScreen) return null;
    return screenRectFromPoints(this.startScreen, this.currentScreen);
  }

  /** Nodes whose projected screen point falls in the current box (empty if no rect). */
  private hitsInCurrentRect(): string[] {
    const rect = this.currentRect();
    if (!rect) return [];
    return nodesInScreenRect(
      rect,
      this.deps.getCandidateNodeIds(),
      this.deps.readWorldPosition,
      this.deps.project,
    );
  }

  private pushRect(): void {
    this.deps.setOverlayRect(this.currentRect());
  }

  private reset(): void {
    this.active = false;
    this.startScreen = null;
    this.currentScreen = null;
    this.cameraLock.release();
    this.deps.setOverlayRect(null);
    this.deps.setPreview?.([]);
  }

  /** Abort any in-flight gesture (e.g. on unmount); releases the camera lock. */
  public release(): void {
    if (this.active) this.reset();
  }
}

/** R3F dependencies the production handler needs (structural subset of the engine deps). */
interface MarqueeSelectRuntimeDeps {
  camera: Camera;
  gl: WebGLRenderer;
  nodeLookupRef: MutableRefObject<Map<string, SimulationNode>>;
  nodeGpuPoolRef: MutableRefObject<NodeGpuPool>;
}

/** Wires the marquee handler to the running scene: node lookup, GPU-pool positions, camera projection, `selectNode` commit, and touch-arm state. */
export const createMarqueeSelectHandler = (
  deps: MarqueeSelectRuntimeDeps,
): MarqueeSelectHandler =>
  new MarqueeSelectHandler({
    getCandidateNodeIds: () => {
      const graph = useGraphStore.getState().brain.graph;
      return Array.from(deps.nodeLookupRef.current.keys()).filter(
        (id) => graph.hasNode(id) && graph.getNodeAttribute(id, "active") !== false,
      );
    },
    readWorldPosition: (id) => deps.nodeGpuPoolRef.current.readPosition(id),
    project: (world) => projectWorldToClient(deps.camera, deps.gl.domElement, world),
    commit: (ids, mode) => selectNode(ids, mode),
    isArmedForTouch: () => {
      const state = useSelectionToolStore.getState();
      return state.tool === "select" || state.marquee;
    },
    setOverlayRect: (rect) => useMarqueeRectStore.getState().setRect(rect),
    // Live "these will be selected" emphasis via the transient system:preview query.
    setPreview: (ids) => useOntologyPreviewStore.getState().setPreview(ids, []),
  });
