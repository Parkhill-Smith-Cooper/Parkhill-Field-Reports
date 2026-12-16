"use client";

import { Box, Button, Dialog, HStack, IconButton, Image, Stack, Text } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import { LuMinus, LuMoveUpRight, LuPlus, LuScan, LuTrash2, LuUndo2 } from "react-icons/lu";
import { TransformComponent, TransformWrapper, type ReactZoomPanPinchRef } from "react-zoom-pan-pinch";

import { notifyError } from "@/components/ui/toaster";
import { ARROW_COLOR, arrowShape, cleanMarkup, dragArrow, drawArrow, planArrowWeight, type ArrowPart, type Point } from "@/lib/ca/photoMarkup";
import { insetRegion, MAX_ZOOM } from "@/lib/ca/reportLocations";
import { CA_MAX_PHOTO_ARROWS, type CaPhotoArrow, type CaPhotoMarkup } from "@/types/ca";

import { ArrowGlyph } from "./CaPhotoMarkup";

type Drag = {
  pointerId: number;
  from: Point;
  /** The arrows before the drag, for undo and for a cancelled touch. */
  before: CaPhotoArrow[];
} & ({ kind: "draw" } | { kind: "edit"; index: number; part: ArrowPart });

/** Marks what is dragged by itself, so dragging it never pans the photo. */
const GRAB_CLASS = "ca-markup-grab";
/** Room around the fitted photo, so a handle at its very edge is not cut off. */
const FIT_MARGIN = "32px";

const NUDGE: Record<string, [number, number]> = {
  ArrowLeft: [-0.01, 0],
  ArrowRight: [0.01, 0],
  ArrowUp: [0, -0.01],
  ArrowDown: [0, 0.01],
};

/**
 * Draws red arrows on a photo. With the Arrow tool on, drag from the tail to
 * what it points at (or tap to place one); the tool then turns off and the
 * new arrow is selected. Drag an arrow to move it, or its round handles to
 * change its length and direction. Nothing is kept until Save.
 *
 * Fills its parent (a column flexbox of a set height). The photo fits the
 * space and zooms with the buttons, the wheel or a pinch; dragging beside the
 * arrows pans it, except while the Arrow tool is on.
 *
 * With `plan` it edits a report location's floor plan instead: the pin is
 * shown, it opens zoomed to the part the report shows, and a dashed frame
 * marks that part.
 */
export function CaPhotoMarkupEditor({
  src,
  alt,
  markup,
  plan,
  onSave,
  onDone,
}: {
  src: string;
  alt: string;
  markup: CaPhotoMarkup | undefined;
  /** For a floor plan: where its pin is, and its zoom in the report. */
  plan?: { x: number; y: number; zoom: number };
  onSave: (markup: CaPhotoMarkup) => Promise<void>;
  onDone: () => void;
}) {
  const [arrows, setArrows] = useState<CaPhotoArrow[]>(markup?.arrows ?? []);
  const [history, setHistory] = useState<CaPhotoArrow[][]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [drawing, setDrawing] = useState(!markup?.arrows.length);
  /** The photo's own pixel size, once it has loaded. */
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const zoomed = useRef<HTMLDivElement>(null);
  /** Read the zoom from `instance`: this ref has no `state`, whatever its type says. */
  const transform = useRef<ReactZoomPanPinchRef>(null);
  const pin = useRef<HTMLDivElement>(null);
  const startZoom = useRef(plan?.zoom ?? 1);
  const drag = useRef<Drag | null>(null);
  const full = arrows.length >= CA_MAX_PHOTO_ARROWS;
  const weight = plan ? planArrowWeight(plan.zoom) : 1;
  const noun = plan ? "plan" : "photo";
  const region =
    plan && size && plan.zoom > 1 ? insetRegion({ ...plan, sheetWidth: size.width, sheetHeight: size.height }) : null;

  // A plan zoomed in the report opens at the same place.
  useEffect(() => {
    if (size && pin.current && startZoom.current > 1) transform.current?.zoomToElement(pin.current, startZoom.current, 0);
  }, [size]);

  function pointAt(event: React.PointerEvent): Point {
    const box = stage.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  }

  function start(event: React.PointerEvent, what: { kind: "draw" } | { kind: "edit"; index: number; part: ArrowPart }) {
    event.stopPropagation();
    if (drag.current || event.button !== 0 || !event.isPrimary) return;
    stage.current!.setPointerCapture(event.pointerId);
    drag.current = { ...what, pointerId: event.pointerId, from: pointAt(event), before: arrows };
    if (what.kind === "edit") setSelected(what.index);
  }

  function dragged(d: Drag, to: Point): CaPhotoArrow[] {
    if (d.kind === "draw") return [...d.before, drawArrow(d.from, to, size!, transform.current?.instance.transformState.scale)];
    return d.before.map((a, i) => (i === d.index ? dragArrow(a, d.part, to.x - d.from.x, to.y - d.from.y) : a));
  }

  function onPointerMove(event: React.PointerEvent) {
    const d = drag.current;
    if (d && d.pointerId === event.pointerId) setArrows(dragged(d, pointAt(event)));
  }

  function onPointerUp(event: React.PointerEvent) {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    drag.current = null;
    const to = pointAt(event);
    if (d.kind === "edit" && to.x === d.from.x && to.y === d.from.y) return; // Just selected.
    setArrows(dragged(d, to));
    setHistory((h) => [...h, d.before]);
    if (d.kind === "draw") {
      setSelected(d.before.length);
      setDrawing(false);
    }
  }

  function cancelDrag() {
    if (drag.current) setArrows(drag.current.before);
    drag.current = null;
  }

  function change(next: CaPhotoArrow[]) {
    setHistory((h) => [...h, arrows]);
    setArrows(next);
  }

  function removeSelected() {
    if (selected === null) return;
    change(arrows.filter((_, i) => i !== selected));
    setSelected(null);
  }

  function undo() {
    if (!history.length) return;
    setArrows(history[history.length - 1]);
    setHistory(history.slice(0, -1));
    setSelected(null);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (drag.current) return;
    if (event.key === "Escape") {
      setSelected(null);
      setDrawing(false);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undo();
    } else if (selected !== null && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      removeSelected();
    } else if (selected !== null && NUDGE[event.key]) {
      event.preventDefault();
      const [dx, dy] = NUDGE[event.key];
      change(arrows.map((a, i) => (i === selected ? dragArrow(a, "body", dx, dy) : a)));
    }
  }

  async function save() {
    if (!size) return;
    setSaving(true);
    try {
      await onSave(cleanMarkup({ ...size, arrows }));
      onDone();
    } catch (error) {
      notifyError("Could not save the arrows", error);
      setSaving(false);
    }
  }

  const active = selected === null ? undefined : arrows[selected];

  return (
    <TransformWrapper
      ref={transform}
      minScale={1}
      maxScale={plan ? MAX_ZOOM : 8}
      doubleClick={{ disabled: true }}
      panning={{ disabled: drawing, velocityDisabled: true, excluded: [GRAB_CLASS] }}
      wheel={{ step: 0.15 }}
      // Handles and grab areas keep their size on screen at any zoom.
      onTransformed={(_ref, state) => zoomed.current?.style.setProperty("--ca-markup-scale", String(1 / state.scale))}
    >
      {({ zoomIn, zoomOut, resetTransform }) => (
        <Stack gap="3" flex="1" minH="0" onKeyDown={onKeyDown} data-testid="ca-markup-editor">
          <HStack gap="2" wrap="wrap" role="toolbar" aria-label={plan ? "Plan markup" : "Photo markup"}>
            <Button
              size="lg"
              variant={drawing ? "solid" : "outline"}
              colorPalette={drawing ? "brand" : "gray"}
              aria-pressed={drawing}
              disabled={!size || full}
              onClick={() => {
                setDrawing(!drawing);
                setSelected(null);
              }}
            >
              <LuMoveUpRight /> Arrow
            </Button>
            <Button size="lg" variant="outline" disabled={!history.length} onClick={undo}>
              <LuUndo2 /> Undo
            </Button>
            <Button size="lg" variant="outline" colorPalette="red" disabled={!active} onClick={removeSelected}>
              <LuTrash2 /> Delete arrow
            </Button>
            <HStack gap="2" ml={{ md: "auto" }}>
              <IconButton aria-label="Zoom out" size="lg" variant="outline" disabled={!size} onClick={() => zoomOut()}>
                <LuMinus />
              </IconButton>
              <IconButton aria-label="Zoom in" size="lg" variant="outline" disabled={!size} onClick={() => zoomIn()}>
                <LuPlus />
              </IconButton>
              <IconButton aria-label={`Fit ${noun}`} size="lg" variant="outline" disabled={!size} onClick={() => resetTransform()}>
                <LuScan />
              </IconButton>
            </HStack>
          </HStack>

          <Box
            flex="1"
            minH="0"
            bg="gray.900"
            borderRadius="md"
            overflow="hidden"
            // Sizes the photo below in cqw / cqh: shares of this box.
            css={{ containerType: "size" }}
            // Dragging draws or pans; it must not scroll the page on a touch screen.
            touchAction="none"
            // A second finger means a pinch, not an arrow.
            onPointerDownCapture={(event: React.PointerEvent) => !event.isPrimary && cancelDrag()}
            data-testid="ca-markup-viewport"
          >
            <TransformComponent
              wrapperStyle={{ width: "100cqw", height: "100cqh" }}
              contentStyle={{ width: "100cqw", height: "100cqh", alignItems: "center", justifyContent: "center" }}
            >
              <Box
                ref={zoomed}
                w="full"
                h="full"
                display="flex"
                alignItems="center"
                justifyContent="center"
              >
                <Box
                  ref={stage}
                  position="relative"
                  flexShrink="0"
                  userSelect="none"
                  cursor="default"
                  // The largest size that shows the whole photo, enlarging a small one.
                  style={
                    size
                      ? {
                          width: `min(100cqw - ${FIT_MARGIN}, (100cqh - ${FIT_MARGIN}) * ${size.width / size.height})`,
                          aspectRatio: `${size.width} / ${size.height}`,
                        }
                      : { visibility: "hidden" }
                  }
                  onPointerDown={(event: React.PointerEvent) => {
                    if (drawing && size && !full) start(event, { kind: "draw" });
                    else setSelected(null);
                  }}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={cancelDrag}
                  data-testid="ca-markup-stage"
                >
                  <Image
                    src={src}
                    alt={alt}
                    display="block"
                    w="full"
                    h="full"
                    draggable={false}
                    onLoad={(e) => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
                  />
                  {region && (
                    <Box
                      position="absolute"
                      pointerEvents="none"
                      outline="calc(2px * var(--ca-markup-scale, 1)) dashed"
                      outlineColor="gray.500"
                      style={{
                        left: `${region.left * 100}%`,
                        top: `${region.top * 100}%`,
                        width: `${region.width * 100}%`,
                        height: `${region.height * 100}%`,
                      }}
                      data-testid="ca-markup-region"
                    />
                  )}
                  {plan && (
                    <Box
                      ref={pin}
                      position="absolute"
                      boxSize="18px"
                      borderRadius="full"
                      bg="brand.solid"
                      borderWidth="2px"
                      borderColor="white"
                      boxShadow="0 0 0 1px #c8102e, 0 1px 3px rgba(0, 0, 0, 0.4)"
                      pointerEvents="none"
                      transform="translate(-50%, -50%) scale(var(--ca-markup-scale, 1))"
                      style={{ left: `${plan.x * 100}%`, top: `${plan.y * 100}%` }}
                      aria-hidden
                      data-testid="ca-markup-pin"
                    />
                  )}
                  {size && (
                    <svg
                      viewBox={`0 0 ${size.width} ${size.height}`}
                      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible" }}
                    >
                      {arrows.map((arrow, i) => {
                        const { tail, tip } = arrowShape(arrow, size, weight);
                        return (
                          <g
                            key={i}
                            className={GRAB_CLASS}
                            role="button"
                            tabIndex={0}
                            aria-label={`Arrow ${i + 1}`}
                            aria-pressed={selected === i}
                            style={{ cursor: "default", outline: "none", pointerEvents: drawing ? "none" : undefined }}
                            onFocus={() => !drag.current && setSelected(i)}
                            onPointerDown={(event) => start(event, { kind: "edit", index: i, part: "body" })}
                          >
                            <ArrowGlyph arrow={arrow} size={size} weight={weight} />
                            {/* A wide, invisible line, so a thin arrow is easy to grab with a finger. */}
                            <line
                              x1={tail.x}
                              y1={tail.y}
                              x2={tip.x}
                              y2={tip.y}
                              stroke="transparent"
                              style={{ strokeWidth: "calc(32px * var(--ca-markup-scale, 1))" }}
                              vectorEffect="non-scaling-stroke"
                              pointerEvents={drawing ? "none" : "stroke"}
                            />
                          </g>
                        );
                      })}
                    </svg>
                  )}
                  {active && !drawing && (
                    <>
                      <EndHandle
                        x={active.x1}
                        y={active.y1}
                        testId="ca-markup-tail"
                        onGrab={(event) => start(event, { kind: "edit", index: selected!, part: "tail" })}
                      />
                      <EndHandle
                        x={active.x2}
                        y={active.y2}
                        testId="ca-markup-head"
                        onGrab={(event) => start(event, { kind: "edit", index: selected!, part: "head" })}
                      />
                    </>
                  )}
                </Box>
              </Box>
            </TransformComponent>
          </Box>

          <HStack justify="space-between" gap="3" wrap="wrap">
            {/* Room for the longest hint on phones, so the photo does not shift when the hint changes. */}
            <Text fontSize="sm" color="fg.muted" minH={{ base: region ? "60px" : "40px", md: "0" }} aria-live="polite">
              {drawing
                ? `Drag on the ${noun} to draw an arrow, ending at what it should point to.`
                : active
                  ? "Drag the arrow to move it, or a round handle to change its length or direction."
                  : full
                    ? `A ${noun} can have up to ${CA_MAX_PHOTO_ARROWS} arrows.`
                    : "Select an arrow to adjust it, or tap Arrow to add one."}
              {region && " The report shows the part in the dashed frame."}
            </Text>
            <HStack gap="3" ml="auto">
              <Button variant="outline" size="lg" disabled={saving} onClick={onDone}>
                Cancel
              </Button>
              <Button colorPalette="brand" size="lg" loading={saving} disabled={!size || !history.length} onClick={() => void save()}>
                Save
              </Button>
            </HStack>
          </HStack>
        </Stack>
      )}
    </TransformWrapper>
  );
}

/** The inside of the full-window dialog the editor fills (a `Dialog.Content` as tall as the window). */
export function CaMarkupDialogBody({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <Dialog.Header px="4" pt="3" pb="2">
        <Dialog.Title>{title}</Dialog.Title>
      </Dialog.Header>
      <Dialog.Body display="flex" flexDirection="column" minH="0" px="4" pt="0" pb="max(16px, env(safe-area-inset-bottom))">
        {children}
      </Dialog.Body>
    </>
  );
}

/** A round handle on one end of the selected arrow: a finger-sized target around a small visible dot. */
function EndHandle({
  x,
  y,
  testId,
  onGrab,
}: {
  /** Fractions of the photo. */
  x: number;
  y: number;
  testId: string;
  onGrab: (event: React.PointerEvent) => void;
}) {
  return (
    <Box
      position="absolute"
      left={`${x * 100}%`}
      top={`${y * 100}%`}
      transform="translate(-50%, -50%) scale(var(--ca-markup-scale, 1))"
      boxSize="36px"
      display="flex"
      alignItems="center"
      justifyContent="center"
      className={GRAB_CLASS}
      cursor="default"
      onPointerDown={onGrab}
      data-testid={testId}
    >
      <Box boxSize="14px" borderRadius="full" bg="white" borderWidth="3px" borderColor={ARROW_COLOR} boxShadow="md" />
    </Box>
  );
}
