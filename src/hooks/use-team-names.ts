import { useMemo } from "react";
import { setTeamNames } from "@/lib/team-names";

/**
 * Puts the active business's team names where teamName() reads them, while rendering and before the pages under it draw.
 * On its own, outside the React Compiler: written straight in BusinessProvider, the compiler saw a useMemo whose result
 * nobody used and removed it from the built site, so everyone was shown by the part of their e-mail before the @.
 */
export function useTeamNames(settings: { team_names?: Record<string, string> } | null | undefined) {
    "use no memo";
    useMemo(() => setTeamNames(settings?.team_names), [settings]);
}
