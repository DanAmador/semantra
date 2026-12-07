// Owns pending-change -> active-lerp -> current-value mechanics for one entity type (nodes or edges), keyed by `${entityId}:${attributeName}`; independent of AttributeAccumulator's batch glue.

interface PendingChange {
  entityId: string;
  attributeName: string;
  from: number;
  to: number;
  lerpable: boolean;
}

interface ActiveLerp {
  entityId: string;
  attributeName: string;
  from: number;
  to: number;
  progress: number; // 0 to 1
  durationMs: number;
  elapsedMs: number;
}

/** A single attribute value produced during a tick. */
export interface LerpSample {
  entityId: string;
  attributeName: string;
  value: number;
}

const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);

export class LerpTransitionQueue {
  private pending = new Map<string, PendingChange>();
  private active = new Map<string, ActiveLerp>();
  private currentValues = new Map<string, Map<string, number>>();
  private completed: string[] = [];

  constructor(private readonly durationMs: number) {}

  /** Queue (or overwrite) a pending change for an attribute. */
  setPending(
    entityId: string,
    attributeName: string,
    from: number,
    to: number,
    lerpable: boolean,
  ): void {
    this.pending.set(`${entityId}:${attributeName}`, {
      entityId,
      attributeName,
      from,
      to,
      lerpable,
    });
  }

  /** Current (lerped or immediate) value of an attribute, if any. */
  getValue(entityId: string, attributeName: string): number | undefined {
    return this.currentValues.get(entityId)?.get(attributeName);
  }

  /** Set the current value of an attribute directly. */
  setValue(entityId: string, attributeName: string, value: number): void {
    let map = this.currentValues.get(entityId);
    if (!map) {
      map = new Map();
      this.currentValues.set(entityId, map);
    }
    map.set(attributeName, value);
  }

  // Converts pending changes into active lerps; non-lerpable changes are applied immediately as current values.
  processQueue(): void {
    for (const [key, change] of this.pending) {
      if (change.lerpable) {
        this.active.set(key, {
          entityId: change.entityId,
          attributeName: change.attributeName,
          from: change.from,
          to: change.to,
          progress: 0,
          durationMs: this.durationMs,
          elapsedMs: 0,
        });
      } else {
        this.setValue(change.entityId, change.attributeName, change.to);
      }
    }
    this.pending.clear();
  }

  hasActiveLerps(): boolean {
    return this.active.size > 0;
  }

  // Advances all active lerps by `deltaMs`, writing each value back and forwarding it to `onSample`; completed lerps are removed.
  tick(deltaMs: number, onSample: (sample: LerpSample) => void): void {
    const completed = this.completed;
    completed.length = 0;

    for (const [key, lerp] of this.active) {
      lerp.elapsedMs += deltaMs;
      lerp.progress = Math.min(lerp.elapsedMs / lerp.durationMs, 1);

      const easedProgress = easeOutCubic(lerp.progress);
      const value = lerp.from + (lerp.to - lerp.from) * easedProgress;
      this.setValue(lerp.entityId, lerp.attributeName, value);
      onSample({
        entityId: lerp.entityId,
        attributeName: lerp.attributeName,
        value,
      });

      if (lerp.progress >= 1) {
        completed.push(key);
      }
    }

    for (const key of completed) {
      this.active.delete(key);
    }
  }

  /** Pins one attribute at `value`, cancelling any pending/in-flight lerp, so a stale
   * transition can't drive it to the wrong target (e.g. a rapid hover/unhover flip). */
  settle(entityId: string, attributeName: string, value: number): void {
    const key = `${entityId}:${attributeName}`;
    this.pending.delete(key);
    this.active.delete(key);
    this.setValue(entityId, attributeName, value);
  }

  /** Drop pending changes and active lerps for one entity (keeps values). */
  removeInFlight(entityId: string): void {
    const prefix = `${entityId}:`;
    for (const key of this.pending.keys()) {
      if (key.startsWith(prefix)) this.pending.delete(key);
    }
    for (const key of this.active.keys()) {
      if (key.startsWith(prefix)) this.active.delete(key);
    }
  }

  /** Remove all state for one entity. */
  remove(entityId: string): void {
    this.removeInFlight(entityId);
    this.currentValues.delete(entityId);
  }

  /** Clear pending changes, active lerps, and current values. */
  clear(): void {
    this.pending.clear();
    this.active.clear();
    this.currentValues.clear();
  }
}
