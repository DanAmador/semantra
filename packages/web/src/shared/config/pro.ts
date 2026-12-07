/**
 * The one switch for Pro (#182): a build setting, `VITE_PRO=on|off`. Off, the build shows no trace
 * of Pro: no locked Save, no "Account and billing", no Pro Connector kind. Unset or anything but
 * "off" means on, so the hosted app keeps today's behaviour; the free plugin build sets it off.
 * Read on each call, not frozen at import, so a test can flip it. Do not recompute inline.
 */
export const isProEnabled = (): boolean => (import.meta.env as Record<string, string | undefined>).VITE_PRO !== "off";

/** The build's abilities: what this build offers beyond the free core. */
export const abilities = () => ({ pro: isProEnabled() });
