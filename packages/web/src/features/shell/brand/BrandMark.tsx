import { cn } from "@/shared/lib/utils";

/** The mark's own size (the chrome budget reads it). */
export const BRAND_MARK_CLASS = "h-5 w-5 shrink-0";

/** Semantra's mark: three linked nodes (the favicon's figure), drawn in the current colour. */
export const BrandMark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 64 64" aria-hidden="true" className={cn(BRAND_MARK_CLASS, className)}>
    <line x1="16" y1="20" x2="48" y2="24" stroke="currentColor" strokeWidth="4" opacity="0.55" />
    <line x1="48" y1="24" x2="32" y2="48" stroke="currentColor" strokeWidth="4" opacity="0.55" />
    <circle cx="16" cy="20" r="8" fill="currentColor" />
    <circle cx="48" cy="24" r="8" fill="currentColor" />
    <circle cx="32" cy="48" r="8" fill="currentColor" />
  </svg>
);
