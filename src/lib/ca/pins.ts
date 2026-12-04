/**
 * Pin numbering and names. Pins are numbered per drawing in the order they
 * were dropped (1, 2, 3 …), and a pin without a label is called "Pin {n}".
 * Location points not on a drawing are numbered in a sequence of their own.
 */

type NumberablePin = { id: string; drawingId?: string; createdAt: string; label: string; deleted?: boolean };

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
    const bucket = pin.drawingId ?? "";
    const n = (counters.get(bucket) ?? 0) + 1;
    counters.set(bucket, n);
    numbers.set(pin.id, n);
  }
  return numbers;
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
