// packages/obsidian-e2e/specs/menus.mjs
// The Scene's right-click menus, as both spec files open and read them.
import { browser } from "@wdio/globals";

/** Runs inside Obsidian: the rows of the Scene's open right-click menu, or null with none open. */
export const menuText = () => document.querySelector('[role="menu"]:not(.menu)')?.textContent ?? null;

/** Which of the Scene's menus has these rows: a Group's also carries the graph's own, so it is asked first. */
export const menuKind = (text) => {
  if (text.includes("Frame the Group")) return "group";
  if (text.includes("Explore")) return "note";
  // A connection's own rows, or what a fold link and a gone connection say.
  if (/both ends|Folded into one link|connection is gone/.test(text)) return "link";
  return text.includes("Add") ? "graph" : "other";
};

/**
 * `held` keeps the button down that many milliseconds, as a hand does: a link under the point is read on
 * the Scene's next frame, which on a big vault can come after an instant release.
 */
export const rightClick = ({ x, y }, held = 0) =>
  browser.action("pointer").move({ x, y, origin: "viewport" }).pause(100).down({ button: 2 }).pause(held).up({ button: 2 }).perform();

/** Right-clicks a point and closes what opened: the menu's rows, or null when the point opens none. */
export const menuAt = async (point, held) => {
  await rightClick(point, held);
  // The menu opens on the button's release; a point over a Panel or a button opens none.
  const text = await browser.waitUntil(() => browser.execute(menuText), { timeout: 500, interval: 50 }).catch(() => null);
  if (text === null) return null;
  await browser.keys("Escape");
  await browser.waitUntil(async () => (await browser.execute(menuText)) === null, { timeout: 5_000, timeoutMsg: "Esc left a menu open." });
  return text;
};
