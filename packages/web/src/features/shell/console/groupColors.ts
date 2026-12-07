import { create } from "zustand";

/**
 * The territory colours the map draws, by Group id, for the legend's swatches (#129) and Visual
 * Style's Group colours (with the families that carry a hue). The
 * territories layer publishes them whenever it uploads a new colour table (its hues come from
 * where Groups touch on screen, so only the layer knows them); the legend only reads. Until the
 * layer publishes, swatches stay neutral grey rather than show a palette that disagrees with
 * the map. A category Group's colour is a palette hue; a Band Group's is its place on its key's
 * ramp (#211: `GroupingGroup.tone`, `bandToneHex` in `territoryColors.ts`), one hue for Bands and
 * two split at the middle for how likely yes is. Both reach the legend through this one store.
 *
 * Presentation only, like the territory hover store: it paints nothing and is not a query.
 */
/**
 * A Group that gives a territory its hue: a top-level Group, or a trunk's sub-Group (a code
 * graph's `src/services`, `outlineTerritories.ts`). The Group row menus colour these; the Groups
 * inside one take its shades.
 */
export interface PublishedFamily {
  groupId: string;
  name: string;
  /** Nodes in its territories. */
  count: number;
}

export interface PublishedGroupColors {
  /** The Grouping line the colours belong to: the Outline holder the layer drew. */
  groupingQueryId: string;
  /** Group id (region and family Groups) to its territory colour, sRGB hex (`#89a7cd`). */
  colorByGroupId: ReadonlyMap<string, string>;
  /** The families, largest first. */
  families: readonly PublishedFamily[];
}

interface GroupColorState {
  published: PublishedGroupColors | null;
}

export const useGroupColorStore = create<GroupColorState>(() => ({ published: null }));

const sameColors = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean => {
  if (a.size !== b.size) return false;
  for (const [id, color] of a) if (b.get(id) !== color) return false;
  return true;
};

const sameFamilies = (a: readonly PublishedFamily[], b: readonly PublishedFamily[]): boolean =>
  a.length === b.length &&
  a.every((family, index) => {
    const other = b[index]!;
    return family.groupId === other.groupId && family.name === other.name && family.count === other.count;
  });

const NO_FAMILIES: readonly PublishedFamily[] = Object.freeze([]);

/** Written only by the territories layer. Skips the write when nothing changed. */
export const publishGroupColors = (
  groupingQueryId: string,
  colorByGroupId: ReadonlyMap<string, string>,
  families: readonly PublishedFamily[] = NO_FAMILIES
): void => {
  const current = useGroupColorStore.getState().published;
  if (
    current &&
    current.groupingQueryId === groupingQueryId &&
    sameColors(current.colorByGroupId, colorByGroupId) &&
    sameFamilies(current.families, families)
  ) {
    return;
  }
  useGroupColorStore.setState({ published: { groupingQueryId, colorByGroupId, families } });
};

/** Nothing outlined any more (the layer unmounted, or no Outline Grouping). */
export const clearGroupColors = (): void => {
  if (useGroupColorStore.getState().published !== null) useGroupColorStore.setState({ published: null });
};

/** The published colours for one Grouping line, or null (another line's, or none yet). */
export const useGroupColors = (groupingQueryId: string): ReadonlyMap<string, string> | null =>
  useGroupColorStore((state) =>
    state.published?.groupingQueryId === groupingQueryId ? state.published.colorByGroupId : null
  );
