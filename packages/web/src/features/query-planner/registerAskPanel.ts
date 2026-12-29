import { AskPanel } from "./AskPanel";

import { registerPanel } from "@/features/scene/dock/panelRegistry";

/** The Ask Panel, only where a server can answer (`sceneBoot`). */
export const registerAskPanel = (): (() => void) =>
  registerPanel({
    id: "ask",
    label: "Ask",
    description: "Ask questions about the graph and follow them up",
    side: "right",
    Component: AskPanel,
  });
