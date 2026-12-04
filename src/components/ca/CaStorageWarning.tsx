"use client";

import { Box, HStack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { LuHardDrive } from "react-icons/lu";

import { storageNearlyFull, storageStatus } from "@/lib/ca/offline/db";
import { onCaLocalChange } from "@/lib/ca/offline/events";

/** Re-checked at most this often while photos are being taken. */
const RECHECK_MS = 30_000;

/**
 * Warns, at the top of every CA screen, when this device's storage for the
 * app is nearly full, before a photo or a report edit fails to save. Renders
 * nothing otherwise, or where the browser does not report storage use.
 */
export function CaStorageWarning() {
  const [percent, setPercent] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    let last = 0;
    const check = () => {
      if (Date.now() - last < RECHECK_MS) return;
      last = Date.now();
      void storageStatus().then((status) => {
        if (!active) return;
        setPercent(storageNearlyFull(status) ? Math.round((status.usage! / status.quota!) * 100) : null);
      });
    };
    check();
    const off = onCaLocalChange(check);
    return () => {
      active = false;
      off();
    };
  }, []);

  if (percent === null) return null;
  return (
    <Box role="status" data-testid="ca-storage-warning" data-print="hide" bg="orange.500" color="white" px={{ base: 4, md: 6 }} py="2">
      <HStack gap="2" justify="center" fontSize="sm" textAlign="center">
        <Box flexShrink="0" aria-hidden>
          <LuHardDrive />
        </Box>
        <Text>
          <b>Device storage {percent}% full.</b> Sync, then free up space on this device before taking more photos.
        </Text>
      </HStack>
    </Box>
  );
}
