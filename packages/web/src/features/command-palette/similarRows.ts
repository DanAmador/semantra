import type { CommandCandidate } from "@/entities/query/command/text";
import { similarNotesPalette } from "@/features/host-vault/similarNotesPalette";

/**
 * The plugin's "Similar notes" rows lead the list. `similar to <name>` asks for them alone: nothing
 * else reads it, not even as a path from "similar" to the name. The browser app gets `rest` back.
 */
export const withSimilarRows = (query: string, rest: CommandCandidate[]): CommandCandidate[] => {
  const found = similarNotesPalette()?.rows(query);
  if (!found) return rest;
  return found.only ? found.rows : [...found.rows, ...rest];
};
