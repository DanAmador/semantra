import { useMemo } from "react";

import { useOntologyCounts } from "./useOntologyCounts";

export const useSourceTypeCounts = () => {
  const inWorldCounts = useOntologyCounts();

  return useMemo(() => {
    const availableByKind = new Map<string, number>(
      Object.entries(inWorldCounts.nodeCountsByKind)
    );
    return { availableByKind, inWorldCounts };
  }, [inWorldCounts]);
};
