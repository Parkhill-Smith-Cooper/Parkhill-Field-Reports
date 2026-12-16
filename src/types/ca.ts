/**
 * Construction Administration (CA) Field Reports — shared contract.
 *
 * Kept apart from `src/types/index.ts` (the CX contract) so the two
 * experiences stay separate: nothing in CX imports from here, and nothing here
 * changes a CX shape. Everything that crosses the network boundary for CA is
 * described in this file exactly once.
 *
 * Every CA record is partitioned by `projectNumber`, mirroring the CX
 * convention (see "How the data is stored" in the README).
 */

/** Where a CA project record came from. `mock` is never real data. */
export type CaProjectSourceKind = "ca-app" | "vantagepoint" | "manual" | "mock";

export type CaProject = {
  /** Equal to `projectNumber`, as in CX: point reads and DB-enforced uniqueness. */
  id: string;
  projectNumber: string;
  name: string;
  /** The report's "To" line, e.g. the owner. Optional; reports can override it. */
  client: string;
  source: CaProjectSourceKind;
  /** The project's id in the system it came from, when that differs. */
  externalRef?: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
};

/** A project offered by a `CaProjectSource` that is not yet set up here. */
export type CaSourceProject = {
  projectNumber: string;
  name: string;
  client?: string;
  source: Exclude<CaProjectSourceKind, "manual">;
  externalRef?: string;
};

export type NewCaProjectInput = {
  projectNumber: string;
  name: string;
  client?: string;
  source: CaProjectSourceKind;
  externalRef?: string;
};

// ---------------------------------------------------------------------------
// Drawings, photos and pins (the capture side)
// ---------------------------------------------------------------------------

export type CaDrawingFileType = "pdf" | "image";

export type CaDrawing = {
  id: string;
  projectNumber: string;
  title: string;
  sheetNumber?: string;
  /** As labelled by the source, e.g. "100% CD" or "Rev 3". Never inferred. */
  revisionLabel?: string;
  /** What the engineer supplied: a PDF (one page used) or an image. */
  fileType: CaDrawingFileType;
  /** For PDFs, the page used as the floor plan (1-based). 1 for images. */
  page: number;
  pageCount: number;
  /** The file the engineer uploaded or imported, for traceability. */
  originalFileName: string;
  /**
   * Path within the CA file store of the sheet IMAGE the app displays and pins
   * against (PNG/JPEG/WebP). PDFs are rendered to an image on the device at
   * upload time, so phones never parse a PDF in the field and the sheet works
   * offline like any photo.
   */
  filePath: string;
  /** Pixel size of the sheet image; pins are fractions of it. */
  width: number;
  height: number;
  source: "upload" | "ca-app" | "mock";
  externalRef?: string;
  /** The uploaded drawing set this sheet was taken from (`page` is its page). */
  drawingSetId?: string;
  /** Superseded drawings stay so their pins remain meaningful. */
  isCurrent: boolean;
  uploadedAt: string;
  uploadedBy: string;
};

/** How a set sheet's number and name were set. Edited values are never overwritten. */
export type CaSheetNaming = "guess" | "ai" | "edited";

/** One page of an uploaded drawing set. */
export type CaSetSheet = {
  /** 1-based page in the PDF. */
  page: number;
  sheetNumber: string;
  sheetName: string;
  naming: CaSheetNaming;
  /**
   * The sheet's discipline as AI classified it, only for sheets whose number
   * the built-in prefix table can't place (see `src/lib/ca/sheetDisciplines.ts`).
   * Dropped when the sheet number changes.
   */
  discipline?: CaSheetDiscipline;
};

/**
 * Disciplines a drawing sheet is listed under in the drawing picker, in the
 * US National CAD Standard order. Separate from `CA_DISCIPLINES`, which group
 * reports.
 */
export const CA_SHEET_DISCIPLINES = [
  "general",
  "hazardous",
  "survey",
  "geotechnical",
  "civil",
  "landscape",
  "structural",
  "architectural",
  "interiors",
  "life-safety",
  "equipment",
  "food-service",
  "fire-protection",
  "fire-alarm",
  "plumbing",
  "process",
  "mechanical",
  "mechanical-plumbing",
  "mep",
  "electrical",
  "telecom",
  "audio-visual",
  "security",
  "other",
] as const;

export type CaSheetDiscipline = (typeof CA_SHEET_DISCIPLINES)[number];

export const CA_SHEET_DISCIPLINE_LABELS: Record<CaSheetDiscipline, string> = {
  general: "General",
  hazardous: "Hazardous Materials",
  survey: "Survey",
  geotechnical: "Geotechnical",
  civil: "Civil",
  landscape: "Landscape",
  structural: "Structural",
  architectural: "Architectural",
  interiors: "Interiors",
  "life-safety": "Life Safety",
  equipment: "Equipment",
  "food-service": "Food Service",
  "fire-protection": "Fire Protection",
  "fire-alarm": "Fire Alarm",
  plumbing: "Plumbing",
  process: "Process",
  mechanical: "Mechanical",
  "mechanical-plumbing": "Mechanical & Plumbing",
  mep: "MEP",
  electrical: "Electrical",
  telecom: "Telecommunications",
  "audio-visual": "Audio Visual",
  security: "Security",
  other: "Other",
};

export function isCaSheetDiscipline(value: unknown): value is CaSheetDiscipline {
  return typeof value === "string" && (CA_SHEET_DISCIPLINES as readonly string[]).includes(value);
}

/**
 * A full drawing-set PDF uploaded to the project, listed as its sheets for
 * engineers on any device to choose floor plans from. The PDF is stored once
 * in the CA file store; each sheet an engineer adds becomes a `CaDrawing`
 * (a rendered sheet image). Removing a set hides it; the file is kept, as
 * drawings made from it may still be traced back to it.
 */
export type CaDrawingSet = {
  id: string;
  projectNumber: string;
  fileName: string;
  /** Path of the PDF within the CA file store. */
  filePath: string;
  sizeBytes: number;
  pageCount: number;
  sheets: CaSetSheet[];
  uploadedAt: string;
  uploadedBy: string;
  /**
   * Where an imported set came from (absent for a PDF uploaded by hand), and
   * the source's id for that version, so it is offered as "Added" afterwards.
   */
  source?: "mock" | "ca-app";
  externalRef?: string;
  revisionLabel?: string;
  /** The set's label in the source ("100% CD"). Synced sets only. */
  title?: string;
  /**
   * Synced sets only: true while the source says this is the project's
   * current set. Never inferred; set from the source's `/latest`.
   */
  isCurrent?: boolean;
  /**
   * False for a set synced on the server and not yet read on a device
   * (`pageCount` 0, no sheets). The first device to open it lists its
   * sheets. Absent means indexed.
   */
  indexed?: boolean;
  /** When the server last confirmed this set against the source. */
  syncedAt?: string;
  removed?: boolean;
  removedAt?: string;
  removedBy?: string;
};

/**
 * One revision of a project specification section, synced from the CA
 * application's Document Control (Specifications). Read-only reference: no
 * sheets, no pins. Every revision ever synced is kept; `isCurrent` marks the
 * one the CA application says is current for its section.
 */
export type CaSpecSection = {
  /** Derived from `externalRef` (`syncedSpecSectionId`), so every sync converges on one record. */
  id: string;
  projectNumber: string;
  /** Digits of the CSI number, e.g. "033000" or "033500.13". Groups revisions of one section. */
  sectionKey: string;
  /** Display form, e.g. "03 30 00". */
  sectionNumber: string;
  /** MasterFormat division, e.g. "03". */
  division: string;
  title: string;
  revision: number;
  /** As labelled by the source, e.g. "Rev 02 — Addendum 2". */
  revisionLabel?: string;
  fileName: string;
  /** Path of the PDF within the CA file store. */
  filePath: string;
  sizeBytes: number;
  source: "mock" | "ca-app";
  /** The source's id for this revision. */
  externalRef: string;
  /** True while the source says this is its section's current revision. Never inferred. */
  isCurrent: boolean;
  /** When the source published it. */
  uploadedAt?: string;
  /** When the server last confirmed it against the source. */
  syncedAt: string;
};

/** True for a set whose pages have been listed as sheets. */
export function isSetIndexed(set: Pick<CaDrawingSet, "indexed">): boolean {
  return set.indexed !== false;
}

/**
 * The drawing-set version a report was made with. Recorded when the report
 * is started, so the report keeps showing (and printing) that version's
 * sheets after a newer set arrives.
 */
export type CaReportDrawingSet = {
  setId: string;
  /** As labelled by the source, e.g. "v3 — 100% CD". Printed on the report. */
  revisionLabel?: string;
  title?: string;
};

/**
 * An arrow drawn on a photo, as fractions (0-1) of the photo's width and
 * height: from its tail (`x1`, `y1`) to its point (`x2`, `y2`).
 */
export type CaPhotoArrow = { x1: number; y1: number; x2: number; y2: number };

/**
 * What an engineer drew on a photo. Kept beside the photo, never burned into
 * the stored file, so arrows can be moved or removed later. `width` and
 * `height` are the pixel size of the photo they were drawn on.
 */
export type CaPhotoMarkup = { width: number; height: number; arrows: CaPhotoArrow[] };

/** Arrows one photo can hold. */
export const CA_MAX_PHOTO_ARROWS = 50;

/**
 * A field photo. Belongs to the project, not to a report: that is what lets an
 * engineer capture first and decide later which photos go into which report.
 * `id` is generated on the device, which is what makes offline sync idempotent.
 */
export type CaPhoto = {
  id: string;
  projectNumber: string;
  /**
   * The report the photo was captured for. Set on first sync and never
   * changed. Absent on photos captured before reports had their own steps.
   */
  reportId?: string;
  /** Path within the CA file store. */
  filePath: string;
  fileName: string;
  caption: string;
  /** When the photo was taken (device clock), ISO 8601. */
  takenAt: string;
  pinId?: string;
  width?: number;
  height?: number;
  /**
   * Arrows drawn on the photo. An update without it leaves the stored markup
   * as it is (a device that has not seen the arrows cannot erase them);
   * removing every arrow is an empty `arrows` list.
   */
  markup?: CaPhotoMarkup;
  createdBy: string;
  createdAt: string;
  /** Device-side edit time; the newer edit wins on sync. */
  clientUpdatedAt: string;
  /**
   * Deleted by an engineer. A tombstone (the record and file are kept) so the
   * deletion syncs to every device and issued revisions keep their copy.
   */
  deleted?: boolean;
};

/**
 * A photo-location pin on a drawing. `x` and `y` are fractions (0-1) of the
 * rendered sheet, so a pin stays put at any zoom level or render resolution.
 *
 * A pin can also be a LOCATION POINT not (yet) on any drawing: no
 * `drawingId`, `x` or `y` (all three or none), and then `reportId` is
 * required. It is added with "Add Location Point" when there is no floor
 * plan, and can be placed on a drawing later. Once placed it stays placed.
 *
 * A pin's photos are the photos whose `pinId` is this pin's id. The link is
 * stored on the photo only, so it can never disagree with itself when the
 * photo and the pin sync separately.
 */
export type CaPin = {
  id: string;
  projectNumber: string;
  drawingId?: string;
  x?: number;
  y?: number;
  label: string;
  note: string;
  /**
   * The report the pin was dropped in, fixed by its first sync. Lets that
   * report offer a pin with a note but no photos as an observation. Absent on
   * older pins.
   */
  reportId?: string;
  createdAt: string;
  createdBy: string;
  clientUpdatedAt: string;
  deleted?: boolean;
};

// ---------------------------------------------------------------------------
// Action items
// ---------------------------------------------------------------------------

/** Mirrors the CA app's "Open", "Sent for Review" and "Closed". */
export const CA_ACTION_ITEM_STATUSES = ["open", "sent-for-review", "closed"] as const;
export type CaActionItemStatus = (typeof CA_ACTION_ITEM_STATUSES)[number];

export const CA_ACTION_ITEM_STATUS_LABELS: Record<CaActionItemStatus, string> = {
  open: "Open",
  "sent-for-review": "Sent for Review",
  closed: "Closed",
};

/**
 * Where an action item stands in the CA application (parkhill-ccr). Written
 * by the server only; a device never sends it.
 */
export type CaActionItemCcrLink = {
  /** The item's id in the CA app, once it has been created there. */
  id?: string;
  /** The CA app's number for it, e.g. "AI-007". */
  numberDisplay?: string;
  /**
   * The `clientUpdatedAt` of the version the CA app last holds. The item
   * still needs sending while this differs from the item's own.
   */
  syncedVersion?: string;
  syncedAt?: string;
  /** Why the CA app refused the last change (it kept its own state). */
  error?: string;
};

/**
 * An observation (pin) flagged for follow-up. One per pin: the id is derived
 * from the pin's (`actionItemIdForPin`), so flagging the same pin on two
 * devices offline can never make two items. Title and description are not
 * stored: they are the pin's label and note, so they never go stale.
 *
 * Switching it off is `deleted: true` (a tombstone), like pins and photos.
 */
export type CaActionItem = {
  id: string;
  projectNumber: string;
  pinId: string;
  /** The report it was raised in, fixed by its first sync. */
  reportId: string;
  status: CaActionItemStatus;
  /** Email addresses, as the CA app keeps them. */
  assignees: string[];
  /** yyyy-mm-dd, or "" for none. */
  dueDate: string;
  /**
   * When it was closed (ISO 8601), while it is closed. Shown as the
   * "Corrected" date on report items. Items closed before this was recorded
   * have none; readers fall back to `clientUpdatedAt`.
   */
  closedAt?: string;
  createdAt: string;
  createdBy: string;
  /** Who made the latest edit (set by the server); the CA app checks their rights. */
  updatedBy?: string;
  clientUpdatedAt: string;
  deleted?: boolean;
  ccr?: CaActionItemCcrLink;
};

/**
 * A CA app team member, offered when assigning an action item.
 * `projectCoordinator`: holds the project's PC seat, as ccr says (never
 * inferred here); assigned first on a new item. `role` and `discipline` are
 * the CA app roster's, as stored there (shown by `teamDiscipline`).
 */
export type CaTeamMember = {
  name: string;
  email: string;
  projectCoordinator?: boolean;
  role?: string;
  discipline?: string;
};

// ---------------------------------------------------------------------------
// Field Observation Report
// ---------------------------------------------------------------------------

export const CA_ITEM_STATUSES = [
  "in-progress",
  "complete",
  "deficient",
  "corrected",
] as const;

export type CaItemStatus = (typeof CA_ITEM_STATUSES)[number];

export type CaItemPhoto = {
  photoId: string;
  /** The caption as it appears in this report; defaults from the photo. */
  caption: string;
};

export type CaReportItem = {
  id: string;
  status: CaItemStatus;
  description: string;
  photos: CaItemPhoto[];
  /** The pin this item was started from, if any. Informational. */
  pinId?: string;
  /**
   * Photos taken at this item's pin that the engineer took out of it. Photos
   * taken at the pin join the item on their own; these are not added back
   * (unless the engineer adds one again).
   */
  excludedPhotoIds?: string[];
  /** yyyy-mm-dd the item was corrected; shown with the "Corrected" badge. */
  correctedOn?: string;
  /**
   * The pin's action item as this item last reflected it (absent: not
   * flagged). The status follows the action item only when it changes, so a
   * badge the engineer set by hand is kept. See `syncItemsWithActionItems`.
   */
  actionItem?: CaReportItemActionItem;
};

export type CaReportItemActionItem = {
  status: CaActionItemStatus;
  /** yyyy-mm-dd, when closed. */
  closedOn?: string;
};

export type CaWeather = {
  clear: boolean;
  overcast: boolean;
  rain: boolean;
  snow: boolean;
  foggy: boolean;
  cold: boolean;
};

/** Weather at a place and time, as `GET /api/ca/weather` returns it. */
export type CaWeatherReading = {
  /** e.g. "102°F". */
  temperature: string;
  /** e.g. "Scattered clouds". */
  conditions: string;
  /** When the observation was made, ISO 8601. */
  observedAt: string;
  /** The observing station, e.g. "Austin-Bergstrom International Airport". */
  station: string;
};

export type CaSiteConditions = {
  clear: boolean;
  dusty: boolean;
  muddy: boolean;
  /** Free text; a non-empty value renders as "Other: …". */
  other: string;
};

export type CaPerson = {
  name: string;
  company: string;
  email: string;
};

export type CaDistribution = {
  owner: boolean;
  parkhill: boolean;
  contractor: boolean;
};

/** The body of a Field Observation Report, field-for-field with the template. */
export type CaReportContent = {
  to: string;
  from: string;
  projectName: string;
  projectNo: string;
  /** `yyyy-mm-dd`. Shown as "Date Visited". */
  dateVisited: string;
  /** `HH:mm`, 24-hour. */
  timeVisited: string;
  percentComplete: string;
  coverPhotoId?: string;
  /**
   * The template's weather chips. Kept for reports written before weather was
   * filled from the National Weather Service; newer reports use `conditions`
   * and leave every chip off.
   */
  weather: CaWeather;
  /** e.g. "102°F". Free text: filled from the weather lookup, editable. */
  temperature: string;
  /** e.g. "Scattered clouds". Free text: filled from the weather lookup, editable. */
  conditions?: string;
  site: CaSiteConditions;
  persons: CaPerson[];
  materialsStored: string;
  clientActionItems: string;
  workSummary: string;
  items: CaReportItem[];
  comments: string;
  distribution: CaDistribution;
  /**
   * Zoom of each location page's floor-plan inset, by pin id. 1 shows the
   * whole sheet; higher values zoom in around the pin. Absent means 1.
   */
  locationZoom?: Record<string, number>;
  /**
   * Arrows drawn on each location's floor plan, by pin id, as fractions of
   * the sheet. This report's only: the drawing itself is never marked.
   */
  locationMarkup?: Record<string, CaPhotoMarkup>;
  /** The drawing-set version this report uses. Absent on older reports. */
  drawingSet?: CaReportDrawingSet;
  /**
   * The sheets (drawing ids) picked in the Capture step, in the order they
   * were added: its sheet tabs. Not printed. Absent on older reports.
   */
  captureSheets?: string[];
};

/** Most sheet tabs (`captureSheets`) a report may have; the API rejects more. */
export const CA_MAX_REPORT_SHEETS = 500;

/**
 * Where a report's observation was made: a pin, where it is on its
 * floor plan, and the report's photos taken there. Derived from the draft
 * and the project's pins and drawings; frozen into a revision at issue time.
 */
export type CaReportLocation = {
  pinId: string;
  /** The pin's name, e.g. "Mech room 110" or "Pin 3". */
  title: string;
  /** The sheet, e.g. "A-101 · First Floor Plan". */
  subtitle: string;
  /** The pin's floor plan, or null when it is not available. */
  drawing: { id: string; filePath: string; width: number; height: number } | null;
  /** Pin position as fractions (0-1) of the sheet. */
  x: number;
  y: number;
  /** In report order, with the captions used in the report. */
  photos: CaItemPhoto[];
};

/**
 * Parkhill disciplines. A project's reports are grouped by discipline, and
 * each discipline will later get its own variations of the report.
 */
export const CA_DISCIPLINES = ["architecture", "civil", "mp", "electrical", "structural"] as const;

export type CaDiscipline = (typeof CA_DISCIPLINES)[number];

export const CA_DISCIPLINE_LABELS: Record<CaDiscipline, string> = {
  architecture: "Architecture",
  civil: "Civil",
  mp: "MP",
  electrical: "Electrical",
  structural: "Structural",
};

export function isCaDiscipline(value: unknown): value is CaDiscipline {
  return typeof value === "string" && (CA_DISCIPLINES as readonly string[]).includes(value);
}

/**
 * A report and its working draft. Issued versions are separate, immutable
 * `CaReportRevision` records.
 */
export type CaReport = {
  id: string;
  projectNumber: string;
  /** Per-project sequence, zero-padded: "001". */
  reportNumber: string;
  /** Set when the report is started; never changed. Absent on older reports. */
  discipline?: CaDiscipline;
  draft: CaReportContent;
  /** `null` until first issued. Rev 0 is the first issue. */
  latestRevision: number | null;
  /** True when the draft has been edited since `latestRevision` was issued. */
  hasUnissuedChanges: boolean;
  /**
   * Device time of the draft edit now stored. A sync carrying an older edit is
   * ignored (newer edit wins), and Issue checks it so a report is only issued
   * from the version the engineer actually reviewed.
   */
  draftUpdatedAt: string;
  createdAt: string;
  /** The UPN of the engineer who started the report. */
  createdBy: string;
  /** Their display name, for lists. Absent on older reports. */
  createdByName?: string;
  updatedAt: string;
};

export type CaReportState = "draft" | "issued" | "revising";

/**
 * An issued version. Created once, never updated or deleted. It carries a
 * full snapshot (captions included) and the file paths of every photo, so
 * later edits to the draft, a photo caption or a pin cannot change it.
 */
export type CaReportRevision = {
  id: string;
  projectNumber: string;
  reportId: string;
  reportNumber: string;
  revision: number;
  /** ISO 8601, stamped by the server at issue time. */
  dateIssued: string;
  issuedBy: string;
  content: CaReportContent;
  /** photoId → file path, frozen at issue time. */
  photoPaths: Record<string, string>;
  /** photoId → arrows drawn on it, frozen at issue time. Absent when no photo had any. */
  photoMarkups?: Record<string, CaPhotoMarkup>;
  contentHash: string;
  /** The observations' locations (pins and floor plans), frozen at issue time. Absent on older revisions. */
  locations?: CaReportLocation[];
  /**
   * The `draftUpdatedAt` of the draft this revision froze. Lets marking tell
   * whether the stored draft has moved on since (edits made after the issue
   * was started stay "changes not issued"). Absent on older revisions.
   */
  draftUpdatedAt?: string;
};

export type CaRevisionSummary = Pick<
  CaReportRevision,
  "id" | "revision" | "dateIssued" | "issuedBy"
>;

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** A report as a nav-bar search result. */
export type CaSearchReport = {
  id: string;
  projectNumber: string;
  projectName: string;
  reportNumber: string;
  discipline?: CaDiscipline;
  createdByName?: string;
  state: CaReportState;
  updatedAt: string;
};

export type CaSearchResult = { projects: CaProject[]; reports: CaSearchReport[] };
