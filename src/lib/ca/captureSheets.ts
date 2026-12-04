/**
 * The sheet tabs of a report's Capture step.
 *
 * A report's observations are grouped by the sheet they were captured on: a
 * photo belongs to a sheet through its pin. The tabs are the sheets the
 * engineer picked for this report (`content.captureSheets`, saved with the
 * report so every device shows them), followed by any other sheet that holds
 * this report's pinned photos (older reports, or pins from another device).
 *
 * Pure, so it is unit-tested apart from the page.
 */

type TabPhoto = { id: string; pinId?: string };
type TabPin = { id: string; drawingId?: string };

/** The sheet (drawing id) each photo is on, through its pin; absent when it has none. */
function sheetOf(photo: TabPhoto, pinSheets: Map<string, string>): string | undefined {
  return photo.pinId ? pinSheets.get(photo.pinId) : undefined;
}

/** Pin id → sheet. Location points not on a drawing are on no sheet. */
const pinSheetMap = (pins: TabPin[]) =>
  new Map(pins.flatMap((p) => (p.drawingId ? [[p.id, p.drawingId] as const] : [])));

/**
 * The report's tabs, in order: the stored ones first (as picked), then the
 * sheets holding the report's photos, in sheet order. Only sheets the report
 * offers (`choiceIds`, in sheet order) are kept; each shows once.
 */
export function captureTabs(input: {
  stored: string[] | undefined;
  photos: TabPhoto[];
  pins: TabPin[];
  choiceIds: string[];
}): string[] {
  const offered = new Set(input.choiceIds);
  const pinSheets = pinSheetMap(input.pins);
  const used = new Set(input.photos.map((p) => sheetOf(p, pinSheets)).filter((id): id is string => Boolean(id)));
  const tabs: string[] = [];
  const add = (id: string) => {
    if (offered.has(id) && !tabs.includes(id)) tabs.push(id);
  };
  for (const id of input.stored ?? []) add(id);
  for (const id of input.choiceIds) if (used.has(id)) add(id);
  return tabs;
}

/** The photos pinned on one sheet. */
export function photosOnSheet<P extends TabPhoto>(photos: P[], pins: TabPin[], drawingId: string): P[] {
  const pinSheets = pinSheetMap(pins);
  return photos.filter((p) => sheetOf(p, pinSheets) === drawingId);
}

/** Photos with no pin, a deleted pin, or a location point not on a drawing: not on any sheet yet. */
export function unsortedPhotos<P extends TabPhoto>(photos: P[], pins: TabPin[]): P[] {
  const pinSheets = pinSheetMap(pins);
  return photos.filter((p) => !sheetOf(p, pinSheets));
}

/** How many of the photos are on each sheet. */
export function sheetPhotoCounts(photos: TabPhoto[], pins: TabPin[]): Map<string, number> {
  const pinSheets = pinSheetMap(pins);
  const counts = new Map<string, number>();
  for (const photo of photos) {
    const sheet = sheetOf(photo, pinSheets);
    if (sheet) counts.set(sheet, (counts.get(sheet) ?? 0) + 1);
  }
  return counts;
}

/**
 * The sheet to show: the one last shown on this device while it is still
 * offered, else the report's last tab, else the report's default sheet.
 */
export function pickActiveSheet(input: {
  remembered: string | null;
  tabs: string[];
  choiceIds: string[];
  fallback: string | null;
}): string | null {
  if (input.remembered && input.choiceIds.includes(input.remembered)) return input.remembered;
  return input.tabs.at(-1) ?? input.fallback;
}

/** The tabs as shown: the report's tabs, plus the sheet shown when it is not one yet. */
export function shownTabs(tabs: string[], active: string | null): string[] {
  return active && !tabs.includes(active) ? [...tabs, active] : tabs;
}

/** Device key for the sheet last shown in a report's Capture step. */
export const activeSheetKey = (projectNumber: string, reportId: string) =>
  `ca:capture-sheet:${projectNumber}:${reportId}`;
