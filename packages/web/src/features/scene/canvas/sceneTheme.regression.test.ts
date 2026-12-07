// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Regression guard for Task 5 (return the 3D scene layer to the Ember
 * Observatory palette, see `.superpowers/sdd/task-5-brief.md`).
 *
 * Three.js materials take raw hex strings, not Tailwind classes, so the
 * DOM's `slate`/`violet` Tailwind remap (`tailwind.config.cjs`) can never
 * reach these call sites — the only thing stopping a cold hex literal from
 * creeping back in is code review. This test pins each site to its
 * `sceneTheme.ts` import and asserts the specific cold hex literals that
 * were removed don't reappear.
 *
 * Scope note: this intentionally checks only the call sites this task
 * touched, not every hex literal in `features/scene/**`. Several other
 * cold-hued literals predate this task and are out of scope (see the task
 * report) — a blanket "no cold hex anywhere in scene/" assertion would
 * fail on those pre-existing, unrelated spots.
 */

const here = dirname(fileURLToPath(import.meta.url));
const sceneRoot = resolve(here, "..");

const read = (relativePath: string) =>
  readFileSync(resolve(sceneRoot, relativePath), "utf8");

interface Case {
  file: string;
  /** Cold hex literals that must not reappear in this file. */
  forbidden: string[];
}

const cases: Case[] = [
  {
    file: "graph/view/Graph/EdgeHoverNodeOutlines.tsx",
    forbidden: ["#4338ca"],
  },
  {
    file: "graph/view/Graph/EdgeLabel.tsx",
    forbidden: ["#4338ca", "#e2e8f0"],
  },
  {
    file: "graph/view/Graph/LabelDescriptionPill.tsx",
    forbidden: ["#8b5cf6"],
  },
  {
    file: "graph/view/Graph/DraggableLabel.tsx",
    forbidden: ["#94a3b8", "#e2e8f0"],
  },
  {
    file: "graph/view/Graph/Edges/edgeConstants.ts",
    forbidden: ["#94a3b8"],
  },
  {
    // M7 (`.scratch/launch/audit/graph-ux-audit.md`): the origin grid was tinted
    // with the ember hover/interaction token, which the owner rejected for
    // scene chrome (Sep 27 colour feedback). It now uses a neutral warm-ink
    // chrome token instead.
    file: "canvas/CanvasElements.tsx",
    forbidden: ["#475569", "SCENE_HOVER_TINT_COLOR"],
  },
  {
    file: "ui/KindLegend.tsx",
    forbidden: ["#475569"],
  },
  {
    // Audit D14: the force gizmos were stock green and blue.
    file: "graph/simulation/domain/forceEngine/GravitySinksGizmo.tsx",
    forbidden: ["#22c55e"],
  },
  {
    file: "graph/simulation/domain/forceEngine/forceGizmos.tsx",
    forbidden: ["#55aaff"],
  },
  {
    file: "viewcube/ViewCube.tsx",
    forbidden: [
      "#8b94ad",
      "#4a5568",
      "#333a4d",
      "#262b3a",
      "#3d465e",
      "#1c2029",
      "#2f3648",
      "#242938",
    ],
  },
];

describe("scene layer takes its colours from sceneTheme", () => {
  it.each(cases)(
    "$file no longer inlines its retinted cold hex literals",
    ({ file, forbidden }) => {
      const source = read(file).toLowerCase();
      for (const hex of forbidden) {
        expect(source).not.toContain(hex.toLowerCase());
      }
      // Match the imported module's name, not the full literal specifier — a path-alias
      // or barrel change (e.g. re-exporting sceneTheme through an index file) shouldn't
      // fail this guard for an unrelated reason. `useSceneTheme` (#131) is the same
      // theme, read live for light and dark.
      expect(source).toMatch(/from ["'][^"']*\b(use)?scenetheme["']/i);
    },
  );
});

/**
 * Light and dark (#131): scene chrome built from plain three.js materials or
 * inline styles reads the ACTIVE theme, not the light constants. The pure
 * pieces have their own behaviour tests (`bindSceneThemeColors` in
 * useSceneTheme.test.ts, `viewCubeColors`, the sequence strip, the pause
 * button); this pins that each component is wired to them.
 */
const themedChrome: { file: string; mustContain: string[] }[] = [
  {
    file: "graph/view/Graph/DraggableLabel.tsx",
    mustContain: ["bindSceneThemeColors(", "theme.label.background", "theme.label.border", "theme.label.text"],
  },
  {
    file: "graph/view/Graph/LabelDescriptionPill.tsx",
    mustContain: ["bindSceneThemeColors(", "theme.label.descriptionBackground", "sceneTheme.label.textSecondary"],
  },
  { file: "graph/view/Graph/EdgeLabel.tsx", mustContain: ["bindSceneThemeColors(", "label.textSecondary", "theme.background"] },
  // Audit D8: the endpoint outline was the light ink, set once at mount.
  { file: "graph/view/Graph/EdgeHoverNodeOutlines.tsx", mustContain: ["bindSceneThemeColors(", "theme.edge.highlight"] },
  { file: "graph/simulation/domain/forceEngine/GravitySinksGizmo.tsx", mustContain: ["useSceneTheme()", "gizmo.wire", "gizmo.handle"] },
  { file: "graph/simulation/domain/forceEngine/forceGizmos.tsx", mustContain: ["useSceneTheme()", "gizmo.wire"] },
  { file: "viewcube/ViewCube.tsx", mustContain: ["viewCubeColors(useSceneTheme())"] },
  { file: "sequence/BlockThumbnail.tsx", mustContain: ["useSceneTheme()"] },
  { file: "sequence/CurrentBlockTitle.tsx", mustContain: ["useSceneTheme()"] },
  { file: "sequence/BlockLabelEditor.tsx", mustContain: ["useSceneTheme()"] },
];

describe("scene chrome follows light and dark (#131)", () => {
  it.each(themedChrome)("$file reads the active scene theme", ({ file, mustContain }) => {
    const source = read(file);
    for (const needle of mustContain) expect(source).toContain(needle);
    // No light-only chrome constants left in the component body.
    expect(source).not.toMatch(
      /SCENE_(PAPER_RAMP|LABEL_TEXT(_SECONDARY)?_COLOR|CHROME_(BORDER|MUTED)_COLOR|HOVER_TINT_COLOR|HIGHLIGHT_COLOR|INK_COLOR)\b/,
    );
  });
});
