"use client";

import { Box, Button, HStack, Spinner, Stack, Text } from "@chakra-ui/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LuArrowRight, LuChevronRight, LuCloudDownload, LuCloudOff, LuImages, LuMap, LuMapPin, LuMapPinPlus, LuPlus, LuX } from "react-icons/lu";

import { CaActionItemDialog } from "@/components/ca/actionItems/CaActionItemDialog";
import { CaActionItemStatusBadge, CaActionItemSwitch } from "@/components/ca/actionItems/CaActionItemParts";
import { CaAddDrawingDialog } from "@/components/ca/CaAddDrawingDialog";
import { CaCaptureBar } from "@/components/ca/CaCaptureBar";
import { CaDrawingPicker, drawingLabel } from "@/components/ca/CaDrawingPicker";
import { CaDrawingViewer } from "@/components/ca/CaDrawingViewer";
import { CaPhotoGroups } from "@/components/ca/CaPhotoGroups";
import { CaPhotoSheet, type CaPinChoiceGroup } from "@/components/ca/CaPhotoSheet";
import { CaPinSheet } from "@/components/ca/CaPinSheet";
import { CaRemoveSheetDialog, type CaRemoveSheetPhotos } from "@/components/ca/CaRemoveSheetDialog";
import { CaSheetTabs } from "@/components/ca/CaSheetTabs";
import { CaStateLink } from "@/components/ca/CaStateLink";
import { EmptyState } from "@/components/EmptyState";
import { notifyError } from "@/components/ui/toaster";
import { useCaProject } from "@/context/CaProjectContext";
import { useCaActionItems, useCaTeam } from "@/hooks/ca/useCaActionItems";
import { useCaPhotos } from "@/hooks/ca/useCaPhotos";
import { useCaPins } from "@/hooks/ca/useCaPins";
import { useReportSheets } from "@/hooks/ca/useReportSheets";
import {
  activeSheetKey,
  captureTabs,
  photosOnSheet,
  pickActiveSheet,
  sheetPhotoCounts,
  shownTabs,
} from "@/lib/ca/captureSheets";
import { groupPhotosByPin, NO_PIN_GROUP, photoIdsInReport } from "@/lib/ca/photoGroups";
import { isReportSheet } from "@/lib/ca/sheetDisciplines";
import { isPlaced, numberPins, pinNameMap, pinsOfReport } from "@/lib/ca/pins";
import { isLinkedToCaApp } from "@/lib/ca/projectLink";
import { withoutPhotos } from "@/lib/ca/reportContent";
import { photosOfReport } from "@/lib/ca/reportPhotos";
import { defaultSheet } from "@/lib/ca/reportSheets";
import { caReportPath } from "@/lib/ca/routes";
import { isSyncedSet } from "@/lib/ca/syncedSets";
import { updateCaDrawing } from "@/services/ca/drawingService";
import { CA_MAX_REPORT_SHEETS, type CaPhotoMarkup } from "@/types/ca";

const SectionLabel = ({ children }: { children: React.ReactNode }) => (
  <Text fontSize="sm" fontWeight="semibold" color="fg.muted" textTransform="uppercase" letterSpacing="wide">
    {children}
  </Text>
);

/**
 * A report's Capture step: floor plans with photo pins, plus quick photo
 * capture. Photos taken here belong to this report. Drawings and pins belong
 * to the project, so the same locations can be used on every visit.
 *
 * Floor plans come from the drawing set the report was made with: the CA
 * application's current set when the report was started, synced on the
 * server. Every sheet of it is listed; one nobody has opened yet is rendered
 * on this device the first time it is chosen. With no set in the CA
 * application, drawings are added by hand ("Add drawing").
 *
 * Observations are grouped by sheet: each sheet the engineer works on (a
 * floor level, say) is a tab holding its pins and this report's photos at
 * them. The tabs are saved with the report (`content.captureSheets`); the
 * sheet last shown is remembered on this device, so it is still the one shown
 * when the step is opened again. Photos taken without a pin wait under
 * "Unsorted" until they are pinned.
 *
 * With no floor plan (or none needed), "Add Location Point" records a room
 * name, note and photos without a pin on a drawing. Such points become
 * observations like pins do, and can be placed on a drawing later.
 *
 * Everything captured here is saved on the device first and syncs on its own,
 * so the step works with no signal once the drawing has been opened online.
 */
export function CaReportCaptureStep({ reportId }: { reportId: string }) {
  const { projectNumber, project } = useCaProject();
  const { photos: allPhotos, loaded, serverReachable, editPhoto, deletePhoto } = useCaPhotos(projectNumber);
  const sheets = useReportSheets(projectNumber, reportId);
  const { drawings, loaded: drawingsLoaded, refresh: refreshDrawings, addedMany } = sheets.drawingsHook;
  const { sheetSets, choices, online, prepare, preparing, failed } = sheets;
  const { pins: projectPins, dropPin, addPoint, editPin, deletePin } = useCaPins(projectNumber);
  // Only the pins dropped in this report: other reports' pins are not shown here.
  const pins = pinsOfReport(projectPins, { reportId, photos: allPhotos, items: sheets.report.content?.items });
  const actionItems = useCaActionItems(projectNumber);
  const team = useCaTeam(projectNumber);
  const linked = isLinkedToCaApp(project);
  /** The observation whose action item is open in the modal. */
  const [actionItemPinId, setActionItemPinId] = useState<string | null>(null);
  /**
   * The list's "Action item" switch: on opens the modal to fill in the item
   * (raised in this report when saved); off un-flags it straight away.
   */
  const flagPin = (pinId: string, on: boolean) => {
    if (on) {
      setActionItemPinId(pinId);
      return;
    }
    actionItems.setFlag({ id: pinId, reportId }, false).catch((error) => notifyError("Could not save the action item", error));
  };
  const groupActionItems = {
    statusOf: (pinId: string) => actionItems.forPin(pinId)?.status,
    onToggle: flagPin,
    onEdit: setActionItemPinId,
    editing: actionItemPinId,
  };

  /** The sheet picked on this visit to the page; wins over the remembered one. */
  const [picked, setPicked] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  /** The tab whose removal is being confirmed. */
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [dropMode, setDropMode] = useState(false);
  /** A location point being placed on the drawing: the next tap places it. */
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [openPinId, setOpenPinId] = useState<string | null>(null);
  const [openPhotoId, setOpenPhotoId] = useState<string | null>(null);

  const pickerInput = useRef<HTMLInputElement>(null);

  const photos = photosOfReport(allPhotos, reportId);
  const report = sheets.report;
  const storedTabs = report.content?.captureSheets;
  const choiceIds = choices.map((d) => d.id);
  const tabIds = captureTabs({ stored: storedTabs, photos, pins, choiceIds });
  const rememberKey = activeSheetKey(projectNumber, reportId);
  const remembered = useSyncExternalStore(subscribeRemembered, () => readRemembered(rememberKey), () => null);
  const activeId = pickActiveSheet({
    remembered: picked ?? remembered,
    tabs: tabIds,
    choiceIds,
    // A new report opens on a sheet of its own discipline when the set has one.
    fallback: (defaultSheet(choices.filter((d) => isReportSheet(d, report.discipline))) ?? defaultSheet(choices))?.id ?? null,
  });
  const drawing = choices.find((d) => d.id === activeId) ?? null;
  const tabs = shownTabs(tabIds, drawing?.id ?? null);
  const syncedDrawing = Boolean(
    drawing?.drawingSetId && sheetSets.sets.some((s) => s.id === drawing.drawingSetId && isSyncedSet(s)),
  );
  // Waiting for the CA application's set: copied on the server, or listed on a device.
  const settingUp =
    !drawing && (sheetSets.syncing || Boolean(sheets.set && sheets.set.indexed === false) || !sheetSets.loaded);

  // A sheet nobody has opened yet is rendered when shown.
  useEffect(() => {
    if (drawing?.unrendered && online && !failed[drawing.id]) void prepare(drawing);
  }, [drawing, online, failed, prepare]);

  const numbers = numberPins(pins);
  const pinNames = pinNameMap(pins, numbers);
  const photoCount = new Map<string, number>();
  for (const photo of photos) {
    if (photo.pinId) photoCount.set(photo.pinId, (photoCount.get(photo.pinId) ?? 0) + 1);
  }
  const sheetPhotos = drawing ? photosOnSheet(photos, pins, drawing.id) : [];
  const sheetPins = drawing ? pins.filter(isPlaced).filter((p) => p.drawingId === drawing.id) : [];
  // Every pin on the sheet is listed, photos or not: photos can be filed to it later.
  const sheetGroups = groupPhotosByPin({
    photos: sheetPhotos,
    pins,
    pinNumbers: numbers,
    pinNames,
    drawings,
    emptyPins: sheetPins.map((p) => p.id),
  });
  // Photos on no sheet of this report: no pin yet (or its pin was deleted),
  // or pinned on a drawing the report does not list.
  const offered = new Set(choiceIds);
  const pinSheet = new Map(pins.map((p) => [p.id, p.drawingId]));
  // This report's location points that are not on a drawing (yet).
  const points = pins.filter((p) => !isPlaced(p) && p.reportId === reportId);
  const hasObservations = photos.length > 0 || points.some((p) => p.label.trim() || p.note.trim());
  const trayPhotos = photos.filter((p) => !offered.has((p.pinId && pinSheet.get(p.pinId)) || ""));
  const trayGroups = groupPhotosByPin({ photos: trayPhotos, pins, pinNumbers: numbers, pinNames, drawings }).map((g) =>
    g.key === NO_PIN_GROUP ? { ...g, title: "Unsorted" } : g,
  );
  const counts = sheetPhotoCounts(photos, pins);
  const byId = new Map(choices.map((d) => [d.id, d]));
  const pinChoices: CaPinChoiceGroup[] = (drawing ? [drawing.id, ...tabs.filter((id) => id !== drawing.id)] : tabs)
    .map((id) => byId.get(id))
    .filter((d): d is NonNullable<typeof d> => Boolean(d))
    .map((d) => ({
      sheet: drawingLabel(d),
      pins: pins
        .filter((p) => p.drawingId === d.id)
        .sort((a, b) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0))
        .map((p) => ({ id: p.id, name: pinNames.get(p.id) ?? "Pin" })),
    }));

  /** Saves the report's tabs with the report (on the device first; syncs on its own). */
  function saveTabs(next: string[]) {
    if (!report.content) return;
    void report.save({ ...report.content, captureSheets: next }).catch((error: unknown) =>
      notifyError("Could not save the report's sheets", error),
    );
  }

  /** Shows a sheet, adding it as a tab of the report if it is not one yet. */
  function showSheet(id: string) {
    showSheets([id]);
  }

  /** Adds sheets as tabs of the report (in one save) and shows the first. */
  function showSheets(ids: string[]) {
    if (ids.length === 0) return;
    setPicked(ids[0]);
    rememberSheet(rememberKey, ids[0]);
    setDropMode(false);
    setPlacingId(null);
    const fresh = ids.filter((id, i) => !tabs.includes(id) && ids.indexOf(id) === i);
    // The API takes up to CA_MAX_REPORT_SHEETS tabs; more would block the report's sync.
    const room = Math.max(0, CA_MAX_REPORT_SHEETS - tabs.length);
    if (fresh.length > room) {
      notifyError("Too many sheets for this report", new Error(`A report can have up to ${CA_MAX_REPORT_SHEETS} sheets.`));
    }
    const next = [...tabs, ...fresh.slice(0, room)];
    const stored = storedTabs ?? [];
    if (next.some((t) => !stored.includes(t))) saveTabs(next);
  }

  /**
   * Removes a tab (after `CaRemoveSheetDialog` confirmed), first moving its
   * photos to Unsorted or deleting them, as chosen. A removed shown tab hands
   * over to its neighbour.
   */
  async function removeTab(id: string, photosOnIt: CaRemoveSheetPhotos | null) {
    for (const photo of photosOnSheet(photos, pins, id)) {
      if (photosOnIt === "unsort") await editPhoto(photo.id, { pinId: undefined });
      else if (photosOnIt === "delete") await deletePhoto(photo.id);
    }
    const next = tabs.filter((t) => t !== id);
    if (id === drawing?.id && next.length > 0) {
      const to = next[Math.max(0, tabs.indexOf(id) - 1)];
      setPicked(to);
      rememberSheet(rememberKey, to);
      setDropMode(false);
    }
    saveTabs(next);
    setRemoveId(null);
  }

  /**
   * Deletes a pin (after the pin sheet confirmed). Its photos are either kept
   * in the report without a pin (Unsorted, at the end) or deleted too, and
   * then taken out of this report's draft.
   */
  async function removePin(pinId: string, withPhotos: boolean) {
    const at = photos.filter((p) => p.pinId === pinId);
    await deletePin(pinId);
    for (const photo of at) {
      if (withPhotos) await deletePhoto(photo.id);
      else await editPhoto(photo.id, { pinId: undefined });
    }
    const content = report.content;
    if (withPhotos && content) {
      const next = withoutPhotos(content, new Set(at.map((p) => p.id)));
      if (next !== content) await report.save(next);
    }
  }

  /** Saves the arrows drawn on a photo. On an issued report that uses it, that starts the next revision. */
  async function saveMarkup(id: string, markup: CaPhotoMarkup) {
    await editPhoto(id, { markup });
    const { content } = report;
    if (content && report.report?.latestRevision != null && photoIdsInReport(content).has(id)) await report.save(content);
  }

  /** "+ Sheet": opens the sheet search; the sheet chosen there becomes a tab. */
  function focusPicker() {
    const input = pickerInput.current;
    if (!input) return;
    input.scrollIntoView({ block: "nearest" });
    input.focus();
    input.click();
  }

  /** "Open pin" in a photo group: shows the pin's sheet, then the pin. */
  function openPinFromGroup(pinId: string) {
    const pin = pins.find((p) => p.id === pinId);
    if (pin?.drawingId && offered.has(pin.drawingId)) showSheet(pin.drawingId);
    setOpenPinId(pinId);
  }

  const openPin = pins.find((p) => p.id === openPinId) ?? null;
  // Looked up by id, so the open sheet reflects edits and sync as they happen.
  const openPhoto = photos.find((p) => p.id === openPhotoId) ?? null;

  async function onDrop(x: number, y: number) {
    if (!drawing) return;
    const placing = placingId;
    try {
      // Placing a location point keeps its id, name, note and photos.
      const pin = placing ? await editPin(placing, { drawingId: drawing.id, x, y }) : await dropPin(drawing.id, x, y, reportId);
      setDropMode(false);
      setPlacingId(null);
      setOpenPinId(pin.id);
    } catch (error) {
      notifyError(placing ? "Could not place the location point" : "Could not drop the pin", error);
    }
  }

  /** "Add Location Point": a room name, note and photos with no pin on a drawing. */
  async function addLocationPoint() {
    try {
      const point = await addPoint(reportId);
      setOpenPinId(point.id);
    } catch (error) {
      notifyError("Could not add the location point", error);
    }
  }

  function cancelDrop() {
    setDropMode(false);
    setPlacingId(null);
  }

  const placingName = placingId ? (pinNames.get(placingId) ?? "the location point") : null;

  async function setCurrent(id: string, isCurrent: boolean) {
    try {
      await updateCaDrawing(projectNumber, id, { isCurrent });
      await refreshDrawings();
    } catch (error) {
      notifyError("Could not update the drawing", error);
    }
  }

  return (
    <Stack gap={{ base: 6, md: 8 }}>
      {/* Floor plans and pins */}
      <Stack gap="3">
        <SectionLabel>Floor plans</SectionLabel>
        {!drawingsLoaded ? (
          <HStack gap="3" py="6" justify="center">
            <Spinner size="sm" color="brand.solid" />
            <Text color="fg.muted">Loading drawings…</Text>
          </HStack>
        ) : settingUp ? (
          <HStack gap="3" py="6" justify="center" data-testid="ca-drawings-syncing">
            <Spinner size="sm" color="brand.solid" />
            <Text color="fg.muted">Getting the latest drawings from the CA application…</Text>
          </HStack>
        ) : !drawing ? (
          <EmptyState
            icon={<LuMap />}
            title="No floor plans yet"
            description="Add a drawing to pin photos to the spots where they were taken, or add a location point by room name."
            action={
              <Stack direction={{ base: "column", sm: "row" }} gap="3" align="stretch">
                <Button colorPalette="brand" size="lg" onClick={() => setAddOpen(true)}>
                  <LuPlus /> Add drawing
                </Button>
                <Button variant="outline" size="lg" onClick={() => void addLocationPoint()} data-testid="ca-add-point-empty">
                  <LuMapPinPlus /> Add Location Point
                </Button>
              </Stack>
            }
          />
        ) : (
          <>
            <CaSheetTabs
              tabs={tabs
                .map((id) => byId.get(id))
                .filter((d): d is NonNullable<typeof d> => Boolean(d))
                .map((d) => ({
                  id: d.id,
                  short: d.sheetNumber ?? d.title,
                  label: drawingLabel(d),
                  count: counts.get(d.id) ?? 0,
                }))}
              activeId={drawing.id}
              panelId="ca-sheet-panel"
              onSelect={showSheet}
              onClose={tabs.length > 1 ? setRemoveId : undefined}
              onAddSheet={focusPicker}
            />
            <Stack gap="3" id="ca-sheet-panel" role="tabpanel" aria-labelledby={`ca-sheet-tab-${drawing.id}`}>
            <CaDrawingPicker
              drawings={choices}
              value={drawing}
              onChange={showSheet}
              inputRef={pickerInput}
              discipline={report.discipline}
              onAdd={() => setAddOpen(true)}
              // The CA application decides which of its sheets are current.
              onSetCurrent={syncedDrawing ? undefined : (d, isCurrent) => void setCurrent(d.id, isCurrent)}
            />
            {sheets.set && <SetLine sheets={sheets} />}
            {drawing.unrendered ? (
              <Box
                borderWidth="1px"
                borderColor="line"
                borderRadius="md"
                py="12"
                px="4"
                textAlign="center"
                data-testid="ca-sheet-preparing"
              >
                {failed[drawing.id] ? (
                  <Stack gap="3" align="center">
                    <Text color="fg.error">{failed[drawing.id]}</Text>
                    <Button variant="outline" onClick={() => sheets.retry(drawing.id)}>
                      Try again
                    </Button>
                  </Stack>
                ) : !online && !preparing[drawing.id] ? (
                  <Stack gap="2" align="center" color="fg.muted">
                    <LuCloudOff aria-hidden />
                    <Text>This sheet has not been opened on this device yet. It opens when you have signal.</Text>
                  </Stack>
                ) : (
                  <HStack gap="3" justify="center">
                    <Spinner size="sm" color="brand.solid" />
                    <Text color="fg.muted">Opening {drawing.sheetNumber ?? drawing.title}…</Text>
                  </HStack>
                )}
              </Box>
            ) : (
            <CaDrawingViewer
              key={drawing.id}
              src={drawing.src}
              width={drawing.width}
              height={drawing.height}
              title={`Drawing ${drawing.sheetNumber ?? ""} ${drawing.title}`.trim()}
              dropMode={dropMode}
              onDrop={onDrop}
              onPinTap={setOpenPinId}
              pins={sheetPins.map((p) => {
                const n = numbers.get(p.id);
                const count = photoCount.get(p.id) ?? 0;
                return {
                  id: p.id,
                  x: p.x,
                  y: p.y,
                  marker: String(n ?? ""),
                  name: `${pinNames.get(p.id)}, ${count} photo${count === 1 ? "" : "s"}${p.syncState === "synced" ? "" : ", waiting to upload"}`,
                  pending: p.syncState !== "synced",
                };
              })}
            />
            )}
            {drawing.unrendered ? null : dropMode ? (
              <HStack gap="3" justify="space-between" bg="brand.subtle" borderRadius="md" px="4" py="3" data-print="hide" data-testid="ca-drop-banner">
                <Text fontWeight="medium" color="brand.fg">
                  {placingName ? `Tap the drawing to place “${placingName}”.` : "Tap the drawing where the photos are."}
                </Text>
                <Button variant="outline" size="lg" onClick={cancelDrop} bg="bg">
                  <LuX /> Cancel
                </Button>
              </HStack>
            ) : (
              <Button
                colorPalette="brand"
                size="xl"
                minH="64px"
                onClick={() => {
                  setPlacingId(null);
                  setDropMode(true);
                }}
                data-print="hide"
              >
                <LuMapPin /> Drop pin
              </Button>
            )}
            <Stack gap="2" pt="2" data-testid="ca-sheet-photos">
              <Text fontWeight="semibold">
                On this sheet
                {loaded
                  ? ` (${sheetPins.length} pin${sheetPins.length === 1 ? "" : "s"} · ${sheetPhotos.length} photo${sheetPhotos.length === 1 ? "" : "s"})`
                  : ""}
              </Text>
              {loaded && sheetGroups.length === 0 ? (
                <Text color="fg.muted" fontSize="sm">
                  No pins on this sheet yet. Drop a pin where you are, then add a note or photos there.
                </Text>
              ) : (
                <CaPhotoGroups
                  projectNumber={projectNumber}
                  groups={sheetGroups}
                  onOpen={(p) => setOpenPhotoId(p.id)}
                  onSelectGroup={() => {}}
                  onOpenPin={openPinFromGroup}
                  actionItems={groupActionItems}
                />
              )}
            </Stack>
            </Stack>
          </>
        )}
      </Stack>

      {/* Location points: observations by room name, not on a drawing */}
      <Stack gap="3" data-testid="ca-location-points">
        <SectionLabel>Location points{points.length ? ` (${points.length})` : ""}</SectionLabel>
        {points.length > 0 && (
          <Stack gap="0" borderWidth="1px" borderColor="line" borderRadius="md" overflow="hidden">
            {points.map((point, i) => {
              const count = photoCount.get(point.id) ?? 0;
              const item = actionItems.forPin(point.id);
              return (
                <HStack
                  key={point.id}
                  gap="0"
                  borderTopWidth={i === 0 ? "0" : "1px"}
                  borderColor="line"
                  data-testid="ca-location-point-row"
                >
                  <Button
                    variant="ghost"
                    flex="1"
                    minW="0"
                    h="auto"
                    minH="56px"
                    py="3"
                    px="4"
                    borderRadius="0"
                    justifyContent="space-between"
                    textAlign="left"
                    whiteSpace="normal"
                    data-testid="ca-location-point"
                    onClick={() => setOpenPinId(point.id)}
                  >
                    <Stack gap="0.5" minW="0" flex="1">
                      <Text fontWeight="semibold" truncate>
                        {pinNames.get(point.id)}
                      </Text>
                      <Text fontSize="sm" color="fg.muted" fontWeight="normal" lineClamp={1}>
                        {[point.note.trim(), `${count} photo${count === 1 ? "" : "s"}`, point.syncState === "synced" ? "" : "waiting to upload"]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    </Stack>
                    <LuChevronRight aria-hidden />
                  </Button>
                  <HStack gap="2" px="3" flexShrink={0} data-testid="ca-location-point-action-item">
                    {item && (
                      <Box
                        as="button"
                        cursor="pointer"
                        borderRadius="sm"
                        aria-label={`Edit action item: ${pinNames.get(point.id) ?? "location point"}`}
                        data-testid="ca-location-point-action-item-edit"
                        onClick={() => setActionItemPinId(point.id)}
                        _focusVisible={{ outline: "3px solid", outlineColor: "brand.focusRing", outlineOffset: "2px" }}
                      >
                        <CaActionItemStatusBadge status={item.status} />
                      </Box>
                    )}
                    <CaActionItemSwitch
                      size="sm"
                      hideLabel
                      label={`Action item: ${pinNames.get(point.id) ?? "location point"}`}
                      checked={Boolean(item) || actionItemPinId === point.id}
                      onChange={(on) => flagPin(point.id, on)}
                    />
                  </HStack>
                </HStack>
              );
            })}
          </Stack>
        )}
        <Button variant="outline" size="lg" minH="56px" onClick={() => void addLocationPoint()} data-print="hide" data-testid="ca-add-point">
          <LuMapPinPlus /> Add Location Point
        </Button>
        <Text fontSize="sm" color="fg.muted">
          A room name, note and photos without a pin on a drawing. It becomes an observation in the report, and can be placed on a drawing later.
        </Text>
      </Stack>

      {/* Quick capture and this report's photos */}
      <Stack gap="3">
        <SectionLabel>Photos{loaded ? ` (${photos.length})` : ""}</SectionLabel>
        <CaCaptureBar projectNumber={projectNumber} reportId={reportId} />
        {drawing && (
          <Text fontSize="sm" color="fg.muted">
            Photos taken here go to Unsorted. To file them on a sheet, drop a pin first, or open a photo and pin it.
          </Text>
        )}
        {!serverReachable && (
          <Text fontSize="sm" color="fg.muted">
            Showing photos on this device
          </Text>
        )}
        {!loaded ? (
          <HStack gap="3" py="6" justify="center">
            <Spinner size="sm" color="brand.solid" />
            <Text color="fg.muted">Loading photos…</Text>
          </HStack>
        ) : (
          <>
            {photos.length === 0 ? (
              <EmptyState
                icon={<LuImages />}
                title="No photos yet"
                description="Take or choose photos, or drop a pin and take them there. They are saved on this device right away and upload when there is a connection."
              />
            ) : (
              trayGroups.length > 0 && (
                <CaPhotoGroups
                  projectNumber={projectNumber}
                  groups={trayGroups}
                  onOpen={(p) => setOpenPhotoId(p.id)}
                  onSelectGroup={() => {}}
                  onOpenPin={openPinFromGroup}
                  actionItems={groupActionItems}
                />
              )
            )}
            {hasObservations && (
              <Button asChild colorPalette="brand" size="xl" minH="64px" data-print="hide">
                <CaStateLink href={caReportPath(projectNumber, reportId, "report")}>
                  Continue to report <LuArrowRight />
                </CaStateLink>
              </Button>
            )}
          </>
        )}
      </Stack>

      <CaRemoveSheetDialog
        sheet={removeId ? drawingLabel(byId.get(removeId) ?? { title: "this sheet" }) : null}
        photoCount={removeId ? (counts.get(removeId) ?? 0) : 0}
        onCancel={() => setRemoveId(null)}
        onRemove={(photosOnIt) => removeTab(removeId!, photosOnIt)}
      />

      <CaAddDrawingDialog
        projectNumber={projectNumber}
        drawings={drawings}
        sheetSets={sheetSets}
        open={addOpen}
        onOpenChange={setAddOpen}
        maxSheets={CA_MAX_REPORT_SHEETS - tabs.length}
        onAdded={(list) => {
          void addedMany(list);
          showSheets(list.map(({ drawing: d }) => d.id));
        }}
      />

      <CaPinSheet
        projectNumber={projectNumber}
        pin={openPin}
        number={openPin ? (numbers.get(openPin.id) ?? 0) : 0}
        reportId={reportId}
        photos={photos}
        onClose={() => setOpenPinId(null)}
        onSave={(patch) => editPin(openPin!.id, patch)}
        onDelete={(withPhotos) => removePin(openPin!.id, withPhotos)}
        onOpenPhoto={(p) => setOpenPhotoId(p.id)}
        onDeletePhoto={deletePhoto}
        onPlace={
          openPin && !isPlaced(openPin) && drawing && !drawing.unrendered
            ? () => {
                setPlacingId(openPin.id);
                setDropMode(true);
                setOpenPinId(null);
              }
            : undefined
        }
        onDiscardEmpty={
          openPin && !isPlaced(openPin) && !actionItems.forPin(openPin.id) ? () => void deletePin(openPin.id) : undefined
        }
        actionItem={
          openPin
            ? {
                item: actionItems.forPin(openPin.id),
                team,
                linked,
                onSave: (draft) =>
                  draft
                    ? actionItems.edit({ id: openPin.id, reportId }, draft)
                    : actionItems.setFlag({ id: openPin.id, reportId }, false),
              }
            : undefined
        }
      />

      <CaActionItemDialog
        target={actionItemPinId ? { pinId: actionItemPinId, name: pinNames.get(actionItemPinId) ?? "Observation" } : null}
        item={actionItemPinId ? actionItems.forPin(actionItemPinId) : undefined}
        team={team}
        linked={linked}
        onClose={() => setActionItemPinId(null)}
        onSave={(draft) => actionItems.edit({ id: actionItemPinId!, reportId }, draft)}
        onRemove={() => actionItems.setFlag({ id: actionItemPinId!, reportId }, false)}
      />

      <CaPhotoSheet
        photo={openPhoto}
        onClose={() => setOpenPhotoId(null)}
        onSaveCaption={(id, caption) => editPhoto(id, { caption })}
        onSaveMarkup={saveMarkup}
        pinName={openPhoto?.pinId ? pinNames.get(openPhoto.pinId) : undefined}
        onUnpin={(id) => editPhoto(id, { pinId: undefined })}
        onDelete={deletePhoto}
        pinChoices={pinChoices}
        onPin={(id, pinId) => editPhoto(id, { pinId })}
      />
    </Stack>
  );
}

/** Which drawing set the report uses, and saving its sheets for a visit with no signal. */
function SetLine({ sheets }: { sheets: ReturnType<typeof useReportSheets> }) {
  const set = sheets.set!;
  const progress = sheets.offlineProgress;
  return (
    <HStack gap="2" justify="space-between" wrap="wrap" fontSize="sm" color="fg.muted">
      <Text data-testid="ca-report-drawing-set">
        Drawing set: {set.revisionLabel ?? set.title ?? set.fileName}
        {set.isCurrent === false ? " (a newer set is in the CA application)" : ""}
      </Text>
      {sheets.online && sheets.needsOffline && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void sheets.saveAllForOffline()}
          loading={Boolean(progress)}
          loadingText={progress ? `Saving sheets… ${progress.done} of ${progress.total}` : undefined}
          data-testid="ca-save-sheets-offline"
        >
          <LuCloudDownload /> Save all sheets for offline
        </Button>
      )}
    </HStack>
  );
}

// The sheet last shown in a report's Capture step, remembered on this device
// (a convenience: with storage blocked, the report's last tab is shown).
const rememberedListeners = new Set<() => void>();

function subscribeRemembered(listener: () => void) {
  rememberedListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    rememberedListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readRemembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function rememberSheet(key: string, id: string) {
  try {
    localStorage.setItem(key, id);
  } catch {
    // Storage unavailable (private mode, blocked): just not remembered.
  }
  for (const listener of rememberedListeners) listener();
}
