"use client";

import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  CloseButton,
  Dialog,
  HStack,
  IconButton,
  Input,
  Menu,
  NativeSelect,
  Portal,
  Spinner,
  Stack,
  Text,
  chakra,
} from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import {
  LuChevronDown,
  LuDownload,
  LuEllipsisVertical,
  LuFileUp,
  LuPencil,
  LuPlus,
  LuRefreshCw,
  LuSearch,
  LuSparkles,
} from "react-icons/lu";

import { FormField } from "@/components/FormField";
import { notifyError, toaster } from "@/components/ui/toaster";
import { useOnline } from "@/hooks/ca/useOnline";
import type { CaDrawingView } from "@/hooks/ca/useCaDrawings";
import { addSetSheetAsDrawing } from "@/hooks/ca/setSheetDrawing";
import type { IndexingStatus, SheetNamingStatus, UploadProgress, useCaDrawingSets } from "@/hooks/ca/useCaDrawingSets";
import { isSyncedSet } from "@/lib/ca/syncedSets";
import { DRAWING_SET_ACCEPT, isPdf, OFFLINE_DRAWING_ACCEPT, openPdf, prepareImageSheet, type OpenedPdf } from "@/lib/ca/drawingSheet";
import { newCaDrawingId } from "@/lib/ca/ids";
import { saveLocalDrawing } from "@/lib/ca/offline/drawingStore";
import {
  guessSheetNumber,
  MAX_SHEET_NAME,
  MAX_SHEET_NUMBER,
  sheetLabel,
  titleBlockLines,
  untitledSheet,
  type SetSheet,
} from "@/lib/ca/sheetIndex";
import {
  fetchOfferedDrawingFile,
  fetchOfferedDrawings,
  putCaDrawing,
  type CaDrawingWithUrl,
  type DrawingMeta,
  type OfferedDrawing,
} from "@/services/ca/drawingService";
import type { CaDrawingSetWithUrl } from "@/services/ca/drawingSetService";
import { CA_MAX_REPORT_SHEETS, isSetIndexed } from "@/types/ca";

import { CaSourceTag } from "./CaSourceTag";

type Pending = {
  file: Blob;
  fileName: string;
  title: string;
  sheetNumber: string;
  revisionLabel?: string;
  source: DrawingMeta["source"];
  externalRef?: string;
};

export type SheetSets = ReturnType<typeof useCaDrawingSets>;

/** A drawing just added from this device, with its sheet image. */
export type AddedDrawing = { drawing: CaDrawingWithUrl; sheet: Blob };

/** Show a "find a sheet" box once a list is longer than this. */
const FILTER_FROM = 8;

/**
 * Adds a floor plan to the project by choosing its sheet:
 *
 * - from a drawing-set PDF uploaded to the project. Every page is listed as a
 *   sheet, `<sheet number> - <sheet name>`, read from its title block by AI
 *   and editable by the engineer. Sets and names are stored on the server
 *   (PDF in Blob Storage), so every device sees them. Sheets are ticked
 *   (or "Select all") and added together; each becomes a drawing (rendered
 *   to an image on this device and uploaded);
 * - or from the configured drawing source. The CA application's current
 *   drawing set (Document Control) is synced automatically, on the server,
 *   and is listed here like an uploaded set; "Check for updates" asks for it
 *   now. A single sheet image (mock) goes through the page-and-title step below.
 *   A project entered by hand is not tied to the CA application, so nothing
 *   comes from it: its drawing set is uploaded.
 *
 * With no signal, a PDF or an image on the device can still be added: the
 * chosen page is rendered here, saved on the device and queued, and uploads
 * when there is a connection (`saveLocalDrawing`). The sheet number is
 * guessed from the page's title block (AI naming needs a connection).
 */
export function CaAddDrawingDialog({
  projectNumber,
  drawings,
  sheetSets,
  open,
  onOpenChange,
  onAdded,
  maxSheets,
}: {
  projectNumber: string;
  /** The project's drawings, to mark sheets already added. */
  drawings: CaDrawingView[];
  /**
   * The project's drawing sets, owned by the page (not the dialog) so AI
   * naming carries on while it is closed and Capture shares the same list.
   */
  sheetSets: SheetSets;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The drawings added, in the order chosen (one or more). */
  onAdded: (added: AddedDrawing[]) => void;
  /**
   * How many more sheets the report can take (its tab limit). Checked before
   * anything is uploaded, so a report never saves more tabs than the API takes.
   * Absent: no limit.
   */
  maxSheets?: number;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const { refresh: refreshSets } = sheetSets;

  // Sets uploaded or renamed on other devices appear when the dialog opens.
  useEffect(() => {
    if (open) void refreshSets();
  }, [open, refreshSets]);

  const finish = (added: AddedDrawing[]) => {
    onAdded(added);
    setPending(null);
    onOpenChange(false);
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(e) => {
        onOpenChange(e.open);
        if (!e.open) setPending(null);
      }}
      size={{ base: "full", md: "lg" }}
      placement="center"
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Add a drawing</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              {open &&
                (pending ? (
                  <PrepareStep
                    key={pending.fileName}
                    projectNumber={projectNumber}
                    pending={pending}
                    onBack={() => setPending(null)}
                    onAdded={finish}
                  />
                ) : (
                  <ChooseStep
                    projectNumber={projectNumber}
                    drawings={drawings}
                    sheetSets={sheetSets}
                    onChosen={setPending}
                    onAdded={finish}
                    maxSheets={maxSheets}
                  />
                ))}
            </Dialog.Body>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="lg" />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

/** Pages of the set that have already been added as drawings. */
function addedPages(set: CaDrawingSetWithUrl, drawings: CaDrawingView[]): Set<number> {
  return new Set(drawings.filter((d) => d.drawingSetId === set.id).map((d) => d.page));
}

function ChooseStep({
  projectNumber,
  drawings,
  sheetSets,
  onChosen,
  onAdded,
  maxSheets,
}: {
  projectNumber: string;
  drawings: CaDrawingView[];
  sheetSets: SheetSets;
  onChosen: (pending: Pending) => void;
  onAdded: (added: AddedDrawing[]) => void;
  maxSheets?: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<SetProgress | null>(null);
  const [adding, setAdding] = useState<AddingSheets | null>(null);
  const [offered, setOffered] = useState<Awaited<ReturnType<typeof fetchOfferedDrawings>> | null>(null);
  const [offerError, setOfferError] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const online = useOnline();
  // Versions already on the project (synced or imported earlier).
  const syncedRefs = new Set(sheetSets.sets.flatMap((s) => (!s.removed && s.externalRef ? [s.externalRef] : [])));

  useEffect(() => {
    let active = true;
    fetchOfferedDrawings(projectNumber).then(
      (result) => active && setOffered(result),
      (error: unknown) => active && setOfferError(error instanceof Error ? error.message : "Unavailable."),
    );
    return () => {
      active = false;
    };
  }, [projectNumber]);

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!navigator.onLine) {
      // No signal: add sheets from this file on the device; they upload later.
      if (!isPdf(file, file.name) && !file.type.startsWith("image/")) {
        toaster.create({ type: "error", title: "Choose a PDF or an image", description: "Floor plans are added from a PDF or an image file." });
        return;
      }
      if (!withinSheetLimit(1, maxSheets)) return;
      onChosen({
        file,
        fileName: file.name || "drawing",
        title: (file.name || "").replace(/\.[^.]+$/, "").trim() || "Floor plan",
        sheetNumber: "",
        source: "upload",
      });
      return;
    }
    if (!isPdf(file, file.name)) {
      toaster.create({ type: "error", title: "Upload a PDF", description: "Drawing sets are uploaded as PDF files." });
      return;
    }
    setProgress("opening");
    try {
      await sheetSets.upload(file, setProgress);
    } catch (error) {
      notifyError("The drawing set could not be uploaded", error);
    } finally {
      setProgress(null);
    }
  }

  /**
   * Adds the ticked sheets one after another. A sheet that fails is reported
   * and the rest still go; the dialog closes on the ones that were added.
   */
  async function addSetSheets(set: CaDrawingSetWithUrl, sheets: SetSheet[]) {
    if (sheets.length === 0) return;
    if (!withinSheetLimit(sheets.length, maxSheets)) return;
    if (!navigator.onLine) {
      toaster.create({ type: "error", title: "Adding a drawing needs a connection", description: "Try again when you have signal." });
      return;
    }
    const added: AddedDrawing[] = [];
    const failed: string[] = [];
    let lastError: unknown = null;
    setAdding({ setId: set.id, done: 0, total: sheets.length });
    for (const sheet of sheets) {
      try {
        const { drawing, blob } = await addSetSheetAsDrawing(projectNumber, set, sheet, sheetSets.renderSheet);
        added.push({ drawing, sheet: blob });
      } catch (error) {
        failed.push(sheetLabel(sheet) || untitledSheet(sheet.page));
        lastError = error;
      }
      setAdding({ setId: set.id, done: added.length + failed.length, total: sheets.length });
    }
    setAdding(null);
    if (failed.length > 0) {
      notifyError(
        sheets.length === 1 ? "Could not add the drawing" : `Could not add ${failed.length} of ${sheets.length} sheets: ${failed.join(", ")}`,
        lastError,
      );
    }
    if (added.length > 0) onAdded(added);
  }

  async function importSheet(sheet: OfferedDrawing) {
    if (!offered?.source) return;
    if (!withinSheetLimit(1, maxSheets)) return;
    setImporting(sheet.externalRef);
    try {
      const file = await fetchOfferedDrawingFile(projectNumber, sheet.externalRef);
      onChosen({
        file,
        fileName: sheet.fileName,
        title: sheet.title,
        sheetNumber: sheet.sheetNumber ?? "",
        revisionLabel: sheet.revisionLabel,
        source: offered.source,
        externalRef: sheet.externalRef,
      });
    } catch (error) {
      notifyError("Could not get that drawing", error);
    } finally {
      setImporting(null);
    }
  }

  /** "Check for updates": the server asks the CA application for the current set now. */
  async function checkForUpdates() {
    setChecking(true);
    try {
      await sheetSets.checkForUpdates();
    } catch (error) {
      notifyError("Could not check the CA application", error);
    } finally {
      setChecking(false);
    }
  }

  return (
    <Stack gap="6">
      <input
        ref={input}
        type="file"
        accept={online ? DRAWING_SET_ACCEPT : OFFLINE_DRAWING_ACCEPT}
        hidden
        data-testid="ca-drawing-input"
        onChange={onFile}
      />
      {!online && (
        <Alert.Root status="info" data-testid="ca-drawing-offline">
          <Alert.Indicator />
          <Alert.Description>
            <b>No signal.</b> Choose a PDF or an image on this device and pick the floor plan page. It is saved on this
            device and uploads when you are back online.
          </Alert.Description>
        </Alert.Root>
      )}
      <Stack gap="2">
        <Button
          colorPalette="brand"
          size="xl"
          minH="64px"
          onClick={() => input.current?.click()}
          loading={Boolean(progress) && !importing}
          disabled={Boolean(importing)}
          loadingText={progressText(progress)}
        >
          <LuFileUp /> {online ? "Upload PDF drawing set" : "Add from a PDF or image"}
        </Button>
        <Text fontSize="sm" color="fg.muted">
          {online
            ? "The project's drawing set as one PDF. Every page is listed as a sheet, named from its title block, for you to choose the floor plan you are on. The set is saved to the project, so it is on every device."
            : "A PDF drawing set (one sheet per page) or a photo or screenshot of a floor plan."}
        </Text>
      </Stack>

      {sheetSets.loadError && sheetSets.sets.length === 0 && (
        <Alert.Root status="warning" data-testid="ca-sets-error">
          <Alert.Indicator />
          <Alert.Description>The project&apos;s drawing sets could not be loaded. {sheetSets.loadError}</Alert.Description>
        </Alert.Root>
      )}

      {/* Superseded versions from the CA application stay on the project (old
          reports use them) but are not offered for new floor plans. */}
      {sheetSets.sets.filter((set) => !isSyncedSet(set) || set.isCurrent !== false).map((set) => (
        <SheetSetSection
          key={set.id}
          set={set}
          indexing={sheetSets.indexing[set.id]}
          status={sheetSets.naming[set.id]}
          added={addedPages(set, drawings)}
          adding={adding?.setId === set.id ? adding : null}
          busy={adding !== null}
          maxSheets={maxSheets}
          thumbnail={(page) => sheetSets.thumbnail(set.id, page)}
          onAdd={(sheets) => void addSetSheets(set, sheets)}
          onEdit={(page, patch) => sheetSets.editSheet(set.id, page, patch)}
          onRename={() => void sheetSets.nameSheets(set)}
          // The CA application decides which of its sets is current; a synced
          // set comes back on the next sync, so it is not removed here.
          onRemove={
            isSyncedSet(set)
              ? undefined
              : () =>
                  void sheetSets
                    .removeSet(set.id)
                    .catch((error: unknown) => notifyError("Could not remove the drawing set", error))
          }
        />
      ))}

      <Stack gap="3">
        <HStack justify="space-between" wrap="wrap">
          <Text fontWeight="semibold">From the CA application</Text>
          <HStack gap="2">
            {offered?.source === "mock" && <CaSourceTag source="mock" />}
            {offered?.source && (
              <Button
                size="sm"
                variant="ghost"
                loading={checking || sheetSets.syncing}
                loadingText={sheetSets.syncing ? "Syncing…" : undefined}
                onClick={() => void checkForUpdates()}
                data-testid="ca-check-drawing-updates"
              >
                <LuRefreshCw /> Check for updates
              </Button>
            )}
          </HStack>
        </HStack>
        {offerError ? (
          <Alert.Root status="info">
            <Alert.Indicator />
            <Alert.Description>{offerError}</Alert.Description>
          </Alert.Root>
        ) : !offered ? (
          <HStack gap="2">
            <Spinner size="sm" />
            <Text color="fg.muted">Checking for drawings…</Text>
          </HStack>
        ) : offered.notLinked ? (
          <Text color="fg.muted" fontSize="sm" data-testid="ca-drawings-not-linked">
            This project was entered by hand, so it is not linked to the CA application and no drawing set comes in
            on its own. Upload the drawing set PDF above.
          </Text>
        ) : !offered.source ? (
          <Text color="fg.muted" fontSize="sm">
            No drawing source is connected. Upload the drawing set instead.
          </Text>
        ) : offered.drawings.length === 0 ? (
          <Text color="fg.muted" fontSize="sm">
            The CA application has no drawings for this project.
          </Text>
        ) : (
          <Stack gap="2" data-testid="ca-offered-drawings">
            {offered.drawings.map((sheet) => (
              <HStack
                key={sheet.externalRef}
                justify="space-between"
                gap="3"
                borderWidth="1px"
                borderColor="line"
                borderRadius="md"
                p="3"
              >
                <Box minW="0">
                  <Text fontWeight="medium">
                    {sheet.fileType === "pdf"
                      ? `Drawing set: ${sheet.title}`
                      : sheetLabel({ sheetNumber: sheet.sheetNumber, sheetName: sheet.title })}
                  </Text>
                  {sheet.fileType === "pdf" && (
                    <Text fontSize="sm" color="fg.muted" wordBreak="break-all">
                      {sheet.fileName}
                      {sheet.sizeBytes ? ` · ${formatMegabytes(sheet.sizeBytes)}` : ""}
                    </Text>
                  )}
                  <HStack gap="2" mt="1" wrap="wrap">
                    {sheet.revisionLabel && (
                      <Badge variant="outline" size="sm">
                        {sheet.revisionLabel}
                      </Badge>
                    )}
                    {sheet.isLatestApproved && (
                      <Text fontSize="xs" color="fg.muted">
                        Latest approved (per source)
                      </Text>
                    )}
                  </HStack>
                </Box>
                {sheet.fileType === "pdf" ? (
                  // The current set is synced automatically; nothing to import.
                  <Badge
                    colorPalette={sheet.imported ? "green" : "gray"}
                    variant="subtle"
                    size="lg"
                    flexShrink="0"
                    data-testid="ca-offered-set-status"
                  >
                    {sheet.imported || syncedRefs.has(sheet.externalRef) ? "Synced" : "Syncing…"}
                  </Badge>
                ) : (
                <Button
                  size="lg"
                  variant="outline"
                  flexShrink="0"
                  disabled={sheet.imported || (importing !== null && importing !== sheet.externalRef) || Boolean(progress && !importing)}
                  loading={importing === sheet.externalRef}
                  aria-label={sheet.imported ? undefined : `Import ${sheet.title}`}
                  onClick={() => importSheet(sheet)}
                >
                  {sheet.imported ? "Added" : (
                    <>
                      <LuDownload /> Import
                    </>
                  )}
                </Button>
                )}
              </HStack>
            ))}
          </Stack>
        )}
      </Stack>
    </Stack>
  );
}

type SetProgress = UploadProgress | "opening";

/** Says so (and returns false) when adding `count` sheets would pass the report's tab limit. */
function withinSheetLimit(count: number, maxSheets: number | undefined): boolean {
  if (maxSheets === undefined || count <= maxSheets) return true;
  toaster.create({ type: "error", title: "Too many sheets for this report", description: sheetLimitText(maxSheets) });
  return false;
}

function sheetLimitText(maxSheets: number): string {
  return maxSheets <= 0
    ? `A report can have up to ${CA_MAX_REPORT_SHEETS} sheets. Remove one before adding another.`
    : `A report can have up to ${CA_MAX_REPORT_SHEETS} sheets; this one can take ${maxSheets} more.`;
}

/** Ticked sheets of one set being added: how many are done so far. */
type AddingSheets = { setId: string; done: number; total: number };

const formatMegabytes = (bytes: number) => `${Math.max(0.1, Math.round(bytes / 104_857.6) / 10)} MB`;

function progressText(progress: SetProgress | null): string {
  if (!progress || progress === "opening") return "Opening the PDF…";
  if (progress.phase === "reading") return `Reading sheets… ${progress.done} of ${progress.total}`;
  return `Uploading… ${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`;
}

function NamingLine({ status, onRename, canRename }: { status?: SheetNamingStatus; onRename: () => void; canRename: boolean }) {
  if (status?.state === "running") {
    return (
      <HStack gap="2" fontSize="sm" color="fg.muted" data-testid="ca-set-naming">
        <Spinner size="xs" />
        <Text>
          Naming sheets from their title blocks… {status.done} of {status.total}
        </Text>
      </HStack>
    );
  }
  if (status) {
    return (
      <Alert.Root status={status.state === "unavailable" ? "info" : "warning"} size="sm" data-testid="ca-set-naming">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Description>
            {status.message} {status.state === "failed" && "Check the names below, or try again."}
          </Alert.Description>
        </Alert.Content>
        {status.state === "failed" && canRename && (
          <Button size="sm" variant="outline" onClick={onRename} alignSelf="center">
            Try again
          </Button>
        )}
      </Alert.Root>
    );
  }
  if (!canRename) return null;
  return (
    <Button size="sm" variant="outline" alignSelf="flex-start" onClick={onRename}>
      <LuSparkles /> Name sheets with AI
    </Button>
  );
}

function SheetSetSection({
  set,
  indexing,
  status,
  added,
  adding,
  busy,
  maxSheets,
  thumbnail,
  onAdd,
  onEdit,
  onRename,
  onRemove,
}: {
  set: CaDrawingSetWithUrl;
  /** A synced set's pages being listed on this device. */
  indexing?: IndexingStatus;
  status?: SheetNamingStatus;
  added: Set<number>;
  /** This set's ticked sheets being added, if they are. */
  adding: AddingSheets | null;
  /** Some set's sheets are being added. */
  busy: boolean;
  /** How many more sheets the report can take; absent: no limit. */
  maxSheets?: number;
  thumbnail: (page: number) => Promise<string>;
  onAdd: (sheets: SetSheet[]) => void;
  onEdit: (page: number, patch: { sheetNumber: string; sheetName: string }) => Promise<void>;
  onRename: () => void;
  /** Absent for sets the CA application manages. */
  onRemove?: () => void;
}) {
  const [filter, setFilter] = useState("");
  /** The set's sheets are shown. Collapsed until its header is clicked. */
  const [open, setOpen] = useState(false);
  /** Ticked pages. Sheets already added are shown ticked, but are not in here. */
  const [chosen, setChosen] = useState<Set<number>>(() => new Set());
  const query = filter.trim().toLowerCase();
  const shown = query
    ? set.sheets.filter((s) => `${sheetLabel(s)} ${untitledSheet(s.page)}`.toLowerCase().includes(query))
    : set.sheets;
  const unnamed = set.sheets.some((s) => s.naming === "guess");
  // "Select all" covers the sheets shown (the filter narrows it), not ones already added.
  const choosable = shown.filter((s) => !added.has(s.page));
  const allChosen = choosable.length > 0 && choosable.every((s) => chosen.has(s.page));
  const picked = set.sheets.filter((s) => chosen.has(s.page) && !added.has(s.page));
  const overLimit = maxSheets !== undefined && picked.length > maxSheets;

  function toggle(page: number, on: boolean) {
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(page);
      else next.delete(page);
      return next;
    });
  }

  function toggleAll() {
    setChosen((current) => {
      const next = new Set(current);
      for (const s of choosable) {
        if (allChosen) next.delete(s.page);
        else next.add(s.page);
      }
      return next;
    });
  }

  return (
    <Stack gap="3" data-testid="ca-sheet-set">
      <HStack justify="space-between" gap="2" align="flex-start">
        <chakra.button
          type="button"
          display="flex"
          gap="2"
          alignItems="flex-start"
          flex="1"
          minW="0"
          textAlign="start"
          cursor="pointer"
          borderRadius="sm"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          data-testid="ca-set-toggle"
        >
          <Box flexShrink="0" mt="1" transition="transform 0.15s" transform={open ? undefined : "rotate(-90deg)"}>
            <LuChevronDown aria-hidden />
          </Box>
          <Box minW="0">
          <HStack gap="2" wrap="wrap">
            <Text fontWeight="semibold">
              {set.source ? `Drawing set from the CA application${set.title ? `: ${set.title}` : ""}` : "Uploaded drawing set"}
            </Text>
            {set.source === "mock" && <CaSourceTag source="mock" />}
            {set.revisionLabel && (
              <Badge variant="outline" size="sm" data-testid="ca-set-revision">
                {set.revisionLabel}
              </Badge>
            )}
          </HStack>
          <Text fontSize="sm" color="fg.muted" wordBreak="break-all">
            {set.fileName}
            {isSetIndexed(set) ? ` · ${set.pageCount} sheet${set.pageCount === 1 ? "" : "s"}` : ""}
            {added.size > 0 ? ` · ${added.size} added` : ""}
          </Text>
          </Box>
        </chakra.button>
        {onRemove && (
        <Menu.Root>
          <Menu.Trigger asChild>
            <IconButton aria-label="Drawing set options" variant="ghost" size="md">
              <LuEllipsisVertical />
            </IconButton>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content>
                <Menu.Item value="remove" color="fg.error" onClick={onRemove}>
                  Remove set from the project
                </Menu.Item>
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
        )}
      </HStack>

      {open && (
      <>
      {!isSetIndexed(set) && (
        <HStack gap="2" data-testid="ca-set-indexing">
          {indexing && "failed" in indexing ? (
            <Text fontSize="sm" color="fg.error">
              {indexing.failed}
            </Text>
          ) : (
            <>
              <Spinner size="sm" />
              <Text fontSize="sm" color="fg.muted">
                {indexing ? `Reading sheets… ${indexing.done} of ${indexing.total}` : "Reading sheets…"}
              </Text>
            </>
          )}
        </HStack>
      )}

      <NamingLine status={status} onRename={onRename} canRename={unnamed} />

      {set.sheets.length > FILTER_FROM && (
        <Box position="relative">
          <Box position="absolute" left="3" top="50%" transform="translateY(-50%)" color="fg.muted" pointerEvents="none">
            <LuSearch aria-hidden />
          </Box>
          <Input
            size="lg"
            ps="10"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Find a sheet, e.g. A-101 or floor plan"
            aria-label="Find a sheet"
          />
        </Box>
      )}

      {set.sheets.length > 0 && (
        <HStack justify="space-between" gap="2" wrap="wrap">
          <Button
            size="md"
            variant="outline"
            onClick={toggleAll}
            disabled={busy || choosable.length === 0}
            data-testid="ca-select-all-sheets"
          >
            {allChosen ? "Deselect all" : "Select all"}
          </Button>
          <Text fontSize="sm" color="fg.muted" data-testid="ca-sheets-chosen">
            {picked.length === 0 ? "Check box to add sheets" : `${picked.length} selected`}
          </Text>
        </HStack>
      )}

      {overLimit && (
        <Text fontSize="sm" color="fg.error" data-testid="ca-sheets-over-limit">
          {sheetLimitText(maxSheets)}
        </Text>
      )}

      <Stack gap="2" data-testid="ca-set-sheets">
        {shown.map((sheet) => (
          <SetSheetRow
            key={sheet.page}
            sheet={sheet}
            naming={status?.state === "running" && sheet.naming === "guess"}
            added={added.has(sheet.page)}
            checked={added.has(sheet.page) || chosen.has(sheet.page)}
            disabled={busy}
            thumbnail={() => thumbnail(sheet.page)}
            onCheckedChange={(on) => toggle(sheet.page, on)}
            onSave={(patch) => onEdit(sheet.page, patch)}
          />
        ))}
        {shown.length === 0 && (
          <Text fontSize="sm" color="fg.muted">
            No sheet matches &ldquo;{filter.trim()}&rdquo;.
          </Text>
        )}
      </Stack>

      {set.sheets.length > 0 && (
        // At the end of its set's list, not pinned to the dialog.
        <Box pt="2" pb="1">
          <Button
            colorPalette="brand"
            size="lg"
            width="full"
            disabled={picked.length === 0 || overLimit || (busy && !adding)}
            loading={Boolean(adding)}
            loadingText={adding ? `Adding ${Math.min(adding.done + 1, adding.total)} of ${adding.total}…` : undefined}
            onClick={() => onAdd(picked)}
            data-testid="ca-add-sheets"
          >
            <LuPlus />
            {picked.length > 1 ? `Add ${picked.length} sheets` : "Add sheet"}
          </Button>
        </Box>
      )}
      </>
      )}
    </Stack>
  );
}

function SetSheetRow({
  sheet,
  naming,
  added,
  checked,
  disabled,
  thumbnail,
  onCheckedChange,
  onSave,
}: {
  sheet: SetSheet;
  naming: boolean;
  /** Already a drawing on the project: shown ticked, and cannot be unticked. */
  added: boolean;
  checked: boolean;
  disabled: boolean;
  thumbnail: () => Promise<string>;
  onCheckedChange: (checked: boolean) => void;
  onSave: (patch: { sheetNumber: string; sheetName: string }) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [sheetNumber, setSheetNumber] = useState(sheet.sheetNumber);
  const [sheetName, setSheetName] = useState(sheet.sheetName);
  const [saving, setSaving] = useState(false);
  const label = sheetLabel(sheet);

  function startEditing() {
    setSheetNumber(sheet.sheetNumber);
    setSheetName(sheet.sheetName);
    setEditing(true);
  }

  async function save() {
    setSaving(true);
    try {
      await onSave({ sheetNumber, sheetName });
      setEditing(false);
    } catch (error) {
      notifyError("Could not save the sheet name", error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Box
      borderWidth="1px"
      borderColor={checked && !added ? "brand.solid" : "line"}
      borderRadius="md"
      p="3"
      data-testid="ca-set-sheet"
      data-page={sheet.page}
    >
      <HStack gap="3" align="center">
        <Checkbox.Root
          checked={checked}
          disabled={added || disabled}
          onCheckedChange={(e) => onCheckedChange(e.checked === true)}
          size="lg"
          colorPalette="brand"
          flex="1"
          minW="0"
          gap="3"
          alignItems="center"
          cursor={added ? "default" : "pointer"}
          aria-label={label || untitledSheet(sheet.page)}
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control flexShrink="0" />
          <SheetThumbnail load={thumbnail} />
          <Box minW="0" flex="1">
            <Text fontWeight="medium" data-testid="ca-set-sheet-label" color={label ? undefined : "fg.muted"}>
              {label || untitledSheet(sheet.page)}
            </Text>
            <HStack gap="2" mt="1" wrap="wrap" fontSize="xs" color="fg.muted">
              <Text>Page {sheet.page}</Text>
              {added && <Text data-testid="ca-set-sheet-added">Already added</Text>}
              {naming ? (
                <HStack gap="1">
                  <Spinner size="xs" />
                  <Text>Naming…</Text>
                </HStack>
              ) : sheet.naming === "ai" ? (
                <Badge size="sm" variant="subtle" colorPalette="purple" title="Read from the title block by AI. Check it, and edit if wrong.">
                  <LuSparkles aria-hidden /> AI
                </Badge>
              ) : sheet.naming === "guess" && !sheet.sheetName ? (
                <Text>Not named yet</Text>
              ) : null}
            </HStack>
          </Box>
        </Checkbox.Root>
        {!editing && (
          <IconButton
            aria-label={`Edit name of ${label || untitledSheet(sheet.page)}`}
            variant="ghost"
            size="lg"
            flexShrink="0"
            onClick={startEditing}
          >
            <LuPencil />
          </IconButton>
        )}
      </HStack>

      {editing && (
        <Stack
          as="form"
          gap="3"
          mt="3"
          onSubmit={(e: React.FormEvent) => {
            e.preventDefault();
            void save();
          }}
        >
          <HStack gap="3" align="flex-start" wrap={{ base: "wrap", sm: "nowrap" }}>
            <Box flex={{ base: "1 1 100%", sm: "0 0 9rem" }}>
              <FormField label="Sheet number">
                <Input size="lg" value={sheetNumber} maxLength={MAX_SHEET_NUMBER} onChange={(e) => setSheetNumber(e.target.value)} placeholder="e.g. A-101" />
              </FormField>
            </Box>
            <Box flex="1 1 auto" minW="0">
              <FormField label="Sheet name">
                <Input size="lg" value={sheetName} maxLength={MAX_SHEET_NAME} onChange={(e) => setSheetName(e.target.value)} placeholder="e.g. Level 1 Floor Plan" />
              </FormField>
            </Box>
          </HStack>
          <HStack justify="flex-end" gap="2">
            <Button variant="outline" size="lg" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" colorPalette="brand" size="lg" loading={saving}>
              Save name
            </Button>
          </HStack>
        </Stack>
      )}
    </Box>
  );
}

/** A small preview of the sheet, rendered only once it scrolls into view. */
function SheetThumbnail({ load }: { load: () => Promise<string> }) {
  const box = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let active = true;
    let made: string | null = null;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      observer.disconnect();
      loadRef.current().then(
        (u) => {
          made = u;
          if (active) setUrl(u);
          else URL.revokeObjectURL(u);
        },
        () => undefined,
      );
    }, { rootMargin: "200px" });
    observer.observe(element);
    return () => {
      active = false;
      observer.disconnect();
      if (made) URL.revokeObjectURL(made);
    };
  }, []);

  return (
    <Box
      ref={box}
      w="64px"
      h="48px"
      flexShrink="0"
      borderWidth="1px"
      borderColor="line"
      borderRadius="sm"
      bg="white"
      overflow="hidden"
      display="flex"
      alignItems="center"
      justifyContent="center"
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
        <img src={url} alt="" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
      ) : (
        <Spinner size="xs" color="fg.muted" />
      )}
    </Box>
  );
}

function PrepareStep({
  projectNumber,
  pending,
  onBack,
  onAdded,
}: {
  projectNumber: string;
  pending: Pending;
  onBack: () => void;
  /** Every sheet added from this file (several when "Add sheet and another page" was used). */
  onAdded: (added: AddedDrawing[]) => void;
}) {
  const pdf = isPdf(pending.file, pending.fileName);
  /** Sheets already added from this file in this step. */
  const [added, setAdded] = useState<AddedDrawing[]>([]);
  /** The engineer typed the sheet number: stop guessing it from the title block. */
  const [numberEdited, setNumberEdited] = useState(false);
  const addedPagesHere = new Set(added.map((a) => a.drawing.page));
  const [doc, setDoc] = useState<OpenedPdf | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState<string | null>(null);
  const [title, setTitle] = useState(pending.title);
  const [sheetNumber, setSheetNumber] = useState(pending.sheetNumber);
  const [saving, setSaving] = useState(false);

  // Open the PDF once; close it when this step goes away.
  useEffect(() => {
    if (!pdf) return;
    let opened: OpenedPdf | null = null;
    let active = true;
    openPdf(pending.file).then(
      (d) => {
        opened = d;
        if (active) setDoc(d);
        else void d.close();
      },
      (error: unknown) => active && setLoadError(error instanceof Error ? error.message : "That PDF could not be read."),
    );
    return () => {
      active = false;
      void opened?.close();
    };
  }, [pdf, pending.file]);

  // Preview: the chosen PDF page, or the image itself.
  useEffect(() => {
    let url: string | null = null;
    let active = true;
    const make = pdf ? doc?.preview(page) : Promise.resolve(URL.createObjectURL(pending.file));
    make?.then(
      (u) => {
        url = u;
        if (active) setPreview(u);
        else URL.revokeObjectURL(u);
      },
      () => active && setPreview(null),
    );
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [pdf, doc, page, pending.file]);

  // A file from the device (offline): guess the page's sheet number from its title block.
  useEffect(() => {
    if (!pdf || !doc || pending.source !== "upload" || numberEdited) return;
    let active = true;
    doc.text(page).then(
      (text) => {
        if (active) setSheetNumber(guessSheetNumber(titleBlockLines(text.items, text.width, text.height)));
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [pdf, doc, page, pending.source, numberEdited]);

  async function save({ another = false }: { another?: boolean } = {}) {
    setSaving(true);
    try {
      const sheet = pdf && doc ? await doc.renderSheet(page) : await prepareImageSheet(pending.file);
      const meta: DrawingMeta = {
        title: title.trim(),
        ...(sheetNumber.trim() ? { sheetNumber: sheetNumber.trim() } : {}),
        ...(pending.revisionLabel ? { revisionLabel: pending.revisionLabel } : {}),
        originalFileName: pending.fileName,
        fileType: pdf ? "pdf" : "image",
        page: pdf ? page : 1,
        pageCount: pdf && doc ? doc.pageCount : 1,
        width: sheet.width,
        height: sheet.height,
        source: pending.source,
        ...(pending.externalRef ? { externalRef: pending.externalRef } : {}),
      };
      // No signal: saved on this device and queued; it uploads on its own.
      const drawing = navigator.onLine
        ? await putCaDrawing(projectNumber, newCaDrawingId(), meta, sheet.blob)
        : { ...(await saveLocalDrawing(projectNumber, meta, sheet.blob)), url: "" };
      const list = [...added, { drawing, sheet: sheet.blob }];
      if (!another || !doc) {
        onAdded(list);
        return;
      }
      // Next page of the same file, with a fresh guess for its sheet number.
      const taken = new Set(list.map((a) => a.drawing.page));
      const next = Array.from({ length: doc.pageCount }, (_, i) => i + 1).find((n) => n > page && !taken.has(n)) ??
        Array.from({ length: doc.pageCount }, (_, i) => i + 1).find((n) => !taken.has(n));
      setAdded(list);
      setNumberEdited(false);
      setSheetNumber("");
      if (next) setPage(next);
      toaster.create({ type: "success", title: `Added ${meta.sheetNumber ?? meta.title}`, duration: 2500 });
    } catch (error) {
      notifyError("Could not add the drawing", error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Stack gap="4">
      <Text fontSize="sm" color="fg.muted" wordBreak="break-all">
        {pending.fileName}
      </Text>

      {loadError && (
        <Alert.Root status="error">
          <Alert.Indicator />
          <Alert.Description>{loadError}</Alert.Description>
        </Alert.Root>
      )}

      {pdf && doc && (
        <FormField label="Page" helperText={`This PDF has ${doc.pageCount} page${doc.pageCount === 1 ? "" : "s"}. Choose the floor plan.`}>
          <NativeSelect.Root size="lg">
            <NativeSelect.Field
              aria-label="Page"
              value={page}
              onChange={(e) => setPage(Number(e.currentTarget.value))}
              data-testid="ca-drawing-page"
            >
              {Array.from({ length: doc.pageCount }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  Page {i + 1}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </FormField>
      )}

      <Box
        borderWidth="1px"
        borderColor="line"
        borderRadius="md"
        bg="gray.100"
        minH="160px"
        display="flex"
        alignItems="center"
        justifyContent="center"
        overflow="hidden"
      >
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
          <img src={preview} alt="Drawing preview" style={{ maxHeight: "40dvh", width: "auto", maxWidth: "100%", background: "#fff" }} data-testid="ca-drawing-preview" />
        ) : (
          <Spinner color="brand.solid" />
        )}
      </Box>

      <FormField label="Title" required>
        <Input size="lg" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Level 1 Floor Plan" />
      </FormField>
      <FormField
        label="Sheet number"
        helperText={pending.source === "upload" && pdf && !numberEdited && sheetNumber ? "Read from the title block. Check it." : undefined}
      >
        <Input
          size="lg"
          value={sheetNumber}
          maxLength={60}
          onChange={(e) => {
            setNumberEdited(true);
            setSheetNumber(e.target.value);
          }}
          placeholder="e.g. A-101"
          data-testid="ca-drawing-sheet-number"
        />
      </FormField>

      {added.length > 0 && (
        <Text fontSize="sm" color="fg.muted" data-testid="ca-drawing-added-here">
          Added from this file: {added.map((a) => a.drawing.sheetNumber ?? a.drawing.title).join(", ")}
        </Text>
      )}

      <Stack direction={{ base: "column", sm: "row" }} justify="space-between" pt="2" gap="3">
        <Button
          variant="outline"
          size="lg"
          onClick={added.length > 0 ? () => onAdded(added) : onBack}
          disabled={saving}
        >
          {added.length > 0 ? "Done" : "Back"}
        </Button>
        <Stack direction={{ base: "column", sm: "row" }} gap="3">
          {pdf && doc && doc.pageCount > 1 && addedPagesHere.size + 1 < doc.pageCount && (
            <Button
              variant="outline"
              size="lg"
              onClick={() => void save({ another: true })}
              loading={saving}
              disabled={!title.trim() || Boolean(loadError) || addedPagesHere.has(page)}
            >
              Add sheet and another page
            </Button>
          )}
          <Button
            colorPalette="brand"
            size="lg"
            onClick={() => void save()}
            loading={saving}
            loadingText="Preparing…"
            disabled={!title.trim() || Boolean(loadError) || (pdf && !doc) || (pdf && addedPagesHere.has(page))}
          >
            Add drawing
          </Button>
        </Stack>
      </Stack>
    </Stack>
  );
}
