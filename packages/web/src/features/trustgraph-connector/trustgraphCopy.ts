/** What the TrustGraph pane says. No em dashes (the owner reads them as an AI tell). */
export const TRUSTGRAPH_COPY = {
  checking: "Looking for TrustGraph…",
  unreachable:
    "TrustGraph is not running. It runs on this computer only: start it with pnpm trustgraph:up, then open this again.",
  collections: "Collections",
  noCollections: "No collections yet. Make one, then add documents to it.",
  newCollection: "New collection",
  newCollectionPlaceholder: "Name a collection",
  make: "Make",
  nameNeeded: "Give it a name with a letter or a digit.",
  nameTaken: "There is already a collection called {name}.",
  makeFailed: "TrustGraph did not make the collection.",
  counts: "{documents} documents · {facts} facts extracted",
  extracting: "Extracting. Facts appear as TrustGraph reads.",
  adding: "Adding {name}…",
  added: "{name} is in. TrustGraph is extracting it.",
  addFailed: "TrustGraph did not take {name}.",
  cannotRead: "{name} is not a PDF, text or Markdown file.",
  addDocuments: "Add documents",
  addToScene: "Add to Scene",
  inScene: "In the Scene",
  costSays: "Extraction asks Gemini about every passage, so it uses tokens: roughly 10 cents per 25 KB of text.",
} as const;

/** A collection id from a name: lowercase letters, digits and dashes, up to 63. */
export const collectionIdFromName = (name: string): string =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 63)
    .replace(/^-+|-+$/g, "");

const KINDS = {
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
} as const;

/** The MIME type TrustGraph reads a file as, by its extension, or `undefined` when it reads none. */
export const documentKindOf = (file: { name: string }): (typeof KINDS)[keyof typeof KINDS] | undefined => {
  const dot = file.name.lastIndexOf(".");
  const extension = dot < 0 ? "" : file.name.slice(dot + 1).toLowerCase();
  return Object.hasOwn(KINDS, extension) ? KINDS[extension as keyof typeof KINDS] : undefined;
};
