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
      className="pointer-events-auto min-w-[260px] max-w-[340px] rounded-xl border border-white/15 bg-slate-950/90 px-3 py-2 text-slate-100 shadow-xl backdrop-blur"
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
    >
      <SemanticSinkEditor targetId={targetId} onClose={onClose} compact />
    </div>
  );
};
