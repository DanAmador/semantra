import { createContext, useContext, useLayoutEffect, type ReactNode } from "react";

/** Kept for PanelContent, which still provides it; a Panel is only its body. */
export const PanelChromeContext = createContext<{ embedded: boolean }>({
  embedded: false,
});

/**
 * How a Panel opts out of the frame's padding and scroll (ticket 192). PanelContent provides it;
 * a Panel that lays itself out (its own foot pinned, its own scroller) renders {@link BarePanelFrame}.
 */
export const PanelFrameContext = createContext<{ setBare: (bare: boolean) => void } | null>(null);

/** Marks the Panel it is rendered in as laying itself out: the frame then pads and scrolls nothing. */
export const BarePanelFrame = ({ children }: { children: ReactNode }) => {
  const frame = useContext(PanelFrameContext);
  useLayoutEffect(() => {
    frame?.setBare(true);
    return () => frame?.setBare(false);
  }, [frame]);
  return <>{children}</>;
};

interface BasePanelProps {
  children: ReactNode;
  /** Opts out of the frame's scroll: the Panel scrolls itself. */
  disableScrollArea?: boolean;
  /** Opts out of the frame's padding. */
  noPadding?: boolean;
}

/** A pass-through: PanelContent owns padding and scroll. The props are the opt-out. */
export const BasePanel = ({ children, disableScrollArea = false, noPadding = false }: BasePanelProps) =>
  disableScrollArea || noPadding ? <BarePanelFrame>{children}</BarePanelFrame> : <>{children}</>;
