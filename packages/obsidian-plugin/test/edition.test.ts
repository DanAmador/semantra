// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it, vi } from "vitest";

import { registerEdition, type EditionHooks } from "../src/host/edition";

const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";

const fakePlugin = () => ({
  addCommand: vi.fn(),
  registerObsidianProtocolHandler: vi.fn(),
});

const fakeHooks = (said: string[]): EditionHooks => ({
  reveal: vi.fn(async () => {
    said.push("reveal");
  }),
  emitAuthReturn: vi.fn((code: string) => said.push(`auth:${code}`)),
  emitOpenInSemantra: vi.fn(() => said.push("open-in-semantra")),
  showNote: vi.fn((path: string) => said.push(`show:${path}`)),
  isNote: (path) => path === "a.md",
  fire: (work) => void work,
});

// F6: the two editions can be installed side by side because only the public one claims the
// command and the obsidian://semantra address.
describe("what each edition registers (ticket 012)", () => {
  it("the local edition registers neither Open in Semantra nor the address", () => {
    const plugin = fakePlugin();
    registerEdition(plugin, "local", fakeHooks([]));
    registerEdition(plugin, undefined, fakeHooks([]));
    expect(plugin.addCommand).not.toHaveBeenCalled();
    expect(plugin.registerObsidianProtocolHandler).not.toHaveBeenCalled();
  });

  it("the public edition registers Open in Semantra and the semantra address", async () => {
    const plugin = fakePlugin();
    const said: string[] = [];
    registerEdition(plugin, "public", fakeHooks(said));
    expect(plugin.addCommand).toHaveBeenCalledOnce();
    const [command] = plugin.addCommand.mock.calls[0] as [{ id: string; name: string; callback: () => void }];
    expect(command).toMatchObject({ id: "open-in-semantra", name: "Open in Semantra" });
    expect(plugin.registerObsidianProtocolHandler).toHaveBeenCalledWith("semantra", expect.any(Function));
    command.callback();
    await vi.waitFor(() => expect(said).toEqual(["reveal", "open-in-semantra"]));
  });

  it("opens the pane before it hands a sign-in code to the app, so the app is there to take it", async () => {
    const plugin = fakePlugin();
    const said: string[] = [];
    registerEdition(plugin, "public", fakeHooks(said));
    const [, handler] = plugin.registerObsidianProtocolHandler.mock.calls[0] as [string, (params: Record<string, string>) => void];
    handler({ action: "semantra", do: "auth", code: CODE });
    await vi.waitFor(() => expect(said).toEqual(["reveal", `auth:${CODE}`]));
    handler({ action: "semantra", do: "show", file: "a" });
    expect(said.at(-1)).toBe("show:a.md");
  });

  it("still hands the code over when the pane could not be opened (the host keeps it)", async () => {
    const plugin = fakePlugin();
    const said: string[] = [];
    const hooks = fakeHooks(said);
    hooks.reveal = vi.fn(async () => {
      throw new Error("no leaf");
    });
    const fired: Promise<unknown>[] = [];
    hooks.fire = (work) => {
      fired.push(work.catch(() => undefined));
    };
    registerEdition(plugin, "public", hooks);
    const [, handler] = plugin.registerObsidianProtocolHandler.mock.calls[0] as [string, (params: Record<string, string>) => void];
    handler({ action: "semantra", do: "auth", code: CODE });
    await Promise.all(fired);
    expect(said).toEqual([`auth:${CODE}`]);
  });
});
