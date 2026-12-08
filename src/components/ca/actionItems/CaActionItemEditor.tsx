"use client";

import { Button, CloseButton, HStack, Input, NativeSelect, Stack, Tag, Text, Wrap } from "@chakra-ui/react";
import { useId, useState } from "react";
import { LuPlus } from "react-icons/lu";

import { FormField } from "@/components/FormField";
import { MAX_ACTION_ITEM_ASSIGNEES, isAssigneeEmail } from "@/lib/ca/validation";
import {
  CA_ACTION_ITEM_STATUSES,
  CA_ACTION_ITEM_STATUS_LABELS,
  type CaActionItemStatus,
  type CaTeamMember,
} from "@/types/ca";

export type ActionItemDraft = {
  status: CaActionItemStatus;
  assignees: string[];
  dueDate: string;
};

export const EMPTY_ACTION_ITEM: ActionItemDraft = { status: "open", assignees: [], dueDate: "" };

export function sameDraft(a: ActionItemDraft, b: ActionItemDraft): boolean {
  return (
    a.status === b.status &&
    a.dueDate === b.dueDate &&
    a.assignees.length === b.assignees.length &&
    a.assignees.every((v, i) => v === b.assignees[i])
  );
}

/** Status, assignees and due date of an action item. */
export function CaActionItemEditor(props: {
  value: ActionItemDraft;
  onChange: (next: ActionItemDraft) => void;
  team: CaTeamMember[];
}) {
  const { value, onChange, team } = props;
  const [entry, setEntry] = useState("");
  const listId = useId();
  const nameOf = (email: string) => team.find((m) => m.email === email)?.name ?? email;

  const candidate = (team.find((m) => m.name.toLowerCase() === entry.trim().toLowerCase())?.email ?? entry)
    .trim()
    .toLowerCase();
  const canAdd =
    isAssigneeEmail(candidate) &&
    !value.assignees.includes(candidate) &&
    value.assignees.length < MAX_ACTION_ITEM_ASSIGNEES;
  const entryError = entry.trim() && !isAssigneeEmail(candidate) ? "Enter an email address." : undefined;

  function add() {
    if (!canAdd) return;
    onChange({ ...value, assignees: [...value.assignees, candidate] });
    setEntry("");
  }

  return (
    <Stack gap="4" data-testid="ca-action-item-editor">
      <FormField label="Status">
        <NativeSelect.Root size="lg">
          <NativeSelect.Field
            aria-label="Status"
            value={value.status}
            onChange={(e) => onChange({ ...value, status: e.currentTarget.value as CaActionItemStatus })}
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
      </FormField>

      <FormField
        label="Assigned to"
        error={entryError}
        helperText={team.length ? "Pick someone on the project team, or type an email." : "Type an email address."}
      >
        <Stack gap="2" w="full">
          {value.assignees.length > 0 && (
            <Wrap gap="2" data-testid="ca-action-item-assignees">
              {value.assignees.map((email) => (
                <Tag.Root key={email} size="lg" variant="subtle">
                  <Tag.Label title={email}>{nameOf(email)}</Tag.Label>
                  <Tag.EndElement>
                    <CloseButton
                      size="2xs"
                      aria-label={`Remove ${nameOf(email)}`}
                      onClick={() => onChange({ ...value, assignees: value.assignees.filter((a) => a !== email) })}
                    />
                  </Tag.EndElement>
                </Tag.Root>
              ))}
            </Wrap>
          )}
          <HStack gap="2">
            <Input
              size="lg"
              flex="1"
              type="email"
              inputMode="email"
              list={listId}
              value={entry}
              placeholder="name@example.com"
              aria-label="Add assignee"
              data-testid="ca-action-item-assignee-input"
              onChange={(e) => setEntry(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add();
                }
              }}
            />
            <datalist id={listId}>
              {team
                .filter((m) => !value.assignees.includes(m.email))
                .map((m) => (
                  <option key={m.email} value={m.email}>
                    {m.name}
                  </option>
                ))}
            </datalist>
            <Button size="lg" variant="outline" disabled={!canAdd} onClick={add} data-testid="ca-action-item-assignee-add">
              <LuPlus /> Add
            </Button>
          </HStack>
        </Stack>
      </FormField>

      <FormField label="Due date">
        <HStack gap="2">
          <Input
            size="lg"
            type="date"
            value={value.dueDate}
            onChange={(e) => onChange({ ...value, dueDate: e.target.value })}
            data-testid="ca-action-item-due"
            maxW="15rem"
          />
          {value.dueDate && (
            <Button variant="ghost" size="lg" onClick={() => onChange({ ...value, dueDate: "" })}>
              Clear
            </Button>
          )}
        </HStack>
      </FormField>
      {value.status === "closed" && (
        <Text fontSize="sm" color="fg.muted">
          On a project linked to the CA App, only the item&apos;s creator or a Project Coordinator can close it there.
        </Text>
      )}
    </Stack>
  );
}
