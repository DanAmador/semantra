/**
 * Marks an element that covers part of the Scene from outside the chrome's
 * zones grid (a drawer, its pane), so camera framing stays clear of it (#206).
 * An element opts in by carrying the attribute, with any value; it is
 * measured as one more card (`SceneObstructions.cards`) while it is in the
 * document, and again whenever it appears, goes or changes size.
 */
export const SCENE_OBSTRUCTION_ATTR = "data-scene-obstruction";
