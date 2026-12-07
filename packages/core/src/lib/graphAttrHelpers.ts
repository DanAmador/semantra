/** Generic typed boolean-attribute reader, tolerant of missing/null attr bags. */
export const readBooleanAttr = (
  attrs: object | undefined | null,
  key: string,
  fallback: boolean
): boolean =>
  ((attrs as Record<string, unknown> | undefined)?.[key] as boolean | undefined) ??
  fallback;

export const isEntityActive = (
  attrs: { active?: unknown } | undefined | null
): boolean => (attrs?.active as boolean | undefined) ?? true;

export const isEntityCollapsed = (
  attrs: { isCollapsed?: unknown } | undefined | null
): boolean => (attrs?.isCollapsed as boolean | undefined) ?? false;

export const isEntityDimmed = (
  attrs: { isDimmed?: unknown } | undefined | null
): boolean => (attrs?.isDimmed as boolean | undefined) ?? false;
