import { isLocalOnly } from "@/shared/auth/localOnly";
import { isStaticMode } from "@/shared/config/staticMode";

/** Whether this build offers Ask: it needs a server, which the static demo and the public plugin do not have. */
export const askOffered = !isStaticMode && !isLocalOnly;
