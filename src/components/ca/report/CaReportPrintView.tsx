"use client";

import { Alert, Button, HStack, Spinner, Stack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { LuArrowLeft, LuPrinter } from "react-icons/lu";

import { CaStateLink } from "@/components/ca/CaStateLink";
import { CaReportDocument } from "@/components/ca/report/CaReportDocument";
import { useCaProject } from "@/context/CaProjectContext";
import { useCaDrawings } from "@/hooks/ca/useCaDrawings";
import { useCaPhotos } from "@/hooks/ca/useCaPhotos";
import { useCaPins } from "@/hooks/ca/useCaPins";
import { useCaReport } from "@/hooks/ca/useCaReports";
import { useCaActionItems } from "@/hooks/ca/useCaActionItems";
import { pinsOfReport } from "@/lib/ca/pins";
import { itemStatusesFollowActionItems, reportState } from "@/lib/ca/reportContent";
import { buildReportLocations } from "@/lib/ca/reportLocations";
import { syncItemsWithActionItems } from "@/lib/ca/status";
import { caReportPath } from "@/lib/ca/routes";
import { fetchCaRevision } from "@/services/ca/reportService";
import type { CaReportRevision } from "@/types/ca";

/**
 * The printable Field Observation Report.
 *
 * - `rev` given: an issued revision, exactly as issued (content and photos
 *   frozen at issue time, Date Issued from the server). Needs a connection.
 * - no `rev`: a preview of the current draft, marked "DRAFT — NOT ISSUED".
 *
 * "Print / Save as PDF" uses the browser's print dialog. Chrome and Edge
 * print the template's footer and "Page X of Y"; other browsers omit them.
 */
export function CaReportPrintView({ reportId, revision }: { reportId: string; revision: number | null }) {
  const { projectNumber } = useCaProject();

  return (
    <Stack gap="4">
      <Stack direction={{ base: "column", sm: "row" }} gap="2" data-print="hide">
        <Button asChild variant="outline" size="lg">
          <CaStateLink href={caReportPath(projectNumber, reportId)}>
            <LuArrowLeft /> Back to report
          </CaStateLink>
        </Button>
        <Button colorPalette="brand" size="lg" onClick={() => window.print()} data-testid="ca-print-button">
          <LuPrinter /> Print / Save as PDF
        </Button>
      </Stack>
      <Text fontSize="sm" color="fg.muted" data-print="hide">
        Letter size. For the page footer and page numbers use Chrome or Edge, with “Background graphics” on.
      </Text>
      {revision === null ? (
        <DraftView projectNumber={projectNumber} reportId={reportId} />
      ) : (
        <RevisionView projectNumber={projectNumber} reportId={reportId} revision={revision} />
      )}
    </Stack>
  );
}

function Loading({ label = "Preparing the report…" }: { label?: string }) {
  return (
    <HStack gap="3" py="8" justify="center">
      <Spinner size="sm" color="brand.solid" />
      <Text color="fg.muted">{label}</Text>
    </HStack>
  );
}

function DraftView({ projectNumber, reportId }: { projectNumber: string; reportId: string }) {
  const r = useCaReport(projectNumber, reportId);
  const { photos } = useCaPhotos(projectNumber);
  const { pins } = useCaPins(projectNumber);
  const { drawings } = useCaDrawings(projectNumber);
  const actionItems = useCaActionItems(projectNumber);
  if (!r.loaded || !r.content) return <Loading />;
  const urls = new Map(photos.map((p) => [p.id, p.src]));
  const markups = new Map(photos.map((p) => [p.id, p.markup]));
  const drawingUrls = new Map(drawings.map((d) => [d.id, d.src]));
  // As the editor would show it: item statuses follow their action items
  // until the report is issued (the editor saves that when next opened).
  const follows = itemStatusesFollowActionItems({
    serverState: r.serverState,
    state: r.report ? reportState(r.report) : "draft",
    hasLocalEdits: r.syncState !== "synced",
  });
  const content =
    !follows || !actionItems.loaded
      ? r.content
      : {
          ...r.content,
          items: syncItemsWithActionItems(r.content.items, actionItems.forPin, { complete: actionItems.serverLoaded }),
        };
  return (
    <CaReportDocument
      content={content}
      photoUrl={(id) => urls.get(id) ?? null}
      photoMarkup={(id) => markups.get(id)}
      reportNumber={r.report?.reportNumber ?? null}
      revision={null}
      dateIssued={null}
      locations={{
        list: buildReportLocations({
          content,
          photos,
          pins: pinsOfReport(pins, { reportId, photos, items: content.items }),
          drawings,
        }),
        drawingUrl: (id) => drawingUrls.get(id) ?? null,
      }}
    />
  );
}

function RevisionView({ projectNumber, reportId, revision }: { projectNumber: string; reportId: string; revision: number }) {
  const [loaded, setLoaded] = useState<{
    key: string;
    data?: { revision: CaReportRevision; photoUrls: Record<string, string>; drawingUrls?: Record<string, string> };
    error?: string;
  } | null>(null);
  const key = `${reportId}:${revision}`;
  const current = loaded?.key === key ? loaded : null;

  useEffect(() => {
    let active = true;
    fetchCaRevision(projectNumber, reportId, revision).then(
      (data) => active && setLoaded({ key, data }),
      (error: unknown) =>
        active &&
        setLoaded({ key, error: error instanceof Error ? error.message : "The issued report could not be loaded." }),
    );
    return () => {
      active = false;
    };
  }, [projectNumber, reportId, revision, key]);

  if (!current) return <Loading />;
  if (current.error || !current.data) {
    return (
      <Alert.Root status="error">
        <Alert.Indicator />
        <Alert.Description>
          {current.error} Issued reports are loaded from the server, so this needs a connection.
        </Alert.Description>
      </Alert.Root>
    );
  }
  const { revision: rev, photoUrls, drawingUrls = {} } = current.data;
  return (
    <CaReportDocument
      content={rev.content}
      photoUrl={(id) => photoUrls[id] ?? null}
      photoMarkup={(id) => rev.photoMarkups?.[id]}
      reportNumber={rev.reportNumber}
      revision={rev.revision}
      dateIssued={rev.dateIssued}
      // As frozen at issue time; revisions issued before locations were kept have none.
      locations={rev.locations && { list: rev.locations, drawingUrl: (id) => drawingUrls[id] ?? null }}
    />
  );
}
