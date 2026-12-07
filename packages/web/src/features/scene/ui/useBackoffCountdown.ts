import { useEffect, useState } from "react";

import * as backoffGate from "@/shared/api/backoffGate";

/**
 * Seconds remaining on `host`'s shared cooldown, re-rendering once per second while
 * mounted. Subscribes to {@link backoffGate} for immediate updates; returns 0 when clear.
 */
export const useBackoffCountdown = (host: string): number => {
  const [secondsRemaining, setSecondsRemaining] = useState(() =>
    computeSecondsRemaining(host),
  );

  useEffect(() => {
    const update = () => setSecondsRemaining(computeSecondsRemaining(host));
    update();
    const unsubscribe = backoffGate.subscribe(update);
    const interval = window.setInterval(update, 1000);
    return () => {
      unsubscribe();
      window.clearInterval(interval);
    };
  }, [host]);

  return secondsRemaining;
};

const computeSecondsRemaining = (host: string): number => {
  const state = backoffGate.getState(host);
  if (!state) return 0;
  return Math.max(0, Math.ceil((state.untilTs - Date.now()) / 1000));
};
