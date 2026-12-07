"use client"

import { Toaster as Sonner } from "sonner"

import { useThemeStore } from "@/shared/lib/theme/themeStore"

type ToasterProps = React.ComponentProps<typeof Sonner>

// M6 (`.scratch/launch/audit/graph-ux-audit.md`): the toast stack and the
// scene's gesture hint (`features/shell/hint/GestureHint.tsx`) both sit in the
// viewport's bottom-left corner, so on first load the import toast used to
// land squarely on top of the hint for its whole ~5s duration. Sonner's own
// default bottom offset is 24px (`VIEWPORT_OFFSET` in sonner's source); this
// raises just that one side clear of the hint's box instead.
//
// The hint's own box (`GestureHint.tsx`, visible `md` and up only — below
// that it renders nothing, so there's nothing to clear) sits `py-1` (4px) +
// `border` (1px) top/bottom around its tallest child, the `h-6` (24px)
// dismiss button = 34px tall, plus the scene chrome zone's `md:p-4` (16px)
// bottom padding (`SceneChromeZones.tsx`) before its top edge = 50px above
// the viewport's bottom edge. This clears that with an 8px margin.
//
// This is the smaller of the two fixes the brief offered (one prop here,
// global toaster, vs. coupling the hint's own mount to toast lifecycle) — see
// `reports/chrome-touchups-report.md`. It's a one-line, app-wide nudge: every
// toast now sits 40px higher than before, everywhere, not only on the scene.
export const TOAST_BOTTOM_OFFSET_PX = 64

const Toaster = ({ ...props }: ToasterProps) => {
  // Toasts wear the page's theme (#131), from the same store as `<html data-theme>`.
  // Never "system": that follows the OS, not the viewer's choice, and drew
  // sonner's dark close button on a light page.
  const theme = useThemeStore((state) => state.theme)

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      position="bottom-left"
      offset={{ bottom: TOAST_BOTTOM_OFFSET_PX }}
      className="toaster group"
      // Explicit duration + closeButton: sonner pauses timers on window blur/hover, which caused multi-minute persistence.
      duration={5000}
      closeButton
      // The toast layer (tailwind.config.cjs, LAYERS): above dialogs and menus.
      style={{ zIndex: "var(--z-toast)" }}
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
          description: "group-[.toast]:text-muted-foreground",
          actionButton:
            "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton:
            "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
