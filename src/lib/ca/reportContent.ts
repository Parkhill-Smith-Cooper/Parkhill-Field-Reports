import type {
  CaProject,
  CaReport,
  CaReportContent,
  CaReportState,
} from "@/types/ca";

/**
 * Builders and derived values for report content. Pure, so the same rules
 * apply in the browser (offline drafts) and on the server.
 */

export function emptyReportContent(
  project: Pick<CaProject, "name" | "projectNumber" | "client">,
  fromName: string,
  now: Date = new Date(),
): CaReportContent {
  return {
    to: project.client ?? "",
    from: fromName ? `Parkhill — ${fromName}` : "Parkhill",
    projectName: project.name,
    projectNo: project.projectNumber,
    dateVisited: toIsoDate(now),
    timeVisited: toTime(now),
    percentComplete: "",
    weather: {
      clear: false,
      overcast: false,
      rain: false,
      snow: false,
      foggy: false,
      cold: false,
    },
    temperature: "",
    conditions: "",
    site: { clear: false, dusty: false, muddy: false, other: "" },
    persons: [],
    materialsStored: "",
    clientActionItems: "",
    workSummary: "",
    items: [],
    comments: "",
    distribution: { owner: true, parkhill: true, contractor: true },
  };
}

export function reportState(
  report: Pick<CaReport, "latestRevision" | "hasUnissuedChanges">,
): CaReportState {
  if (report.latestRevision === null) return "draft";
  return report.hasUnissuedChanges ? "revising" : "issued";
}

/**
 * Whether a report's item statuses may follow their action items now: only
 * when it is known not to be an issued report with no edits since (that is a
 * snapshot, changed only by the engineer). Until the server has answered,
 * that is known only for a report that never reached it, or one with edits
 * on this device not yet uploaded (a draft, or the next revision).
 */
export function itemStatusesFollowActionItems(input: {
  serverState: "loading" | "ok" | "missing" | "offline";
  /** The editor's state, from the server's report (when `serverState` is "ok"). */
  state: CaReportState;
  /** Edits on this device not yet uploaded. */
  hasLocalEdits: boolean;
}): boolean {
  if (input.serverState === "ok") return input.state !== "issued";
  if (input.serverState === "missing") return true;
  return input.serverState === "offline" && input.hasLocalEdits;
}

/** Every photo id the content refers to, cover photo first. */
export function referencedPhotoIds(content: CaReportContent): string[] {
  const ids = new Set<string>();
  if (content.coverPhotoId) ids.add(content.coverPhotoId);
  for (const item of content.items) {
    for (const photo of item.photos) ids.add(photo.photoId);
  }
  return [...ids];
}

/**
 * The content without these photos (deleted from the project): taken out of
 * the items and the project photo. Returns `content` itself when it uses none.
 */
export function withoutPhotos(content: CaReportContent, photoIds: ReadonlySet<string>): CaReportContent {
  if (!referencedPhotoIds(content).some((id) => photoIds.has(id))) return content;
  const next: CaReportContent = {
    ...content,
    items: content.items.map((item) =>
      item.photos.some((p) => photoIds.has(p.photoId))
        ? { ...item, photos: item.photos.filter((p) => !photoIds.has(p.photoId)) }
        : item,
    ),
  };
  if (next.coverPhotoId && photoIds.has(next.coverPhotoId)) delete next.coverPhotoId;
  return next;
}

/** Item numbers are positional and zero-padded, as in the template ("001"). */
export function itemNumber(index: number): string {
  return String(index + 1).padStart(3, "0");
}

export function formatReportNumber(sequence: number): string {
  return String(sequence).padStart(3, "0");
}

function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function toTime(date: Date): string {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}
