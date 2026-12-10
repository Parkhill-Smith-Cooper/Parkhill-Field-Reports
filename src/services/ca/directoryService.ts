"use client";

import { apiGet } from "@/services/apiClient";
import type { CaTeamMember } from "@/types/ca";

/** People in the organisation's directory matching a name or email (see the route). */
export async function searchCaDirectory(query: string): Promise<CaTeamMember[]> {
  return (await apiGet<{ people: CaTeamMember[] }>(`/api/ca/directory/people?q=${encodeURIComponent(query)}`)).people;
}
