import { AlertTriangle, Eye, Loader2 } from "lucide-react";
import type { ReactNode } from "react";

import { AskGateNotice } from "./AskNotice";
import type { RankedAnswer } from "./compileRank";
import type { AskTurn, PlanAnswer } from "./plannerStore";

import { claimFrameRequest } from "@/features/scene/camera/resultFraming";
import { cn } from "@/shared/lib/utils";

/**
 * One question of the conversation and its answer: the words first, then how what they name is joined,
 * then what it did to the Scene. Every name moves the camera to its node.
 */

const actionClass =
  "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground transition hover:bg-muted";

interface AskTurnViewProps {
  turn: AskTurn;
  /** Its answer is the one lit in the Scene. */
  lit: boolean;
  /** The newest turn alone offers what to ask next. */
  newest: boolean;
  onAsk: (text: string) => void;
  onLight: () => void;
  onUncover: () => void;
  /** Signed in at this turn's gate: ask it again. */
  onSignedIn: () => void;
}

export const AskTurnView = ({ turn, lit, newest, onAsk, onLight, onUncover, onSignedIn }: AskTurnViewProps) => (
  <article aria-label={turn.prompt} data-testid="ask-turn" className="flex flex-col gap-2.5">
    <h3 className="self-end rounded-md bg-muted px-2.5 py-1.5 text-[13px] font-normal text-foreground">{turn.prompt}</h3>

    {turn.phase === "planning" && (
      <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        {turn.status}…
      </p>
    )}

    {turn.phase === "error" && (
      <div className="flex flex-col items-start gap-2">
        <p className="flex items-start gap-2 text-[13px] text-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {turn.message}
        </p>
        {turn.gate ? (
          newest && <AskGateNotice gate={turn.gate} onSignedIn={onSignedIn} />
        ) : (
          <button type="button" className={actionClass} onClick={() => onAsk(turn.prompt)}>
            Try again
          </button>
        )}
      </div>
    )}

    {turn.phase === "done" && (
      <>
        {turn.local && (
          <p className="text-[12px] text-foreground">{turn.local} This was worked out on this device, so there is no written answer.</p>
        )}
        {newest && turn.gate && <AskGateNotice gate={turn.gate} onSignedIn={onSignedIn} />}
        {turn.answer.status === "none" && turn.plan?.explanation && <p className="text-[13px] text-foreground">{turn.plan.explanation}</p>}
        <AnswerLine answer={turn.answer} {...(newest ? { onSignedIn } : {})} />
        {turn.ranked && (turn.ranked.rows.length > 0 || turn.ranked.chains.length > 0 || turn.ranked.both) && <RankedList ranked={turn.ranked} />}
        {turn.problems.map((problem) => (
          <p key={problem} className="text-[12px] text-foreground">
            Skipped. {problem}
          </p>
        ))}
        {(turn.plan?.unresolved.length ?? 0) > 0 && (
          <p className="text-[11px] text-muted-foreground">Not in this Scene: {turn.plan!.unresolved.join(", ")}</p>
        )}
        {turn.covered && (
          <p className="flex items-center gap-2 text-[12px] text-foreground">
            {turn.covered.count === 1 ? "One of these nodes is" : `${turn.covered.count} of these nodes are`} hidden by an earlier step.
            <button type="button" onClick={onUncover} className={cn(actionClass, "shrink-0")}>
              Show them
            </button>
          </p>
        )}
        {turn.did.length > 0 && <p className="text-[11px] text-muted-foreground">{turn.did.join(". ")}.</p>}
        {!lit && turn.lightIds.length > 0 && (
          <button type="button" onClick={onLight} className={cn(actionClass, "self-start")}>
            <Eye className="h-3 w-3" aria-hidden />
            Show this one again
          </button>
        )}
        {newest && turn.answer.status !== "loading" && turn.followUps.length > 0 && <Suggestions questions={turn.followUps} onAsk={onAsk} />}
      </>
    )}
  </article>
);

const NodeButton = ({ id, children }: { id: string; children: ReactNode }) => (
  <button
    type="button"
    onClick={() => claimFrameRequest([id])}
    className="rounded px-0.5 text-left font-medium text-foreground underline decoration-signal/70 underline-offset-2 hover:bg-muted"
  >
    {children}
  </button>
);

export const Suggestions = ({ questions, onAsk }: { questions: readonly string[]; onAsk: (text: string) => void }) => (
  <div className="flex flex-col items-start gap-1.5">
    {questions.map((question) => (
      <button
        key={question}
        type="button"
        onClick={() => onAsk(question)}
        className="rounded-md border border-border bg-card px-2 py-1 text-left text-[12px] text-foreground hover:bg-muted"
      >
        {question}
      </button>
    ))}
  </div>
);

/**
 * What a step found: each ranked node with its number, what the number counts, and the chains between
 * them. An arrow points the way its link runs, so "A rests on B" never reads backwards.
 */
const RankedList = ({ ranked }: { ranked: RankedAnswer }) => (
  <div className="flex flex-col gap-2 text-[12px]" data-testid="plan-ranking">
    {ranked.rows.length > 0 && (
    <ol className="flex flex-col gap-0.5">
      {ranked.rows.map((row, at) => (
        <li key={row.id} className="flex items-baseline gap-2">
          <span className="w-4 shrink-0 text-right tabular-nums text-muted-foreground">{at + 1}</span>
          <NodeButton id={row.id}>{row.label}</NodeButton>
          <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
            {row.value.toLocaleString("en-US")} {row.each}
          </span>
        </li>
      ))}
    </ol>
    )}
    {ranked.rows.length > 0 && <p className="text-[11px] text-muted-foreground">Ordered by {ranked.measure}.</p>}
    {ranked.both && (
      <p data-testid="about-both">
        <span className="text-muted-foreground">About both: </span>
        {ranked.both.map((stop, at) => (
          <span key={stop.id}>
            {at > 0 && ", "}
            <NodeButton id={stop.id}>{stop.label}</NodeButton>
          </span>
        ))}
      </p>
    )}
    {ranked.chains.length > 0 && (
      <ul aria-label="How they connect" className="flex flex-col gap-1">
        {ranked.chains.map((chain) => (
          <li key={chain.stops.map((stop) => stop.id).join("|")} data-testid="plan-chain">
            {chain.stops.map((stop, at) => {
              const link = at > 0 ? chain.links[at - 1] : undefined;
              return (
                <span key={stop.id}>
                  {link && (
                    <span className="text-muted-foreground">
                      {link.target === stop.id ? ` ${link.relation} → ` : ` ← ${link.relation} `}
                    </span>
                  )}
                  <NodeButton id={stop.id}>{stop.label}</NodeButton>
                </span>
              );
            })}
          </li>
        ))}
      </ul>
    )}
    {ranked.rows.length > 0 && ranked.apart.length > 0 && (
      <p className="text-[11px] text-muted-foreground">
        {ranked.chains.length > 0
          ? `No short chain found to: ${ranked.apart.map((node) => node.label).join(", ")}`
          : "No short chain connects them."}
      </p>
    )}
  </div>
);

/**
 * The answer's text, each `[n:id]` marker turned into a button that moves the camera to its node.
 * The server writes the name and then the marker, so that written name is the button; a bare
 * marker becomes the node's label.
 */
const MARKER = /\[n:([^\]]+)\]/g;

/** `onSignedIn` on the newest turn alone: an older one's gate is history. */
const AnswerLine = ({ answer, onSignedIn }: { answer: PlanAnswer; onSignedIn?: () => void }) => {
  if (answer.status === "none") return null;
  if (answer.status === "loading") {
    return (
      <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-signal" aria-hidden />
        Writing the answer…
      </p>
    );
  }
  if (answer.status === "failed") {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-[12px] text-foreground">{answer.message} The graph shows what was found.</p>
        {onSignedIn && answer.gate && <AskGateNotice gate={answer.gate} onSignedIn={onSignedIn} />}
      </div>
    );
  }
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of answer.text.matchAll(MARKER)) {
    const id = match[1];
    const label = answer.labels[id] ?? id;
    const before = answer.text.slice(last, match.index);
    const start = before.trimEnd().length - label.length;
    const written = start >= 0 ? before.slice(start).trimEnd() : "";
    const named = written.toLowerCase() === label.toLowerCase();
    parts.push(named ? before.slice(0, start) : before);
    parts.push(
      <NodeButton key={`${match.index}`} id={id}>
        {named ? written : label}
      </NodeButton>
    );
    last = match.index + match[0].length;
  }
  parts.push(answer.text.slice(last));
  return (
    <div className="flex flex-col gap-1">
      <p data-testid="plan-answer" className="whitespace-pre-line text-[13px] leading-relaxed text-foreground">
        {parts}
      </p>
      <p className="text-[11px] text-muted-foreground">
        {answer.passages === 0
          ? "Written from names and links only. No note text was read."
          : `Written from passages of ${answer.passages} ${answer.passages === 1 ? "note" : "notes"}.`}
      </p>
    </div>
  );
};

