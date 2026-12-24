import { Fragment, type ReactNode } from "react";

import {
  FORCE_EDITOR_CONFIGS,
  forceFieldHint,
  getForceEditorConfig,
  resolveSliderValue,
  type ForceEditorConfig,
  type SliderParamRecord,
} from "./controlsConfig";
import {
  createForceParamSetter,
  getSinks,
  removeSinkById,
  updateSinkById,
} from "./controlsUtils";
import {
  ActionChipButton,
  ActionRow,
  ControlGrid,
  ForceEditorCard,
  SinkCard,
  Subsection,
} from "./shared";

import type {
  GravitySinksParams,
  SemanticShellFieldParams,
} from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import { sinkNames } from "@/features/interaction/lib/sinkNames";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { addSemanticSinkAt, clearSemanticSinks, patchSemanticSink, removeSemanticSink } from "@/features/scene/ui/semanticSinkInteractions";
import {
  DangerAction,
  LabeledControl,
  PanelEmptyState,
  SliderField,
  TextField,
} from "@/shared/ui";

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);


const renderConfiguredFields = ({
  params,
  setParam,
  groups,
  hintFor,
}: {
  params: SliderParamRecord;
  setParam: (key: string, value: number) => void;
  groups: ForceEditorConfig["groups"];
  /** What a field means in the layout that is on, where that is more than its label says. */
  hintFor?: (fieldKey: string) => string | undefined;
}) =>
  groups.map((group, groupIndex) => {
    const fields = group.fields.map((field) => {
      const value = resolveSliderValue(params[field.key], field.defaultValue);
      return (
        <SliderField
          key={field.key}
          label={field.label}
          value={value}
          min={field.min}
          max={field.max}
          step={field.step}
          description={hintFor?.(field.key) ?? field.description}
          onValueChange={(next) => setParam(field.key, next[0] ?? value)}
        />
      );
    });

    if (group.columns === 2) {
      return <ControlGrid key={`group-${groupIndex}`}>{fields}</ControlGrid>;
    }

    return <Fragment key={`group-${groupIndex}`}>{fields}</Fragment>;
  });

export const ForceParamsEditor = ({
  spec,
  patchForceSpec,
  chrome = true,
}: {
  spec: ForceSpec;
  patchForceSpec: (
    id: string,
    patch: Partial<Pick<ForceSpec, "enabled" | "priority" | "params">>,
  ) => void;
  chrome?: boolean;
}) => {
  const { params, setParam } = createForceParamSetter(spec, patchForceSpec);
  const config = getForceEditorConfig(spec.id);
  const layoutMode = useSimulationStore((state) => state.layoutMode);
  const wrap = (
    children: ReactNode,
    options?: { title?: string; contentClassName?: string },
  ) =>
    chrome ? (
      <ForceEditorCard title={options?.title} contentClassName={options?.contentClassName}>
        {children}
      </ForceEditorCard>
    ) : (
      <div className={options?.contentClassName ?? "space-y-3"}>{children}</div>
    );

  if (config && spec.id !== "gravitySinks" && spec.id !== "semanticSinks") {
    return wrap(
      <>
        {renderConfiguredFields({
          params: params as SliderParamRecord,
          setParam: (key, value) => setParam(key, value),
          groups: config.groups,
          hintFor: (fieldKey) => forceFieldHint(spec.id, fieldKey, layoutMode),
        })}
      </>,
      { title: config.title },
    );
  }

  if (spec.id === "gravitySinks") {
    const typedParams = params as GravitySinksParams;
    const sinks = getSinks(typedParams);
    const gravityConfig = FORCE_EDITOR_CONFIGS.gravitySinks;

    return wrap(
      <>
        {renderConfiguredFields({
          params: typedParams,
          setParam: (key, value) => setParam(key, value),
          groups: gravityConfig.groups,
        })}

        <Subsection title={capital(sinkNames().many)}>
          {sinks.length === 0 ? (
            <PanelEmptyState
              title={`No ${sinkNames().many}`}
              description={`Add ${sinkNames().gravity.toLowerCase()}s from the scene to tune this field.`}
              className="px-3 py-4"
            />
          ) : (
            sinks.map((sink) => {
              const id = String(sink?.id ?? "");
              const sinkStrength01 = Number.isFinite(sink?.strength01)
                ? (sink.strength01 ?? 1)
                : 1;

              return (
                <SinkCard
                  key={id}
                  id={id}
                  onDelete={() => setParam("sinks", removeSinkById(sinks, id))}
                >
                  <SliderField
                    label="Strength"
                    value={sinkStrength01}
                    min={0}
                    max={1}
                    step={0.01}
                    onValueChange={(value) => {
                      const next = value[0] ?? sinkStrength01;
                      setParam(
                        "sinks",
                        updateSinkById(sinks, id, (sinkItem) => ({
                          ...sinkItem,
                          strength01: next,
                        })),
                      );
                    }}
                  />
                </SinkCard>
              );
            })
          )}
        </Subsection>
      </>,
      { title: gravityConfig.title, contentClassName: "space-y-4" },
    );
  }

  if (spec.id === "semanticSinks") {
    const typedParams = params as SemanticShellFieldParams;
    const sinks = getSinks(typedParams);
    const semanticConfig = FORCE_EDITOR_CONFIGS.semanticSinks;

    const addSinkAtOrigin = () => {
      addSemanticSinkAt({ x: 0, y: 0, z: 0 }, { openEditor: false });
    };

    const clearSinks = () => {
      clearSemanticSinks();
    };

    return wrap(
      <>
        {renderConfiguredFields({
          params: typedParams,
          setParam: (key, value) => setParam(key, value),
          groups: semanticConfig.groups,
        })}

        <Subsection
          title={capital(sinkNames().many)}
          actions={
            <ActionRow>
              <ActionChipButton onClick={addSinkAtOrigin}>Add</ActionChipButton>
              <DangerAction onClick={clearSinks}>Clear</DangerAction>
            </ActionRow>
          }
        >
          {sinks.length === 0 ? (
            <PanelEmptyState
              title={`No ${sinkNames().semantic.toLowerCase()}s`}
              description={`Add a ${sinkNames().one} to tune query matching and shell radius.`}
              className="px-3 py-4"
            />
          ) : (
            sinks.map((sink) => {
              const id = String(sink?.id ?? "");
              const queryText = String(sink?.queryText ?? "");
              const threshold01 = Number.isFinite(sink?.threshold01)
                ? Number(sink.threshold01)
                : 0.35;
              const shell = sink?.shell ?? {};
              const legacyOuter = (shell as { outerRadius01?: number }).outerRadius01;
              const radius01 = Number.isFinite(shell?.radius01)
                ? Number(shell.radius01)
                : Number.isFinite(legacyOuter)
                  ? Number(legacyOuter)
                  : 0.08;

              return (
                <SinkCard
                  key={id}
                  id={id}
                  onDelete={() => removeSemanticSink(id)}
                >
                  <LabeledControl
                    label="Query"
                    valueSlot={
                      <span className="font-mono text-2xs text-muted-foreground">
                        threshold {(threshold01 * 100).toFixed(0)}%
                      </span>
                    }
                  >
                    <TextField
                      inputClassName="font-mono text-xs"
                      placeholder='Type a fuzzy query (e.g. "dragon")'
                      value={queryText}
                      onCommit={(next) => {
                        patchSemanticSink(id, { queryText: next });
                      }}
                    />
                  </LabeledControl>

                  <SliderField
                    label="Match threshold"
                    value={threshold01}
                    min={0}
                    max={1}
                    step={0.01}
                    onValueChange={(value) => {
                      const next = value[0] ?? threshold01;
                      patchSemanticSink(id, { threshold01: next });
                    }}
                  />

                  <SliderField
                    label="Radius"
                    value={radius01}
                    min={0}
                    max={1}
                    step={0.01}
                    onValueChange={(value) => {
                      const next = value[0] ?? radius01;
                      patchSemanticSink(id, { radius01: next });
                    }}
                  />
                </SinkCard>
              );
            })
          )}
        </Subsection>
      </>,
      { title: semanticConfig.title, contentClassName: "space-y-4" },
    );
  }

  return wrap(
    <>
      <PanelEmptyState
        title="No parameter editor yet"
        description="This force does not currently expose editable controls."
        className="px-3 py-4"
      />
    </>,
  );
};
