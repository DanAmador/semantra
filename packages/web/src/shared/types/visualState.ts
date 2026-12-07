export type GraphVisualState =
  | "default"
  | "previewed"
  | "hovered"
  | "active"
  | "dimmed"
  | "hidden";

export type NodeVisualState = GraphVisualState;
/** Edges also have `path`: on a path Query's route, drawn strongest (#152). */
export type EdgeVisualState = GraphVisualState | "path";

export interface NodeStyle {
  opacity: number;
  emissive?: number;
  sizeMultiplier?: number;
  labelScale?: number;
  /** 1 for a stop of a shown path (#236): the dot wears the signal ring. */
  ring?: number;
  state: NodeVisualState;
}

export interface EdgeStyle {
  color: string;
  width: number;
  opacity: number;
  emissive?: number;
  state: EdgeVisualState;
}
