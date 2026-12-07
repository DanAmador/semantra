import { useSyncExternalStore } from "react";

/** Single oracle for pointer-type detection; the only place that should sniff `matchMedia` for pointer coarseness. */
export type PointerCapability = "fine" | "coarse";

const POINTER_COARSE_QUERY = "(pointer: coarse)";
const ANY_POINTER_COARSE_QUERY = "(any-pointer: coarse)";

type Listener = () => void;

const readMaxTouchPoints = (): number => {
  if (typeof navigator === "undefined") return 0;
  return (navigator as Navigator & { maxTouchPoints?: number }).maxTouchPoints ?? 0;
};

const detectPointerCapability = (): PointerCapability => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "fine";
  }
  const coarse =
    Boolean(window.matchMedia(POINTER_COARSE_QUERY)?.matches) ||
    Boolean(window.matchMedia(ANY_POINTER_COARSE_QUERY)?.matches) ||
    readMaxTouchPoints() > 0;
  return coarse ? "coarse" : "fine";
};

/** Tiny external store that lazily subscribes to both pointer media queries on first use, notifying only on flips (fine <-> coarse). */
class PointerCapabilityDetector {
  private capability: PointerCapability = detectPointerCapability();
  private readonly listeners = new Set<Listener>();
  private started = false;
  private mqlPointer: MediaQueryList | undefined;
  private mqlAnyPointer: MediaQueryList | undefined;

  private readonly handleChange = (): void => {
    const next = detectPointerCapability();
    if (next === this.capability) return;
    this.capability = next;
    this.listeners.forEach((listener) => listener());
  };

  private start(): void {
    if (this.started || typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    this.started = true;
    this.mqlPointer = window.matchMedia(POINTER_COARSE_QUERY);
    this.mqlAnyPointer = window.matchMedia(ANY_POINTER_COARSE_QUERY);
    this.mqlPointer?.addEventListener?.("change", this.handleChange);
    this.mqlAnyPointer?.addEventListener?.("change", this.handleChange);
  }

  getSnapshot = (): PointerCapability => this.capability;

  subscribe = (listener: Listener): (() => void) => {
    this.start();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

export const pointerCapabilityDetector = new PointerCapabilityDetector();

/** Non-hook getter for imperative code that can't call hooks. */
export const getPointerCapability = (): PointerCapability => pointerCapabilityDetector.getSnapshot();

/** React hook: re-renders when the pointer capability flips. */
export const usePointerCapability = (): PointerCapability =>
  useSyncExternalStore(
    pointerCapabilityDetector.subscribe,
    pointerCapabilityDetector.getSnapshot,
    () => "fine"
  );
