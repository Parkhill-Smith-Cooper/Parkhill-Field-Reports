"use client";

import { Box, Button, Dialog, Grid, HStack, Portal, Spinner, Stack, Text } from "@chakra-ui/react";
import { CaStateLink } from "@/components/ca/CaStateLink";
import { useEffect, useRef, useState } from "react";
import { LuArrowDownUp, LuClock, LuCircleCheck, LuEye, LuFileCheck, LuImagePlus, LuTrash2 } from "react-icons/lu";

import { CaPhotoSheet } from "@/components/ca/CaPhotoSheet";
import { CaReportStateBadge } from "@/components/ca/CaReportStateBadge";
import { CaPlanMarkupDialog } from "@/components/ca/report/CaPlanMarkupDialog";
import { CaReportDocument } from "@/components/ca/report/CaReportDocument";
import { CaReportPhotoPanel } from "@/components/ca/report/CaReportPhotoPanel";
import type { CaPhotoView } from "@/hooks/ca/useCaPhotos";
import type { CaDrawingView } from "@/hooks/ca/useCaDrawings";
import type { CaPinView } from "@/hooks/ca/useCaPins";
import { EmptyState } from "@/components/EmptyState";
import { notifyError, toaster } from "@/components/ui/toaster";
import { useCaProject } from "@/context/CaProjectContext";
import { useCaDrawings } from "@/hooks/ca/useCaDrawings";
import { useCaPhotos } from "@/hooks/ca/useCaPhotos";
import { useCaPins } from "@/hooks/ca/useCaPins";
import { useCaReport, useCaReports } from "@/hooks/ca/useCaReports";
import { caSync } from "@/lib/ca/offline/appSync";
import { deleteLocalDraft, draftHasPendingSync, getLocalDraft } from "@/lib/ca/offline/draftStore";
import { photosHavePendingSync } from "@/lib/ca/offline/photoStore";
import { groupPhotosByPin, photoIdsInReport, type CaPhotoGroup } from "@/lib/ca/photoGroups";
import { numberPins, pinNameMap, pinsOfReport } from "@/lib/ca/pins";
import { buildReportLocations, MIN_ZOOM } from "@/lib/ca/reportLocations";
import { itemStatusesFollowActionItems, reportState } from "@/lib/ca/reportContent";
import { newCaItemId } from "@/lib/ca/ids";
import { photosAvailableToReport } from "@/lib/ca/reportPhotos";
import {
  formatLongDate,
  itemsForReport,
  itemsInPinOrder,
  mergeItems,
  pinDropOrder,
  pinsWithoutPhotos,
  withPinPhotos,
} from "@/lib/ca/reportLayout";
import { syncItemsWithActionItems } from "@/lib/ca/status";
import { useCaActionItems } from "@/hooks/ca/useCaActionItems";
import { caNavigate, caProjectPath, caReportPrintPath } from "@/lib/ca/routes";
import { deleteCaReport, issueCaReport } from "@/services/ca/reportService";
import type { CaPhotoMarkup, CaReportContent } from "@/types/ca";

const SAVE_DELAY_MS = 400;

/**
 * The report editor (a report's Report step). Every change is saved on this device within a moment and
 * synced on its own, so the report can be written with no signal. Issuing
 * needs a connection: it freezes the reviewed version as an immutable
 * revision and stamps Date Issued on the server.
 */
export function CaReportEditorView({ reportId }: { reportId: string }) {
  const { projectNumber } = useCaProject();
  const r = useCaReport(projectNumber, reportId);
  const { photos: allPhotos, editPhoto, deletePhoto } = useCaPhotos(projectNumber);
  const reportList = useCaReports(projectNumber);
  // The report list is complete only once loaded from a reachable server.
  const knownReportIds =
    reportList.loaded && reportList.serverReachable ? new Set(reportList.reports.map((x) => x.id)) : undefined;
  // This report's photos, older photos that belong to no report, and photos of deleted reports.
  const photos = photosAvailableToReport(allPhotos, reportId, knownReportIds);
  const { pins: projectPins } = useCaPins(projectNumber);
  const { drawings } = useCaDrawings(projectNumber);
  const actionItems = useCaActionItems(projectNumber);
  // Only the pins dropped in this report: photos at other reports' pins are unpinned here.
  const pins = pinsOfReport(projectPins, { reportId, photos: allPhotos, items: r.content?.items });

  const numbers = numberPins(pins);
  const pinNames = pinNameMap(pins, numbers);
  const photoGroups = groupPhotosByPin({ photos, pins, pinNumbers: numbers, pinNames, drawings });
  const backHref = caProjectPath(projectNumber, "reports");

  if (r.notFound) {
    return (
      <EmptyState
        icon={<LuFileCheck />}
        title="Report not found"
        description="It may have been deleted, or it was started on another device and has not synced yet."
        action={
          <Button asChild variant="outline" size="lg">
            <CaStateLink href={backHref}>Back to reports</CaStateLink>
          </Button>
        }
      />
    );
  }
  if (!r.loaded || !r.content) {
    return (
      <HStack gap="3" py="8" justify="center">
        <Spinner size="sm" color="brand.solid" />
        <Text color="fg.muted">Loading report…</Text>
      </HStack>
    );
  }

  const state = r.report
    ? r.syncState !== "synced" && r.report.latestRevision !== null
      ? "revising"
      : reportState(r.report)
    : "draft";
  const latestRevision = r.report?.latestRevision ?? null;
  const canIssue = state !== "issued";

  async function issue() {
    if (!navigator.onLine) throw new Error("Issuing needs a connection. Your report is saved on this device.");
    await caSync.syncNow();
    if (await draftHasPendingSync(reportId)) {
      throw new Error("The latest changes have not finished uploading yet. Try again in a moment.");
    }
    const local = await getLocalDraft(reportId);
    // The server freezes the arrows it has: ones still on this device would be missing from the issued report.
    const used = photoIdsInReport(local?.content ?? r.content!);
    if (await photosHavePendingSync(allPhotos.filter((p) => p.markup && used.has(p.id)).map((p) => p.id))) {
      throw new Error("Arrows drawn on a photo have not finished uploading yet. Try again in a moment.");
    }
    const expected = local?.clientUpdatedAt ?? r.version;
    if (!expected) throw new Error("The report has not reached the server yet. Try again in a moment.");
    const result = await issueCaReport(projectNumber, reportId, expected);
    await r.refresh();
    toaster.create({
      type: "success",
      title: `Report ${result.report.reportNumber} issued as Rev ${result.revision.revision}`,
      duration: 4000,
    });
    caNavigate(caReportPrintPath(projectNumber, reportId, result.revision.revision));
  }

  async function remove() {
    if (r.report) {
      if (!navigator.onLine) throw new Error("Deleting a synced report needs a connection.");
      await deleteCaReport(projectNumber, reportId);
    }
    await deleteLocalDraft(reportId);
    caNavigate(backHref);
  }

  return (
    <Stack gap={{ base: 5, md: 6 }}>
      <Stack gap="3">
        <HStack gap="3" wrap="wrap">
          <CaReportStateBadge state={state} latestRevision={latestRevision} />
        </HStack>
        <HStack gap="1.5" fontSize="sm" color={r.syncState === "synced" ? "fg.muted" : "orange.600"} data-testid="ca-report-sync">
          {r.syncState === "synced" ? <LuCircleCheck aria-hidden /> : <LuClock aria-hidden />}
          <Text>
            {r.syncState === "synced"
              ? "All changes saved and synced"
              : r.syncState === "error"
                ? "Saved on this device — upload failed, will retry"
                : "Saved on this device — waiting to upload"}
            {!r.report && " · gets its report number when it first syncs"}
          </Text>
        </HStack>

        <Stack direction={{ base: "column", sm: "row" }} gap="2">
          <Button asChild variant="outline" size="lg">
            <CaStateLink href={caReportPrintPath(projectNumber, reportId)}>
              <LuEye /> Preview / print draft
            </CaStateLink>
          </Button>
          {canIssue && (
            <IssueButton
              label={latestRevision === null ? "Issue report" : `Issue Rev ${latestRevision + 1}`}
              revision={latestRevision === null ? 0 : latestRevision + 1}
              onIssue={issue}
            />
          )}
        </Stack>
        {!canIssue && (
          <Text fontSize="sm" color="fg.muted">
            Rev {latestRevision} is issued and cannot change. Any edit below starts Rev {(latestRevision ?? 0) + 1}.
          </Text>
        )}
      </Stack>

      {r.revisions.length > 0 && (
        <Stack gap="2" borderWidth="1px" borderColor="line" borderRadius="lg" p={{ base: 4, md: 5 }} data-testid="ca-revisions">
          <Text fontSize="sm" fontWeight="bold" color="brand.fg" textTransform="uppercase" letterSpacing="wider">
            Issued revisions
          </Text>
          {r.revisions.map((rev) => (
            <HStack key={rev.id} justify="space-between" gap="3" wrap="wrap">
              <Text>
                <b>Rev {rev.revision}</b> · Issued {formatLongDate(rev.dateIssued)} by {rev.issuedBy}
              </Text>
              <Button asChild variant="outline" size="md">
                <CaStateLink href={caReportPrintPath(projectNumber, reportId, rev.revision)}>View / print Rev {rev.revision}</CaStateLink>
              </Button>
            </HStack>
          ))}
        </Stack>
      )}

      <Text fontSize="sm" color="fg.muted" data-print="hide">
        Click any field on the report to type. Tap an empty photo box to take or add a photo, or drag photos onto it from
        the panel on the right. Tap a photo to open it and draw arrows on it. Changes save on this device as you go.
      </Text>
      <EditorBody
        key={reportId}
        initial={r.content}
        onSave={r.save}
        photos={photos}
        projectPhotos={allPhotos}
        photoGroups={photoGroups}
        onSaveMarkup={(id, markup) => editPhoto(id, { markup })}
        issuedBefore={latestRevision !== null}
        onDeletePhotos={async (ids) => {
          for (const id of ids) await deletePhoto(id);
        }}
        pins={pins}
        drawings={drawings}
        pinNames={pinNames}
        projectNumber={projectNumber}
        reportId={reportId}
        reportNumber={r.report?.reportNumber ?? null}
        actionItems={actionItems}
        syncStatuses={itemStatusesFollowActionItems({
          serverState: r.serverState,
          state,
          hasLocalEdits: r.syncState !== "synced",
        })}
      />

      {latestRevision === null && <DeleteDraft onDelete={remove} />}
    </Stack>
  );
}

/** Keeps typing instant: edits update local state at once and are saved after a short pause. */
function EditorBody({
  initial,
  onSave,
  photos,
  projectPhotos,
  photoGroups,
  pins,
  drawings,
  pinNames,
  projectNumber,
  reportId,
  reportNumber,
  actionItems,
  syncStatuses,
  onSaveMarkup,
  issuedBefore,
  onDeletePhotos,
}: {
  initial: CaReportContent;
  onSave: (content: CaReportContent) => Promise<void>;
  photos: CaPhotoView[];
  /** Every photo in the project: photos already in the report render even if the picker would not offer them. */
  projectPhotos: CaPhotoView[];
  photoGroups: CaPhotoGroup<CaPhotoView>[];
  /** Saves the arrows drawn on a photo. */
  onSaveMarkup: (id: string, markup: CaPhotoMarkup) => Promise<void>;
  /** The report has an issued revision. */
  issuedBefore: boolean;
  /** Deletes photos from the project (the photo panel's unpinned photos). */
  onDeletePhotos: (ids: string[]) => Promise<void>;
  pins: CaPinView[];
  drawings: CaDrawingView[];
  projectNumber: string;
  reportId: string;
  reportNumber: string | null;
  pinNames: Map<string, string>;
  actionItems: ReturnType<typeof useCaActionItems>;
  /**
   * Keep item statuses in step with their pins' action items. Off for an
   * issued report: it is a snapshot, and changes only when the engineer edits it.
   */
  syncStatuses: boolean;
}) {
  const [content, setContent] = useState(initial);
  /** The report photo open full size. */
  const [openPhotoId, setOpenPhotoId] = useState<string | null>(null);
  /** The location (pin) whose floor plan is being drawn on. */
  const [openPlanId, setOpenPlanId] = useState<string | null>(null);
  const pending = useRef<CaReportContent | null>(null);
  const latest = useRef(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveRef = useRef(onSave);

  useEffect(() => {
    saveRef.current = onSave;
  }, [onSave]);

  // Save anything still pending when leaving the page or hiding the app.
  useEffect(() => {
    const flush = () => {
      clearTimeout(timer.current);
      if (pending.current) {
        const next = pending.current;
        pending.current = null;
        void saveRef.current(next).catch((error) => notifyError("Could not save the report", error));
      }
    };
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  function change(next: CaReportContent) {
    latest.current = next;
    setContent(next);
    pending.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const value = pending.current;
      pending.current = null;
      if (value) void saveRef.current(value).catch((error) => notifyError("Could not save the report", error));
    }, SAVE_DELAY_MS);
  }

  // Items follow their pins' action items: flagged → Deficient, closed →
  // Corrected (with the date). Saved like any edit, so it syncs offline-first.
  const changeRef = useRef(change);
  const forPinRef = useRef(actionItems.forPin);
  const reportPhotos = photos.filter((p) => p.reportId === reportId);
  const reportPhotosRef = useRef(reportPhotos);
  useEffect(() => {
    changeRef.current = change;
    forPinRef.current = actionItems.forPin;
    reportPhotosRef.current = reportPhotos;
  });

  // Photos taken at an observation's pin join its item on their own (the
  // engineer can still remove, add and reorder them). Not on an issued report.
  const pinPhotosKey =
    reportPhotos.map((p) => `${p.id}:${p.pinId ?? ""}`).join("|") + "#" + content.items.map((i) => i.pinId ?? "").join("|");
  useEffect(() => {
    if (!syncStatuses) return;
    void Promise.resolve().then(() => {
      const current = latest.current;
      const items = withPinPhotos(current.items, reportPhotosRef.current, photoIdsInReport(current));
      if (items !== current.items) changeRef.current({ ...current, items });
    });
  }, [pinPhotosKey, syncStatuses]);
  const actionItemsKey = actionItems.actionItems
    .map((i) => `${i.pinId}:${i.status}:${i.closedAt ?? ""}:${i.clientUpdatedAt}`)
    .join("|");
  const { loaded: actionItemsLoaded, serverLoaded: actionItemsComplete } = actionItems;
  useEffect(() => {
    if (!syncStatuses || !actionItemsLoaded) return;
    void Promise.resolve().then(() => {
      const current = latest.current;
      const items = syncItemsWithActionItems(current.items, forPinRef.current, { complete: actionItemsComplete });
      if (items !== current.items) changeRef.current({ ...current, items });
    });
  }, [actionItemsKey, actionItemsLoaded, actionItemsComplete, syncStatuses]);

  // Photos taken in this report's Capture step that are not in the report yet.
  const used = photoIdsInReport(content);
  // Photos the engineer took out of an observation stay out (they can be added again from the panel).
  const excluded = new Set(content.items.flatMap((i) => i.excludedPhotoIds ?? []));
  const unplaced = photos.filter((p) => p.reportId === reportId && !used.has(p.id) && !excluded.has(p.id));
  // Pins dropped in this report with only a note: observations without photos.
  const notePins = pinsWithoutPhotos({
    pins,
    reportId,
    pinsWithPhotos: new Set(photos.filter((p) => p.reportId === reportId && p.pinId).map((p) => p.pinId!)),
    items: content.items,
  });
  function addUnplaced() {
    const added = syncItemsWithActionItems(
      itemsForReport({ photos: unplaced, pins, notePins, pinNames, newId: newCaItemId }),
      actionItems.forPin,
    );
    change({ ...content, items: mergeItems(content.items, added, pinOrder) });
  }
  // Observations follow pin numbers. A draft that isn't (items added before
  // this rule, or moved by hand) can be put back in pin order in one step.
  const pinOrder = pinDropOrder(pins);
  const ordered = itemsInPinOrder(content.items, pinOrder);
  const outOfOrder = ordered !== content.items;
  const notInReport = [
    unplaced.length > 0 && `${unplaced.length} photo${unplaced.length === 1 ? "" : "s"}`,
    notePins.length > 0 && `${notePins.length} pin note${notePins.length === 1 ? "" : "s"}`,
  ].filter(Boolean);

  const urls = new Map(projectPhotos.map((p) => [p.id, p.src]));
  const markups = new Map(projectPhotos.map((p) => [p.id, p.markup]));
  const drawingUrls = new Map(drawings.map((d) => [d.id, d.src]));
  const locations = buildReportLocations({ content, photos: projectPhotos, pins, drawings });
  const openPlan = locations.find((l) => l.pinId === openPlanId) ?? null;
  return (
    <Stack gap="4">
      {notInReport.length > 0 && (
        <HStack
          gap="3"
          justify="space-between"
          wrap="wrap"
          bg="brand.subtle"
          borderRadius="md"
          px="4"
          py="3"
          data-print="hide"
          data-testid="ca-unplaced-photos"
        >
          <Text fontWeight="medium" color="brand.fg">
            {notInReport.join(" and ")} from Capture{" "}
            {unplaced.length + notePins.length === 1 ? "is" : "are"} not in the report yet.
          </Text>
          <Button colorPalette="brand" size="lg" onClick={addUnplaced}>
            <LuImagePlus /> Add to report
          </Button>
        </HStack>
      )}
      {outOfOrder && (
        <HStack
          gap="3"
          justify="space-between"
          wrap="wrap"
          bg="bg.muted"
          borderRadius="md"
          px="4"
          py="3"
          data-print="hide"
          data-testid="ca-items-out-of-order"
        >
          <Text fontWeight="medium">Observations are not in pin order.</Text>
          <Button variant="outline" size="lg" onClick={() => change({ ...content, items: ordered })}>
            <LuArrowDownUp /> Put in pin order
          </Button>
        </HStack>
      )}
      {/* Wide screens: the report with the photo panel beside it. Below that the
          panel is hidden; the photo boxes' menus offer the same photos. */}
      <Grid templateColumns={{ base: "minmax(0, 1fr)", lg: "minmax(0, 1fr) 280px" }} gap="5" alignItems="start">
        <CaReportDocument
          content={content}
          photoUrl={(id) => urls.get(id) ?? null}
          photoMarkup={(id) => markups.get(id)}
          reportNumber={reportNumber}
          revision={null}
          dateIssued={null}
          locations={{ list: locations, drawingUrl: (id) => drawingUrls.get(id) ?? null }}
          editing={{
            onChange: change,
            latest: () => latest.current,
            projectNumber,
            reportId,
            photos,
            pinNames,
            onOpenPhoto: setOpenPhotoId,
            onOpenPlan: setOpenPlanId,
          }}
        />
        <Box
          display={{ base: "none", lg: "block" }}
          data-print="hide"
          position="sticky"
          top="110px"
          maxH="calc(100dvh - 130px)"
          overflowY="auto"
          borderWidth="1px"
          borderColor="line"
          borderRadius="lg"
          p="4"
        >
          <CaReportPhotoPanel
            groups={photoGroups}
            dateVisited={content.dateVisited}
            usedIds={used}
            onDeletePhotos={onDeletePhotos}
          />
        </Box>
      </Grid>
      <CaPhotoSheet
        photo={projectPhotos.find((p) => p.id === openPhotoId) ?? null}
        onClose={() => setOpenPhotoId(null)}
        onSaveMarkup={async (id, markup) => {
          await onSaveMarkup(id, markup);
          // The issued revision keeps its photos as they were; like any edit, this starts the next one.
          if (issuedBefore) change({ ...latest.current });
        }}
      />
      <CaPlanMarkupDialog
        location={openPlan}
        url={openPlan?.drawing ? (drawingUrls.get(openPlan.drawing.id) ?? null) : null}
        zoom={(openPlanId && content.locationZoom?.[openPlanId]) || MIN_ZOOM}
        markup={openPlanId ? content.locationMarkup?.[openPlanId] : undefined}
        onClose={() => setOpenPlanId(null)}
        onSave={async (pinId, markup) =>
          change({ ...latest.current, locationMarkup: { ...latest.current.locationMarkup, [pinId]: markup } })
        }
      />
    </Stack>
  );
}

function IssueButton({ label, revision, onIssue }: { label: string; revision: number; onIssue: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

  return (
    <Dialog.Root role="alertdialog" open={open} onOpenChange={(e) => !busy && setOpen(e.open)} placement="center">
      <Dialog.Trigger asChild>
        <Button colorPalette="brand" size="lg">
          <LuFileCheck /> {label}
        </Button>
      </Dialog.Trigger>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content mx="4">
            <Dialog.Header>
              <Dialog.Title>Issue Rev {revision}?</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="2">
                <Text>
                  This freezes the report exactly as it is now, with Date Issued <b>{today}</b>.
                </Text>
                <Text color="fg.muted">
                  An issued revision can never be changed. Later edits become Rev {revision + 1}; Rev {revision} stays
                  as issued.
                </Text>
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="outline" size="lg" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                colorPalette="brand"
                size="lg"
                loading={busy}
                loadingText="Issuing…"
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onIssue();
                    setOpen(false);
                  } catch (error) {
                    notifyError("Could not issue the report", error);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Issue Rev {revision}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

function DeleteDraft({ onDelete }: { onDelete: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Box pt="2">
      {confirm ? (
        <Stack gap="2" borderWidth="1px" borderColor="border.error" borderRadius="md" p="3">
          <Text>Delete this draft report? This cannot be undone. Its photos stay in the project.</Text>
          <HStack justify="flex-end">
            <Button variant="ghost" size="lg" onClick={() => setConfirm(false)}>
              Keep draft
            </Button>
            <Button
              colorPalette="red"
              size="lg"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onDelete();
                } catch (error) {
                  notifyError("Could not delete the report", error);
                  setBusy(false);
                }
              }}
            >
              Delete draft
            </Button>
          </HStack>
        </Stack>
      ) : (
        <Button variant="ghost" colorPalette="red" size="lg" onClick={() => setConfirm(true)}>
          <LuTrash2 /> Delete draft
        </Button>
      )}
    </Box>
  );
}
