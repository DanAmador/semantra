// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { Triple } from "@/entities/query/lib/tripleView";
import { TriplesTable } from "@/features/connectors/ui/TriplesTable";

// jsdom has no ResizeObserver and reports 0 layout height, which would collapse
// the virtualizer's window to nothing — stub both so it resolves a real window.
const VIEWPORT_HEIGHT = 600;
const ROW_HEIGHT = 64; // must match TriplesTable's fixed row height

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // The virtualizer reads offsetHeight for two different things: the scroll
  // container's viewport (needs VIEWPORT_HEIGHT to resolve a real visible
  // range) and, since TriplesTable now wires `ref={rowVirtualizer.measureElement}`
  // onto each row, that same getter also fires per-row on mount. Keying off the
  // `triples-vrow` test id keeps rows reporting ROW_HEIGHT (matching the
  // estimate) so existing size assertions stay meaningful instead of every row
  // collapsing to the viewport height.
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return this.getAttribute?.("data-testid") === "triples-vrow"
        ? ROW_HEIGHT
        : VIEWPORT_HEIGHT;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get() {
      return 800;
    },
  });
});

afterEach(() => cleanup());

const propertyTriple: Triple = {
  id: "src:Q42|occupation",
  kind: "property",
  subject: { id: "src:Q42", label: "Douglas Adams", type: "Human" },
  predicate: "Occupation",
  object: null,
  value: "writer",
  valueType: "string",
};

/** A relation triple for bulk fixtures — distinct, greppable labels per row. */
const relationTriple = (i: number): Triple => ({
  id: `rel-${i}`,
  kind: "relation",
  subject: { id: `s${i}`, label: `Subject ${i}`, type: "Human" },
  predicate: "knows",
  object: { id: `o${i}`, label: `Object ${i}`, type: "Human" },
  value: null,
});

/** Two triples sharing one subject and one triple on a second subject — the repeating-subject
 * shape `groupBySubject` targets (e.g. the live demo's `volcano, volcano, mountain, mountain`). */
const fujiElevation: Triple = {
  id: "fuji|elevation",
  kind: "property",
  subject: { id: "qFuji", label: "Mount Fuji", type: "Mountain" },
  predicate: "Elevation",
  object: null,
  value: "3776",
};
const fujiLocatedIn: Triple = {
  id: "fuji|located-in",
  kind: "relation",
  subject: { id: "qFuji", label: "Mount Fuji", type: "Mountain" },
  predicate: "Located In",
  object: { id: "qJapan", label: "Japan", type: "Country" },
  value: null,
};
const kilimanjaroElevation: Triple = {
  id: "kili|elevation",
  kind: "property",
  subject: { id: "qKili", label: "Kilimanjaro", type: "Mountain" },
  predicate: "Elevation",
  object: null,
  value: "5895",
};
const groupedFixture = [fujiElevation, fujiLocatedIn, kilimanjaroElevation];

describe("TriplesTable", () => {
  it("renders the value and its datatype badge", () => {
    render(createElement(TriplesTable, { triples: [propertyTriple] }));
    expect(screen.getByText("writer")).toBeTruthy();
    expect(screen.getByText("string")).toBeTruthy();
  });

  it("hideSubject drops the Subject column and labels the literal as Value", () => {
    render(
      createElement(TriplesTable, { triples: [propertyTriple], hideSubject: true }),
    );
    expect(screen.getByText("Value")).toBeTruthy();
    expect(screen.queryByText("Subject")).toBeNull();
    // The repeated subject label is not rendered in hideSubject mode.
    expect(screen.queryByText("Douglas Adams")).toBeNull();
  });

  it("keeps the Subject column by default", () => {
    render(createElement(TriplesTable, { triples: [propertyTriple] }));
    expect(screen.getByText("Subject")).toBeTruthy();
    expect(screen.getByText("Douglas Adams")).toBeTruthy();
  });

  it("virtualizes: mounts only the visible window of a large set, not every row", async () => {
    const triples = Array.from({ length: 1000 }, (_, i) => relationTriple(i));
    render(createElement(TriplesTable, { triples }));

    // (a) The total-count label reports the full set, independent of how many
    //     rows are actually mounted.
    expect(screen.getByText("1000")).toBeTruthy();

    // (b) Only a viewport-sized window of rows is in the DOM — a few dozen at
    //     most, nowhere near the full 1000.
    await waitFor(() => {
      const mounted = screen.getAllByTestId("triples-vrow");
      expect(mounted.length).toBeGreaterThanOrEqual(8);
      expect(mounted.length).toBeLessThan(40);
    });

    // (c) The mounted rows carry real content — the first visible row renders.
    const rows = screen.getAllByTestId("triples-vrow");
    expect(within(rows[0]).getByText("Subject 0")).toBeTruthy();
    // A row deep in the set was never mounted.
    expect(screen.queryByText("Subject 900")).toBeNull();
  });

  it("sizes the scroll spacer to the full set (total size), not the mounted count", () => {
    const triples = Array.from({ length: 250 }, (_, i) => relationTriple(i));
    render(createElement(TriplesTable, { triples }));

    // The virtual rows share one absolutely-positioned spacer whose height is
    // the full set's total size — this is what gives the scrollbar its range.
    const spacer = screen.getAllByTestId("triples-vrow")[0].parentElement;
    expect(spacer?.style.height).toBe(`${250 * ROW_HEIGHT}px`);
  });

  it("shows the empty state when there are no triples", () => {
    render(
      createElement(TriplesTable, { triples: [], emptyMessage: "Nothing here." }),
    );
    expect(screen.getByText("Nothing here.")).toBeTruthy();
    expect(screen.queryAllByTestId("triples-vrow")).toHaveLength(0);
  });

  it("wires measureElement onto each row instead of pinning an inline height (wiring only — see the next test for differential measurement)", () => {
    const triples = Array.from({ length: 5 }, (_, i) => relationTriple(i));
    render(createElement(TriplesTable, { triples }));

    const rows = screen.getAllByTestId("triples-vrow");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      // No inline `height` — the wrapper is measured (via measureElement), not fixed.
      // NOTE: this file's `offsetHeight` stub reports a flat ROW_HEIGHT for every row (see
      // `beforeAll` above), so this test only proves the ref is wired up — it cannot and does
      // not prove rows of different content actually resolve to different slot sizes. The next
      // test covers that with a per-row stub.
      expect(row.style.height).toBe("");
      // `transform` (positioning) and `data-index` (measureElement's index lookup) stay.
      expect(row.style.transform).toMatch(/translateY/);
      expect(row.getAttribute("data-index")).not.toBeNull();
    }
  });

  it("measures each row's real height independently, so rows of different content sizes get different slots (44-81px range)", async () => {
    const triples = Array.from({ length: 5 }, (_, i) => relationTriple(i));
    // Distinct per-row heights spanning the real 44-81px range TriplesTable rows fall in
    // (one-line ~44px to wrapped multi-line content), keyed off `data-index` — unlike the flat
    // ROW_HEIGHT stub in `beforeAll` (which only proves wiring, see the previous test), this
    // exercises `measureElement` actually propagating *different* per-row sizes into layout.
    const heights = [44, 81, 52, 70, 60];
    const offsetHeightSpy = vi
      .spyOn(HTMLElement.prototype, "offsetHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute?.("data-testid") === "triples-vrow") {
          const index = Number(this.getAttribute("data-index"));
          return heights[index] ?? ROW_HEIGHT;
        }
        return VIEWPORT_HEIGHT;
      });

    try {
      render(createElement(TriplesTable, { triples }));

      const offsetOf = (row: Element) => {
        const match = /translateY\(([\d.]+)px\)/.exec((row as HTMLElement).style.transform);
        return match ? Number(match[1]) : NaN;
      };
      const rowAt = (index: number) =>
        screen.getAllByTestId("triples-vrow").find((r) => r.getAttribute("data-index") === String(index));

      // Each row's translateY is the running sum of the *preceding* rows' own stubbed
      // heights, not a uniform ROW_HEIGHT step — proof the differential measurement (not
      // just the flat estimate) reached the actual layout positions.
      await waitFor(() => expect(offsetOf(rowAt(1)!)).toBe(heights[0]));
      await waitFor(() => expect(offsetOf(rowAt(2)!)).toBe(heights[0] + heights[1]));
      await waitFor(() => expect(offsetOf(rowAt(3)!)).toBe(heights[0] + heights[1] + heights[2]));
      await waitFor(() =>
        expect(offsetOf(rowAt(4)!)).toBe(heights[0] + heights[1] + heights[2] + heights[3]),
      );
    } finally {
      offsetHeightSpy.mockRestore();
    }
  });

  it("gives relation predicate chips a filled look and literal ones an outlined look", () => {
    render(
      createElement(TriplesTable, { triples: [propertyTriple, relationTriple(1)] }),
    );

    // propertyTriple's predicate is a literal ("Occupation") — outlined, no fill.
    const literalChip = screen.getByText("Occupation");
    expect(literalChip.className).toContain("bg-transparent");

    // relationTriple's predicate ("knows") points at a navigable node — filled.
    const relationChip = screen.getByText("knows");
    expect(relationChip.className).toContain("bg-slate-900/60");
  });

  describe("groupBySubject", () => {
    it("groups triples by subject: the subject renders once with its triple count, and its triples nest beneath it without repeating it", () => {
      render(createElement(TriplesTable, { triples: groupedFixture, groupBySubject: true }));

      // "Mount Fuji" owns two triples but appears once (as the group header), not per row.
      expect(screen.getAllByText("Mount Fuji")).toHaveLength(1);

      const collapseBtn = screen.getByRole("button", { name: "Collapse Mount Fuji" });
      expect(collapseBtn.getAttribute("aria-expanded")).toBe("true");
      const headerRow = collapseBtn.closest('[data-testid="triples-vrow"]');
      expect(headerRow).not.toBeNull();
      expect(within(headerRow as HTMLElement).getByText("2")).toBeTruthy();
      // The flat list distinguishes header rows from triple rows via `data-row-kind`.
      expect((headerRow as HTMLElement).getAttribute("data-row-kind")).toBe("header");

      // Both of Mount Fuji's triples are visible (default: expanded).
      expect(screen.getByText("Located In")).toBeTruthy();
      const tripleRow = screen.getByText("Located In").closest('[data-testid="triples-vrow"]');
      expect((tripleRow as HTMLElement).getAttribute("data-row-kind")).toBe("triple");
      // The second subject gets its own header.
      expect(screen.getByRole("button", { name: "Collapse Kilimanjaro" })).toBeTruthy();
    });

    it("collapsing a subject hides its triples but keeps the header, and does not affect other groups", () => {
      render(createElement(TriplesTable, { triples: groupedFixture, groupBySubject: true }));

      fireEvent.click(screen.getByRole("button", { name: "Collapse Mount Fuji" }));

      // The header survives, now offering to re-expand; its triples are gone.
      const expandBtn = screen.getByRole("button", { name: "Expand Mount Fuji" });
      expect(expandBtn.getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByText("Located In")).toBeNull();
      expect(screen.queryByText("3776")).toBeNull();

      // Kilimanjaro's group is untouched — toggling one group doesn't affect others.
      expect(screen.getByText("5895")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Collapse Kilimanjaro" })).toBeTruthy();
    });

    it("search reveals matches inside a collapsed group, and clearing the search restores the collapse", () => {
      render(createElement(TriplesTable, { triples: groupedFixture, groupBySubject: true }));

      fireEvent.click(screen.getByRole("button", { name: "Collapse Mount Fuji" }));
      expect(screen.queryByText("Located In")).toBeNull();

      const searchInput = screen.getByPlaceholderText("Search subjects, predicates, objects…");
      fireEvent.change(searchInput, { target: { value: "Located In" } });

      // The match surfaces despite the group being collapsed.
      expect(screen.getByText("Located In")).toBeTruthy();
      // Kilimanjaro has no surviving triples under this search — its group disappears entirely.
      expect(screen.queryByText("Kilimanjaro")).toBeNull();

      fireEvent.change(searchInput, { target: { value: "" } });

      // Clearing the search restores the user's own collapse state.
      expect(screen.queryByText("Located In")).toBeNull();
      expect(screen.getByRole("button", { name: "Expand Mount Fuji" })).toBeTruthy();
    });

    it("disables the disclosure while searching so a click cannot silently mutate the stored collapse state", () => {
      render(createElement(TriplesTable, { triples: groupedFixture, groupBySubject: true }));

      // Collapse Mount Fuji first, establishing a stored collapse choice.
      fireEvent.click(screen.getByRole("button", { name: "Collapse Mount Fuji" }));
      expect(screen.getByRole("button", { name: "Expand Mount Fuji" })).toBeTruthy();

      const searchInput = screen.getByPlaceholderText("Search subjects, predicates, objects…");
      fireEvent.change(searchInput, { target: { value: "Located In" } });

      // Search force-expands the group, so the header now reads "Collapse" again, but the
      // control must be inert: it has no visible effect and must not touch the stored set.
      const forcedOpenBtn = screen.getByRole("button", { name: "Collapse Mount Fuji" });
      expect((forcedOpenBtn as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(forcedOpenBtn);

      // Clearing the search must restore the pre-search collapse state, unchanged by that click
      // (a click that "did nothing" while searching must not have armed a state flip that only
      // appears afterward).
      fireEvent.change(searchInput, { target: { value: "" } });
      expect(screen.getByRole("button", { name: "Expand Mount Fuji" })).toBeTruthy();
      expect(screen.queryByText("Located In")).toBeNull();
    });

    it("keeps virtualizer geometry correct across a collapse-driven index shift (getItemKey regression)", () => {
      // 20 single-triple groups (40 flat items: header, triple, header, triple, ...) — enough
      // that only part of the list mounts at once, so scrolling through leaves a batch of rows
      // offscreen with their own cached measured heights, the setup the index-shift bug needs.
      const triples: Triple[] = Array.from({ length: 20 }, (_, i) => ({
        id: `t-${i}`,
        kind: "property",
        subject: { id: `subj-${i}`, label: `Group ${i}`, type: "Thing" },
        predicate: "P",
        object: null,
        value: `v${i}`,
      }));

      // Header rows measure 40px; triple rows measure a *distinct* height per row (100, 101,
      // 102, ...) rather than a flat value, so a stale index-keyed cache entry lands on the
      // wrong row's distinguishable height instead of coincidentally matching by symmetry.
      const offsetHeightSpy = vi
        .spyOn(HTMLElement.prototype, "offsetHeight", "get")
        .mockImplementation(function (this: HTMLElement) {
          if (this.getAttribute?.("data-testid") === "triples-vrow") {
            if (this.getAttribute("data-row-kind") === "header") return 40;
            const idx = Number(this.getAttribute("data-index"));
            return 100 + Math.floor((idx - 1) / 2);
          }
          return VIEWPORT_HEIGHT;
        });

      try {
        render(createElement(TriplesTable, { triples, groupBySubject: true }));
        const scrollEl = screen.getAllByTestId("triples-vrow")[0].closest(".overflow-y-auto") as HTMLElement;
        const spacerHeight = () =>
          Number((scrollEl.firstElementChild as HTMLElement).style.height.replace("px", ""));

        // Scroll through the whole list (bottom, middle, back to top) so every row mounts at
        // least once and caches its own real measured height before anything is collapsed.
        scrollEl.scrollTop = 3000;
        fireEvent.scroll(scrollEl);
        scrollEl.scrollTop = 1500;
        fireEvent.scroll(scrollEl);
        scrollEl.scrollTop = 0;
        fireEvent.scroll(scrollEl);

        const totalBefore = spacerHeight();

        // Collapsing Group 0 removes exactly one item — its single triple row (real height
        // 100px) — and shifts every later item's index down by one.
        fireEvent.click(screen.getByRole("button", { name: "Collapse Group 0" }));

        const totalAfter = spacerHeight();

        // With a stable identity key, removing that one 100px row is the *only* change: the
        // spacer must shrink by exactly 100px, matching the real removed content regardless of
        // how the remaining rows' indices moved. Without `getItemKey` (the default index-keyed
        // cache), the now-shifted offscreen rows keep the *previous* occupant's cached height
        // at their index, so this delta comes out wrong (64px — the shifted-in-most-tail row
        // falling back to `estimateSize` — rather than the true 100px removed).
        expect(totalBefore - totalAfter).toBe(100);
      } finally {
        offsetHeightSpy.mockRestore();
      }
    });

    it("selectable + groupBySubject: select-all and confirmed delete reach triples hidden behind a collapsed group", () => {
      const onDeleteSelected = vi.fn();
      render(
        createElement(TriplesTable, {
          triples: groupedFixture,
          groupBySubject: true,
          selectable: true,
          onDeleteSelected,
        }),
      );

      // Collapse Mount Fuji so its two triples are not in the DOM.
      fireEvent.click(screen.getByRole("button", { name: "Collapse Mount Fuji" }));
      expect(screen.queryByText("Located In")).toBeNull();
      expect(screen.queryByText("3776")).toBeNull();

      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
      // Two-step delete confirm gate: first click arms it, second click confirms.
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      fireEvent.click(screen.getByRole("button", { name: /Confirm delete/ }));

      expect(onDeleteSelected).toHaveBeenCalledTimes(1);
      const deletedIds = onDeleteSelected.mock.calls[0]?.[0] as string[];
      expect(new Set(deletedIds)).toEqual(new Set(groupedFixture.map((t) => t.id)));
    });

    it("is ignored when hideSubject is true (Node Details has a single subject by definition)", () => {
      render(
        createElement(TriplesTable, {
          triples: [fujiElevation, fujiLocatedIn],
          hideSubject: true,
          groupBySubject: true,
        }),
      );

      expect(screen.queryByRole("button", { name: /Collapse|Expand/ })).toBeNull();
      expect(screen.queryByText("Mount Fuji")).toBeNull();
      expect(screen.getAllByTestId("triples-vrow")).toHaveLength(2);
    });

    it("defaults to false: same-subject triples repeat the subject on every row, exactly as before grouping existed", () => {
      render(createElement(TriplesTable, { triples: [fujiElevation, fujiLocatedIn] }));

      expect(screen.getAllByText("Mount Fuji")).toHaveLength(2);
      expect(screen.queryByRole("button", { name: /Collapse|Expand/ })).toBeNull();
    });
  });
});
