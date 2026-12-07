import { lazy, type ComponentType, type LazyExoticComponent } from "react";

import type { NodeDetailTabProps } from "./tabs/WikidataSummaryTab";

/**
 * The connector UI registry, the only place React/JSX enters the connector seam.
 * The data-only `ConnectorDefinition` holds string keys; this module resolves them
 * to components so the model layer stays React-free and code-split. The source
 * page's tabs (`overviewTabKeys`) and the source cards' icons (`card.iconKey`)
 * retired with `/sources` (#177), so nothing resolves those keys any more.
 */

export interface NodeDetailTabDef {
  /** Human label shown on the tab trigger. */
  label: string;
  /** Lazily-loaded, code-split tab body. */
  component: LazyExoticComponent<ComponentType<NodeDetailTabProps>>;
}

/** `nodeDetailTabKeys` → lazy tab definition, resolved by the panel per key. */
export const nodeDetailTabRegistry: Record<string, NodeDetailTabDef> = {
  wikiSummary: {
    label: "Wiki Summary",
    component: lazy(() => import("./tabs/WikidataSummaryTab")),
  },
};
