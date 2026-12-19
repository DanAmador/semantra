import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { INDEX_DIR, INDEX_GITIGNORE } from "@semantra/core";
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { SIMILAR_PROMPT } from "../src/host/similarCopy";

/** The public README names what Similar downloads (ticket 037), and the words around it have no em dash. */
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const readme = read("../public/README.md");
const pins = JSON.parse(read("../../web/similarFiles.json")) as Record<string, { url?: string; bytes: number }>;
const EM_DASH = "—";

describe("the public README's disclosure of Similar", () => {
  it("names the runtime and the model, where each comes from, how big each is, and that it is optional", () => {
    expect(readme).toContain("optional");
    expect(readme).toContain("off until you say yes");
    for (const pin of Object.values(pins)) if (pin.url) expect(readme).toContain(new URL(pin.url).host);
    expect(readme).toContain("https://huggingface.co/");
    expect(readme).toContain("Xenova/paraphrase-multilingual-MiniLM-L12-v2");
    // Sizes as people read them: the runtime from the pin, the model as the dialog says it.
    const runtime = Object.values(pins).find((pin) => pin.url?.endsWith(".wasm"))!;
    expect(readme).toContain(`about ${Math.round(runtime.bytes / 1_000_000)} MB`);
    expect(readme).toContain("about 135 MB");
    expect(SIMILAR_PROMPT.model).toContain("about 135 MB");
  });

  it("says no code is downloaded, the worker being in main.js, and that the runtime is checked against a hash", () => {
    expect(readme).toContain("No code is downloaded");
    expect(readme).toContain("part of the plugin's\n  `main.js`");
    expect(readme).not.toContain("worker script");
    expect(readme).not.toContain("cdn.jsdelivr.net/gh/DanAmador");
    expect(readme).toContain("SHA-256");
  });

  // Ticket 292: the store's edition is local only, and its description says so and promises nothing else.
  it("says nothing is uploaded and there is no account, and offers no sign-in, Save, Share or Pro", () => {
    expect(readme).toContain("nothing about\n  it is uploaded");
    expect(readme).toContain("no account, no sign-in and nothing saved online");
    // Ticket 293: the plugin never contacts Semantra's own site.
    expect(readme).not.toContain("drevolan");
    for (const word of ["Sign in", "sign in", "Signing in", "Open in Semantra", "Supabase", "Pro", "share a Workspace", "Sharing"]) expect(readme).not.toContain(word);
  });

  it("has no em dash, nor have the words a person sees", () => {
    const files = [
      "../public/README.md",
      "../src/host/similarCopy.ts",
      "../src/host/similarPrompt.ts",
      "../src/host/similarSetup.ts",
      "../src/host/similarFiles.ts",
      "../src/host/settingsTab.ts",
      "../src/host/vectorIndexFile.ts",
    ];
    for (const file of files) expect(read(file), file).not.toContain(EM_DASH);
  });
});

/** The vector index in the vault (ticket 031): the folder is named, and so is everything a person should know before it appears. */
describe("the public README's disclosure of the .semantra/ folder", () => {
  const section = readme.slice(readme.indexOf("## The `.semantra/` folder"), readme.indexOf("## Account and payment"));

  it("has a section of its own, and names the folder the code makes", () => {
    expect(section.length).toBeGreaterThan(0);
    expect(INDEX_DIR).toBe(".semantra");
    expect(section).toContain(`\`${INDEX_DIR}/vectors-<id>.json\``);
  });

  it("says what it holds: numbers worked out from the notes, and no text, titles or paths", () => {
    expect(section).toContain("numbers worked out from your notes");
    expect(section).toContain("no note text, no titles and no file paths");
    expect(section).toContain("partly reveal the text");
  });

  it("says how big it is", () => {
    expect(section).toContain("about 3 MB for every 1,000 notes");
    expect(readme).toContain("about 3 MB in your vault for every 1,000 notes");
  });

  it("says it is made only once Similar is on, and that a no makes none", () => {
    expect(section).toContain("only once Similar is on");
    expect(section).toContain("If you say no");
    expect(section).toContain("makes none");
  });

  it("says it is not synced or committed, and holds the one-line .gitignore that makes that true", () => {
    expect(section).toContain("Not synced and not committed");
    expect(section).toContain("Obsidian Sync skips folders that begin with a dot");
    expect(section).toContain("`.gitignore`");
    expect(INDEX_GITIGNORE).toBe("*\n");
  });

  it("says it may be deleted, and that removing the downloads leaves it", () => {
    expect(section).toContain("You may delete it");
    expect(section).toContain("Remove the downloads");
    expect(section).toContain("leaves it");
  });

  it("keeps saying the downloads are not in the vault", () => {
    expect(readme).toContain("not in your vault and not in the");
  });
});
