/**
 * The words of the Filters' row menus (scene-chrome R18, R19): what a kind, relation, Group or
 * tab header's ⋯ menu says. In one place so the three menus agree and no one writes a string
 * twice. No em dashes: periods, commas, middots.
 */
export const FILTERS_COPY = {
  /** The dialog's and the ⋯ button's name: "human options". */
  optionsName: (label: string): string => `${label} options`,
  /** Names a part of the look: the tab headers' menus. */
  nodes: "Nodes",
  links: "Links",
  groups: "Groups",

  hide: (name: string): string => `Hide ${name}`,
  show: (name: string): string => `Show ${name}`,
  showOnly: (name: string): string => `Show only ${name}`,

  colour: "Colour",
  customColour: "Custom colour",
  size: "Size",
  width: "Width",
  opacity: "Opacity",
  territoryOpacity: "Territory opacity",

  resetKind: "Reset this kind's look",
  resetRelation: "Reset this relation's look",
  resetSizesAndOpacities: "Reset sizes and opacities",
  reset: "Reset",

  hideNodes: "Hide its nodes",
  showNodes: "Show its nodes",
  showOnlyGroup: "Show only this Group",
  hideTerritory: "Hide its territory",
  showTerritory: "Show its territory",
  highlightNodes: "Highlight its nodes",
  frame: "Frame it",
  resetGroupColour: "Reset its colour",
  groupShade: "Takes a shade of its parent Group.",
  territoryHiddenTitle: "Its territory is hidden",
} as const;
