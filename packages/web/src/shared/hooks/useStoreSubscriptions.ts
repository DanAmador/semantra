import { useEffect, useRef } from "react";

export type Unsubscribe = () => void;
export type SubscribeFn = () => Unsubscribe;

/**
 * React hook to manage multiple store subscriptions and guarantee symmetric
 * cleanup on unmount.
 */
export function useStoreSubscriptions(subscriptions: SubscribeFn[]) {
  const subscriptionsRef = useRef(subscriptions);
  subscriptionsRef.current = subscriptions;

  useEffect(() => {
    const unsubs = subscriptionsRef.current.map((subscribe) => subscribe());
    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, []);
}
