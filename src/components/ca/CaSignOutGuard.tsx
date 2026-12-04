"use client";

import { Button, CloseButton, Dialog, Portal, Stack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";

import { useOnline } from "@/hooks/ca/useOnline";

/** The account menu's Sign Out link (UserMenu). */
export const SIGN_OUT_HREF = "/api/saml/logout";

type Prompt = { href: string; pending: number };

// Loaded only when someone signs out, so CX pages carry none of CA's offline code.
const loadSignOut = () => import("@/lib/ca/offline/signOut");

/**
 * Clears CA data from this device when the engineer signs out, on any page
 * (CA or CX), so the next person to use a shared tablet or laptop does not
 * see their reports, photos or cached pages.
 *
 * If anything is still waiting to upload, it asks first: sync now, sign out
 * anyway (losing it), or stay. With nothing pending, sign-out proceeds as
 * before after a moment's clean-up. Renders nothing until it has to ask.
 *
 * Intercepts the Sign Out link rather than changing the account menu, so the
 * menu itself is untouched.
 */
export function CaSignOutGuard() {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [busy, setBusy] = useState<"sync" | "leave" | null>(null);
  const online = useOnline();

  useEffect(() => {
    let leaving = false;
    async function onClick(event: MouseEvent) {
      if (leaving || event.defaultPrevented || event.button !== 0) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!link || new URL((link as HTMLAnchorElement).href).pathname !== SIGN_OUT_HREF) return;
      event.preventDefault();
      const href = (link as HTMLAnchorElement).href;
      const { pendingUploadCount, clearCaDeviceData } = await loadSignOut();
      const pending = await pendingUploadCount();
      if (pending > 0) {
        setPrompt({ href, pending });
        return;
      }
      leaving = true;
      await clearCaDeviceData();
      window.location.assign(href);
    }
    // Capture phase: before the menu item handles (and closes on) the click.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  async function signOutAnyway() {
    if (!prompt) return;
    setBusy("leave");
    const { clearCaDeviceData } = await loadSignOut();
    await clearCaDeviceData();
    window.location.assign(prompt.href);
  }

  async function syncFirst() {
    if (!prompt) return;
    setBusy("sync");
    try {
      const [{ caSync }, { pendingUploadCount, clearCaDeviceData }] = await Promise.all([
        import("@/lib/ca/offline/appSync"),
        loadSignOut(),
      ]);
      await caSync.syncNow();
      const pending = await pendingUploadCount();
      if (pending === 0) {
        setBusy("leave");
        await clearCaDeviceData();
        window.location.assign(prompt.href);
        return;
      }
      setPrompt({ ...prompt, pending });
    } finally {
      setBusy((current) => (current === "sync" ? null : current));
    }
  }

  const n = prompt?.pending ?? 0;
  const items = `${n} item${n === 1 ? "" : "s"}`;

  return (
    <Dialog.Root
      open={prompt !== null}
      onOpenChange={(e) => !e.open && !busy && setPrompt(null)}
      placement="center"
      role="alertdialog"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content mx="4" data-testid="ca-sign-out-dialog">
            <Dialog.Header>
              <Dialog.Title>{items} not uploaded yet</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="3">
                <Text>
                  Signing out removes CA Field Reports data from this device. {n === 1 ? "This item has" : "These items have"}{" "}
                  not reached the server and would be lost.
                </Text>
                <Text color="fg.muted">
                  {online
                    ? "Sync now to upload them first, then sign out."
                    : "There is no connection. Stay signed in and sync when you have signal."}
                </Text>
              </Stack>
            </Dialog.Body>
            <Dialog.Footer flexWrap="wrap">
              <Button variant="outline" size="lg" disabled={busy !== null} onClick={() => setPrompt(null)}>
                Stay signed in
              </Button>
              <Button colorPalette="red" variant="outline" size="lg" loading={busy === "leave"} disabled={busy === "sync"} onClick={() => void signOutAnyway()}>
                Sign out and discard
              </Button>
              {online && (
                <Button colorPalette="brand" size="lg" loading={busy === "sync"} disabled={busy === "leave"} onClick={() => void syncFirst()}>
                  Sync, then sign out
                </Button>
              )}
            </Dialog.Footer>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="md" disabled={busy !== null} />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
