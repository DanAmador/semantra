import { useCopyToClipboard } from "@uidotdev/usehooks";
import { useCallback, useEffect, useRef, useState } from "react";

import { clearTimeout, setTimeout } from "@/shared/lib/timers";

/**
 * Clipboard copy with a self-resetting "copied" flag. The reset timer clears on unmount and
 * before each new copy so rapid re-clicks never leak stale timers. `reset()` forces idle state
 * immediately, e.g. so a re-opened dialog doesn't resume a stale "copied" state.
 */
export const useCopiedFlag = ({
  timeoutMs = 2000,
}: { timeoutMs?: number } = {}) => {
  const [, copyToClipboard] = useCopyToClipboard();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  const clearTimer = useCallback(() => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const copy = useCallback(
    (value: string) => {
      void copyToClipboard(value);
      setCopied(true);
      clearTimer();
      timerRef.current = setTimeout(() => {
        setCopied(false);
        timerRef.current = undefined;
      }, timeoutMs);
    },
    [copyToClipboard, clearTimer, timeoutMs],
  );

  const reset = useCallback(() => {
    clearTimer();
    setCopied(false);
  }, [clearTimer]);

  return { copied, copy, reset };
};
