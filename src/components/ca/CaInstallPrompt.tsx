"use client";

import { Box, Button, HStack, IconButton, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { LuDownload, LuShare, LuX } from "react-icons/lu";

import {
  INSTALL_HINT_KEY,
  currentInstallEnvironment,
  detectInstallPlatform,
  installHintSnoozed,
} from "@/lib/ca/offline/install";

/** Chromium's install event (not in the DOM typings). */
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type Hint = { kind: "none" } | { kind: "ios" } | { kind: "prompt"; event: BeforeInstallPromptEvent };

function readSnoozed(): boolean {
  try {
    return installHintSnoozed(localStorage.getItem(INSTALL_HINT_KEY));
  } catch {
    return false;
  }
}

/**
 * Suggests installing CA Field Reports as an app, so it opens from the home
 * screen with no signal and its offline data is kept safe.
 *
 * - Android, Windows, macOS (Chrome/Edge): an "Install app" button that
 *   opens the browser's own install prompt.
 * - iPhone and iPad (every browser there): how to Add to Home Screen. Safari
 *   can clear data of websites not used for about a week; installed apps
 *   are exempt, which matters for reports not yet uploaded.
 *
 * Shown on CA screens only, dismissible for 30 days, never printed.
 */
export function CaInstallPrompt() {
  const [hint, setHint] = useState<Hint>({ kind: "none" });

  useEffect(() => {
    const platform = detectInstallPlatform(currentInstallEnvironment());
    if (platform === "installed" || readSnoozed()) return;

    const onPrompt = (event: Event) => {
      // Keep the browser's mini-infobar from appearing; the app offers its own button.
      event.preventDefault();
      setHint({ kind: "prompt", event: event as BeforeInstallPromptEvent });
    };
    const onInstalled = () => setHint({ kind: "none" });
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if (platform === "ios") void Promise.resolve().then(() => setHint({ kind: "ios" }));
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (hint.kind === "none") return null;

  function dismiss() {
    try {
      localStorage.setItem(INSTALL_HINT_KEY, new Date().toISOString());
    } catch {
      // Private mode: the hint simply returns next visit.
    }
    setHint({ kind: "none" });
  }

  async function install() {
    if (hint.kind !== "prompt") return;
    await hint.event.prompt();
    const choice = await hint.event.userChoice;
    // The event can only be used once either way.
    if (choice.outcome === "accepted") setHint({ kind: "none" });
    else dismiss();
  }

  return (
    <Box
      role="region"
      aria-label="Install the app"
      data-testid="ca-install-prompt"
      data-kind={hint.kind}
      data-print="hide"
      bg="gray.900"
      color="white"
      px={{ base: 4, md: 6 }}
      py="2"
    >
      <HStack gap="3" justify="center" maxW="5xl" mx="auto">
        {hint.kind === "ios" ? (
          <Text fontSize="sm" flex="1">
            <b>Use it offline:</b> tap{" "}
            <Box as="span" display="inline-flex" verticalAlign="middle" aria-label="Share">
              <LuShare />
            </Box>{" "}
            Share, then <b>Add to Home Screen</b>. Photos and notes saved without signal are then kept safe until they
            upload.
          </Text>
        ) : (
          <>
            <Text fontSize="sm" flex="1">
              <b>Install Field Reports</b> to open it from your home screen or desktop, even with no signal.
            </Text>
            <Button size="sm" minH="40px" colorPalette="brand" onClick={() => void install()}>
              <LuDownload />
              Install app
            </Button>
          </>
        )}
        <IconButton aria-label="Dismiss" variant="ghost" color="white" size="sm" minW="40px" minH="40px" onClick={dismiss}>
          <LuX />
        </IconButton>
      </HStack>
    </Box>
  );
}
