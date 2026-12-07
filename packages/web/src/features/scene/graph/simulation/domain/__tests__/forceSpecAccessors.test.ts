import { describe, it, expect } from "vitest";

import type { ForceSpec } from "../forceEngine/types";
import { getForceSpecParams } from "../forceSpecAccessors";

describe("forceSpecAccessors", () => {
  describe("getForceSpecParams", () => {
    it("should return typed params if spec exists", () => {
      const specs: ForceSpec[] = [
        {
          id: "gravitySinks",
          type: "gravity",
          enabled: true,
          params: { sinks: [{ id: "sink-1" }] },
        } as unknown as ForceSpec,
      ];

      const result = getForceSpecParams<{ sinks: { id: string }[] }>(
        specs,
        "gravitySinks"
      );
      expect(result).toEqual({ sinks: [{ id: "sink-1" }] });
    });

    it("should return null if spec does not exist", () => {
      const specs: ForceSpec[] = [];
      const result = getForceSpecParams(specs, "non-existent");
      expect(result).toBeNull();
    });

    it("should return null if spec has no params", () => {
      const specs: ForceSpec[] = [
        {
          id: "gravitySinks",
          type: "gravity",
          enabled: true,
        } as unknown as ForceSpec,
      ];
      const result = getForceSpecParams(specs, "gravitySinks");
      expect(result).toBeNull();
    });
  });
});
