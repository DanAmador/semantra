// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

// QueryComposer -> useComposerParseState reads `useSources()` (React Query +
// AuthProvider) purely to offer connector-aware suggestions; this test never
// exercises that path, so it's stubbed out (mirrors QueryRow.test.tsx).

import { QueryComposer } from "./QueryComposer";

afterEach(cleanup);

describe("QueryComposer — suggestion panel lifecycle", () => {
  it("closes the suggestion panel after Enter runs a command (CC5)", () => {
    render(<QueryComposer onRun={() => {}} />);

    const input = screen.getByLabelText("Query composer") as HTMLTextAreaElement;
    fireEvent.focus(input);
    // Trailing space after a complete, runnable source token: caret sits on an empty word,
    // so the panel offers generic "what fits here" suggestions (combine/expand).
    fireEvent.change(input, { target: { value: "highlight kind:Person " } });

    // Sanity: the panel is open while a runnable command is drafted.
    expect(screen.queryByText(/Tab picks/)).not.toBeNull();

    fireEvent.keyDown(input, { key: "Enter" });

    // The panel must not linger over the query list after the command runs.
    expect(screen.queryByText(/Tab picks/)).toBeNull();
  });

  it("keeps the panel open after Enter when clearOnRun is false (CC5)", () => {
    // QueryRow's inline operand editor mounts with clearOnRun={false} and stays
    // mounted + focused on the same unchanged text after "save". Suppression
    // only engages when the field clears, so here the panel must stay open.
    render(<QueryComposer onRun={() => {}} clearOnRun={false} />);

    const input = screen.getByLabelText("Query composer") as HTMLTextAreaElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "highlight kind:Person " } });

    // Sanity: the panel is open while a runnable command is drafted.
    expect(screen.queryByText(/Tab picks/)).not.toBeNull();

    fireEvent.keyDown(input, { key: "Enter" });

    // clearOnRun={false} → the text is unchanged and the panel stays open.
    expect(screen.queryByText(/Tab picks/)).not.toBeNull();
  });
});
