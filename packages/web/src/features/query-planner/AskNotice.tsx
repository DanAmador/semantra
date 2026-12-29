import type { AskAllowance } from "@semantra/core/api";
import { ANSWER_LIMITS } from "@semantra/core/api";
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { askForPro, requestAllowance } from "./allowanceClient";
import type { AskGate } from "./askGate";

import { isLocalOnly } from "@/shared/auth/localOnly";
import { isProEnabled } from "@/shared/config/pro";
import { ROUTES } from "@/shared/config/routes";

const buttonClass =
  "inline-flex w-fit items-center rounded-md border border-foreground/40 bg-foreground/10 px-2.5 py-1 text-[11px] font-medium text-foreground transition hover:bg-foreground/15 disabled:cursor-not-allowed disabled:opacity-50";

/** `asked`: read again after each question, so the count is the one after it. */
const useAllowance = (asked = 0) => {
  const [allowance, setAllowance] = useState<AskAllowance | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    // Only a count to show: without it the card says nothing about it.
    requestAllowance(controller.signal).then(setAllowance, () => {});
    return () => controller.abort();
  }, [asked]);
  return [allowance, setAllowance] as const;
};

const SignInNotice = () => {
  const location = useLocation();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12px] text-muted-foreground">Signed in, you get free questions every month.</p>
      <Link to={ROUTES.login} state={{ from: location }} className={buttonClass}>
        Sign in to ask
      </Link>
    </div>
  );
};

/** The month's free questions are used up: ask whether the person would want more. Nothing is sold here. */
const ProInterest = () => {
  const [allowance, setAllowance] = useAllowance();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const press = async () => {
    setSending(true);
    setFailed(false);
    try {
      setAllowance(await askForPro());
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };
  if (allowance?.plan === "pro") return <p className="text-[12px] text-muted-foreground">Your questions start again next month.</p>;
  if (allowance?.wantsPro) {
    return <p className="text-[12px] text-foreground">Noted. You will get one email when Pro opens.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12px] text-muted-foreground">
        Your free questions start again next month. Pro is planned at 5 euros a month, with more questions. It is not open yet.
      </p>
      <button type="button" onClick={() => void press()} disabled={sending} className={buttonClass}>
        I want Pro. Email me when it opens
      </button>
      {failed && <p className="text-[12px] text-foreground">That did not go through. Try again.</p>}
    </div>
  );
};

const Gate = ({ gate }: { gate: AskGate }) => {
  if (gate === "sign-in") return <SignInNotice />;
  return isProEnabled() ? <ProInterest /> : null;
};

/** What will leave this device, said before it does, and how many free questions are left. */
const Sending = ({ asked }: { asked?: number }) => {
  const [allowance] = useAllowance(asked);
  return (
    <p className="text-[11px] text-muted-foreground">
      Asking sends your question, the names it finds and passages from up to {ANSWER_LIMITS.passages} notes to Google, to write
      the answer.
      {allowance &&
        ` ${Math.max(allowance.limit - allowance.used, 0)} of ${allowance.limit} ${allowance.plan === "pro" ? "" : "free "}questions left this month.`}
    </p>
  );
};

/** The public Obsidian plugin has no server to ask, so its build drops all of this. */
export const AskGateNotice = isLocalOnly ? () => null : Gate;
export const AskSendingNotice = isLocalOnly ? () => null : Sending;
