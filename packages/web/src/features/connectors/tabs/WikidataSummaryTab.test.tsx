// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const useWikidataSummaryMock = vi.fn();
vi.mock("../hooks/useWikidataSummary", () => ({
  useWikidataSummary: () => useWikidataSummaryMock(),
}));

import WikidataSummaryTab from "./WikidataSummaryTab";

// This suite has no global test setup enabling RTL auto-cleanup, so unmount
// each render explicitly — otherwise a prior test's DOM leaks into the next.
afterEach(cleanup);

const summaryState = (overrides: Record<string, unknown>) => ({
  data: undefined,
  error: null,
  isError: false,
  isPending: false,
  isResolvingTitle: false,
  noArticle: false,
  resolvedTitle: undefined,
  ...overrides,
});

describe("WikidataSummaryTab attribution (RR7)", () => {
  it("renders a CC BY-SA attribution footer linking the article", () => {
    useWikidataSummaryMock.mockReturnValue(
      summaryState({
        data: {
          extract: "Albert Einstein was a theoretical physicist.",
          desktopUrl: "https://en.wikipedia.org/wiki/Albert_Einstein",
        },
        resolvedTitle: "Albert Einstein",
      }),
    );

    render(<WikidataSummaryTab active nodeId="Q937" />);

    // No em dash in visible copy (owner rule): "Albert Einstein on Wikipedia".
    const link = screen.getByRole("link", { name: "Albert Einstein on Wikipedia" });
    expect(link.getAttribute("href")).toBe("https://en.wikipedia.org/wiki/Albert_Einstein");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText(/CC BY-SA/)).toBeTruthy();
  });

  it("skips the footer entirely in the genuine empty state", () => {
    useWikidataSummaryMock.mockReturnValue(summaryState({ noArticle: true }));

    render(<WikidataSummaryTab active nodeId="Q937" />);

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/CC BY-SA/)).toBeNull();
  });
});
