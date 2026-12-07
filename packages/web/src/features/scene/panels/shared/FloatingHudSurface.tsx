import type { ComponentPropsWithoutRef, ElementType, ReactNode } from "react";

import { cn } from "@/shared/lib/utils";

export type FloatingHudSurfaceShape = "pill" | "panel";

type PolymorphicProps<T extends ElementType> = {
  as?: T;
  shape?: FloatingHudSurfaceShape;
  className?: string;
  children?: ReactNode;
} & Omit<ComponentPropsWithoutRef<T>, "as" | "className" | "children">;

/**
 * Shared glass/backdrop-blur wrapper for floating HUD chrome. Callers own
 * positioning/layout/interaction; this only unifies the surface treatment and
 * corner shape (`pill` = rounded-full, `panel` = rounded-xl).
 */
export const FloatingHudSurface = <T extends ElementType = "div">({
  as,
  shape = "pill",
  className,
  children,
  ...props
}: PolymorphicProps<T>) => {
  const Component = (as ?? "div") as ElementType;
  return (
    <Component
      className={cn(
        "border border-foreground/15 bg-card/80 shadow-lg backdrop-blur-sm",
        shape === "pill" ? "rounded-full" : "rounded-xl",
        className
      )}
      {...props}
    >
      {children}
    </Component>
  );
};
