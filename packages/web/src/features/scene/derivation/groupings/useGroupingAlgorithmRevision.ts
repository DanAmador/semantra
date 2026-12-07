import { useSyncExternalStore } from "react";

import { groupingAlgorithmRevision, onGroupingAlgorithmReady } from "./groupingAlgorithmResults";

/**
 * A number that changes whenever a Grouping algorithm's result lands from the grouping Worker
 * (#126): a view that counts Groups re-reads with it, so a count waiting on a result ("…")
 * fills in when the result is there.
 */
export const useGroupingAlgorithmRevision = (): number =>
  useSyncExternalStore(onGroupingAlgorithmReady, groupingAlgorithmRevision, groupingAlgorithmRevision);
