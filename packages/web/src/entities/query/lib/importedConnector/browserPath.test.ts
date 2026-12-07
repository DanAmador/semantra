import { describe, expect, it, vi } from "vitest";

import { hideNodeProcess } from "./browserPath";

const nodeProcess = { release: { name: "node" }, platform: "darwin", versions: { node: "20.0.0" } };

describe("hideNodeProcess (Obsidian's Worker exposes Node's process; transformers.js must not see it)", () => {
  it("hides a process the Worker's global scope has, and says so once", () => {
    const scope: Record<string, unknown> = { process: nodeProcess };
    const say = vi.fn();
    expect(hideNodeProcess(scope, say)).toBe(true);
    expect(scope.process).toBeUndefined();
    // What transformers.js asks: the check is false, not an error.
    expect((scope.process as { release?: { name?: string } } | undefined)?.release?.name).toBeUndefined();
    expect(say).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith("Semantra: Similar runs on the browser path in this Worker.");
  });

  it("leaves a scope with no process untouched and says nothing", () => {
    const scope: Record<string, unknown> = { navigator: {} };
    const say = vi.fn();
    expect(hideNodeProcess(scope, say)).toBe(false);
    expect(Object.keys(scope)).toEqual(["navigator"]);
    expect(say).not.toHaveBeenCalled();
  });

  it("hides a process that is an own, read-only property, when it can be configured", () => {
    const scope = Object.defineProperty({}, "process", { value: nodeProcess, configurable: true, writable: false, enumerable: true });
    expect(hideNodeProcess(scope, vi.fn())).toBe(true);
    expect((scope as { process?: unknown }).process).toBeUndefined();
  });

  it("warns, and does not throw, when the process cannot be hidden", () => {
    const scope = Object.defineProperty({}, "process", { value: nodeProcess, configurable: false, writable: false });
    const warn = vi.fn();
    expect(hideNodeProcess(scope, vi.fn(), warn)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("Similar could not hide");
  });
});
