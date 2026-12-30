import type { AskAllowance } from "@semantra/core/api";
import { ANSWER_LIMITS } from "@semantra/core/api";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { askForPro, requestAllowance } from "./allowanceClient";
import type { AskGate } from "./askGate";
import { shareInWords, startsAgain } from "./askUse";

import { useAuth } from "@/shared/auth/AuthProvider";
import { isLocalOnly } from "@/shared/auth/localOnly";
import { signInTabUrl } from "@/shared/auth/signInReturn";
import { isProEnabled } from "@/shared/config/pro";

const buttonClass =
  "inline-flex w-fit items-center rounded-md border border-foreground/40 bg-foreground/10 px-2.5 py-1 text-[11px] font-medium text-foreground transition hover:bg-foreground/15 disabled:cursor-not-allowed disabled:opacity-50";

/** Read again when `after` changes: another question answered, or someone signed in. */
const useAllowance = (after?: string) => {
  const userId = useAuth().session?.user.id;
  const [allowance, setAllowance] = useState<AskAllowance | null>(null);
  // One person's use is never shown to the next.
  useEffect(() => setAllowance(null), [userId]);
  useEffect(() => {
    const controller = new AbortController();
    // Only something to show: without it the panel says nothing about it.
    requestAllowance(controller.signal).then(setAllowance, () => {});
    return () => controller.abort();
  }, [after, userId]);
  return [allowance, setAllowance] as const;
};

/**
 * Sign-in opens in a tab of its own, since the provider's page would take the graph and the
 * conversation with it. `onSignedIn` runs once this tab hears that someone signed in there.
 */
const SignInNotice = ({ onSignedIn }: { onSignedIn?: () => void }) => {
  const userId = useAuth().session?.user.id ?? null;
  const before = useRef(userId);
  useEffect(() => {
    if (userId === before.current) return;
    before.current = userId;
    if (userId) onSignedIn?.();
  }, [userId, onSignedIn]);
  // Signed in while this was out of sight, or before the app knew: not asked by itself, which could go round for ever.
  if (userId && onSignedIn) {
    return (
      <button type="button" onClick={onSignedIn} className={buttonClass}>
        Ask again
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12px] text-muted-foreground">
        An account gets free questions every month. Sign-in opens in a new tab{onSignedIn ? ", then your question is asked here" : ""}.
      </p>
      {/* `opener`, so the tab may close itself when it is done. */}
      <a href={signInTabUrl()} target="_blank" rel="opener" className={buttonClass}>
        Sign in to ask
      </a>
    </div>
  );
};

/** The month's use is used up: ask whether the person would want more. Nothing is sold here. */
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
  if (allowance?.plan === "pro") return <p className="text-[12px] text-muted-foreground">Asking starts again on {startsAgain()}.</p>;
  if (allowance?.wantsPro) {
    return <p className="text-[12px] text-foreground">Noted. You will get one email when Pro opens.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12px] text-muted-foreground">
        Free asking starts again on {startsAgain()}. Pro is planned at 5 euros a month, with several times as much use. It is not open yet.
      </p>
      <button type="button" onClick={() => void press()} disabled={sending} className={buttonClass}>
        I want Pro. Email me when it opens
      </button>
      {failed && <p className="text-[12px] text-foreground">That did not go through. Try again.</p>}
    </div>
  );
};

const Gate = ({ gate, onSignedIn }: { gate: AskGate; onSignedIn?: () => void }) => {
  if (gate === "sign-in") return <SignInNotice onSignedIn={onSignedIn} />;
  return isProEnabled() ? <ProInterest /> : null;
};

/** Roughly how much of the month is used: a bar, and the same in words. */
const UseBar = ({ share }: { share: number }) => {
  const words = shareInWords(share);
  return (
    <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
      <span
        role="meter"
        aria-label="Used this month"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
        aria-valuetext={words}
        className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-border"
      >
        {/* A first question is still something to see. */}
        <span className="block h-full rounded-full bg-foreground/70" style={{ width: `${share > 0 ? Math.max(share * 100, 4) : 0}%` }} />
      </span>
      <span>{share >= 1 ? `This month is used up. Asking starts again on ${startsAgain()}.` : words}</span>
    </div>
  );
};

/** What will leave this device, said before it does, and how much of the month is used. */
const Sending = ({ after }: { after?: string }) => {
  const [allowance] = useAllowance(after);
  return (
    <>
      {allowance && <UseBar share={allowance.share} />}
      <p className="text-[11px] text-muted-foreground">
        Asking sends your question, the names it finds and passages from up to {ANSWER_LIMITS.passages} notes to Google, to write
        the answer.
      </p>
    </>
  );
};

const NO_ALLOWANCE = [null, () => {}] as readonly [AskAllowance | null, Dispatch<SetStateAction<AskAllowance | null>>];

/** The public Obsidian plugin has no server to ask, so its build drops all of this. */
export const AskGateNotice = isLocalOnly ? () => null : Gate;
export const AskSendingNotice = isLocalOnly ? () => null : Sending;
export const AskUseBar = isLocalOnly ? () => null : UseBar;
export const useAskAllowance = isLocalOnly ? () => NO_ALLOWANCE : useAllowance;
