// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TERRITORY_PALETTES } from "./territoryColors";
import { TERRITORY_THEME_LOOKS } from "./territoryLook";
import { TerritoryNameOverlay, territoryNameColors, type TerritoryNameEntry } from "./territoryNameOverlay";

import { SCENE_INK_COLOR, SCENE_PAPER_COLOR, SCENE_THEMES } from "@/features/scene/canvas/sceneTheme";
import { useThemeStore } from "@/shared/lib/theme/themeStore";

const entries: TerritoryNameEntry[] = [
  { key: "f:src/services", text: "services", tier: "family", count: 94, target: { kind: "family", index: 0 } },
  { key: "g:epub", text: "EPUB Bible Import", tier: "inner", count: 12, target: { kind: "region", index: 3 } },
];

describe("TerritoryNameOverlay: the names on the map, a DOM layer over the canvas", () => {
  let parent: HTMLDivElement;
  let overlay: TerritoryNameOverlay;
  const onHover = vi.fn();
  const onActivate = vi.fn();

  beforeEach(() => {
    parent = document.createElement("div");
    document.body.appendChild(parent);
    overlay = new TerritoryNameOverlay(parent, { onHover, onActivate });
    overlay.setEntries(entries);
  });
  afterEach(() => {
    overlay.dispose();
    parent.remove();
    onHover.mockReset();
    onActivate.mockReset();
  });

  const nameButton = (text: string) =>
    [...parent.querySelectorAll("button")].find((button) => button.textContent?.startsWith(text))!;

  it("lays a click-through layer over the canvas, removed on dispose", () => {
    expect(overlay.root.parentElement).toBe(parent);
    expect(overlay.root.style.pointerEvents).toBe("none");
    overlay.dispose();
    expect(parent.contains(overlay.root)).toBe(false);
  });

  it("shows the placed names at their spots and sizes, and hides the rest", () => {
    overlay.show([{ key: "f:src/services", tier: "family", x: 120, y: 80, fontSize: 16, opacity: 1 }]);
    const services = nameButton("services");
    expect(services.style.transform).toContain("translate(120px, 80px)");
    expect(services.style.fontSize).toBe("16px");
    expect(services.style.opacity).toBe("1");
    expect(services.style.pointerEvents).toBe("auto");
    expect(services.style.textTransform).toBe("uppercase");
    // Inner names are not placed yet: never created, or hidden and not hoverable.
    const epub = parent.querySelector('[data-territory-name="g:epub"]') as HTMLElement | null;
    if (epub) {
      expect(epub.style.opacity).toBe("0");
      expect(epub.style.pointerEvents).toBe("none");
    }
    overlay.show([]);
    expect(services.style.opacity).toBe("0");
    expect(services.style.pointerEvents).toBe("none");
  });

  it("writes an inner name as the data spells it, with its count", () => {
    overlay.show([{ key: "g:epub", tier: "inner", x: 10, y: 10, fontSize: 12, opacity: 1 }]);
    const epub = nameButton("EPUB Bible Import");
    expect(epub.style.textTransform).not.toBe("uppercase");
    expect(epub.textContent).toBe("EPUB Bible Import12");
    expect(epub.getAttribute("aria-label")).toBe("EPUB Bible Import, 12 nodes");
  });

  it("lets clicks through a name that comes up under the pointer, until the pointer has left it", () => {
    vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 70, 40, 20));
    const point = (x: number, y: number) => parent.dispatchEvent(new MouseEvent("pointermove", { clientX: x, clientY: y, bubbles: true }));
    const place = () => overlay.show([{ key: "f:src/services", tier: "family", x: 120, y: 80, fontSize: 16, opacity: 1 }]);
    point(120, 80);
    place();
    expect(nameButton("services").style.pointerEvents).toBe("none");
    // Placed again, and a small move on it: the click is still for what lies below.
    place();
    point(125, 82);
    expect(nameButton("services").style.pointerEvents).toBe("none");
    point(200, 80);
    expect(nameButton("services").style.pointerEvents).toBe("auto");
    // Back on it, on purpose: now it is the name that is clicked.
    point(120, 80);
    place();
    expect(nameButton("services").style.pointerEvents).toBe("auto");
    vi.restoreAllMocks();
  });

  it("moves shown names without placing them again", () => {
    overlay.show([{ key: "f:src/services", tier: "family", x: 120, y: 80, fontSize: 16, opacity: 1 }]);
    overlay.move("f:src/services", 200, 90);
    expect(nameButton("services").style.transform).toContain("translate(200px, 90px)");
  });

  it("reports hover and click, and keeps a press from reaching the canvas behind it", () => {
    overlay.show([{ key: "f:src/services", tier: "family", x: 120, y: 80, fontSize: 16, opacity: 1 }]);
    const services = nameButton("services");
    const behind = vi.fn();
    parent.addEventListener("pointerdown", behind);
    parent.addEventListener("click", behind);

    services.dispatchEvent(new Event("pointerenter"));
    expect(onHover).toHaveBeenLastCalledWith(entries[0], services);
    services.dispatchEvent(new Event("pointerleave"));
    expect(onHover).toHaveBeenLastCalledWith(null, null);

    services.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    services.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onActivate).toHaveBeenCalledWith(entries[0], expect.any(MouseEvent));
    expect(behind).not.toHaveBeenCalled();
  });

  it("lets the wheel through, so zooming over a name still zooms", () => {
    overlay.show([{ key: "f:src/services", tier: "family", x: 120, y: 80, fontSize: 16, opacity: 1 }]);
    const wheel = vi.fn();
    parent.addEventListener("wheel", wheel);
    nameButton("services").dispatchEvent(new Event("wheel", { bubbles: true }));
    expect(wheel).toHaveBeenCalled();
  });

  it("marks the hovered name", () => {
    overlay.show([{ key: "f:src/services", tier: "family", x: 120, y: 80, fontSize: 16, opacity: 1 }]);
    overlay.setHot("f:src/services");
    expect(nameButton("services").style.textDecorationLine).toBe("underline");
    overlay.setHot(null);
    expect(nameButton("services").style.textDecorationLine).toBe("none");
  });

  it("drops the elements of names that no longer exist", () => {
    overlay.show([{ key: "f:src/services", tier: "family", x: 1, y: 1, fontSize: 12, opacity: 1 }]);
    overlay.setEntries([entries[1]!]);
    expect(parent.querySelector('[data-territory-name="f:src/services"]')).toBeNull();
  });

  it("keeps clear of a hovered node's name: a name across it hides, the rest stay, and it comes back after (#224)", () => {
    overlay.show([
      { key: "f:src/services", tier: "family", x: 120, y: 80, fontSize: 16, opacity: 1 },
      { key: "g:epub", tier: "inner", x: 400, y: 300, fontSize: 12, opacity: 1 },
    ]);
    const services = nameButton("services");
    const epub = nameButton("EPUB Bible Import");
    // A hovered node's label and full-name pill, sitting across "SERVICES".
    overlay.keepClear(new Map([["n1", { x0: 100, x1: 220, y0: 70, y1: 120 }]]));
    expect(services.style.visibility).toBe("hidden");
    expect(epub.style.visibility).toBe("");
    // Placed again or moved under the camera, a name is checked again.
    overlay.move("f:src/services", 600, 500);
    overlay.keepClear(new Map([["n1", { x0: 100, x1: 220, y0: 70, y1: 120 }]]));
    expect(services.style.visibility).toBe("");
    overlay.move("f:src/services", 120, 80);
    overlay.keepClear(new Map([["n1", { x0: 100, x1: 220, y0: 70, y1: 120 }]]));
    expect(services.style.visibility).toBe("hidden");
    // The hover ends: every name is back as placed.
    overlay.keepClear(new Map());
    expect(services.style.visibility).toBe("");
    expect(services.style.opacity).toBe("1");
  });

  it("hides every name at once while territories are not showing", () => {
    overlay.show([{ key: "f:src/services", tier: "family", x: 1, y: 1, fontSize: 12, opacity: 1 }]);
    overlay.setVisible(false);
    expect(overlay.root.style.visibility).toBe("hidden");
    overlay.setVisible(true);
    expect(overlay.root.style.visibility).toBe("visible");
  });
});

describe("territory names in light and dark (#131)", () => {
  afterEach(() => useThemeStore.getState().setPreference("system"));

  it("on paper, keeps the paper look's ink names on a paper halo", () => {
    const colors = territoryNameColors(SCENE_THEMES.light);
    const ink = [1, 3, 5].map((i) => parseInt(SCENE_INK_COLOR.slice(i, i + 2), 16)).join(", ");
    expect(colors.name).toBe(`rgba(${ink}, 0.7)`);
    expect(colors.inner).toBe(`rgba(${ink}, 0.82)`);
    expect(colors.hot).toBe(`rgba(${ink}, 0.95)`);
    expect(colors.count).toBe(`rgba(${ink}, 0.5)`);
    expect(colors.halo).toBe(
      `0 0 2px ${SCENE_PAPER_COLOR}, 0 0 2px ${SCENE_PAPER_COLOR}, 0 0 4px ${SCENE_PAPER_COLOR}, 0 0 6px ${SCENE_PAPER_COLOR}`,
    );
  });

  it("on the dark canvas, paper names on an ink halo that clear 4.5:1 over the lightest territory fill", () => {
    const colors = territoryNameColors(SCENE_THEMES.dark);
    const paper = [1, 3, 5].map((i) => parseInt(SCENE_THEMES.dark.ink.slice(i, i + 2), 16));
    expect(colors.name.startsWith(`rgba(${paper.join(", ")}, `)).toBe(true);
    expect(colors.halo).toContain(SCENE_THEMES.dark.background);

    const look = TERRITORY_THEME_LOOKS.dark;
    const ink = [1, 3, 5].map((i) => parseInt(SCENE_THEMES.dark.background.slice(i, i + 2), 16));
    const luminance = (rgb: number[]) =>
      rgb
        .map((c) => {
          const v = c / 255;
          return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    /** The lightest fill a name can sit on at this fill alpha: the palest dark hue over the ink canvas. */
    const lightestFill = (fillAlpha: number) =>
      TERRITORY_PALETTES.dark
        .map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)))
        .map((rgb) => rgb.map((c, i) => c * fillAlpha + ink[i]! * (1 - fillAlpha)))
        .sort((a, b) => luminance(b) - luminance(a))[0]!;
    const contrastOver = (color: string, fill: number[]) => {
      const alpha = Number(color.match(/, ([\d.]+)\)$/)![1]);
      const drawn = paper.map((c, i) => c * alpha + fill[i]! * (1 - alpha));
      const [hi, lo] = [luminance(drawn), luminance(fill)].sort((a, b) => b - a) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    // A resting name over a resting fill, before its halo helps.
    expect(contrastOver(colors.name, lightestFill(look.fillAlpha))).toBeGreaterThanOrEqual(4.5);
    expect(contrastOver(colors.inner, lightestFill(look.fillAlpha))).toBeGreaterThanOrEqual(4.5);
    // The hovered name over its own strengthened fill.
    expect(contrastOver(colors.hot, lightestFill(look.fillAlpha * (1 + look.hoverFillBoost)))).toBeGreaterThanOrEqual(4.5);
  });

  it("re-inks every name, its count and its halo when the theme switches, and stops after dispose", () => {
    useThemeStore.getState().setPreference("light");
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const overlay = new TerritoryNameOverlay(parent, { onHover: vi.fn(), onActivate: vi.fn() });
    overlay.setEntries(entries);
    overlay.show([
      { key: "f:src/services", tier: "family", x: 1, y: 1, fontSize: 14, opacity: 1 },
      { key: "g:epub", tier: "inner", x: 2, y: 2, fontSize: 12, opacity: 1 },
    ]);
    const services = parent.querySelector<HTMLElement>('[data-territory-name="f:src/services"]')!;
    const epub = parent.querySelector<HTMLElement>('[data-territory-name="g:epub"]')!;
    const count = epub.querySelector<HTMLElement>("[data-territory-name-count]")!;
    const light = territoryNameColors(SCENE_THEMES.light);
    const dark = territoryNameColors(SCENE_THEMES.dark);
    // jsdom normalizes colours, so compare through an element that took the same string.
    const normalized = (color: string) => {
      const probe = document.createElement("span");
      probe.style.color = color;
      return probe.style.color;
    };
    expect(services.style.color).toBe(normalized(light.name));
    expect(count.style.color).toBe(normalized(light.count));

    useThemeStore.getState().setPreference("dark");
    expect(services.style.color).toBe(normalized(dark.name));
    expect(epub.style.color).toBe(normalized(dark.inner));
    expect(count.style.color).toBe(normalized(dark.count));
    const shadow = (value: string) => {
      const probe = document.createElement("span");
      probe.style.textShadow = value;
      return probe.style.textShadow;
    };
    expect(shadow(dark.halo)).not.toBe(shadow(light.halo));
    expect(services.style.textShadow).toBe(shadow(dark.halo));

    overlay.dispose();
    useThemeStore.getState().setPreference("light");
    expect(services.style.color).toBe(normalized(dark.name));
    parent.remove();
  });
});
