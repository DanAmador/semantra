import { savedState } from "@/shared/host/hostStorage";

/** Whether the person has seen what a question sends, and sent one anyway. Asked once per browser, or per vault. */
const KEY = "semantra.ask.sends-to-google";

export const hasAskConsent = (): boolean => savedState.getItem(KEY) === "yes";

/** Where storage is off, the notice shows again next time. */
export const giveAskConsent = (): void => savedState.setItem(KEY, "yes");
