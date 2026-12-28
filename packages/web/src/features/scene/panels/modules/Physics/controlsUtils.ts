import type { ForceParamValue, ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";

type PatchForceSpec = (
  id: string,
  patch: Partial<Pick<ForceSpec, "enabled" | "priority" | "params">>
) => void;

export const createForceParamSetter = <TParams>(
  spec: ForceSpec<TParams>,
  patchForceSpec: PatchForceSpec
) => {
  const params = (spec.params ?? {}) as TParams;
  return {
    params,
    setParam: (key: string, value: ForceParamValue) => {
      patchForceSpec(spec.id, {
        params: {
          ...(params as Record<string, ForceParamValue>),
          [key]: value,
        } as ForceSpec["params"],
      });
    },
  };
};

export const getSinks = <TSink>(params: { sinks?: readonly TSink[] } | null | undefined): TSink[] =>
  Array.isArray(params?.sinks) ? [...(params.sinks as readonly TSink[])] : [];

export const removeSinkById = <TSink extends { id?: unknown }>(
  sinks: readonly TSink[],
  id: string
) => sinks.filter((sink) => String(sink?.id ?? "") !== id);

export const updateSinkById = <TSink extends { id?: unknown }>(
  sinks: readonly TSink[],
  id: string,
  update: (sink: TSink) => TSink
) =>
  sinks.map((sink) => {
    if (String(sink?.id ?? "") !== id) return sink;
    return update(sink);
  });
