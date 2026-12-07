// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { PortalContainerProvider, usePortalContainer } from "./portal-container";

import { setAppScope } from "@/shared/host/appScope";

const wrapper = (container: HTMLElement | null) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <PortalContainerProvider container={container}>{children}</PortalContainerProvider>
  );
  return Wrapper;
};

describe("usePortalContainer", () => {
  let undo: () => void = () => undefined;
  afterEach(() => {
    undo();
    document.body.innerHTML = "";
  });

  it("is null in a browser tab outside a Panel", () => {
    expect(renderHook(() => usePortalContainer()).result.current).toBeNull();
  });

  it("is the Panel's container in a browser tab", () => {
    const panel = document.createElement("div");
    expect(renderHook(() => usePortalContainer(), { wrapper: wrapper(panel) }).result.current).toBe(panel);
  });

  it("is the app scope's container outside a Panel, when embedded", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const portals = document.body.appendChild(document.createElement("div"));
    undo = setAppScope({ root, portals });
    expect(renderHook(() => usePortalContainer()).result.current).toBe(portals);
  });

  it("is the app scope's container inside a Panel of the host's document, when embedded", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const portals = document.body.appendChild(document.createElement("div"));
    undo = setAppScope({ root, portals });
    expect(renderHook(() => usePortalContainer(), { wrapper: wrapper(document.body) }).result.current).toBe(portals);
  });

  it("is a popped-out Panel's own body, when embedded", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const portals = document.body.appendChild(document.createElement("div"));
    undo = setAppScope({ root, portals });
    const popout = document.implementation.createHTMLDocument("popout").body;
    expect(renderHook(() => usePortalContainer(), { wrapper: wrapper(popout) }).result.current).toBe(popout);
  });
});
