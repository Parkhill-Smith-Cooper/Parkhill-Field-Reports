import { describe, expect, it } from "vitest";

import { isLinkedToCaApp } from "@/lib/ca/projectLink";

describe("isLinkedToCaApp", () => {
  it("is true for projects picked from a project source", () => {
    expect(isLinkedToCaApp({ source: "ca-app" })).toBe(true);
    expect(isLinkedToCaApp({ source: "vantagepoint" })).toBe(true);
    expect(isLinkedToCaApp({ source: "mock" })).toBe(true);
  });

  it("is false for a project entered by hand", () => {
    expect(isLinkedToCaApp({ source: "manual" })).toBe(false);
  });
});
