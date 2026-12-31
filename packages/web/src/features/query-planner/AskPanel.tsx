import { ArrowUp, RotateCcw, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { giveAskConsent, hasAskConsent } from "./askConsent";
import { AskSendingNotice } from "./AskNotice";
import { AskTurnView, Suggestions } from "./AskTurnView";
import { usePlannerStore } from "./plannerStore";

import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useQueryContext } from "@/features/command-palette/useQueryContext";
import { BarePanelFrame } from "@/features/scene/panels/shared/BasePanel";
import { IconButton } from "@/shared/ui/primitives/icon-button";

/** Visible copy, so no em dashes. */
const COPY = {
  empty: "Ask about what is in your graph. The answer is written here, and what it is about lights up beside it.",
  starts: ["What are the most important notes, and how do they connect?", "What changed recently, and why?"],
  startsWithoutNotes: ["What are the most important things here, and how do they connect?"],
  first: "Ask a question",
  next: "Ask a follow-up",
  send: "Send",
  stop: "Stop",
  fresh: "New conversation",
} as const;

/** A conversation about the Scene, beside it: the graph stays in view while the answer is read. */
export const AskPanel = () => {
  const { turns, litId, draft, ask, askAgain, light, uncover, cancel, clear, takeDraft } = usePlannerStore();
  const { queryContext } = useQueryContext();
  const activeSourceId = useSceneDataSourceStore((state) => [...state.attachedSources.keys()][0]);
  const [text, setText] = useState("");
  const [agreed, setAgreed] = useState(hasAskConsent);
  const end = useRef<HTMLDivElement>(null);
  const newest = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const last = turns.at(-1);
  const busy = last?.phase === "planning" || last?.answer.status === "loading";

  const context = useMemo(() => ({ ...queryContext, ...(activeSourceId ? { activeSourceId } : {}) }), [queryContext, activeSourceId]);

  const send = useCallback(
    (question: string) => {
      if (!question.trim()) return;
      giveAskConsent();
      setAgreed(true);
      setText("");
      void ask(question, context);
    },
    [ask, context]
  );
  /** A question chosen, not typed: it waits in the box until the person has read once what it sends. */
  const offer = (question: string) => {
    if (agreed) send(question);
    else {
      setText(question);
      input.current?.focus();
    }
  };

  // The palette's question. Read when it comes, with the Scene as it is then.
  const offerNow = useRef(offer);
  offerNow.current = offer;
  useEffect(() => {
    if (draft === null) return;
    const question = takeDraft();
    if (question) offerNow.current(question);
  }, [draft, takeDraft]);

  useEffect(() => {
    // While it works, its progress at the end; once it is there, the question and the answer's first line.
    if (busy) end.current?.scrollIntoView?.({ block: "end" });
    else newest.current?.scrollIntoView?.({ block: "start" });
  }, [busy, turns.length, last?.phase, last?.answer.status]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!busy) send(text);
  };

  return (
    <BarePanelFrame>
      <div className="min-h-0 flex-1 overflow-auto px-3 py-2" aria-live="polite">
        {turns.length === 0 ? (
          <div className="flex flex-col gap-3">
            <p className="text-[13px] text-muted-foreground">{COPY.empty}</p>
            <Suggestions questions={queryContext.knownKinds.includes("note") ? COPY.starts : COPY.startsWithoutNotes} onAsk={offer} />
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {turns.map((turn) => (
              <div key={turn.id} ref={turn === last ? newest : undefined}>
                <AskTurnView
                  turn={turn}
                  lit={turn.id === litId}
                  newest={turn === last}
                  onAsk={offer}
                  onLight={() => void light(turn.id)}
                  onUncover={() => void uncover(turn.id)}
                  onSignedIn={() => void askAgain(turn.id, context)}
                />
              </div>
            ))}
          </div>
        )}
        <div ref={end} />
      </div>
      <div className="flex flex-col gap-1.5 border-t border-border px-3 py-2">
        <div className="flex items-end gap-1.5">
          <textarea
            ref={input}
            aria-label={turns.length === 0 ? COPY.first : COPY.next}
            placeholder={turns.length === 0 ? COPY.first : COPY.next}
            rows={2}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            // 16 px on a phone: a smaller field makes iOS zoom the page.
            className="min-h-0 flex-1 resize-none rounded-md border border-border bg-card px-2.5 py-1.5 text-base text-foreground placeholder:text-muted-foreground md:text-[13px]"
          />
          {busy ? (
            <IconButton icon={Square} label={COPY.stop} onClick={cancel} />
          ) : (
            <IconButton icon={ArrowUp} label={COPY.send} onClick={() => send(text)} disabled={!text.trim()} />
          )}
          {turns.length > 0 && (
            <IconButton icon={RotateCcw} label={COPY.fresh} onClick={clear} />
          )}
        </div>
        <AskSendingNotice after={`${turns.length}${busy ? " asking" : ""}`} />
      </div>
    </BarePanelFrame>
  );
};
