import { useEffect } from "react";

import { focusOnceInReach } from "@/features/shell/workbench/focusInScene";

/** The page's title, which takes focus as a Connectors page opens. */
const TITLE = "h1[data-page-title]";

/**
 * What takes focus in the Scene after "Back to the Scene" from a Connectors page (#201 review): the
 * drawer's link to the page, still open behind it. When the page was reached another way the link
 * is not there, and focus is left where the browser puts it.
 */
export const CONNECTORS_BACK_FOCUS = "[data-connectors-link]";

/**
 * Focus as a Connectors page opens (#201 review), as a Dataset's page has it (#205): the link that
 * led here is gone (a card, the crumb) or out of reach in the parked Scene (the drawer's link), so
 * focus would fall to the document. It goes to the page's title, once per page (`key`). A person
 * who put it somewhere on the page meanwhile keeps it.
 */
export const useTitleFocusOnOpen = (key: string): void => {
  useEffect(() => {
    const onPage = document.activeElement?.closest("[data-page-layer]") != null;
    if (!onPage) focusOnceInReach(TITLE);
  }, [key]);
};
