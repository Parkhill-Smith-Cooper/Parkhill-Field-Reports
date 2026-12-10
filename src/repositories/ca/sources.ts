import "server-only";

import {
  CaNotConfiguredError,
  isCaError,
  type CaActionItemSink,
  type CaDirectorySource,
  type CaDrawingSource,
  type CaProjectSource,
  type CaSourceDrawing,
  type CaSourceSpecSection,
  type CaSpecSource,
} from "@/lib/ca/contracts";
import { azureCredential } from "@/lib/azure/credential";
import { ccrPaths, mapCcrDrawings } from "@/lib/ca/ccrDrawings";
import { ccrSpecPaths, mapCcrSpecSections } from "@/lib/ca/ccrSpecs";
import {
  ccrActionItemPaths,
  mapCcrActionItem,
  mapCcrTeam,
  type CcrActionItemState,
} from "@/lib/ca/ccrActionItems";
import { archProjectNumberFromWbs, mapCcrProjects } from "@/lib/ca/ccrProjects";
import { statusFromCcr } from "@/lib/ca/actionItems";
import { caConfig } from "@/lib/ca/config";
import { DIRECTORY_MAX_RESULTS, graphUserSearchParams, mapGraphUsers, personMatches } from "@/lib/ca/directory";
import { mockDrawingSetPdf } from "@/lib/ca/mockDrawingSetPdf";
import { listVantagePointProjects } from "@/repositories/vantagepointRepository";
import type { CaSourceProject, CaTeamMember } from "@/types/ca";

/**
 * Upstream sources for CA projects and drawing sets.
 *
 * Both come from the CA application (the parkhill-ccr backend): projects from
 * its project list, with VantagePoint as the fallback when it cannot be
 * reached; drawing sets from its Document Control module. See
 * docs/ca-integration-contracts.md.
 */

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

/** MOCK sample projects. Clearly labelled; not real Parkhill projects. */
const MOCK_PROJECTS: CaSourceProject[] = [
  {
    projectNumber: "MOCK-45371.25.01",
    name: "Elementary School 01 — New Construction (sample)",
    client: "Lubbock ISD (sample)",
    source: "mock",
    externalRef: "mock-ca-1001",
  },
  {
    projectNumber: "MOCK-51022.00",
    name: "Fire Station 7 — Renovation (sample)",
    client: "City of Midland (sample)",
    source: "mock",
    externalRef: "mock-ca-1002",
  },
  {
    projectNumber: "MOCK-60310.10",
    name: "County Courthouse — MEP Upgrade (sample)",
    client: "Ector County (sample)",
    source: "mock",
    externalRef: "mock-ca-1003",
  },
];

export const mockProjectSource: CaProjectSource = {
  kind: "mock",
  async list() {
    return MOCK_PROJECTS.map((p) => ({ ...p }));
  },
};

/**
 * Reuses the CX app's existing, read-only VantagePoint (Fabric) lookup. Numbers
 * are converted the way the CA application converts them, so a project picked
 * here matches the same project picked from the CA app.
 */
export const vantagePointProjectSource: CaProjectSource = {
  kind: "vantagepoint",
  async list() {
    const projects = await listVantagePointProjects();
    return projects.map((p) => ({
      projectNumber: archProjectNumberFromWbs(p.projectNumber),
      name: p.name,
      source: "vantagepoint" as const,
      externalRef: p.projectNumber,
    }));
  },
};

/** How long the CA application has to start answering (headers, not the whole body). */
const CA_APP_TIMEOUT_MS = 15_000;
const UNAVAILABLE = "The CA application could not be reached.";

/**
 * `GET {CA_APP_API_BASE_URL}{path}` with an app-only Entra token for
 * `CA_APP_API_SCOPE`. The ccr backend accepts such a token only because it
 * grants this app the `FieldReports.Read` app role, and only on its service
 * read routes.
 *
 * Throws `CaNotConfiguredError` when the connection is not configured;
 * otherwise returns the response, whatever its status. The timeout covers the
 * wait for the response, not reading its body, so a large drawing set can
 * stream for as long as it takes.
 */
async function ccrGet(path: string, accept: string): Promise<Response> {
  return ccrRequest(path, { method: "GET", accept });
}

/**
 * A request to the CA application with the app-only token, as `ccrGet`.
 * Writes are accepted by ccr only on its action-item service routes, for the
 * `FieldReports.ActionItems` app role.
 */
async function ccrRequest(
  path: string,
  options: { method: "GET" | "PUT" | "DELETE"; accept: string; json?: unknown },
): Promise<Response> {
  let url: string;
  let scope: string;
  try {
    url = `${caConfig.caAppApiBaseUrl}${path}`;
    scope = caConfig.caAppApiScope;
  } catch {
    throw new CaNotConfiguredError("The CA application is not configured (CA_APP_API_BASE_URL, CA_APP_API_SCOPE).");
  }
  const token = await azureCredential().getToken(scope);
  if (!token) throw new Error("No token for the CA application scope.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("The CA application did not answer in time.")), CA_APP_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: options.method,
      headers: {
        Authorization: `Bearer ${token.token}`,
        Accept: options.accept,
        ...(options.json !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(options.json !== undefined ? { body: JSON.stringify(options.json) } : {}),
      cache: "no-store",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Logs the detail on the server; the user sees `message` only. */
function unavailable(what: string, error: unknown, message = UNAVAILABLE): never {
  if (isCaError(error, "CaNotConfiguredError")) throw error;
  console.error(`[CA] CA application ${what} failed:`, error instanceof Error ? error.message : error);
  throw new CaNotConfiguredError(message);
}

/**
 * Projects from the CA application: `GET /api/projects`.
 *
 * Every failure (not configured, no token, 401/403, timeout, 5xx, bad body) is
 * a `CaNotConfiguredError`, which makes New Project fall back to VantagePoint.
 * Details are logged on the server, never shown to the user.
 */
export const caAppProjectSource: CaProjectSource = {
  kind: "ca-app",
  async list() {
    try {
      const response = await ccrGet(ccrPaths.projects(), "application/json");
      if (!response.ok) throw new Error(`CA application responded ${response.status}.`);
      return mapCcrProjects(await response.json());
    } catch (error) {
      unavailable("project list", error);
    }
  },
};

// ---------------------------------------------------------------------------
// Drawings
// ---------------------------------------------------------------------------

const MOCK_DRAWINGS: CaSourceDrawing[] = [
  {
    externalRef: "mock-sheet-a101",
    title: "Level 1 Floor Plan (sample)",
    sheetNumber: "A-101",
    revisionLabel: "MOCK 100% CD",
    isLatestApproved: true,
    fileType: "image",
    fileName: "A-101 Level 1 Floor Plan (sample).svg",
  },
  {
    externalRef: "mock-sheet-a102",
    title: "Level 2 Floor Plan (sample)",
    sheetNumber: "A-102",
    revisionLabel: "MOCK 100% CD",
    isLatestApproved: true,
    fileType: "image",
    fileName: "A-102 Level 2 Floor Plan (sample).svg",
  },
];

/**
 * MOCK Document Control: which projects have a drawing set "published", and
 * at which version. The sample projects, and any project numbered `DC-…`
 * (end-to-end tests), start at version 1; every other project has none, so
 * it shows the manual "Add drawing" path. Kept on `globalThis` like the mock
 * repository; `publishMockDrawingSet` stands in for a coordinator publishing
 * a new version.
 */
declare global {
  var __caMockDocumentControl: Map<string, number> | undefined;
}

function mockVersions(): Map<string, number> {
  globalThis.__caMockDocumentControl ??= new Map();
  return globalThis.__caMockDocumentControl;
}

function mockSetVersion(projectNumber: string): number {
  const published = mockVersions().get(projectNumber);
  if (published !== undefined) return published;
  return MOCK_PROJECTS.some((p) => p.projectNumber === projectNumber) || /^DC-/i.test(projectNumber) ? 1 : 0;
}

/** MOCK: a new version of the project's set (0 = none published). Returns the version. */
export function publishMockDrawingSet(projectNumber: string, version = mockSetVersion(projectNumber) + 1): number {
  mockVersions().set(projectNumber, version);
  return version;
}

const mockSetRef = (projectNumber: string, version: number) => `mock-dc-${projectNumber}-v${version}`;
const MOCK_SET_TITLE = "100% CD (MOCK)";

function mockSetOffer(projectNumber: string): CaSourceDrawing | null {
  const version = mockSetVersion(projectNumber);
  if (version < 1) return null;
  return {
    externalRef: mockSetRef(projectNumber, version),
    title: MOCK_SET_TITLE,
    revisionLabel: `v${version} — ${MOCK_SET_TITLE}`,
    isLatestApproved: true,
    fileType: "pdf",
    fileName: `${projectNumber} ${MOCK_SET_TITLE} v${version}.pdf`,
  };
}

export const mockDrawingSource: CaDrawingSource = {
  kind: "mock",
  async listLatest(projectNumber) {
    const set = mockSetOffer(projectNumber);
    return [...(set ? [set] : []), ...MOCK_DRAWINGS.map((d) => ({ ...d }))];
  },
  async fetchFile(projectNumber, externalRef) {
    const match = /-v(\d+)$/.exec(externalRef);
    if (match && externalRef === mockSetRef(projectNumber, Number(match[1]))) {
      const version = Number(match[1]);
      return {
        bytes: mockDrawingSetPdf(`v${version} - ${MOCK_SET_TITLE}`),
        contentType: "application/pdf",
        fileName: `${projectNumber} ${MOCK_SET_TITLE} v${version}.pdf`,
      };
    }
    const sheet = MOCK_DRAWINGS.find((d) => d.externalRef === externalRef);
    if (!sheet) throw new Error(`No mock drawing ${externalRef}.`);
    return {
      bytes: new TextEncoder().encode(mockFloorPlanSvg(sheet)),
      contentType: "image/svg+xml",
      fileName: sheet.fileName,
    };
  },
};

/**
 * The project's current drawing set from the CA application's Document
 * Control module (two service routes, see `ccrPaths`):
 *
 * - `listLatest`: `[]` or the current set. ccr says which set is current;
 *   nothing here infers it. A project the CA application does not have (404)
 *   simply has no drawings to offer.
 * - `fetchFile`: the set's PDF, streamed through without being buffered.
 *
 * Other failures are logged and become `CaNotConfiguredError` (503 with a
 * plain message); uploading a drawing set by hand still works.
 */
export const caAppDrawingSource: CaDrawingSource = {
  kind: "ca-app",
  async listLatest(projectNumber) {
    try {
      const response = await ccrGet(ccrPaths.latestDrawings(projectNumber), "application/json");
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`CA application responded ${response.status}.`);
      return mapCcrDrawings(await response.json());
    } catch (error) {
      unavailable("drawing list", error, "The CA application's drawings could not be loaded. You can still upload the drawing set.");
    }
  },
  async fetchFile(projectNumber, externalRef) {
    try {
      const response = await ccrGet(ccrPaths.drawingFile(projectNumber, externalRef), "application/pdf");
      if (!response.ok || !response.body) throw new Error(`CA application responded ${response.status}.`);
      return {
        bytes: response.body,
        contentType: "application/pdf",
        fileName: `${externalRef}.pdf`,
      };
    } catch (error) {
      unavailable("drawing file", error, "The drawing set could not be downloaded from the CA application.");
    }
  },
};

// ---------------------------------------------------------------------------
// Specifications
// ---------------------------------------------------------------------------

/** MOCK spec sections, offered for the same projects that have a mock drawing set. */
const MOCK_SPEC_SECTIONS = [
  { sectionKey: "033000", sectionNumber: "03 30 00", title: "Cast-in-Place Concrete (sample)" },
  { sectionKey: "051200", sectionNumber: "05 12 00", title: "Structural Steel Framing (sample)" },
  { sectionKey: "092900", sectionNumber: "09 29 00", title: "Gypsum Board (sample)" },
];

declare global {
  var __caMockSpecRevisions: Map<string, number> | undefined;
}

function mockSpecRevisions(): Map<string, number> {
  globalThis.__caMockSpecRevisions ??= new Map();
  return globalThis.__caMockSpecRevisions;
}

const mockSpecKey = (projectNumber: string, sectionKey: string) => `${projectNumber}|${sectionKey}`;

function mockSpecRevision(projectNumber: string, sectionKey: string): number {
  const published = mockSpecRevisions().get(mockSpecKey(projectNumber, sectionKey));
  if (published !== undefined) return published;
  return MOCK_PROJECTS.some((p) => p.projectNumber === projectNumber) || /^DC-/i.test(projectNumber) ? 1 : 0;
}

/** MOCK: a new revision of one section (0 = withdrawn). Returns the revision. */
export function publishMockSpecRevision(
  projectNumber: string,
  sectionKey: string,
  revision = mockSpecRevision(projectNumber, sectionKey) + 1,
): number {
  mockSpecRevisions().set(mockSpecKey(projectNumber, sectionKey), revision);
  return revision;
}

const mockSpecRef = (projectNumber: string, sectionKey: string, revision: number) =>
  `mock-spec-${projectNumber}-${sectionKey}-r${revision}`;

export const mockSpecSource: CaSpecSource = {
  kind: "mock",
  async listCurrent(projectNumber) {
    const offers: CaSourceSpecSection[] = [];
    for (const s of MOCK_SPEC_SECTIONS) {
      const revision = mockSpecRevision(projectNumber, s.sectionKey);
      if (revision < 1) continue;
      offers.push({
        externalRef: mockSpecRef(projectNumber, s.sectionKey, revision),
        sectionKey: s.sectionKey,
        sectionNumber: s.sectionNumber,
        division: s.sectionKey.slice(0, 2),
        title: s.title,
        revision,
        revisionLabel: `Rev ${String(revision).padStart(2, "0")} — MOCK`,
        isLatestApproved: true,
        fileType: "pdf",
        fileName: `${s.sectionNumber} ${s.title}.pdf`,
      });
    }
    return offers;
  },
  async fetchFile(projectNumber, externalRef) {
    const section = MOCK_SPEC_SECTIONS.find((s) => externalRef.startsWith(`mock-spec-${projectNumber}-${s.sectionKey}-r`));
    if (!section) throw new Error(`No mock specification ${externalRef}.`);
    return {
      bytes: mockDrawingSetPdf(`${section.sectionNumber} ${section.title} (MOCK SPECIFICATION)`),
      contentType: "application/pdf",
      fileName: `${section.sectionNumber} ${section.title}.pdf`,
    };
  },
};

/**
 * The project's specification sections from the CA application's Document
 * Control (two service routes, see `ccrSpecPaths`): `listCurrent` is the
 * current revision of every section, `fetchFile` one revision's PDF, streamed.
 * A project the CA application does not have (404) has no sections. Other
 * failures are logged and become `CaNotConfiguredError`.
 */
export const caAppSpecSource: CaSpecSource = {
  kind: "ca-app",
  async listCurrent(projectNumber) {
    try {
      const response = await ccrGet(ccrSpecPaths.latest(projectNumber), "application/json");
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`CA application responded ${response.status}.`);
      return mapCcrSpecSections(await response.json());
    } catch (error) {
      unavailable("specification list", error, "The CA application's specifications could not be loaded.");
    }
  },
  async fetchFile(projectNumber, externalRef) {
    try {
      const response = await ccrGet(ccrSpecPaths.file(projectNumber, externalRef), "application/pdf");
      if (!response.ok || !response.body) throw new Error(`CA application responded ${response.status}.`);
      return { bytes: response.body, contentType: "application/pdf", fileName: `${externalRef}.pdf` };
    } catch (error) {
      unavailable("specification file", error, "A specification section could not be downloaded from the CA application.");
    }
  },
};

/** A simple, obviously-fake floor plan so the pin workflow can be exercised. */
function mockFloorPlanSvg(sheet: CaSourceDrawing): string {
  const rooms = [
    [40, 40, 300, 220, "CLASSROOM 101"],
    [340, 40, 300, 220, "CLASSROOM 102"],
    [640, 40, 320, 220, "LIBRARY"],
    [40, 340, 420, 240, "GYMNASIUM"],
    [460, 340, 220, 240, "MECH 110"],
    [680, 340, 280, 240, "ADMIN"],
  ] as const;
  const roomSvg = rooms
    .map(
      ([x, y, w, h, label]) =>
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#333" stroke-width="4"/>` +
        `<text x="${x + w / 2}" y="${y + h / 2}" font-family="Arial" font-size="22" text-anchor="middle" fill="#555">${label}</text>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="700" viewBox="0 0 1000 700">
<rect width="1000" height="700" fill="#f7f7f5"/>
${roomSvg}
<rect x="40" y="260" width="920" height="80" fill="#ecebe6" stroke="#333" stroke-width="2"/>
<text x="500" y="308" font-family="Arial" font-size="20" text-anchor="middle" fill="#777">CORRIDOR</text>
<text x="980" y="690" font-family="Arial" font-size="18" text-anchor="end" fill="#c8102e">MOCK DRAWING — ${sheet.sheetNumber ?? ""} ${sheet.title}</text>
</svg>`;
}

// ---------------------------------------------------------------------------
// Action items
// ---------------------------------------------------------------------------

/** MOCK team, offered on every linked project. Not real people. */
const MOCK_TEAM: CaTeamMember[] = [
  { name: "Sample Architect", email: "architect@example.com", role: "Arch", discipline: "Architecture" },
  { name: "Sample Coordinator", email: "coordinator@example.com", projectCoordinator: true, role: "PC", discipline: "Project Coordinator" },
  { name: "Sample Contractor", email: "contractor@example.com", role: "Contractor" },
  { name: "Sample Engineer", email: "engineer@example.com", role: "MP", discipline: "Mechanical / Plumbing" },
];

type MockCcrItem = CcrActionItemState & { title: string; comments: string };

declare global {
  var __caMockCcrActionItems: Map<string, MockCcrItem> | undefined;
}

const mockItems = () => (globalThis.__caMockCcrActionItems ??= new Map());

/**
 * MOCK stand-in for the CA application's Action Items module: memory only,
 * numbered like ccr. Nothing leaves the server.
 */
export const mockActionItemSink: CaActionItemSink & {
  /** Dev and tests: change an item as if someone had in the CA app. */
  change(projectNumber: string, fieldReportsId: string, patch: Partial<CcrActionItemState>): CcrActionItemState | null;
} = {
  kind: "mock",
  async save(projectNumber, fieldReportsId, item) {
    const key = `${projectNumber}/${fieldReportsId}`;
    const items = mockItems();
    const existing = items.get(key);
    const number = existing ? null : [...items.keys()].filter((k) => k.startsWith(`${projectNumber}/`)).length + 1;
    const state: MockCcrItem = {
      id: existing?.id ?? `mock-ai-${number}`,
      numberDisplay: existing?.numberDisplay ?? `AI-${String(number).padStart(3, "0")}`,
      status: statusFromCcr(item.status),
      assignees: [...item.assignees],
      dueDate: item.dueDate,
      updatedAt: new Date().toISOString(),
      title: item.title,
      comments: item.comments,
    };
    items.set(key, state);
    return { ok: true, state: { ...state } };
  },
  async get(projectNumber, fieldReportsId) {
    const item = mockItems().get(`${projectNumber}/${fieldReportsId}`);
    return item ? { ...item } : null;
  },
  async remove(projectNumber, fieldReportsId) {
    mockItems().delete(`${projectNumber}/${fieldReportsId}`);
  },
  async team() {
    return MOCK_TEAM.map((m) => ({ ...m }));
  },
  change(projectNumber, fieldReportsId, patch) {
    const key = `${projectNumber}/${fieldReportsId}`;
    const item = mockItems().get(key);
    if (!item) return null;
    const next = { ...item, ...patch, updatedAt: new Date().toISOString() };
    mockItems().set(key, next);
    return { ...next };
  },
};

/**
 * The CA application's Action Items module, through its service routes
 * (`src/lib/ca/ccrActionItems.ts`). A refusal (409) is a result; anything
 * else that is not a success throws, and the item is retried later.
 */
export const caAppActionItemSink: CaActionItemSink = {
  kind: "ca-app",
  async save(projectNumber, fieldReportsId, item) {
    const response = await ccrRequest(ccrActionItemPaths.item(projectNumber, fieldReportsId), {
      method: "PUT",
      accept: "application/json",
      json: item,
    });
    if (response.status === 409) {
      const body = (await response.json().catch(() => null)) as { message?: unknown; item?: unknown } | null;
      return {
        ok: false,
        message: typeof body?.message === "string" ? body.message.slice(0, 300) : "The CA application refused the change.",
        state: mapCcrActionItem(body?.item),
      };
    }
    if (!response.ok) throw new Error(`CA application responded ${response.status}.`);
    return { ok: true, state: mapCcrActionItem(await response.json()) };
  },
  async get(projectNumber, fieldReportsId) {
    const response = await ccrRequest(ccrActionItemPaths.item(projectNumber, fieldReportsId), {
      method: "GET",
      accept: "application/json",
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`CA application responded ${response.status}.`);
    return mapCcrActionItem(await response.json());
  },
  async remove(projectNumber, fieldReportsId, actor) {
    const response = await ccrRequest(ccrActionItemPaths.item(projectNumber, fieldReportsId), {
      method: "DELETE",
      accept: "application/json",
      json: { actor },
    });
    if (response.status === 404) return;
    if (!response.ok) throw new Error(`CA application responded ${response.status}.`);
  },
  async team(projectNumber) {
    try {
      const response = await ccrRequest(ccrActionItemPaths.team(projectNumber), {
        method: "GET",
        accept: "application/json",
      });
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`CA application responded ${response.status}.`);
      return mapCcrTeam(await response.json());
    } catch (error) {
      unavailable("team list", error);
    }
  },
};

// ---------------------------------------------------------------------------
// Directory (people search for action-item assignees)
// ---------------------------------------------------------------------------

/** MOCK directory: sample people only, searched like the real one. Not real people. */
const MOCK_DIRECTORY: CaTeamMember[] = [
  { name: "Sample Architect", email: "architect@example.com" },
  { name: "Sample Field Engineer", email: "field.engineer@example.com" },
  { name: "Sample Project Manager", email: "pm@example.com" },
  { name: "Sample Structural Engineer", email: "structural@example.com" },
  { name: "Sample Mechanical Engineer", email: "mechanical@example.com" },
];

export const mockDirectorySource: CaDirectorySource = {
  kind: "mock",
  async search(query) {
    return MOCK_DIRECTORY.filter((p) => personMatches(p, query))
      .slice(0, DIRECTORY_MAX_RESULTS)
      .map((p) => ({ ...p }));
  },
};

const GRAPH_USERS = "https://graph.microsoft.com/v1.0/users";
const DIRECTORY_TIMEOUT_MS = 8_000;
const DIRECTORY_UNAVAILABLE = "The directory could not be searched.";

/**
 * Microsoft Entra ID through Microsoft Graph, read by the app's own identity
 * (the App Service's managed identity; sign-in is SAML, so there is no user
 * token). It needs the `User.Read.All` Graph *application* permission,
 * granted with Graph PowerShell or the CLI (managed identities have no API
 * permissions blade). Without it Graph answers 403 and only the project team
 * and typed emails are offered.
 */
export const graphDirectorySource: CaDirectorySource = {
  kind: "graph",
  async search(query) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("Microsoft Graph did not answer in time.")), DIRECTORY_TIMEOUT_MS);
    try {
      const { token } = await azureCredential().getToken("https://graph.microsoft.com/.default");
      const response = await fetch(`${GRAPH_USERS}?${graphUserSearchParams(query)}`, {
        headers: { Authorization: `Bearer ${token}`, ConsistencyLevel: "eventual", Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Microsoft Graph responded ${response.status}: the app identity likely needs User.Read.All.`);
      }
      if (!response.ok) throw new Error(`Microsoft Graph responded ${response.status}.`);
      return mapGraphUsers(await response.json());
    } catch (error) {
      console.error("[CA] Directory search failed:", error instanceof Error ? error.message : error);
      throw new CaNotConfiguredError(DIRECTORY_UNAVAILABLE);
    } finally {
      clearTimeout(timer);
    }
  },
};
