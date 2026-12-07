export type TagCategory = "node" | "link";

export interface TagSummary {
  kind: string;
  active: boolean;
  count: number;
  activeCount: number;
  category: TagCategory;
  isEntityType?: boolean;
}

interface TagSortOption {
  id: string;
  label: string;
  compare: (a: TagSummary, b: TagSummary) => number;
}

export const TAG_SORT_OPTIONS = {
  "active-desc": {
    id: "active-desc",
    label: "Active",
    compare: (a: TagSummary, b: TagSummary) => {
      const activeDiff = b.activeCount - a.activeCount;
      if (activeDiff !== 0) {
        return activeDiff;
      }
      if (a.active !== b.active) {
        return a.active ? -1 : 1;
      }
      return a.kind.localeCompare(b.kind);
    },
  },
  alphabetical: {
    id: "alphabetical",
    label: "A→Z",
    compare: (a: TagSummary, b: TagSummary) => a.kind.localeCompare(b.kind),
  },
  "total-desc": {
    id: "total-desc",
    label: "Total",
    compare: (a: TagSummary, b: TagSummary) => {
      const totalDiff = b.count - a.count;
      if (totalDiff !== 0) {
        return totalDiff;
      }
      return a.kind.localeCompare(b.kind);
    },
  },
} as const satisfies Record<string, TagSortOption>;

export type TagSortOptionId = keyof typeof TAG_SORT_OPTIONS;

export const DEFAULT_ONTOLOGY_SORT_ID: TagSortOptionId = "total-desc";
