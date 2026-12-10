"use client";

import {
  Box,
  Button,
  CloseButton,
  Dialog,
  HStack,
  Input,
  Portal,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { useState } from "react";
import { LuMapPin, LuTrash2 } from "react-icons/lu";

import {
  CaActionItemEditor,
  newActionItemDraft,
  sameDraft,
  type ActionItemDraft,
} from "@/components/ca/actionItems/CaActionItemEditor";
import { CaActionItemCcrStatus, CaActionItemSwitch } from "@/components/ca/actionItems/CaActionItemParts";
import { FormField } from "@/components/FormField";
import { notifyError } from "@/components/ui/toaster";
import type { CaActionItemView } from "@/hooks/ca/useCaActionItems";
import type { CaPhotoView } from "@/hooks/ca/useCaPhotos";
import type { CaPinView } from "@/hooks/ca/useCaPins";
import { useOnline } from "@/hooks/ca/useOnline";
import { useSpeechToText } from "@/hooks/ca/useSpeechToText";
import { appendDictation, DICTATION_NEEDS_SIGNAL } from "@/lib/ca/dictation";
import { isPlaced, pinName } from "@/lib/ca/pins";
import type { CaTeamMember } from "@/types/ca";

import { CaCaptureBar } from "./CaCaptureBar";
import { CaDictationButton } from "./CaDictationButton";
import { CaPhotoGrid } from "./CaPhotoGrid";

/**
 * One pin: its photos, a way to take more straight into it, and its label and
 * note. Full-screen on phones. Everything saves on the device first.
 *
 * Also a LOCATION POINT not on any drawing ("Add Location Point"): the same
 * room name, note and photos, plus "Place on drawing" once the report has a
 * floor plan (`onPlace`). A brand-new point left empty is removed on close
 * (`onDiscardEmpty`), so empty points do not pile up.
 */
export function CaPinSheet(props: {
  projectNumber: string;
  pin: CaPinView | null;
  number: number;
  /** Photos taken in the sheet are filed under this report. */
  reportId?: string;
  /** All project photos; the sheet shows this pin's. */
  photos: CaPhotoView[];
  onClose: () => void;
  onSave: (patch: { label: string; note: string }) => Promise<unknown>;
  /** `withPhotos`: delete the pin's photos too; otherwise they stay in the report, unpinned. */
  onDelete: (withPhotos: boolean) => Promise<unknown>;
  onOpenPhoto: (photo: CaPhotoView) => void;
  /** Deletes one of the pin's photos (after the sheet asks to confirm). Absent: no delete buttons. */
  onDeletePhoto?: (id: string) => Promise<unknown>;
  /** Location points only: start placing it on the drawing shown. Absent when there is no drawing. */
  onPlace?: () => void;
  /** Called on close when the pin has no name, note or photos (a point just added and left empty). */
  onDiscardEmpty?: () => void;
  /**
   * The pin's action item: its switch and fields, saved with "Save". Absent
   * where an action item cannot be raised (no report to raise it in).
   */
  actionItem?: {
    item: CaActionItemView | undefined;
    team: CaTeamMember[];
    /** The project is linked to the CA app, so the item is mirrored there. */
    linked: boolean;
    /** `null` switches it off. */
    onSave: (draft: ActionItemDraft | null) => Promise<unknown>;
  };
}) {
  return (
    <Dialog.Root
      open={props.pin !== null}
      onOpenChange={(e) => !e.open && closeSheet(props)}
      size={{ base: "full", md: "lg" }}
      placement="center"
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          {props.pin && <PinBody key={props.pin.id} {...props} pin={props.pin} />}
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

const NOTE_MAX = 2000;

/** Closes the sheet; an empty pin (no name, note or photos) is discarded first, when asked. */
function closeSheet(props: Parameters<typeof CaPinSheet>[0]) {
  const pin = props.pin;
  if (pin && props.onDiscardEmpty && !pin.label.trim() && !pin.note.trim() && !props.photos.some((p) => p.pinId === pin.id)) {
    props.onDiscardEmpty();
  }
  props.onClose();
}

function noteHelper(dictation: { supported: boolean; listening: boolean; interim: string }, online: boolean) {
  if (!dictation.supported) return undefined;
  if (dictation.listening) return dictation.interim ? `Listening… ${dictation.interim}` : "Listening… speak now.";
  if (!online) return DICTATION_NEEDS_SIGNAL;
  return "Tap the mic to speak your note.";
}

function PinBody(props: Parameters<typeof CaPinSheet>[0] & { pin: CaPinView }) {
  const { projectNumber, pin, number, reportId, photos, onSave, onDelete, onOpenPhoto, onDeletePhoto, onPlace } = props;
  const onClose = () => closeSheet(props);
  const [label, setLabel] = useState(pin.label);
  const [note, setNote] = useState(pin.note);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dictation = useSpeechToText();
  const online = useOnline();

  // The action item as it is now, and as edited here (saved with the pin).
  const ai = props.actionItem;
  const savedAi: ActionItemDraft | null = ai?.item
    ? { status: ai.item.status, assignees: ai.item.assignees, dueDate: ai.item.dueDate }
    : null;
  const [aiDraft, setAiDraft] = useState<ActionItemDraft | null>(savedAi);
  const aiDirty = Boolean(ai) && (savedAi === null || aiDraft === null ? savedAi !== aiDraft : !sameDraft(savedAi, aiDraft));

  const here = photos.filter((p) => p.pinId === pin.id);
  const [photoToDelete, setPhotoToDelete] = useState<string | null>(null);
  const deleting = photoToDelete ? here.find((p) => p.id === photoToDelete) : undefined;
  const pinDirty = label !== pin.label || note !== pin.note;
  const dirty = pinDirty || aiDirty;
  const placed = isPlaced(pin);
  const name = pinName(pin, number, !placed);
  const noun = placed ? "pin" : "location point";

  async function run(action: () => Promise<unknown>, failure: string, close = false) {
    dictation.cancel();
    setSaving(true);
    try {
      await action();
      if (close) props.onClose();
    } catch (error) {
      notifyError(failure, error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Content data-testid="ca-pin-sheet">
      <Dialog.Header>
        <Dialog.Title>{name}</Dialog.Title>
        {!placed && (
          <Text fontSize="sm" color="fg.muted" data-testid="ca-point-unplaced">
            Location point — not on a drawing
          </Text>
        )}
      </Dialog.Header>
      <Dialog.Body>
        <Stack gap="5">
          <Stack gap="2">
            <Text fontSize="sm" fontWeight="semibold" color="fg.muted" textTransform="uppercase" letterSpacing="wide">
              Photos {placed ? "at this pin" : "here"} ({here.length})
            </Text>
            {here.length === 0 ? (
              <Text color="fg.muted">No photos here yet. Take some below.</Text>
            ) : (
              <CaPhotoGrid
                photos={here}
                onOpen={onOpenPhoto}
                onDelete={onDeletePhoto ? (photo) => setPhotoToDelete(photo.id) : undefined}
              />
            )}
            {deleting && onDeletePhoto && (
              <Stack gap="3" borderWidth="1px" borderColor="border.error" borderRadius="md" p="3" role="alertdialog" aria-label="Delete photo" data-testid="ca-pin-photo-delete-confirm">
                <Stack gap="1">
                  <Text fontWeight="medium">Delete this photo?</Text>
                  <Text fontSize="sm" color="fg.muted">
                    {deleting.caption ? `“${deleting.caption}” is` : "It is"} removed from the project on every device. This
                    cannot be undone. Reports already issued keep their copy.
                  </Text>
                </Stack>
                <HStack justify="flex-end" wrap="wrap">
                  <Button variant="ghost" size="lg" onClick={() => setPhotoToDelete(null)}>
                    Keep photo
                  </Button>
                  <Button
                    colorPalette="red"
                    size="lg"
                    loading={saving}
                    data-testid="ca-pin-photo-delete-yes"
                    onClick={() =>
                      run(async () => {
                        await onDeletePhoto(deleting.id);
                        setPhotoToDelete(null);
                      }, "Could not delete the photo")
                    }
                  >
                    <LuTrash2 /> Delete photo
                  </Button>
                </HStack>
              </Stack>
            )}
          </Stack>

          {/* Rapid capture is left to the Capture tab: its full-screen camera
              cannot sit inside this sheet. */}
          <CaCaptureBar projectNumber={projectNumber} pinId={pin.id} reportId={reportId} allowRapid={false} />

          <FormField
            label={placed ? "Pin label" : "Room name"}
            helperText={
              placed
                ? `Shown on the drawing and in reports. Leave blank for “Pin ${number}”.`
                : `Shown in the report. Leave blank for “Location ${number}”.`
            }
          >
            <Input size="lg" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Mech room 110" />
          </FormField>
          <FormField label="Note" helperText={noteHelper(dictation, online)}>
            <HStack w="full" align="flex-start" gap="2">
              <Textarea
                flex="1"
                minW="0"
                size="lg"
                value={note}
                maxLength={NOTE_MAX}
                autoresize
                rows={2}
                onChange={(e) => setNote(e.target.value)}
              />
              <CaDictationButton
                testId="ca-dictate-note"
                supported={dictation.supported}
                listening={dictation.listening}
                online={online}
                onStart={() => dictation.start((text) => setNote((current) => appendDictation(current, text, NOTE_MAX)))}
                onStop={dictation.stop}
              />
            </HStack>
          </FormField>

          {ai && (
            <Stack
              gap="4"
              borderWidth="1px"
              borderRadius="md"
              p="4"
              borderColor={aiDraft ? "brand.solid" : "border"}
              data-testid="ca-pin-action-item"
            >
              <HStack justify="space-between" gap="3">
                <Stack gap="0">
                  <Text fontWeight="semibold">Action item</Text>
                  <Text fontSize="sm" color="fg.muted">
                    Track this observation until it is resolved
                    {ai.linked ? ", here and in the CA App." : "."}
                  </Text>
                </Stack>
                <CaActionItemSwitch
                  hideLabel
                  size="lg"
                  checked={aiDraft !== null}
                  testId="ca-pin-action-item-switch"
                  onChange={(on) => setAiDraft(on ? (savedAi ?? newActionItemDraft(ai.team)) : null)}
                />
              </HStack>
              {aiDraft && (
                <>
                  <CaActionItemEditor value={aiDraft} onChange={setAiDraft} team={ai.team} />
                  {ai.item && <CaActionItemCcrStatus item={ai.item} linked={ai.linked} />}
                </>
              )}
            </Stack>
          )}

          {!placed && onPlace && (
            <Button
              variant="outline"
              size="lg"
              data-testid="ca-place-point"
              onClick={() => {
                // Keep what was typed, then tap the drawing to place it.
                if (dirty) void run(() => onSave({ label: label.trim(), note }), "Could not save the location point");
                dictation.cancel();
                onPlace();
              }}
            >
              <LuMapPin /> Place on drawing
            </Button>
          )}

          <Box pt="2">
            {confirmDelete ? (
              <Stack gap="3" borderWidth="1px" borderColor="border.error" borderRadius="md" p="3" data-testid="ca-pin-delete-confirm">
                {here.length === 0 ? (
                  <Text fontWeight="medium">Delete this {noun}?</Text>
                ) : (
                  <Stack gap="1">
                    <Text fontWeight="medium">
                      Delete this {noun} and its {here.length === 1 ? "photo" : `${here.length} photos`}?
                    </Text>
                    <Text fontSize="sm" color="fg.muted">
                      Keep {here.length === 1 ? "it" : "them"} in the report without a pin (listed at the end, under
                      Unsorted), or delete {here.length === 1 ? "it" : "them"} too. Reports already issued keep their copy.
                    </Text>
                  </Stack>
                )}
                <HStack justify="flex-end" wrap="wrap">
                  <Button variant="ghost" size="lg" onClick={() => setConfirmDelete(false)}>
                    Keep {noun}
                  </Button>
                  {here.length === 0 ? (
                    <Button colorPalette="red" size="lg" loading={saving} onClick={() => run(() => onDelete(false), `Could not delete the ${noun}`, true)}>
                      Delete {noun}
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="outline"
                        colorPalette="red"
                        size="lg"
                        loading={saving}
                        onClick={() => run(() => onDelete(false), `Could not delete the ${noun}`, true)}
                      >
                        Delete {noun}, keep {here.length === 1 ? "photo" : "photos"}
                      </Button>
                      <Button
                        colorPalette="red"
                        size="lg"
                        loading={saving}
                        onClick={() => run(() => onDelete(true), `Could not delete the ${noun}`, true)}
                      >
                        Delete {noun} and {here.length === 1 ? "photo" : "photos"}
                      </Button>
                    </>
                  )}
                </HStack>
              </Stack>
            ) : (
              <Button variant="ghost" colorPalette="red" size="lg" onClick={() => setConfirmDelete(true)}>
                <LuTrash2 /> Delete {noun}
              </Button>
            )}
          </Box>
        </Stack>
      </Dialog.Body>
      <Dialog.Footer>
        <Button variant="outline" size="lg" onClick={onClose}>
          {dirty ? "Discard" : "Done"}
        </Button>
        <Button
          colorPalette="brand"
          size="lg"
          disabled={!dirty}
          loading={saving}
          onClick={() =>
            run(
              async () => {
                // The pin first: its action item is synced after it.
                if (pinDirty) await onSave({ label: label.trim(), note });
                if (ai && aiDirty) await ai.onSave(aiDraft);
              },
              `Could not save the ${noun}`,
              true,
            )
          }
        >
          Save {noun}
        </Button>
      </Dialog.Footer>
      <Dialog.CloseTrigger asChild>
        <CloseButton size="lg" />
      </Dialog.CloseTrigger>
    </Dialog.Content>
  );
}
