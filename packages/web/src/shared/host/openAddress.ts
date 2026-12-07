import { getHost } from "./currentHost";
import { isHttpsAddress } from "./hostPort";

/**
 * Open a web address in a new tab: the host's own way outside the app when it has one and the
 * address is https (a host opens nothing else), else the browser's. Every connector's open action
 * goes through here.
 */
export const openAddress = (url: string): void => {
  const host = getHost();
  if (host.openExternal && isHttpsAddress(url)) host.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
};
