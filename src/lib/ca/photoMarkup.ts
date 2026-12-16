import type { CaPhotoArrow, CaPhotoMarkup } from "@/types/ca";

/**
 * Geometry of the arrows drawn on photos. Arrows are stored as fractions of
 * the photo, so they sit on the same spot at any size, on screen and printed.
 */

export type Point = { x: number; y: number };
type Size = { width: number; height: number };
/** What is being dragged: the whole arrow, or one of its ends. */
export type ArrowPart = "body" | "tail" | "head";

/** The markup red, and how thick arrows are, as a share of the photo's long edge. */
export const ARROW_COLOR = "#e5141e";
const STROKE_SHARE = 0.008;
/** Shorter than this (share of the long edge) is a tap, not a drawn arrow. */
const MIN_LENGTH_SHARE = 0.025;
/** Length of the arrow a tap places. */
const TAP_LENGTH_SHARE = 0.18;

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const longEdge = (s: Size) => Math.max(s.width, s.height);

/**
 * The arrow in the photo's pixels: its shaft, and its filled head. `weight`
 * makes it thicker or thinner than on a photo (see `planArrowWeight`).
 */
export function arrowShape(arrow: CaPhotoArrow, size: Size, weight = 1) {
  const tail = { x: arrow.x1 * size.width, y: arrow.y1 * size.height };
  const tip = { x: arrow.x2 * size.width, y: arrow.y2 * size.height };
  const length = Math.hypot(tip.x - tail.x, tip.y - tail.y) || 1;
  const ux = (tip.x - tail.x) / length;
  const uy = (tip.y - tail.y) / length;
  const stroke = Math.max(1, longEdge(size) * STROKE_SHARE * weight);
  const headLength = Math.min(stroke * 4.5, length);
  const half = headLength * 0.45;
  const base = { x: tip.x - ux * headLength, y: tip.y - uy * headLength };
  return {
    tail,
    tip,
    /** Where the shaft meets the head. */
    base,
    stroke,
    head: [tip, { x: base.x - uy * half, y: base.y + ux * half }, { x: base.x + uy * half, y: base.y - ux * half }],
  };
}

/**
 * Arrows on a floor plan print equally thick at any zoom of the plan in the
 * report, and a little bolder than on photos, as the plan prints small.
 */
export function planArrowWeight(zoom: number): number {
  return 1.3 / zoom;
}

/** The arrow after dragging one part of it by (dx, dy), kept on the photo. */
export function dragArrow(arrow: CaPhotoArrow, part: ArrowPart, dx: number, dy: number): CaPhotoArrow {
  if (part === "tail") return { ...arrow, x1: clamp(arrow.x1 + dx), y1: clamp(arrow.y1 + dy) };
  if (part === "head") return { ...arrow, x2: clamp(arrow.x2 + dx), y2: clamp(arrow.y2 + dy) };
  // The whole arrow stops at the edge without changing its length or angle.
  const limit = (d: number, a: number, b: number) => Math.min(1 - Math.max(a, b), Math.max(-Math.min(a, b), d));
  const mx = limit(dx, arrow.x1, arrow.x2);
  const my = limit(dy, arrow.y1, arrow.y2);
  return { x1: arrow.x1 + mx, y1: arrow.y1 + my, x2: arrow.x2 + mx, y2: arrow.y2 + my };
}

/**
 * The arrow drawn from `from` to `to`; a tap places one of a standard size
 * pointing at it. Zoomed in, both lengths shrink to match what is on screen.
 */
export function drawArrow(from: Point, to: Point, size: Size, zoom = 1): CaPhotoArrow {
  const length = Math.hypot((to.x - from.x) * size.width, (to.y - from.y) * size.height);
  if (length >= (longEdge(size) * MIN_LENGTH_SHARE) / zoom) {
    return { x1: clamp(from.x), y1: clamp(from.y), x2: clamp(to.x), y2: clamp(to.y) };
  }
  // The tail goes down and left of the tap, or to the other side near an edge.
  const reach = (longEdge(size) * TAP_LENGTH_SHARE) / zoom / Math.SQRT2;
  const dx = reach / size.width;
  const dy = reach / size.height;
  return {
    x1: clamp(to.x >= dx ? to.x - dx : to.x + dx),
    y1: clamp(to.y + dy <= 1 ? to.y + dy : to.y - dy),
    x2: clamp(to.x),
    y2: clamp(to.y),
  };
}

/** Only the known fields, with positions rounded: what is stored. */
export function cleanMarkup(markup: CaPhotoMarkup): CaPhotoMarkup {
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  return {
    width: markup.width,
    height: markup.height,
    arrows: markup.arrows.map((a) => ({ x1: round(a.x1), y1: round(a.y1), x2: round(a.x2), y2: round(a.y2) })),
  };
}
