import { useEffect, useState } from "react";
import { toast } from "sonner";

import type { CommandCandidate, QueryTextContext } from "@/entities/query/command/text";
import { applyPlan } from "@/features/query-planner/applyPlan";
import { planLocally } from "@/features/query-planner/localAsk";
import { readPlannerScene } from "@/features/query-planner/readPlannerScene";
import type { PlannerOutcome } from "@/features/query-planner/runPlanner";

/**
 * "How is A connected to B" and "what is around A", answered on this device where the build has no
 * Ask: the row says what it will draw, and Enter draws it. Word rules only, so nothing is loaded.
 */
const LOCAL_ANSWER_ROW_ID = "local-answer";
export const isLocalAnswerRow = (row: { id: string }): boolean => row.id === LOCAL_ANSWER_ROW_ID;

const answerRow = (label: string): CommandCandidate => ({
  id: LOCAL_ANSWER_ROW_ID,
  label,
  group: "Traversal",
  confidence: 1,
  program: { sourceText: "", statements: [] },
  commands: [],
  diagnostics: [],
  chips: [],
  disabled: false,
});

/**
 * The answer to `question`, or a null row while there is none; `ready` once it is worked out, an answer or not.
 * `question` is null where nothing is to be answered.
 */
export const useLocalAnswer = (question: string | null, context: QueryTextContext): { row: CommandCandidate | null; ready: boolean; run: () => void } => {
  const [answer, setAnswer] = useState<{ question: string; found: { outcome: PlannerOutcome; row: CommandCandidate } | null } | null>(null);
  useEffect(() => {
    if (question === null) return;
    let live = true;
    const { compileContext } = readPlannerScene(context);
    planLocally(question, compileContext, { embed: null, sceneRoute: context.sceneRoute })
      .then((asked) => {
        if (!live) return;
        const outcome = asked && "outcome" in asked && asked.outcome.compiled.steps.length > 0 ? asked.outcome : null;
        setAnswer({ question, found: outcome && { outcome, row: answerRow(outcome.plan.label) } });
      })
      .catch(() => {
        // No answer is an answer too: the row stays away and the list goes on.
        if (live) setAnswer({ question, found: null });
      });
    return () => {
      live = false;
    };
  }, [question, context]);
  const ready = answer !== null && answer.question === question;
  const current = ready ? answer.found : null;
  return {
    row: current?.row ?? null,
    ready,
    run: () => {
      if (!current) return;
      const { plan, compiled } = current.outcome;
      applyPlan(plan.label, compiled, context.activeSourceId ? { sourceId: context.activeSourceId } : {}).catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : "That could not be drawn")
      );
    },
  };
};
