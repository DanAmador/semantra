import { sinkNames } from "@/features/interaction/lib/sinkNames";
import { toFiniteNumber } from "@/shared/lib/math";
import { useSimulationConfigStore } from "@/shared/store";
import type { GravitySinksParams } from "@/shared/types/forces";

type SinkInspectorProps = Readonly<{
  show: boolean;
  targetId: string | null;
  onClose: () => void;
}>;

export const GravitySinkInspector = ({ show, targetId, onClose }: SinkInspectorProps) => {
  const { patchForceSpec, forceSpecs } = useSimulationConfigStore();

  if (!show) return <></>;
  if (!targetId) return <></>;

  const gravitySpec = forceSpecs.find((s) => s.id === "gravitySinks");
  const params = gravitySpec?.params as GravitySinksParams;
  const sinks = params?.sinks ?? [];
  const sink = sinks.find((s) => s.id === targetId);

  if (!sink) {
    return (
      <div className="w-80 rounded-xl border border-white/10 bg-slate-950/90 p-3 text-xs text-slate-100 shadow-xl">
        <div className="text-[11px] text-slate-400">{sinkNames().gravity}</div>
        <div className="mt-2 text-[11px] text-slate-300">Missing {sinkNames().one}: {targetId}</div>
        <button
          type="button"
          className="mt-3 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-[11px] text-slate-200 hover:bg-white/10"
          onClick={onClose}
        >
          Close
        </button>
      </div>
    );
  }

  const updateParams = (next: GravitySinksParams) => {
    patchForceSpec("gravitySinks", { params: next });
  };

  const mapping = (params.mapping as Record<string, number>) ?? {};

  const setMappingValue = (key: string, value: number) => {
    const nextMapping = { ...(mapping ?? {}), [key]: value };
    updateParams({ ...params, mapping: nextMapping });
  };

  const coreRadiusMin = toFiniteNumber(mapping.coreRadiusMin, 30);
  const coreRadiusMax = toFiniteNumber(mapping.coreRadiusMax, 650);
  const epsilonMin = toFiniteNumber(mapping.epsilonMin, 1.0);
  const epsilonMax = toFiniteNumber(mapping.epsilonMax, 160.0);
  const strengthMinExp10 = toFiniteNumber(mapping.strengthMinExp10, 4.0);
  const strengthMaxExp10 = toFiniteNumber(mapping.strengthMaxExp10, 7.0);
  const falloffMin = toFiniteNumber(mapping.falloffMin, 1.0);
  const falloffMax = toFiniteNumber(mapping.falloffMax, 2.6);
  const maxAccelMin = toFiniteNumber(mapping.maxAccelMin, 0.04);
  const maxAccelMax = toFiniteNumber(mapping.maxAccelMax, 20.0);

  return (
    <div
      className="w-80 rounded-xl border border-white/10 bg-slate-950/90 p-3 text-xs text-slate-100 shadow-xl"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] text-slate-400">{sinkNames().gravity} (debug)</div>
          <div className="font-mono text-[11px] text-slate-200 truncate">{targetId}</div>
        </div>
        <button
          type="button"
          className="rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/10"
          onClick={onClose}
        >
          Close
        </button>
      </div>

      <div className="mt-3 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] font-semibold text-slate-200">Mapping (normalized → physical)</div>
          <button
            type="button"
            className="text-[10px] rounded border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-red-200 hover:bg-red-500/15"
            onClick={() => {
              const nextSinks = sinks.filter((s) => String(s.id ?? "") !== targetId);
              updateParams({ ...params, sinks: nextSinks });
              onClose();
            }}
          >
            Delete {sinkNames().one}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {[
            ["coreRadiusMin", coreRadiusMin],
            ["coreRadiusMax", coreRadiusMax],
            ["epsilonMin", epsilonMin],
            ["epsilonMax", epsilonMax],
            ["strengthMinExp10", strengthMinExp10],
            ["strengthMaxExp10", strengthMaxExp10],
            ["falloffMin", falloffMin],
            ["falloffMax", falloffMax],
            ["maxAccelMin", maxAccelMin],
            ["maxAccelMax", maxAccelMax],
          ].map(([key, value]) => (
            <div key={String(key)} className="space-y-1">
              <label className="block text-[10px] text-slate-400 font-mono">{String(key)}</label>
              <input
                className="w-full rounded border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-mono text-slate-100"
                type="number"
                step="0.01"
                value={String(value)}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (!Number.isFinite(next)) return;
                  setMappingValue(String(key), next);
                }}
              />
            </div>
          ))}
        </div>

        <button
          type="button"
          className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-[11px] text-slate-200 hover:bg-white/10"
          onClick={() => {
            updateParams({ ...params, mapping: {} });
          }}
        >
          Reset mapping overrides
        </button>
      </div>
    </div>
  );
};
