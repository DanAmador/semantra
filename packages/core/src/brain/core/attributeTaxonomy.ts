// Paint-only keys: mutating them must not bump topologyVersion, keeping topology-derived
// metrics (degree, salience, community) valid. `active` is paint here despite being
// structural for web render (toggles scene membership, not topology); graphEventDispatcher.ts strips it before its overlap guard.
export const PAINT_ATTRIBUTE_KEYS = new Set<string>([
  "active",
  "isActive",
  "isDimmed",
  "isHighlighted",
  "isHovered",
  "isPreviewed",
  "isPinned",
  // An edge on a path Query's route (#152): drawn in its own, strongest look.
  "isPath",
  // A stop of a shown path (#236): drawn with a ring.
  "isPathStop",
  // Continuous topology-derived render appearance (hub scale); painting it must not
  // bump topologyVersion or it would invalidate the metrics cache that produced it.
  "salience",
  // A Group folded into its hub (#044): derived appearance written by useDerivationSync, like
  // salience, so a fold press must not bump topologyVersion. The hub carries foldMemberCount;
  // a folded member carries foldedInto (its hub), foldGroupId and foldRung.
  "foldedInto",
  "foldMemberCount",
  "foldGroupId",
  "foldRung"
]);
