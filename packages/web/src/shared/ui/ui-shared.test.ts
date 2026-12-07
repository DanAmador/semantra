import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  PanelHeader,
  ResultRow,
  TagToggleChip,
  WorkspaceState,
} from "@/shared/ui";

describe("shared UI surfaces", () => {
  it("renders panel headers with a minimize action", () => {
    const markup = renderToStaticMarkup(
      createElement(PanelHeader, {
        kicker: "Debug",
        title: "Inspector",
        description: "Shared panel chrome",
        onClose: () => {},
      })
    );

    expect(markup).toContain("Inspector");
    expect(markup).toContain("Minimize panel");
  });

  it("renders workspace error states as alerts", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkspaceState, {
        kind: "error",
        title: "Load failed",
        message: "No workspace available",
      })
    );

    expect(markup).toContain("role=\"alert\"");
    expect(markup).toContain("Load failed");
    expect(markup).toContain("No workspace available");
  });

  it("renders reusable rows and chips with interactive state", () => {
    const rowMarkup = renderToStaticMarkup(
      createElement(ResultRow, {
        title: "Entity result",
        subtitle: "Additional context",
        active: true,
      })
    );
    const chipMarkup = renderToStaticMarkup(
      createElement(TagToggleChip, {
        label: "Person",
        count: 12,
        active: false,
        onPressedChange: () => {},
      })
    );

    expect(rowMarkup).toContain("Entity result");
    expect(rowMarkup).toContain("Additional context");
    expect(chipMarkup).toContain("aria-pressed=\"false\"");
    expect(chipMarkup).toContain("Person");
    expect(chipMarkup).toContain("12 items");
  });

  it("renders chip accent colors without changing pressed state", () => {
    const chipMarkup = renderToStaticMarkup(
      createElement(TagToggleChip, {
        label: "Company",
        count: 3,
        active: true,
        accentColor: "#14b8a6",
        onPressedChange: () => {},
      })
    );

    expect(chipMarkup).toContain("aria-pressed=\"true\"");
    expect(chipMarkup).toContain("data-accent-swatch=\"true\"");
    expect(chipMarkup).toContain("#14b8a6");
    expect(chipMarkup).toContain("Company");
  });
});
