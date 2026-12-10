"use client";

import { useEffect, useState } from "react";

import { useOnline } from "@/hooks/ca/useOnline";
import { normalizeDirectoryQuery } from "@/lib/ca/directory";
import { searchCaDirectory } from "@/services/ca/directoryService";
import type { CaTeamMember } from "@/types/ca";

const DEBOUNCE_MS = 250;
/** Answers kept for this page's life, so typing back and forth asks once. Memory only. */
const answers = new Map<string, CaTeamMember[]>();

/**
 * The organisation's people matching what is typed (name or email), searched
 * a moment after typing stops. Only with a signal; offline, or when the
 * directory cannot be searched, the answer is empty and the editor offers
 * the project team and typed emails as before.
 */
export function useCaDirectorySearch(raw: string): { people: CaTeamMember[]; searching: boolean } {
  const online = useOnline();
  const query = normalizeDirectoryQuery(raw)?.toLowerCase() ?? null;
  // The answer is kept with the query it answers, so a late one never shows for newer typing.
  const [result, setResult] = useState<{ query: string; people: CaTeamMember[] } | null>(null);

  useEffect(() => {
    if (!query || !online || answers.has(query)) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchCaDirectory(query).then(
        (people) => {
          answers.set(query, people);
          if (!cancelled) setResult({ query, people });
        },
        () => {
          if (!cancelled) setResult({ query, people: [] });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, online]);

  if (!query) return { people: [], searching: false };
  const cached = answers.get(query);
  if (cached) return { people: cached, searching: false };
  if (result?.query === query) return { people: result.people, searching: false };
  return { people: [], searching: online };
}
