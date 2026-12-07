// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { InstancedBufferAttribute, InstancedBufferGeometry } from "three";
import { describe, expect, it } from "vitest";

import { INDICES_PER_EDGE, VERTICES_PER_EDGE } from "../EdgeBufferManager";

import { useEdgeBuffers } from "./useEdgeBuffers";

const mount = (capacity = 16) => renderHook(() => useEdgeBuffers(capacity)).result.current;

const place = (api: ReturnType<typeof mount>, id: string) => {
  const allocation = api.manager.allocate({ id, source: `${id}-a`, target: `${id}-b` } as never)!;
  api.claimSlot(allocation.index);
  return allocation.index;
};

describe("useEdgeBuffers", () => {
  it("draws every edge as an instance of one shared ribbon, one value per edge", () => {
    const api = mount(16);
    expect(api.geometry).toBeInstanceOf(InstancedBufferGeometry);
    expect(api.geometry.getAttribute("position").count).toBe(VERTICES_PER_EDGE);
    expect(api.geometry.getIndex()!.count).toBe(INDICES_PER_EDGE);
    for (const name of ["startIndex", "endIndex", "state", "prevState", "transitionStart", "curvature", "slotIndex", "relationSlot"]) {
      const attribute = api.geometry.getAttribute(name);
      expect(attribute).toBeInstanceOf(InstancedBufferAttribute);
      expect(attribute.count).toBe(16);
    }
  });

  it("uploads only the edges a write touched", () => {
    const api = mount(16);
    const index = place(api, "e0");
    place(api, "e1");
    const state = api.geometry.getAttribute("state") as InstancedBufferAttribute;
    const start = api.geometry.getAttribute("startIndex") as InstancedBufferAttribute;
    state.clearUpdateRanges();
    start.clearUpdateRanges();

    api.applyStyle(index, 3, 1, 0.5, 0.2);
    api.markStyleAttributes();
    expect(state.updateRanges).toEqual([{ start: index, count: 1 }]);
    expect(state.array[index]).toBe(3);

    api.setNodeIndices(1, 7, 9);
    api.markNodeIndexAttributes();
    expect(start.updateRanges).toEqual([{ start: 1, count: 1 }]);
  });

  it("keeps one upload range for edges written and marked one after another", () => {
    const api = mount(16);
    const state = api.geometry.getAttribute("state") as InstancedBufferAttribute;
    state.clearUpdateRanges();
    for (let i = 0; i < 10; i += 1) {
      api.applyStyle(place(api, `e${i}`), 1, 1, 0, 0);
      api.markStyleAttributes();
    }
    expect(state.updateRanges).toEqual([{ start: 0, count: 10 }]);
  });

  it("uploads a whole attribute when it is marked with no write behind it", () => {
    const api = mount(16);
    const state = api.geometry.getAttribute("state") as InstancedBufferAttribute;
    state.addUpdateRange(3, 1);
    api.markStyleAttributes();
    expect(state.updateRanges).toEqual([]);
  });

  it("carries each link's two Groups and how crowded their lane is, one value per edge", () => {
    const api = mount(16);
    for (const name of ["srcGroup", "dstGroup", "bundleWeight"]) {
      expect(api.geometry.getAttribute(name)).toBeInstanceOf(InstancedBufferAttribute);
    }
    const index = place(api, "e0");
    const source = api.geometry.getAttribute("srcGroup") as InstancedBufferAttribute;
    source.clearUpdateRanges();

    api.setGroups(index, 3, 7, 120);
    api.markGroupAttributes();
    expect(source.array[index]).toBe(3);
    expect((api.geometry.getAttribute("dstGroup") as InstancedBufferAttribute).array[index]).toBe(7);
    expect((api.geometry.getAttribute("bundleWeight") as InstancedBufferAttribute).array[index]).toBe(120);
    expect(source.updateRanges).toEqual([{ start: index, count: 1 }]);

    api.hideEdge(index);
    expect(source.array[index]).toBe(0);
  });

  it("carries how much wider a fold link draws, zero for every other link and for a hidden slot", () => {
    const api = mount(16);
    const boost = api.geometry.getAttribute("widthBoost") as InstancedBufferAttribute;
    expect(boost).toBeInstanceOf(InstancedBufferAttribute);
    const plain = place(api, "plain");
    const folded = place(api, "foldlink:a|b");
    api.setGroups(plain, 1, 2, 3);
    api.setGroups(folded, 1, 2, 3, 1.5);
    api.markGroupAttributes();
    expect(boost.array[plain]).toBe(0);
    expect(boost.array[folded]).toBe(1.5);
    // It rides with the other group attributes: one range, one upload.
    expect(boost.updateRanges).toEqual((api.geometry.getAttribute("bundleWeight") as InstancedBufferAttribute).updateRanges);

    api.hideEdge(folded);
    expect(boost.array[folded]).toBe(0);
  });

  it("keeps drawing the highest slot after an edge below it is released", () => {
    const api = mount(16);
    for (let i = 0; i < 10; i += 1) place(api, `e${i}`);
    api.updateDrawRange();
    expect(api.geometry.instanceCount).toBe(10);

    const freed = api.manager.release("e2")!;
    api.hideEdge(freed);
    api.updateDrawRange();
    // Slot 9 still holds e9: it must still be drawn.
    expect(api.geometry.instanceCount).toBe(10);
  });
});
