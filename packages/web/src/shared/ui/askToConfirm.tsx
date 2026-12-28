import { create } from "zustand";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/primitives/alert-dialog";

export interface Question {
  title: string;
  description?: string;
  /** What the yes button does, by its name ("Discard"), never "OK". */
  yes: string;
  no: string;
  destructive?: boolean;
  /** Takes the question back, as a no, when whoever asked goes away. */
  signal?: AbortSignal;
}

interface Asked extends Question {
  answer: (yes: boolean) => void;
}

const useAsked = create<{ asked: Asked | null }>(() => ({ asked: null }));

/**
 * Asks in Semantra's own dialog and resolves with the answer; Escape is a no. Unlike the system's box it
 * does not halt the app, so what it asks about must be left as it is until the answer comes. One question
 * at a time: a newer one answers the older with no.
 */
export const askToConfirm = (question: Question): Promise<boolean> =>
  new Promise((resolve) => {
    if (question.signal?.aborted) return resolve(false);
    useAsked.getState().asked?.answer(false);
    const takeBack = () => answer(false);
    const answer = (yes: boolean) => {
      question.signal?.removeEventListener("abort", takeBack);
      if (useAsked.getState().asked?.answer === answer) useAsked.setState({ asked: null });
      resolve(yes);
    };
    question.signal?.addEventListener("abort", takeBack, { once: true });
    useAsked.setState({ asked: { ...question, answer } });
  });

/** Where {@link askToConfirm} asks: mounted once with the app. */
export const ConfirmDialog = () => {
  const asked = useAsked((state) => state.asked);
  if (!asked) return null;
  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : asked.answer(false))}>
      <AlertDialogContent className="max-w-md" {...(asked.description ? {} : { "aria-describedby": undefined })}>
        <AlertDialogHeader>
          <AlertDialogTitle className="font-serif text-xl font-normal">{asked.title}</AlertDialogTitle>
          {asked.description ? <AlertDialogDescription>{asked.description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel>{asked.no}</AlertDialogCancel>
          <AlertDialogAction variant={asked.destructive ? "destructive" : undefined} onClick={() => asked.answer(true)}>
            {asked.yes}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
