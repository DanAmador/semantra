/**
 * Where a Datasets face's pane goes (#195). A Panel always shows it in the face's place (a push,
 * with a way back; spec R13). `side`, beside the floating drawer, is what the faces still accept,
 * though no shell gives it since the floating drawer went.
 */
export type PanePlacement =
  /** In the face's place. */
  | { mode: "push" }
  /** Beside the face. `left` and `width` in px once the chrome is measured; before that, CSS places it. */
  | { mode: "side"; left: number | null; width: number | null };
