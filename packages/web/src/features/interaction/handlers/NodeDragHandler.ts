import {
  Vector3,
  type Camera,
  type Raycaster,
  type Vector3Like,
  type WebGLRenderer,
} from "three";

import type { SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import {
  endPlaneDragSession,
  samplePlaneDragHit,
  startPlaneDragSession,
} from "@/features/interaction/handlers/shared/planeDragLifecycle";
import type {
  AllIntents,
  DragEndIntent,
  DragStartIntent,
  DragUpdateIntent,
} from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { pinNodes } from "@/features/interaction/lib/pinNodes";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import {
  createCameraLockToken,
  subscribePointerLifecycle,
  type PlaneDragSession,
} from "@/features/interaction/utils";
import {
  heatDraggedNodes,
  holdsReleasedNodes,
  releaseDraggedNodes,
} from "@/features/scene/graph/simulation/state/dragPhysics";
import { SIM_STEP_MS } from "@/features/scene/graph/simulation/worker/workerTiming";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import { prefersReducedMotion as prefersReducedMotionDefault } from "@/shared/lib/motion";
import type { SimulationWarmRequest } from "@/shared/types/simulation";

interface DraggedNode {
  node: SimulationNode;
  start: [number, number, number];
}

interface NodeDragDependencies {
  camera: Camera;
  raycaster: Raycaster;
  gl: WebGLRenderer;
  nodeLookupRef: React.MutableRefObject<Map<string, SimulationNode>>;
  nodeGpuPoolRef: React.MutableRefObject<NodeGpuPool>;
}

const SOFT_RELEASE_DELAY_MS = 75;

/**
 * The warm request a drag holds (#67, #109): a keep-alive that keeps the
 * worker ticking and never touches the global alpha. A drag used to heat the
 * whole Scene (alpha 0.3, then 0.05) just so the dragged node's neighbours
 * would follow; every node far away moved too, and a layout that had stopped
 * short of its balance went on settling for seconds after the drop (#109:
 * "the whole cluster shifts"). The neighbourhood gets its own local heat in
 * the worker instead (`heatDraggedNodes`, see `d3Adapter/localHeat.ts`), and
 * the rest of the Scene keeps its own alpha.
 */
export const DRAG_WARM_REQUEST = { alpha: 0, alphaTarget: 0 } as const;

/**
 * Pointer samples within this long before the last one are averaged into the
 * release velocity, which smooths out the jitter of individual moves.
 */
export const RELEASE_VELOCITY_WINDOW_MS = 100;

/**
 * If the pointer stopped moving at least this long before the release, the
 * user set the node down: no fling.
 */
export const RELEASE_STILL_MS = 80;

/**
 * Cap on the release velocity (world units per simulation tick). A fast
 * flick glides for a short way (d3 keeps 60% of the velocity each tick, so a
 * capped release travels about 1.5 × 40 = 60 units before links take over)
 * instead of launching the node across the scene.
 */
export const MAX_RELEASE_SPEED = 40;

/** How a drag reaches the physics worker. Injectable for tests. */
export interface NodeDragPhysics {
  /** Heats the dragged nodes' neighbourhood for the duration of the drag. */
  heatNodes: (nodeIds: ReadonlySet<string>) => void;
  /** Ends the drag: the heat cools off and each listed node carries its
   *  velocity (world units per tick) on as inertia. */
  release: (velocities: ReadonlyMap<string, Vector3Like>) => void;
  /** Whether the current layout holds a released node where it comes to rest
   *  (every layout but Real places, where it springs back to its place). */
  holdsReleasedNodes: () => boolean;
}

const workerDragPhysics: NodeDragPhysics = {
  heatNodes: heatDraggedNodes,
  release: releaseDraggedNodes,
  holdsReleasedNodes,
};

/** How the handler listens for window blur / tab visibilitychange. Injectable for tests. */
type SubscribeLifecycle = typeof subscribePointerLifecycle;

interface PointerSample {
  t: number;
  x: number;
  y: number;
  z: number;
}

/**
 * Drags the node under the pointer (or the whole selection it belongs to).
 *
 * While held, a node sits under the cursor: it is pinned at the point the
 * pointer ray meets a plane facing the camera through the node, anchored where
 * the pointer went down (not where the drag gesture was recognised, a few
 * pixels on). The pinned position is what renders, in either lens.
 *
 * On release (#109) the node stays where it was let go: it is *held*, with no
 * pin and no force on it, so it keeps only the momentum of the throw. A node
 * set down rests exactly there; a flicked one glides a short way (#67) and
 * rests where the glide ends. Its neighbours, heated by the drag, settle
 * around it; the rest of the Scene does not move. A hold lasts until the node
 * is dragged again or the layout re-runs (a preset switch or reset, the 2D
 * and 3D switch, a Grouping re-layout). Real places is the exception: there a
 * released node springs back to its place, as the preset promises. Alt on
 * release pins the node instead (a Pin query, which also survives a re-run
 * layout) and does not hold it, so an Unpin lets it rejoin the layout.
 */
export class NodeDragHandler implements InteractionHandler {
  private leadNode: SimulationNode | null = null;
  private draggedNodes: DraggedNode[] = [];
  private dragSession: PlaneDragSession | null = null;
  private cameraLock = createCameraLockToken("node-drag");
  private intersectionPoint = new Vector3();
  private nodePosition = new Vector3();
  private dragAnchorStart = new Vector3();
  private warmReason: string | null = null;
  private releaseTimeoutId: number | null = null;
  private pendingSoftRelease: {
    warmReason: string | null;
  } | null = null;
  private draggedPositions = new Map<string, Vector3>();
  /** Recent lead-node positions (world) with the intent timestamps, for the
   *  release velocity. */
  private pointerSamples: PointerSample[] = [];
  /** Unsubscribes the focus-loss listener below; set only while a drag is active. */
  private lifecycleUnsubscribe: (() => void) | null = null;

  constructor(
    private getCanInteract: () => boolean,
    private getSelectedNodeIds: () => Set<string>,
    private simulationActions: {
      beginNodeDrag: (ids: Set<string>) => void;
      updateNodeDragPositions: (positions: Map<string, Vector3>) => void;
      endNodeDrag: (options?: { hold?: boolean }) => void;
      warmSimulation: (
        reason: string,
        options?: Partial<SimulationWarmRequest>,
      ) => void;
      coolSimulation: (reason: string) => void;
    },
    private deps: NodeDragDependencies,
    private physics: NodeDragPhysics = workerDragPhysics,
    private subscribeLifecycle: SubscribeLifecycle = subscribePointerLifecycle,
    private prefersReducedMotion: () => boolean = prefersReducedMotionDefault,
  ) {}

  canHandle(intent: AllIntents): boolean {
    // A finger dragging over a node turns the camera (`useInteractionLifecycle`); it never
    // picks the node up. On a phone nearly every drag starts on or by a node.
    if (intent.type === "dragStart" && intent.pointer.source === "touch") return false;
    return (
      (intent.type === "dragStart" ||
        intent.type === "dragUpdate" ||
        intent.type === "dragEnd") &&
      intent.target.type === "node" &&
      typeof intent.target.id === "string"
    );
  }

  handle(intent: AllIntents): boolean {
    switch (intent.type) {
      case "dragStart":
        return this.handleDragStart(intent as DragStartIntent);
      case "dragUpdate":
        return this.handleDragUpdate(intent as DragUpdateIntent);
      case "dragEnd":
        return this.handleDragEnd(intent as DragEndIntent);
      default:
        return false;
    }
  }

  private handleDragStart(intent: DragStartIntent): boolean {
    const canInteract = this.getCanInteract();
    if (!canInteract) return false;
    this.flushPendingSoftRelease();

    const nodeId = intent.target.id;
    if (!nodeId) return false;

    const node = this.deps.nodeLookupRef.current.get(nodeId);
    if (!node) return false;

    this.leadNode = node;

    // Get nodes to drag (multi-selection support)
    const nodesToDrag: SimulationNode[] = [];
    const selectedNodeIds = this.getSelectedNodeIds();

    if (selectedNodeIds.size > 0 && selectedNodeIds.has(nodeId)) {
      selectedNodeIds.forEach((selectedId) => {
        const selectedNode = this.deps.nodeLookupRef.current.get(selectedId);
        if (selectedNode) {
          nodesToDrag.push(selectedNode);
        }
      });
    } else {
      nodesToDrag.push(node);
    }

    this.draggedNodes = nodesToDrag.map((dragNode) => ({
      node: dragNode,
      start: this.readNodePosition(String(dragNode.id)),
    }));

    const draggedIds = new Set(nodesToDrag.map((dragNode) => String(dragNode.id)));
    this.simulationActions.beginNodeDrag(draggedIds);
    // Drag-affected nodes join the ephemeral active set so they render "active"
    // (glow + label) for the duration of the gesture.
    useSelectionStore.getState().setDragNodes(draggedIds);
    this.publishDragPositions();

    const leadPosition = this.readNodePosition(String(node.id));
    this.nodePosition.set(leadPosition[0], leadPosition[1], leadPosition[2]);
    // Anchored where the pointer went down: the gesture is only recognised a
    // few pixels on (more for a fast grab), and anchoring there left the node
    // trailing the cursor by that much for the whole drag.
    const anchorScreen = intent.originScreenPosition ?? intent.screenPosition;
    const { session, dragAnchorStart } = startPlaneDragSession({
      camera: this.deps.camera,
      raycaster: this.deps.raycaster,
      element: this.deps.gl.domElement,
      screen: {
        x: anchorScreen.x,
        y: anchorScreen.y,
        kind: "client",
      },
      anchor: this.nodePosition,
      cameraLock: this.cameraLock,
    });
    this.dragSession = session;
    this.dragAnchorStart.copy(dragAnchorStart);

    this.pointerSamples = [
      { t: intent.timestamp, x: leadPosition[0], y: leadPosition[1], z: leadPosition[2] },
    ];

    this.warmReason = `node-drag:${nodeId}`;
    // Keep-alive only: the neighbourhood's local heat moves it, the global
    // alpha (and so everything else) keeps its own course.
    this.simulationActions.warmSimulation(this.warmReason, { ...DRAG_WARM_REQUEST });
    this.physics.heatNodes(draggedIds);

    // Not every input type reliably fires `pointercancel` on focus loss (tab
    // switch, OS notification, backgrounding the window) — this ends the
    // drag exactly like pointercancel already does, so the local heat above
    // can never latch on an abandoned drag.
    this.lifecycleUnsubscribe?.();
    this.lifecycleUnsubscribe = this.subscribeLifecycle((event) => {
      if (event.type === "blur" || event.type === "visibilitychange") {
        this.releaseNodes();
      }
    });

    return true;
  }

  private handleDragUpdate(intent: DragUpdateIntent): boolean {
    if (this.draggedNodes.length === 0 || !this.leadNode || !this.dragSession) {
      return false;
    }

    const hitPoint = samplePlaneDragHit({
      session: this.dragSession,
      camera: this.deps.camera,
      raycaster: this.deps.raycaster,
      element: this.deps.gl.domElement,
      screen: {
        x: intent.screenPosition.x,
        y: intent.screenPosition.y,
        kind: "client",
      },
      out: this.intersectionPoint,
    });

    if (hitPoint) {
      const deltaX = hitPoint.x - this.dragAnchorStart.x;
      const deltaY = hitPoint.y - this.dragAnchorStart.y;
      const deltaZ = hitPoint.z - this.dragAnchorStart.z;

      this.draggedNodes.forEach(({ node, start }) => {
        const nodeId = String(node.id);
        const position = this.draggedPositions.get(nodeId);
        if (position) {
          position.x = start[0] + deltaX;
          position.y = start[1] + deltaY;
          position.z = start[2] + deltaZ;
        }
      });
      this.simulationActions.updateNodeDragPositions(this.draggedPositions);
      this.recordPointerSample(intent.timestamp, deltaX, deltaY, deltaZ);
    }

    return true;
  }

  private handleDragEnd(intent: DragEndIntent): boolean {
    const pinned = intent.modifiers.alt;
    if (pinned) {
      pinNodes(this.draggedNodes.map(({ node }) => String(node.id)));
    }
    // A pinned node stays where it was put, and so does every node when the
    // user has asked for reduced motion (the same "no eased motion" contract
    // CameraFocusHandler follows for camera transitions, shared/lib/motion.ts):
    // no fling either way.
    const suppressFling = pinned || this.prefersReducedMotion();
    this.releaseNodes(suppressFling ? null : this.releaseVelocity(intent.timestamp), { pinned });
    return true;
  }

  /**
   * Keeps the lead node's recent world positions: the drag start position
   * plus the pointer's movement since then.
   */
  private recordPointerSample(t: number, deltaX: number, deltaY: number, deltaZ: number) {
    const origin = this.draggedNodes[0]?.start;
    if (!origin) return;
    this.pointerSamples.push({ t, x: origin[0] + deltaX, y: origin[1] + deltaY, z: origin[2] + deltaZ });
    const oldest = t - RELEASE_VELOCITY_WINDOW_MS;
    while (this.pointerSamples.length > 2 && this.pointerSamples[0].t < oldest) {
      this.pointerSamples.shift();
    }
  }

  /**
   * The pointer's smoothed velocity at release, in world units per simulation
   * tick: the average over the last `RELEASE_VELOCITY_WINDOW_MS` of samples,
   * capped at `MAX_RELEASE_SPEED`. Null when the pointer had stopped before
   * the release (the node was set down, not thrown).
   */
  private releaseVelocity(releasedAt: number): Vector3Like | null {
    const samples = this.pointerSamples;
    const last = samples[samples.length - 1];
    if (!last || releasedAt - last.t >= RELEASE_STILL_MS) return null;
    const first =
      samples.find((sample) => sample.t >= last.t - RELEASE_VELOCITY_WINDOW_MS) ?? samples[0];
    const dt = last.t - first.t;
    if (!(dt > 0)) return null;
    const perTick = SIM_STEP_MS / dt;
    let vx = (last.x - first.x) * perTick;
    let vy = (last.y - first.y) * perTick;
    let vz = (last.z - first.z) * perTick;
    const speed = Math.hypot(vx, vy, vz);
    if (!(speed > 0)) return null;
    if (speed > MAX_RELEASE_SPEED) {
      const scale = MAX_RELEASE_SPEED / speed;
      vx *= scale;
      vy *= scale;
      vz *= scale;
    }
    return { x: vx, y: vy, z: vz };
  }

  /**
   * Ends the drag. `velocity` (world units per tick) is handed to every
   * dragged node as inertia; null releases them at rest. `pinned` (an Alt
   * release) pins instead of holding: a pin never leaves a hold behind it.
   */
  public releaseNodes(
    velocity: Vector3Like | null = null,
    { pinned = false }: { pinned?: boolean } = {},
  ): void {
    if (this.draggedNodes.length === 0) return;
    this.lifecycleUnsubscribe?.();
    this.lifecycleUnsubscribe = null;
    const releasedIds = this.draggedNodes.map(({ node }) => String(node.id));

    const warmReasonToCool = this.warmReason;

    this.pendingSoftRelease = {
      warmReason: warmReasonToCool,
    };
    this.draggedNodes = [];
    this.leadNode = null;
    endPlaneDragSession({
      cameraLock: this.cameraLock,
      clearSession: () => {
        this.dragSession = null;
      },
    });
    this.warmReason = null;

    // Unpins the nodes and holds them where they are (#109) in one constraint
    // post (synchronous here), so the release velocity below lands on held
    // nodes, never on free ones their links would pull back. A node Alt pins
    // is not held: once unpinned it must rejoin the layout, and a hold left
    // under the pin would keep it frozen there.
    this.simulationActions.endNodeDrag({ hold: !pinned && this.physics.holdsReleasedNodes() });
    useSelectionStore.getState().clearDragNodes();
    this.physics.release(
      new Map(velocity ? releasedIds.map((id) => [id, velocity] as const) : []),
    );
    this.pointerSamples = [];

    if (this.releaseTimeoutId != null) {
      window.clearTimeout(this.releaseTimeoutId);
    }
    this.releaseTimeoutId = window.setTimeout(() => {
      this.flushPendingSoftRelease();
    }, SOFT_RELEASE_DELAY_MS);
  }

  private flushPendingSoftRelease(): void {
    if (this.releaseTimeoutId != null) {
      window.clearTimeout(this.releaseTimeoutId);
      this.releaseTimeoutId = null;
    }

    if (!this.pendingSoftRelease) return;

    const { warmReason } = this.pendingSoftRelease;
    this.draggedPositions.clear();
    this.simulationActions.updateNodeDragPositions(this.draggedPositions);

    if (warmReason) {
      this.simulationActions.coolSimulation(warmReason);
    }

    this.pendingSoftRelease = null;
  }

  private readNodePosition(nodeId: string): [number, number, number] {
    const position = this.deps.nodeGpuPoolRef.current.readPosition(nodeId);
    if (!position) return [0, 0, 0];
    return [position.x, position.y, position.z];
  }

  private publishDragPositions(): void {
    this.draggedPositions.clear();
    this.draggedNodes.forEach(({ node, start }) => {
      this.draggedPositions.set(
        String(node.id),
        new Vector3(start[0], start[1], start[2]),
      );
    });
    this.simulationActions.updateNodeDragPositions(this.draggedPositions);
  }
}
