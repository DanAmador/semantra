import { getHost } from "./currentHost";

/**
 * Whether Similar is on, not asked about yet, or off. Until it is "on", only something the person does
 * that needs Similar may start it, and nothing about it is said on the screen.
 */
export const similarMode = (): "ask" | "on" | "off" => getHost().similar?.mode() ?? "on";

/** The button for a message that needs Similar, as `sonner` takes an action; none where the host has no setting. */
export const similarSettingsAction = (): { label: string; onClick: () => void } | undefined => {
  const similar = getHost().similar;
  return similar && { label: "Open settings", onClick: () => similar.openSettings() };
};
