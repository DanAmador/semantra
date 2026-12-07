/**
 * Where the app is, when it is mounted inside another app (plugin spec §5). The app listens on
 * `window` and `document` for keys, page zoom and drops; inside Obsidian each of those would take
 * Obsidian's own (Cmd+K, Escape, a file dropped into a note). Every such listener asks
 * `isEventInAppScope` first. With no scope set (a browser tab) every event is the app's.
 */

export interface AppScope {
  /** The element the app is mounted into. */
  root: HTMLElement;
  /** Where the app's portals (dialogs, menus, tooltips) render, styled like the root. */
  portals: HTMLElement;
}

/** Every scope set and not yet undone, newest last; the newest is the app's (F1: undo in any order). */
const scopes: { scope: AppScope }[] = [];
let scope: AppScope | null = null;
let lastInside = false;

const isNode = (target: EventTarget | null): target is Node =>
  target !== null && typeof (target as Node).nodeType === "number";

const inside = (target: EventTarget | null): boolean =>
  scope !== null && isNode(target) && (scope.root.contains(target) || scope.portals.contains(target));

const track = (event: Event) => {
  lastInside = inside(event.target);
};

export const setAppScope = (next: AppScope): (() => void) => {
  const entry = { scope: next };
  scopes.push(entry);
  scope = next;
  lastInside = false;
  const doc = next.root.ownerDocument;
  // A listener of its own: the same function added twice is one listener, and the first undo would take both.
  const onEvent = (event: Event) => track(event);
  doc.addEventListener("pointerdown", onEvent, true);
  doc.addEventListener("focusin", onEvent, true);
  return () => {
    const at = scopes.indexOf(entry);
    if (at === -1) return;
    scopes.splice(at, 1);
    doc.removeEventListener("pointerdown", onEvent, true);
    doc.removeEventListener("focusin", onEvent, true);
    const top = scopes.at(-1)?.scope ?? null;
    if (scope !== top) {
      scope = top;
      lastInside = false;
    }
  };
};

/**
 * The event is the app's: its target is inside the root or the portals, or it is the document's
 * body (a key pressed after a click on the Scene, which takes no focus of its own) and the last
 * pointer or focus went inside the app.
 */
export const isEventInAppScope = (event: Event): boolean => {
  if (!scope) return true;
  if (inside(event.target)) return true;
  const doc = scope.root.ownerDocument;
  const target = event.target;
  return lastInside && (target === null || target === doc || target === doc.body || target === doc.documentElement);
};

/** Where portals render: undefined in a tab (Radix then uses document.body), the scoped container when embedded. */
export const portalContainer = (): HTMLElement | undefined => scope?.portals;

/** The root and the portal container, for what must style both (the theme). Empty in a tab. */
export const appScopeRoots = (): HTMLElement[] => (scope ? [scope.root, scope.portals] : []);

/**
 * A listener that runs only for the app's events. Every `window` or `document` listener for keys,
 * page zoom or drops is made with it (the gate test checks each one), and the wrapped function is
 * what `removeEventListener` gets back.
 */
export const inAppScope =
  <E extends Event>(handler: (event: E) => void) =>
  (event: E): void => {
    if (isEventInAppScope(event)) handler(event);
  };
