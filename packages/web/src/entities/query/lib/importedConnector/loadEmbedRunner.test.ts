import { afterEach, describe, expect, it, vi } from "vitest";

const tabRunner = { run: vi.fn(), offloads: () => true };
const hostRunner = { run: vi.fn() };

vi.mock("./embedRunner", () => ({ embedRunner: tabRunner }));
vi.mock("./hostEmbedRunner", () => ({ hostEmbedRunner: vi.fn(() => hostRunner) }));

import { embedNotice } from "./embedNotice";
import { hostEmbedRunner } from "./hostEmbedRunner";
import { loadEmbedRunner } from "./loadEmbedRunner";

import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

describe("loadEmbedRunner (ticket 022)", () => {
  let undo: (() => void) | null = null;
  afterEach(() => {
    undo?.();
    undo = null;
    vi.mocked(hostEmbedRunner).mockClear();
  });

  it("uses the tab's bundled Worker in a browser tab", async () => {
    await expect(loadEmbedRunner()).resolves.toBe(tabRunner);
    expect(hostEmbedRunner).not.toHaveBeenCalled();
  });

  it("takes the lazy path, the Worker the host keeps, under a host that has the files", async () => {
    const host = { ...browserHost, kind: "obsidian" as const, readAsset: vi.fn() };
    undo = setHost(host);
    await expect(loadEmbedRunner()).resolves.toBe(hostRunner);
    expect(hostEmbedRunner).toHaveBeenCalledWith(host);
    // Choosing a path reads nothing: the files are read by the first task.
    expect(host.readAsset).not.toHaveBeenCalled();
  });

  it("says on the Similar notice, and still rejects, when the host cannot offer it", async () => {
    const unavailable = vi.spyOn(embedNotice, "unavailable").mockImplementation(() => {});
    const refusal = new Error("Similar is not available here: this host does not keep its embedding files.");
    vi.mocked(hostEmbedRunner).mockImplementationOnce(() => {
      throw refusal;
    });
    undo = setHost({ ...browserHost, kind: "obsidian" as const, readAsset: vi.fn() });
    await expect(loadEmbedRunner()).rejects.toBe(refusal);
    expect(unavailable).toHaveBeenCalledWith(refusal);
    unavailable.mockRestore();
  });
});
