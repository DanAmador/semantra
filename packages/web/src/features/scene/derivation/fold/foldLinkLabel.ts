import { humanizePredicate } from "@/entities/query/lib/tripleView";

/**
 * The words a hovered fold link wears (ticket semantra/supernodes/045): its two ends, an arrow,
 * how many connections it stands for and which relations they are. Pure, so the copy is testable.
 *
 * The arrow rule: a pair joined one way reads `A → B`, the way its source links run; a pair joined
 * both ways reads `A ↔ B` and says how many go each way, `(9 →, 3 ←)`, the first number along the
 * arrow from A to B. The link draws no arrowheads, so the label is where direction shows.
 */
export interface FoldLinkLabelInput {
  /** The end the larger direction runs from (`FoldLinkPlan.source`). */
  source: string;
  target: string;
  count: number;
  /** Connections along `source` to `target`. */
  forward: number;
  /** Connections against it. */
  reverse: number;
  bidirectional: boolean;
  /** Relation to count. */
  types: Readonly<Record<string, number>>;
}

/** Relations written out before the rest are counted. */
const RELATIONS_SHOWN = 2;
/** An end's name is cut here, so a long module name does not stretch the pill across the Scene. */
const NAME_CHARS = 20;

const shortName = (name: string): string => (name.length > NAME_CHARS ? `${name.slice(0, NAME_CHARS - 1).trimEnd()}…` : name);

const relationName = (relation: string): string => humanizePredicate(relation === "" ? "connected" : relation);

export const foldLinkLabelText = (link: FoldLinkLabelInput, nameOf: (nodeId: string) => string): string => {
  const ends = `${shortName(nameOf(link.source))} ${link.bidirectional ? "↔" : "→"} ${shortName(nameOf(link.target))}`;
  const connections = `${link.count} ${link.count === 1 ? "connection" : "connections"}`;
  const split = link.bidirectional ? ` (${link.forward} →, ${link.reverse} ←)` : "";
  const relations = Object.entries(link.types)
    .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0));
  const written = relations
    .slice(0, RELATIONS_SHOWN)
    .map(([relation, count]) => (relations.length === 1 ? relationName(relation) : `${relationName(relation)} ${count}`))
    .join(", ");
  const more = relations.length > RELATIONS_SHOWN ? ` +${relations.length - RELATIONS_SHOWN}` : "";
  return [ends, `${connections}${split}`, ...(written ? [`${written}${more}`] : [])].join(" · ");
};
