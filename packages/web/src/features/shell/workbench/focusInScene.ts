import type { MouseEvent } from "react";

import { clearTimeout, setTimeout } from "@/shared/lib/timers";

/**
 * Focus after a way back to the Scene (#204). The link that was pressed is on a page that goes out
 * of reach the moment the Scene shows, so focus would fall to the document and a keyboard would
 * start over from the top. A way back says what takes the focus instead: where the person came
 * from, or the panel the link opened. Plain DOM, nothing of the Scene, so the Workbench may use it.
 */

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Where to look: a selector, matched in this document, or a function that returns the elements
 * itself, for a caller that knows the element may be in another document (a popped-out Panel's).
 */
export type FocusReach = string | (() => readonly HTMLElement[]);

const rootsOf = (reach: FocusReach): readonly HTMLElement[] =>
  typeof reach === "string" ? [...document.querySelectorAll<HTMLElement>(reach)] : reach();

/**
 * What takes the focus for `reach`, outside any inert layer: the element it matches when that
 * takes focus itself (a link, or a panel that says so with a `tabindex`, as a dialog does), else
 * the first thing inside it that does.
 */
const focusTarget = (reach: FocusReach): HTMLElement | null => {
  for (const root of rootsOf(reach)) {
    if (root.closest("[inert]") !== null) continue;
    const itself = root.matches(TABBABLE) || root.hasAttribute("tabindex");
    const target = itself ? root : root.querySelector<HTMLElement>(TABBABLE);
    if (target) return target;
  }
  return null;
};

/** How long, once the Scene shows, a target may take to draw before the fallback gets the focus. */
const FALLBACK_MS = 500;

/**
 * Whether the Scene is shown, as the shell says it. Nothing publishes until the shell mounts, and a
 * page with no Scene layer behind it has nothing to wait for, so the default is "shown".
 */
let sceneIsShown = true;
let sceneWaiters: Array<() => void> = [];

/** The shell's word: the Scene's layer is in reach (`true`, after the crossfade) or parked behind a page. */
export const publishSceneShown = (shown: boolean): void => {
  sceneIsShown = shown;
  if (!shown) return;
  const waiters = sceneWaiters;
  sceneWaiters = [];
  for (const wake of waiters) wake();
};

/** Is the Scene shown right now? */
export const isSceneShown = (): boolean => sceneIsShown;

/** Resolves once the Scene is shown: at once when it is, else when the shell publishes it. */
export const sceneShown = (): Promise<void> =>
  sceneIsShown ? Promise.resolve() : new Promise<void>((resolve) => sceneWaiters.push(resolve));

/**
 * Calls `attempt` whenever the page changes (an element added, an `inert`, `tabindex` or `disabled`
 * lifted) until it returns true. Returns the stop. Nothing counts frames: the page says when it changed.
 */
export const untilPageSettles = (attempt: () => boolean): (() => void) => {
  const observer = new MutationObserver(() => {
    if (attempt()) observer.disconnect();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["inert", "tabindex", "disabled", "hidden"],
  });
  return () => observer.disconnect();
};

/** Stops the run still looking for its target; a newer one replaces it. */
let stopLooking: (() => void) | null = null;

/**
 * Puts focus in what `selector` reaches once the Scene is shown and the target is on the page and in
 * reach, looking again whenever the page changes. When it never shows (a panel with nothing to open),
 * focus goes to `fallback` half a second after the Scene is shown, so it is never left on the
 * document. A person who has put focus somewhere themselves in the meantime keeps it.
 */
export const focusOnceInReach = (
  selector: FocusReach,
  fallback?: FocusReach,
  options?: { waitForScene?: boolean },
): void => {
  stopLooking?.();
  let cancelled = false;
  let stopObserving: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    cancelled = true;
    stopObserving?.();
    clearTimeout(timer);
  };
  stopLooking = stop;
  const from = document.activeElement;
  const attempt = (useFallback = false): boolean => {
    if (cancelled) return true;
    const now = document.activeElement;
    if (now && now !== from && now !== document.body && now.closest("[inert]") === null) return true;
    const target = focusTarget(selector) ?? (useFallback && fallback ? focusTarget(fallback) : null);
    if (!target) return false;
    target.focus();
    return true;
  };
  const start = () => {
    if (cancelled || attempt()) return;
    stopObserving = untilPageSettles(() => {
      const done = attempt();
      if (done) stop();
      return done;
    });
    timer = setTimeout(() => {
      attempt(true);
      stop();
    }, FALLBACK_MS);
  };
  if (options?.waitForScene === false) start();
  else void sceneShown().then(start);
};

/**
 * Is this the click that follows a link in this tab? One that opens it elsewhere (a new tab, a
 * download), or that something already stopped, leaves this tab where it is.
 */
export const isPlainClick = (event: MouseEvent): boolean =>
  !event.defaultPrevented &&
  event.button === 0 &&
  !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
