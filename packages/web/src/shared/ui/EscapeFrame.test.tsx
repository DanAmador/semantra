// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EscapeFrame, ScrollRegion } from "./EscapeFrame";

afterEach(cleanup);

describe("EscapeFrame", () => {
  it("hears Escape pressed on a control inside it and can take focus", () => {
    const onKeyDown = vi.fn();
    render(
      <EscapeFrame aria-label="Pane" onKeyDown={onKeyDown}>
        <button type="button">Inside</button>
      </EscapeFrame>,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Inside" }), { key: "Escape" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onKeyDown.mock.calls[0]![0].key).toBe("Escape");
    expect(screen.getByLabelText("Pane").tabIndex).toBe(-1);
  });
});

describe("ScrollRegion", () => {
  it("is a named region reachable from the keyboard", () => {
    render(<ScrollRegion aria-label="File text">text</ScrollRegion>);
    const region = screen.getByRole("region", { name: "File text" });
    expect(region.tabIndex).toBe(0);
  });

  it("keeps a role the caller gives it", () => {
    render(<ScrollRegion role="group" aria-label="Pane body">text</ScrollRegion>);
    expect(screen.getByRole("group", { name: "Pane body" }).tabIndex).toBe(0);
  });
});

/** The panes this frame replaced switch off no accessibility check any more. */
describe("the panes built on the frame", () => {
  const src = join(__dirname, "..", "..");
  it.each([
    "features/datasets/drawer/PaneFrame.tsx",
    "features/workspace-pages/dataset/FilesPart.tsx",
  ])("%s has no jsx-a11y disable", (file) => {
    expect(readFileSync(join(src, file), "utf8")).not.toMatch(/eslint-disable[^\n]*jsx-a11y/);
  });

  it("every jsx-a11y disable left in src says why", () => {
    const missing: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
          readFileSync(path, "utf8")
            .split("\n")
            .forEach((line, i) => {
              if (/eslint-disable[^\n]*jsx-a11y/.test(line) && !line.includes(" -- "))
                missing.push(`${path.slice(src.length + 1)}:${i + 1}`);
            });
        }
      }
    };
    walk(src);
    // Outside this ticket's files: RecordsGrid, SaveMapping and SentenceChips still need a reason
    // (semantra/ui-audit/247). Shrink this list as they get one; never grow it.
    expect(missing.sort()).toEqual([
      "features/datasets/mapping/SaveMapping.tsx:85",
      "features/datasets/mapping/SentenceChips.tsx:102",
      "features/datasets/records/RecordsGrid.tsx:148",
    ]);
  });
});
