// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { SEGMENTED_PILL_ITEM, SegmentedPill } from "@/shared/ui/primitives/segmented-pill";

afterEach(cleanup);

// CU32: lock the shared pill class strings so the extracted primitive stays
// byte-identical to the three hand-rolled toggle sites it replaced.
describe("SegmentedPill primitive", () => {
  it("keeps the exact wrapper + item class strings the toggles used", () => {
    const { container } = render(<SegmentedPill />);
    // Desktop strings, then a phone's additions (tickets semantra/scene-ux/100, ui-audit/359): items 44px apart
    // on a 13px root (15px gaps, spelled in px) with a 44px hit area each.
    expect((container.firstElementChild as HTMLElement).className).toBe(
      "flex items-center gap-1 rounded-full border border-white/15 bg-slate-900/80 backdrop-blur-sm shadow-lg p-1 max-[480px]:gap-[15px]"
    );
    expect(SEGMENTED_PILL_ITEM).toContain("h-9 w-9 rounded-full border-0 transition-colors");
    expect(SEGMENTED_PILL_ITEM).toContain("max-sm:before:h-[44px]");
    expect(SEGMENTED_PILL_ITEM).toContain("max-sm:before:w-[44px]");
  });

  it("renders a div carrying the wrapper class and forwards extra classes", () => {
    const { container } = render(<SegmentedPill className="extra-class" />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.tagName).toBe("DIV");
    expect(root.className).toContain("rounded-full");
    expect(root.className).toContain("extra-class");
  });
});
