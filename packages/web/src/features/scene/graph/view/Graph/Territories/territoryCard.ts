
/** What the hover card needs to know about one member of a territory. */
export interface TerritoryMemberInfo {
  id: string;
  label: string;
  /** The node's kind (`type`), when it has one. */
  kind?: string;
  /** The node's `source_file` property, when it has one. */
  sourceFile?: string;
  degree: number;
}

export interface TerritoryCardDominant {
  /** "folder" when members carry a `source_file`, else "kind". */
  basis: "folder" | "kind";
  label: string;
  /** How many members share it. */
  count: number;
}

export interface TerritoryCardModel {
  name: string;
  count: number;
  /** Up to three member labels, most linked first. */
  topMembers: string[];
  dominant: TerritoryCardDominant | null;
  /** A family of a nested Grouping (#124): how many Groups it holds, and the first few names. */
  inside?: { count: number; names: string[] };
}

const TOP_MEMBERS = 3;

/** The folders of a path, without the file name ("src/app/a.ts" -> ["src", "app"]). */
const foldersOf = (sourceFile: string): string[] =>
  sourceFile
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")
    .slice(0, -1);

/** The first folder of a path ("src/app/a.ts" -> "src"), or null for a bare file name. */
export const topFolderOf = (sourceFile: string): string | null => foldersOf(sourceFile)[0] ?? null;

const displayName = (member: TerritoryMemberInfo): string => member.label.trim() || member.id;

/** Most common value, alphabetical on ties so the pick never depends on member order. */
const mostCommon = (values: Iterable<string>): { label: string; count: number } | null => {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: { label: string; count: number } | null = null;
  for (const [label, count] of counts) {
    if (!best || count > best.count || (count === best.count && label < best.label)) best = { label, count };
  }
  return best;
};

/**
 * The most common top folder. When every member shares it (a code graph where
 * everything lives under `src/`), look one level deeper, and so on, so the
 * line names the folder that actually tells this territory apart.
 */
const dominantFolder = (paths: readonly string[][]): { label: string; count: number } | null => {
  if (paths.length === 0) return null;
  const prefix: string[] = [];
  let count = paths.length;
  for (let depth = 0; ; depth += 1) {
    const under = paths.filter((path) => prefix.every((segment, i) => path[i] === segment));
    const top = mostCommon(under.map((path) => path[depth]).filter((segment): segment is string => !!segment));
    if (!top) break;
    prefix.push(top.label);
    count = top.count;
    // Stop once members disagree: this level is the one that tells them apart.
    if (top.count < under.length) break;
  }
  return prefix.length > 0 ? { label: prefix.join("/"), count } : null;
};

/**
 * The hover card model for one territory: its name, size, three most linked
 * members, and what most of it is. That last line is the most common top
 * folder of `source_file` when members carry one (a code graph; see
 * `dominantFolder`), else the dominant kind.
 */
export const buildTerritoryCard = (
  name: string,
  members: readonly TerritoryMemberInfo[],
): TerritoryCardModel => {
  const topMembers = [...members]
    .sort((a, b) => b.degree - a.degree || displayName(a).localeCompare(displayName(b)))
    .slice(0, TOP_MEMBERS)
    .map(displayName);

  const folderPaths = members
    .map((member) => (member.sourceFile ? foldersOf(member.sourceFile) : []))
    .filter((folders) => folders.length > 0);

  let dominant: TerritoryCardDominant | null = null;
  const folder = dominantFolder(folderPaths);
  if (folder) {
    dominant = { basis: "folder", ...folder };
  } else {
    const kind = mostCommon(
      members.map((member) => member.kind?.trim() ?? "").filter((value) => value !== ""),
    );
    if (kind) dominant = { basis: "kind", ...kind };
  }

  return { name, count: members.length, topMembers, dominant };
};

export interface TerritoryCardLines {
  title: string;
  count: string;
  members: string | null;
  dominant: string | null;
  /** Only on a family's card. */
  inside?: string;
}

const insideLine = ({ count, names }: { count: number; names: readonly string[] }): string => {
  const more = count - names.length;
  const listed = names.join(", ");
  return `${count} ${count === 1 ? "group" : "groups"} inside: ${more > 0 ? `${listed} and ${more} more` : listed}`;
};

/** The card's copy, in plain words. */
export const territoryCardLines = (card: TerritoryCardModel): TerritoryCardLines => {
  let dominant: string | null = null;
  if (card.dominant) {
    const what = card.dominant.basis === "folder" ? `in ${card.dominant.label}/` : card.dominant.label;
    const all = card.dominant.basis === "folder" ? `All ${what}` : `All ${what} nodes`;
    dominant =
      card.dominant.count >= card.count ? all : `Mostly ${what} (${card.dominant.count} of ${card.count})`;
  }
  return {
    title: card.name,
    count: `${card.count} ${card.count === 1 ? "node" : "nodes"}`,
    members: card.topMembers.length > 0 ? card.topMembers.join(", ") : null,
    dominant,
    ...(card.inside && card.inside.count > 0 ? { inside: insideLine(card.inside) } : {}),
  };
};
