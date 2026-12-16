# Parkhill Field Reports

A web-based field application for Parkhill engineers, with two experiences
behind one sign-in:

- **CA Field Reports** (`/field-reports`, the landing page): Construction
  Administration site visits. Capture photos (offline, onto floor-plan pins),
  write the Parkhill Field Observation Report, and issue it as an immutable,
  printable revision. See [CA Field Reports](#ca-field-reports).
- **CX Field Reports** (`/projects`): commissioning observations with AI
  diagnostics and exports, described below. Switch between the two with the
  "Field Reports ⌄" control in the header.

## CX Field Reports

A web-based commissioning field application for Parkhill engineers.

An engineer standing in a mechanical room records what they found, works
through the recommended diagnostic checks and the corrective actions they are prepared to
put their name to, and produces a professional field report — on a phone, in
the field, in one pass. Records are stored against the project they belong to
in Parkhill-controlled Azure services.

The workflow is deliberately engineer-led. The app suggests; the engineer
decides. Nothing reaches a report unless it has been explicitly selected, and
every suggestion can be reworded or replaced.

```
Project  →  Field Observation  →  Recommended Diagnostic Checks
                                       ↓
              Report Preview  ←  Suggested Corrective Actions
```

> **AI suggestions come from OpenAI.** Steps 2 and 3 call `gpt-5.5` from the
> server with the observation text and photos. See [AI
> suggestions](#ai-suggestions).

---

## Contents

- [CA Field Reports](#ca-field-reports)
- [Technologies](#technologies)
- [Azure setup](#azure-setup)
- [Authentication](#authentication)
- [Local development](#local-development)
- [Project structure](#project-structure)
- [How the data is stored](#how-the-data-is-stored)
- [AI suggestions](#ai-suggestions)
- [Deploying to Azure](#deploying-to-azure)
- [Design and branding](#design-and-branding)
- [Known follow-ups](#known-follow-ups)

---

## CA Field Reports

Construction Administration site visits: capture on site (with or without
signal), then write and issue the Parkhill **Field Observation Report**.
Built from `CA_plan.pdf` (navigation and workflow) and *Field Observation
Report – Template.html* (report format).

> **Status.** The front end, workflow, offline sync and API are complete and
> tested in **mock mode**. Projects and drawing sets are connected to the CA
> application (parkhill-ccr); running on real Cosmos/Blob is outstanding. See
> [Outstanding work for the backend owner](#outstanding-work-for-the-backend-owner)
> and [docs/ca-integration-contracts.md](docs/ca-integration-contracts.md).

### Navigation

```
Sign in ─▶ /field-reports  (CA projects)  ──▶  project: reports grouped by discipline
                │                                 Architecture · Civil · MP · Electrical · Structural
   "Field Reports ⌄" switcher                       └─ "New Report" ─▶ report (a draft at once)
                └─▶ /projects  (CX, unchanged)           ├─ Capture     floor plans + pins, this report's photos
                                                          ├─ Report      editor ▸ print / issued revisions
                                                          └─ Site Route  route from pins + photo times; Start Tracking (placeholder)
```

- Sign-in, the logo and the "Field Reports" heading land on CA. The chevron
  menu switches to CX Field Reports. CX URLs are unchanged.
- The header search (CA pages only) finds projects and reports (by number,
  author, discipline or project). Offline it searches what is on the device.
- A project opens on `/field-reports/{p}/reports`. Old `/capture` and `/route`
  links redirect there.
- Reports and their steps open on that page by query string:
  - `?report={id}` opens the Report step (the editor);
  - `&step=capture` / `&step=route` open the Capture and Site Route steps;
  - `&view=print` opens the printable draft;
  - `&rev={n}` opens an issued revision.

  This is what lets a report started offline open with no signal (see
  `src/lib/ca/routes.ts`). Steps switch with `history.pushState`, so the
  phone's back gesture walks them.

### Features

- **CA projects.** A separate list from CX. New projects are picked from the
  CA application (parkhill-ccr); when it cannot be reached, from VantagePoint.
  Projects already created here are listed greyed out ("Already created in
  Field Reports"). A project that is not listed can be entered by hand
  ("Project not listed?"), and the dialog opens on manual entry when no
  source answers. A hand-entered project is not linked to the CA application:
  no drawing set syncs or is offered for it (`isLinkedToCaApp`), and its
  drawings are uploaded. Mock mode offers labelled sample projects.
- **Reports by discipline.** A project's reports are grouped under
  Architecture, Civil, MP, Electrical and Structural (all the same report for
  now). Each group's **New Report** saves a draft on the device at once,
  with the discipline and the engineer's name, so leaving by accident loses
  nothing. Each row shows "Started by …" and when it was last edited.
- **Photos.** Take photo (phone camera), choose photos (library,
  multi-select), or rapid capture (in-app camera for a walk-through).
  - Photos are downscaled on the device to about 200–400 KB, and captions are
    editable.
  - Tap a photo to open it large. The pencil on it (**Edit**) opens the editor: draw
    red arrows on it, then drag an arrow to move it or its ends to resize and
    turn it. The editor fills the window; zoom with its buttons, the mouse
    wheel or a pinch, and drag beside an arrow to pan.
    The same opens from a photo in the report. Arrows are stored
    beside the photo (`markup`), so the original is never changed and they
    stay adjustable; they show and print over the photo wherever it appears.
    An issued revision keeps the arrows it was issued with.
  - The floor plan beside an observation in the report has the same pencil and
    editor. Its arrows belong to that report (`locationMarkup`); the drawing
    itself is never marked.
  - Photos taken in a report's Capture step belong to that report. Photos from
    before reports had steps belong to none and stay available to every
    report.
- **Sheet tabs (Capture).** A report's observations are grouped by sheet.
  - Each sheet the engineer works on (a floor level, say) is a tab with its
    pins and the report's photos at them, and a photo count. "+ Sheet" picks
    another sheet from the sheet search, which adds a tab.
  - The tabs are saved with the report (`content.captureSheets`, not
    printed). Sheets that hold the report's photos are always tabs.
  - A tab's × removes it after a warning. If the sheet has photos in this
    report, the engineer chooses: move them to Unsorted, or delete them.
    Pins stay on the drawing either way. The last tab can't be removed.
  - The sheet list shows the report's discipline's sheets
    (`REPORT_SHEET_DISCIPLINES` in `sheetDisciplines.ts`; unplaced sheets
    always show), with **See all sheets** for the rest. If the set has none
    of that discipline, every sheet is listed. A new report opens on a sheet
    of its own discipline when there is one.
  - The sheet last shown is remembered on the device, so reopening Capture
    shows it again.
  - Photos taken without a pin are listed under **Unsorted**. Opening one
    offers **Pin to…**, which files it under a pin on one of the report's
    sheets.
- **Floor plans and pins.**
  - Upload the project's drawing set as one PDF. It is stored with the
    project (Blob Storage in Azure), so every device sees it. Every page is
    listed as a sheet, `<sheet number> - <sheet name>`, read from its title
    block by AI (`CA_SHEET_NAMING`) and editable by engineers; edits are
    never overwritten by AI. Engineers add the floor plan they are on.
  - The drawing picker lists sheets under their discipline (General, Civil,
    Structural, Architectural, Plumbing, Mechanical, Mechanical & Plumbing,
    Electrical, Fire Alarm, …) and filters as the engineer types a sheet
    number or name (`a101` finds `A-101`). The discipline comes from the sheet
    number's prefix (US National CAD Standard, `src/lib/ca/sheetDisciplines.ts`),
    offline and instantly. Sheets with a prefix the table doesn't know are
    classified once per set by AI on the server (same `CA_SHEET_NAMING`
    switch), saved on the set sheet, and listed under Other until then.
  - The project's current drawing set in the CA application (its Document
    Control module) is offered under "From the CA application". **Import**
    stores it like an uploaded set, marked with its version ("v3 — 100% CD"),
    and that version shows as **Added** afterwards. A newer version is offered
    as a new import.
  - A sheet is rendered to an image on the device when added, so phones never
    parse PDFs on site.
  - The drawing viewer supports pinch, pan and zoom.
  - **Drop pin** places a pin with one tap. Each pin has a label, a note, and
    any number of photos, taken directly into it or added later.
  - **Voice typing** (the mic beside a pin's note) uses the browser's own
    speech recognition (Chrome on Android, Safari on iPhone and iPad;
    `src/lib/ca/dictation.ts`). Spoken text is added to the note, which saves
    like typed text. The mic is hidden where the browser has no recognizer
    and disabled offline; the keyboard's own dictation works either way.
  - Sheets can be marked superseded and are never deleted.
- **Site Route.**
  - Shows pins ordered by their first photo's time, joined by a dashed
    "order of stops" line, with a date filter.
  - **Start Tracking** is a disabled, clearly labelled placeholder. See
    [GPS and indoor positioning](#gps-and-indoor-positioning).
- **Reports, edited on the template itself.** The editor IS the Field
  Observation Report page: click any field to type, tap chips and
  distribution boxes to toggle, pick the status from the badge, and tap any
  photo box (or the project photo box) for **Take photo / Choose from device /
  Choose from project photos**. On phones the page reflows to the screen width
  while editing; the printed output is unchanged. Every template section is
  covered:
  - To / From / Project / Project No. / Date Visited / Time / % Complete;
  - project photo;
  - weather (icon, temperature and conditions, e.g. "102°F · Scattered
    clouds"; see below) and site conditions;
  - persons present, materials stored, client action items;
  - work summary and observation items (In Progress / Complete / Deficient /
    Corrected; description; unlimited photos with per-report captions; reorder);
  - comments and distribution.

  **Weather** fills from the US National Weather Service
  (`CA_WEATHER_SOURCE`) for the visit's date and time: tap **Fill from
  weather** and the device shares its location once, for that lookup only
  (nothing is stored but the weather text). A new draft fills itself when the
  browser already allows location. Both values stay editable, and the icon
  follows the conditions text. NWS covers the US and keeps about 7 days of
  history; otherwise the weather is typed in. Reports written before this keep
  their weather chips.

  Any deficient item adds the "Notice of Deficient Items". On the Report step,
  **Add to report** turns the photos from Capture that are not in the report
  yet into items, one per pin.
- **Print / PDF.**
  - A port of the template's structure and CSS (`src/components/ca/report/`).
  - Photos print in rows of two; a row never splits across pages; a single
    photo sits in the left column; no photos shows two empty "Photo" boxes;
    photos are never cropped.
  - Footer: "Page X of Y" and Date Issued (Chrome or Edge). Drafts are stamped
    "DRAFT — NOT ISSUED".
- **Issue and revisions.**
  - **Issue** freezes the reviewed version as an immutable revision: Rev 0
    first, then Rev 1, 2, …
  - Date Visited and Date Issued are separate. Date Issued is stamped by the
    server at issue time.
  - Editing an issued report starts the next revision, and earlier revisions
    stay viewable and printable exactly as issued.
  - Issue needs a connection, and is refused if a photo has not uploaded or
    the report changed on another device.

### Offline

Everything captured is saved on the device **first**, in IndexedDB database
`parkhill-ca-field-reports`, and synced later:

- **What's stored:** photos (with image bytes), pins, report drafts, cached
  project records and drawing sheets.
- **Sync** (`src/lib/ca/offline/syncEngine.ts`):
  - An outbox keyed `{kind}:{id}`, so a record is queued at most once.
  - Device-generated ids and idempotent PUTs mean no duplicates.
  - The newer edit wins.
  - Backoff runs from 5 s to 5 min.
  - A 401 pauses sync with "Sign in to sync".
  - Rejected records are marked failed, with tap-to-retry.
- **Triggers:** app start, signal returning, returning to the app, every edit,
  and a 15 s tick. Background Sync does not exist on iOS, so sync runs while
  the app is open.
- **Sync status pill** on the project list and in the project header: All
  synced / N waiting / Offline — N saved on this device / N failed — tap to
  retry / Sign in to sync. It counts every project on the device. Per-item
  badges show the same states.
- **Service worker** (`public/sw.js`, scope `/field-reports`, so CX is never
  affected; `next dev` registers `/sw.js?dev=1`):
  - Keeps CA screens loadable offline.
  - Pages are network-first with a 4 s timeout: on a weak signal a cached
    copy shows instead, and the late answer refreshes the cache. An
    unvisited page waits for the network, or falls back to the project list
    only when the network has failed.
  - Build assets (`/_next/static`) are cache-first in production (they are
    content-hashed), network-first in development.
  - Opening a project online also caches its reports page (which serves every
    report and step) and its scripts. At start-up (online, at most every 6
    hours) the five most recently opened projects are cached the same way.
  - Build assets that no cached page uses and that have not been used for 30
    days are removed, so the cache does not grow with every deployment.
  - **Updates:** a new worker installs and waits. "A new version is
    available — Reload" appears; Reload lets the last edit save and any
    upload finish, then swaps. `sw.js` is served `Cache-Control: no-cache`.
- **Storage:** a banner warns when the app uses more than 80% of the
  device's quota; a photo or report edit that fails because the device is
  full says so in words.
- **Sign-out clears the device** (`CaSignOutGuard`, on CA and CX pages): the
  IndexedDB database, the `ca-*` caches and the service worker are removed,
  so a shared tablet does not keep the last engineer's reports. If anything
  has not uploaded, it asks first: Sync, then sign out / Sign out and
  discard / Stay signed in.
- **Housekeeping:** synced photos older than 30 days are removed from the
  device. Unsynced photos are never removed.

#### No drawings and no signal

- **Floor plans added offline.** With no signal, Add drawing accepts a PDF
  or an image on the device (a photo or screenshot of a plan works). For a
  PDF, pick the page; its sheet number is read from the title block on the
  device (AI naming needs a connection), and "Add sheet and another page"
  adds several pages in one go. The page is rendered on the device, saved and
  queued as a `drawing` (`src/lib/ca/offline/drawingStore.ts`), and uploads
  as a standalone sheet before any pin on it. pdf.js is kept in the offline
  cache at start-up (`warmPdfJs`), so this works on a device that has opened
  CA online once since the last deployment.
- **Location points.** "Add Location Point" (Capture step, also on the "No
  floor plans yet" screen) opens the pin window without a drawing: room
  name, note (with voice typing) and photos. It is a pin with no
  `drawingId`/`x`/`y` and a required `reportId`. It becomes an observation
  like a pin does ("Room: note", with its photos), has no Photo Locations
  page or Site Route stop, and "Place on drawing" puts it on a sheet later,
  keeping its id, note and photos. Once placed, it stays placed. A new point
  closed while empty is discarded.

#### Installing on phones, tablets and laptops

CA is a web app that installs from the browser; there is no app store
build. Installing is recommended everywhere and **matters most on iPhone and
iPad**: Safari may clear a website's stored data after about 7 days without a
visit, which would lose anything not yet uploaded. Installed apps are exempt.

| Device | How |
|---|---|
| iPhone / iPad (any browser) | Share → **Add to Home Screen**. The app shows these steps in a banner. |
| Android (Chrome, Edge, Samsung Internet) | **Install app** in the app's banner, or the browser menu → Install app. |
| Windows / Mac laptop (Chrome, Edge) | **Install app** in the banner, or the install icon in the address bar. |

Data captured offline uploads the next time the app is **open** with a
signal (iOS has no background sync). The manifest's PNG icons and the
apple-touch-icon (`public/icons/`) are placeholders until an official square
Parkhill asset exists.

### Architecture

Same layering as CX:

```
component → src/services/ca/* → /api/ca/* (caRoute) → contracts (src/lib/ca/contracts.ts) → mock | Azure implementation
```

- **Wiring:** `src/repositories/ca/index.ts` picks each implementation from
  `src/lib/ca/config.ts`.
- **Errors:** compare CA errors with `isCaError(error, "Name")`, never
  `instanceof`. Repositories are cached on `globalThis`, and Next bundles each
  route separately.
- **Data model:** in `src/types/ca.ts`, documented in
  [docs/ca-integration-contracts.md](docs/ca-integration-contracts.md#6-data-model).
- **Cosmos:** four containers, all partitioned on `/projectNumber`: `caProjects`,
  `caCapture` (photos and pins), `caDrawings`, and `caReports` (reports,
  revisions, report counter).
- **Blob:** one private container, `ca-files`.

### Configuration and mock mode

The CA environment variables are blank placeholders in `.env.example` (none are
secrets). The full table is in
[docs/ca-integration-contracts.md](docs/ca-integration-contracts.md#2-configuration).

- `CA_DATA_MODE=mock` is the development default. Data lives in
  `.ca-dev-data/` (git-ignored) and files are served by `/api/ca/files/…`.
- A yellow **MOCK DATA** banner and **MOCK** tags are always visible in mock
  mode.
- `CA_DATA_MODE=azure` uses Cosmos and Blob through the app's managed identity.
  It never falls back to mock, and **production requires `CA_DATA_MODE` to be
  set**.
- `CA_PROJECT_SOURCE` (default `ca-app` in azure mode) and
  `CA_PROJECT_FALLBACK_SOURCE` (default `vantagepoint`) choose where New
  Project lists projects from. `ca-app` calls parkhill-ccr with an app-only
  token, which ccr must accept first (see
  [docs/ca-integration-contracts.md](docs/ca-integration-contracts.md) §5).
- `CA_DRAWING_SOURCE` (default `ca-app` in azure mode) chooses where Add
  Drawing offers drawing sets from: `ca-app` is the current set in ccr's
  Document Control, through the same app-only token. Uploading a set by hand
  always works.
- `CA_ACTION_ITEM_SINK` (default `ca-app` in azure mode, `mock` in mock mode)
  chooses where action items on projects linked to the CA app are mirrored:
  ccr's Action Items module, both ways (docs §5), or `none`.
- `CA_EMAIL_MODE` (default `log` in mock mode; in azure mode `smtp` when
  `SMTP_HOST` is set, else `none`) chooses how people newly assigned to an
  action item are emailed, in Parkhill's branded template (the CA app's).
  `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM`
  are the CA app's SMTP settings. Field Reports emails only for items that
  stay in Field Reports (hand-entered projects, or `CA_ACTION_ITEM_SINK=none`):
  the CA app emails the assignees of items mirrored to it. `log` writes the
  subject and recipients to the console and mails nobody.
- `CA_DIRECTORY_SOURCE` (default `graph` in azure mode, `mock` in mock mode)
  chooses where an action item's "Assigned to" field finds people as you type
  a name or email: `graph` searches Microsoft Entra ID (enabled member
  accounts, no guests) under the App Service's managed identity, which needs
  the **`User.Read.All`** Graph *application* permission (granted with Graph
  PowerShell or the CLI, like `ProfilePhoto.Read.All` for the header photo).
  Without it the search fails quietly and the field offers the project team
  and typed emails, as it does offline. Locally, `az login` searches with your
  own account. `none` turns the search off.
- `CA_WEATHER_SOURCE` (default `nws`, also in mock mode: weather is public,
  not project data) chooses where report weather comes from; tests use `mock`.

### Testing

| Command | Covers |
| --- | --- |
| `npm test` | 158 unit tests: config, validation, mock and Cosmos repositories (shared contract tests; Cosmos against an in-memory stand-in), offline sync (outbox, retries, no duplicates, auth pause, edits during upload), site route ordering, report layout, issuing and revisions |
| `npm run test:e2e` | 60 browser tests at phone (390×844) and desktop (1280×800) |

The browser tests cover:

- CX regression;
- the sign-in gate;
- CA navigation;
- capture, offline capture, reload and exactly-once sync;
- rapid capture;
- drawings (import, PDF page choice);
- pins, including offline pins;
- action items: flagged from the pin sheet or a photo group, tracked and closed on the Action Items tab;
- Site Route;
- reports grouped by discipline, drafts with their author, report steps;
- New Project fallback and greyed-out existing projects;
- nav search (and its absence on CX);
- the full report flow: from photos, through editing on the template and the print layout
  rules, to Rev 0 and Rev 1;
- the printed PDF's footer;
- a report started offline.

How the tests are isolated:

- They never touch Azure. CA runs in mock mode against `.ca-dev-data/e2e`, and
  CX `/api` calls are intercepted with fixtures.
- Sign-in is not bypassed in the app. The test fixture signs a session cookie
  with the local `SESSION_SECRET`.

`next start` prints a warning about `output: "standalone"` during the browser
tests. It is harmless for testing.

### GPS and indoor positioning

Summary of [docs/ca-positioning-research.md](docs/ca-positioning-research.md):

- GPS is not reliable indoors: often 10–50 m off, with no floor level.
- Web apps cannot track location in the background or with the screen off.
- Accurate indoor options (Wi-Fi RTT, BLE beacons, UWB, AR) need a native app
  and/or hardware on site.
- The route today is therefore rebuilt from pins and photo times, and
  **Start Tracking is a placeholder** until a positioning approach is chosen.

### Known limitations

- **Untested on real hardware:** iPhone Safari and Android Chrome were not
  tested on real devices. The tests use Chromium at phone size with a fake
  camera.
- **iOS storage:** iOS Safari may clear site data after weeks of non-use
  unless the app is added to the Home Screen. Recommend **Add to Home
  Screen**.
- **Shared devices:** unsynced captures stay on the device after sign-out.
- **Printing:** the footer and page numbers print in Chrome and Edge only (the
  template relies on page margin boxes). Issued revisions need a connection
  to view; drafts preview offline.
- **Online-only actions:** adding a drawing and issuing a report need a
  connection.
- **Conflicts:** concurrent edits to the same draft from two devices: the
  newer edit wins as a whole; changes are not merged.
- **Voice typing needs a signal** on most devices: the browser sends the
  audio to its dictation service (Google or Apple), not to this app. It needs
  HTTPS and the user's microphone permission.
- **Rapid capture** is not offered inside the pin sheet. Take photo and Choose
  photos are.
- **No UI yet** for moving pins or renaming drawings. Renaming is possible
  through the API.
- **Placeholder home-screen icon** (`public/ca-app-icon.svg`): replace it with
  an official square Parkhill icon.

### Outstanding work for the backend owner

Details and the exact contracts are in
[docs/ca-integration-contracts.md](docs/ca-integration-contracts.md).

- [ ] Provision the Cosmos containers `caProjects`, `caCapture`, `caDrawings`
      and `caReports` (all partitioned on `/projectNumber`), plus the Blob
      container `ca-files`. Confirm the app identity's roles cover them.
- [ ] Add a Blob **CORS** rule allowing `GET` from the app origin. It is needed
      for offline caching of drawing sheets and for reading drawing-set PDFs
      (allow the `Range` header and expose `Accept-Ranges`, `Content-Range`
      and `Content-Length` so pdf.js can fetch only the pages it needs).
- [ ] Run `CA_DATA_MODE=azure` against a **non-production** account and
      verify the flows in the contracts doc. The Cosmos and Blob
      implementations have not run against real services yet.
- [ ] Set `CA_DATA_MODE=azure` and the source settings in App Service.
- [ ] Set `CA_APP_API_BASE_URL` and `CA_APP_API_SCOPE` in App Service, once
      parkhill-ccr is deployed with service-caller auth and its
      `document-control` container (see the contracts doc §5).
- [ ] Settle the remaining [open questions](docs/ca-integration-contracts.md#7-open-questions).
- [ ] Decide retention for issued revisions and photos, whether reports are
      written back to the CA app, and whether server-side PDF is needed.

---

## Technologies

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router) — front end and API in one deployable |
| UI | React 19, TypeScript, Chakra UI v3 |
| State | React Context for the in-progress observation, mirrored to `sessionStorage` |
| Backend | Next.js route handlers under `src/app/api` |
| Database | Azure Cosmos DB (NoSQL API) |
| File storage | Azure Blob Storage (private container) |
| Azure auth | Managed identity via `DefaultAzureCredential` — no keys, no connection strings |
| Sign-in | SAML 2.0 against Microsoft Entra ID, restricted to Parkhill staff |
| Hosting | Azure App Service (Linux, Node), `output: "standalone"` |
| CA offline | IndexedDB (`idb`), a service worker (`public/sw.js`), web app manifest |
| CA drawings | `pdfjs-dist` (PDF page → sheet image, in the browser), `react-zoom-pan-pinch` |
| Tests | Vitest + `fake-indexeddb` (unit), Playwright (browser and PDF) |

There are no proprietary or platform-specific dependencies. The repository is
a standard Next.js application that any Node 20+ environment can build and run.

---

## Azure setup

This build has **no offline or in-memory mode**: the app needs a real Cosmos DB
and Blob Storage account to start. The three subsections below are all
required.

### 1. Resources

| Resource | Setting |
| --- | --- |
| Cosmos DB account | **NoSQL** API. Serverless capacity suits this workload. |
| Cosmos database | `parkhillcxfield` |
| Cosmos container | `projects` — partition key `/projectNumber` |
| Cosmos container | `observations` — partition key `/projectNumber` |
| Storage container | `field-photos` — public access level **Private** |

Names other than the account names are configurable; see
[`.env.example`](.env.example).

### 2. Role assignments

Assign these to **both** the App Service's system-assigned managed identity
*and* to your own user account, so the app works in Azure and locally.

| Scope | Role | Needed for |
| --- | --- | --- |
| Cosmos DB account | Cosmos DB Built-in Data Contributor | reading and writing documents |
| Storage account | Storage Blob Data Contributor | reading and writing photo blobs |
| Storage account | Storage Blob Delegator | signing the short-lived photo URLs |

Two things that commonly cost an afternoon:

**Cosmos data-plane roles cannot be assigned from the portal's IAM blade.**
That blade grants control-plane roles only. Use the CLI:

```bash
az cosmosdb sql role assignment create \
  --account-name <cosmos-account> \
  --resource-group <resource-group> \
  --scope "/" \
  --principal-id <object-id-of-user-or-managed-identity> \
  --role-definition-id 00000000-0000-0000-0000-000000000002
```

**Storage Blob Delegator is a separate role from Storage Blob Data
Contributor.** Without it, `getUserDelegationKey()` fails and photos will not
render in reports even though uploads succeed. If your policy will not allow
that role, the alternative is to stream blobs through a route handler instead
of issuing signed URLs — a change confined to
[`src/lib/azure/blob.ts`](src/lib/azure/blob.ts) and the `photos/sas` route.

### 3. Configuration

Copy [`.env.example`](.env.example) to `.env.local` and fill in the two
endpoints. Every variable is an endpoint or a resource name — **none of them
are secrets**, which is the point of using a managed identity. In Azure, set
the same variables as App Service application settings.

---

## Local development

**Prerequisites:** Node 20.9 or newer (24.x recommended), and the Azure CLI.

```bash
# One time: sign in so DefaultAzureCredential has a local credential source.
# Without this, every Cosmos and Blob call fails.
winget install --exact --id Microsoft.AzureCLI   # Windows
az login

# Then:
npm install
cp .env.example .env.local      # and fill it in
npm run dev
```

Sign-in also has to be configured before the app is usable, because `/` is a
sign-in page and everything else is behind it — see
[Authentication](#authentication). At minimum you need `SESSION_SECRET`,
`APP_BASE_URL`, `PARKHILL_TENANT_ID`, `SAML_ENTRY_POINT` and `SAML_IDP_CERT`.

Open <http://localhost:3000>. Available scripts:

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server with hot reload |
| `npm run build` | Production build (`.next/standalone`) |
| `npm start` | Serve a production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Unit tests (Vitest, `tests/unit`) |
| `npm run test:watch` | Unit tests in watch mode |
| `npm run test:e2e` | Browser tests (Playwright, `tests/e2e`): builds, then runs against `next start` on port 3100 at phone and desktop sizes. `E2E_DEV=1 npm run test:e2e` uses the dev server instead. First run: `npx playwright install chromium` |

If the app starts but every page errors, read the message: a missing
environment variable is reported by name, with a pointer back to this section.

### If Azure calls fail locally with "CredentialUnavailableError"

`DefaultAzureCredential` reaches the Azure CLI by *executing* `az`, so being
signed in is not sufficient - the Node process must be able to find the
executable on its `PATH`. A dev server started before the CLI was installed
(or from an editor launched before then) inherits the old `PATH` and fails
with:

```
CredentialUnavailableError: Azure CLI could not be found.
```

Restart the dev server from a shell where `az --version` works. On Windows,
opening a new terminal inside an already-running VS Code is not enough - VS
Code hands each terminal its own stale environment, so quit and reopen it.

This affects local development only. In Azure, `ManagedIdentityCredential`
answers through IMDS before the CLI is ever attempted.

### Cosmos role assignments take a few minutes

After granting **Cosmos DB Built-in Data Contributor**, expect several minutes
of `403 ... does not have required RBAC permissions` before it settles, and
expect it to be *intermittent* while it propagates - Cosmos evaluates the
assignment per region, so some requests succeed while others still fail. It is
not a sign that the assignment was wrong; verify it with:

```bash
az cosmosdb sql role assignment list --account-name <account> --resource-group <rg> -o table
```

---

## Project structure

```
src/
  proxy.ts                 The access gate in front of every route
  app/                     Routes (App Router). Pages and API in one tree.
    layout.tsx             Root layout: providers, fonts, viewport
    providers.tsx          Chakra provider
    page.tsx               The sign-in page (public)
    manifest.ts            Home-screen app manifest (CA)
    (app)/                 Everything behind sign-in
      layout.tsx           Adds the application header
      field-reports/       CA Field Reports (see "CA Field Reports")
      projects/            Project list, project detail
        [projectNumber]/
          observations/
            new/           The four-step workflow, one route per step
            [observationId]/  A saved report
    api/                   Server-side route handlers
      saml/                login, acs, logout, metadata
  components/              Reusable components
  context/                 ObservationDraftContext — the in-progress record
  hooks/                   useStepGuard, usePhotoUrls
  lib/                     Utilities, validation, Azure clients
    auth/                  SAML provider, session, access rules (server-only)
    azure/                 Cosmos, Blob and credential setup (server-only)
  repositories/            All Cosmos access (server-only)
  services/                The client's only door to the server
  theme/                   Design tokens — the one place brand colour is set
  types/                   Shared types across client and server (CA: types/ca.ts)
public/sw.js               CA offline service worker (scope /field-reports)
tests/unit, tests/e2e      Vitest and Playwright tests
docs/                      CA integration contracts and positioning research
```

CA code sits beside CX code in `ca/` subfolders (`components/ca`, `hooks/ca`,
`lib/ca`, `repositories/ca`, `services/ca`, `app/api/ca`), so the two never
import each other's internals.

The `(app)` folder is a route group: it adds the header to everything inside
it without appearing in URLs, so `/projects` stays `/projects` while the
sign-in page renders without application chrome.

Three conventions worth preserving:

- **Access control lives only in `src/proxy.ts`.** Routes are protected unless
  explicitly listed as public there. That is the only arrangement that stays
  correct when someone adds a route later and forgets to think about auth — so
  resist adding per-page checks alongside it. The public API paths under
  `/api/ca/integrations/ccr/` (`drawing-sets`, `specifications`,
  `action-items`) are service-to-service calls from the CA application and
  verify its Entra app-only token themselves.

- **Components never call `fetch`.** Every network call goes through
  `src/services`, so error handling is uniform and the API surface is visible
  in one folder.
- **Components never touch Azure.** Route handlers call `src/repositories`,
  which own all database access. `src/lib/azure` and `src/repositories` import
  `server-only`, so an accidental import from client code fails the build
  rather than leaking at runtime.

> **A note for reviewers holding the original specification.** That document
> described a React SPA with `src/pages/` and a future FastAPI backend. This is
> a Next.js app, so `src/pages/` became `src/app/` route segments (page-level
> components still live apart from reusable ones), and the FastAPI tier became
> route handlers in this repository. The guarantee that mattered is unchanged:
> **the browser never calls a model provider and never sees a credential.**

### How state flows through the workflow

Each of the four steps is a real route rather than a step counter in component
state. On a phone the browser's back gesture is the primary way people
navigate, and with a counter "back" leaves the app and destroys the engineer's
field notes; with routes it walks the wizard.

The draft lives in `ObservationDraftContext`, mounted in the wizard's layout —
which client-side navigation does not remount, so Step 1's data is still in
memory at Step 4. It is also mirrored to `sessionStorage`, so a backgrounded
tab or an accidental reload does not lose work.

Nothing is written to Cosmos until **Save** on Step 4. Photos are the
exception: they upload as soon as they are chosen, because a dead battery
should not cost the engineer their pictures.

---

## How the data is stored

### Projects (`projects` container)

```json
{
  "id": "24-1057",
  "projectNumber": "24-1057",
  "name": "Midland ISD Natatorium",
  "createdAt": "2026-09-02T14:33:00.000Z",
  "createdBy": "tbalderas@parkhill.com",
  "updatedAt": "2026-09-02T14:33:00.000Z"
}
```

`id` is set equal to `projectNumber`. Because the id and the partition key are
then identical, every project lookup is a point read — the cheapest operation
Cosmos offers — and uniqueness of project numbers is enforced by the database
rather than by an application check that could race.

### Observations (`observations` container)

Partitioned on `/projectNumber`, so "every observation for this project" is a
single-partition query. That is the app's dominant read, and the reason for
the partition key.

Only the causes and corrective actions the engineer **selected** are stored.
The rejected suggestions are not part of the record — what matters is the
determination, not the list it came from.

### Photos (`field-photos` container)

```
field-photos/{projectNumber}/{observationId}/{photoId}.jpg
```

The container is private. Photos are uploaded through the app server, and the
report reads them back through user-delegation SAS URLs valid for about fifteen
minutes, so image bytes are fetched straight from Blob Storage without the
container ever being publicly readable.

Every photo is downscaled to a 1600px long edge and re-encoded as JPEG **in the
browser, before upload**. A phone photo is 3–5 MB; the stored version is
typically 200–400 KB. On field LTE that is the difference between an upload
that works and one that does not, and it is also what makes reports fast to
open later.

Because the project number is used as a Cosmos id, a Cosmos partition key
*and* a blob path segment, it is validated once against a single pattern in
[`src/lib/validation.ts`](src/lib/validation.ts) before it can reach either
store.

---

## AI suggestions

Steps 2 and 3 are generated by OpenAI from the server. The whole integration is
[`src/lib/ai/suggestions.ts`](src/lib/ai/suggestions.ts), called by
[`src/app/api/failure-causes/route.ts`](src/app/api/failure-causes/route.ts) and
[`src/app/api/corrective-actions/route.ts`](src/app/api/corrective-actions/route.ts).

| Step | The prompt is built from |
| --- | --- |
| Recommended diagnostic checks | Equipment, System, Location, Activity / Test, the Observation / What Was Found text, and the photos |
| Suggested corrective actions | the same, plus every selected cause — including ones the engineer added |

- **Photos** are sent as blob paths from the browser. The server checks they
  belong to the project, reads up to six from Blob Storage with its managed
  identity, and sends them to OpenAI inline. No link to a private photo is
  given to a third party.
- **Output** is constrained to a JSON schema, so the model always returns a
  plain list of suggestions. Nothing is pre-selected.

| Setting | |
| --- | --- |
| `OPENAI_API_KEY` | Required. Locally in `.env`; in Azure as an App Service application setting (or a Key Vault reference). |
| `OPENAI_MODEL` | Optional, defaults to `gpt-5.5`. Must be a vision-capable model. |

**Rules that must not be relaxed:**

- Never call a model provider from browser code.
- Never put a credential in a `NEXT_PUBLIC_*` variable — that prefix ships the
  value to the browser.
- Keep the credential out of the repository.

When a request fails, the browser shows a generic message and the server log
has OpenAI's own explanation (invalid key, unknown model, quota exceeded).

---

## Deploying to Azure

The included workflow —
[`.github/workflows/azure-appservice.yml`](.github/workflows/azure-appservice.yml)
— builds, lints, type-checks and deploys to App Service on every push to
`main`. It needs:

- Repository **variable** `AZURE_WEBAPP_NAME`
- Repository **secrets** `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and
  `AZURE_SUBSCRIPTION_ID` for the OIDC deploy identity that App Service →
  Deployment Center creates. No publish profile is needed.

And on the App Service itself, one time:

- **Startup command:** `node server.js`
- **Application settings:** the variables from `.env.example`, including
  `SESSION_SECRET` and the SAML values. `APP_BASE_URL` must be the real public
  URL and must match what is registered in Entra, or sign-in will fail with an
  audience mismatch.
- **Identity → System assigned → On**, with the three roles from
  [Azure setup](#azure-setup) assigned to that identity
- **HTTPS only → On.** The session cookie is marked `Secure` in production, so
  it will not be sent over plain HTTP.

The build uses `output: "standalone"`, which emits a self-contained server that
does not need `node_modules` at runtime. The workflow copies `public/` and
`.next/static/` into the package — the standalone output excludes them by
design, and omitting that step produces an app that starts but renders
unstyled.

The OIDC login is only used to upload the build. At runtime the app holds
no Azure credentials of its own; it uses its managed identity.

---

## Authentication

Sign-in is **SAML 2.0 against Microsoft Entra ID**, implemented in this
repository as its own service provider. `/` is a sign-in page; everything else
requires a session.

### Who can sign in

Three rules, all enforced in
[`src/lib/auth/authorize.ts`](src/lib/auth/authorize.ts):

1. **The assertion must come from the Parkhill tenant** — the `tenantid` claim
   must equal `PARKHILL_TENANT_ID`.
2. **Guest accounts are rejected.** Entra stamps `#EXT#` into the user
   principal name of every B2B guest. This matters because a guest genuinely
   *is* in the Parkhill tenant, so a tenant check alone does not mean "Parkhill
   staff" — contractors and vendors invited into the directory would otherwise
   pass.
3. **Optionally, an email-domain allow-list** via
   `SAML_ALLOWED_EMAIL_DOMAINS`, for tenants hosting more than one
   organisation's staff. Leave it blank to allow any non-guest tenant member.

If `PARKHILL_TENANT_ID` is not set, the app refuses *everyone* rather than
letting everyone in — misconfiguration fails closed.

### How the flow works

```
/                          sign-in page
  → GET  /api/saml/login   builds an AuthnRequest, redirects to Entra
  → (Entra authenticates the user)
  → POST /api/saml/acs     validates the assertion, issues a session cookie
  → /field-reports         (CA, the default; or the page the user was trying to reach)
```

The Assertion Consumer Service performs four checks in order, and nothing is
trusted until all four pass:

| Check | Guards against |
| --- | --- |
| RelayState signature | a sign-in this app did not start |
| XML signature, audience, issuer, validity window | forged or borrowed assertions |
| `InResponseTo` matches the request we issued | an assertion replayed into a different login |
| Tenant and guest rules | the wrong people |

The session is a signed JWT in an HttpOnly cookie, valid for 10 hours. It is
deliberately **stateless**, so there is no session store to run and it keeps
working when App Service scales out to more than one instance.

Two notes on why the code looks the way it does:

- **`InResponseTo` is checked by this app, not by node-saml.** node-saml's own
  check needs a shared cache of issued request ids, and its bundled in-memory
  cache is documented as unsuitable once more than one instance is running.
  Instead the login route signs the request id into `RelayState`, which the
  identity provider echoes back untouched.
- **`RelayState` is used rather than a temporary cookie.** Entra returns the
  user by cross-site POST, and a `SameSite=Lax` cookie is withheld on exactly
  that request. `SameSite=None` would work but requires HTTPS, which would make
  local development impossible.

### Registering the enterprise application

Create it as a **non-gallery enterprise application** — not an app
registration. The SAML single-sign-on screen only exists on enterprise
applications; an app registration gives you OIDC/OAuth only, and its
"Single sign-on" page will not offer SAML.

At <https://entra.microsoft.com> → **Entra ID** → **Enterprise apps** →
**All applications** → **New application** → **Create your own application** →
name it → choose **Integrate any other application you don't find in the
gallery (Non-gallery)** → **Create**. Then **Manage → Single sign-on → SAML**.

**It must stay single-tenant.** Microsoft's documentation states that SAML SSO
is only configurable on single-tenant applications — on a multi-tenant app the
SAML options are greyed out. Single-tenant is also what restricts sign-in to
Parkhill, so this is the right setting for two independent reasons.

A SAML app needs **no client secret** — the trust is the signing certificate,
not a shared secret.

The app publishes its own SP metadata, so rather than transcribing values by
hand, upload **`https://<your-app>/api/saml/metadata`**. That is the step in
SAML setup that most often gets typed wrong and surfaces as an opaque failure
hours later. If entering manually:

| Entra field | Value |
| --- | --- |
| Identifier (Entity ID) | `https://<your-app>/api/saml/metadata` |
| Reply URL (ACS) | `https://<your-app>/api/saml/acs` |
| Sign on URL | `https://<your-app>/` |
| Logout URL | `https://<your-app>/api/saml/logout` |

**Claims:** no claim configuration is needed. Entra includes
`http://schemas.microsoft.com/identity/claims/tenantid` and
`.../objectidentifier` in every SAML assertion automatically, along with the
default `name`, `emailaddress`, `givenname` and `surname` claims — which is
everything the access rules and the session need. (`displayname` is *not* a
default SAML claim; the app falls back to given name + surname, then to the
UPN, so there is nothing to add.)

**Name ID format:** leave it alone. The app requests no `NameIDPolicy`, so
Entra issues whatever the application is configured for and the app accepts it
— identity comes from the UPN claim, not from NameID. Set `SAML_NAMEID_FORMAT`
only if IT requires a specific format.

Then set the variables from [`.env.example`](.env.example): `SAML_ENTRY_POINT`,
`SAML_LOGOUT_URL`, `SAML_IDP_ISSUER` and `SAML_IDP_CERT` come from the "Set up"
panel and the federation metadata; `PARKHILL_TENANT_ID` is the directory id;
`APP_BASE_URL` must match the URLs registered above exactly.

`SESSION_SECRET` is the one real secret in the application. Generate it with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Store it as an App Service application setting or in Key Vault. Changing it
signs everyone out.

### Tightening access to a security group

If access should be limited to a named group rather than to all staff, add the
`groups` claim to the SAML token configuration in Entra and extend
`authorizeProfile` in `src/lib/auth/authorize.ts` to require the group id.
Access is then managed in Entra rather than in code.

### Locally

Local sign-in needs an Entra application whose reply URL points at
`http://localhost:3000/api/saml/acs`. The usual arrangement is a second,
non-production enterprise application for development. Note that the session
cookie is only marked `Secure` in production, so plain HTTP works in dev.

---

## Design and branding

The interface is a white document on white chrome, with a single red accent,
thin grey rules, and near-black text — a professional engineering tool, not a
generic web application. It is deliberately light-mode only.

### Replacing the logo

Replace [`public/parkhill-logo.svg`](public/parkhill-logo.svg) with the
official asset, keeping the file name. Both the application header and the
report reference that one path and size it by height with automatic width, so
any aspect ratio works. If the official asset is a PNG, add it as
`parkhill-logo.png` and update the single `LOGO_SRC` constant in
`src/components/AppHeader.tsx`.

### Replacing the brand red

The red currently in the theme is a **placeholder**. Edit the `brand` colour
scale in [`src/theme/index.ts`](src/theme/index.ts) — it is the only place in
the repository where a brand colour is written, and everything else refers to
it through tokens.

### Mobile behaviour

The phone experience is intentional rather than a shrunken desktop page:

- Layouts use `100dvh`, so the iOS keyboard shrinking the viewport does not
  clip content.
- Form controls are pinned to a 16px minimum on small screens. Below that, iOS
  Safari force-zooms the viewport on focus and never zooms back out.
- Step navigation buttons sit inline at the end of the content, never in a
  fixed bottom bar — a fixed bar sits underneath the keyboard, covering the
  field being typed into.
- Causes and corrective actions are selected with full-width cards, so the tap
  target is the whole row rather than a 16px checkbox.
- Pinch-zoom is left enabled; engineers use it on field photos.

### Printing

(CA reports have their own template-faithful print layout; see
[CA Field Reports](#ca-field-reports).) The CX report carries a print stylesheet, so **Print → Save as PDF** produces a
usable document today. Application chrome is stripped, page margins are set,
and photos and observation blocks are kept from splitting across pages. Proper
server-side PDF generation is a follow-up, not a prerequisite.

---

## Known follow-ups

Deliberately not in this build:

- **PDF export.** Browser Print-to-PDF works now; server-side generation would
  give consistent output and a filename convention.
- **Deleting a saved observation.** Records can be created and edited, but
  not deleted. Edits are last-write-wins: two people saving the same
  observation at once will overwrite each other.
- **Orphaned blob cleanup.** Photos upload as soon as they are chosen, so
  abandoning a draft leaves unreferenced blobs. They are neatly foldered by
  project and observation, so a scheduled job can reconcile them against the
  `observations` container.

Operational, worth putting in a calendar:

- **The Entra signing certificate expires.** Entra issues SAML signing
  certificates with a three-year life and will email the notification address
  on the enterprise application before expiry. When it rolls, update
  `SAML_IDP_CERT`. If it lapses, every sign-in fails at once with "The sign-in
  response could not be verified" — this is the standing maintenance cost of
  SAML rather than OIDC, where key rollover is automatic.
- **Access is currently "any non-guest Parkhill account".** If it should be a
  named group instead, see
  [Tightening access to a security group](#tightening-access-to-a-security-group).

Toolchain notes:

- **Turbopack is disabled.** `dev` and `build` pass `--webpack`, because
  Chakra UI's own Next.js guide reports that Turbopack hydrates Emotion CSS
  incorrectly. Drop the flags once that guidance changes.
- **Chakra UI is pinned to 3.37.0**, which contains a known SSR bug (chakra-ui
  issue #10952) where identical styles can be assigned two different class
  names, producing occasional class-name-only hydration warnings. The fix
  merged shortly after 3.37.0 was published; move to the next release when it
  is available.
- **TypeScript is pinned to ~5.9.** TypeScript 7 (the native compiler) is
  available and is a straightforward upgrade to evaluate later; 5.9 was chosen
  for maximum compatibility with the surrounding tooling.
