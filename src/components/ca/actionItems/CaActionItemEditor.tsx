"use client";

import { Box, Button, CloseButton, HStack, Input, NativeSelect, Spinner, Stack, Tag, Text, Wrap } from "@chakra-ui/react";
import { useId, useState } from "react";
import { LuPlus } from "react-icons/lu";

import { FormField } from "@/components/FormField";
import { useCaDirectorySearch } from "@/hooks/ca/useCaDirectorySearch";
import { assigneeSuggestions, teamDiscipline } from "@/lib/ca/directory";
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

/**
 * A new item: Open, assigned first to the project's Project Coordinator when
 * the CA app says who holds the PC seat (a linked project's team only; a
 * hand-entered project has no team). It can be removed like anyone else.
 */
export function newActionItemDraft(team: CaTeamMember[]): ActionItemDraft {
  const pc = team.find((m) => m.projectCoordinator);
  return { ...EMPTY_ACTION_ITEM, assignees: pc ? [pc.email] : [] };
}

export function sameDraft(a: ActionItemDraft, b: ActionItemDraft): boolean {
  return (
    a.status === b.status &&
    a.dueDate === b.dueDate &&
    a.assignees.length === b.assignees.length &&
    a.assignees.every((v, i) => v === b.assignees[i])
  );
}

/**
 * Status, assignees and due date of an action item.
 *
 * With the project's CA app team (a linked project) only the team can be
 * assigned, picked from the list with their disciplines. Without one (a
 * hand-entered project, or the team not loaded yet) people are found in the
 * directory or typed in as an email.
 */
export function CaActionItemEditor(props: {
  value: ActionItemDraft;
  onChange: (next: ActionItemDraft) => void;
  team: CaTeamMember[];
}) {
  const { value, onChange, team } = props;
  const [entry, setEntry] = useState("");
  /** The suggestion list is shown (typing in the field, not dismissed). */
  const [open, setOpen] = useState(false);
  /** The highlighted suggestion (arrow keys); -1 for none. */
  const [active, setActive] = useState(-1);
  /** Names of people picked from the directory, for their tags (items keep emails only). */
  const [picked, setPicked] = useState<Map<string, string>>(() => new Map());
  const listId = useId();
  const teamOnly = team.length > 0;
  const directory = useCaDirectorySearch(teamOnly ? "" : entry);
  const memberOf = (email: string) => team.find((m) => m.email === email);
  const nameOf = (email: string) => memberOf(email)?.name ?? picked.get(email) ?? email;
  const isPc = (email: string) => Boolean(memberOf(email)?.projectCoordinator);
  /** What follows the name: "PC" on a tag, the discipline otherwise. */
  const tagSuffix = (email: string) => {
    const member = memberOf(email);
    if (!member) return "";
    return member.projectCoordinator ? "PC" : teamDiscipline(member);
  };

  const full = value.assignees.length >= MAX_ACTION_ITEM_ASSIGNEES;
  const suggestions =
    entry.trim() || teamOnly
      ? assigneeSuggestions({ query: entry, team, directory: directory.people, assigned: value.assignees, teamOnly })
      : [];
  const highlighted = active >= 0 && active < suggestions.length ? active : -1;
  const showList =
    open && !full && (teamOnly || entry.trim().length > 0) && (suggestions.length > 0 || directory.searching);

  // A name typed in full picks that person; anything else must be an email
  // (of a team member, when only the team can be assigned).
  const named = suggestions.find((p) => p.name.toLowerCase() === entry.trim().toLowerCase());
  const candidate = (named?.email ?? entry).trim().toLowerCase();
  const allowed = teamOnly ? Boolean(memberOf(candidate)) : isAssigneeEmail(candidate);
  const canAdd = allowed && !value.assignees.includes(candidate) && !full;
  const entryError =
    entry.trim() && !allowed && !showList
      ? teamOnly
        ? "Pick someone from the project team."
        : "Pick someone from the list, or enter an email address."
      : undefined;

  function assign(email: string, name?: string) {
    if (value.assignees.includes(email) || full) return;
    if (name && name !== email) setPicked((m) => new Map(m).set(email, name));
    onChange({ ...value, assignees: [...value.assignees, email] });
    setEntry("");
    setActive(-1);
  }

  function add() {
    if (highlighted >= 0) {
      const person = suggestions[highlighted];
      assign(person.email, person.name);
      return;
    }
    if (canAdd) assign(candidate, named?.name);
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
        helperText={
          full
            ? `Up to ${MAX_ACTION_ITEM_ASSIGNEES} people.`
            : teamOnly
              ? "Pick from the project team in the CA App."
              : "Type a name or email, then pick from the list."
        }
      >
        <Stack gap="2" w="full">
          {value.assignees.length > 0 && (
            <Wrap gap="2" data-testid="ca-action-item-assignees">
              {value.assignees.map((email) => (
                <Tag.Root key={email} size="lg" variant="subtle">
                  <Tag.Label title={email}>
                    {nameOf(email)}
                    {tagSuffix(email) && (
                      <Text
                        as="span"
                        color="fg.muted"
                        data-testid={isPc(email) ? "ca-action-item-assignee-pc" : "ca-action-item-assignee-discipline"}
                      >
                        {" "}
                        · {tagSuffix(email)}
                      </Text>
                    )}
                  </Tag.Label>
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
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={entry}
              disabled={full}
              placeholder={teamOnly ? "Search the project team" : "Name or email"}
              aria-label="Add assignee"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={showList}
              aria-controls={listId}
              aria-activedescendant={showList && highlighted >= 0 ? `${listId}-${highlighted}` : undefined}
              data-testid="ca-action-item-assignee-input"
              onChange={(e) => {
                setEntry(e.target.value);
                setActive(-1);
                setOpen(true);
              }}
              onFocus={() => setOpen(true)}
              onBlur={() => setOpen(false)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && suggestions.length) {
                  e.preventDefault();
                  setOpen(true);
                  setActive(Math.min(highlighted + 1, suggestions.length - 1));
                } else if (e.key === "ArrowUp" && suggestions.length) {
                  e.preventDefault();
                  setActive(Math.max(highlighted - 1, -1));
                } else if (e.key === "Escape" && showList) {
                  // Closes the list, not the dialog around it.
                  e.preventDefault();
                  e.stopPropagation();
                  setOpen(false);
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  add();
                }
              }}
            />
            <Button
              size="lg"
              variant="outline"
              disabled={highlighted < 0 && !canAdd}
              // Keep focus in the field: blurring it closes the list, and in a
              // scrolled dialog the shift could move the button out from under the tap.
              onMouseDown={(e) => e.preventDefault()}
              onClick={add}
              data-testid="ca-action-item-assignee-add"
            >
              <LuPlus /> Add
            </Button>
          </HStack>
          {showList && (
            <Box
              as="ul"
              id={listId}
              role="listbox"
              aria-label={teamOnly ? "Project team" : "People"}
              listStyleType="none"
              borderWidth="1px"
              borderColor="border"
              borderRadius="md"
              py="1"
              maxH="16rem"
              overflowY="auto"
              data-testid="ca-action-item-assignee-suggestions"
            >
              {suggestions.map((person, i) => (
                <Box
                  as="li"
                  key={person.email}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === highlighted}
                  px="3"
                  py="2"
                  minH="44px"
                  cursor="pointer"
                  bg={i === highlighted ? "bg.muted" : undefined}
                  _hover={{ bg: "bg.muted" }}
                  data-testid="ca-action-item-assignee-option"
                  // Keep focus in the field, so the list stays open until the pick lands.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => assign(person.email, person.name)}
                >
                  <Text fontWeight="medium" truncate>
                    {person.name}
                    {teamDiscipline(memberOf(person.email) ?? person) && (
                      <Text as="span" color="fg.muted" fontWeight="normal">
                        {" "}
                        · {teamDiscipline(memberOf(person.email) ?? person)}
                      </Text>
                    )}
                  </Text>
                  <Text fontSize="sm" color="fg.muted" truncate>
                    {person.email}
                  </Text>
                </Box>
              ))}
              {directory.searching && (
                <Box as="li" role="presentation" px="3" py="2">
                  <HStack gap="2" color="fg.muted" fontSize="sm">
                    <Spinner size="xs" /> <Text>Searching the directory…</Text>
                  </HStack>
                </Box>
              )}
            </Box>
          )}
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
            flex="1"
            w="full"
            minW="10rem"
            maxW="15rem"
            // iOS Safari collapses an empty date input to a tiny box and
            // centres its value; give it a full-height, left-aligned field.
            css={{
              WebkitAppearance: "none",
              appearance: "none",
              "&::-webkit-date-and-time-value": { textAlign: "left", minHeight: "1.5em" },
            }}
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
