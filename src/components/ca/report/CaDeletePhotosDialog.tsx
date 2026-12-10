"use client";

import { Button, CloseButton, Dialog, Portal, Stack, Text } from "@chakra-ui/react";
import { useState } from "react";
import { LuTrash2 } from "react-icons/lu";

import { notifyError } from "@/components/ui/toaster";

/**
 * Asks before photos are deleted from the report editor's photo panel. The
 * deletion is project-wide: the photos leave every report and every device.
 * Reports already issued keep their own copy.
 */
export function CaDeletePhotosDialog({
  count,
  keptInReport,
  onCancel,
  onDelete,
}: {
  /** How many photos will be deleted; 0 when closed. */
  count: number;
  /** Selected photos that are kept because this report uses them. */
  keptInReport: number;
  onCancel: () => void;
  onDelete: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const plural = count === 1 ? "photo" : "photos";

  async function remove() {
    setBusy(true);
    try {
      await onDelete();
    } catch (error) {
      notifyError("Could not delete the photos", error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root
      role="alertdialog"
      open={count > 0}
      onOpenChange={(e) => !e.open && !busy && onCancel()}
      placement="center"
      size={{ base: "sm", md: "md" }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid="ca-delete-photos-dialog">
            <Dialog.Header>
              <Dialog.Title>
                Delete {count} {plural} from the project?
              </Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="2">
                <Text>
                  {count === 1 ? "This photo" : `These ${count} photos`} will be <strong>completely deleted from the
                  project</strong>: from every report and every device. This cannot be undone.
                </Text>
                <Text fontSize="sm" color="fg.muted">
                  Reports already issued keep their copy.
                </Text>
                {keptInReport > 0 && (
                  <Text fontSize="sm" color="fg.muted">
                    {keptInReport} selected {keptInReport === 1 ? "photo is" : "photos are"} in this report and will
                    be kept. Take {keptInReport === 1 ? "it" : "them"} out of the report first to delete{" "}
                    {keptInReport === 1 ? "it" : "them"}.
                  </Text>
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer gap="2">
              <Button variant="outline" size="lg" onClick={onCancel} disabled={busy}>
                Cancel
              </Button>
              <Button colorPalette="red" size="lg" loading={busy} onClick={() => void remove()}>
                <LuTrash2 /> Delete {plural}
              </Button>
            </Dialog.Footer>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="lg" disabled={busy} />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
