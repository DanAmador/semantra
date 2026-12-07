export type StringSetInput =
  | string
  | string[]
  | Set<string>
  | null
  | undefined;

export const normalizeOptionalStringSetInput = (
  input: StringSetInput
): Set<string> | null => {
  if (input === null || input === undefined) {
    return null;
  }
  if (input instanceof Set) {
    return new Set(input);
  }
  if (Array.isArray(input)) {
    return new Set(input);
  }
  return new Set([input]);
};

export const normalizeStringSetInput = (input: StringSetInput): Set<string> =>
  normalizeOptionalStringSetInput(input) ?? new Set<string>();

export const stringSetsEqual = (
  left: ReadonlySet<string>,
  right: ReadonlySet<string>
) => left.size === right.size && Array.from(right).every((value) => left.has(value));
