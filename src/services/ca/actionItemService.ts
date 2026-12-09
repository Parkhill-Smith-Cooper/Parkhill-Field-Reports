"use client";

import { apiGet, apiPut } from "@/services/apiClient";
import type { CaActionItem, CaTeamMember } from "@/types/ca";

export type ActionItemBody = Pick<
  CaActionItem,
  "pinId" | "reportId" | "status" | "assignees" | "dueDate" | "closedAt" | "createdAt" | "clientUpdatedAt" | "deleted"
>;

const base = (projectNumber: string) => `/api/ca/projects/${encodeURIComponent(projectNumber)}/action-items`;

export async function fetchCaActionItems(projectNumber: string): Promise<CaActionItem[]> {
  return (await apiGet<{ actionItems: CaActionItem[] }>(base(projectNumber))).actionItems;
}

/** Idempotent on the item id (derived from its pin's); the newer edit wins. */
export async function putCaActionItem(projectNumber: string, itemId: string, body: ActionItemBody): Promise<CaActionItem> {
  return (await apiPut<{ actionItem: CaActionItem }>(`${base(projectNumber)}/${encodeURIComponent(itemId)}`, body))
    .actionItem;
}

/** Who can be assigned on the project (its CA app team; empty when not linked). */
export async function fetchCaActionItemTeam(projectNumber: string): Promise<CaTeamMember[]> {
  return (await apiGet<{ team: CaTeamMember[] }>(`${base(projectNumber)}/team`)).team;
}
