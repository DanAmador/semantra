import { setTimeout } from "@/shared/lib/timers";

const HTML = "http://www.w3.org/1999/xhtml";

/**
 * A new element, made in the document of the node it will sit `beside`, so one for a popped-out window
 * belongs to that window. The website has no Obsidian, so Obsidian's own `createEl` is not there to call.
 */
export const newElement = <K extends keyof HTMLElementTagNameMap>(tag: K, beside: Node = document): HTMLElementTagNameMap[K] =>
  (beside.ownerDocument ?? document).createElementNS(HTML, tag) as HTMLElementTagNameMap[K];

/** An element or a node of any window: `instanceof` is false for one of a popped-out window. */
export const isElement = (target: unknown): target is Element =>
  typeof target === "object" && target !== null && (target as Node).nodeType === 1;

export const isHtmlElement = (target: unknown): target is HTMLElement =>
  isElement(target) && target.namespaceURI === HTML;

/**
 * True when `target` is an editable surface, used to keep global shortcuts from hijacking
 * keystrokes in a field. A select counts: a letter typed on it picks the option that starts with it.
 */
export const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!target) return false;
  const element = target as HTMLElement;
  return (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT" ||
    element.isContentEditable
  );
};

/**
 * A dialog of either kind (#196): a Dialog, a Sheet, a Popover or a non-modal panel is `dialog`;
 * an AlertDialog is `alertdialog`. Every "is a dialog open / was this key pressed in one" check
 * reads it here, so none of them forgets the second role.
 */
export const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

/**
 * A modal dialog of either kind is open: Radix marks an open one `data-state="open"`. A non-modal
 * panel over the Scene (the Datasets drawer, its pane) has no `data-state`, and is not counted.
 */
export const isModalDialogOpen = (): boolean =>
  document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]') !== null;

/** The key was pressed (or the event happened) inside a dialog of either kind, modal or not. */
export const isInsideDialog = (target: EventTarget | null): boolean =>
  (target as Element | null)?.closest?.(DIALOG_SELECTOR) != null;

/** A docked Panel's root (spec §5). Keys pressed inside it are the Panel's, as inside a dialog (R15). */
export const PANEL_SELECTOR = "[data-semantra-panel]";

export const isInsidePanel = (target: EventTarget | null): boolean =>
  (target as Element | null)?.closest?.(PANEL_SELECTOR) != null;

/** An open menu (the Scene's right-click menu): its Escape closes it, which the Scene's own Escape would swallow first (098). */
export const isInsideMenu = (target: EventTarget | null): boolean =>
  (target as Element | null)?.closest?.('[role="menu"]') != null;

/** Inside a dialog, a Panel or a menu: the Scene leaves its Escape and its single keys alone. */
export const isInsideKeyOwner = (target: EventTarget | null): boolean =>
  isInsideDialog(target) || isInsidePanel(target) || isInsideMenu(target);

/**
 * Spread onto an element that is out of sight: `inert` takes it and everything in it out of the
 * tab order and the accessibility tree. React 18 does not know the attribute, so it goes on as a
 * plain one. Pair it with `aria-hidden` (jsdom and older readers only know that one).
 */
export const inertWhen = (hidden: boolean): { inert?: "" } => (hidden ? { inert: "" } : {});

/** Saves `blob` under `fileName`, the browser's own way. The link sits in the page for the click: Firefox needs it. */
export const triggerFileDownload = (blob: Blob, fileName: string): void => {
  const url = URL.createObjectURL(blob);
  const link = newElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has what it needs once the save starts.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/**
 * A `mousemove` handler that runs `act` only when the pointer really moved. A list that follows
 * hover with `mouseenter` takes its row from a pointer resting where the list opens (the browser
 * sends enter events when content appears under a still cursor), so Enter then ran that row and
 * not the one the keyboard pointed at. A real move has a movement delta; a layout change does not.
 */
export const onPointerMoved =
  (act: () => void) =>
  (event: { movementX: number; movementY: number }): void => {
    if (event.movementX !== 0 || event.movementY !== 0) act();
  };
