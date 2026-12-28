// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  __resetWebGL2DetectionCache,
  detectWebGL2,
} from "./webglSupport";

describe("detectWebGL2", () => {
  afterEach(() => {
    __resetWebGL2DetectionCache();
    vi.restoreAllMocks();
  });

  it("returns true when getContext('webgl2') yields a context", () => {
    vi.spyOn(document, "createElementNS").mockImplementation(
      ((ns: string, tag: string) => {
        if (tag === "canvas") {
          return {
            getContext: (kind: string) =>
              kind === "webgl2" ? ({} as unknown) : null,
          } as unknown as HTMLCanvasElement;
        }
        return document.createElementNS(ns, tag);
      }) as typeof document.createElementNS,
    );

    expect(detectWebGL2()).toBe(true);
  });

  it("returns false when getContext('webgl2') returns null", () => {
    vi.spyOn(document, "createElementNS").mockImplementation(
      ((ns: string, tag: string) => {
        if (tag === "canvas") {
          return {
            getContext: () => null,
          } as unknown as HTMLCanvasElement;
        }
        return document.createElementNS(ns, tag);
      }) as typeof document.createElementNS,
    );

    expect(detectWebGL2()).toBe(false);
  });

  it("returns false when getContext throws", () => {
    vi.spyOn(document, "createElementNS").mockImplementation(
      ((ns: string, tag: string) => {
        if (tag === "canvas") {
          return {
            getContext: () => {
              throw new Error("no GPU");
            },
          } as unknown as HTMLCanvasElement;
        }
        return document.createElementNS(ns, tag);
      }) as typeof document.createElementNS,
    );

    expect(detectWebGL2()).toBe(false);
  });

  it("memoizes the result across calls (createElementNS only invoked once)", () => {
    const spy = vi.spyOn(document, "createElementNS").mockImplementation(
      ((ns: string, tag: string) => {
        if (tag === "canvas") {
          return {
            getContext: (kind: string) =>
              kind === "webgl2" ? ({} as unknown) : null,
          } as unknown as HTMLCanvasElement;
        }
        return document.createElementNS(ns, tag);
      }) as typeof document.createElementNS,
    );

    detectWebGL2();
    detectWebGL2();
    detectWebGL2();

    expect(spy).toHaveBeenCalledTimes(1);
  });
});
