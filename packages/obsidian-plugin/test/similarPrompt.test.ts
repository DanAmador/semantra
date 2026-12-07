// packages/obsidian-plugin/test/similarPrompt.test.ts
// The one question Similar asks (ticket 075): a yes, a no, and a dialog closed any other way, which is a no.
// The dialog is the stub's Modal; a click is a click on the button the dialog built.
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { afterEach, describe, expect, it } from "vitest";

import { SIMILAR_PROMPT } from "../src/host/similarCopy";
import { askToDownloadSimilar } from "../src/host/similarPrompt";

import { allEls, openModals, settingsIn } from "./obsidianStub";

afterEach(() => void (openModals.length = 0));

const ask = (megabytes = 27) => {
  const answer = askToDownloadSimilar({} as never, megabytes);
  const modal = openModals[0]!;
  const [no, yes] = settingsIn(modal.contentEl)[0]!.buttons;
  return { answer, modal, no: no!, yes: yes! };
};

describe("the Similar question", () => {
  it("says what it downloads, how big the runtime is, and offers a no and a yes", () => {
    const { modal, no, yes } = ask(27);
    expect(modal.title).toBe(SIMILAR_PROMPT.title);
    const text = allEls(modal.contentEl).map((el) => el.text);
    expect(text).toEqual(expect.arrayContaining([SIMILAR_PROMPT.intro, SIMILAR_PROMPT.runtime(27), SIMILAR_PROMPT.model, SIMILAR_PROMPT.outro]));
    expect(no.text).toBe(SIMILAR_PROMPT.no);
    expect(yes.text).toBe(SIMILAR_PROMPT.yes);
    expect(yes.cta).toBe(true);
    expect(no.cta).toBe(false);
  });

  it("answers true on the yes, and closes", async () => {
    const { answer, yes } = ask();
    await yes.click();
    expect(await answer).toBe(true);
    expect(openModals).toHaveLength(0);
  });

  it("answers false on the no, and closes", async () => {
    const { answer, no } = ask();
    await no.click();
    expect(await answer).toBe(false);
    expect(openModals).toHaveLength(0);
  });

  it("answers false when the dialog is closed any other way (Escape, a click outside), and empties it", async () => {
    const { answer, modal } = ask();
    modal.close();
    expect(await answer).toBe(false);
    expect(modal.contentEl.children).toHaveLength(0);
  });
});
