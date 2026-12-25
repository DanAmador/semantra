import { themeDark, type DockviewTheme } from "dockview-react";

import "./dockTheme.css";

/** dockview's dark theme's layout behaviour, with our own class holding the Ember colours (spec §5). */
export const DOCK_THEME: DockviewTheme = {
  ...themeDark,
  name: "semantra",
  className: "dockview-theme-semantra",
  edgeGroupCollapsedSize: 40,
};
