// packages/obsidian-plugin/test/settingsTab.test.ts
// Settings > Semantra > Similar (ticket 075): what it says for each answer, and the buttons that turn it on, off or away.
// The controls are fakes with a state the buttons change; the real ones are tested against the real files in similarSetup.test.ts.
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_SETTINGS, type SemantraSettings } from "../src/host/settings";
import { SemantraSettingTab } from "../src/host/settingsTab";
import type { SimilarControls } from "../src/host/similarSetup";

import { settingsIn, type FakeEl } from "./obsidianStub";

const SETTINGS: SemantraSettings = { ...DEFAULT_SETTINGS };
const later = () => new Promise<void>((done) => setTimeout(done, 0));

const controls = (initial: { mode: "ask" | "on" | "off"; kept: boolean }) => {
  const state = { ...initial, megabytes: 27 };
  const turnOn = vi.fn(async () => void Object.assign(state, { mode: "on", kept: true }));
  const turnOff = vi.fn(() => void (state.mode = "off"));
  const remove = vi.fn(async () => void Object.assign(state, { mode: state.mode === "on" ? "ask" : state.mode, kept: false }));
  return { turnOn, turnOff, remove, similar: { status: async () => ({ ...state }), turnOn, turnOff, remove } as SimilarControls };
};

/** The tab drawn once its Similar section had the time to land. */
const open = async (similar?: SimilarControls) => {
  const tab = new SemantraSettingTab({} as never, {} as never, SETTINGS, vi.fn(), {} as never, similar, []);
  tab.update();
  await later();
  const rows = () => settingsIn((tab as unknown as { containerEl: FakeEl }).containerEl);
  return { tab, rows, row: (name: string) => rows().find((setting) => setting.name === name), names: () => rows().map((setting) => setting.name) };
};

describe("Settings > Semantra > Similar", () => {
  it("is not there at all in an edition with no Similar to download", async () => {
    const { names } = await open(undefined);
    expect(names()).toEqual(["Follow the open note", "Open Semantra when Obsidian starts", "Links to follow from the open note", "Up properties", "Related properties"]);
  });

  it("before any answer: says Semantra will ask, offers Turn on, and nothing to remove", async () => {
    const { names, row } = await open(controls({ mode: "ask", kept: false }).similar);
    expect(row("Similar")!.heading).toBe(true);
    expect(row("Similar")!.desc).toContain("about 27 MB");
    expect(row("Similar")!.desc).toContain("Semantra will ask the first time Similar is needed.");
    expect(row("Turn on Similar")!.buttons[0]!.text).toBe("Turn on and download");
    expect(names()).not.toContain("Turn off Similar");
    expect(names()).not.toContain("Remove the downloads");
  });

  it("Turn on and download: disables the button, downloads, and redraws as on, with Turn off and Remove", async () => {
    const fake = controls({ mode: "ask", kept: false });
    const { row, names } = await open(fake.similar);
    const button = row("Turn on Similar")!.buttons[0]!;
    await button.click();
    expect(button.disabled).toBe(true);
    expect(fake.turnOn).toHaveBeenCalledTimes(1);
    await later();
    expect(row("Similar")!.desc).toContain("Similar is on.");
    expect(names()).toEqual(expect.arrayContaining(["Turn off Similar", "Remove the downloads"]));
    expect(names()).not.toContain("Turn on Similar");
  });

  it("Turn off: stops Similar, keeps the downloads, and redraws as off with Turn on offered again", async () => {
    const fake = controls({ mode: "on", kept: true });
    const { row, names } = await open(fake.similar);
    expect(row("Turn off Similar")!.desc).toBe("Keeps what was downloaded.");
    await row("Turn off Similar")!.buttons[0]!.click();
    await later();
    expect(fake.turnOff).toHaveBeenCalledTimes(1);
    expect(fake.remove).not.toHaveBeenCalled();
    expect(row("Similar")!.desc).toContain("Similar is off.");
    expect(names()).toContain("Turn on Similar");
    expect(names()).toContain("Remove the downloads");
  });

  it("Remove the downloads: removes them, and redraws as asking again with nothing left to remove", async () => {
    const fake = controls({ mode: "on", kept: true });
    const { row, names } = await open(fake.similar);
    const button = row("Remove the downloads")!.buttons[0]!;
    expect(button.warning).toBe(true);
    await button.click();
    await later();
    expect(button.disabled).toBe(true);
    expect(fake.remove).toHaveBeenCalledTimes(1);
    expect(row("Similar")!.desc).toContain("Semantra will ask the first time Similar is needed.");
    expect(names()).not.toContain("Remove the downloads");
  });

  it("says when Similar is on but its files are gone", async () => {
    const { row, names } = await open(controls({ mode: "on", kept: false }).similar);
    expect(row("Similar")!.desc).toContain("Similar is on, and will download when it is next needed.");
    expect(names()).not.toContain("Remove the downloads");
  });

  it("definitions refreshed again before the status came back leaves one Similar section, not two", async () => {
    const tab = new SemantraSettingTab({} as never, {} as never, SETTINGS, vi.fn(), {} as never, controls({ mode: "ask", kept: false }).similar, []);
    tab.update();
    tab.update();
    await later();
    const rows = settingsIn((tab as unknown as { containerEl: FakeEl }).containerEl);
    expect(rows.filter((setting) => setting.name === "Similar")).toHaveLength(1);
  });
});


describe("searchable settings definitions", () => {
  it("lists and saves every vault setting through its rendered control", async () => {
    const settings = { ...DEFAULT_SETTINGS };
    const save = vi.fn(async (next: Partial<SemantraSettings>) => { Object.assign(settings, next); });
    const tab = new SemantraSettingTab({} as never, {} as never, settings, save, {} as never, undefined, []);
    tab.update();
    const rows = settingsIn((tab as unknown as { containerEl: FakeEl }).containerEl);
    expect(tab.getSettingDefinitions().map((definition) => "name" in definition && definition.name)).toEqual(rows.map((row) => row.name));
    for (const [name, value, expected] of [
      ["Follow the open note", false, { followActiveNote: false }],
      ["Open Semantra when Obsidian starts", true, { openOnStartup: true }],
      ["Links to follow from the open note", "2", { localViewDepth: 2 }],
      ["Up properties", "parent, above", { upKeys: ["parent", "above"] }],
      ["Related properties", "see also, related", { relatedKeys: ["see also", "related"] }],
    ] as const) {
      await rows.find((row) => row.name === name)!.controls[0]!.change(value);
      expect(save).toHaveBeenLastCalledWith(expected);
    }
  });
});
