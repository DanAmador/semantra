// packages/obsidian-e2e/scripts/makeVault.mjs
// A small vault with every kind of link the link check compares: plain, renamed, heading, Markdown, embed,
// property, and one to a note that does not exist.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TOPICS = {
  Travel: ["Lisbon", "Kyoto", "Night trains", "Packing list", "Coffee houses", "Harbour walks"],
  Garden: ["Tomatoes", "Compost", "Bees", "Watering", "Seed swap", "Herb spiral"],
  Music: ["Fado", "Counterpoint", "Tuning", "Listening diary", "Choir", "Field recordings"],
  Reading: ["Slow reading", "Marginalia", "Library days", "Essays", "Rereading", "Book club"],
};

/** @returns {Record<string, string>} every note, by its path in the vault */
const vaultNotes = () => {
  const folders = Object.keys(TOPICS);
  const notes = {};
  folders.forEach((folder, f) => {
    const names = TOPICS[folder];
    const across = TOPICS[folders[(f + 1) % folders.length]];
    const acrossFolder = folders[(f + 1) % folders.length];
    notes[`${folder}/${folder}.md`] = `---\ntags: [${folder.toLowerCase()}, index]\naliases: ["All ${folder.toLowerCase()}"]\n---\n# ${folder}\n\n${names.map((name) => `- [[${name}]]`).join("\n")}\n`;
    names.forEach((name, i) => {
      const next = names[(i + 1) % names.length];
      notes[`${folder}/${name}.md`] = [
        "---",
        `up: "[[${folder}]]"`,
        `tags: [${folder.toLowerCase()}]`,
        "---",
        `# ${name}`,
        "",
        `A note about ${name.toLowerCase()}, beside [[${acrossFolder}|its neighbours]]. Read on in [[${next}#Details]].`,
        i % 2 === 0 ? `Compare [${across[i]}](../${encodeURIComponent(acrossFolder)}/${encodeURIComponent(across[i])}.md).` : `![[${across[i]}]]`,
        ...(i === 0 ? [`Still to write: [[${folder} plans]].`] : []),
        "",
        "## Details",
        "",
        `What I learned about ${name.toLowerCase()} this year.`,
        "",
      ].join("\n");
    });
  });
  return notes;
};

const writer = (dest) => (path, text) => {
  mkdirSync(dirname(join(dest, path)), { recursive: true });
  writeFileSync(join(dest, path), text);
};

const writeSettings = (dest, pluginId) => {
  writer(dest)(".obsidian/community-plugins.json", JSON.stringify([pluginId]));
  // macOS draws its native menus outside the page, where no test can read them.
  writer(dest)(".obsidian/app.json", JSON.stringify({ nativeMenus: false }));
};

/** Writes the vault into `dest`, with the plugin named in `pluginId` turned on. */
export const makeVault = (dest, pluginId) => {
  for (const [path, text] of Object.entries(vaultNotes())) writer(dest)(path, text);
  writeSettings(dest, pluginId);
};

/** The plugin package's 5,000-note vault (`make:test-vault`), with the plugin named in `pluginId` turned on. */
export const makeBigVault = (dest, pluginId) => {
  const script = fileURLToPath(new URL("../../obsidian-plugin/scripts/makeTestVault.mjs", import.meta.url));
  execFileSync(process.execPath, [script, dest, "--no-install"], { stdio: ["ignore", "ignore", "inherit"] });
  writeSettings(dest, pluginId);
};
