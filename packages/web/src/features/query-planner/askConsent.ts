/** Whether the person has seen what a question sends, and sent one anyway. Asked once per browser. */
const KEY = "semantra.ask.sends-to-google";

export const hasAskConsent = (): boolean => {
  try {
    return localStorage.getItem(KEY) === "yes";
  } catch {
    return false;
  }
};

export const giveAskConsent = (): void => {
  try {
    localStorage.setItem(KEY, "yes");
  } catch {
    // Storage is off: the notice shows again next time.
  }
};
