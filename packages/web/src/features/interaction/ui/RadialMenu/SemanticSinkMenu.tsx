import { useEffect } from "react";

import { useSinkSelectionStore } from "@/features/interaction/state/sinkSelectionStore";
import { SemanticSinkEditor } from "@/features/scene/ui/SemanticSinkEditor";

type SemanticSinkMenuProps = Readonly<{
  show: boolean;
  targetId: string | null;
  onClose: () => void;
}>;

export const SemanticSinkMenu = ({
  show,
  targetId,
  onClose,
}: SemanticSinkMenuProps) => {
  useEffect(() => {
    if (!show || !targetId) return;
    const current = useSinkSelectionStore.getState().selectedSink;
    if (current?.type !== "semanticSink" || current.id !== targetId) {
      useSinkSelectionStore.getState().selectSink({
        type: "semanticSink",
        id: targetId,
      });
    }
  }, [show, targetId]);

  if (!show || !targetId) return null;

  return (
    <div
      className="pointer-events-auto w-full max-w-[280px] rounded-xl border border-border bg-popover px-3 py-2.5 text-popover-foreground shadow-xl backdrop-blur"
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
    >
      <SemanticSinkEditor targetId={targetId} onClose={onClose} compact />
    </div>
  );
};
