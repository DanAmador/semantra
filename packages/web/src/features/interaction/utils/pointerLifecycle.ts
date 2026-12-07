type PointerLifecycleEvent =
  | { type: "pointerup"; event: PointerEvent }
  | { type: "pointercancel"; event: PointerEvent }
  | { type: "visibilitychange" }
  | { type: "blur" };

type PointerLifecycleSubscriber = (event: PointerLifecycleEvent) => void;

const subscribers = new Set<PointerLifecycleSubscriber>();
let listening = false;

const notify = (event: PointerLifecycleEvent) => {
  subscribers.forEach((subscriber) => subscriber(event));
};

const handlePointerUp = (event: PointerEvent) => {
  notify({ type: "pointerup", event });
};

const handlePointerCancel = (event: PointerEvent) => {
  notify({ type: "pointercancel", event });
};

const handleBlur = () => {
  notify({ type: "blur" });
};

const handleVisibilityChange = () => {
  notify({ type: "visibilitychange" });
};

const attachListeners = () => {
  if (listening) return;
  if (typeof window === "undefined" || typeof document === "undefined") return;
  listening = true;
  window.addEventListener("pointerup", handlePointerUp, true);
  window.addEventListener("pointercancel", handlePointerCancel, true);
  window.addEventListener("blur", handleBlur, true);
  document.addEventListener("visibilitychange", handleVisibilityChange);
};

const detachListeners = () => {
  if (!listening) return;
  if (typeof window === "undefined" || typeof document === "undefined") return;
  window.removeEventListener("pointerup", handlePointerUp, true);
  window.removeEventListener("pointercancel", handlePointerCancel, true);
  window.removeEventListener("blur", handleBlur, true);
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  listening = false;
};

export const subscribePointerLifecycle = (
  subscriber: PointerLifecycleSubscriber
) => {
  attachListeners();
  subscribers.add(subscriber);

  return () => {
    subscribers.delete(subscriber);
    if (subscribers.size === 0) {
      detachListeners();
    }
  };
};
