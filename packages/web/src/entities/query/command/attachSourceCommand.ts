import type { QueryCommand } from "./queryCommand";

type AttachSourceCommand = Extract<
  QueryCommand,
  { family: "structural"; kind: "attach" }
>;

/**
 * Builds the structural `attach` command that registers a source's graph in memory
 * (the attach half of attach-then-load); route through `runQueryCommand` so UI attach
 * affordances share the same mutation path as the grammar verb.
 */
export const attachSourceCommand = (
  input: Omit<AttachSourceCommand, "family" | "kind">,
): AttachSourceCommand => ({
  family: "structural",
  kind: "attach",
  ...input,
});
