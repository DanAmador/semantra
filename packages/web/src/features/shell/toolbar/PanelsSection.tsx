import { PanelList } from "@/features/scene/dock/PanelList";

/** The corner popover's Panels list. `onToggled` runs after a row's toggle. */
export const PanelsSection = ({ onToggled }: { onToggled?: () => void } = {}) => (
  <PanelList label="Panels" density="compact" onToggled={onToggled} />
);
