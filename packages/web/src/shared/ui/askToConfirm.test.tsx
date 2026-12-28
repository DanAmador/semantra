// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { askToConfirm, ConfirmDialog } from "./askToConfirm";

const QUESTION = { title: "Discard them?", yes: "Discard", no: "Keep them" };
const ask = (signal?: AbortSignal) => {
  let answer!: Promise<boolean>;
  act(() => void (answer = askToConfirm({ ...QUESTION, signal })));
  return answer;
};

describe("askToConfirm", () => {
  afterEach(cleanup);

  it("answers yes, no and Escape, and closes", async () => {
    render(<ConfirmDialog />);
    const yes = ask();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(await yes).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();

    const no = ask();
    fireEvent.click(screen.getByRole("button", { name: "Keep them" }));
    expect(await no).toBe(false);

    const escaped = ask();
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(await escaped).toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("is a no when whoever asked goes away, or a newer question comes", async () => {
    render(<ConfirmDialog />);
    const stop = new AbortController();
    const left = ask(stop.signal);
    act(() => stop.abort());
    expect(await left).toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await askToConfirm({ ...QUESTION, signal: stop.signal })).toBe(false);

    const older = ask();
    const newer = ask();
    expect(await older).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(await newer).toBe(true);
  });
});
