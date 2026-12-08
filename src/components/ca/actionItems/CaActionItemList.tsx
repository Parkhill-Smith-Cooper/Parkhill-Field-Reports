"use client";

import { Badge, Box, Button, HStack, NativeSelect, Spinner, Stack, Text, Wrap } from "@chakra-ui/react";
import Link from "next/link";
import { useState } from "react";
import { LuCalendar, LuClipboardCheck, LuMapPin, LuUser } from "react-icons/lu";

import { EmptyState } from "@/components/EmptyState";
import { notifyError } from "@/components/ui/toaster";
import { useCaProject } from "@/context/CaProjectContext";
import { useCaActionItems, useCaTeam, type CaActionItemView } from "@/hooks/ca/useCaActionItems";
import { useCaPins } from "@/hooks/ca/useCaPins";
import { useCaReports } from "@/hooks/ca/useCaReports";
import { isOverdue } from "@/lib/ca/actionItems";
import { isPlaced, numberPins, pinName } from "@/lib/ca/pins";
import { isLinkedToCaApp } from "@/lib/ca/projectLink";
import { caReportPath } from "@/lib/ca/routes";
import {
  CA_ACTION_ITEM_STATUSES,
  CA_ACTION_ITEM_STATUS_LABELS,
  type CaActionItemStatus,
} from "@/types/ca";

import { CaActionItemCcrStatus, CaActionItemStatusBadge } from "./CaActionItemParts";

type Filter = CaActionItemStatus | "all";

const FILTERS: { key: Filter; label: string }[] = [
  ...CA_ACTION_ITEM_STATUSES.map((s) => ({ key: s as Filter, label: CA_ACTION_ITEM_STATUS_LABELS[s] })),
  { key: "all", label: "All" },
];

const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * The project's action items: observations flagged in reports for
 * follow-up. Only items raised in Field Reports; on a project linked to the
 * CA app they are mirrored there, and closing one in either app closes it
 * in both. Works offline from this device's copies.
 */
export function CaActionItemList() {
  const { projectNumber, project } = useCaProject();
  const { actionItems, loaded, edit } = useCaActionItems(projectNumber);
  const { allPins } = useCaPins(projectNumber);
  const { reports } = useCaReports(projectNumber);
  const team = useCaTeam(projectNumber);
  const linked = isLinkedToCaApp(project);
  const [filter, setFilter] = useState<Filter>("open");

  const numbers = numberPins(allPins);
  const pinsById = new Map(allPins.map((p) => [p.id, p]));
  const reportsById = new Map(reports.map((r) => [r.id, r]));
  const nameOf = (email: string) => team.find((m) => m.email === email)?.name ?? email;
  const today = todayLocal();

  const counts = new Map<Filter, number>([["all", actionItems.length]]);
  for (const s of CA_ACTION_ITEM_STATUSES) counts.set(s, actionItems.filter((i) => i.status === s).length);
  const shown = actionItems
    .filter((i) => filter === "all" || i.status === filter)
    // Soonest due first; items without a due date after, newest first.
    .sort((a, b) =>
      a.dueDate && b.dueDate
        ? a.dueDate.localeCompare(b.dueDate)
        : a.dueDate
          ? -1
          : b.dueDate
            ? 1
            : b.createdAt.localeCompare(a.createdAt),
    );

  async function setStatus(item: CaActionItemView, status: CaActionItemStatus) {
    try {
      await edit({ id: item.pinId, reportId: item.reportId }, { status });
    } catch (error) {
      notifyError("Could not update the action item", error);
    }
  }

  return (
    <Stack gap="5" py="4" data-testid="ca-action-items">
      <Stack gap="1">
        <Text fontSize="xl" fontWeight="semibold">
          Action items
        </Text>
        <Text color="fg.muted">
          Observations flagged for follow-up in this project&apos;s reports
          {linked ? ". They are also tracked in the CA App, and closing one in either app closes it in both." : "."}
        </Text>
      </Stack>

      <HStack gap="2" role="tablist" aria-label="Filter action items" wrap="wrap">
        {FILTERS.map((f) => (
          <Button
            key={f.key}
            size="sm"
            role="tab"
            aria-selected={filter === f.key}
            variant={filter === f.key ? "solid" : "outline"}
            colorPalette={filter === f.key ? "brand" : "gray"}
            onClick={() => setFilter(f.key)}
            data-testid={`ca-action-items-filter-${f.key}`}
          >
            {f.label} ({counts.get(f.key) ?? 0})
          </Button>
        ))}
      </HStack>

      {!loaded ? (
        <HStack gap="3" py="6" justify="center">
          <Spinner size="sm" color="brand.solid" />
          <Text color="fg.muted">Loading action items…</Text>
        </HStack>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<LuClipboardCheck />}
          title={actionItems.length === 0 ? "No action items yet" : `No ${filter === "all" ? "" : CA_ACTION_ITEM_STATUS_LABELS[filter as CaActionItemStatus].toLowerCase() + " "}action items`}
          description={
            actionItems.length === 0
              ? "In a report's Capture step, switch on “Action item” for an observation to track it here."
              : "Choose another filter to see the rest."
          }
        />
      ) : (
        <Stack gap="0" borderWidth="1px" borderColor="line" borderRadius="md" overflow="hidden">
          {shown.map((item, i) => {
            const pin = pinsById.get(item.pinId);
            const title = pin ? pinName(pin, numbers.get(pin.id), !isPlaced(pin)) : "Observation";
            const report = reportsById.get(item.reportId);
            const overdue = isOverdue(item, today);
            return (
              <Stack
                key={item.id}
                gap="2"
                px="4"
                py="3"
                borderTopWidth={i === 0 ? "0" : "1px"}
                borderColor="line"
                data-testid="ca-action-item"
              >
                <Stack
                  direction={{ base: "column", md: "row" }}
                  justify="space-between"
                  align={{ base: "stretch", md: "flex-start" }}
                  gap="3"
                >
                  <Stack gap="1" minW="0" flex="1">
                    <HStack gap="2" wrap="wrap">
                      {item.ccr?.numberDisplay && (
                        <Badge variant="outline" data-testid="ca-action-item-number">
                          {item.ccr.numberDisplay}
                        </Badge>
                      )}
                      <Text fontWeight="semibold" truncate data-testid="ca-action-item-title">
                        {title}
                      </Text>
                      <CaActionItemStatusBadge status={item.status} testId="ca-action-item-status-badge" />
                    </HStack>
                    {pin?.note.trim() && (
                      <Text fontSize="sm" color="fg.muted" lineClamp={2}>
                        {pin.note.trim()}
                      </Text>
                    )}
                    <Wrap gap="4" fontSize="sm" color="fg.muted">
                      <HStack gap="1">
                        <LuUser aria-hidden />
                        <Text data-testid="ca-action-item-assignees">
                          {item.assignees.length ? item.assignees.map(nameOf).join(", ") : "Unassigned"}
                        </Text>
                      </HStack>
                      <HStack gap="1" color={overdue ? "fg.error" : undefined}>
                        <LuCalendar aria-hidden />
                        <Text data-testid="ca-action-item-due" whiteSpace="nowrap">
                          {item.dueDate ? `${overdue ? "Overdue · " : "Due "}${item.dueDate}` : "No due date"}
                        </Text>
                      </HStack>
                      <HStack gap="1">
                        <LuMapPin aria-hidden />
                        <Link href={caReportPath(projectNumber, item.reportId, "capture")}>
                          <Text as="span" textDecoration="underline">
                            {report?.reportNumber ? `Report ${report.reportNumber}` : "Open report"}
                          </Text>
                        </Link>
                      </HStack>
                    </Wrap>
                    <CaActionItemCcrStatus item={item} linked={linked} />
                    {item.syncState === "error" && (
                      <Text fontSize="sm" color="fg.error">
                        Not synced: {item.lastError ?? "the server refused it."}
                      </Text>
                    )}
                  </Stack>
                  <Box flexShrink={0}>
                    <NativeSelect.Root size="sm" width={{ base: "full", md: "auto" }}>
                      <NativeSelect.Field
                        aria-label={`Status of ${title}`}
                        value={item.status}
                        onChange={(e) => void setStatus(item, e.currentTarget.value as CaActionItemStatus)}
                        data-testid="ca-action-item-status"
                      >
                        {CA_ACTION_ITEM_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {CA_ACTION_ITEM_STATUS_LABELS[s]}
                          </option>
                        ))}
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                  </Box>
                </Stack>
              </Stack>
            );
          })}
        </Stack>
      )}
    </Stack>
  );
}
