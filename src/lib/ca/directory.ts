import type { CaTeamMember } from "@/types/ca";

/**
 * People search for action-item assignees: the organisation's directory
 * (Microsoft Entra ID, through Microsoft Graph) by name or email. Shared by the
 * route, the Graph source and the editor.
 */

/** Shortest query that is searched; shorter ones match too much to be useful. */
export const DIRECTORY_MIN_QUERY = 2;
export const DIRECTORY_MAX_QUERY = 100;
/** Most people returned for one query. */
export const DIRECTORY_MAX_RESULTS = 8;

/**
 * The query as it is searched: trimmed, inner whitespace collapsed, and the
 * characters that would break out of a Graph `$search` clause (`"` and `\`)
 * removed. `null` when too short (or too long) to search.
 */
export function normalizeDirectoryQuery(raw: string): string | null {
  const q = raw.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim();
  if (q.length < DIRECTORY_MIN_QUERY || q.length > DIRECTORY_MAX_QUERY) return null;
  return q;
}

/**
 * The Graph `/users` query string for a normalized query: enabled member
 * accounts (no guests) whose display name or email starts a word with it.
 * `$search` needs the `ConsistencyLevel: eventual` header.
 */
export function graphUserSearchParams(query: string): URLSearchParams {
  return new URLSearchParams({
    $search: `"displayName:${query}" OR "mail:${query}" OR "userPrincipalName:${query}"`,
    $filter: "accountEnabled eq true and userType eq 'Member'",
    $select: "displayName,mail,userPrincipalName",
    $orderby: "displayName",
    $count: "true",
    $top: String(DIRECTORY_MAX_RESULTS * 2),
  });
}

/**
 * People from a Graph `/users` answer: each with an email (`mail`, else a
 * user principal name that is an email), never a guest (`#EXT#`), lower-cased
 * and without duplicates, at most `DIRECTORY_MAX_RESULTS`.
 */
export function mapGraphUsers(body: unknown): CaTeamMember[] {
  const value = (body as { value?: unknown } | null)?.value;
  if (!Array.isArray(value)) return [];
  const people: CaTeamMember[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const user = raw as { displayName?: unknown; mail?: unknown; userPrincipalName?: unknown };
    const upn = typeof user.userPrincipalName === "string" ? user.userPrincipalName : "";
    if (upn.includes("#EXT#")) continue;
    const candidate = typeof user.mail === "string" && user.mail.trim() ? user.mail : upn;
    const email = candidate.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen.has(email)) continue;
    seen.add(email);
    const name = typeof user.displayName === "string" && user.displayName.trim() ? user.displayName.trim() : email;
    people.push({ name, email });
    if (people.length >= DIRECTORY_MAX_RESULTS) break;
  }
  return people;
}

/** Whether a person matches what was typed: a word of the name, or the email, starts with it. */
export function personMatches(person: CaTeamMember, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  const name = person.name.toLowerCase();
  return (
    person.email.toLowerCase().startsWith(q) ||
    name.startsWith(q) ||
    name.split(/[\s.\-_]+/).some((word) => word.startsWith(q))
  );
}

/**
 * The CA app's labels for its roster roles (parkhill-ccr
 * `frontend/src/components/ProjectTeam.tsx` `ROLE_TO_DISCIPLINE`), for a
 * member whose roster entry has a role but no discipline.
 */
const CA_ROLE_DISCIPLINES: Record<string, string> = {
  PM: "Project Manager",
  PC: "Project Coordinator",
  "CA/RPR": "CA/RPR",
  Owner: "Owner",
  Contractor: "Contractor",
  Arch: "Architecture",
  Int: "Interiors",
  Elec: "Electrical",
  MP: "Mechanical / Plumbing",
  Civil: "Civil",
  Land: "Landscape",
  Survey: "Survey",
  Struc: "Structural",
};

/** A team member's discipline as the CA app shows it; "" when it says nothing. */
export function teamDiscipline(member: Pick<CaTeamMember, "role" | "discipline" | "projectCoordinator">): string {
  const discipline = member.discipline?.trim();
  if (discipline) return discipline;
  const role = member.role?.trim() ?? "";
  if (role) return CA_ROLE_DISCIPLINES[role] ?? role;
  return member.projectCoordinator ? CA_ROLE_DISCIPLINES.PC : "";
}

/**
 * The suggestions for what was typed: the project team's matches first, then
 * the directory's, without duplicates or people already assigned.
 *
 * `teamOnly` (a project linked to the CA app, whose team is known): only the
 * team is offered, all of it while nothing is typed, and nobody else can be
 * assigned.
 */
export function assigneeSuggestions(input: {
  query: string;
  team: CaTeamMember[];
  directory: CaTeamMember[];
  assigned: string[];
  teamOnly?: boolean;
}): CaTeamMember[] {
  const taken = new Set(input.assigned.map((e) => e.toLowerCase()));
  if (input.teamOnly) {
    const query = input.query.trim();
    return input.team.filter((m) => !taken.has(m.email.toLowerCase()) && (!query || personMatches(m, query)));
  }
  const out: CaTeamMember[] = [];
  for (const person of [...input.team.filter((m) => personMatches(m, input.query)), ...input.directory]) {
    const email = person.email.toLowerCase();
    if (taken.has(email)) continue;
    taken.add(email);
    out.push({ name: person.name, email });
    if (out.length >= DIRECTORY_MAX_RESULTS) break;
  }
  return out;
}
