/**
 * Site Route: the order an engineer moved through the site, reconstructed
 * from WHEN photos were taken at each floor-plan pin.
 *
 * A photo's `takenAt` is the file's own date, so a photo added from the
 * library can be older than the pin it is attached to. Nobody was at a pin
 * before it was dropped, so a photo's time at a pin is never earlier than
 * the pin's creation (`timeAtPin`). Without that, library photos order the
 * route by whatever their file dates happen to be.
 *
 * This is deliberately not location tracking. It uses only the pins the
 * engineer placed and the photo timestamps, both of which are exact, and it
 * says nothing about the path walked between pins. Live tracking ("Start
 * Tracking") is a placeholder until a positioning approach is chosen - see
 * docs/ca-positioning-research.md.
 */

import { isPlaced } from "./pins";

type RoutePin = {
  id: string;
  /** Absent on a location point not placed on a drawing (never a stop). */
  drawingId?: string;
  x?: number;
  y?: number;
  label: string;
  /** Device time the pin was dropped, ISO 8601. */
  createdAt?: string;
  deleted?: boolean;
};

type RoutePhoto = { id: string; pinId?: string; takenAt: string };

export type RouteStop = {
  pinId: string;
  /** 1-based position along the route. */
  step: number;
  x: number;
  y: number;
  label: string;
  /** First and last photo time at this pin (within the selected day; see `timeAtPin`). */
  firstAt: string;
  lastAt: string;
  photoCount: number;
};

/** A timestamp's calendar day on this device, `yyyy-mm-dd`. */
export function localDay(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** When the engineer was at `pin` for this photo: the photo time, but never before the pin existed. */
function timeAtPin(photo: RoutePhoto, pin: RoutePin): string {
  if (!pin.createdAt) return photo.takenAt;
  const taken = Date.parse(photo.takenAt);
  const created = Date.parse(pin.createdAt);
  return Number.isNaN(taken) || taken < created ? new Date(created).toISOString() : photo.takenAt;
}

/** Days on which photos were taken at pins on this drawing, newest first. */
export function routeDays(pins: RoutePin[], photos: RoutePhoto[], drawingId: string): string[] {
  const onSheet = new Map(pins.filter((p) => !p.deleted && p.drawingId === drawingId).map((p) => [p.id, p]));
  const days = new Set<string>();
  for (const photo of photos) {
    const pin = photo.pinId ? onSheet.get(photo.pinId) : undefined;
    if (pin) days.add(localDay(timeAtPin(photo, pin)));
  }
  return [...days].sort().reverse();
}

/**
 * Pins on `drawingId` that have photos (on `day`, if given), ordered by their
 * first photo's time at the pin (`timeAtPin`). Pins without photos are not stops: there is no time to place
 * them on the route. Ties keep pin creation order.
 */
export function buildSiteRoute(input: {
  pins: RoutePin[];
  photos: RoutePhoto[];
  drawingId: string;
  day?: string | null;
}): { stops: RouteStop[]; pinsWithoutPhotos: number } {
  const pins = input.pins.filter(isPlaced).filter((p) => !p.deleted && p.drawingId === input.drawingId);
  const pinsById = new Map(pins.map((p) => [p.id, p]));
  const byPin = new Map<string, string[]>();
  for (const photo of input.photos) {
    const pin = photo.pinId ? pinsById.get(photo.pinId) : undefined;
    if (!pin) continue;
    const time = timeAtPin(photo, pin);
    if (input.day && localDay(time) !== input.day) continue;
    const times = byPin.get(pin.id) ?? [];
    times.push(time);
    byPin.set(pin.id, times);
  }

  const stops = pins
    .map((pin, index) => {
      const times = (byPin.get(pin.id) ?? []).sort((a, b) => Date.parse(a) - Date.parse(b));
      return { pin, index, times };
    })
    .filter((s) => s.times.length > 0)
    .sort((a, b) => Date.parse(a.times[0]) - Date.parse(b.times[0]) || a.index - b.index)
    .map(({ pin, times }, i) => ({
      pinId: pin.id,
      step: i + 1,
      x: pin.x,
      y: pin.y,
      label: pin.label,
      firstAt: times[0],
      lastAt: times[times.length - 1],
      photoCount: times.length,
    }));

  const withPhotosEver = new Set(input.photos.map((p) => p.pinId).filter(Boolean));
  return {
    stops,
    pinsWithoutPhotos: pins.filter((p) => !withPhotosEver.has(p.id)).length,
  };
}
