"use client";

import { useEffect, useRef, useState } from "react";
import { LuMinus, LuPencil, LuPlus } from "react-icons/lu";

import { ArrowGlyph } from "@/components/ca/CaPhotoMarkup";
import { EditTip } from "@/components/ca/EditTip";
import { planArrowWeight } from "@/lib/ca/photoMarkup";
import { clampZoom, insetView, INSET_HEIGHT, INSET_WIDTH } from "@/lib/ca/reportLocations";
import type { CaPhotoMarkup, CaReportLocation } from "@/types/ca";

/** Zoom change per button press, and per wheel notch. */
const BUTTON_STEP = 1.5;
const WHEEL_STEP = 1.2;

/**
 * The floor plan around the pin, always the same size and in the same corner.
 *
 * When editing, a click starts zooming: the wheel or the − / + buttons zoom
 * around the pin, and clicking anywhere outside (or tabbing away) saves the
 * zoom into the report. Escape puts it back as it was. The pencil opens the
 * plan large, to draw arrows on it.
 */
export function FloorPlanInset({
  location,
  url,
  zoom,
  markup,
  onZoom,
  onEdit,
}: {
  location: CaReportLocation;
  url: string | null;
  zoom: number;
  /** Arrows drawn on the plan. */
  markup?: CaPhotoMarkup;
  onZoom?: (zoom: number) => void;
  /** Opens the plan for drawing arrows on it. */
  onEdit?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [draft, setDraft] = useState(zoom);
  // The zoom being edited, readable from the document listeners below.
  const draftRef = useRef(zoom);
  const commitRef = useRef<() => void>(() => {});

  const shown = active ? draft : zoom;
  const editable = Boolean(onZoom);

  function setZoom(next: number) {
    const value = clampZoom(next);
    draftRef.current = value;
    setDraft(value);
  }
  function start() {
    if (!editable || active) return;
    draftRef.current = zoom;
    setDraft(zoom);
    setActive(true);
  }
  function commit() {
    setActive(false);
    if (draftRef.current !== zoom) onZoom?.(draftRef.current);
  }
  function cancel() {
    setActive(false);
  }

  useEffect(() => {
    commitRef.current = commit;
  });

  // While zooming: the wheel zooms (not scrolls), and a click outside saves.
  useEffect(() => {
    const el = box.current;
    if (!active || !el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setZoom(draftRef.current * (event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP));
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!el.contains(event.target as Node)) commitRef.current();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      el.removeEventListener("wheel", onWheel);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [active]);

  const drawing = location.drawing;
  const view = drawing
    ? insetView({ sheetWidth: drawing.width, sheetHeight: drawing.height, x: location.x, y: location.y, zoom: shown })
    : null;

  return (
    <div
      ref={box}
      className={`loc-plan${editable ? " tap" : ""}${active ? " active" : ""}`}
      style={{ width: INSET_WIDTH, height: INSET_HEIGHT }}
      data-testid="ca-location-plan"
      data-zoom={shown}
      {...(editable && {
        role: "button",
        tabIndex: 0,
        "aria-label": `Floor plan at ${location.title}, zoom ${shown}×. ${active ? "Use + and − to zoom; Enter saves, Escape cancels." : "Click to zoom."}`,
        onClick: start,
        onKeyDown: (event: React.KeyboardEvent) => {
          if (!active) {
            if (event.target !== event.currentTarget) return; // The pencil's own keys.
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              start();
            }
            return;
          }
          if (event.key === "+" || event.key === "=") setZoom(draftRef.current * BUTTON_STEP);
          else if (event.key === "-") setZoom(draftRef.current / BUTTON_STEP);
          else if (event.key === "Enter") commit();
          else if (event.key === "Escape") cancel();
          else return;
          event.preventDefault();
        },
        onBlur: (event: React.FocusEvent) => {
          if (active && !event.currentTarget.contains(event.relatedTarget as Node | null)) commit();
        },
      })}
    >
      {view && url ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- print fidelity */}
          <img
            src={url}
            alt={`Floor plan${location.subtitle ? `, ${location.subtitle}` : ""}`}
            draggable={false}
            style={{ left: view.left, top: view.top, width: view.width, height: view.height }}
          />
          <span className="loc-pin" style={{ left: view.pinLeft, top: view.pinTop }} aria-hidden />
          {drawing && markup && markup.arrows.length > 0 && (
            <svg
              viewBox={`0 0 ${drawing.width} ${drawing.height}`}
              preserveAspectRatio="none"
              aria-hidden
              style={{
                position: "absolute",
                left: view.left,
                top: view.top,
                width: view.width,
                height: view.height,
                pointerEvents: "none",
              }}
            >
              {markup.arrows.map((arrow, i) => (
                <ArrowGlyph key={i} arrow={arrow} size={drawing} weight={planArrowWeight(shown)} />
              ))}
            </svg>
          )}
        </>
      ) : (
        <span className="loc-missing">Floor plan not available</span>
      )}
      {editable && !active && <span className="loc-hint screen-only">Click to zoom</span>}
      {onEdit && !active && view && url && (
        <EditTip>
          <button
            type="button"
            className="icon-btn loc-edit screen-only"
            aria-label={`Edit floor plan at ${location.title}`}
            onClick={(event) => {
              event.stopPropagation();
              onEdit();
            }}
            data-testid="ca-plan-edit"
          >
            <LuPencil />
          </button>
        </EditTip>
      )}
      {active && (
        <div className="loc-zoom screen-only" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => setZoom(draftRef.current / BUTTON_STEP)}>
            <LuMinus />
          </button>
          <span className="loc-level">{shown.toFixed(1)}×</span>
          <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => setZoom(draftRef.current * BUTTON_STEP)}>
            <LuPlus />
          </button>
        </div>
      )}
    </div>
  );
}
