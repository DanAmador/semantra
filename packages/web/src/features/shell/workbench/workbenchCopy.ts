/** The Workbench's own words (#178): its header and footer, around every app page. No em dashes. */
export const WORKBENCH_COPY = {
  brand: "Semantra",
  /** The brand's hint: where it goes. */
  brandTitle: "Open the Scene",
  /** Shown only while a Scene is open behind the page. */
  backToScene: "Back to the Scene",
  /** The header's page links, as a landmark. */
  pageNav: "Pages",
  /** Links between the app's pages, shown in the frame only when each page exists. */
  nav: {
    overview: "Overview",
    workspaces: "Workspaces",
    connectors: "Connectors",
    settings: "Settings",
  },
  /** The footer's links, as a landmark. */
  footerNav: "Site",
  /** The footer's link to the Settings page. */
  settings: "Settings",
  /** The browser tab while a page is open: "Settings · Semantra". */
  documentTitle: "{title} · Semantra",
} as const;
