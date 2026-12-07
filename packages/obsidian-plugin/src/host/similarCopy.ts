// packages/obsidian-plugin/src/host/similarCopy.ts
// The words of Similar in the public edition (ticket 037): no Obsidian import, so a test can read them. No em dashes.

/** The words of the one question, and of the answers to it. No em dashes. */
export const SIMILAR_PROMPT = {
  title: "Find notes by meaning?",
  intro:
    "Similar finds notes that mean the same thing, not only notes that share words. It runs on this computer, and your notes are never uploaded for it.",
  needs: "To start, it downloads, once:",
  runtime: (megabytes: number) => `The runtime: about ${megabytes} MB, from the Semantra site and jsDelivr.`,
  model: "The language model: about 135 MB, from Hugging Face.",
  outro: "Semantra works without it. You can turn it on or off later in the Semantra settings.",
  yes: "Download Similar",
  no: "Not now",
  declined: "Similar is off. Turn it on in the Semantra settings when you want it.",
} as const;

export const SIMILAR_NOTICES = {
  starting: "Similar is starting its download.",
  downloading: (megabytes: number, percent: number) => `Similar is downloading its runtime, about ${megabytes} MB · ${percent}%`,
  done: "Similar is on. Its language model downloads the first time Semantra reads your notes.",
  failed: (reason: string) => reason,
  removed: "Similar's downloads were removed.",
} as const;
