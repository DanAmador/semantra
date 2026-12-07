// packages/obsidian-plugin/src/host/protocol.ts
import { isAuthReturnCode } from "../../../web/src/shared/host/hostPort";

const MAX_PATH_LENGTH = 1024;

/**
 * A vault note's path from the `file` of `obsidian://semantra?do=show&file=…`, or null when it is
 * not a plain vault-relative path (an address is untrusted input: no absolute path, drive, `.` or
 * `..` segment, backslash or control character). A name without `.md` gets it, as Obsidian's own
 * `obsidian://open` leaves it off, and an upper-case `.MD` becomes `.md`.
 */
export const noteFromUri = (file: string): string | null => {
  if (!file || file.length > MAX_PATH_LENGTH || file !== file.trim()) return null;
  if (file.includes("\\") || [...file].some((char) => char.charCodeAt(0) < 32)) return null;
  if (file.startsWith("/") || /^[a-z]:/i.test(file)) return null;
  if (file.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  // The vault is case-sensitive: `Note.MD` is read as the note's own `.md` (F6).
  return /\.md$/i.test(file) ? `${file.slice(0, -3)}.md` : `${file}.md`;
};

export interface SemantraUriActions {
  /** A sign-in code that came back through the browser. */
  emitAuthReturn(code: string): void;
  /** Show this note in the Scene. Called only with a path that `isNote` accepted. */
  showNote(path: string): void;
  /** Whether the vault has this Markdown note. */
  isNote(path: string): boolean;
}

/**
 * `obsidian://semantra` in the public edition (ticket 012). `do=auth&code=` brings a browser
 * sign-in back; `do=show&file=` shows one note of the open vault. Anything else is ignored, and a
 * note is shown only when it is a vault-relative path of a note the vault has, so an address can
 * never name a file outside the vault.
 */
export const handleSemantraUri = (params: Record<string, string | undefined>, actions: SemantraUriActions): void => {
  if (params.do === "auth") {
    // The app's own rule for a sign-in code (`AUTH_RETURN_CODE`): anything else never reaches it.
    const { code } = params;
    if (isAuthReturnCode(code)) actions.emitAuthReturn(code);
    return;
  }
  if (params.do === "show" && params.file) {
    const path = noteFromUri(params.file);
    if (path && actions.isNote(path)) actions.showNote(path);
  }
};
