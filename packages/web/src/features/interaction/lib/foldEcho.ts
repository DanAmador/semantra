/**
 * The second press of a double click on what has just collapsed or opened a Group. By then something
 * else lies under the pointer (a note, the Group's own area, its name), so it is known by where and
 * when it went down, not by what it hit (ticket semantra/obsidian-launch/320).
 */

const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_PX = 8;

interface Press {
  x: number;
  y: number;
  at: number;
}

let press: Press | null = null;
/** The press whose click last folded or opened a Group. */
let folded: Press | null = null;

if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    (event) => {
      press = { x: event.clientX, y: event.clientY, at: event.timeStamp };
    },
    true,
  );
}

/** The click being handled folded or opened a Group. */
export const markFoldClick = (): void => {
  folded = press;
};

/** Whether the click being handled is the other half of that one's double click, which does nothing. */
export const isFoldEcho = (): boolean =>
  press !== null &&
  folded !== null &&
  press !== folded &&
  press.at - folded.at <= DOUBLE_CLICK_MS &&
  Math.hypot(press.x - folded.x, press.y - folded.y) <= DOUBLE_CLICK_PX;
