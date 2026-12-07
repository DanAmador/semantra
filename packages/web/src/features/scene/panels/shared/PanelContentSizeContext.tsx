import { createContext, type ReactNode } from "react";

interface PanelContentSize {
  width: number;
  height: number;
}

const PanelContentSizeContext = createContext<PanelContentSize | null>(null);

export const PanelContentSizeProvider = ({
  children,
  size,
}: {
  children: ReactNode;
  size: PanelContentSize;
}) => {
  return (
    <PanelContentSizeContext.Provider value={size}>
      {children}
    </PanelContentSizeContext.Provider>
  );
};
