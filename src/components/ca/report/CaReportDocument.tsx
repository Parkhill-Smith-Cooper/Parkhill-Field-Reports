"use client";

import "./caReport.css";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LuArrowDown, LuArrowLeft, LuArrowRight, LuArrowUp, LuPlus, LuTrash2, LuX } from "react-icons/lu";

import { CaPhotoMarkupOverlay } from "@/components/ca/CaPhotoMarkup";
import { CaPhotoPicker } from "@/components/ca/CaPhotoPicker";
import { notifyError } from "@/components/ui/toaster";
import type { CaPhotoView } from "@/hooks/ca/useCaPhotos";
import { newCaItemId } from "@/lib/ca/ids";
import { captureFiles } from "@/lib/ca/offline/photoStore";
import { bodyHeightPx, measureBlocks, pageBlock, paginate, PAGE_SAFETY_PX, type PageBlock } from "@/lib/ca/pagination";
import { itemNumber } from "@/lib/ca/reportContent";
import { formatLongDate, formatTime, move, photoRows, withPhotoEdit } from "@/lib/ca/reportLayout";
import { itemLocation, MIN_ZOOM } from "@/lib/ca/reportLocations";
import { CA_STATUS_LABELS, hasDeficientItems, isDeficient, statusLabel } from "@/lib/ca/status";
import {
  CA_ITEM_STATUSES,
  type CaItemPhoto,
  type CaItemStatus,
  type CaPhotoMarkup,
  type CaReportContent,
  type CaReportItem,
  type CaReportLocation,
} from "@/types/ca";

import { Editable, PhotoSourceMenu } from "./editing";
import { FloorPlanInset } from "./locations";
import { photoDropProps } from "./photoDrag";
import { WeatherLine } from "./weather";

const WEATHER = [
  ["clear", "Clear"],
  ["overcast", "Overcast"],
  ["rain", "Rain"],
  ["snow", "Snow"],
  ["foggy", "Foggy"],
  ["cold", "Cold"],
] as const;
const SITE = [
  ["clear", "Clear"],
  ["dusty", "Dusty"],
  ["muddy", "Muddy"],
] as const;

/** CSS string literal content, safe inside `content: "…"`. */
const cssString = (value: string) => value.replace(/["\\\n\r]/g, " ");

export type ReportEditing = {
  onChange: (next: CaReportContent) => void;
  /**
   * The newest content, including edits made since this render. Async fills
   * (the weather lookup) build on it so they never undo a keystroke.
   */
  latest?: () => CaReportContent;
  projectNumber: string;
  /** Photos taken from the report's photo boxes are filed under this report. */
  reportId?: string;
  /** The project's photos, for "Choose from project photos". */
  photos: CaPhotoView[];
  pinNames: Map<string, string>;
  /** Opens a photo of the report, large, where arrows can be drawn on it. */
  onOpenPhoto: (photoId: string) => void;
  /** Opens the floor plan of a location (by pin), large, where arrows can be drawn on it. */
  onOpenPlan: (pinId: string) => void;
};

type PickerTarget = { kind: "cover" } | { kind: "item"; itemId: string; replaceIndex?: number };

/**
 * The Field Observation Report, rendered from the template's structure and
 * styles (caReport.css).
 *
 * - Without `editing`: the finished document (print preview, issued
 *   revisions).
 * - With `editing`: the SAME document, edited in place. Every text field is
 *   typed into where it appears, chips and distribution boxes toggle on tap,
 *   the status badge is a menu, and every photo box offers Take photo /
 *   Choose from device / Choose from project photos. On phones the page
 *   reflows to the screen width; the printed output is unchanged.
 *
 * Pages: the report is shown as the Letter pages it prints on, each with the
 * header band and the footer ("Page X of Y"). The page breaks are worked out
 * from a copy laid out exactly as it prints (in a hidden frame, see
 * `MeasureFrame`) and forced when printing, so screen and paper match. Only
 * the phone editor, which reflows to the screen, is one continuous page.
 *
 * Printing uses Chromium's page margin boxes for the footer and "Page X of Y",
 * as the template does; Safari and Firefox print without them.
 */
export function CaReportDocument(props: DocumentProps) {
  return (
    <SheetScaler editing={Boolean(props.editing)}>
      {(compact) => <PagedReport {...props} paged={!compact} />}
    </SheetScaler>
  );
}

type DocumentProps = {
  content: CaReportContent;
  /** URL for a photo id, or null if it is not available. */
  photoUrl: (photoId: string) => string | null;
  /** The arrows drawn on a photo, shown and printed over it. */
  photoMarkup?: (photoId: string) => CaPhotoMarkup | undefined;
  reportNumber: string | null;
  /** The issued revision shown, or null for an unissued draft. */
  revision: number | null;
  /** ISO time the shown revision was issued; null for a draft. */
  dateIssued: string | null;
  /** Where the observations were made (each item shows its own), and how to show their floor plans. */
  locations?: { list: CaReportLocation[]; drawingUrl: (drawingId: string) => string | null };
  editing?: ReportEditing;
};

/** Where pages break, from the printed layout. */
type Paging = {
  /** Page number (2, 3, …) of the page each of these blocks starts. */
  starts: Map<string, number>;
  total: number;
  /** Room for the body on a page, in CSS px. */
  bodyPx: number;
};

/** Inserts a page break before a block, if a page starts there. */
type Breaker = (blockKey: string) => React.ReactNode;

const noPhoto = () => null;

function PagedReport({ paged, ...props }: DocumentProps & { paged: boolean }) {
  const [layout, setLayout] = useState<{ starts: string[]; headerPx: number } | null>(null);
  const onMeasured = useCallback((blocks: PageBlock[], headerPx: number) => {
    const starts = paginate(blocks, bodyHeightPx(headerPx) - PAGE_SAFETY_PX);
    setLayout((current) =>
      current && current.headerPx === headerPx && current.starts.join("|") === starts.join("|") ? current : { starts, headerPx },
    );
  }, []);

  const paging: Paging | null =
    paged && layout
      ? {
          starts: new Map(layout.starts.map((key, i) => [key, i + 2])),
          total: layout.starts.length + 1,
          bodyPx: bodyHeightPx(layout.headerPx),
        }
      : null;

  return (
    <>
      <ReportSheet {...props} paging={paging} />
      {paged && (
        <MeasureFrame onMeasured={onMeasured}>
          {/* As printed: no editing affordances; photos and plans are fixed-size boxes, so no images are needed. */}
          <ReportSheet
            {...props}
            editing={undefined}
            photoUrl={noPhoto}
            locations={props.locations && { list: props.locations.list, drawingUrl: noPhoto }}
            paging={null}
          />
        </MeasureFrame>
      )}
    </>
  );
}

/**
 * Lays its children out in a hidden same-origin frame carrying the app's
 * stylesheets, at the printed page's width, and reports their blocks after
 * every render. A frame keeps the copy out of the page itself (no duplicate
 * text or test ids, nothing for assistive technology).
 */
function MeasureFrame({
  children,
  onMeasured,
}: {
  children: React.ReactNode;
  onMeasured: (blocks: PageBlock[], headerPx: number) => void;
}) {
  const [doc, setDoc] = useState<Document | null>(null);
  const [, setStylesLoaded] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  function onLoad(event: React.SyntheticEvent<HTMLIFrameElement>) {
    const frameDoc = event.currentTarget.contentDocument;
    if (!frameDoc) return;
    for (const node of Array.from(document.head.querySelectorAll<HTMLElement>('style, link[rel="stylesheet"]'))) {
      const clone = node.cloneNode(true) as HTMLElement;
      if (clone instanceof HTMLLinkElement && node instanceof HTMLLinkElement) {
        clone.href = node.href; // absolute: the frame has no base of its own
        clone.addEventListener("load", () => setStylesLoaded((n) => n + 1));
      }
      frameDoc.head.appendChild(clone);
    }
    setDoc(frameDoc);
  }

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      const origin = el.querySelector("[data-pb-origin]");
      const header = el.querySelector("thead");
      if (origin && header) onMeasured(measureBlocks(el, origin), header.getBoundingClientRect().height);
    });
    return () => cancelAnimationFrame(frame);
  });

  return (
    <>
      <iframe
        className="ca-report-measure"
        aria-hidden
        tabIndex={-1}
        title="Report layout"
        srcDoc="<!DOCTYPE html><html><head></head><body style='margin:0'></body></html>"
        onLoad={onLoad}
      />
      {doc &&
        createPortal(
          <div ref={root} className="ca-report-measure-page">
            {children}
          </div>,
          doc.body,
        )}
    </>
  );
}

/** One page's footer, as printed in the page's bottom margin. */
function PageFooter({ page, total, left }: { page: number; total: number; left: string }) {
  return (
    <div className="pfoot">
      <div className="pfoot-line" data-testid="ca-report-page-footer">
        <span>{left}</span>
        <span>
          Page {page} of {total}
        </span>
        <b>Building Community</b>
      </div>
    </div>
  );
}

/**
 * Between two pages on screen: the rest of the page (filled by `fitPages`),
 * its footer, a gap, and the next page's top margin and header band. When
 * printing it is only a forced page break.
 */
function PageGap({ page, total, footer, band }: { page: number; total: number; footer: string; band: React.ReactNode }) {
  return (
    <div className="pgap" data-page={page}>
      <div className="pg-fill" />
      <PageFooter page={page - 1} total={total} left={footer} />
      <div className="pgap-gutter" />
      <div className="pgap-top" />
      <div className="hdr">{band}</div>
    </div>
  );
}

/**
 * Makes every page on screen exactly one Letter page tall: each page's
 * filler takes up the room its content leaves. Only grows a page when the
 * editor's controls make it taller than the printed page.
 */
function fitPages(root: HTMLElement, bodyPx: number) {
  const origin = root.querySelector("[data-pb-origin]");
  if (!origin) return;
  const scale = root.getBoundingClientRect().width / root.offsetWidth || 1;
  const ends = Array.from(root.querySelectorAll<HTMLElement>(".pgap, .pend"));
  let start = origin.getBoundingClientRect().top;
  const fills = ends.map((end) => {
    const fill = end.querySelector<HTMLElement>(".pg-fill")!;
    const used = (fill.getBoundingClientRect().top - start) / scale;
    start = end.getBoundingClientRect().bottom;
    return { fill, height: Math.max(0, bodyPx - used) };
  });
  for (const { fill, height } of fills) fill.style.height = `${height}px`;
}

function ReportSheet({
  content,
  photoUrl,
  photoMarkup,
  reportNumber,
  revision,
  dateIssued,
  locations,
  editing,
  paging,
}: DocumentProps & { paging: Paging | null }) {
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!paging || !root) return;
    const frame = requestAnimationFrame(() => fitPages(root, paging.bodyPx));
    return () => cancelAnimationFrame(frame);
  });
  const issued = revision !== null && dateIssued !== null;
  const issuedLabel = issued ? formatLongDate(dateIssued) : editing ? "Set when issued" : "Not issued (draft)";
  const coverUrl = content.coverPhotoId ? photoUrl(content.coverPhotoId) : null;
  const coverMarkup = content.coverPhotoId ? photoMarkup?.(content.coverPhotoId) : undefined;
  const drawingSetLabel = content.drawingSet?.revisionLabel ?? content.drawingSet?.title ?? "";
  const ed = editing;

  const set = <K extends keyof CaReportContent>(key: K, value: CaReportContent[K]) =>
    ed?.onChange({ ...content, [key]: value });
  /** Like `set`, but on top of the newest content: for results that arrive later. */
  const patchLatest = (patch: (current: CaReportContent) => Partial<CaReportContent>) => {
    if (!ed) return;
    const current = ed.latest?.() ?? content;
    ed.onChange({ ...current, ...patch(current) });
  };
  const conditions = content.conditions ?? "";
  // Reports written before the weather lookup used the template's chips.
  const legacyChips = WEATHER.some(([key]) => content.weather[key]);
  const setItem = (id: string, patch: Partial<CaReportItem>) =>
    set(
      "items",
      content.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
    );
  const captionOf = (id: string) => ed?.photos.find((p) => p.id === id)?.caption ?? "";
  const locate = (item: CaReportItem) => (locations ? itemLocation(item, locations.list) : undefined);

  /** Camera / device photos: saved to the project (offline-safe), then placed. */
  async function addFiles(target: PickerTarget, files: File[]) {
    if (!ed) return;
    try {
      const { saved, failed } = await captureFiles(ed.projectNumber, target.kind === "cover" ? files.slice(0, 1) : files, {
        reportId: ed.reportId,
      });
      for (const f of failed) notifyError(`Could not save ${f.name}`, new Error(f.error));
      if (saved.length) place(target, saved);
    } catch (error) {
      notifyError("Could not add the photo", error);
    }
  }

  function place(target: PickerTarget, ids: string[]) {
    if (target.kind === "cover") return set("coverPhotoId", ids[0]);
    const item = content.items.find((i) => i.id === target.itemId);
    if (!item) return;
    const at = target.replaceIndex;
    // Dropped on a filled box: the photos take that box's place.
    const kept = at === undefined ? item.photos : item.photos.filter((_, i) => i !== at);
    const existing = new Set(kept.map((p) => p.photoId));
    const added = [...new Set(ids)].filter((id) => !existing.has(id)).map((id) => ({ photoId: id, caption: captionOf(id) }));
    if (!added.length) return;
    setItem(item.id, withPhotoEdit(item, at === undefined ? [...kept, ...added] : [...kept.slice(0, at), ...added, ...kept.slice(at)]));
  }

  const pickerItem = picker?.kind === "item" ? content.items.find((i) => i.id === picker.itemId) : undefined;

  const field = (label: string, key: "to" | "projectName" | "from" | "projectNo" | "percentComplete", placeholder?: string) => (
    <div className="fld">
      <div className="lb">{label}</div>
      {ed ? (
        <Editable as="div" className="v" value={content[key]} onChange={(v) => set(key, v)} label={label} placeholder={placeholder} />
      ) : (
        <div className="v">{content[key]}</div>
      )}
    </div>
  );

  const footerText = `Parkhill Field Observation Report · Date Issued: ${issued ? issuedLabel : "Not issued (draft)"}`;
  const band = (repeat: boolean) => (
    <div className="band">
      {/* eslint-disable-next-line @next/next/no-img-element -- print fidelity; plain img prints reliably */}
      <img src="/ca-report-logo.png" className="logo" alt={repeat ? "" : "Parkhill"} />
      <span className="ttl">Field Observation Report</span>
      <span className="rev" {...(repeat ? {} : { "data-testid": "ca-report-rev" })}>
        {reportNumber ? `No. ${reportNumber}` : "No. —"}
        {issued ? ` · Rev ${revision}` : " · Draft"}
      </span>
    </div>
  );
  const brk: Breaker = (key) => {
    const page = paging?.starts.get(key);
    return page ? <PageGap page={page} total={paging!.total} footer={footerText} band={band(true)} /> : null;
  };

  return (
    <>
      <div
        ref={rootRef}
        className={`ca-report${ed ? " editing" : ""}${paging ? " paged" : ""}`}
        data-print="ca-report"
        data-testid={ed ? "ca-report-editor" : "ca-report-document"}
        data-pages={paging?.total}
      >
        {/* Date Issued in the printed footer, as the template's script does. */}
        <style>{`@page ca-report{@bottom-left{content:"Parkhill Field Observation Report  \\00B7  Date Issued: ${cssString(issued ? issuedLabel : "Not issued (draft)")}"}}`}</style>

        <table className="layout">
          <thead>
            <tr>
              <td>
                <div className="hdr">{band(false)}</div>
              </td>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td data-pb-origin="">
                {!issued && (
                  <div className="draftmark" {...pageBlock("draft", { keepWithNext: true })}>
                    DRAFT — NOT ISSUED
                  </div>
                )}

                <div className="info" {...pageBlock("info")}>
                  <div className="grid">
                    {field("To", "to", "Owner / client")}
                    {field("Project", "projectName")}
                    {field("From", "from")}
                    {field("Project No.", "projectNo")}
                    <div className="fld">
                      <div className="lb">Date Visited</div>
                      {ed ? (
                        <PickerField
                          type="date"
                          label="Date Visited"
                          value={content.dateVisited}
                          display={formatLongDate(content.dateVisited)}
                          onChange={(v) => set("dateVisited", v)}
                        />
                      ) : (
                        <div className="v">{formatLongDate(content.dateVisited)}</div>
                      )}
                    </div>
                    <div className="fld">
                      <div className="lb">Time</div>
                      {ed ? (
                        <PickerField
                          type="time"
                          label="Time"
                          value={content.timeVisited}
                          display={formatTime(content.timeVisited)}
                          onChange={(v) => set("timeVisited", v)}
                        />
                      ) : (
                        <div className="v">{formatTime(content.timeVisited)}</div>
                      )}
                    </div>
                    {field("% Complete", "percentComplete", "e.g. 45%")}
                    <div className="fld">
                      <div className="lb">Date Issued</div>
                      <div className={`v${ed && !issued ? " muted" : ""}`} data-testid="ca-report-date-issued">
                        {issuedLabel}
                      </div>
                    </div>
                    {drawingSetLabel && (
                      // The drawing-set version this report was made with, as the CA application labels it.
                      <div className="fld span">
                        <div className="lb">Drawing Set</div>
                        <div className="v" data-testid="ca-report-drawing-set-label">
                          {drawingSetLabel}
                        </div>
                      </div>
                    )}
                  </div>

                  {ed ? (
                    <PhotoSourceMenu
                      label={coverUrl ? "Change the project photo" : "Add the project photo"}
                      multiple={false}
                      onFiles={(files) => void addFiles({ kind: "cover" }, files)}
                      onPickExisting={() => setPicker({ kind: "cover" })}
                      onView={coverUrl ? () => ed.onOpenPhoto(content.coverPhotoId!) : undefined}
                      onRemove={content.coverPhotoId ? () => set("coverPhotoId", undefined) : undefined}
                    >
                      <button
                        type="button"
                        className={`pphoto tap${coverUrl ? " has" : ""}`}
                        data-testid="ca-cover-box"
                        {...photoDropProps((ids) => set("coverPhotoId", ids[0]))}
                      >
                        {coverUrl ? (
                          <>
                            {/* eslint-disable-next-line @next/next/no-img-element -- print fidelity */}
                            <img src={coverUrl} alt="Project photo" />
                            <CaPhotoMarkupOverlay markup={coverMarkup} fit="cover" />
                          </>
                        ) : (
                          <>
                            <LuPlus className="screen-only" aria-hidden />
                            PROJECT PHOTO
                          </>
                        )}
                      </button>
                    </PhotoSourceMenu>
                  ) : coverUrl ? (
                    <div className="pphoto has">
                      {/* eslint-disable-next-line @next/next/no-img-element -- print fidelity */}
                      <img src={coverUrl} alt="Project photo" />
                      <CaPhotoMarkupOverlay markup={coverMarkup} fit="cover" />
                    </div>
                  ) : (
                    <div className="pphoto">PROJECT PHOTO</div>
                  )}
                </div>

                <div className="body">
                  {brk("cond")}
                  <div className="cond" {...pageBlock("cond")}>
                    <div className="grp">
                      <span className="sl">Weather</span>
                      {legacyChips &&
                        WEATHER.map(([key, label]) =>
                          ed ? (
                            <button
                              key={key}
                              type="button"
                              className={`chip tap${content.weather[key] ? " on" : " off"}`}
                              aria-pressed={content.weather[key]}
                              aria-label={`Weather: ${label}`}
                              onClick={() => set("weather", { ...content.weather, [key]: !content.weather[key] })}
                            >
                              {label}
                            </button>
                          ) : content.weather[key] ? (
                            <span key={key} className="chip on">
                              {label}
                            </span>
                          ) : null,
                        )}
                      <WeatherLine
                        temperature={content.temperature}
                        conditions={conditions}
                        editing={
                          ed && {
                            dateVisited: content.dateVisited,
                            timeVisited: content.timeVisited,
                            autoFill: !content.temperature && !conditions && !legacyChips,
                            onTemperature: (v) => set("temperature", v),
                            onConditions: (v) => set("conditions", v),
                            onReading: (reading, auto) =>
                              patchLatest((current) => {
                                const keep = (v: string | undefined) => auto && !!v?.trim();
                                return {
                                  temperature: keep(current.temperature) ? current.temperature : reading.temperature,
                                  conditions: keep(current.conditions) ? current.conditions : reading.conditions,
                                };
                              }),
                          }
                        }
                      />
                    </div>
                    <div className="grp">
                      <span className="sl">Site Conditions</span>
                      {SITE.map(([key, label]) =>
                        ed ? (
                          <button
                            key={key}
                            type="button"
                            className={`chip tap${content.site[key] ? " on" : " off"}`}
                            aria-pressed={content.site[key]}
                            aria-label={`Site: ${label}`}
                            onClick={() => set("site", { ...content.site, [key]: !content.site[key] })}
                          >
                            {label}
                          </button>
                        ) : content.site[key] ? (
                          <span key={key} className="chip on">
                            {label}
                          </span>
                        ) : null,
                      )}
                      {ed ? (
                        <span className={`chip${content.site.other ? " on" : " off"}`}>
                          Other:{" "}
                          <Editable
                            value={content.site.other}
                            onChange={(v) => set("site", { ...content.site, other: v })}
                            label="Other site condition"
                            placeholder="—"
                          />
                        </span>
                      ) : (
                        content.site.other && <span className="chip on">Other: {content.site.other}</span>
                      )}
                    </div>
                  </div>

                  {hasDeficientItems(content.items) && (
                    <>
                      {brk("notice")}
                      <div className="notice" data-testid="ca-report-notice" {...pageBlock("notice")}>
                        <h4>NOTICE OF DEFICIENT ITEMS</h4>
                        <p>
                          Observed work includes items that appear to be deficient, incomplete, or not in conformance
                          with the contract documents. The Contractor is requested to review these items and take
                          appropriate corrective action.
                        </p>
                      </div>
                    </>
                  )}

                  {brk("h-site")}
                  <h3 {...pageBlock("h-site", { keepWithNext: true })}>Site Activity</h3>
                  {brk("subh")}
                  <div className="subh" {...pageBlock("subh", { keepWithNext: true })}>
                    Persons Contacted / Present
                  </div>
                  {brk("people")}
                  <table className="people" {...pageBlock("people")}>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Company</th>
                        <th>Email</th>
                        {ed && <th className="screen-only row-x" aria-label="Remove" />}
                      </tr>
                    </thead>
                    <tbody>
                      {content.persons.length > 0 ? (
                        content.persons.map((p, i) => (
                          <tr key={i}>
                            {(["name", "company", "email"] as const).map((k) => (
                              <td key={k}>
                                {ed ? (
                                  <Editable
                                    as="div"
                                    value={p[k]}
                                    label={`Person ${i + 1} ${k}`}
                                    placeholder={k === "name" ? "Name" : k === "company" ? "Company" : "Email"}
                                    onChange={(v) =>
                                      set(
                                        "persons",
                                        content.persons.map((x, j) => (j === i ? { ...x, [k]: v } : x)),
                                      )
                                    }
                                  />
                                ) : (
                                  p[k]
                                )}
                              </td>
                            ))}
                            {ed && (
                              <td className="screen-only row-x">
                                <button
                                  type="button"
                                  className="icon-btn"
                                  aria-label={`Remove person ${i + 1}`}
                                  onClick={() => set("persons", content.persons.filter((_, j) => j !== i))}
                                >
                                  <LuX />
                                </button>
                              </td>
                            )}
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={ed ? 4 : 3} className="none">
                            None recorded
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  {ed && (
                    <button
                      type="button"
                      className="add-link screen-only"
                      onClick={() => set("persons", [...content.persons, { name: "", company: "", email: "" }])}
                    >
                      <LuPlus aria-hidden /> Add person
                    </button>
                  )}
                  {brk("materials")}
                  <p {...pageBlock("materials")}>
                    <b>Materials Stored On-Site:</b>{" "}
                    {ed ? (
                      <Editable multiline value={content.materialsStored} onChange={(v) => set("materialsStored", v)} label="Materials stored on-site" />
                    ) : (
                      content.materialsStored
                    )}
                  </p>
                  {brk("client-ai")}
                  <p {...pageBlock("client-ai")}>
                    <b>Requested Action Items by Client:</b>{" "}
                    {ed ? (
                      <Editable
                        multiline
                        value={content.clientActionItems}
                        onChange={(v) => set("clientActionItems", v)}
                        label="Requested action items by client"
                      />
                    ) : (
                      content.clientActionItems
                    )}
                  </p>

                  {brk("h-wip")}
                  <h3 {...pageBlock("h-wip", { keepWithNext: true })}>Work in Progress</h3>
                  {brk("summary")}
                  <p {...pageBlock("summary")}>
                    <b>Summary of Work Progress:</b>{" "}
                    {ed ? (
                      <Editable multiline value={content.workSummary} onChange={(v) => set("workSummary", v)} label="Summary of work progress" />
                    ) : (
                      content.workSummary
                    )}
                  </p>
                  {brk("disc")}
                  <p className="disc" {...pageBlock("disc")}>
                    Photos are intended to generally show the progress of the project. They are not intended to
                    indicate the quality or deficiency of the work unless specifically noted.
                  </p>

                  {content.items.map((item, index) => (
                    <Fragment key={item.id}>
                    {brk(`item:${item.id}`)}
                    <Item
                      item={item}
                      index={index}
                      total={content.items.length}
                      photoUrl={photoUrl}
                      photoMarkup={photoMarkup}
                      brk={brk}
                      location={locate(item)}
                      zoom={content.locationZoom ?? {}}
                      planMarkup={content.locationMarkup}
                      onEditPlan={ed?.onOpenPlan}
                      drawingUrl={locations?.drawingUrl ?? noPhoto}
                      onZoom={ed && ((pinId, zoom) => set("locationZoom", { ...content.locationZoom, [pinId]: zoom }))}
                      editing={
                        ed && {
                          change: (patch) => setItem(item.id, patch),
                          move: (delta) => set("items", move(content.items, index, delta)),
                          remove: () => set("items", content.items.filter((i) => i.id !== item.id)),
                          addFiles: (files) => void addFiles({ kind: "item", itemId: item.id }, files),
                          dropPhotos: (ids, replaceIndex) => place({ kind: "item", itemId: item.id, replaceIndex }, ids),
                          pickExisting: () => setPicker({ kind: "item", itemId: item.id }),
                          openPhoto: ed.onOpenPhoto,
                        }
                      }
                    />
                    </Fragment>
                  ))}
                  {ed && (
                    <button
                      type="button"
                      className="add-item screen-only"
                      onClick={() =>
                        set("items", [...content.items, { id: newCaItemId(), status: "in-progress", description: "", photos: [] }])
                      }
                    >
                      <LuPlus aria-hidden /> Add observation item
                    </button>
                  )}

                  {brk("h-comments")}
                  <h3 {...pageBlock("h-comments", { keepWithNext: true })}>Comments</h3>
                  {brk("comments")}
                  {ed ? (
                    <Editable
                      as="p"
                      multiline
                      value={content.comments}
                      onChange={(v) => set("comments", v)}
                      label="Comments"
                      placeholder="Click to add comments"
                    />
                  ) : (
                    <p {...pageBlock("comments")}>{content.comments}</p>
                  )}

                  {brk("dist")}
                  <div className="dist" {...pageBlock("dist")}>
                    <span className="k">DISTRIBUTION</span>
                    {(["owner", "parkhill", "contractor"] as const).map((k) => {
                      const label = k === "owner" ? "Owner" : k === "parkhill" ? "Parkhill" : "Contractor";
                      return ed ? (
                        <button
                          key={k}
                          type="button"
                          className="dist-opt tap"
                          role="checkbox"
                          aria-checked={content.distribution[k]}
                          onClick={() => set("distribution", { ...content.distribution, [k]: !content.distribution[k] })}
                        >
                          <span className={`box${content.distribution[k] ? " on" : ""}`} />
                          <span className="o">{label}</span>
                        </button>
                      ) : (
                        <span key={k} className="dist-opt">
                          <span className={`box${content.distribution[k] ? " on" : ""}`} />
                          <span className="o">{label}</span>
                        </span>
                      );
                    })}
                  </div>

                  {paging ? (
                    // The last page: filled to a full page, with its footer.
                    <div className="pend">
                      <div className="pg-fill" />
                      <PageFooter page={paging.total} total={paging.total} left={footerText} />
                    </div>
                  ) : (
                    <div className="screen-footer screen-only">
                      <span>{footerText}</span>
                      <b>Building Community</b>
                    </div>
                  )}
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {ed && (
        <CaPhotoPicker
          open={picker !== null}
          title={picker?.kind === "cover" ? "Choose the project photo" : "Add photos to this item"}
          single={picker?.kind === "cover"}
          photos={ed.photos}
          pinNames={ed.pinNames}
          exclude={pickerItem ? pickerItem.photos.map((p) => p.photoId) : []}
          onClose={() => setPicker(null)}
          onPick={(ids) => picker && place(picker, ids)}
        />
      )}
    </>
  );
}

type ItemEditing = {
  change: (patch: Partial<CaReportItem>) => void;
  move: (delta: -1 | 1) => void;
  remove: () => void;
  addFiles: (files: File[]) => void;
  pickExisting: () => void;
  openPhoto: (photoId: string) => void;
  /** Photos dragged from the photo panel; onto a filled box, they replace it. */
  dropPhotos: (photoIds: string[], replaceIndex?: number) => void;
};

type Cell = { kind: "photo"; photo: CaItemPhoto; index: number } | { kind: "add" };

function Item({
  item,
  index,
  total,
  photoUrl,
  photoMarkup,
  brk,
  location,
  zoom,
  planMarkup,
  onEditPlan,
  drawingUrl,
  onZoom,
  editing,
}: {
  item: CaReportItem;
  index: number;
  total: number;
  photoUrl: (photoId: string) => string | null;
  photoMarkup: DocumentProps["photoMarkup"];
  brk: Breaker;
  /** Where the observation was made: shown with its floor plan in the item's top-right corner. */
  location: CaReportLocation | undefined;
  /** Saved floor-plan zoom per pin id. */
  zoom: Record<string, number>;
  /** Arrows drawn on the floor plans, by pin id. */
  planMarkup?: CaReportContent["locationMarkup"];
  onEditPlan?: (pinId: string) => void;
  drawingUrl: (drawingId: string) => string | null;
  /** Editing only: saves a pin's floor-plan zoom. */
  onZoom?: (pinId: string, zoom: number) => void;
  editing?: ItemEditing;
}) {
  const number = itemNumber(index);
  const label = `Item ${number}`;
  const [confirmRemove, setConfirmRemove] = useState(false);
  /** The engineer's change to the photos (taken-out pin photos are not added back on their own). */
  const setPhotos = (photos: CaItemPhoto[]) => editing?.change(withPhotoEdit(item, photos));

  // In edit mode an "add photo" box follows the last photo; it never prints,
  // so a lone photo still prints alone in the left column.
  const cells: Cell[] = item.photos.map((photo, i) => ({ kind: "photo", photo, index: i }));
  if (editing && item.photos.length > 0) cells.push({ kind: "add" });
  const rows = photoRows(cells);

  const addBox = (key: string, screenOnly: boolean) =>
    editing && (
      <figure key={key} className={`ph${screenOnly ? " screen-only" : ""}`}>
        <PhotoSourceMenu label={`Add a photo to ${label}`} onFiles={editing.addFiles} onPickExisting={editing.pickExisting}>
          <button type="button" className="photo tap add" data-testid="ca-add-photo-box" {...photoDropProps((ids) => editing.dropPhotos(ids))}>
            <LuPlus className="screen-only" aria-hidden /> Photo
          </button>
        </PhotoSourceMenu>
      </figure>
    );

  const renderCell = (cell: Cell, i: number) => {
    if (cell.kind === "add") return addBox(`add-${i}`, true);
    const { photo, index: pi } = cell;
    const url = photoUrl(photo.photoId);
    const picture = url && (
      <>
        {/* eslint-disable-next-line @next/next/no-img-element -- print fidelity */}
        <img src={url} alt={`${label} photo`} />
        <CaPhotoMarkupOverlay markup={photoMarkup?.(photo.photoId)} fit="contain" />
      </>
    );
    return (
      <figure key={photo.photoId} className="ph">
        {url ? (
          <div className="photo has" {...(editing && photoDropProps((ids) => editing.dropPhotos(ids, pi)))}>
            {editing ? (
              <button
                type="button"
                className="ph-open"
                aria-label={`Open ${label} photo ${pi + 1}`}
                data-testid="ca-report-photo-open"
                onClick={() => editing.openPhoto(photo.photoId)}
              >
                {picture}
              </button>
            ) : (
              picture
            )}
            {editing && (
              <div className="ph-tools screen-only">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Move photo earlier"
                  disabled={pi === 0}
                  onClick={() => editing.change({ photos: move(item.photos, pi, -1) })}
                >
                  <LuArrowLeft />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Move photo later"
                  disabled={pi === item.photos.length - 1}
                  onClick={() => editing.change({ photos: move(item.photos, pi, 1) })}
                >
                  <LuArrowRight />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove photo ${pi + 1} from ${label}`}
                  onClick={() => setPhotos(item.photos.filter((_, j) => j !== pi))}
                >
                  <LuX />
                </button>
              </div>
            )}
          </div>
        ) : (
          // Deleted, or not on this device yet: still removable from the report.
          <div className="photo has" {...(editing && photoDropProps((ids) => editing.dropPhotos(ids, pi)))}>
            Photo not available
            {editing && (
              <div className="ph-tools screen-only">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove photo ${pi + 1} from ${label}`}
                  onClick={() => setPhotos(item.photos.filter((_, j) => j !== pi))}
                >
                  <LuX />
                </button>
              </div>
            )}
          </div>
        )}
        {editing ? (
          <Editable
            as="div"
            className="pcap"
            value={photo.caption}
            label={`${label} photo ${pi + 1} caption`}
            placeholder="Add a caption"
            onChange={(v) => editing.change({ photos: item.photos.map((p, j) => (j === pi ? { ...p, caption: v } : p)) })}
          />
        ) : (
          photo.caption && <figcaption className="pcap">{photo.caption}</figcaption>
        )}
      </figure>
    );
  };

  const heading = (
    <>
      <div className="ih">
        <b>{label}</b>
        <span className={`badge${isDeficient(item.status) ? " def" : ""}${editing ? " tap" : ""}`}>
          {statusLabel(item)}
          {editing && (
            <select
              className="badge-select"
              aria-label={`${label} status`}
              value={item.status}
              onChange={(e) => {
                const status = e.currentTarget.value as CaItemStatus;
                // A correction date belongs to Corrected only.
                editing.change(status === "corrected" ? { status } : { status, correctedOn: undefined });
              }}
            >
              {CA_ITEM_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {CA_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          )}
        </span>
      </div>
      {editing ? (
        <Editable
          as="p"
          multiline
          value={item.description}
          onChange={(v) => editing.change({ description: v })}
          label={`${label} description`}
          placeholder="Describe what was observed"
        />
      ) : (
        <p>{item.description}</p>
      )}
    </>
  );
  // Where it was observed, beside its floor plan (top-right corner).
  const head = location ? (
    <div className="item-head">
      <div className="item-text">
        {heading}
        <div className="item-loc" data-testid="ca-location">
          <div className="loc-k">Location</div>
          <div className="loc-title" data-testid="ca-location-title">
            {location.title}
          </div>
          {location.subtitle && <div className="loc-sub">{location.subtitle}</div>}
        </div>
      </div>
      <FloorPlanInset
        location={location}
        url={location.drawing ? drawingUrl(location.drawing.id) : null}
        zoom={zoom[location.pinId] ?? MIN_ZOOM}
        markup={planMarkup?.[location.pinId]}
        onZoom={onZoom && ((z) => onZoom(location.pinId, z))}
        onEdit={onEditPlan && (() => onEditPlan(location.pinId))}
      />
    </div>
  ) : (
    heading
  );

  // Pages: a one-row item is one block; a longer one may break between rows,
  // its heading, text and first row staying together.
  const blockKey = `item:${item.id}`;
  return (
    <div
      className={`item${rows.length > 1 ? " long" : ""}${location ? " located" : ""}`}
      data-testid={editing ? "ca-editor-item" : "ca-report-item"}
      {...pageBlock(blockKey, rows.length > 1 ? { until: ".keep" } : {})}
    >
      {editing && (
        <div className="item-tools screen-only">
          {confirmRemove ? (
            <>
              <span className="confirm">Remove {label}?</span>
              <button type="button" className="text-btn" onClick={() => setConfirmRemove(false)}>
                Keep
              </button>
              <button type="button" className="text-btn danger" onClick={editing.remove}>
                Remove item
              </button>
            </>
          ) : (
            <>
              <button type="button" className="icon-btn" aria-label={`Move ${label} up`} disabled={index === 0} onClick={() => editing.move(-1)}>
                <LuArrowUp />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Move ${label} down`}
                disabled={index === total - 1}
                onClick={() => editing.move(1)}
              >
                <LuArrowDown />
              </button>
              <button type="button" className="icon-btn" aria-label={`Remove ${label}`} onClick={() => setConfirmRemove(true)}>
                <LuTrash2 />
              </button>
            </>
          )}
        </div>
      )}
      <div className="keep">
        {head}
        {rows.length === 0 ? (
          // No photos: the template's two empty "Photo" boxes - tappable when editing.
          <div className="photo-row" data-testid="ca-report-photo-row">
            {editing ? (
              [addBox("empty-a", false), addBox("empty-b", false)]
            ) : (
              <>
                <figure className="ph">
                  <div className="photo">Photo</div>
                </figure>
                <figure className="ph">
                  <div className="photo">Photo</div>
                </figure>
              </>
            )}
          </div>
        ) : (
          <div className={`photo-row${rows[0].every((c) => c.kind === "add") ? " screen-only" : ""}`} data-testid="ca-report-photo-row">
            {rows[0].map(renderCell)}
          </div>
        )}
      </div>
      {rows.slice(1).map((row, r) => (
        <Fragment key={r}>
          {brk(`${blockKey}:${r + 1}`)}
          <div
            className={`photo-row${row.every((c) => c.kind === "add") ? " screen-only" : ""}`}
            data-testid="ca-report-photo-row"
            {...pageBlock(`${blockKey}:${r + 1}`, r === rows.length - 2 ? { until: "parent" } : {})}
          >
            {row.map(renderCell)}
          </div>
        </Fragment>
      ))}
    </div>
  );
}

/** A date or time shown in the template's format; tapping opens the device picker. */
function PickerField({
  type,
  label,
  value,
  display,
  onChange,
}: {
  type: "date" | "time";
  label: string;
  value: string;
  display: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="v ef-pick">
      <span className={value ? "" : "ph-text"}>{display || "Click to set"}</span>
      <input
        type={type}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker?.();
          } catch {
            // Some browsers only allow showPicker from certain gestures.
          }
        }}
      />
    </label>
  );
}

/**
 * The Letter-width sheet. For viewing it scales down to fit narrow screens,
 * so the preview looks like the printed page. For editing on a narrow screen
 * it reflows to the screen width instead (a scaled-down page is too small to
 * type into); the template's typography and colours are kept. Printing
 * ignores both.
 */
function SheetScaler({ children, editing }: { children: (compact: boolean) => React.ReactNode; editing: boolean }) {
  const outer = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  useEffect(() => {
    const el = outer.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The sheet's 1px borders sit outside the Letter page, so its body is exactly as wide as printed.
  const sheetPx = 8.5 * 96 + 2;
  const compact = editing && width !== null && width < 700;
  const zoom = !compact && width !== null ? Math.min(1, width / sheetPx) : 1;

  return (
    <div ref={outer} data-print="document" style={{ width: "100%" }}>
      <div className={`ca-report-sheet${compact ? " compact" : ""}`} style={compact ? undefined : { zoom }}>
        {children(compact)}
      </div>
    </div>
  );
}
