import { describe, expect, it } from "vitest";

import {
  DIRECTORY_MAX_RESULTS,
  assigneeSuggestions,
  graphUserSearchParams,
  mapGraphUsers,
  normalizeDirectoryQuery,
  personMatches,
  teamDiscipline,
} from "@/lib/ca/directory";

/** Sample people only. */
const ANA = { name: "Sample Ana Lopez", email: "ana@example.com" };
const BEN = { name: "Sample Ben Ortiz", email: "ben.ortiz@example.com" };

describe("normalizeDirectoryQuery", () => {
  it("trims and collapses whitespace", () => {
    expect(normalizeDirectoryQuery("  ana   lo ")).toBe("ana lo");
  });

  it("refuses queries too short or too long", () => {
    expect(normalizeDirectoryQuery("a")).toBeNull();
    expect(normalizeDirectoryQuery("   ")).toBeNull();
    expect(normalizeDirectoryQuery("x".repeat(101))).toBeNull();
  });

  it("removes quotes and backslashes, which would break out of a $search clause", () => {
    expect(normalizeDirectoryQuery('an"a\\" OR "mail:*')).toBe("an a OR mail:*");
  });
});

describe("graphUserSearchParams", () => {
  it("searches name and email of enabled member accounts", () => {
    const params = graphUserSearchParams("ana");
    expect(params.get("$search")).toBe('"displayName:ana" OR "mail:ana" OR "userPrincipalName:ana"');
    expect(params.get("$filter")).toBe("accountEnabled eq true and userType eq 'Member'");
    expect(params.get("$count")).toBe("true");
    expect(params.get("$select")).toBe("displayName,mail,userPrincipalName");
  });
});

describe("mapGraphUsers", () => {
  it("maps names and emails, falling back to the user principal name", () => {
    expect(
      mapGraphUsers({
        value: [
          { displayName: "Sample Ana Lopez", mail: "Ana@Example.com", userPrincipalName: "ana@example.com" },
          { displayName: "Sample Ben Ortiz", mail: null, userPrincipalName: "ben.ortiz@example.com" },
        ],
      }),
    ).toEqual([ANA, BEN]);
  });

  it("drops guests, accounts with no email, duplicates and junk", () => {
    expect(
      mapGraphUsers({
        value: [
          { displayName: "Guest", mail: "guest@other.com", userPrincipalName: "guest_other.com#EXT#@example.onmicrosoft.com" },
          { displayName: "Room", mail: null, userPrincipalName: "not-an-email" },
          { displayName: "Sample Ana Lopez", mail: "ana@example.com" },
          { displayName: "Sample Ana Lopez", mail: "ANA@example.com" },
          null,
          "x",
        ],
      }),
    ).toEqual([ANA]);
    expect(mapGraphUsers(null)).toEqual([]);
    expect(mapGraphUsers({ value: "x" })).toEqual([]);
  });

  it("uses the email when there is no display name, and caps the list", () => {
    const value = Array.from({ length: 20 }, (_, i) => ({ mail: `p${i}@example.com` }));
    const people = mapGraphUsers({ value });
    expect(people).toHaveLength(DIRECTORY_MAX_RESULTS);
    expect(people[0]).toEqual({ name: "p0@example.com", email: "p0@example.com" });
  });
});

describe("personMatches", () => {
  it("matches the start of the email, the name or a word of the name", () => {
    expect(personMatches(BEN, "ben.o")).toBe(true);
    expect(personMatches(BEN, "Sample B")).toBe(true);
    expect(personMatches(BEN, "ortiz")).toBe(true);
    expect(personMatches(BEN, "rtiz")).toBe(false);
    expect(personMatches(BEN, "  ")).toBe(false);
  });
});

describe("assigneeSuggestions", () => {
  it("puts the team's matches first, then the directory's, without duplicates or people already assigned", () => {
    const directory = [{ name: "Sample Ana Lopez (directory)", email: "ANA@example.com" }, BEN, { name: "Sample Al", email: "al@example.com" }];
    expect(
      assigneeSuggestions({ query: "a", team: [ANA, BEN], directory, assigned: ["al@example.com"] }),
    ).toEqual([ANA, BEN]);
  });

  it("offers team matches with no directory answer (offline)", () => {
    expect(assigneeSuggestions({ query: "ortiz", team: [ANA, BEN], directory: [], assigned: [] })).toEqual([BEN]);
  });

  it("offers only the team (all of it before anything is typed) when only the team can be assigned", () => {
    const team = [
      { ...ANA, role: "PC", projectCoordinator: true },
      { ...BEN, role: "Elec", discipline: "Electrical" },
    ];
    const directory = [{ name: "Sample Al", email: "al@example.com" }];
    expect(assigneeSuggestions({ query: "", team, directory, assigned: [], teamOnly: true })).toEqual(team);
    expect(assigneeSuggestions({ query: "  ", team, directory, assigned: [ANA.email], teamOnly: true })).toEqual([team[1]]);
    expect(assigneeSuggestions({ query: "al", team, directory, assigned: [], teamOnly: true })).toEqual([]);
    expect(assigneeSuggestions({ query: "ortiz", team, directory, assigned: [], teamOnly: true })).toEqual([team[1]]);
  });
});

describe("teamDiscipline", () => {
  it("shows the roster's discipline, else its role's label, else the role", () => {
    expect(teamDiscipline({ role: "Specialty Consultant", discipline: "Acoustics" })).toBe("Acoustics");
    expect(teamDiscipline({ role: "MP" })).toBe("Mechanical / Plumbing");
    expect(teamDiscipline({ role: "PC" })).toBe("Project Coordinator");
    expect(teamDiscipline({ role: "Kitchen" })).toBe("Kitchen");
    expect(teamDiscipline({ projectCoordinator: true })).toBe("Project Coordinator");
    expect(teamDiscipline({})).toBe("");
  });
});
