import { Loader2 } from "lucide-react";

import { Skeleton } from "./primitives/skeleton";

import { cn } from "@/shared/lib/utils";


export type LoadingStateVariant = "spinner" | "skeleton";
export type LoadingStateSize = "sm" | "md";

export interface LoadingStateProps {
  /** `spinner` = `Loader2` + optional message; `skeleton` = pulsing bars for content-shaped placeholders. */
  variant?: LoadingStateVariant;
  /** `sm` matches inline/compact spinner rows; `md` matches standalone block rows. */
  size?: LoadingStateSize;
  /** Optional trailing copy, e.g. "Loading schema...". Spinner variant only. */
  message?: string;
  className?: string;
}

const SPINNER_SIZE_CLASS: Record<LoadingStateSize, string> = {
  sm: "h-3.5 w-3.5",
  md: "size-4",
};

const SKELETON_HEIGHT_CLASS: Record<LoadingStateSize, string> = {
  sm: "h-3",
  md: "h-4",
};

/** Single loading-state primitive with two visual variants; used both as a standalone block and as a `Suspense` fallback. */
export const LoadingState = ({
  variant = "spinner",
  size = "md",
  message,
  className,
}: LoadingStateProps) => {
  if (variant === "skeleton") {
    return (
      <div className={cn("flex flex-col gap-2", className)} role="status" aria-label={message ?? "Loading"}>
        <Skeleton className={cn("w-3/4", SKELETON_HEIGHT_CLASS[size])} />
        <Skeleton className={cn("w-full", SKELETON_HEIGHT_CLASS[size])} />
        <Skeleton className={cn("w-1/2", SKELETON_HEIGHT_CLASS[size])} />
      </div>
    );
  }

  return (
    <div
      className={cn("flex items-center gap-2 text-sm text-slate-400", className)}
      role="status"
      aria-label={message ?? "Loading"}
    >
      <Loader2 className={cn(SPINNER_SIZE_CLASS[size], "animate-spin")} />
      {message ? <span>{message}</span> : null}
    </div>
  );
};
