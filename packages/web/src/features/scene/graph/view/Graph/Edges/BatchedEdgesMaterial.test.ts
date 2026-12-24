import { BufferGeometry, Color, InstancedBufferAttribute, InstancedMesh } from "three";
import { describe, expect, it } from "vitest";

import { BatchedEdgesMaterial } from "./BatchedEdgesMaterial";
import { BatchedEdgesPickingMaterial } from "./BatchedEdgesPickingMaterial";
import {
  DEFAULT_EDGE_STYLES,
  EDGE_VISUAL_STATES,
  EdgeState,
  PATH_FOCUS_LINK_FADE,
  ROUTE_FLOOR_PX,
  ROUTE_OUTLINE_PX,
  STATE_COUNT,
  edgeStateToShaderIndex,
  themedEdgeStyle,
} from "./edgeConstants";
import { LINK_BUNDLING } from "./edgeCurve";

import {
  SCENE_BACKGROUND_COLOR,
  SCENE_SIGNAL_COLOR,
  SCENE_THEMES,
} from "@/features/scene/canvas/sceneTheme";
import {
  DEFAULT_SCENE_LOOK,
  FOLDED_RELATION,
  FOLDED_RELATION_LOOK,
  FOLDED_SLOT,
  RELATION_SLOTS,
  type SceneLook,
} from "@/features/scene/graph/style/sceneLook";
import type { EdgeVisualState } from "@/shared/types/visualState";

describe("BatchedEdgesMaterial", () => {
  it("builds uniforms for the unified seven-state edge model (a path is the seventh)", () => {
    const material = new BatchedEdgesMaterial();

    expect(material.uniforms.widths.value).toHaveLength(STATE_COUNT);
    expect(material.uniforms.colors.value).toHaveLength(STATE_COUNT * 3);
    expect(material.uniforms.opacities.value).toHaveLength(STATE_COUNT);
    expect(material.uniforms.pulseFlags.value).toHaveLength(STATE_COUNT);
    expect(material.uniforms.emissives.value).toHaveLength(STATE_COUNT);
    expect(STATE_COUNT).toBe(7);
  });

  it("does not expose a highlighted shader state or selection-dimming branch", () => {
    const material = new BatchedEdgesMaterial();

    expect(material.vertexShader).not.toContain("STATE_HIGHLIGHTED");
    expect(material.fragmentShader).not.toContain("STATE_HIGHLIGHTED");
    expect(material.vertexShader).not.toContain("uAnySelection");
    expect(material.fragmentShader).not.toContain("uAnySelection");
  });

  describe("blended links", () => {
    it("starts with no Groups: links blend by node colour", () => {
      const material = new BatchedEdgesMaterial();
      expect(material.uniforms.groupedLinks.value).toBe(0);
    });

    it("always blends: no setting turns it off", () => {
      const material = new BatchedEdgesMaterial();
      expect(material.uniforms.linkBlend).toBeUndefined();
      expect("setBlendedLinks" in material).toBe(false);
      expect(material.fragmentShader).not.toContain("uniform float linkBlend");
    });

    it("takes the Groups' colours into a table the shader reads, and turns on", () => {
      const material = new BatchedEdgesMaterial();
      material.setGroupColors(["#ff0000", "#00ff00"]);
      const table = material.uniforms.groupTable.value.image.data as Float32Array;
      expect(table[0]).toBeCloseTo(1);
      expect(table[5]).toBeCloseTo(1);
      expect(material.uniforms.groupedLinks.value).toBe(1);
    });

    it("drops the Groups when they go, and the links go back to their nodes' colours", () => {
      const material = new BatchedEdgesMaterial();
      material.setGroupColors(["#ff0000"]);
      expect(material.uniforms.groupedLinks.value).toBe(1);
      material.setGroupColors([]);
      expect(material.uniforms.groupedLinks.value).toBe(0);
    });

    it("colours and thins a link at rest only, in the fragment shader", () => {
      const material = new BatchedEdgesMaterial();
      expect(material.vertexShader).toContain("attribute float srcGroup");
      expect(material.fragmentShader).toContain("groupTable");
      expect(material.fragmentShader).toContain("vBundleWeight");
      expect(material.fragmentShader).toContain("vSrcNodeColor");
    });

    describe("focus", () => {
      it("starts unfocused", () => {
        const material = new BatchedEdgesMaterial();
        expect(material.uniforms.focusDim.value).toBe(0);
        expect(material.uniforms.groupFocus.value).toBe(0);
      });

      it("dims the rest when something is previewed, with or without a Group", () => {
        const material = new BatchedEdgesMaterial();
        material.setFocus(true, null);
        expect(material.uniforms.focusDim.value).toBe(1);
        expect(material.uniforms.groupFocus.value).toBe(0);
        material.setFocus(false, null);
        expect(material.uniforms.focusDim.value).toBe(0);
      });

      it("flags a focused Group in the table, keeping the colours, and lifts it", () => {
        const material = new BatchedEdgesMaterial();
        material.setGroupColors(["#ff0000", "#00ff00"]);
        material.setFocus(true, new Set([1]));
        const data = material.uniforms.groupTable.value.image.data as Float32Array;
        expect(data[5]).toBeCloseTo(1);
        expect(data[1024 * 4 + 4]).toBe(1);
        expect(material.uniforms.groupFocus.value).toBe(1);
        material.setGroupColors(["#ff0000", "#00ff00"]);
        expect((material.uniforms.groupTable.value.image.data as Float32Array)[1024 * 4 + 4]).toBe(1);
      });

      it("drops a link back, or lifts it, by focus at rest, and dims a dimmed link further", () => {
        const material = new BatchedEdgesMaterial();
        expect(material.fragmentShader).toContain("focusDim");
        expect(material.fragmentShader).toContain("groupFocusFlag");
        expect(material.fragmentShader).toContain("FOCUS_BOOST");
        expect(material.fragmentShader).toContain("DIM_EXTRA");
      });

      it("fades a link off a shown path's route to its rest look times the path focus factor (#237)", () => {
        const material = new BatchedEdgesMaterial();
        expect(PATH_FOCUS_LINK_FADE).toBe(0.25);
        expect(material.uniforms.pathFocus.value).toBe(0);
        material.setPathFocus(true);
        expect(material.uniforms.pathFocus.value).toBe(1);
        material.setPathFocus(false);
        expect(material.uniforms.pathFocus.value).toBe(0);
        // A dimmed link reads the rest state's opacity, times the factor, in place of the dimmed
        // look, and skips the further dimming a dimmed link gets otherwise.
        expect(material.fragmentShader).toContain(
          "if (st == STATE_DIMMED && pathFocus > 0.5) return opacities[STATE_DEFAULT] * relationOpacity * PATH_FOCUS_LINK_FADE;",
        );
        expect(material.fragmentShader).toContain("if (sCur == STATE_DIMMED && pathFocus < 0.5) opacity *= DIM_EXTRA;");
        expect(material.fragmentShader).toContain(`const float PATH_FOCUS_LINK_FADE = ${PATH_FOCUS_LINK_FADE};`);
      });
    });

    describe("bundling", () => {
      it("is one fixed strength, which the look does not change", () => {
        const material = new BatchedEdgesMaterial();
        expect(material.uniforms.bundling.value).toBe(LINK_BUNDLING);
        material.updateLook(DEFAULT_SCENE_LOOK);
        expect(material.uniforms.bundling.value).toBe(LINK_BUNDLING);
      });

      it("takes the Groups' centres into the table's third row", () => {
        const material = new BatchedEdgesMaterial();
        const centroids = new Float32Array(1024 * 4);
        centroids.set([5, 6, 7, 1], 4);
        material.setGroupCentroids(centroids);
        const data = material.uniforms.groupTable.value.image.data as Float32Array;
        expect(Array.from(data.slice(1024 * 2 * 4 + 4, 1024 * 2 * 4 + 8))).toEqual([5, 6, 7, 1]);
        // A new colour table keeps them.
        material.setGroupColors(["#ff0000"]);
        expect((material.uniforms.groupTable.value.image.data as Float32Array)[1024 * 2 * 4 + 4]).toBe(5);
      });

      it("curves links in the vertex shader, through the shared curve", () => {
        const material = new BatchedEdgesMaterial();
        expect(material.vertexShader).toContain("linkControlPoints");
        expect(material.vertexShader).toContain("cubicPoint");
        expect(material.vertexShader).toContain("attribute float srcGroup");
      });
    });

    describe("node colours", () => {
      const meshOf = (colors: number[]) => {
        const mesh = new InstancedMesh(new BufferGeometry(), undefined, colors.length / 3);
        mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(colors), 3);
        return mesh;
      };

      it("mirrors the mesh's instance colours into a texture by slot, black meaning none", () => {
        const material = new BatchedEdgesMaterial();
        material.syncNodeColors(meshOf([1, 0, 0, 0, 0, 0, 0, 0, 1]), 2);
        const data = material.uniforms.nodeColors.value.image.data as Float32Array;
        expect(Array.from(data.slice(0, 4))).toEqual([1, 0, 0, 1]);
        expect(data[7]).toBe(0);
        expect(Array.from(data.slice(8, 12))).toEqual([0, 0, 1, 1]);
        expect(material.uniforms.nodeColorSize.value).toBe(2);
      });

      it("copies again only when the colours changed or the pool grew", () => {
        const material = new BatchedEdgesMaterial();
        const mesh = meshOf([1, 0, 0]);
        material.syncNodeColors(mesh, 1);
        const texture = material.uniforms.nodeColors.value;
        const version = texture.version;
        material.syncNodeColors(mesh, 1);
        expect(texture.version).toBe(version);

        mesh.instanceColor!.array[0] = 0.5;
        mesh.instanceColor!.needsUpdate = true;
        material.syncNodeColors(mesh, 1);
        expect((material.uniforms.nodeColors.value.image.data as Float32Array)[0]).toBe(0.5);

        material.syncNodeColors(mesh, 2);
        expect(material.uniforms.nodeColors.value.image.width).toBe(2);
      });

      it("keeps the texture it has when the mesh has no colours yet", () => {
        const material = new BatchedEdgesMaterial();
        material.syncNodeColors(null, 4);
        material.syncNodeColors(new InstancedMesh(new BufferGeometry(), undefined, 1), 4);
        expect(material.uniforms.nodeColors.value.image.width).toBe(1);
      });
    });
  });

  it("writes every float constant in the shaders as a float literal (GLSL takes no int for one)", () => {
    const material = new BatchedEdgesMaterial();
    for (const source of [material.vertexShader, material.fragmentShader]) {
      expect(source.match(/const float \w+ = -?\d+;/g)).toBeNull();
    }
  });

  it("exposes the cross-fade clock uniforms", () => {
    const material = new BatchedEdgesMaterial();

    expect(material.uniforms.animTime.value).toBe(0);
    expect(material.uniforms.transitionDuration.value).toBeGreaterThan(0);
  });

  it("cross-fades between prevState and state in both shaders", () => {
    const material = new BatchedEdgesMaterial();

    expect(material.vertexShader).toContain("attribute float prevState");
    expect(material.vertexShader).toContain("attribute float transitionStart");
    expect(material.vertexShader).toContain("mix(stateWidth(sPrev, relationWidth), stateWidth(sCur, relationWidth)");

    expect(material.fragmentShader).toContain("mix(stateColor(sPrev, slot), stateColor(sCur, slot)");
    expect(material.fragmentShader).toContain("mix(stateOpacity(sPrev, relationOpacity), stateOpacity(sCur, relationOpacity)");
  });
});

describe("edges on paper (#128)", () => {
  it("converts to the output colour space, like the built-in materials, once bloom no longer does it", () => {
    const material = new BatchedEdgesMaterial();
    const write = material.fragmentShader.indexOf("gl_FragColor = vec4(color, opacity);");
    const convert = material.fragmentShader.indexOf("#include <colorspace_fragment>");
    expect(write).toBeGreaterThan(-1);
    expect(convert).toBeGreaterThan(write);
  });

  it("no state glows: brightening a line on paper only fades it into the page", () => {
    for (const style of Object.values(DEFAULT_EDGE_STYLES)) expect(style.emissive).toBe(0);
  });

  it("hover is ink, never the old near-white glow that vanishes on paper", () => {
    const hover = new Color(DEFAULT_EDGE_STYLES[EdgeState.HOVERED].color);
    const paper = new Color(SCENE_BACKGROUND_COLOR);
    expect(hover.getHSL({ h: 0, s: 0, l: 0 }).l).toBeLessThan(0.2);
    expect(paper.getHSL({ h: 0, s: 0, l: 0 }).l).toBeGreaterThan(0.8);
  });

  it("selection is the signal; links at rest are thinner than any emphasis", () => {
    expect(DEFAULT_EDGE_STYLES[EdgeState.ACTIVE].color).toBe(SCENE_SIGNAL_COLOR);
    const rest = DEFAULT_EDGE_STYLES[EdgeState.DEFAULT].width;
    for (const state of [EdgeState.PREVIEWED, EdgeState.HOVERED, EdgeState.ACTIVE]) {
      expect(DEFAULT_EDGE_STYLES[state].width).toBeGreaterThan(rest);
    }
  });
});

/** The colour and opacity the shader holds for one state. */
const uniformLook = (material: BatchedEdgesMaterial, state: EdgeVisualState) => {
  const index = edgeStateToShaderIndex(state);
  const colors = material.uniforms.colors.value as Float32Array;
  const opacities = material.uniforms.opacities.value as Float32Array;
  return {
    color: new Color(colors[index * 3]!, colors[index * 3 + 1]!, colors[index * 3 + 2]!).getHexString(),
    opacity: opacities[index]!,
  };
};

const lookWith = (link: Partial<SceneLook["link"]>): SceneLook => ({
  ...DEFAULT_SCENE_LOOK,
  link: { ...DEFAULT_SCENE_LOOK.link, ...link },
});

/** The width the shader holds for one state. */
const uniformWidth = (material: BatchedEdgesMaterial, state: EdgeVisualState) =>
  (material.uniforms.widths.value as Float32Array)[edgeStateToShaderIndex(state)]!;

describe("edges in light and dark (#131)", () => {
  const dark = SCENE_THEMES.dark;

  it("on paper, the themed styles are exactly the paper defaults", () => {
    for (const state of EDGE_VISUAL_STATES) {
      expect(themedEdgeStyle(state, DEFAULT_EDGE_STYLES[state], SCENE_THEMES.light)).toEqual(DEFAULT_EDGE_STYLES[state]);
    }
  });

  it("on the dark canvas, links are light marks and selection is the lifted signal", () => {
    expect(themedEdgeStyle(EdgeState.DEFAULT, DEFAULT_EDGE_STYLES.default, dark)).toMatchObject({
      color: dark.edge.rest,
      opacity: dark.edge.restOpacity,
    });
    expect(themedEdgeStyle(EdgeState.HOVERED, DEFAULT_EDGE_STYLES.hovered, dark).color).toBe(dark.edge.highlight);
    // A highlighted or previewed link takes the signal too, so its pulse reads (obsidian-demo 153).
    expect(themedEdgeStyle(EdgeState.PREVIEWED, DEFAULT_EDGE_STYLES.previewed, dark).color).toBe(dark.edge.selection);
    expect(themedEdgeStyle(EdgeState.ACTIVE, DEFAULT_EDGE_STYLES.active, dark).color).toBe(dark.edge.selection);
    expect(themedEdgeStyle(EdgeState.DIMMED, DEFAULT_EDGE_STYLES.dimmed, dark).color).toBe(dark.edge.rest);
    // Width and pulse are the same in both themes.
    expect(themedEdgeStyle(EdgeState.ACTIVE, DEFAULT_EDGE_STYLES.active, dark).width).toBe(DEFAULT_EDGE_STYLES.active.width);
  });

  it("keeps a colour or opacity the viewer chose, in both themes", () => {
    const custom = { ...DEFAULT_EDGE_STYLES.default, color: "#3366aa", opacity: 0.5 };
    expect(themedEdgeStyle(EdgeState.DEFAULT, custom, dark)).toMatchObject({ color: "#3366aa", opacity: 0.5 });
  });

  it("the material switches in place and keeps the look it was given", () => {
    const material = new BatchedEdgesMaterial();
    material.updateLook(lookWith({ color: "#3366aa" }));

    material.applySceneTheme(dark);
    // The links' colour holds at rest on either canvas; selection keeps its lifted signal.
    expect(uniformLook(material, "default").color).toBe("3366aa");
    expect(uniformLook(material, "default").opacity).toBeCloseTo(dark.edge.restOpacity, 5);
    expect(uniformLook(material, "active").color).toBe(new Color(dark.edge.selection).getHexString());

    // A new look arriving while dark is still drawn dark.
    material.updateLook(DEFAULT_SCENE_LOOK);
    expect(uniformLook(material, "default").color).toBe(new Color(dark.edge.rest).getHexString());

    material.applySceneTheme(SCENE_THEMES.light);
    expect(uniformLook(material, "default").color).toBe(new Color(DEFAULT_EDGE_STYLES.default.color).getHexString());
    expect(uniformLook(material, "default").opacity).toBeCloseTo(DEFAULT_EDGE_STYLES.default.opacity, 5);
  });
});

describe("The look on links", () => {
  it("scales every state's width and opacity but a route's, so emphasis stays emphasis", () => {
    const material = new BatchedEdgesMaterial();
    material.updateLook(lookWith({ width: 2, opacity: 0.5 }));
    for (const state of EDGE_VISUAL_STATES.filter((each) => each !== EdgeState.PATH)) {
      expect(uniformWidth(material, state)).toBeCloseTo(DEFAULT_EDGE_STYLES[state].width * 2, 5);
      expect(uniformLook(material, state).opacity).toBeCloseTo(DEFAULT_EDGE_STYLES[state].opacity * 0.5, 5);
    }
    expect(uniformWidth(material, "active")).toBeGreaterThan(uniformWidth(material, "default"));
  });

  it("colours links at rest and dimmed, never hover, selection or a path", () => {
    const material = new BatchedEdgesMaterial();
    material.updateLook(lookWith({ color: "#aa3366" }));
    expect(uniformLook(material, "default").color).toBe("aa3366");
    expect(uniformLook(material, "dimmed").color).toBe("aa3366");
    for (const state of ["hovered", "active", "path", "previewed"] as const) {
      expect(uniformLook(material, state).color).toBe(new Color(DEFAULT_EDGE_STYLES[state].color).getHexString());
    }
  });
});

describe("a relation's own look on its links", () => {
  const withRelations = (relations: SceneLook["link"]["relations"]): SceneLook => ({
    ...DEFAULT_SCENE_LOOK,
    link: { ...DEFAULT_SCENE_LOOK.link, relations },
  });
  const slotLook = (material: BatchedEdgesMaterial, slot: number) => {
    const looks = material.uniforms.relationLooks.value as Float32Array;
    const colors = material.uniforms.relationColors.value as Float32Array;
    return {
      width: looks[slot * 4]!,
      opacity: looks[slot * 4 + 1]!,
      hasColor: looks[slot * 4 + 2]!,
      color: new Color(colors[slot * 3]!, colors[slot * 3 + 1]!, colors[slot * 3 + 2]!).getHexString(),
    };
  };

  it("gives each relation with a look a slot, by name, and every other relation slot 0", () => {
    const material = new BatchedEdgesMaterial();
    material.updateLook(withRelations({ imports: { width: 2 }, calls: { color: "#aa3366" } }));
    expect(material.relationSlot("calls")).toBe(1);
    expect(material.relationSlot("imports")).toBe(2);
    expect(material.relationSlot("contains")).toBe(0);
    expect(material.relationSlot(undefined)).toBe(0);
  });

  it("holds each slot's width, opacity and colour; slot 0 changes nothing", () => {
    const material = new BatchedEdgesMaterial();
    material.updateLook(withRelations({ calls: { color: "#aa3366", width: 2, opacity: 0.5 } }));
    expect(slotLook(material, 0)).toMatchObject({ width: 1, opacity: 1, hasColor: 0 });
    expect(slotLook(material, 1)).toEqual({ width: 2, opacity: 0.5, hasColor: 1, color: "aa3366" });

    // A look with no relation looks frees every slot (the default look has its own: up, related, property).
    material.updateLook(withRelations({}));
    expect(slotLook(material, 1)).toMatchObject({ width: 1, opacity: 1, hasColor: 0 });
    expect(material.relationSlot("calls")).toBe(0);
  });

  it("gives the fold links the last slot, whatever relations a person set, with a look firmer than a link at rest", () => {
    const material = new BatchedEdgesMaterial();
    expect(material.relationSlot(FOLDED_RELATION)).toBe(FOLDED_SLOT);
    expect(slotLook(material, FOLDED_SLOT)).toMatchObject({ width: 1, opacity: FOLDED_RELATION_LOOK.opacity, hasColor: 0 });
    expect(FOLDED_RELATION_LOOK.opacity).toBeGreaterThan(1);

    material.updateLook(withRelations({ imports: { width: 2 }, calls: { color: "#aa3366" } }));
    expect(material.relationSlot(FOLDED_RELATION)).toBe(FOLDED_SLOT);
    expect(material.relationSlot("calls")).toBe(1);
    expect(slotLook(material, FOLDED_SLOT).opacity).toBe(FOLDED_RELATION_LOOK.opacity);
    // A person's own look for it wins.
    material.updateLook(withRelations({ [FOLDED_RELATION]: { opacity: 0.5, width: 3 } }));
    expect(slotLook(material, FOLDED_SLOT)).toMatchObject({ width: 3, opacity: 0.5 });
  });

  it("keeps the last slot for the fold links when a person sets more relations than the tables hold", () => {
    const relations = Object.fromEntries(Array.from({ length: RELATION_SLOTS + 4 }, (_, at) => [`r${String(at).padStart(2, "0")}`, { width: 2 }]));
    const material = new BatchedEdgesMaterial();
    material.updateLook(withRelations(relations));
    expect(material.relationSlot(FOLDED_RELATION)).toBe(FOLDED_SLOT);
    expect(material.relationSlot("r00")).toBe(1);
    expect(material.relationSlot(`r${String(FOLDED_SLOT - 2).padStart(2, "0")}`)).toBe(FOLDED_SLOT - 1);
    expect(material.relationSlot(`r${String(FOLDED_SLOT - 1).padStart(2, "0")}`)).toBe(0);
  });

  it("widens a fold link in the vertex shader by its width boost, and never past opaque in the fragment", () => {
    const material = new BatchedEdgesMaterial();
    expect(material.vertexShader).toContain("attribute float widthBoost");
    expect(material.vertexShader).toContain("relationLooks[int(relationSlot + 0.5)].x * (1.0 + widthBoost)");
    expect(material.fragmentShader).toContain("opacity = min(opacity, 1.0);");
  });

  it("the shaders read the slot: width in the vertex shader, colour at rest and opacity in the fragment", () => {
    const material = new BatchedEdgesMaterial();
    expect(material.vertexShader).toContain("attribute float relationSlot");
    expect(material.vertexShader).toContain("relationLooks[int(relationSlot + 0.5)].x");
    expect(material.fragmentShader).toContain("stateColor(sCur, slot)");
    expect(material.fragmentShader).toContain("relationLooks[slot].y");
  });

  it("scales every state by the slot but a route (#236)", () => {
    const material = new BatchedEdgesMaterial();
    expect(material.vertexShader).toContain("return st == STATE_PATH ? widths[st] : widths[st] * relationWidth;");
    expect(material.fragmentShader).toContain("if (st == STATE_PATH) return opacities[st];");
    expect(material.fragmentShader).toContain("return opacities[st] * relationOpacity;");
  });
});

describe("a route draws the same in every visual style (#236)", () => {
  const pathIndex = edgeStateToShaderIndex(EdgeState.PATH);
  const OTHER_STATES = [
    EdgeState.DEFAULT,
    EdgeState.DIMMED,
    EdgeState.HOVERED,
    EdgeState.ACTIVE,
    EdgeState.PREVIEWED,
  ] as const;

  it("keeps a route's width and opacity whatever the look, and still scales the rest", () => {
    const material = new BatchedEdgesMaterial();
    material.updateLook(lookWith({ width: 0.3, opacity: 0.2, color: "#aa3366" }));
    expect(uniformWidth(material, EdgeState.PATH)).toBeCloseTo(DEFAULT_EDGE_STYLES.path.width, 5);
    expect(uniformLook(material, EdgeState.PATH)).toEqual({
      color: new Color(SCENE_SIGNAL_COLOR).getHexString(),
      opacity: 1,
    });
    for (const state of OTHER_STATES) {
      expect(uniformWidth(material, state)).toBeCloseTo(DEFAULT_EDGE_STYLES[state].width * 0.3, 5);
    }
  });

  it("never pulses a route", () => {
    const material = new BatchedEdgesMaterial();
    expect((material.uniforms.pulseFlags.value as Float32Array)[pathIndex]).toBe(0);
    expect(material.fragmentShader).toContain("if (shouldPulse > 0.5 && sCur != STATE_PATH)");
  });

  it("names the path state in every shader as the shader index it is written with", () => {
    const material = new BatchedEdgesMaterial();
    const picking = new BatchedEdgesPickingMaterial();
    for (const source of [material.vertexShader, material.fragmentShader, picking.vertexShader]) {
      expect(source).toContain(`const int STATE_PATH = ${pathIndex};`);
    }
  });

  it("does not fade a route with its ends' opacity, as hover and selection do not", () => {
    const material = new BatchedEdgesMaterial();
    const guard = material.fragmentShader.match(/if \(([^)]*)\) \{\s*opacity \*= nodeOpacity;/);
    expect(guard?.[1]).toContain("sCur != STATE_PATH");
    expect(guard?.[1]).toContain("sCur != STATE_HOVERED");
    // A link at rest still fades with its nodes.
    expect(guard?.[1]).not.toContain("STATE_DEFAULT");
  });

  it("leaves the focus, the lane thinning and the ends' tint to the other states", () => {
    const material = new BatchedEdgesMaterial();
    expect(material.fragmentShader).toContain("if (focusDim > 0.5 && (sCur == STATE_DEFAULT || sCur == STATE_DIMMED))");
    expect(material.fragmentShader).toContain("if (sCur == STATE_PREVIEWED || sCur == STATE_HOVERED)");
    expect(material.fragmentShader).not.toMatch(/STATE_PATH\)\s*\{\s*vec4 blended/);
  });

  describe("its floor on screen and paper outline", () => {
    it("are each one named number", () => {
      expect(ROUTE_FLOOR_PX).toBe(3);
      expect(ROUTE_OUTLINE_PX).toBe(1);
    });

    it("start unmeasured: no viewport, so a route draws at its world width with no band", () => {
      const material = new BatchedEdgesMaterial();
      expect(material.uniforms.viewportHeight.value).toBe(0);
      expect(material.vertexShader).toContain("if (viewportHeightPx <= 0.0) return 0.0;");
    });

    it("are measured in device pixels, as the dots' floor is", () => {
      const material = new BatchedEdgesMaterial();
      material.setViewport(800, 2);
      expect(material.uniforms.viewportHeight.value).toBe(1600);
      expect(material.uniforms.routeFloorPx.value).toBe(ROUTE_FLOOR_PX * 2);
      expect(material.uniforms.routeOutlinePx.value).toBe(ROUTE_OUTLINE_PX * 2);
    });

    it("widen only a route: the core to the floor, then a band on each side", () => {
      const material = new BatchedEdgesMaterial();
      const vertex = material.vertexShader;
      expect(vertex).toContain("return max(width, floorPx * worldPerPx) + 2.0 * outlinePx * worldPerPx;");
      expect(vertex).toContain("return st == STATE_PATH ? 1.0 : 0.0;");
      expect(vertex).toContain("float drawnWidth = mix(currentWidth, routeWidth, routeAmount);");
      expect(vertex).toContain("expansionDir * (localWidth * drawnWidth)");
    });

    it("paint the band in paper, over the core, only where the route's outline reaches", () => {
      const material = new BatchedEdgesMaterial();
      expect(material.vertexShader).toContain("vRouteOutline = drawnWidth > 0.0 ? routeAmount *");
      expect(material.fragmentShader).toContain(
        "if (vRouteOutline > 0.0 && 0.5 - abs(vUv.y) < vRouteOutline) color = routePaper;",
      );
    });

    it("the paper follows the scene theme", () => {
      const material = new BatchedEdgesMaterial();
      const paper = () => (material.uniforms.routePaper.value as Color).getHexString();
      expect(paper()).toBe(new Color(SCENE_THEMES.light.background).getHexString());
      material.applySceneTheme(SCENE_THEMES.dark);
      expect(paper()).toBe(new Color(SCENE_THEMES.dark.background).getHexString());
      material.applySceneTheme(SCENE_THEMES.light);
      expect(paper()).toBe(new Color(SCENE_THEMES.light.background).getHexString());
    });

    it("the picking pass hits a route as wide as it draws, and every other link as before", () => {
      const picking = new BatchedEdgesPickingMaterial();
      expect(picking.uniforms.viewportHeight.value).toBe(0);
      expect(picking.vertexShader).toContain(
        `const float ROUTE_WIDTH = ${DEFAULT_EDGE_STYLES.path.width.toFixed(4)};`,
      );
      expect(picking.vertexShader).toMatch(
        /if \(s == STATE_PATH\) \{[^}]*pickWidth = max\(PICK_WIDTH, routeRibbonWidth\(ROUTE_WIDTH, worldPerPx, routeFloorPx, routeOutlinePx\)\);/,
      );
      expect(picking.vertexShader).toContain("float pickWidth = PICK_WIDTH;");
      // Screen-sized only when a right-click asks which link is nearest (obsidian-launch 317).
      expect(picking.uniforms.screenHeight.value).toBe(0);
      expect(picking.vertexShader).toContain("pickWidth = SCREEN_PICK_PX * routeWorldPerPixel(viewPos, screenHeight);");
    });
  });
});
