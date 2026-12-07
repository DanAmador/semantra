import { useEffect, useState } from "react";

/** `value` once it has held still for `ms`; the previous settled value until then. */
export const useSettledValue = <T,>(value: T, ms: number): T => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
};
