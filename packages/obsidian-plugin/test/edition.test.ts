// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it, vi } from "vitest";

import { registerEdition, type EditionHooks } from "../src/host/edition";

const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";

const fakePlugin = () => ({ registerObsidianProtocolHandler: vi.fn() });

const fakeHooks = (said: string[]): EditionHooks => ({
  showNote: vi.fn((path: string) => said.push(`show:${path}`)),
  isNote: (path) => path === "a.md",
});

// F6: the two editions can be installed side by side because only the public one claims the
// obsidian://semantra address. Ticket 292: the public edition is local only.
describe("what each edition registers (tickets 012, 292)", () => {
  it("the local edition does not register the address", () => {
    const plugin = fakePlugin();
    registerEdition(plugin, "local", fakeHooks([]));
    registerEdition(plugin, undefined, fakeHooks([]));
    expect(plugin.registerObsidianProtocolHandler).not.toHaveBeenCalled();
  });

  it("the public edition registers the address to show a note, and takes no sign-in on it", () => {
    const plugin = fakePlugin();
    const said: string[] = [];
    registerEdition(plugin, "public", fakeHooks(said));
    expect(plugin.registerObsidianProtocolHandler).toHaveBeenCalledWith("semantra", expect.any(Function));
    const [, handler] = plugin.registerObsidianProtocolHandler.mock.calls[0] as [string, (params: Record<string, string>) => void];
    handler({ action: "semantra", do: "auth", code: CODE });
    expect(said).toEqual([]);
    handler({ action: "semantra", do: "show", file: "a" });
    expect(said).toEqual(["show:a.md"]);
  });
});
