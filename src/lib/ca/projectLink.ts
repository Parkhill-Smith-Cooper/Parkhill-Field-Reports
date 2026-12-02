import type { CaProject } from "@/types/ca";

/**
 * True when the project was picked from a project source (the CA application,
 * or VantagePoint standing in for it, or the mock sample list), so its number
 * is the CA application's number for it.
 *
 * A project typed in by hand ("manual") is not tied to the CA application:
 * nothing is pulled in from it for that project, so a number that happens to
 * match one there never brings in someone else's drawing set. Its drawings
 * are added by hand.
 */
export function isLinkedToCaApp(project: Pick<CaProject, "source">): boolean {
  return project.source !== "manual";
}
