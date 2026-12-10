import "server-only";

/**
 * CA Field Reports configuration.
 *
 * Kept apart from `src/lib/env.ts` (the CX configuration) so CA settings can
 * evolve without touching CX. Same pattern: read lazily, validated on first
 * use, and a bad value produces a sentence naming the variable.
 *
 * Mode switches:
 *
 * | Variable            | Values                        | Default                                  |
 * | ------------------- | ----------------------------- | ---------------------------------------- |
 * | `CA_DATA_MODE`      | `mock` · `azure`              | `mock` in development; REQUIRED in production |
 * | `CA_PROJECT_SOURCE` | `mock` · `vantagepoint` · `ca-app` · `none` | `mock` in mock mode, else `ca-app` |
 * | `CA_PROJECT_FALLBACK_SOURCE` | `vantagepoint` · `mock` · `none` | `none` in mock mode, else `vantagepoint` |
 * | `CA_DRAWING_SOURCE` | `mock` · `ca-app` · `none`    | `mock` in mock mode, else `ca-app`       |
 * | `CA_ACTION_ITEM_SINK` | `mock` · `ca-app` · `none`  | `mock` in mock mode, else `ca-app`       |
 * | `CA_SHEET_NAMING`   | `openai` · `mock` · `none`    | `openai` when `OPENAI_API_KEY` is set, else `none` |
 * | `CA_WEATHER_SOURCE` | `nws` · `mock` · `none`       | `nws`                                    |
 * | `CA_DIRECTORY_SOURCE` | `graph` · `mock` · `none`   | `mock` in mock mode, else `graph`        |
 * | `CA_EMAIL_MODE`     | `smtp` · `log` · `none`       | `log` in mock mode, else `smtp` when `SMTP_HOST` is set, else `none` |
 *
 * `azure` mode never falls back to mock data. If Azure is misconfigured the
 * request fails with a message naming the missing variable, exactly as CX
 * does - a silent fallback would let someone file a real report into a
 * throwaway store.
 */

export type CaDataMode = "mock" | "azure";
export type CaProjectSourceMode = "mock" | "vantagepoint" | "ca-app" | "none";
export type CaProjectFallbackMode = "vantagepoint" | "mock" | "none";
export type CaDrawingSourceMode = "mock" | "ca-app" | "none";
export type CaActionItemSinkMode = "mock" | "ca-app" | "none";
export type CaSheetNamingMode = "openai" | "mock" | "none";
export type CaWeatherSourceMode = "nws" | "mock" | "none";
export type CaDirectorySourceMode = "graph" | "mock" | "none";
export type CaEmailMode = "smtp" | "log" | "none";

function readEnum<T extends string>(
  name: string,
  allowed: readonly T[],
  fallback: () => T,
): T {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback();
  if ((allowed as readonly string[]).includes(raw)) return raw as T;
  throw new Error(
    `Invalid ${name}=${JSON.stringify(raw)}. Expected one of: ${allowed.join(", ")}. ` +
      `See the "CA Field Reports" section of the README.`,
  );
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. ` +
        `See the "CA Field Reports" section of the README.`,
    );
  }
  return value;
}

function optional(name: string, fallback: string): string {
  return process.env[name]?.trim() || fallback;
}

export const caConfig = {
  get dataMode(): CaDataMode {
    return readEnum<CaDataMode>("CA_DATA_MODE", ["mock", "azure"], () => {
      if (process.env.NODE_ENV === "production") {
        // Fail closed: production must say which store it means.
        throw new Error(
          "Missing required environment variable CA_DATA_MODE. Set it to " +
            '"azure" (or "mock" for a demo deployment). See the "CA Field ' +
            'Reports" section of the README.',
        );
      }
      return "mock";
    });
  },

  /** Where New Project lists projects from. The CA application is the primary source. */
  get projectSource(): CaProjectSourceMode {
    return readEnum<CaProjectSourceMode>(
      "CA_PROJECT_SOURCE",
      ["mock", "vantagepoint", "ca-app", "none"],
      () => (this.dataMode === "mock" ? "mock" : "ca-app"),
    );
  },

  /** Used when the project source cannot be reached (VantagePoint by default in Azure). */
  get projectFallbackSource(): CaProjectFallbackMode {
    return readEnum<CaProjectFallbackMode>(
      "CA_PROJECT_FALLBACK_SOURCE",
      ["vantagepoint", "mock", "none"],
      () => (this.dataMode === "mock" ? "none" : "vantagepoint"),
    );
  },

  get drawingSource(): CaDrawingSourceMode {
    return readEnum<CaDrawingSourceMode>(
      "CA_DRAWING_SOURCE",
      ["mock", "ca-app", "none"],
      () => (this.dataMode === "mock" ? "mock" : "ca-app"),
    );
  },

  /**
   * Where action items on CA-app-linked projects are mirrored: the CA
   * application's Action Items module, a MOCK stand-in (memory only), or
   * nowhere (action items stay in Field Reports).
   */
  get actionItemSink(): CaActionItemSinkMode {
    return readEnum<CaActionItemSinkMode>(
      "CA_ACTION_ITEM_SINK",
      ["mock", "ca-app", "none"],
      () => (this.dataMode === "mock" ? "mock" : "ca-app"),
    );
  },

  /**
   * How drawing-set sheets are named: by OpenAI from their title blocks, by a
   * deterministic MOCK reader (tests; nothing leaves the server), or not at
   * all (engineers name sheets by hand).
   */
  get sheetNaming(): CaSheetNamingMode {
    return readEnum<CaSheetNamingMode>("CA_SHEET_NAMING", ["openai", "mock", "none"], () =>
      process.env.OPENAI_API_KEY ? "openai" : "none",
    );
  },

  /**
   * Where the report's weather comes from: the US National Weather Service
   * (api.weather.gov: free, no key, public-domain data), a fixed MOCK reading
   * (tests; nothing leaves the server), or nowhere (typed by hand). NWS is
   * the default even in mock data mode: weather is public, not project data.
   */
  get weatherSource(): CaWeatherSourceMode {
    return readEnum<CaWeatherSourceMode>("CA_WEATHER_SOURCE", ["nws", "mock", "none"], () => "nws");
  },

  /**
   * Who can be found when assigning an action item: the organisation's
   * directory (Microsoft Entra ID through Microsoft Graph, read by the managed
   * identity: needs the `User.Read.All` application permission), MOCK sample
   * people (tests; nothing leaves the server), or nobody (the project team
   * and typed emails only).
   */
  get directorySource(): CaDirectorySourceMode {
    return readEnum<CaDirectorySourceMode>(
      "CA_DIRECTORY_SOURCE",
      ["graph", "mock", "none"],
      () => (this.dataMode === "mock" ? "mock" : "graph"),
    );
  },

  /**
   * How email (action item assignments) goes out: by SMTP, to the console
   * only (mock data mode's default, so development and tests never mail
   * anyone), or not at all.
   */
  get emailMode(): CaEmailMode {
    return readEnum<CaEmailMode>("CA_EMAIL_MODE", ["smtp", "log", "none"], () => {
      if (this.dataMode === "mock") return "log";
      return process.env.SMTP_HOST?.trim() ? "smtp" : "none";
    });
  },

  /** The SMTP server, for `CA_EMAIL_MODE=smtp` (the CA application's settings). */
  get smtp(): { host: string; port: number; user: string; pass: string; from: string } {
    const rawPort = optional("SMTP_PORT", "587");
    const port = Number(rawPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`Invalid SMTP_PORT=${JSON.stringify(rawPort)}. Expected a port number such as 587.`);
    }
    return {
      host: required("SMTP_HOST"),
      port,
      user: optional("SMTP_USER", ""),
      pass: process.env.SMTP_PASS ?? "",
      from: required("SMTP_FROM"),
    };
  },

  /**
   * User-Agent for api.weather.gov, which asks callers to identify their app
   * and, ideally, a contact (e.g. a team mailbox): `(app name, contact)`.
   */
  get weatherUserAgent(): string {
    return optional("CA_WEATHER_USER_AGENT", "(Parkhill Field Reports)");
  },

  /**
   * Base URL of the CA application (parkhill-ccr backend), without `/api`,
   * e.g. the parkhill-contract-management-backend Web App's URL.
   */
  get caAppApiBaseUrl(): string {
    return required("CA_APP_API_BASE_URL").replace(/\/+$/, "");
  },

  /**
   * Entra scope for app-only calls to the CA application, e.g.
   * `api://<ccr app id>/.default`. The ccr backend must grant this app its
   * `FieldReports.Read` app role (docs/ca-integration-contracts.md §5).
   */
  get caAppApiScope(): string {
    return required("CA_APP_API_SCOPE");
  },

  /**
   * Accepting drawing-set pushes from the CA application
   * (`POST /api/ca/integrations/ccr/drawing-sets`, docs §5). ccr calls with
   * an app-only Entra token for this app's API, carrying the
   * `FieldReports.DrawingSync` app role. All three are needed; when any is
   * blank the endpoint answers 503 and drawing sets still sync on access.
   * The action-item push (`POST /api/ca/integrations/ccr/action-items`) uses
   * the same three, with the `FieldReports.ActionItemSync` role.
   *
   * - `CA_SYNC_TENANT_ID`: the Entra tenant (issuer and signing keys).
   * - `CA_SYNC_API_AUDIENCE`: the token audience, i.e. this app's
   *   Application ID URI or client id.
   * - `CA_SYNC_ALLOWED_CLIENT_ID`: the caller's client id (the CA
   *   application's managed identity); any other caller is refused.
   */
  get caSyncTenantId(): string {
    return optional("CA_SYNC_TENANT_ID", "");
  },
  get caSyncApiAudience(): string {
    return optional("CA_SYNC_API_AUDIENCE", "");
  },
  get caSyncAllowedClientId(): string {
    return optional("CA_SYNC_ALLOWED_CLIENT_ID", "");
  },

  get cosmosProjectsContainer(): string {
    return optional("COSMOS_CA_PROJECTS_CONTAINER", "caProjects");
  },
  get cosmosReportsContainer(): string {
    return optional("COSMOS_CA_REPORTS_CONTAINER", "caReports");
  },
  get cosmosDrawingsContainer(): string {
    return optional("COSMOS_CA_DRAWINGS_CONTAINER", "caDrawings");
  },
  /** Photos and pins (the capture records). */
  get cosmosCaptureContainer(): string {
    return optional("COSMOS_CA_CAPTURE_CONTAINER", "caCapture");
  },
  get storageContainer(): string {
    return optional("AZURE_STORAGE_CA_CONTAINER", "ca-files");
  },

  /** Where mock mode keeps its data between dev-server restarts. Git-ignored. */
  get mockDataDir(): string {
    return optional("CA_MOCK_DATA_DIR", ".ca-dev-data");
  },
};
