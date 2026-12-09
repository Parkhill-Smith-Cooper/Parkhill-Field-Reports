/**
 * Pin numbering and names. Pins belong to the report they were dropped in,
 * and are numbered per report and drawing in the order they were dropped
 * (1, 2, 3 …); a pin without a label is called "Pin {n}". Location points
 * not on a drawing are numbered in a sequence of their own.
 */

type NumberablePin = { id: string; reportId?: string; drawingId?: string; createdAt: string; label: string; deleted?: boolean };

/**
 * The pins a report shows: the ones dropped in it. A pin from before pins
 * recorded their report counts as this report's when one of the report's own
 * photos, or a photo its items use, was taken at it; any pin an item of the
 * report refers to counts too. Pins of other reports are left out, so their
 * photos are unpinned here. Older pins come back with `reportId` set, so they
 * are numbered with the report's other pins.
 */
export function pinsOfReport<P extends { id: string; reportId?: string }>(
  pins: P[],
  input: {
    reportId: string;
    photos: { id: string; reportId?: string; pinId?: string }[];
    items?: { pinId?: string; photos?: { photoId: string }[] }[];
  },
): P[] {
  const inReport = new Set((input.items ?? []).flatMap((i) => (i.photos ?? []).map((p) => p.photoId)));
  const used = new Set<string>();
  for (const photo of input.photos) {
    if (photo.pinId && (photo.reportId === input.reportId || inReport.has(photo.id))) used.add(photo.pinId);
  }
  const inItems = new Set((input.items ?? []).map((i) => i.pinId).filter(Boolean));
  return pins
    .filter((p) => p.reportId === input.reportId || (!p.reportId && used.has(p.id)) || inItems.has(p.id))
    .map((p) => (p.reportId ? p : { ...p, reportId: input.reportId }));
}

/** True for a pin on a drawing; false for a location point not placed yet. */
export function isPlaced<T extends { drawingId?: string; x?: number; y?: number }>(
  pin: T,
): pin is T & { drawingId: string; x: number; y: number } {
  return pin.drawingId !== undefined && pin.x !== undefined && pin.y !== undefined;
}

export function numberPins(pins: NumberablePin[]): Map<string, number> {
  const numbers = new Map<string, number>();
  const counters = new Map<string, number>();
  for (const pin of [...pins].filter((p) => !p.deleted).sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const bucket = `${pin.reportId ?? ""}\u0000${pin.drawingId ?? ""}`;
    const n = (counters.get(bucket) ?? 0) + 1;
    counters.set(bucket, n);
    numbers.set(pin.id, n);
  }
  return numbers;
}

/**
 * When the engineer was at `pin` for this photo: the photo time, but never
 * before the pin existed. A photo's `takenAt` is the file's own date, so a
 * photo added from the library can be older than the pin it is attached to.
 */
export function timeAtPin(photo: { takenAt: string }, pin: { createdAt?: string }): string {
  if (!pin.createdAt) return photo.takenAt;
  const taken = Date.parse(photo.takenAt);
  const created = Date.parse(pin.createdAt);
  return Number.isNaN(taken) || taken < created ? new Date(created).toISOString() : photo.takenAt;
}

/** A pin's display name: its label, else "Pin {n}" ("Location {n}" for a point not on a drawing). */
export function pinName(pin: { label: string }, number: number | undefined, unplaced = false): string {
  return pin.label.trim() || `${unplaced ? "Location" : "Pin"} ${number ?? "?"}`;
}

/** Display names for pins, by id. */
export function pinNameMap(
  pins: { id: string; label: string; drawingId?: string; x?: number; y?: number }[],
  numbers: Map<string, number>,
): Map<string, string> {
  return new Map(pins.map((p) => [p.id, pinName(p, numbers.get(p.id), !isPlaced(p))]));
}
