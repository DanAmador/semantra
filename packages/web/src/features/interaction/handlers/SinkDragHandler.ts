import {
  Vector3,
  Vector3Like,
  type Camera,
  type Raycaster,
  type WebGLRenderer,
} from "three";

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
  InteractionTarget,
} from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { createCameraLockToken } from "@/features/interaction/utils";
import { type PlaneDragSession } from "@/features/interaction/utils";
import type { SimulationWarmRequest } from "@/shared/types/simulation";

interface SinkDragDependencies {
  camera: Camera;
  raycaster: Raycaster;
  gl: WebGLRenderer;
}

interface SinkDragConfig {
  responderId: string;
  targetType: InteractionTarget["type"];
  specId: string;
}

export class SinkDragHandler implements InteractionHandler {
  private targetId: string | null = null;
  private session: PlaneDragSession | null = null;
  private warmReason: string | null = null;
  private v3HitScratch = new Vector3();
  private cameraLock = createCameraLockToken("sink-drag");

  constructor(
    private getCanInteract: () => boolean,
    private simulationActions: {
      beginSinkDrag: () => void;
      endSinkDrag: () => void;
      warmSimulation: (reason: string, options?: Partial<SimulationWarmRequest>) => void;
      coolSimulation: (reason: string) => void;
      patchSinkPositionById: (
        specId: string,
        sinkId: string,
        position: Vector3Like
      ) => void;
      getSinkWorldPosition: (specId: string, sinkId: string) => Vector3Like | null;
      isSinkActive?: (specId: string, sinkId: string) => boolean;
    },
    private deps: SinkDragDependencies,
    private config: SinkDragConfig
  ) {}

  canHandle(intent: AllIntents): boolean {
    return (
      (intent.type === "dragStart" ||
        intent.type === "dragUpdate" ||
        intent.type === "dragEnd") &&
      intent.target.type === this.config.targetType &&
      "id" in intent.target &&
      typeof intent.target.id === "string"
    );
  }

  handle(intent: AllIntents): boolean {
    if (
      intent.type !== "dragStart" &&
      intent.type !== "dragUpdate" &&
      intent.type !== "dragEnd"
    ) {
      return false;
    }
    if (!("id" in intent.target) || typeof intent.target.id !== "string") {
      return false;
    }
    const targetId = intent.target.id;
    if (!targetId) return false;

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

    const targetId = intent.target.id;
    if (!targetId) return false;

    const pos = this.simulationActions.getSinkWorldPosition(this.config.specId, targetId);
    if (!pos) return false;

    const sinkPos = new Vector3(pos.x, pos.y, pos.z);

    const { session } = startPlaneDragSession({
      camera: this.deps.camera,
      raycaster: this.deps.raycaster,
      element: this.deps.gl.domElement,
      screen: {
        x: intent.screenPosition.x,
        y: intent.screenPosition.y,
        kind: "client",
      },
      anchor: sinkPos,
      cameraLock: this.cameraLock,
    });

    this.targetId = targetId;
    this.session = session;

    this.simulationActions.beginSinkDrag();

    const isActive = this.simulationActions.isSinkActive
      ? this.simulationActions.isSinkActive(this.config.specId, targetId)
      : true;

    if (isActive) {
      this.warmReason = `${this.config.responderId}:${targetId}:drag`;
      this.simulationActions.warmSimulation(this.warmReason, {
        alphaTarget: 0.45,
        alpha: 0.3,
      });
    }

    return true;
  }

  private handleDragUpdate(intent: DragUpdateIntent): boolean {
    if (!this.session || this.targetId !== intent.target.id) return false;

    const hitPoint = samplePlaneDragHit({
      session: this.session,
      camera: this.deps.camera,
      raycaster: this.deps.raycaster,
      element: this.deps.gl.domElement,
      screen: {
        x: intent.screenPosition.x,
        y: intent.screenPosition.y,
        kind: "client",
      },
      out: this.v3HitScratch,
    });

    if (!hitPoint) return true;

    const nextPos = hitPoint.clone().sub(this.session.offset);

    if (this.targetId) {
      this.simulationActions.patchSinkPositionById(this.config.specId, this.targetId, {
        x: nextPos.x,
        y: nextPos.y,
        z: nextPos.z,
      });
    }

    return true;
  }

  private handleDragEnd(_intent: DragEndIntent): boolean {
    this.release();
    return true;
  }

  public release(): void {
    if (!this.targetId) return;

    this.simulationActions.endSinkDrag();
    if (this.warmReason) {
      this.simulationActions.coolSimulation(this.warmReason);
    }

    this.targetId = null;
    this.warmReason = null;
    endPlaneDragSession({
      cameraLock: this.cameraLock,
      clearSession: () => {
        this.session = null;
      },
    });
  }
}
