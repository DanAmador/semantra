import type { HostPort } from "@/shared/host/hostPort";

/** One piece of the app's side of a host: started when the app mounts into it, stopped on unmount. */
export type HostGlue = (host: HostPort) => () => void;

/**
 * What an embedded mount starts (plugin spec §3), in `startHostGlue.ts`, which holds the order: the
 * end of Similar's Worker (first, so it stops last), the end of the other Workers, the vault sync, what was shown last (ticket 318), following the open note, the
 * vault node actions (Explore and Inspector), note previews, the theme, sign-in returns (the public
 * edition's, ticket 012), the host's commands. Tests
 * push and empty it directly.
 */
export const HOST_GLUE: HostGlue[] = [];
