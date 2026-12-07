/**
 * Exhaustiveness guard for `switch` over a discriminated union: put this in the `default` arm so
 * an unhandled new variant is a compile error instead of a silent runtime fallthrough.
 */
export const assertNever = (x: never): never => {
  throw new Error(`Unhandled variant: ${JSON.stringify(x)}`);
};
