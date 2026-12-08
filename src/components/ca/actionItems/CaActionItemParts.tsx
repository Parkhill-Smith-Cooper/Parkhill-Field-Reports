"use client";

import { Badge, Switch, Text } from "@chakra-ui/react";

import type { CaActionItemView } from "@/hooks/ca/useCaActionItems";
import { needsCcrSync } from "@/lib/ca/actionItems";
import { CA_ACTION_ITEM_STATUS_LABELS, type CaActionItemStatus } from "@/types/ca";

const STATUS_PALETTE: Record<CaActionItemStatus, string> = {
  open: "red",
  "sent-for-review": "orange",
  closed: "green",
};

export function CaActionItemStatusBadge({ status, testId }: { status: CaActionItemStatus; testId?: string }) {
  return (
    <Badge colorPalette={STATUS_PALETTE[status]} variant="subtle" data-testid={testId}>
      {CA_ACTION_ITEM_STATUS_LABELS[status]}
    </Badge>
  );
}

/** The "Action item" on/off switch shown with an observation. */
export function CaActionItemSwitch(props: {
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  size?: "sm" | "md" | "lg";
  testId?: string;
  /** Hidden text for screen readers when the label is not shown. */
  label?: string;
  hideLabel?: boolean;
}) {
  return (
    <Switch.Root
      size={props.size ?? "md"}
      colorPalette="brand"
      checked={props.checked}
      disabled={props.disabled}
      onCheckedChange={(e) => props.onChange(e.checked)}
      data-testid={props.testId}
      data-state={props.checked ? "checked" : "unchecked"}
    >
      <Switch.HiddenInput aria-label={props.label ?? "Action item"} />
      <Switch.Control>
        <Switch.Thumb />
      </Switch.Control>
      {!props.hideLabel && <Switch.Label>Action item</Switch.Label>}
    </Switch.Root>
  );
}

/**
 * Where the item stands in the CA app, in one short line. `linked`: the
 * project is linked to the CA app (a hand-entered one never is).
 */
export function CaActionItemCcrStatus({ item, linked }: { item: CaActionItemView; linked: boolean }) {
  if (!linked) return null;
  if (item.ccr?.error) {
    return (
      <Text fontSize="sm" color="fg.error" data-testid="ca-action-item-ccr-error">
        The CA App kept it {CA_ACTION_ITEM_STATUS_LABELS[item.status]}: {item.ccr.error}
      </Text>
    );
  }
  if (item.syncState !== "synced" || needsCcrSync({ ...item, createdBy: "" })) {
    return (
      <Text fontSize="sm" color="fg.muted" data-testid="ca-action-item-ccr-pending">
        Syncing to the CA App…
      </Text>
    );
  }
  return (
    <Text fontSize="sm" color="fg.muted" data-testid="ca-action-item-ccr-linked">
      In the CA App{item.ccr?.numberDisplay ? ` as ${item.ccr.numberDisplay}` : ""}
    </Text>
  );
}
