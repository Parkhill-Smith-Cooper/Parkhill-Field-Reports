"use client";

import {
  Alert,
  Button,
  CloseButton,
  Combobox,
  Dialog,
  Input,
  Portal,
  Stack,
  Text,
  useFilter,
  useListCollection,
} from "@chakra-ui/react";
import { useState } from "react";
import { LuArrowLeft, LuPencil, LuPlus } from "react-icons/lu";

import { FormField } from "@/components/FormField";
import { notifyError, toaster } from "@/components/ui/toaster";
import { PROJECT_NUMBER_HINT, PROJECT_NUMBER_PATTERN } from "@/lib/validation";
import {
  createCaProject,
  fetchCaSourceProjects,
} from "@/services/ca/projectService";
import type { CaSourceProjectOffer } from "@/lib/ca/sourceProjects";
import type { CaProject, CaSourceProject } from "@/types/ca";

const SOURCE_NAMES: Record<CaSourceProject["source"], string> = {
  "ca-app": "the CA app",
  vantagepoint: "VantagePoint",
  mock: "mock sample projects",
};

const optionLabel = (p: CaSourceProject) => `${p.projectNumber} - ${p.name}`;

type Mode = "source" | "manual";

/** Shown on projects that already exist in Field Reports. */
const ALREADY_CREATED_TIP = "Already created in Field Reports";

/**
 * Creates a CA project picked from the CA application, the primary source.
 * When the CA application cannot be reached the list comes from VantagePoint
 * instead, with a notice. Projects that already exist here stay in the list,
 * greyed out with a tip, so nobody wonders where theirs went.
 *
 * A project that is not in the list can be entered by hand ("Project not
 * listed?"), with whatever was typed in the search as its number. Manual
 * entry is also where the dialog opens when no source answers, so a broken
 * upstream connection never blocks field work. A project entered by hand is
 * not linked to the CA application: no drawing set comes in for it, and its
 * drawings are uploaded. Typing the number of a listed project offers to
 * pick it from the list instead, so its drawings do come in.
 */
export function CaNewProjectDialog({
  onCreated,
}: {
  onCreated: (project: CaProject) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("source");
  const [loading, setLoading] = useState(false);
  const [sourceKind, setSourceKind] = useState<CaSourceProject["source"] | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [fellBackFrom, setFellBackFrom] = useState<CaSourceProject["source"] | null>(null);
  const [selected, setSelected] = useState<CaSourceProjectOffer | null>(null);
  /** Every project the source offered (the combobox shows a filtered page of them). */
  const [offers, setOffers] = useState<CaSourceProjectOffer[]>([]);
  /** What is typed in the project search, carried into manual entry. */
  const [query, setQuery] = useState("");
  const [manual, setManual] = useState({ projectNumber: "", name: "", client: "" });
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  const { contains } = useFilter({ sensitivity: "base" });
  const { collection, filter, set } = useListCollection<CaSourceProjectOffer>({
    initialItems: [],
    itemToString: optionLabel,
    itemToValue: (p) => p.projectNumber,
    isItemDisabled: (p) => p.alreadyCreated,
    filter: contains,
    limit: 50,
  });

  async function openDialog() {
    setOpen(true);
    setMode("source");
    setLoading(true);
    setSourceError(null);
    setFellBackFrom(null);
    try {
      const result = await fetchCaSourceProjects();
      setSourceKind(result.source);
      setFellBackFrom(result.fellBackFrom ?? null);
      set(result.projects);
      setOffers(result.projects);
      if (result.notice && !result.source) setSourceError(result.notice);
      // Manual entry only when no source answered.
      if (!result.source) setMode("manual");
    } catch (error) {
      // The upstream feed failing is not a reason to stop: offer manual entry.
      setSourceError(error instanceof Error ? error.message : "The project source is unavailable.");
      setMode("manual");
    } finally {
      setLoading(false);
    }
  }

  function close() {
    setOpen(false);
    setSelected(null);
    setManual({ projectNumber: "", name: "", client: "" });
    setQuery("");
    setTouched(false);
    filter("");
  }

  /**
   * "Project not listed?": manual entry, with the search text as the number
   * when it looks like one. The current search wins over a number typed on an
   * earlier visit to manual entry.
   */
  function enterManually() {
    const typed = query.trim();
    setManual((m) => ({
      ...m,
      projectNumber: PROJECT_NUMBER_PATTERN.test(typed) ? typed : m.projectNumber,
    }));
    setSelected(null);
    setTouched(false);
    setMode("manual");
  }

  /** Back to the list from manual entry, optionally with a project picked. */
  function backToList(pick: CaSourceProjectOffer | null = null) {
    setSelected(pick);
    setTouched(false);
    // The search box starts empty again, so the whole list is shown.
    setQuery("");
    filter("");
    setMode("source");
  }

  // A number typed by hand that the source lists: better picked from the list.
  const listedMatch =
    mode === "manual" && sourceKind
      ? offers.find((p) => p.projectNumber.toLowerCase() === manual.projectNumber.trim().toLowerCase()) ?? null
      : null;

  const numberValid = PROJECT_NUMBER_PATTERN.test(manual.projectNumber.trim());
  const nameValid = manual.name.trim().length > 0;
  const canSubmit = mode === "source" ? Boolean(selected) : numberValid && nameValid;

  async function submit() {
    setTouched(true);
    if (!canSubmit) return;
    setSaving(true);
    try {
      const project = await createCaProject(
        mode === "source" && selected
          ? {
              projectNumber: selected.projectNumber,
              name: selected.name,
              client: selected.client,
              source: selected.source,
              externalRef: selected.externalRef,
            }
          : {
              projectNumber: manual.projectNumber.trim(),
              name: manual.name.trim(),
              client: manual.client.trim(),
              source: "manual",
            },
      );
      toaster.create({ type: "success", title: `Project ${project.projectNumber} created` });
      onCreated(project);
      close();
    } catch (error) {
      notifyError("Could not create the project", error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(event) => (event.open ? openDialog() : close())}
      placement="center"
      motionPreset="slide-in-bottom"
    >
      <Dialog.Trigger asChild>
        <Button colorPalette="brand" size={{ base: "lg", md: "md" }} width={{ base: "full", md: "auto" }}>
          <LuPlus />
          New project
        </Button>
      </Dialog.Trigger>

      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content mx="4">
            <Dialog.Header>
              <Dialog.Title>New CA project</Dialog.Title>
            </Dialog.Header>

            <Dialog.Body>
              <Stack gap="4">
                {fellBackFrom && sourceKind && (
                  <Alert.Root status="info" size="sm" data-testid="ca-source-fallback">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description>
                        {SOURCE_NAMES[fellBackFrom].replace(/^the /, "The ")} could not be reached, so these projects
                        come from {SOURCE_NAMES[sourceKind]}.
                      </Alert.Description>
                    </Alert.Content>
                  </Alert.Root>
                )}

                {sourceError && (
                  <Alert.Root status="warning" size="sm">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description>{sourceError}</Alert.Description>
                    </Alert.Content>
                  </Alert.Root>
                )}

                {mode === "source" && sourceKind ? (
                  <>
                    <FormField
                      label="Project"
                      required
                      helperText={`Search ${SOURCE_NAMES[sourceKind]} by project number or name. Greyed-out projects already exist here.`}
                    >
                      <Combobox.Root
                        collection={collection}
                        value={selected ? [selected.projectNumber] : []}
                        onValueChange={(e) => setSelected(e.items[0] ?? null)}
                        onInputValueChange={(e) => {
                          filter(e.inputValue);
                          setQuery(e.inputValue);
                        }}
                        openOnClick
                        disabled={loading}
                        width="full"
                        size="lg"
                      >
                        <Combobox.Control>
                          <Combobox.Input
                            placeholder={loading ? "Loading projects…" : "Select a project"}
                            autoCorrect="off"
                            spellCheck={false}
                          />
                          <Combobox.IndicatorGroup>
                            <Combobox.ClearTrigger />
                            <Combobox.Trigger />
                          </Combobox.IndicatorGroup>
                        </Combobox.Control>
                        <Combobox.Positioner>
                          <Combobox.Content>
                            <Combobox.Empty>
                              <Stack gap="2" align="flex-start">
                                <Text>No matching projects.</Text>
                                {/* In the list itself: the open list covers the button below it. */}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={enterManually}
                                  data-testid="ca-enter-unlisted-project"
                                >
                                  <LuPencil /> Enter {PROJECT_NUMBER_PATTERN.test(query.trim()) ? query.trim() : "it"} manually
                                </Button>
                              </Stack>
                            </Combobox.Empty>
                            {collection.items.map((p) => (
                              <Combobox.Item
                                item={p}
                                key={p.projectNumber}
                                title={p.alreadyCreated ? ALREADY_CREATED_TIP : undefined}
                                data-already-created={p.alreadyCreated || undefined}
                                _disabled={{ opacity: 0.5, cursor: "not-allowed" }}
                              >
                                <Stack gap="0">
                                  <Combobox.ItemText>{optionLabel(p)}</Combobox.ItemText>
                                  {p.alreadyCreated && (
                                    <Text fontSize="xs" color="fg.muted">
                                      {ALREADY_CREATED_TIP}
                                    </Text>
                                  )}
                                </Stack>
                                <Combobox.ItemIndicator />
                              </Combobox.Item>
                            ))}
                          </Combobox.Content>
                        </Combobox.Positioner>
                      </Combobox.Root>
                    </FormField>
                    <Button
                      variant="outline"
                      size="lg"
                      onClick={enterManually}
                      disabled={loading}
                      data-testid="ca-enter-project-manually"
                    >
                      <LuPencil /> Project not listed? Enter it manually
                    </Button>
                  </>
                ) : (
                  <>
                    {sourceKind && (
                      <Alert.Root status="info" size="sm" data-testid="ca-manual-project-note">
                        <Alert.Indicator />
                        <Alert.Content>
                          <Alert.Description>
                            A project entered by hand is not linked to {SOURCE_NAMES[sourceKind]}, so no drawing set
                            comes in for it. You can upload its drawings in a report.
                          </Alert.Description>
                        </Alert.Content>
                      </Alert.Root>
                    )}
                    <FormField
                      label="Project number"
                      required
                      helperText={PROJECT_NUMBER_HINT}
                      error={touched && !numberValid ? "Enter a valid project number." : undefined}
                    >
                      <Input
                        size="lg"
                        value={manual.projectNumber}
                        onChange={(e) => setManual((m) => ({ ...m, projectNumber: e.target.value }))}
                        placeholder="45371.25.01"
                        autoCorrect="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                      />
                    </FormField>
                    <FormField
                      label="Project name"
                      required
                      error={touched && !nameValid ? "Project name is required." : undefined}
                    >
                      <Input
                        size="lg"
                        value={manual.name}
                        onChange={(e) => setManual((m) => ({ ...m, name: e.target.value }))}
                        placeholder="Elementary School 01 — New Construction"
                      />
                    </FormField>
                    <FormField label="Client (report “To”)" helperText="Optional. Each report can change it.">
                      <Input
                        size="lg"
                        value={manual.client}
                        onChange={(e) => setManual((m) => ({ ...m, client: e.target.value }))}
                        placeholder="Lubbock ISD"
                      />
                    </FormField>
                    {listedMatch && (
                      <Alert.Root status="warning" size="sm" data-testid="ca-manual-project-listed">
                        <Alert.Indicator />
                        <Alert.Content>
                          <Alert.Description>
                            {listedMatch.alreadyCreated
                              ? `${listedMatch.projectNumber} already exists in Field Reports.`
                              : `${listedMatch.projectNumber} is in ${SOURCE_NAMES[sourceKind!]}. Pick it from the list so its drawing set comes in.`}
                          </Alert.Description>
                        </Alert.Content>
                        {!listedMatch.alreadyCreated && (
                          <Button size="sm" variant="outline" alignSelf="center" onClick={() => backToList(listedMatch)}>
                            Use the listed project
                          </Button>
                        )}
                      </Alert.Root>
                    )}
                    {sourceKind && (
                      <Button variant="ghost" size="md" alignSelf="flex-start" onClick={() => backToList()}>
                        <LuArrowLeft /> Back to the project list
                      </Button>
                    )}
                  </>
                )}
              </Stack>
            </Dialog.Body>

            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <Button variant="outline" size="lg" disabled={saving}>
                  Cancel
                </Button>
              </Dialog.ActionTrigger>
              <Button colorPalette="brand" size="lg" loading={saving} disabled={loading} onClick={submit}>
                Create project
              </Button>
            </Dialog.Footer>

            <Dialog.CloseTrigger asChild>
              <CloseButton size="md" />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
