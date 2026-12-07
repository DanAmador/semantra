import { useEffect, type DependencyList } from "react";

interface DebouncedAbortableOptions {
  /** Debounce delay in ms before `run` fires (default 250). */
  delay?: number;
  /**
   * Runs synchronously when a fetch is scheduled (before the debounce elapses),
   * e.g. to flip a loading flag on while the user is still typing.
   */
  onStart?: () => void;
}

/**
 * Debounced, abortable async effect shared by live-entity searches. If `enabled` is false,
 * runs `onDisabled` synchronously; otherwise waits `delay` ms then invokes `run` with a fresh
 * `AbortController` signal. `run` must guard its state writes on `signal.aborted`.
 */
export function useDebouncedAbortable(
  enabled: boolean,
  run: (signal: AbortSignal) => void | Promise<void>,
  onDisabled: () => void,
  deps: DependencyList,
  { delay = 250, onStart }: DebouncedAbortableOptions = {},
): void {
  useEffect(() => {
    if (!enabled) {
      onDisabled();
      return;
    }
    onStart?.();
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void run(controller.signal);
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // The caller owns the dependency list; enabled/run/onDisabled/onStart are all derived from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
