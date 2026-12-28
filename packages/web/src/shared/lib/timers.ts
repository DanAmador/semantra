/**
 * The app's timers and animation frames, from one place. `self` is the window the app loaded in (a popped-out
 * pane keeps the main window's timers), and in a Worker the Worker itself. It is looked up at each call, so a
 * test's fake timers are the ones that run.
 */
/** What `setTimeout` and `setInterval` hand back. */
export type Timer = number;

export const setTimeout = (callback: () => void, delayMs?: number): Timer => self.setTimeout(callback, delayMs);
export const clearTimeout = (timer: Timer | undefined): void => self.clearTimeout(timer);
export const setInterval = (callback: () => void, everyMs?: number): Timer => self.setInterval(callback, everyMs);
export const clearInterval = (timer: Timer | undefined): void => self.clearInterval(timer);
export const requestAnimationFrame = (callback: FrameRequestCallback): number => self.requestAnimationFrame(callback);
export const cancelAnimationFrame = (frame: number): void => self.cancelAnimationFrame(frame);
