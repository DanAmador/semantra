import { describe, expect, it } from "vitest";

import { PHONE_HIT_AREA } from "./phoneHitArea";

import { PHONE_TAP_44, TOOLBAR_BAR_CLASS, TOOLBAR_BUTTON_CLASS, TOOLBAR_ICON_BUTTON_CLASS } from "@/features/shell/toolbar/toolbarStyles";

// Ticket semantra/scene-ux/100 + semantra/ui-audit/236. The phone's root font is 13px, so `h-10` measures 32.5px there: the floor is spelled in px.
describe("the phone's hit area", () => {
  it("is a centred 40px square on a phone only, spelled in px", () => {
    for (const piece of ["max-sm:before:h-[40px]", "max-sm:before:w-[40px]", "max-sm:relative", "max-sm:before:absolute"]) {
      expect(PHONE_HIT_AREA).toContain(piece);
    }
    expect(PHONE_HIT_AREA).not.toMatch(/(?:^|\s)(?:h|w|before:h|before:w)-/);
    expect(PHONE_HIT_AREA).not.toContain("h-10");
  });

  it("is a 44px tap area on every top-bar button, drawn at its desktop size", () => {
    for (const classes of [TOOLBAR_BUTTON_CLASS, TOOLBAR_ICON_BUTTON_CLASS]) {
      expect(classes).toContain(PHONE_TAP_44);
    }
    expect(TOOLBAR_BUTTON_CLASS).toContain("h-8 [@media(pointer:coarse)]:h-9");
    expect(TOOLBAR_ICON_BUTTON_CLASS).toContain("w-8 [@media(pointer:coarse)]:w-9");
  });

  it("is spaced on a phone so two neighbours' 44px areas stand clear (15px over a 29.25px button)", () => {
    expect(TOOLBAR_BAR_CLASS).toContain("max-[480px]:gap-[15px]");
    expect(TOOLBAR_BAR_CLASS).toContain("gap-1 ");
  });
});
