"use client";

import { Dialog, Portal } from "@chakra-ui/react";

import { CaMarkupDialogBody, CaPhotoMarkupEditor } from "@/components/ca/CaPhotoMarkupEditor";
import type { CaPhotoMarkup, CaReportLocation } from "@/types/ca";

/**
 * Draws arrows on the floor plan of one of the report's locations, in the
 * same editor as photos. It opens on the part of the plan the report shows.
 * The arrows belong to this report's plan only; the drawing is not changed.
 */
export function CaPlanMarkupDialog({
  location,
  url,
  zoom,
  markup,
  onSave,
  onClose,
}: {
  /** The location being edited, or null when closed. */
  location: CaReportLocation | null;
  url: string | null;
  /** The zoom of the plan in the report. */
  zoom: number;
  markup: CaPhotoMarkup | undefined;
  onSave: (pinId: string, markup: CaPhotoMarkup) => Promise<void>;
  onClose: () => void;
}) {
  const open = Boolean(location?.drawing && url);
  return (
    // A stray tap or Escape must not throw away arrows being drawn. No opening
    // animation: the editor measures itself to open zoomed at the pin.
    <Dialog.Root open={open} size="full" motionPreset="none" closeOnInteractOutside={false} closeOnEscape={false}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          {location?.drawing && url && (
            <Dialog.Content h="100dvh" data-testid="ca-plan-sheet">
              <CaMarkupDialogBody title="Edit plan">
                <CaPhotoMarkupEditor
                  key={location.pinId}
                  src={url}
                  alt={`Floor plan${location.subtitle ? `, ${location.subtitle}` : ""}`}
                  markup={markup}
                  plan={{ x: location.x, y: location.y, zoom }}
                  onSave={(next) => onSave(location.pinId, next)}
                  onDone={onClose}
                />
              </CaMarkupDialogBody>
            </Dialog.Content>
          )}
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
