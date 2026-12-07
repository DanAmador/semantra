// packages/obsidian-plugin/src/host/similarPrompt.ts
import { Modal, Setting, type App } from "obsidian";

import { SIMILAR_PROMPT } from "./similarCopy";

class SimilarPrompt extends Modal {
  private answered = false;

  constructor(
    app: App,
    private readonly megabytes: number,
    private readonly answer: (yes: boolean) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    this.setTitle(SIMILAR_PROMPT.title);
    contentEl.createEl("p", { text: SIMILAR_PROMPT.intro });
    contentEl.createEl("p", { text: SIMILAR_PROMPT.needs });
    const list = contentEl.createEl("ul");
    list.createEl("li", { text: SIMILAR_PROMPT.runtime(this.megabytes) });
    list.createEl("li", { text: SIMILAR_PROMPT.model });
    contentEl.createEl("p", { text: SIMILAR_PROMPT.outro });
    new Setting(contentEl)
      .addButton((button) => button.setButtonText(SIMILAR_PROMPT.no).onClick(() => this.finish(false)))
      .addButton((button) => button.setButtonText(SIMILAR_PROMPT.yes).setCta().onClick(() => this.finish(true)));
  }

  onClose(): void {
    this.contentEl.empty();
    // Closed any other way (Escape, a click outside): that is a no.
    this.finish(false);
  }

  private finish(yes: boolean): void {
    if (this.answered) return;
    this.answered = true;
    this.answer(yes);
    this.close();
  }
}

/** Ask once whether Similar may download its files; closing the dialog is a no. */
export const askToDownloadSimilar = (app: App, megabytes: number): Promise<boolean> =>
  new Promise((resolve) => new SimilarPrompt(app, megabytes, resolve).open());
