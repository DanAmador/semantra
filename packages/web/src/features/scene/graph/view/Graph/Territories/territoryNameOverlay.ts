import { territoryNameBox, type PlacedTerritoryName, type TerritoryNameEntry, type TerritoryNameTier } from "./territoryNames";

import type { SceneTheme } from "@/features/scene/canvas/sceneTheme";
import { subscribeSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import type { NameBox } from "@/features/scene/graph/view/Graph/hoveredNameBoxes";
import { newElement } from "@/shared/lib/dom";

/**
 * The territory names' DOM layer (#124), owned by the territory layer and laid over the canvas.
 * Imperative on purpose: names move with the camera every frame it moves, and a React render per
 * frame would cost more than the move. Node labels stay with `LabelInjector`, their one writer;
 * this layer writes only Group names.
 *
 * The layer itself lets every pointer through; a shown name takes hover and click (the map is its
 * own legend) and keeps a press from reaching the canvas, so clicking a name never orbits the
 * camera or clears the selection. The wheel passes through, so zooming over a name still zooms.
 * Names never carry a tooltip.
 *
 * Pointing at a Group's ground shows its name, often right under the pointer. Such a name lets the
 * pointer through until the pointer has left it once: the click was meant for the note below
 * (ticket semantra/obsidian-launch/320).
 */

export type { TerritoryNameEntry };

export interface TerritoryNameHandlers {
  /** The cursor entered a name (with its element), or left it (null). */
  onHover: (entry: TerritoryNameEntry | null, element: HTMLElement | null) => void;
  onActivate: (entry: TerritoryNameEntry, event: MouseEvent) => void;
}

const hexToRgb = (hex: string): string =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ");

export interface TerritoryNameColors {
  name: string;
  inner: string;
  hot: string;
  count: string;
  /** A halo of the canvas colour, so a name reads over lines and nodes. */
  halo: string;
}

/**
 * How strongly the ink is laid on, per canvas. On paper, ink at about 70%, a
 * little stronger for inner names and a hovered one. On the dark canvas the
 * names are paper and a touch stronger, so a name still clears 4.5:1 over the
 * lightest territory fill (a hovered stone region) before its halo helps.
 */
const NAME_INK_ALPHA: Record<SceneTheme["name"], { name: number; inner: number; hot: number; count: number }> = {
  light: { name: 0.7, inner: 0.82, hot: 0.95, count: 0.5 },
  dark: { name: 0.86, inner: 0.92, hot: 1, count: 0.62 },
};

/**
 * The names' colours on a scene theme (#131): the theme's ink (ink on paper,
 * paper on the dark canvas), with a halo of the canvas colour behind the
 * letters so a name reads over lines and nodes.
 */
export const territoryNameColors = (theme: SceneTheme): TerritoryNameColors => {
  const ink = hexToRgb(theme.ink);
  const alpha = NAME_INK_ALPHA[theme.name];
  const halo = theme.background;
  return {
    name: `rgba(${ink}, ${alpha.name})`,
    inner: `rgba(${ink}, ${alpha.inner})`,
    hot: `rgba(${ink}, ${alpha.hot})`,
    count: `rgba(${ink}, ${alpha.count})`,
    halo: `0 0 2px ${halo}, 0 0 2px ${halo}, 0 0 4px ${halo}, 0 0 6px ${halo}`,
  };
};

const LETTER_SPACING: Record<TerritoryNameTier, string> = {
  family: "0.16em",
  region: "0.1em",
  inner: "0.02em",
};

interface NameElement {
  entry: TerritoryNameEntry;
  element: HTMLButtonElement;
  shown: boolean;
  /** How solid it is while shown. */
  opacity: number;
  /** Where it was last placed or moved to, for keeping clear of a hovered node's name. */
  at: Pick<PlacedTerritoryName, "tier" | "x" | "y" | "fontSize"> | null;
  /** Hidden because it would draw across a hovered node's name (#224). */
  cleared: boolean;
  /** It came up under a resting pointer, which it lets through until the pointer has left it. */
  through: boolean;
}

export class TerritoryNameOverlay {
  readonly root: HTMLDivElement;
  private readonly handlers: TerritoryNameHandlers;
  private entries = new Map<string, TerritoryNameEntry>();
  private readonly elements = new Map<string, NameElement>();
  private hotKey: string | null = null;
  private clearedCount = 0;
  private colors: TerritoryNameColors | null = null;
  private readonly unsubscribeTheme: () => void;
  private readonly parent: HTMLElement;
  /** Where the pointer last was over the Scene, in window pixels; null once it has left. */
  private pointer: { x: number; y: number } | null = null;

  constructor(parent: HTMLElement, handlers: TerritoryNameHandlers) {
    this.handlers = handlers;
    // Light or dark (#131): every name re-inks when the theme switches.
    this.unsubscribeTheme = subscribeSceneTheme((theme) => {
      this.colors = territoryNameColors(theme);
      for (const name of this.elements.values()) this.styleColors(name);
    });
    const root = newElement("div", parent);
    root.dataset.territoryNames = "";
    Object.assign(root.style, {
      position: "absolute",
      left: "0",
      top: "0",
      width: "100%",
      height: "100%",
      overflow: "hidden",
      pointerEvents: "none",
      visibility: "visible",
    });
    parent.appendChild(root);
    this.root = root;
    this.parent = parent;
    parent.addEventListener("pointermove", this.onPointerMove, true);
    parent.addEventListener("pointerleave", this.onPointerLeave);
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    this.pointer = { x: event.clientX, y: event.clientY };
    this.takeBackLeft();
  };

  private readonly onPointerLeave = (): void => {
    this.pointer = null;
    this.takeBackLeft();
  };

  private isUnderPointer(element: HTMLElement): boolean {
    if (!this.pointer) return false;
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const { x, y } = this.pointer;
    return x >= left && x <= right && y >= top && y <= bottom;
  }

  /** Names that let the pointer through take it again once it is off them. */
  private takeBackLeft(): void {
    for (const name of this.elements.values()) {
      if (!name.through || this.isUnderPointer(name.element)) continue;
      name.through = false;
      this.styleShown(name);
    }
  }

  /** The names that exist (on a new model). Elements of names that no longer exist go. */
  setEntries(entries: readonly TerritoryNameEntry[]): void {
    this.entries = new Map(entries.map((entry) => [entry.key, entry]));
    for (const [key, name] of this.elements) {
      const entry = this.entries.get(key);
      if (!entry) {
        name.element.remove();
        this.elements.delete(key);
        if (name.cleared) this.clearedCount -= 1;
      } else if (entry.text !== name.entry.text || entry.count !== name.entry.count || entry.tier !== name.entry.tier) {
        name.entry = entry;
        this.writeText(name);
        this.styleTier(name);
      } else {
        name.entry = entry;
      }
    }
  }

  /** Show exactly these names, at these spots and sizes; hide the rest. */
  show(placed: readonly PlacedTerritoryName[]): void {
    const shown = new Set<string>();
    for (const name of placed) {
      const element = this.elementFor(name.key);
      if (!element) continue;
      shown.add(name.key);
      const cameUp = !element.shown;
      element.shown = true;
      element.at = { tier: name.tier, x: name.x, y: name.y, fontSize: name.fontSize };
      const style = element.element.style;
      style.transform = transformOf(name.x, name.y);
      style.fontSize = `${name.fontSize}px`;
      element.opacity = name.opacity;
      if (cameUp) element.through = this.isUnderPointer(element.element);
      this.styleShown(element);
    }
    for (const [key, element] of this.elements) {
      if (shown.has(key) || !element.shown) continue;
      element.shown = false;
      element.through = false;
      this.styleShown(element);
    }
  }

  /** Move a shown name (the camera moved); its size and the placement stay. */
  move(key: string, x: number, y: number): void {
    const element = this.elements.get(key);
    if (!element?.shown) return;
    element.element.style.transform = transformOf(x, y);
    if (element.at) element.at = { ...element.at, x, y };
  }

  /**
   * Hide the shown names that would draw across a hovered node's name, its label and full-name
   * pill (#224); every other name shows as placed. The names are DOM over the canvas, so a name
   * there would always cover the pill. With no box, every name is back.
   */
  keepClear(boxes: ReadonlyMap<string, NameBox>): void {
    if (boxes.size === 0 && this.clearedCount === 0) return;
    for (const name of this.elements.values()) {
      const at = name.shown ? name.at : null;
      let clash = false;
      if (at) {
        const box = territoryNameBox(at, name.entry.text);
        for (const other of boxes.values()) {
          if (box.x0 < other.x1 && box.x1 > other.x0 && box.y0 < other.y1 && box.y1 > other.y0) {
            clash = true;
            break;
          }
        }
      }
      if (clash === name.cleared) continue;
      name.cleared = clash;
      this.clearedCount += clash ? 1 : -1;
      name.element.style.visibility = clash ? "hidden" : "";
    }
  }

  setHot(key: string | null): void {
    if (key === this.hotKey) return;
    const previous = this.hotKey === null ? undefined : this.elements.get(this.hotKey);
    this.hotKey = key;
    if (previous) this.styleHot(previous);
    const next = key === null ? undefined : this.elements.get(key);
    if (next) this.styleHot(next);
  }

  setVisible(visible: boolean): void {
    const value = visible ? "visible" : "hidden";
    if (this.root.style.visibility !== value) this.root.style.visibility = value;
  }

  dispose(): void {
    this.unsubscribeTheme();
    this.parent.removeEventListener("pointermove", this.onPointerMove, true);
    this.parent.removeEventListener("pointerleave", this.onPointerLeave);
    this.root.remove();
    this.elements.clear();
    this.clearedCount = 0;
  }

  private elementFor(key: string): NameElement | null {
    const existing = this.elements.get(key);
    if (existing) return existing;
    const entry = this.entries.get(key);
    if (!entry) return null;
    const element = newElement("button", this.root);
    element.type = "button";
    // The legend in the Filters card's Groups tab (#129) is the keyboard route; names are for the pointer.
    element.tabIndex = -1;
    element.dataset.territoryName = key;
    Object.assign(element.style, {
      position: "absolute",
      left: "0",
      top: "0",
      margin: "0",
      padding: "2px 4px",
      border: "0",
      borderRadius: "4px",
      background: "transparent",
      whiteSpace: "nowrap",
      fontFamily: "var(--font-body, system-ui, sans-serif)",
      fontWeight: "600",
      lineHeight: "1.1",
      cursor: "pointer",
      userSelect: "none",
      opacity: "0",
      pointerEvents: "none",
      transition: "opacity 0.2s",
      willChange: "transform",
      textDecorationLine: "none",
      textDecorationThickness: "1.5px",
      textUnderlineOffset: "3px",
    });
    const name: NameElement = { entry, element, shown: false, opacity: 1, at: null, cleared: false, through: false };
    this.writeText(name);
    this.styleTier(name);
    this.styleColors(name);

    const stop = (event: Event) => event.stopPropagation();
    element.addEventListener("pointerenter", () => this.handlers.onHover(name.entry, element));
    element.addEventListener("pointerleave", () => this.handlers.onHover(null, null));
    element.addEventListener("pointerdown", stop);
    element.addEventListener("pointerup", stop);
    element.addEventListener("dblclick", stop);
    element.addEventListener("contextmenu", stop);
    element.addEventListener("click", (event) => {
      event.stopPropagation();
      this.handlers.onActivate(name.entry, event);
    });
    this.root.appendChild(element);
    this.elements.set(key, name);
    return name;
  }

  private writeText({ entry, element }: NameElement): void {
    element.replaceChildren(document.createTextNode(entry.text));
    element.setAttribute("aria-label", `${entry.text}, ${entry.count} ${entry.count === 1 ? "node" : "nodes"}`);
    if (entry.tier !== "inner") return;
    const count = newElement("span", element);
    count.dataset.territoryNameCount = "";
    count.textContent = String(entry.count);
    Object.assign(count.style, {
      marginLeft: "0.45em",
      fontFamily: "var(--font-mono, ui-monospace, monospace)",
      fontWeight: "500",
      fontSize: "0.72em",
      letterSpacing: "0",
      color: this.colors?.count ?? "",
    });
    element.appendChild(count);
  }

  /** A name out of sight is see-through and lets the pointer by; one in sight takes it, unless it came up under it. */
  private styleShown({ element, shown, opacity, through }: NameElement): void {
    element.style.opacity = shown ? String(opacity) : "0";
    element.style.pointerEvents = shown && !through ? "auto" : "none";
  }

  private styleTier({ entry, element }: NameElement): void {
    element.style.textTransform = entry.tier === "inner" ? "none" : "uppercase";
    element.style.letterSpacing = LETTER_SPACING[entry.tier];
    this.styleHot({ entry, element, shown: false, opacity: 1, at: null, cleared: false, through: false });
  }

  private styleHot({ entry, element }: NameElement): void {
    const hot = entry.key === this.hotKey;
    const colors = this.colors;
    if (colors) element.style.color = hot ? colors.hot : entry.tier === "inner" ? colors.inner : colors.name;
    element.style.textDecorationLine = hot ? "underline" : "none";
  }

  /** The name's ink, halo and count colour, from the active theme. */
  private styleColors(name: NameElement): void {
    const colors = this.colors;
    if (!colors) return;
    name.element.style.textShadow = colors.halo;
    const count = name.element.querySelector<HTMLElement>("[data-territory-name-count]");
    if (count) count.style.color = colors.count;
    this.styleHot(name);
  }
}

const tenth = (value: number): number => Math.round(value * 10) / 10;

const transformOf = (x: number, y: number): string => `translate(${tenth(x)}px, ${tenth(y)}px) translate(-50%, -50%)`;
