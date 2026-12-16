import { ARROW_COLOR, arrowShape } from "@/lib/ca/photoMarkup";
import type { CaPhotoArrow, CaPhotoMarkup } from "@/types/ca";

/** One arrow, in the photo's pixels (inside an SVG whose viewBox is the photo's size). */
export function ArrowGlyph({
  arrow,
  size,
  weight,
}: {
  arrow: CaPhotoArrow;
  size: { width: number; height: number };
  weight?: number;
}) {
  const { tail, base, stroke, head } = arrowShape(arrow, size, weight);
  return (
    <g data-testid="ca-photo-arrow">
      <line x1={tail.x} y1={tail.y} x2={base.x} y2={base.y} stroke={ARROW_COLOR} strokeWidth={stroke} />
      <polygon points={head.map((p) => `${p.x},${p.y}`).join(" ")} fill={ARROW_COLOR} />
    </g>
  );
}

/**
 * A photo's arrows, laid over its `<img>`. The parent must be positioned and
 * hold only that image, and `fit` must match how the image fills it: `cover`
 * (cropped thumbnails), or `contain` (whole, centred, never enlarged).
 */
export function CaPhotoMarkupOverlay({ markup, fit }: { markup: CaPhotoMarkup | undefined; fit: "cover" | "contain" }) {
  if (!markup?.arrows.length) return null;
  return (
    <svg
      viewBox={`0 0 ${markup.width} ${markup.height}`}
      preserveAspectRatio={fit === "cover" ? "xMidYMid slice" : "xMidYMid meet"}
      aria-hidden
      style={{
        position: "absolute",
        pointerEvents: "none",
        ...(fit === "cover"
          ? { inset: 0, width: "100%", height: "100%" }
          : {
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              width: markup.width,
              height: markup.height,
              maxWidth: "100%",
              maxHeight: "100%",
            }),
      }}
    >
      {markup.arrows.map((arrow, i) => (
        <ArrowGlyph key={i} arrow={arrow} size={markup} />
      ))}
    </svg>
  );
}
