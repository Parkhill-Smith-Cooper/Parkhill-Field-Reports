import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";

import { CaInstallPrompt } from "@/components/ca/CaInstallPrompt";
import { CaModeBanner } from "@/components/ca/CaModeBanner";
import { CaOfflineSupport } from "@/components/ca/CaOfflineSupport";
import { CaStorageWarning } from "@/components/ca/CaStorageWarning";
import { CaUserProvider } from "@/context/CaUserContext";
import { SESSION_COOKIE, readSessionToken } from "@/lib/auth/session";
import { caRuntimeInfo } from "@/repositories/ca";

/**
 * Home-screen installation on iPhone and iPad. iOS ignores the web app
 * manifest's icons and display mode; it reads these tags from the page that
 * is added. They live here, not in the root layout, because CA is the part
 * of the app that is installed for offline use (CX pages are unchanged).
 */
export const metadata: Metadata = {
  appleWebApp: { capable: true, title: "Field Reports", statusBarStyle: "default" },
  icons: { apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }] },
};

export const viewport: Viewport = {
  themeColor: "#C8102E",
};

/**
 * Layout for every CA Field Reports screen.
 *
 * Reads the CA wiring on the server (no secrets involved) so the mock-data
 * banner is part of the first paint rather than appearing after a fetch.
 * `connection()` makes this render per request: the mode comes from runtime
 * configuration and must never be baked in at build time.
 */
export default async function CaLayout({ children }: { children: React.ReactNode }) {
  await connection();

  let mode: "mock" | "azure" | null = null;
  let configError: string | undefined;
  try {
    mode = caRuntimeInfo().dataMode;
  } catch (error) {
    configError = error instanceof Error ? error.message : "Unknown configuration error.";
  }

  const session = await readSessionToken((await cookies()).get(SESSION_COOKIE)?.value);

  return (
    <CaUserProvider name={session?.name ?? ""}>
      <CaModeBanner mode={mode} configError={configError} />
      <CaOfflineSupport />
      <CaStorageWarning />
      <CaInstallPrompt />
      {children}
    </CaUserProvider>
  );
}
