"use client";

import { Button, CloseButton, Dialog, Portal, Stack, Text } from "@chakra-ui/react";
import { useState } from "react";
import { LuFolderInput, LuTrash2 } from "react-icons/lu";

import { notifyError } from "@/components/ui/toaster";

/** What happens to the report's photos on the sheet being removed. */
export type CaRemoveSheetPhotos = "unsort" | "delete";

/**
 * Asks before a sheet tab is removed from a report. A sheet with no photos
 * of the report is just taken off. One with photos asks what becomes of them:
 * moved to Unsorted (off their pins, to pin again later) or deleted. Pins
 * stay on the drawing either way, as they belong to the project.
 */
export function CaRemoveSheetDialog({
  sheet,
  photoCount,
  onCancel,
  onRemove,
}: {
  /** The sheet's label; null when closed. */
  sheet: string | null;
  photoCount: number;
  onCancel: () => void;
  onRemove: (photos: CaRemoveSheetPhotos | null) => Promise<void>;
}) {
  const [busy, setBusy] = useState<CaRemoveSheetPhotos | "remove" | null>(null);
  const plural = photoCount === 1 ? "photo" : "photos";

  async function remove(photos: CaRemoveSheetPhotos | null) {
    setBusy(photos ?? "remove");
    try {
      await onRemove(photos);
    } catch (error) {
      notifyError("Could not remove the sheet", error);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog.Root
      role="alertdialog"
      open={sheet !== null}
      onOpenChange={(e) => !e.open && !busy && onCancel()}
      placement="center"
      size={{ base: "sm", md: "md" }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid="ca-remove-sheet-dialog">
            <Dialog.Header>
              <Dialog.Title>Remove {sheet} from this report?</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              {photoCount === 0 ? (
                <Text>It has no photos in this report. Its pins stay on the drawing.</Text>
              ) : (
                <Stack gap="2">
                  <Text>
                    This sheet has <strong>{photoCount} {plural}</strong> in this report. Choose what happens to
                    them:
                  </Text>
                  <Text fontSize="sm" color="fg.muted">
                    Move to Unsorted keeps them in the report, off their pins, so they can be pinned again. Delete
                    removes them from the project on every device; reports already issued keep their copy. Pins stay
                    on the drawing either way.
                  </Text>
                </Stack>
              )}
            </Dialog.Body>
            <Dialog.Footer flexWrap="wrap" gap="2">
              <Button variant="outline" size="lg" onClick={onCancel} disabled={Boolean(busy)}>
                Cancel
              </Button>
              {photoCount === 0 ? (
                <Button colorPalette="red" size="lg" loading={busy === "remove"} onClick={() => void remove(null)}>
                  Remove sheet
                </Button>
              ) : (
                <>
                  <Button
                    variant="outline"
                    size="lg"
                    loading={busy === "unsort"}
                    disabled={Boolean(busy)}
                    onClick={() => void remove("unsort")}
                  >
                    <LuFolderInput /> Move {plural} to Unsorted
                  </Button>
                  <Button
                    colorPalette="red"
                    size="lg"
                    loading={busy === "delete"}
                    disabled={Boolean(busy)}
                    onClick={() => void remove("delete")}
                  >
                    <LuTrash2 /> Delete {plural}
                  </Button>
                </>
              )}
            </Dialog.Footer>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="lg" disabled={Boolean(busy)} />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
