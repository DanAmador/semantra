// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { useToolbarFit } from "./toolbarFit";

import { SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";

const at = (rem: number) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <SceneFitProvider value={fitForWidth(rem)}>{children}</SceneFitProvider>
  );
  return Wrapper;
};
const fitAt = (rem: number) => renderHook(() => useToolbarFit(), { wrapper: at(rem) }).result.current;

describe("useToolbarFit", () => {
  // Ticket quiet-scene/132 cut the bar to six controls and brought the words down from 92.5 rem to 80.
  it("shows the words of Group, Order by and View from 80 rem, and icons below", () => {
    expect(fitAt(80).labelClass).toBe("inline");
    expect(fitAt(79.9).labelClass).toBe("hidden");
  });

  it("shows Share's word from shareWord: icon-only at 48.4 rem, the word at 48.5 (F10)", () => {
    expect(fitAt(48.4).shareWordClass).toBe("hidden");
    expect(fitAt(48.5).shareWordClass).toBe("inline");
  });

  it("keeps the View button from shrinking at every width, and a square icon until its word shows", () => {
    for (const rem of [17.25, 79.9, 100]) expect(fitAt(rem).viewButtonClass).toContain("shrink-0");
    expect(fitAt(79.9).viewButtonClass).toContain("w-8");
    expect(fitAt(80).viewButtonClass).not.toContain("w-8");
  });
});
