/**
 * Whether, and how, to suggest installing CA Field Reports on this device.
 *
 * Installing matters most on iPhone and iPad: Safari may clear a website's
 * stored data after about a week without a visit, which would lose photos
 * and notes that have not uploaded yet. An app added to the Home Screen is
 * not subject to that. Android and desktop Chrome/Edge offer their own
 * install prompt (`beforeinstallprompt`), which the app shows as a button.
 *
 * Pure functions, so the rules are unit-tested without a browser.
 */

export type InstallEnvironment = {
  userAgent: string;
  /** `navigator.platform` (iPadOS reports "MacIntel"). */
  platform: string;
  maxTouchPoints: number;
  /** `display-mode: standalone` (or fullscreen) matches. */
  displayModeStandalone: boolean;
  /** iOS's non-standard `navigator.standalone`. */
  navigatorStandalone?: boolean;
};

/** "installed": already running as an app. "ios": show Add to Home Screen steps. "browser": wait for the browser's own prompt. */
export type InstallPlatform = "installed" | "ios" | "browser";

/** iPhone, iPod, or iPad (including iPadOS, which reports itself as a Mac with touch). */
export function isAppleMobile(env: Pick<InstallEnvironment, "userAgent" | "platform" | "maxTouchPoints">): boolean {
  if (/iPhone|iPad|iPod/i.test(env.userAgent)) return true;
  return env.platform === "MacIntel" && env.maxTouchPoints > 1;
}

export function detectInstallPlatform(env: InstallEnvironment): InstallPlatform {
  if (env.displayModeStandalone || env.navigatorStandalone === true) return "installed";
  // Every iOS browser (Safari, Chrome, Edge, Firefox) can Add to Home Screen
  // from its Share menu, and none of them fires `beforeinstallprompt`.
  if (isAppleMobile(env)) return "ios";
  return "browser";
}

/** A dismissed suggestion comes back after this long. */
export const INSTALL_HINT_SNOOZE_DAYS = 30;
export const INSTALL_HINT_KEY = "ca-install-hint-dismissed-at";

export function installHintSnoozed(dismissedAt: string | null, now = Date.now()): boolean {
  if (!dismissedAt) return false;
  const at = Date.parse(dismissedAt);
  if (Number.isNaN(at)) return false;
  return now - at < INSTALL_HINT_SNOOZE_DAYS * 24 * 60 * 60 * 1000;
}

/** Reads the environment from the browser. Client only. */
export function currentInstallEnvironment(): InstallEnvironment {
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.matchMedia?.("(display-mode: fullscreen)").matches ||
    false;
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    displayModeStandalone: standalone,
    navigatorStandalone: (navigator as Navigator & { standalone?: boolean }).standalone,
  };
}
