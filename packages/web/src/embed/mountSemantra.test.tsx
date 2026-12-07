// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: true, mockApiEnabled: false }));
vi.mock("@/app/sceneBoot", () => ({ bootScene: vi.fn(async () => undefined) }));
vi.mock("@/app/AppRoot", () => ({ AppRoot: () => <div data-testid="app-root" /> }));
vi.mock("@/shared/api/mock/staticFetch", () => ({}));

import { mountSemantra } from "./mountSemantra";

import { bootScene } from "@/app/sceneBoot";
import { HOST_GLUE } from "@/features/host-vault/hostGlue";
import { portalContainer } from "@/shared/host/appScope";
import { browserHost } from "@/shared/host/browserHost";
import { getHost } from "@/shared/host/currentHost";
import { createHostValue, type HostTheme } from "@/shared/host/hostPort";

describe("mountSemantra (plugin spec §3)", () => {
  // Importing mountSemantra registers the app's own glue; these tests start only what they push.
  beforeEach(() => {
    HOST_GLUE.length = 0;
  });
  afterEach(() => {
    document.body.innerHTML = "";
    HOST_GLUE.length = 0;
  });

  it("mounts into the element, scopes it, sets the host, starts the glue, and undoes all of it", async () => {
    const element = document.body.appendChild(document.createElement("div"));
    const host = { ...browserHost, kind: "obsidian" as const, preferredLayout: "thin" as const };
    const stopGlue = vi.fn();
    HOST_GLUE.push(() => stopGlue);
    const mount = mountSemantra(element, host);
    expect(element.classList.contains("semantra-root")).toBe(true);
    expect(element.tabIndex).toBe(-1);
    expect(getHost()).toBe(host);
    expect(portalContainer()?.className).toBe("semantra-root semantra-portals");
    await vi.waitFor(() => expect(element.querySelector("[data-testid=app-root]")).not.toBeNull());
    expect(bootScene).toHaveBeenCalledWith({ restoreWorkspace: false });
    mount.unmount();
    expect(stopGlue).toHaveBeenCalledOnce();
    expect(getHost()).toBe(browserHost);
    expect(portalContainer()).toBeUndefined();
    expect(document.querySelector(".semantra-portals")).toBeNull();
    expect(element.classList.contains("semantra-root")).toBe(false);
  });

  // F8: the splash and the boot paint in the host's theme, not the app's light default.
  it("puts the host's theme on the root and the portals before the first paint, and takes it off on unmount", () => {
    vi.mocked(bootScene).mockImplementationOnce(() => new Promise<void>(() => undefined));
    const element = document.body.appendChild(document.createElement("div"));
    const theme = createHostValue<HostTheme>({ mode: "dark", colors: { background: "rgb(30, 30, 30)" } });
    const mount = mountSemantra(element, { ...browserHost, kind: "obsidian", theme });
    const portals = document.querySelector<HTMLElement>(".semantra-portals")!;
    for (const root of [element, portals]) {
      expect(root.dataset.theme).toBe("dark");
      expect(root.style.getPropertyValue("--background")).toBe("0 0% 11.8%");
    }
    mount.unmount();
    expect(element.style.getPropertyValue("--background")).toBe("");
  });

  // Later glue depends on earlier glue (the vault sync before what follows the open note).
  it("stops the glue in reverse order of starting", async () => {
    const element = document.body.appendChild(document.createElement("div"));
    const stopped: string[] = [];
    HOST_GLUE.push(
      () => () => stopped.push("first"),
      () => () => stopped.push("second"),
    );
    const mount = mountSemantra(element, { ...browserHost, kind: "obsidian" });
    await vi.waitFor(() => expect(element.querySelector("[data-testid=app-root]")).not.toBeNull());
    mount.unmount();
    expect(stopped).toEqual(["second", "first"]);
  });

  // F1: two mounts that overlap, unmounted in both orders; the one left keeps its host and scope.
  it.each([
    ["the first", 0],
    ["the second", 1],
  ] as const)("leaves the other mount's host and portals in place when %s unmounts first", async (_, firstOut) => {
    const hosts = [
      { ...browserHost, kind: "obsidian" as const },
      { ...browserHost, kind: "obsidian" as const },
    ];
    const elements = hosts.map(() => document.body.appendChild(document.createElement("div")));
    const mounts = hosts.map((host, i) => mountSemantra(elements[i], host));
    const portals = [...document.querySelectorAll<HTMLElement>(".semantra-portals")];
    expect(portals).toHaveLength(2);
    await vi.waitFor(() => expect(document.querySelectorAll("[data-testid=app-root]")).toHaveLength(2));
    const stays = 1 - firstOut;
    mounts[firstOut].unmount();
    expect(getHost()).toBe(hosts[stays]);
    expect(portalContainer()).toBe(portals[stays]);
    mounts[stays].unmount();
    expect(getHost()).toBe(browserHost);
    expect(portalContainer()).toBeUndefined();
  });

  it("renders nothing and starts no glue when unmounted before the boot finishes", async () => {
    let finishBoot!: () => void;
    vi.mocked(bootScene).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishBoot = resolve;
        }),
    );
    const element = document.body.appendChild(document.createElement("div"));
    const startGlue = vi.fn(() => () => undefined);
    HOST_GLUE.push(startGlue);
    // Rendering into the unmounted root would throw, and the start would log that it failed.
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const mount = mountSemantra(element, { ...browserHost, kind: "obsidian" });
    await vi.waitFor(() => expect(bootScene).toHaveBeenLastCalledWith({ restoreWorkspace: false }));
    mount.unmount();
    finishBoot();
    // Let the boot's continuation run, and React with it.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(element.querySelector("[data-testid=app-root]")).toBeNull();
    expect(element.childElementCount).toBe(0);
    expect(startGlue).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
    expect(getHost()).toBe(browserHost);
  });
});
