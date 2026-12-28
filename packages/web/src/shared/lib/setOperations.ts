export type SelectionMode = "add" | "remove" | "replace";
export type SelectionModeInput = SelectionMode | boolean | undefined;

export function setWith<T>(s: Set<T>, item: T): Set<T> {
  if (s.has(item)) return s;
  const next = new Set(s);
  next.add(item);
  return next;
}

export function setWithout<T>(s: Set<T>, item: T): Set<T> {
  if (!s.has(item)) return s;
  const next = new Set(s);
  next.delete(item);
  return next;
}

export function setToggle<T>(s: Set<T>, item: T): Set<T> {
  return s.has(item) ? setWithout(s, item) : setWith(s, item);
}

export function applySetOp<T>(
  current: Set<T>,
  items: ReadonlySet<T> | T[] | null,
  mode: SelectionMode
): Set<T> {
  if (items === null) {
    return mode === "remove" ? current : new Set<T>();
  }

  const source: ReadonlySet<T> = Array.isArray(items) ? new Set(items) : items;
  if (mode === "replace") {
    return new Set(source);
  }

  if (source.size === 0) {
    return current;
  }

  let next = current;
  if (mode === "add") {
    source.forEach((item) => {
      next = setWith(next, item);
    });
    return next;
  }

  source.forEach((item) => {
    next = setWithout(next, item);
  });
  return next;
}

export function resolveSelectionMode(
  input: SelectionModeInput,
  fallback: SelectionMode
): SelectionMode {
  if (typeof input === "boolean") {
    return input ? "add" : "replace";
  }
  if (input) {
    return input;
  }
  return fallback;
}
