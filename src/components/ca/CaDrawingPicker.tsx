"use client";

import {
  Box,
  Button,
  Combobox,
  createListCollection,
  HStack,
  IconButton,
  Menu,
  Portal,
  Text,
} from "@chakra-ui/react";
import { useMemo, useState } from "react";
import { LuCloudOff, LuEllipsisVertical, LuPlus } from "react-icons/lu";

import type { CaDrawingView } from "@/hooks/ca/useCaDrawings";
import { groupByDiscipline, isReportSheet, matchesSheetQuery, sheetDiscipline } from "@/lib/ca/sheetDisciplines";
import { sheetLabel } from "@/lib/ca/sheetIndex";
import { CA_DISCIPLINE_LABELS, CA_SHEET_DISCIPLINE_LABELS, type CaDiscipline, type CaSheetDiscipline } from "@/types/ca";

import { CaSourceTag } from "./CaSourceTag";

/** `A-101 - Level 1 Floor Plan`, as sheets are named everywhere in Capture. */
export const drawingLabel = (d: Pick<CaDrawingView, "sheetNumber" | "title">) =>
  sheetLabel({ sheetNumber: d.sheetNumber, sheetName: d.title });

/** A drawing as the picker lists it; set sheets may carry an AI discipline. */
type PickerDrawing = CaDrawingView & { aiDiscipline?: CaSheetDiscipline };

const SUPERSEDED = "superseded";

type Option = { drawing: PickerDrawing; group: CaSheetDiscipline | typeof SUPERSEDED; label: string };

const groupLabel = (group: Option["group"]) =>
  group === SUPERSEDED ? "Superseded" : CA_SHEET_DISCIPLINE_LABELS[group];

/**
 * Chooses which sheet is shown. Sheets are listed under their discipline
 * (General, Civil, Structural, Architectural, …; see `sheetDisciplines.ts`),
 * and typing filters by sheet number or name. Superseded sheets stay
 * selectable (their pins still matter) but are listed last, separately.
 * Optional actions: add a drawing, and mark the shown sheet superseded / current.
 *
 * Given the report's discipline, only that discipline's sheets are listed
 * (`REPORT_SHEET_DISCIPLINES`), with "See all sheets" for the rare sheet from
 * another discipline. With none of its sheets in the set, every sheet is listed.
 */
export function CaDrawingPicker({
  drawings,
  value,
  onChange,
  onAdd,
  onSetCurrent,
  inputRef,
  discipline,
}: {
  drawings: PickerDrawing[];
  value: CaDrawingView | null;
  onChange: (id: string) => void;
  onAdd?: () => void;
  onSetCurrent?: (drawing: CaDrawingView, isCurrent: boolean) => void;
  /** The search box, so a caller can focus it (the Capture step's "+ Sheet"). */
  inputRef?: React.Ref<HTMLInputElement>;
  /** The report's discipline: its sheets are listed first. */
  discipline?: CaDiscipline;
}) {
  /** What the engineer has typed; null shows the chosen sheet's label. */
  const [typed, setTyped] = useState<string | null>(null);
  /** "See all sheets" chosen while the list is open. */
  const [showAll, setShowAll] = useState(false);

  const options = useMemo<Option[]>(() => {
    const current = drawings.filter((d) => d.isCurrent);
    const grouped = groupByDiscipline(current, sheetDiscipline).flatMap((g) =>
      g.items.map((drawing) => ({ drawing, group: g.discipline, label: drawingLabel(drawing) })),
    );
    const superseded = drawings
      .filter((d) => !d.isCurrent)
      .map((drawing) => ({ drawing, group: SUPERSEDED, label: `${drawingLabel(drawing)} (superseded)` }) as const);
    return [...grouped, ...superseded];
  }, [drawings]);

  const ofReport = useMemo(() => options.filter((o) => isReportSheet(o.drawing, discipline)), [options, discipline]);
  /** Other disciplines' sheets can be hidden: the report has a discipline with sheets here, and there are others. */
  const canNarrow = Boolean(discipline) && ofReport.length > 0 && ofReport.length < options.length;
  const narrowed = canNarrow && !showAll;
  const disciplineLabel = discipline ? CA_DISCIPLINE_LABELS[discipline] : "";

  const query = typed ?? "";
  const collection = useMemo(
    () =>
      createListCollection<Option>({
        items: (narrowed ? ofReport : options).filter((o) => matchesSheetQuery(o.drawing, query)),
        itemToValue: (o) => o.drawing.id,
        itemToString: (o) => o.label,
        groupBy: (o) => o.group,
      }),
    [narrowed, ofReport, options, query],
  );
  const selectedLabel = options.find((o) => o.drawing.id === value?.id)?.label ?? "";

  return (
    <Box>
      <HStack gap="2" align="stretch">
        <Combobox.Root
          collection={collection}
          value={value ? [value.id] : []}
          inputValue={typed ?? selectedLabel}
          onInputValueChange={(e) => {
            if (e.reason === "input-change") setTyped(e.inputValue);
            else if (e.reason === "clear-trigger") setTyped("");
            else setTyped(null);
          }}
          onValueChange={(e) => {
            // A sheet is always shown: clearing only clears the search.
            const id = e.value[0];
            if (id) onChange(id);
            setTyped(null);
          }}
          onOpenChange={(e) => {
            if (e.open) return;
            setTyped(null);
            setShowAll(false);
          }}
          openOnClick
          size="lg"
          flex="1"
          minW="0"
        >
          <Combobox.Control>
            <Combobox.Input
              ref={inputRef}
              aria-label="Drawing"
              placeholder="Search sheet number or name"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              onFocus={(e) => e.currentTarget.select()}
              data-testid="ca-drawing-select"
            />
            <Combobox.IndicatorGroup>
              {typed && <Combobox.ClearTrigger aria-label="Clear search" />}
              <Combobox.Trigger />
            </Combobox.IndicatorGroup>
          </Combobox.Control>
          <Portal>
            <Combobox.Positioner>
              <Combobox.Content maxH="min(60vh, 28rem)" overflowY="auto" data-testid="ca-drawing-options">
                <Combobox.Empty>{narrowed ? `No matching ${disciplineLabel} sheets` : "No matching sheets"}</Combobox.Empty>
                {collection.group().map(([group, items]) => (
                  <Combobox.ItemGroup key={group} data-testid="ca-drawing-group">
                    <Combobox.ItemGroupLabel
                      position="sticky"
                      top="0"
                      zIndex="1"
                      bg="bg.panel"
                      fontWeight="semibold"
                      data-testid="ca-drawing-group-label"
                    >
                      {groupLabel(group as Option["group"])}
                    </Combobox.ItemGroupLabel>
                    {items.map((o) => (
                      <Combobox.Item item={o} key={o.drawing.id} data-testid="ca-drawing-option">
                        <Combobox.ItemText>{o.label}</Combobox.ItemText>
                        <Combobox.ItemIndicator />
                      </Combobox.Item>
                    ))}
                  </Combobox.ItemGroup>
                ))}
                {canNarrow && (
                  <Box position="sticky" bottom="0" bg="bg.panel" borderTopWidth="1px" borderColor="line" p="1" mt="1">
                    <Button
                      variant="ghost"
                      size="sm"
                      width="full"
                      justifyContent="flex-start"
                      // Keeps the search box focused, so the list stays open.
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => setShowAll(!showAll)}
                      data-testid="ca-drawing-see-all"
                    >
                      {narrowed
                        ? `See all sheets (${options.length - ofReport.length} more)`
                        : `Only ${disciplineLabel} sheets`}
                    </Button>
                  </Box>
                )}
              </Combobox.Content>
            </Combobox.Positioner>
          </Portal>
        </Combobox.Root>

        {onSetCurrent && value && (
          <Menu.Root>
            <Menu.Trigger asChild>
              <IconButton aria-label="Drawing options" variant="outline" size="lg">
                <LuEllipsisVertical />
              </IconButton>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content>
                  <Menu.Item value="current" onClick={() => onSetCurrent(value, !value.isCurrent)}>
                    {value.isCurrent ? "Mark as superseded" : "Mark as current"}
                  </Menu.Item>
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        )}

        {onAdd && (
          <Button variant="outline" size="lg" onClick={onAdd} flexShrink="0" aria-label="Add drawing">
            <LuPlus />
            <Box as="span" display={{ base: "none", sm: "inline" }}>
              Add drawing
            </Box>
          </Button>
        )}
      </HStack>

      {value && (
        <HStack gap="2" mt="2" fontSize="sm" color="fg.muted" wrap="wrap">
          {value.source === "mock" ? <CaSourceTag source="mock" /> : <CaSourceTag source={value.source === "ca-app" ? "ca-app" : "upload"} />}
          {value.revisionLabel && <Text>{value.revisionLabel}</Text>}
          {value.fileType === "pdf" && <Text>PDF page {value.page} of {value.pageCount}</Text>}
          {!value.offlineReady && (
            <HStack gap="1" color="fg.warning">
              <LuCloudOff aria-hidden />
              <Text>Not saved for offline yet</Text>
            </HStack>
          )}
        </HStack>
      )}
    </Box>
  );
}
