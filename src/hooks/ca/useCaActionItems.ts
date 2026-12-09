"use client";

import { useCallback, useEffect, useState } from "react";

import { needsCcrSync } from "@/lib/ca/actionItems";
import { actionItemIdForPin } from "@/lib/ca/ids";
import {
  cacheTeam,
  getCachedTeam,
  listLocalActionItems,
  mirrorServerActionItems,
  saveActionItem,
  withLink,
  type ActionItemFields,
  type ServerActionItem,
} from "@/lib/ca/offline/actionItemStore";
import type { LocalActionItem } from "@/lib/ca/offline/db";
import { onCaLocalChange } from "@/lib/ca/offline/events";
import { fetchCaActionItemTeam, fetchCaActionItems } from "@/services/ca/actionItemService";
import type { CaActionItem, CaTeamMember } from "@/types/ca";

export type CaActionItemView = LocalActionItem;

/** Re-reads while an item is on its way to the CA app (a hand-entered project's never is: bounded). */
const FOLLOW_UPS = 4;
const FOLLOW_UP_MS = 3_000;

const toServerShape = ({ createdBy: _c, updatedBy: _u, ...rest }: CaActionItem): ServerActionItem => {
  void _c;
  void _u;
  return rest;
};

/**
 * The project's action items: this device's copies merged with the
 * server's, by id (a device copy with unsynced changes wins; otherwise the
 * newer edit wins). Changes made in the CA app reach the server, and from
 * there every device. Switched-off items are left out of `actionItems`.
 */
export function useCaActionItems(projectNumber: string) {
  const [local, setLocal] = useState<LocalActionItem[]>([]);
  const [server, setServer] = useState<ServerActionItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [serverLoaded, setServerLoaded] = useState(false);

  const readLocal = useCallback(
    () =>
      listLocalActionItems(projectNumber).then(
        (list) => {
          setLocal(list);
          setLoaded(true);
        },
        () => setLoaded(true),
      ),
    [projectNumber],
  );
  /** Resolves true while the server is still sending an item to the CA app. */
  const readServer = useCallback(
    () =>
      fetchCaActionItems(projectNumber).then(
        async (fetched) => {
          const items = fetched.map(toServerShape);
          setServer(items);
          setServerLoaded(true);
          try {
            if ((await mirrorServerActionItems(projectNumber, items)) > 0) await readLocal();
          } catch {
            // Storage unavailable: the in-memory merge below still shows them.
          }
          return fetched.some(needsCcrSync);
        },
        () => false,
      ),
    [projectNumber, readLocal],
  );

  useEffect(() => {
    // The server sends an item to the CA app just after storing it: read
    // again a few times, so its CA app number (or refusal) shows up.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const refresh = (fresh = true) => {
      if (fresh) tries = 0;
      clearTimeout(timer);
      void readServer().then((waiting) => {
        if (waiting && tries++ < FOLLOW_UPS) timer = setTimeout(() => refresh(false), FOLLOW_UP_MS);
      });
    };
    void readLocal();
    refresh();
    const off = onCaLocalChange((project, origin) => {
      if (project !== null && project !== projectNumber) return;
      void readLocal();
      if (origin === "sync") refresh();
    });
    const onEvent = () => refresh();
    window.addEventListener("online", onEvent);
    // Closed in the CA app while this tab was in the background.
    window.addEventListener("focus", onEvent);
    return () => {
      off();
      clearTimeout(timer);
      window.removeEventListener("online", onEvent);
      window.removeEventListener("focus", onEvent);
    };
  }, [projectNumber, readLocal, readServer]);

  const byId = new Map<string, CaActionItemView>();
  for (const s of server) byId.set(s.id, { ...s, syncState: "synced" });
  for (const l of local) {
    const s = byId.get(l.id);
    const serverIsNewer = s && l.syncState === "synced" && s.clientUpdatedAt > l.clientUpdatedAt;
    // The CA app link is the server's alone: always its latest.
    if (!serverIsNewer) byId.set(l.id, s ? withLink(l, s.ccr) : l);
  }
  const actionItems = [...byId.values()]
    .filter((i) => !i.deleted)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const byPin = new Map(actionItems.map((i) => [i.pinId, i]));

  const seedFor = (pinId: string) => server.find((s) => s.id === actionItemIdForPin(pinId));

  return {
    actionItems,
    /** This device's copies have been read. */
    loaded,
    /** The server's list has been read at least once (so an item missing from `actionItems` is really off). */
    serverLoaded,
    /** The pin's action item, if it is flagged. */
    forPin: (pinId: string) => byPin.get(pinId),
    /** Switches the pin's action item on (Open, or as it was) or off. */
    setFlag: (pin: { id: string; reportId: string }, on: boolean) =>
      saveActionItem(projectNumber, pin, { deleted: !on }, seedFor(pin.id)),
    /** Edits (and switches on) the pin's action item. */
    edit: (pin: { id: string; reportId: string }, patch: Partial<Omit<ActionItemFields, "deleted">>) =>
      saveActionItem(projectNumber, pin, { ...patch, deleted: false }, seedFor(pin.id)),
  };
}

/**
 * Who can be assigned on the project: its CA app team, kept on the device
 * so assigning works with no signal. Empty for a hand-entered project.
 */
export function useCaTeam(projectNumber: string): CaTeamMember[] {
  const [team, setTeam] = useState<CaTeamMember[]>([]);
  useEffect(() => {
    let cancelled = false;
    getCachedTeam(projectNumber).then(
      (cached) => {
        if (!cancelled && cached.length) setTeam(cached);
      },
      () => undefined,
    );
    fetchCaActionItemTeam(projectNumber).then(
      (fetched) => {
        if (cancelled) return;
        setTeam(fetched);
        void cacheTeam(projectNumber, fetched).catch(() => undefined);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [projectNumber]);
  return team;
}
