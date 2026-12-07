import { useEffect, useRef, type RefObject } from "react";

export interface OutsideClickOptions {
  enabled?: boolean;
  events?: string[];
  useCapture?: boolean;
}

export function useOutsideClick(
  ref: RefObject<HTMLElement | null>,
  callback: (event: Event) => void,
  options: OutsideClickOptions = {}
) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const enabled = optionsRef.current.enabled ?? true;
    if (!enabled) return;

    const handler = (event: Event) => {
      const element = ref.current;
      const target = event.target as Node | null;
      if (!element || !target) return;

      if (!element.contains(target)) {
        callbackRef.current(event);
      }
    };

    const events = options.events ?? ["pointerdown"];
    const useCapture = !!options.useCapture;

    events.forEach((eventName) => {
      window.addEventListener(eventName, handler, useCapture);
    });

    return () => {
      events.forEach((eventName) => {
        window.removeEventListener(eventName, handler, useCapture);
      });
    };
  }, [ref, options.enabled, options.useCapture, options.events]);
}
