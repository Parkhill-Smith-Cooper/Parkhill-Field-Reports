"use client";

import {
  Box,
  Button,
  CloseButton,
  Dialog,
  HStack,
  IconButton,
  Image,
  Menu,
  NativeSelect,
  Portal,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { useState } from "react";
import { LuEllipsisVertical, LuMapPin, LuPencil, LuTrash2 } from "react-icons/lu";

import { FormField } from "@/components/FormField";
import { notifyError } from "@/components/ui/toaster";
import type { CaPhotoView } from "@/hooks/ca/useCaPhotos";
import type { CaPhotoMarkup } from "@/types/ca";

import { SYNC_LOOK } from "./CaPhotoGrid";
import { CaPhotoMarkupOverlay } from "./CaPhotoMarkup";
import { CaPhotoMarkupEditor } from "./CaPhotoMarkupEditor";

/**
 * One photo, large and uncropped, with its caption. Full-screen on phones.
 * The photo's three-dot menu offers "Edit photo": red arrows drawn over it
 * (see `CaPhotoMarkupEditor`). Saving writes to the device first; captions
 * and arrows sync on their own.
 */
type SheetProps = {
  photo: CaPhotoView | null;
  onClose: () => void;
  /** Left out where the caption is edited elsewhere (a report has its own captions). */
  onSaveCaption?: (id: string, caption: string) => Promise<void>;
  /** Saves the arrows drawn on the photo; omit to offer no editing. */
  onSaveMarkup?: (id: string, markup: CaPhotoMarkup) => Promise<void>;
  /** Name of the pin the photo is filed under, if any. */
  pinName?: string;
  /** Takes the photo off its pin (it stays in the project). */
  onUnpin?: (id: string) => Promise<void>;
  /** Deletes the photo from the project (all devices). */
  onDelete?: (id: string) => Promise<void>;
  /** Pins an unpinned photo could be filed under, by sheet. */
  pinChoices?: CaPinChoiceGroup[];
  /** Files an unpinned photo under a pin. */
  onPin?: (id: string, pinId: string) => Promise<void>;
};

/** A sheet's pins, as "Pin to…" lists them. */
export type CaPinChoiceGroup = { sheet: string; pins: { id: string; name: string }[] };

export function CaPhotoSheet({
  photo,
  onClose,
  onSaveCaption,
  onSaveMarkup,
  pinName,
  onUnpin,
  onDelete,
  pinChoices,
  onPin,
}: SheetProps) {
  /** The photo being drawn on. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = photo !== null && editingId === photo.id;

  return (
    <Dialog.Root
      open={photo !== null}
      onOpenChange={(e) => !e.open && onClose()}
      // Drawing gets the whole window.
      size={editing ? "full" : { base: "full", md: "xl" }}
      placement="center"
      // A stray tap or Escape must not throw away arrows being drawn.
      closeOnInteractOutside={!editing}
      closeOnEscape={!editing}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          {/* Keyed by photo, so the caption draft resets for each photo. */}
          {photo && (
            <SheetBody
              key={photo.id}
              photo={photo}
              onClose={onClose}
              editing={editing}
              onEditing={(on) => setEditingId(on ? photo.id : null)}
              onSaveCaption={onSaveCaption}
              onSaveMarkup={onSaveMarkup}
              pinName={pinName}
              onUnpin={onUnpin}
              onDelete={onDelete}
              pinChoices={pinChoices}
              onPin={onPin}
            />
          )}
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

function SheetBody({
  photo,
  onClose,
  editing,
  onEditing,
  onSaveCaption,
  onSaveMarkup,
  pinName,
  onUnpin,
  onDelete,
  pinChoices,
  onPin,
}: SheetProps & { photo: CaPhotoView; editing: boolean; onEditing: (on: boolean) => void }) {
  const [caption, setCaption] = useState(photo.caption);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const look = SYNC_LOOK[photo.syncState];
  const dirty = caption !== photo.caption;

  async function save() {
    if (!onSaveCaption) return;
    setSaving(true);
    try {
      await onSaveCaption(photo.id, caption.trim());
      onClose();
    } catch (error) {
      notifyError("Could not save the caption", error);
    } finally {
      setSaving(false);
    }
  }

  if (editing && photo.src && onSaveMarkup) {
    return (
      <Dialog.Content h="100dvh" data-testid="ca-photo-sheet">
        <Dialog.Header px="4" pt="3" pb="2">
          <Dialog.Title>Edit photo</Dialog.Title>
        </Dialog.Header>
        <Dialog.Body display="flex" flexDirection="column" minH="0" px="4" pt="0" pb="max(16px, env(safe-area-inset-bottom))">
          <CaPhotoMarkupEditor
            src={photo.src}
            alt={photo.caption || photo.fileName}
            markup={photo.markup}
            onSave={(markup) => onSaveMarkup(photo.id, markup)}
            onDone={() => onEditing(false)}
          />
        </Dialog.Body>
      </Dialog.Content>
    );
  }

  return (
    <Dialog.Content data-testid="ca-photo-sheet">
      <Dialog.Header>
        <Dialog.Title>Photo</Dialog.Title>
      </Dialog.Header>
      <Dialog.Body>
        <Stack gap="4">
          <Box position="relative" bg="gray.900" borderRadius="md" overflow="hidden" display="flex" justifyContent="center">
            {photo.src && onSaveMarkup && (
              // Not in a Portal: it stays inside the dialog's focus trap.
              <Menu.Root positioning={{ placement: "bottom-end" }}>
                <Menu.Trigger asChild>
                  <IconButton
                    aria-label="Photo options"
                    position="absolute"
                    top="2"
                    right="2"
                    zIndex="1"
                    size="lg"
                    borderRadius="full"
                    bg="blackAlpha.700"
                    color="white"
                    _hover={{ bg: "blackAlpha.800" }}
                    data-testid="ca-photo-menu"
                  >
                    <LuEllipsisVertical />
                  </IconButton>
                </Menu.Trigger>
                <Menu.Positioner>
                  <Menu.Content minW="200px" p="1.5">
                    <Menu.Item value="edit" py="3" onClick={() => onEditing(true)}>
                      <LuPencil /> Edit photo
                    </Menu.Item>
                  </Menu.Content>
                </Menu.Positioner>
              </Menu.Root>
            )}
            {photo.src ? (
              <Box position="relative" minW="0" alignSelf="flex-start">
                <Image src={photo.src} alt={photo.caption || photo.fileName} display="block" maxW="full" maxH="70dvh" />
                <CaPhotoMarkupOverlay markup={photo.markup} fit="contain" />
              </Box>
            ) : (
              <Text color="white" p="8">
                This photo is not available offline.
              </Text>
            )}
          </Box>
          <HStack gap="2" fontSize="sm" color="fg.muted" wrap="wrap">
            <Box w="2.5" h="2.5" borderRadius="full" bg={look.bg} flexShrink="0" />
            <Text>{look.label}</Text>
            <Text>·</Text>
            <Text>Taken {new Date(photo.takenAt).toLocaleString()}</Text>
          </HStack>
          {pinName && onUnpin && (
            <HStack justify="space-between" gap="3" borderWidth="1px" borderColor="line" borderRadius="md" px="3" py="2">
              <HStack gap="2" minW="0">
                <LuMapPin aria-hidden />
                <Text truncate>At {pinName}</Text>
              </HStack>
              <Button
                variant="ghost"
                size="md"
                flexShrink="0"
                onClick={() =>
                  onUnpin(photo.id).then(onClose, (error: unknown) => notifyError("Could not remove the photo from the pin", error))
                }
              >
                Remove from pin
              </Button>
            </HStack>
          )}
          {!photo.pinId && onPin && pinChoices && pinChoices.some((g) => g.pins.length > 0) && (
            <FormField label="Pin to" helperText="Files the photo under a pin, on that pin's sheet.">
              <NativeSelect.Root size="lg">
                <NativeSelect.Field
                  value=""
                  data-testid="ca-photo-pin-to"
                  onChange={(e) => {
                    const pinId = e.currentTarget.value;
                    if (!pinId) return;
                    onPin(photo.id, pinId).then(onClose, (error: unknown) => notifyError("Could not pin the photo", error));
                  }}
                >
                  <option value="">Choose a pin…</option>
                  {pinChoices
                    .filter((g) => g.pins.length > 0)
                    .map((g) => (
                      <optgroup key={g.sheet} label={g.sheet}>
                        {g.pins.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
              </NativeSelect.Root>
            </FormField>
          )}
          {photo.lastError && (
            <Text fontSize="sm" color="fg.error">
              {photo.lastError}
            </Text>
          )}
          {onSaveCaption && (
            <FormField label="Caption" helperText="Shown under the photo in reports. You can change it per report.">
              <Textarea
                size="lg"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="e.g. Area B columns, gridline 5"
                maxLength={1000}
                autoresize
                rows={2}
              />
            </FormField>
          )}

          {onDelete &&
            (confirmDelete ? (
              <Stack gap="2" borderWidth="1px" borderColor="border.error" borderRadius="md" p="3" data-testid="ca-photo-delete-confirm">
                <Text fontWeight="medium">Delete this photo?</Text>
                <Text fontSize="sm" color="fg.muted">
                  It is removed from the project on every device. Reports already issued keep their copy; remove it
                  from any draft report that uses it.
                </Text>
                <HStack justify="flex-end">
                  <Button variant="ghost" size="lg" onClick={() => setConfirmDelete(false)}>
                    Keep photo
                  </Button>
                  <Button
                    colorPalette="red"
                    size="lg"
                    loading={saving}
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await onDelete(photo.id);
                        onClose();
                      } catch (error) {
                        notifyError("Could not delete the photo", error);
                        setSaving(false);
                      }
                    }}
                  >
                    Delete photo
                  </Button>
                </HStack>
              </Stack>
            ) : (
              <Button variant="outline" colorPalette="red" size="lg" alignSelf="flex-start" onClick={() => setConfirmDelete(true)}>
                <LuTrash2 /> Delete photo
              </Button>
            ))}
        </Stack>
      </Dialog.Body>
      <Dialog.Footer>
        <Button variant="outline" size="lg" onClick={onClose}>
          {dirty ? "Discard" : "Close"}
        </Button>
        {onSaveCaption && (
          <Button colorPalette="brand" size="lg" loading={saving} disabled={!dirty} onClick={save}>
            Save caption
          </Button>
        )}
      </Dialog.Footer>
      <Dialog.CloseTrigger asChild>
        <CloseButton size="lg" />
      </Dialog.CloseTrigger>
    </Dialog.Content>
  );
}
