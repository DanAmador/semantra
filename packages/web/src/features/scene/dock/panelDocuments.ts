import { useDockStore } from "./dockStore";

/**
 * The documents a Panel can be in: the app's own, and the window of each popped-out group
 * (dockview moves a popped-out group's DOM into its window's document, spec §5). A lookup that
 * must find a Panel's elements asks here rather than the main `document` alone.
 */
export const panelDocuments = (): Document[] => {
  const documents: Document[] = [document];
  for (const group of useDockStore.getState().api?.groups ?? []) {
    const owner = group.element?.ownerDocument;
    if (owner && !documents.includes(owner)) documents.push(owner);
  }
  return documents;
};

/** Every element `selector` matches, in the app's document first, then in each popped-out window's. */
export const findPanelElements = (selector: string): HTMLElement[] =>
  panelDocuments().flatMap((owner) => [...owner.querySelectorAll<HTMLElement>(selector)]);

/** The element with this id, in whichever document holds it. */
export const findPanelElementById = (id: string): HTMLElement | null => {
  for (const owner of panelDocuments()) {
    const found = owner.getElementById(id);
    if (found) return found;
  }
  return null;
};
