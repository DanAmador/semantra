/** The first letter or digit in a word, in capitals; letters outside ASCII count. */
const firstLetter = (word: string): string | null => word.match(/[\p{L}\p{N}]/u)?.[0]?.toLocaleUpperCase() ?? null;

/**
 * The initials the account slot shows (#218): the first and last name's first letters, one letter
 * for a one-word name, else the email's first letter. Null when there is nothing to take them from;
 * the slot then shows a person icon.
 */
export const initialsFor = ({ name, email }: { name?: string | null; email?: string | null }): string | null => {
  const words = (name ?? "")
    .split(/\s+/)
    .map(firstLetter)
    .filter((letter): letter is string => letter !== null);
  if (words.length > 1) return `${words[0]}${words.at(-1)}`;
  if (words.length === 1) return words[0] ?? null;
  return firstLetter((email ?? "").split("@", 1)[0] ?? "");
};
