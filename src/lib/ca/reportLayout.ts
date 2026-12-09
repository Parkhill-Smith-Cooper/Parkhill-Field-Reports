import type { CaItemPhoto, CaReportItem } from "@/types/ca";

import { timeAtPin } from "./pins";

/**
 * Layout rules for the printed Field Observation Report. Pure, so they are
 * unit-tested and shared by the editor preview and the print page.
 */

/**
 * Photos in rows of two. Each row is printed as one unbreakable block (a row
 * is never split across pages); a lone photo sits in the left column. Zero
 * photos gives zero rows - the renderer then shows the template's two empty
 * "Photo" boxes.
 */
export function photoRows<T>(photos: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < photos.length; i += 2) rows.push(photos.slice(i, i + 2));
  return rows;
}

type SourcePhoto = { id: string; caption: string; pinId?: string; takenAt: string };
/** `createdAt` is when the pin was dropped: the order observations were made. */
type SourcePin = { id: string; label: string; note: string; createdAt?: string };

/**
 * Observations in the order they were made: by when each pin was dropped
 * (the order its number comes from), not by photo file dates, which for a
 * photo added from the library can run any way. A pin without a creation
 * time falls back to its first photo's. Ties keep the order given.
 */
function observationOrder<T extends { pin: SourcePin; photos: SourcePhoto[] }>(groups: T[]): T[] {
  const at = (g: T) => {
    const times = g.photos.map((p) => timeAtPin(p, g.pin)).sort();
    return g.pin.createdAt ?? times[0] ?? "";
  };
  return groups
    .map((g, index) => ({ g, key: at(g), index }))
    .sort((a, b) => a.key.localeCompare(b.key) || a.index - b.index)
    .map(({ g }) => g);
}

const toPhotos = (list: SourcePhoto[]): CaItemPhoto[] => list.map((p) => ({ photoId: p.id, caption: p.caption }));
const describePin = (pin: SourcePin, pinNames: Map<string, string>) =>
  [pinNames.get(pin.id) ?? pin.label, pin.note.trim()].filter(Boolean).join(": ");

/**
 * "Add to report": one observation item per pin, first observation first
 * (see `observationOrder`), pins with photos and note-only pins (`notePins`)
 * together; then one item for any photos not on a live pin. Photos within an
 * item are oldest first. Captions come from the photos; the description
 * starts from the pin's label and note so the engineer only has to refine it.
 */
export function itemsForReport(input: {
  photos: SourcePhoto[];
  pins: SourcePin[];
  /** Pins with a note but no photos here: observations without photos. */
  notePins?: SourcePin[];
  /** Display names for pins ("Pin 3" when unlabelled). */
  pinNames: Map<string, string>;
  newId: () => string;
}): CaReportItem[] {
  const pins = new Map(input.pins.map((p) => [p.id, p]));
  const groups = new Map<string, SourcePhoto[]>();
  const loose: SourcePhoto[] = [];

  for (const photo of [...input.photos].sort((a, b) => a.takenAt.localeCompare(b.takenAt))) {
    if (photo.pinId && pins.has(photo.pinId)) {
      const group = groups.get(photo.pinId) ?? [];
      group.push(photo);
      groups.set(photo.pinId, group);
    } else {
      loose.push(photo);
    }
  }

  const observations = observationOrder([
    ...[...groups].map(([pinId, photos]) => ({ pin: pins.get(pinId)!, photos })),
    ...(input.notePins ?? []).filter((p) => !groups.has(p.id)).map((pin) => ({ pin, photos: [] as SourcePhoto[] })),
  ]);

  const items: CaReportItem[] = observations.map(({ pin, photos }) => ({
    id: input.newId(),
    status: "in-progress",
    description: describePin(pin, input.pinNames),
    photos: toPhotos(photos),
    pinId: pin.id,
  }));
  if (loose.length > 0) {
    items.push({ id: input.newId(), status: "in-progress", description: "", photos: toPhotos(loose) });
  }
  return items;
}

/** One item per pin that has photos, then one for unpinned photos: `itemsForReport` without note-only pins. */
export function itemsFromPhotos(input: {
  photos: SourcePhoto[];
  pins: SourcePin[];
  pinNames: Map<string, string>;
  newId: () => string;
}): CaReportItem[] {
  return itemsForReport(input);
}

type NotePin = SourcePin & { createdAt: string; reportId?: string; deleted?: boolean };

/**
 * Pins dropped in this report with a label or note but no photos in it: each
 * is an observation without photos, and is offered to the report like an
 * unplaced photo. Pins already behind an item are left out. Oldest first.
 */
export function pinsWithoutPhotos<P extends NotePin>(input: {
  pins: P[];
  reportId: string;
  /** Pins with photos in this report: those come in with their photos. */
  pinsWithPhotos: Set<string>;
  items: Pick<CaReportItem, "pinId">[];
}): P[] {
  const used = new Set(input.items.map((i) => i.pinId).filter(Boolean));
  return input.pins
    .filter(
      (p) =>
        !p.deleted &&
        p.reportId === input.reportId &&
        (p.label.trim() || p.note.trim()) &&
        !used.has(p.id) &&
        !input.pinsWithPhotos.has(p.id),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** One observation item per pin, without photos, in the order they were dropped; the description is the pin's name and note. */
export function itemsFromPins(input: { pins: SourcePin[]; pinNames: Map<string, string>; newId: () => string }): CaReportItem[] {
  return itemsForReport({ photos: [], pins: [], notePins: input.pins, pinNames: input.pinNames, newId: input.newId });
}

/**
 * Photos taken at an observation's pin join its item on their own (oldest
 * first, after the item's photos): one taken later at the same spot lands
 * where it belongs. Photos already anywhere in the report (`used`), or that
 * the engineer took out of the item (`excludedPhotoIds`), are left alone.
 * When two items share a pin, the first gets them. Returns `items` itself
 * when nothing changes.
 */
export function withPinPhotos<T extends CaReportItem>(
  items: T[],
  photos: { id: string; caption: string; pinId?: string; takenAt: string }[],
  used: Set<string>,
): T[] {
  const taken = new Set(used);
  const seenPins = new Set<string>();
  let changed = false;
  const next = items.map((item) => {
    if (!item.pinId || seenPins.has(item.pinId)) return item;
    seenPins.add(item.pinId);
    const excluded = new Set(item.excludedPhotoIds ?? []);
    const add = photos
      .filter((p) => p.pinId === item.pinId && !taken.has(p.id) && !excluded.has(p.id))
      .sort((a, b) => a.takenAt.localeCompare(b.takenAt));
    if (add.length === 0) return item;
    for (const p of add) taken.add(p.id);
    changed = true;
    return { ...item, photos: [...item.photos, ...toPhotos(add)] };
  });
  return changed ? next : items;
}

/** The item's photos changed by the engineer: what was taken out is not added back on its own; what was put in is no longer excluded. */
export function withPhotoEdit(
  item: Pick<CaReportItem, "photos" | "excludedPhotoIds">,
  photos: CaItemPhoto[],
): Pick<CaReportItem, "photos" | "excludedPhotoIds"> {
  const now = new Set(photos.map((p) => p.photoId));
  const removed = item.photos.map((p) => p.photoId).filter((id) => !now.has(id));
  const excluded = [...new Set([...(item.excludedPhotoIds ?? []), ...removed])].filter((id) => !now.has(id));
  return { photos, excludedPhotoIds: excluded.length ? excluded : undefined };
}

/** When each pin was dropped, by id: the order pins are numbered in (`numberPins`). */
export function pinDropOrder(pins: { id: string; createdAt: string }[]): Map<string, string> {
  return new Map(pins.map((p) => [p.id, p.createdAt]));
}

const pinKey = (item: Pick<CaReportItem, "pinId">, order: Map<string, string>) =>
  item.pinId ? order.get(item.pinId) : undefined;

/**
 * "Add to report" with items already in the report: each new observation goes
 * where its pin belongs (before the first item whose pin was dropped later),
 * so pin 1 stays before pin 2 even when it is added afterwards. Items without
 * a pin go at the end. Existing items keep their order.
 */
export function mergeItems<T extends Pick<CaReportItem, "pinId">>(
  existing: T[],
  added: T[],
  order: Map<string, string>,
): T[] {
  const result = [...existing];
  for (const item of added) {
    const key = pinKey(item, order);
    const at = key === undefined ? -1 : result.findIndex((other) => {
      const k = pinKey(other, order);
      return k !== undefined && k > key;
    });
    if (at === -1) result.push(item);
    else result.splice(at, 0, item);
  }
  return result;
}

/**
 * Items for pins put in pin order (when each pin was dropped). Items without
 * a pin keep their places. Returns `items` itself when already in order.
 */
export function itemsInPinOrder<T extends Pick<CaReportItem, "pinId">>(items: T[], order: Map<string, string>): T[] {
  const slots = items.map((item, index) => ({ item, index, key: pinKey(item, order) })).filter((s) => s.key !== undefined);
  const sorted = [...slots].sort((a, b) => a.key!.localeCompare(b.key!) || a.index - b.index);
  if (sorted.every((s, i) => s === slots[i])) return items;
  const result = [...items];
  slots.forEach((slot, i) => {
    result[slot.index] = sorted[i].item;
  });
  return result;
}

/** Moves an element up or down by one; out-of-range moves leave the list unchanged. */
export function move<T>(list: T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** "July 14, 2026", from `yyyy-mm-dd` or an ISO timestamp, without time-zone drift for plain dates. */
export function formatLongDate(value: string): string {
  if (!value) return "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

/** "9:30 AM" from `HH:mm`. */
export function formatTime(value: string): string {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return value;
  const h = Number(match[1]);
  return `${((h + 11) % 12) + 1}:${match[2]} ${h < 12 ? "AM" : "PM"}`;
}
