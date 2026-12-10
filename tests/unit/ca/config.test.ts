import { afterEach, describe, expect, it, vi } from "vitest";

import { caConfig } from "@/lib/ca/config";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("CA config", () => {
  it("defaults to mock everything in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("CA_DATA_MODE", "");
    vi.stubEnv("CA_PROJECT_SOURCE", "");
    vi.stubEnv("CA_DRAWING_SOURCE", "");
    expect(caConfig.dataMode).toBe("mock");
    expect(caConfig.projectSource).toBe("mock");
    expect(caConfig.drawingSource).toBe("mock");
  });

  it("fails closed in production when CA_DATA_MODE is unset", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CA_DATA_MODE", "");
    expect(() => caConfig.dataMode).toThrow(/CA_DATA_MODE/);
  });

  it("azure mode does not default any source to mock", () => {
    vi.stubEnv("CA_DATA_MODE", "azure");
    vi.stubEnv("CA_PROJECT_SOURCE", "");
    vi.stubEnv("CA_PROJECT_FALLBACK_SOURCE", "");
    vi.stubEnv("CA_DRAWING_SOURCE", "");
    // The CA application is the primary project source, VantagePoint the fallback,
    // and its Document Control module the drawing source.
    expect(caConfig.projectSource).toBe("ca-app");
    expect(caConfig.projectFallbackSource).toBe("vantagepoint");
    expect(caConfig.drawingSource).toBe("ca-app");
  });

  it("mails only through the console in mock mode, and by SMTP only once it is set up", () => {
    vi.stubEnv("CA_EMAIL_MODE", "");
    vi.stubEnv("SMTP_HOST", "smtp.example.com");
    vi.stubEnv("CA_DATA_MODE", "mock");
    expect(caConfig.emailMode).toBe("log");
    vi.stubEnv("CA_DATA_MODE", "azure");
    expect(caConfig.emailMode).toBe("smtp");
    vi.stubEnv("SMTP_HOST", "");
    expect(caConfig.emailMode).toBe("none");
    vi.stubEnv("CA_EMAIL_MODE", "smtp");
    expect(caConfig.emailMode).toBe("smtp");
    expect(() => caConfig.smtp).toThrow(/SMTP_HOST/);
    vi.stubEnv("CA_EMAIL_MODE", "email");
    expect(() => caConfig.emailMode).toThrow(/CA_EMAIL_MODE/);
  });

  it("reads the SMTP settings, with port 587 by default", () => {
    vi.stubEnv("SMTP_HOST", "smtp.example.com");
    vi.stubEnv("SMTP_PORT", "");
    vi.stubEnv("SMTP_USER", "user");
    vi.stubEnv("SMTP_PASS", "pass");
    vi.stubEnv("SMTP_FROM", "Field Reports <no-reply@example.com>");
    expect(caConfig.smtp).toEqual({
      host: "smtp.example.com",
      port: 587,
      user: "user",
      pass: "pass",
      from: "Field Reports <no-reply@example.com>",
    });
    vi.stubEnv("SMTP_PORT", "twenty");
    expect(() => caConfig.smtp).toThrow(/SMTP_PORT/);
  });

  it("mock mode has no fallback project source by default", () => {
    vi.stubEnv("CA_DATA_MODE", "mock");
    vi.stubEnv("CA_PROJECT_FALLBACK_SOURCE", "");
    expect(caConfig.projectFallbackSource).toBe("none");
    vi.stubEnv("CA_PROJECT_FALLBACK_SOURCE", "ldap");
    expect(() => caConfig.projectFallbackSource).toThrow(/Invalid CA_PROJECT_FALLBACK_SOURCE/);
  });

  it("trims a trailing slash from the CA app base URL", () => {
    vi.stubEnv("CA_APP_API_BASE_URL", "https://ccr.example.test/");
    expect(caConfig.caAppApiBaseUrl).toBe("https://ccr.example.test");
  });

  it("rejects unknown values by name", () => {
    vi.stubEnv("CA_DATA_MODE", "sqlite");
    expect(() => caConfig.dataMode).toThrow(/Invalid CA_DATA_MODE/);
  });

  it("names missing CA app settings", () => {
    vi.stubEnv("CA_APP_API_BASE_URL", "");
    expect(() => caConfig.caAppApiBaseUrl).toThrow(/CA_APP_API_BASE_URL/);
  });
});
