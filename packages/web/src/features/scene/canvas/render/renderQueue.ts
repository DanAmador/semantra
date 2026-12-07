type Listener = () => void;

class RenderQueue {
  private frameRequestCounter = 0;
  private continuousReasons = new Map<string, number>();
  private continuousTotal = 0;
  private listeners = new Set<Listener>();
  private activeBooleans = new Map<string, boolean>();

  getState() {
    return {
      frameRequestCounter: this.frameRequestCounter,
      continuousTotal: this.continuousTotal,
    };
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    for (const listener of this.listeners) {
      listener();
    }
  }

  requestFrame(_reason?: string) {
    this.frameRequestCounter++;
    this.emit();
  }

  beginContinuous(reason: string) {
    const current = this.continuousReasons.get(reason) ?? 0;
    this.continuousReasons.set(reason, current + 1);
    this.continuousTotal++;
    this.emit();
  }

  endContinuous(reason: string) {
    const current = this.continuousReasons.get(reason) ?? 0;
    if (current > 0) {
      this.continuousReasons.set(reason, current - 1);
      this.continuousTotal = Math.max(0, this.continuousTotal - 1);
      this.emit();
    }
  }

  setContinuous(reason: string, active: boolean) {
    const wasActive = this.activeBooleans.get(reason) ?? false;
    if (wasActive === active) return;
    this.activeBooleans.set(reason, active);
    if (active) {
      this.beginContinuous(reason);
    } else {
      this.endContinuous(reason);
    }
  }
}

export const renderQueue = new RenderQueue();
