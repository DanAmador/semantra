import { isProEnabled } from "@/shared/config/pro";

/**
 * The one answer to "may this person use this" (#183). Every feature only Pro has is listed here and asks
 * {@link canUse}; nothing else decides what Pro unlocks. This is only what the screen shows: the
 * server stays the truth. Saving and sharing a Workspace are free with an Account, so they are not here,
 * and how much an Account may ask is the server's to count (`askAllowance`).
 */
export type Plan = "free" | "pro";

export type EntitlementFeature = "proConnectors";

/** The plans that may use each feature. */
const ALLOWED: Record<EntitlementFeature, readonly Plan[]> = {
  proConnectors: ["pro"],
};

export const canUse = (feature: EntitlementFeature, plan: Plan): boolean => ALLOWED[feature].includes(plan);

/**
 * The plan this screen shows. A stub until the Obsidian launch map's "Pro is a row" ticket supplies
 * the paid-through date: free, unless the build sets `VITE_PLAN=pro`. A build with Pro off (#182)
 * has nothing to lock, so it counts as Pro. Read on each call so a test can flip it.
 */
export const currentPlan = (): Plan => {
  if (!isProEnabled()) return "pro";
  return (import.meta.env as Record<string, string | undefined>).VITE_PLAN === "pro" ? "pro" : "free";
};

/** Whether the plan this screen shows may use the feature. */
export const canUseNow = (feature: EntitlementFeature): boolean => canUse(feature, currentPlan());
