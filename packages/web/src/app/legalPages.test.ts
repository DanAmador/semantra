// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * The static legal pages (ticket 108): the privacy page names every network call the local-only
 * plugin makes (Hugging Face, jsDelivr, Wikidata on request), says the plugin never contacts
 * graph.drevolan.com, and no public page mentions Pro, a subscription or a payment.
 */
const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const page = (name: string) => readFileSync(resolve(webRoot, "public", `${name}.html`), "utf8");
const text = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("privacy page", () => {
  const privacy = text(page("privacy"));
  const pluginPart = privacy.slice(privacy.indexOf("The Obsidian plugin The plugin"), privacy.indexOf("The website This part"));

  it("lists each host the plugin downloads from", () => {
    for (const host of ["huggingface.co", "cdn.jsdelivr.net", "www.wikidata.org", "query.wikidata.org"]) {
      expect(pluginPart).toContain(host);
    }
    expect(pluginPart).toMatch(/only if you load from Wikidata/);
  });

  it("names the font data jsDelivr serves for letters the plugin's font lacks, and GitHub on import", () => {
    expect(pluginPart).toMatch(/Font data for letters the plugin's font does not have/);
    expect(pluginPart).toContain("api.github.com");
  });

  it("says jsDelivr serves one runtime file and the script that runs it is not downloaded (ticket 294)", () => {
    expect(pluginPart).toMatch(/One runtime file, the WebAssembly file/);
    expect(pluginPart).toMatch(/The script that runs it is part of the plugin and is not downloaded/);
    expect(privacy).not.toMatch(/background script/);
  });

  it("says the plugin has no account and does not contact graph.drevolan.com", () => {
    expect(pluginPart).toMatch(/no account, no sign-in and no cloud storage/);
    expect(pluginPart).toMatch(/does not contact graph\.drevolan\.com/);
    expect(pluginPart).not.toMatch(/Render|Supabase/);
  });

  it("describes the website's sign-in and Save apart from the plugin", () => {
    const website = privacy.slice(privacy.indexOf("The website This part"));
    expect(website).toMatch(/sign in with Google or GitHub/);
    expect(website).toMatch(/Your private Save/);
    expect(privacy.indexOf("The Obsidian plugin The plugin")).toBeLessThan(privacy.indexOf("The website This part"));
  });
});

describe("Impressum", () => {
  it("leaves visible placeholders for the name, address and email", () => {
    const html = page("impressum");
    for (const mark of ["[NAME]", "[STREET AND NUMBER]", "[POSTCODE AND CITY]", "[EMAIL]"]) expect(html).toContain(mark);
  });
});

describe("public pages", () => {
  it.each(["impressum", "privacy"])("%s says nothing of Pro, a subscription or a payment", (name) => {
    expect(text(page(name))).not.toMatch(/\b(pro|subscriptions?|subscribe|payments?|pay|stripe|billing|terms)\b/i);
  });

  it("render.yaml routes /impressum and /privacy before the catch-all, and has no /terms", () => {
    const yaml = readFileSync(resolve(webRoot, "../../../render.yaml"), "utf8");
    for (const route of ["impressum", "privacy"]) {
      expect(yaml).toMatch(new RegExp(`source: /${route}\\n\\s+destination: /${route}\\.html`));
    }
    expect(yaml).not.toMatch(/terms/i);
    expect(yaml.indexOf("source: /privacy")).toBeLessThan(yaml.indexOf("source: /*"));
  });
});
