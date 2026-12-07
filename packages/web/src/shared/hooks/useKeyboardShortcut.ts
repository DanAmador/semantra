import { useEffect, useRef } from "react";

import { inAppScope } from "@/shared/host/appScope";

export interface KeyboardShortcutOptions {
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  preventDefault?: boolean;
  target?: EventTarget;
  useCapture?: boolean;
}

export function useKeyboardShortcut(
  key: string,
  callback: (event: KeyboardEvent) => void,
  options: KeyboardShortcutOptions = {}
) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const handler = inAppScope((event: Event) => {
      const keyboardEvent = event as KeyboardEvent;
      const opts = optionsRef.current;

      const expectedMeta = !!opts.metaKey;
      const expectedCtrl = !!opts.ctrlKey;
      const expectedAlt = !!opts.altKey;
      const expectedShift = !!opts.shiftKey;

      const matchesKey = keyboardEvent.key.toLowerCase() === key.toLowerCase();

      if (
        keyboardEvent.metaKey === expectedMeta &&
        keyboardEvent.ctrlKey === expectedCtrl &&
        keyboardEvent.altKey === expectedAlt &&
        keyboardEvent.shiftKey === expectedShift &&
        matchesKey
      ) {
        if (opts.preventDefault) {
          keyboardEvent.preventDefault();
        }
        callbackRef.current(keyboardEvent);
      }
    });

    const target = options.target ?? window;
    const useCapture = !!options.useCapture;

    target.addEventListener("keydown", handler, useCapture);
    return () => {
      target.removeEventListener("keydown", handler, useCapture);
    };
  }, [key, options.target, options.useCapture]);
}
