import type { HostCommand } from "@/shared/host/hostPort";

/**
 * The way a drop from the host (plugin spec §10) reaches the host's commands, with no runtime
 * imports: the Scene's drop target is on the browser app's eager path, so what it imports from
 * host-vault must bring nothing Obsidian-specific. `startHostCommands` registers its own `run` here
 * while it listens.
 */

/** A drop target's handlers for a host's drag: each says whether it claimed the event. */
export interface HostDropHandlers {
  onDragOver(event: DragEvent): boolean;
  onDragLeave(): void;
  onDrop(event: DragEvent): boolean;
}

let running: ((command: HostCommand) => void) | null = null;

/** Make `run` the way in; returns how to stop (only `run` itself is taken out). */
export const setHostCommandRunner = (run: (command: HostCommand) => void): (() => void) => {
  running = run;
  return () => {
    if (running === run) running = null;
  };
};

/**
 * Run a command as if the host had sent it: a drop goes this way, so it waits for a first import as
 * a command does, and a newer drop or command replaces its wait. With no command listener running
 * (no embedded mount) it says so and does nothing.
 */
export const runHostCommand = (command: HostCommand): void => {
  if (running) running(command);
  else console.warn("Semantra: Show in Semantra did nothing. The host's commands are not running.");
};
