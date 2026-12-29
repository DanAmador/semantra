import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { INDEX_DIR, INDEX_GITIGNORE } from "@semantra/core";
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { SIMILAR_PROMPT } from "../src/host/similarCopy";

/** The README is short and links to docs/privacy.md, which names what the plugin reads, writes and downloads (ticket 037). */
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const readme = read("../../../README.md");
const privacy = read("../../../docs/privacy.md");
const pins = JSON.parse(read("../../web/similarFiles.json")) as Record<string, { url?: string; bytes: number }>;
const EM_DASH = "—";

describe("the README", () => {
  it("says the data stays here, names what goes online, and links to the details", () => {
    expect(readme).toContain("Your data stays on your computer");
    expect(readme).toContain("no telemetry");
    expect(readme).toContain("about 160 MB after you say yes");
    expect(readme).toContain("letters the built-in font lacks");
    expect(readme).toContain("Wikidata");
    expect(readme).toContain("GitHub");
    expect(readme).toContain("docs/privacy.md");
  });

  // Ticket 292: the store's edition is local only, so the README offers nothing else.
  it("offers no sign-in, Save, Share or Pro", () => {
    expect(readme).toContain("no account");
    for (const word of ["Sign in", "sign in", "Signing in", "Open in Semantra", "Supabase", "Pro", "share a Workspace", "Sharing"]) expect(readme).not.toContain(word);
  });

  it("has no em dash, nor have the words a person sees", () => {
    const files = [
      "../../../README.md",
      "../../../docs/privacy.md",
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

describe("the privacy page", () => {
  it("names every address the app itself asks", () => {
    const clients = [
      "../../web/src/entities/query/lib/wikidataVectorClient.ts",
      "../../web/src/entities/query/lib/wikidataConnector/wikidataClient.ts",
    ];
    for (const client of clients) for (const [, host] of read(client).matchAll(/["`]https:\/\/([\w.-]+)/g)) expect(privacy, client).toContain(host);
    for (const host of ["www.wikidata.org", "query.wikidata.org", "api.github.com", "huggingface.co"]) expect(privacy).toContain(host);
    for (const pin of Object.values(pins)) if (pin.url) expect(privacy).toContain(new URL(pin.url).host);
  });

  it("says nothing is uploaded and there is no account", () => {
    expect(privacy).toContain("Nothing about your vault is uploaded");
    expect(privacy).toContain("no account, no sign-in and nothing saved online");
  });

  it("names what Similar downloads, how big it is, that it is optional and that it is checked against a hash", () => {
    expect(privacy).toContain("optional");
    expect(privacy).toContain("off until you say yes");
    expect(privacy).toContain("Xenova/paraphrase-multilingual-MiniLM-L12-v2");
    // Sizes as people read them: the runtime from the pin, the model as the dialog says it.
    const runtime = Object.values(pins).find((pin) => pin.url?.endsWith(".wasm"))!;
    expect(privacy).toContain(`about ${Math.round(runtime.bytes / 1_000_000)} MB`);
    expect(privacy).toContain("about 135 MB");
    expect(SIMILAR_PROMPT.model).toContain("about 135 MB");
    expect(privacy).toContain("SHA-256");
    expect(privacy).toContain("not in your vault");
  });
});

/** The vector index in the vault (ticket 031): the folder is named, and so is everything a person should know before it appears. */
describe("the privacy page's section on the .semantra/ folder", () => {
  const section = privacy.slice(privacy.indexOf("## The `.semantra/` folder"));

  it("names the folder and file the code makes, and what they hold", () => {
    expect(INDEX_DIR).toBe(".semantra");
    expect(section).toContain(`\`${INDEX_DIR}/vectors-<id>.json\``);
    expect(section).toContain("numbers worked out from your notes");
    expect(section).toContain("no note text, no titles and no file paths");
    expect(section).toContain("partly reveal the text");
    expect(section).toContain("about 3 MB for every 1,000 notes");
  });

  it("says it is made only once Similar is on, is not synced or committed, and may be deleted", () => {
    expect(section).toContain("only once Similar is on");
    expect(section).toContain("If you say no, it makes none");
    expect(section).toContain("Obsidian Sync skips folders that begin with a dot");
    expect(section).toContain("`.gitignore`");
    expect(INDEX_GITIGNORE).toBe("*\n");
    expect(section).toContain("You may delete it");
    expect(section).toContain("leaves the folder");
  });
});
