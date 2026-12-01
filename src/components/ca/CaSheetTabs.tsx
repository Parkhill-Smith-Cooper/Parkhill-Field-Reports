"use client";

import { Box, Button, HStack, IconButton } from "@chakra-ui/react";
import { useEffect, useRef } from "react";
import { LuPlus, LuX } from "react-icons/lu";

export type CaSheetTab = {
  /** Drawing id. */
  id: string;
  /** Short chip text: the sheet number, or the title when it has none. */
  short: string;
  /** Full sheet label, for screen readers and the tooltip. */
  label: string;
  /** This report's photos on the sheet. */
  count: number;
};

/**
 * The sheets of a report's Capture step as a row of tabs, one per sheet the
 * engineer is working on (a floor level, say), each with the number of this
 * report's photos on it. The row scrolls sideways on a phone. "+ Sheet" picks
 * another sheet, which becomes a new tab. Each tab's × removes it from the
 * report, after a confirmation (`onClose` asks; see `CaRemoveSheetDialog`).
 *
 * Arrow keys move between tabs (WAI-ARIA tabs pattern, automatic activation).
 */
export function CaSheetTabs({
  tabs,
  activeId,
  panelId,
  onSelect,
  onClose,
  onAddSheet,
}: {
  tabs: CaSheetTab[];
  activeId: string | null;
  /** Id of the element the tabs control (the sheet's content). */
  panelId: string;
  onSelect: (id: string) => void;
  /** Asks to remove a tab from the report; absent when there is only one. */
  onClose?: (id: string) => void;
  onAddSheet: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);

  // Keep the shown sheet's tab in view, as the row scrolls sideways.
  useEffect(() => {
    if (!activeId) return;
    const tab = list.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeId)}"]`);
    tab?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeId]);

  function onKeyDown(event: React.KeyboardEvent) {
    const i = tabs.findIndex((t) => t.id === activeId);
    if (i < 0) return;
    const next =
      event.key === "ArrowRight"
        ? (i + 1) % tabs.length
        : event.key === "ArrowLeft"
          ? (i - 1 + tabs.length) % tabs.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? tabs.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    onSelect(tabs[next].id);
    list.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(tabs[next].id)}"]`)?.focus();
  }

  return (
    <HStack gap="2" align="center" data-print="hide">
      <HStack
        ref={list}
        role="tablist"
        aria-label="Sheets in this report"
        gap="2"
        flex="1"
        minW="0"
        overflowX="auto"
        py="1"
        css={{ scrollbarWidth: "thin" }}
        onKeyDown={onKeyDown}
        data-testid="ca-sheet-tabs"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          const closable = Boolean(onClose);
          return (
            <HStack
              key={tab.id}
              gap="0"
              flexShrink={0}
              borderRadius="full"
              borderWidth="2px"
              borderColor={active ? "brand.solid" : "line"}
              bg={active ? "brand.solid" : "bg"}
              color={active ? "brand.contrast" : "fg"}
            >
              <Box
                as="button"
                role="tab"
                id={`ca-sheet-tab-${tab.id}`}
                aria-selected={active}
                aria-controls={panelId}
                aria-label={`${tab.label}, ${tab.count} photo${tab.count === 1 ? "" : "s"}`}
                title={tab.label}
                tabIndex={active ? 0 : -1}
                data-tab-id={tab.id}
                data-testid="ca-sheet-tab"
                display="flex"
                alignItems="center"
                gap="2"
                minH="44px"
                ps="4"
                pe={closable ? "1" : "4"}
                fontWeight="semibold"
                cursor="pointer"
                borderRadius="full"
                whiteSpace="nowrap"
                onClick={() => onSelect(tab.id)}
                _focusVisible={{ outline: "3px solid", outlineColor: "brand.focusRing", outlineOffset: "2px" }}
              >
                <Box as="span" maxW="12rem" overflow="hidden" textOverflow="ellipsis">
                  {tab.short}
                </Box>
                <Box
                  as="span"
                  fontSize="xs"
                  fontWeight="bold"
                  minW="5"
                  px="1.5"
                  borderRadius="full"
                  textAlign="center"
                  bg={active ? "whiteAlpha.300" : "bg.muted"}
                  color={active ? "brand.contrast" : "fg.muted"}
                  aria-hidden
                  data-testid="ca-sheet-tab-count"
                >
                  {tab.count}
                </Box>
              </Box>
              {closable && (
                <IconButton
                  aria-label={`Remove ${tab.label} from this report`}
                  variant="ghost"
                  size="sm"
                  borderRadius="full"
                  me="1"
                  color="inherit"
                  _hover={{ bg: active ? "whiteAlpha.300" : "bg.muted" }}
                  onClick={() => onClose!(tab.id)}
                  data-testid="ca-sheet-tab-close"
                >
                  <LuX />
                </IconButton>
              )}
            </HStack>
          );
        })}
      </HStack>
      <Button
        variant="outline"
        size="lg"
        minH="44px"
        borderRadius="full"
        borderStyle="dashed"
        borderWidth="2px"
        flexShrink={0}
        onClick={onAddSheet}
        data-testid="ca-add-sheet-tab"
      >
        <LuPlus /> Sheet
      </Button>
    </HStack>
  );
}
