import { Lock } from "lucide-react";
import type { ReactNode } from "react";

import { canUse, currentPlan, ENTITLEMENT_FEATURES, type EntitlementFeature, type Plan } from "./entitlements";

/**
 * The one Upgrade prompt (#183). A plan that may use the feature sees the children; any other sees
 * the same short line saying what Pro adds. No payment and no link yet.
 */
export const UpgradeGate = ({
  feature,
  plan = currentPlan(),
  children,
}: {
  feature: EntitlementFeature;
  plan?: Plan;
  children: ReactNode;
}) =>
  canUse(feature, plan) ? (
    <>{children}</>
  ) : (
    <p data-upgrade-gate={feature} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
      <Lock aria-hidden="true" className="h-3.5 w-3.5" />
      Pro {ENTITLEMENT_FEATURES[feature].adds}.
    </p>
  );
