import type { HTMLAttributes, ReactNode } from "react";

import { cn } from "@/shared/lib/utils";

export type PageErrorLayout = "inline" | "fill" | "screen" | "overlay";

export interface PageErrorProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  /** Short statement of what happened. */
  title: ReactNode;
  /** Plain explanation under the title. */
  description?: ReactNode;
  /** The one primary button (e.g. Retry, Reload, Try again). */
  action?: ReactNode;
  /** The one way back (e.g. Open the Scene, All Connectors, Start fresh). */
  back?: ReactNode;
  /** Optional status line under the actions (e.g. "Reloading in a moment."). */
  note?: ReactNode;
  /** Optional technical detail (e.g. dev-mode stack trace). */
  detail?: ReactNode;
  /**
   * How the error sits on the screen:
   * - `"inline"` (default): inside a Workbench `<main>` column.
   * - `"fill"`: centred inside its parent (`h-full w-full`, e.g. 3D scene or embedded pane).
   * - `"screen"`: centred in the viewport (`h-screen w-screen`, e.g. app-level crash).
   * - `"overlay"`: centred over the Scene (`pointer-events-none absolute inset-0 z-10`).
   */
  layout?: PageErrorLayout;
  /** ARIA live role: `"alert"` (default) or `"status"`. */
  role?: "alert" | "status";
  /** Heading element used for the title inside the card. */
  headingAs?: "h1" | "h2" | "p";
}

const WRAPPER_CLASS: Record<Exclude<PageErrorLayout, "inline">, string> = {
  fill: "flex h-full w-full items-center justify-center bg-background px-6",
  screen: "flex h-screen w-screen items-center justify-center bg-background px-6",
  overlay: "pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-6",
};

/**
 * The one shared view for every page-level error and not-found screen: what happened, one primary
 * button, and one way back. Uses semantic surface tokens so light, dark and Obsidian themes stay
 * consistent, and requires no router context so app-level error boundaries can render it directly.
 */
export const PageError = ({
  title,
  description,
  action,
  back,
  note,
  detail,
  layout = "inline",
  role = "alert",
  headingAs = "h2",
  className,
  ...rest
}: PageErrorProps) => {
  const Heading = headingAs;
  const card = (
    <div
      role={role}
      data-page-error=""
      {...rest}
      className={cn(
        "rounded-xl border border-border bg-card p-6 text-left text-sm text-card-foreground shadow-sm",
        layout !== "inline" && "w-full max-w-md",
        layout === "overlay" && "pointer-events-auto shadow-lg",
        className,
      )}
    >
      <Heading className="text-base font-semibold leading-snug tracking-tight text-foreground">
        {title}
      </Heading>
      {description ? (
        <p className="mt-1.5 max-w-xl text-sm text-muted-foreground">{description}</p>
      ) : null}
      {action || back ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {action}
          {back}
        </div>
      ) : null}
      {note ? <p className="mt-3 text-xs text-muted-foreground">{note}</p> : null}
      {detail}
    </div>
  );

  if (layout === "inline") return card;
  return <div className={WRAPPER_CLASS[layout]}>{card}</div>;
};
