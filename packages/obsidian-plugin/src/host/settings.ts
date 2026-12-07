// packages/obsidian-plugin/src/host/settings.ts
/** The plugin's settings (ticket 008: a minimal settings tab). Pure. */
export interface SemantraSettings {
  followActiveNote: boolean;
  openOnStartup: boolean;
  localViewDepth: 1 | 2;
  /**
   * Similar in the public edition (ticket 037): "ask" until the person has answered the question about
   * downloading it, then "on" (yes) or "off" (no, or turned off in settings). The local edition keeps
   * its files in its folder and never reads this.
   */
  similar: "ask" | "on" | "off";
  /** Property names whose links are `up` links, and `related` links. Matched without regard to case. */
  upKeys: string[];
  relatedKeys: string[];
}

export const DEFAULT_SETTINGS: SemantraSettings = {
  followActiveNote: true,
  openOnStartup: false,
  localViewDepth: 1,
  similar: "ask",
  upKeys: ["up"],
  relatedKeys: ["related"],
};

/** A comma list as names; an empty or unreadable list is the default. */
export const keyList = (value: unknown, fallback: string[]): string[] => {
  const names = (Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [])
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return names.length > 0 ? names : fallback;
};

export const readSettings = (data: unknown): SemantraSettings => {
  const raw = (typeof data === "object" && data !== null ? data : {}) as Partial<Record<keyof SemantraSettings, unknown>>;
  return {
    followActiveNote: typeof raw.followActiveNote === "boolean" ? raw.followActiveNote : DEFAULT_SETTINGS.followActiveNote,
    openOnStartup: typeof raw.openOnStartup === "boolean" ? raw.openOnStartup : DEFAULT_SETTINGS.openOnStartup,
    localViewDepth: raw.localViewDepth === 2 ? 2 : 1,
    similar: raw.similar === "on" || raw.similar === "off" ? raw.similar : "ask",
    upKeys: keyList(raw.upKeys, DEFAULT_SETTINGS.upKeys),
    relatedKeys: keyList(raw.relatedKeys, DEFAULT_SETTINGS.relatedKeys),
  };
};
