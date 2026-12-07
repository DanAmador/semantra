import { AlertTriangle, Play } from "lucide-react";
import type { ReactNode } from "react";

import { getChipStyles } from "./commandChips";

import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import type { QueryProposal, RemoteOperation } from "@/entities/query/model/remoteQuery";
import { cn } from "@/shared/lib/utils";
import { Badge, Button } from "@/shared/ui";

/** Chips here are the palette's chips, same vocabulary and sizing as a row's. */
const cnChip = (kind: string) => `shrink-0 px-1.5 py-0.5 ${getChipStyles(kind)}`;

/** A resolved term shown with its id, the only place a user can confirm e.g. "Berlin" bound to `Q64` (the city) not `Q183` (the country) before it runs. */
const ResolvedChip = ({ label, id }: { label: string; id?: string }) => (
  <Badge variant="outline" className={cnChip("query")}>
    {label}
    {id ? <span className="ml-1.5 text-emerald-500/70">{id}</span> : null}
  </Badge>
);

/** A term the connector could not resolve. Blocks Run. */
const UnresolvedChip = ({ role, text }: { role: string; text: string }) => (
  <Badge variant="outline" className={cnChip("effector")}>
    <AlertTriangle size={9} className="mr-1" />
    {text}
    <span className="ml-1.5 text-amber-500/70">{role}?</span>
  </Badge>
);

/** A bound, non-interactive value (a depth, a limit), quiet, not a reference. Plain words in
 * the UI sans font (#76); the canonical text below is the one monospace receipt. */
const Meta = ({ children }: { children: ReactNode }) => (
  <span className="self-center text-[11px] tabular-nums text-slate-500">{children}</span>
);

/** How far a lookup reaches, in words (#76: no "hop" jargon). */
const lookupReach = (depth: 0 | 1 | 2, direction: "in" | "out" | "both", limit: number): string => {
  if (depth === 0) return "the entity itself";
  const reach = depth === 1 ? "and its neighbors" : "and everything within two steps";
  const which = direction === "in" ? ", incoming links only" : direction === "out" ? ", outgoing links only" : "";
  return `${reach}${which}, up to ${limit}`;
};

/** The operation's terms as chips; every arm is spelled out rather than defaulted, so adding a `RemoteOperation` arm fails the build here. */
const operationChips = (operation: RemoteOperation): ReactNode => {
  switch (operation.kind) {
    case "lookup":
      return (
        <>
          <ResolvedChip label={operation.entity.label} id={operation.entity.id} />
          <Meta>{lookupReach(operation.depth, operation.direction, operation.limit)}</Meta>
        </>
      );
    case "path":
      return (
        <>
          {operation.sources.map((entity) => (
            <ResolvedChip key={`s:${entity.id}`} label={entity.label} id={entity.id} />
          ))}
          <Meta>→</Meta>
          {operation.targets.map((entity) => (
            <ResolvedChip key={`t:${entity.id}`} label={entity.label} id={entity.id} />
          ))}
          {operation.semantic?.intent ? (
            <Badge variant="outline" className={cnChip("effector")}>
              intent: {operation.semantic.intent}
            </Badge>
          ) : null}
        </>
      );
    case "match":
      return (
        <>
          <ResolvedChip label={operation.type.label} id={operation.type.id} />
          {operation.predicates.map((predicate) => (
            <ResolvedChip
              key={predicate.property.id}
              label={
                predicate.kind === "entity"
                  ? `${predicate.property.label}: ${predicate.value.label}`
                  : `${predicate.property.label} ${predicate.op} ${predicate.value}`
              }
              id={
                predicate.kind === "entity"
                  ? `${predicate.property.id}·${predicate.value.id}`
                  : predicate.property.id
              }
            />
          ))}
          <Meta>max {operation.limit}</Meta>
        </>
      );
    case "expand":
      return (
        <>
          <ResolvedChip label={operation.anchor.label} id={operation.anchor.id} />
          <ResolvedChip label={operation.property.label} id={operation.property.id} />
          <Meta>
            {operation.direction} · max {operation.limit}
          </Meta>
        </>
      );
    case "semantic":
      return (
        <>
          <ResolvedChip label={operation.text} />
          <Meta>
            threshold {operation.threshold01} · max {operation.limit}
          </Meta>
        </>
      );
    case "load":
      return operation.within ? (
        <Meta>
          within {operation.within.roots.join(", ")}
          {operation.within.hops && operation.within.hops !== 1 ? ` · ${operation.within.hops} hops` : ""}
        </Meta>
      ) : (
        <Meta>the source&apos;s whole graph</Meta>
      );
  }
};

/** What will run, shown live as the user types (not after a confirm step): reuses the suggestion row's shell and chip vocabulary so it reads as the list's top command, not a separate visual system. */
export const RemoteQueryProposalCard = ({
  proposal,
  selected = true,
  onRun,
}: {
  proposal: QueryProposal;
  /** Mirrors the suggestion rows' selected treatment; cmdk owns the state. */
  selected?: boolean;
  onRun?: () => void;
}) => {
  const runnable = proposal.unresolved.length === 0;
  return (
    <section
      aria-label="Remote query review"
      className={cn(
        "w-full rounded-lg border px-3 py-2.5 transition-all duration-150",
        selected
          ? "border-violet-500/30 bg-violet-500/10 shadow-[inset_0_1px_0_0_rgba(139,92,246,0.1)]"
          : "border-transparent"
      )}
    >
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm text-slate-100">
          {proposal.explanation}
        </span>
        <Button
          size="sm"
          disabled={!runnable}
          className="h-6 shrink-0 px-2 text-[11px]"
          onClick={(event) => {
            // stopPropagation: the card sits inside a cmdk item whose onSelect also runs the proposal, so an un-stopped click would dispatch twice.
            event.stopPropagation();
            void runQueryCommand({ family: "remote", proposal });
            onRun?.();
          }}
        >
          <Play size={11} /> Run
        </Button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Badge variant="outline" className={cnChip("source")}>
          {proposal.plan.sourceName}
        </Badge>
        <Badge variant="outline" className={cnChip("action")}>
          {proposal.plan.operation.kind}
        </Badge>
        {operationChips(proposal.plan.operation)}
        {proposal.unresolved.map((term) => (
          <UnresolvedChip key={`${term.role}:${term.text}`} role={term.role} text={term.text} />
        ))}
      </div>

      {/* Canonical text is the durable artifact (same string Scene Queries will print), shown quietly as a receipt, matching the rows' hint treatment. */}
      <p className="mt-2 truncate font-mono text-[10px] text-slate-500">
        {proposal.canonicalText}
      </p>

      {proposal.warnings.map((warning) => (
        <p key={warning} className="mt-1 text-[11px] text-amber-400/80">
          {warning}
        </p>
      ))}
    </section>
  );
};
