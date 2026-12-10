"use client";

import { Button, CloseButton, Dialog, Portal, Stack, Text } from "@chakra-ui/react";
import { useState } from "react";

import { notifyError } from "@/components/ui/toaster";
import type { CaActionItemView } from "@/hooks/ca/useCaActionItems";
import type { CaTeamMember } from "@/types/ca";

import { CaActionItemEditor, newActionItemDraft, sameDraft, type ActionItemDraft } from "./CaActionItemEditor";
import { CaActionItemCcrStatus } from "./CaActionItemParts";

/**
 * An observation's action item in a modal: raised from the "Action item"
 * switch in a list (nothing is flagged until it is saved; Cancel leaves the
 * switch off), or opened again from its status to edit it.
 */
export function CaActionItemDialog(props: {
  /** The observation whose item is shown; `null` when closed. */
  target: { pinId: string; name: string } | null;
  /** Its current item; undefined when it is being raised. */
  item: CaActionItemView | undefined;
  team: CaTeamMember[];
  /** The project is linked to the CA app, so the item is mirrored there. */
  linked: boolean;
  onClose: () => void;
  onSave: (draft: ActionItemDraft) => Promise<unknown>;
  /** Switches the item off. */
  onRemove: () => Promise<unknown>;
}) {
  return (
    <Dialog.Root
      open={props.target !== null}
      onOpenChange={(e) => !e.open && props.onClose()}
      size={{ base: "full", md: "md" }}
      placement="center"
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          {props.target && <DialogBody key={props.target.pinId} {...props} target={props.target} />}
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

function DialogBody(props: Parameters<typeof CaActionItemDialog>[0] & { target: { pinId: string; name: string } }) {
  const { target, item, team, linked, onClose, onSave, onRemove } = props;
  const saved: ActionItemDraft | null = item
    ? { status: item.status, assignees: item.assignees, dueDate: item.dueDate }
    : null;
  const [draft, setDraft] = useState<ActionItemDraft>(saved ?? newActionItemDraft(team));
  const [busy, setBusy] = useState(false);
  const dirty = saved === null || !sameDraft(saved, draft);

  async function run(action: () => Promise<unknown>, failure: string) {
    setBusy(true);
    try {
      await action();
      onClose();
    } catch (error) {
      notifyError(failure, error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Content data-testid="ca-action-item-dialog">
      <Dialog.Header>
        <Stack gap="0.5">
          <Dialog.Title>Action item</Dialog.Title>
          <Text fontSize="sm" color="fg.muted" data-testid="ca-action-item-dialog-target">
            {target.name}
          </Text>
        </Stack>
      </Dialog.Header>
      <Dialog.Body>
        <Stack gap="4">
          <Text fontSize="sm" color="fg.muted">
            Track this observation until it is resolved{linked ? ", here and in the CA App." : "."}
          </Text>
          <CaActionItemEditor value={draft} onChange={setDraft} team={team} />
          {item && <CaActionItemCcrStatus item={item} linked={linked} />}
        </Stack>
      </Dialog.Body>
      <Dialog.Footer gap="2" flexWrap="wrap">
        {item && (
          <Button
            variant="ghost"
            colorPalette="red"
            size="lg"
            mr="auto"
            disabled={busy}
            data-testid="ca-action-item-dialog-remove"
            onClick={() => void run(onRemove, "Could not remove the action item")}
          >
            Remove action item
          </Button>
        )}
        <Button variant="outline" size="lg" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          colorPalette="brand"
          size="lg"
          loading={busy}
          disabled={!dirty}
          data-testid="ca-action-item-dialog-save"
          onClick={() => void run(() => onSave(draft), "Could not save the action item")}
        >
          {item ? "Save action item" : "Add action item"}
        </Button>
      </Dialog.Footer>
      <Dialog.CloseTrigger asChild>
        <CloseButton size="lg" disabled={busy} />
      </Dialog.CloseTrigger>
    </Dialog.Content>
  );
}
